import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { getUploadBatchValidationError, MULTIPART_LIMITS, MAX_UPLOAD_FILES } from './src/server/attachments/uploadLimits.ts';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { AI_MODELS, requiresProviderUsageConfirmation } from './src/data/catalog.ts';
import {
  PRICING_TIER_LABELS,
  VIDEO_MODEL_MAP,
  VIDEO_MODELS,
  getClipPlan,
  getSupportedVideoDurations,
} from './src/data/videoCatalog.ts';
import {
  appendMessage,
  createConversationForUser,
  deleteConversationForUser,
  deleteUserProviderKey,
  getConversationWithMessages,
  getUsageStatsForUser,
  listConversationsForUser,
  recordUsageLog,
  toggleUserProviderKey,
  updateUserTheme,
  upsertUserProviderKey,
} from './src/db/queries.ts';
import {
  clearConversationMessagesForUser,
  createAttachmentRow,
  deleteAttachmentForUser,
  getAttachmentById,
  getAttachmentCountsByConversation,
  linkAttachmentsToMessage,
  listAttachmentFilenamesForConversation,
  listAttachmentsByIdsForUser,
  listAttachmentsForConversation,
  truncateConversationFromMessage,
} from './src/db/attachments.ts';
import {
  createVideoJobRow,
  deleteVideoJobForUser,
  getVideoJobById,
  getVideoJobForUser,
  listVideoJobsForUser,
  updateVideoJobRow,
} from './src/db/videoJobs.ts';
import {
  processUploadedFile,
  validateIncomingFile,
} from './src/server/attachments/processor.ts';
import {
  deleteGuestAttachment,
  deleteUploadFile,
  ensureUploadsDir,
  getGuestAttachment,
  resolveSafeUploadPath,
  saveGuestAttachment,
  saveUploadBuffer,
  serializeAttachmentRecord,
  UPLOADS_BASE_DIR,
  verifyAttachmentAccessToken,
} from './src/server/attachments/storage.ts';
import { encryptSecret, maskSecretHint } from './src/server/crypto.ts';
import { optionalAuth, requireAuth, type AuthRequest } from './src/server/middleware/auth.ts';
import { createRateLimiter } from './src/server/middleware/rateLimit.ts';
import { runOrchestration, type ResolvedAttachmentInput } from './src/server/orchestrator.ts';
import {
  createThirdPartyAdapter,
  isThirdPartyProvider,
} from './src/server/providers/openaiCompatible.ts';
import { resolveProvidersForUser } from './src/server/providers/registry.ts';
import { getVideoAdapter } from './src/server/video/adapters.ts';
import { enhanceVideoPrompt } from './src/server/video/promptEnhancer.ts';
import { planLongVideoScenes } from './src/server/video/longVideo.ts';
import {
  buildStitchPrompt,
  downloadAndStitchClips,
  encodeStitchEnvelope,
  parseStitchEnvelope,
} from './src/server/video/stitcher.ts';
import {
  deleteLocalVideo,
  downloadRemoteVideoBuffer,
  isSafeRemoteVideoUrlResolved,
  resolveSafeVideoPath,
  saveVideoBuffer,
  verifySignedMediaToken,
} from './src/server/video/storage.ts';
import { serializeJobRow as serializeVideoJob } from './src/server/video/tool.ts';
import type { OrchestrationMode, ThirdPartyProviderId } from './src/types/ecosystem.ts';
import type { VideoModelWithStatus } from './src/types/video.ts';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

const apiLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 90,
  maxGuest: 40,
  label: 'API requests',
});

const orchestrateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 20,
  maxGuest: 8,
  label: 'AI orchestration',
});

const providerKeyLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 10,
  maxGuest: 0,
  label: 'provider key verification and storage',
});

app.use('/api', optionalAuth, apiLimiter);

// ---- Health ----
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// ---- User Profile & Theme ----
app.get('/api/me', requireAuth, (req: AuthRequest, res) => {
  const user = req.dbUser!;
  res.json({
    id: user.id,
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoUrl: user.photoUrl,
    theme: user.theme === 'light' ? 'light' : 'dark',
  });
});

app.patch('/api/me/theme', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z.object({ theme: z.enum(['dark', 'light']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid theme option.' });
    return;
  }
  try {
    const updated = await updateUserTheme(req.dbUser!.id, parsed.data.theme);
    res.json({ user: updated });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save theme.' });
  }
});

// ---- Provider Registry & Encrypted Key Management ----
app.get('/api/providers/status', async (req: AuthRequest, res) => {
  try {
    const { statuses } = await resolveProvidersForUser(req.dbUser?.id);
    res.json({ providers: statuses });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load providers.' });
  }
});

const saveKeySchema = z.object({
  providerId: z.enum([
    'groq',
    'openrouter',
    'mistral',
    'huggingface',
    'cohere',
    'together',
    'siliconflow',
    'replicate',
    'fal',
    'sambanova',
    'nvidia',
    'cloudflare',
  ]),
  apiKey: z.string().trim().min(8, 'API key appears too short.').max(400, 'API key is too long.'),
  verify: z.boolean().optional(),
});

app.post('/api/providers/keys', requireAuth, providerKeyLimiter, async (req: AuthRequest, res) => {
  const parsed = saveKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider key payload.' });
    return;
  }

  const { providerId, apiKey, verify = true } = parsed.data;
  let lastVerifiedAt: Date | null = null;
  let verificationWarning: string | undefined;

  if (verify) {
    const adapter = createThirdPartyAdapter(providerId as ThirdPartyProviderId);
    const check = adapter.verifyKey ? await adapter.verifyKey(apiKey) : { valid: true };
    if (!check.valid) {
      res.status(400).json({
        error: check.error || `Could not verify your ${providerId} API key.`,
      });
      return;
    }
    lastVerifiedAt = new Date();
  } else {
    verificationWarning = 'Saved without live verification.';
  }

  try {
    await upsertUserProviderKey({
      userId: req.dbUser!.id,
      providerId: providerId as ThirdPartyProviderId,
      encryptedKey: encryptSecret(apiKey),
      keyHint: maskSecretHint(apiKey),
      isEnabled: true,
      lastVerifiedAt,
    });
    const { statuses } = await resolveProvidersForUser(req.dbUser!.id);
    res.json({ providers: statuses, warning: verificationWarning });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save provider key.' });
  }
});

app.patch('/api/providers/keys/:providerId', requireAuth, async (req: AuthRequest, res) => {
  const providerId = String(req.params['providerId'] ?? '');
  if (!isThirdPartyProvider(providerId)) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const parsed = z.object({ isEnabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body.' });
    return;
  }

  try {
    const updated = await toggleUserProviderKey(req.dbUser!.id, providerId, parsed.data.isEnabled);
    if (!updated) {
      res.status(404).json({ error: 'No saved key found for this provider.' });
      return;
    }
    const { statuses } = await resolveProvidersForUser(req.dbUser!.id);
    res.json({ providers: statuses });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update provider.' });
  }
});

app.delete('/api/providers/keys/:providerId', requireAuth, async (req: AuthRequest, res) => {
  const providerId = String(req.params['providerId'] ?? '');
  if (!isThirdPartyProvider(providerId)) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }

  try {
    await deleteUserProviderKey(req.dbUser!.id, providerId);
    const { statuses } = await resolveProvidersForUser(req.dbUser!.id);
    res.json({ providers: statuses });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete provider key.' });
  }
});

// ---- Secure Multipart File Uploads & Attachment Management ----
const uploadLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 10,
  maxGuest: 4,
  label: 'file uploads',
});

const uploadMiddleware = multer({
  // Stream incoming uploads to private temporary files rather than retaining all
  // uploaded buffers in Node memory while the multipart request is parsed.
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      ensureUploadsDir()
        .then(() => callback(null, UPLOADS_BASE_DIR))
        .catch((error: Error) => callback(error, UPLOADS_BASE_DIR));
    },
    filename: (_req, _file, callback) => {
      callback(null, `${crypto.randomUUID()}.upload`);
    },
  }),
  limits: MULTIPART_LIMITS,
});

async function resolveAttachmentInputs(
  userId: number | undefined,
  attachmentIds: string[] | undefined,
  guestTokens: Record<string, string> | undefined,
  conversationId: string | null,
): Promise<{
  resolved: ResolvedAttachmentInput[];
  newAttachmentIdsToLink: string[];
}> {
  const seen = new Set<string>();
  const resolved: ResolvedAttachmentInput[] = [];
  const newAttachmentIdsToLink: string[] = [];

  if (userId) {
    // 1. Load explicitly attached files for this turn
    const ids = (attachmentIds ?? []).filter((id) => z.string().uuid().safeParse(id).success);
    if (ids.length > 0) {
      const rows = await listAttachmentsByIdsForUser(userId, ids);
      for (const r of rows) {
        if (r.status !== 'ready' || seen.has(r.id)) continue;
        seen.add(r.id);
        newAttachmentIdsToLink.push(r.id);
        resolved.push({
          id: r.id,
          originalName: r.originalName,
          storageFilename: r.storageFilename,
          mimeType: r.mimeType,
          fileKind: r.fileKind as ResolvedAttachmentInput['fileKind'],
          extension: r.extension,
          sizeBytes: r.sizeBytes,
          extractedText: r.extractedText,
          extractionSummary: r.extractionSummary,
          processorModel: r.processorModel,
        });
      }
    }

    // 2. Include prior ready files from the same conversation so users can keep discussing them
    if (conversationId) {
      const convAtts = await listAttachmentsForConversation(userId, conversationId);
      for (const r of convAtts.slice(-6)) {
        if (r.status !== 'ready' || seen.has(r.id)) continue;
        seen.add(r.id);
        resolved.push({
          id: r.id,
          originalName: r.originalName,
          storageFilename: r.storageFilename,
          mimeType: r.mimeType,
          fileKind: r.fileKind as ResolvedAttachmentInput['fileKind'],
          extension: r.extension,
          sizeBytes: r.sizeBytes,
          extractedText: r.extractedText,
          extractionSummary: r.extractionSummary,
          processorModel: r.processorModel,
        });
      }
    }
  } else {
    // Guest session: validate HMAC token per attachmentId
    for (const id of attachmentIds ?? []) {
      const token = guestTokens?.[id] ?? '';
      if (!token || !verifyAttachmentAccessToken(id, `guest:${id}`, token)) continue;
      const entry = getGuestAttachment(id);
      if (!entry || entry.status !== 'ready' || seen.has(entry.id)) continue;
      seen.add(entry.id);
      resolved.push({
        id: entry.id,
        originalName: entry.originalName,
        storageFilename: entry.storageFilename,
        mimeType: entry.mimeType,
        fileKind: entry.fileKind,
        extension: entry.extension,
        sizeBytes: entry.sizeBytes,
        extractedText: entry.extractedText,
        extractionSummary: entry.extractionSummary,
        processorModel: entry.processorModel,
      });
    }
  }

  return { resolved, newAttachmentIdsToLink };
}

app.post('/api/attachments/upload', uploadLimiter, (req: AuthRequest, res) => {
  uploadMiddleware.array('files', MAX_UPLOAD_FILES)(req, res, async (multerErr) => {
    if (multerErr) {
      const partialFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
      await Promise.all(
        partialFiles.map((file) => fs.promises.unlink(file.path).catch(() => {})),
      );

      const msg =
        multerErr instanceof multer.MulterError && multerErr.code === 'LIMIT_FILE_SIZE'
          ? 'File exceeds the 20 MB maximum upload size.'
          : multerErr instanceof multer.MulterError && multerErr.code === 'LIMIT_FILE_COUNT'
            ? 'You can upload up to 5 files at once.'
            : multerErr instanceof multer.MulterError &&
                ['LIMIT_FIELD_COUNT', 'LIMIT_FIELD_VALUE', 'LIMIT_PART_COUNT', 'LIMIT_HEADER_PAIRS'].includes(multerErr.code)
              ? 'Multipart request contains too many fields or headers.'
              : multerErr.message || 'Upload failed.';
      res.status(multerErr instanceof multer.MulterError ? 413 : 400).json({ error: msg });
      return;
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No files were attached.' });
      return;
    }

    const batchValidationError = getUploadBatchValidationError(
      files.map((file) => file.size),
    );
    if (batchValidationError) {
      await Promise.all(
        files.map((file) => fs.promises.unlink(file.path).catch(() => {})),
      );
      res.status(413).json({ error: batchValidationError });
      return;
    }

    const conversationIdRaw =
      typeof req.body?.conversationId === 'string' ? req.body.conversationId : null;
    const validConvId =
      conversationIdRaw && z.string().uuid().safeParse(conversationIdRaw).success
        ? conversationIdRaw
        : null;

    const results: Array<{
      attachment: ReturnType<typeof serializeAttachmentRecord>;
      guestToken?: string;
    }> = [];
    const errors: string[] = [];

    for (const file of files) {
      let storageFilename: string | null = null;
      let safeName = file.originalname;
      try {
        // Read one temporary upload into memory at a time.
        const buffer = await fs.promises.readFile(file.path);
        const check = validateIncomingFile(file.originalname, buffer);
        if (!check.ok) {
          errors.push(check.error);
          continue;
        }

        const { spec } = check;
        safeName = check.safeName;
        storageFilename = await saveUploadBuffer(spec.extension, buffer);
        const processed = await processUploadedFile(spec, buffer, safeName);

        if (req.dbUser) {
          const row = await createAttachmentRow({
            userId: req.dbUser.id,
            conversationId: validConvId,
            originalName: safeName,
            storageFilename,
            mimeType: spec.mimeType,
            fileKind: spec.fileKind,
            extension: spec.extension,
            sizeBytes: buffer.length,
            status: processed.status,
            extractedText: processed.extractedText,
            extractionSummary: processed.extractionSummary,
            processorModel: processed.processorModel,
            errorMessage: processed.errorMessage ?? null,
          });
          results.push({
            attachment: serializeAttachmentRecord(row, `user:${req.dbUser.id}`),
          });
        } else {
          const id = crypto.randomUUID();
          const guest = saveGuestAttachment({
            id,
            originalName: safeName,
            storageFilename,
            mimeType: spec.mimeType,
            fileKind: spec.fileKind,
            extension: spec.extension,
            sizeBytes: buffer.length,
            status: processed.status,
            extractedText: processed.extractedText,
            extractionSummary: processed.extractionSummary,
            processorModel: processed.processorModel,
            errorMessage: processed.errorMessage ?? null,
            createdAt: new Date(),
          });
          results.push({
            attachment: serializeAttachmentRecord(guest, `guest:${guest.id}`),
            guestToken: guest.token,
          });
        }
        storageFilename = null;
      } catch (err) {
        if (storageFilename) await deleteUploadFile(storageFilename);
        console.error('Upload handling error:', err);
        errors.push(
          `${safeName}: ${err instanceof Error ? err.message : 'Failed to store uploaded file.'}`,
        );
      } finally {
        await fs.promises.unlink(file.path).catch(() => {});
      }
    }

    if (results.length === 0) {
      res.status(400).json({ error: errors.join(' ') || 'All uploaded files failed validation.' });
      return;
    }

    res.status(201).json({
      attachments: results.map((r) => r.attachment),
      guestTokens: Object.fromEntries(
        results.filter((r) => r.guestToken).map((r) => [r.attachment.id, r.guestToken!]),
      ),
      warnings: errors,
    });
  });
});

app.get('/api/attachments/:id/file', async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid attachment ID.' });
    return;
  }

  const token = typeof req.query['t'] === 'string' ? req.query['t'] : '';
  const wantsDownload = req.query['download'] === '1';

  try {
    // Check PostgreSQL first for persistent user-owned files
    const row = await getAttachmentById(idParse.data).catch(() => null);
    let storageFilename: string | null = null;
    let mimeType = 'application/octet-stream';
    let originalName = 'file';

    if (row) {
      const authorizedBySession = req.dbUser?.id === row.userId;
      const authorizedByToken = token
        ? verifyAttachmentAccessToken(row.id, `user:${row.userId}`, token)
        : false;
      if (!authorizedBySession && !authorizedByToken) {
        res.status(401).json({ error: 'Unauthorized attachment access.' });
        return;
      }
      storageFilename = row.storageFilename;
      mimeType = row.mimeType;
      originalName = row.originalName;
    } else {
      const guest = getGuestAttachment(idParse.data);
      if (!guest) {
        res.status(404).json({ error: 'Attachment not found or expired.' });
        return;
      }
      if (!token || !verifyAttachmentAccessToken(guest.id, `guest:${guest.id}`, token)) {
        res.status(401).json({ error: 'Unauthorized attachment access.' });
        return;
      }
      storageFilename = guest.storageFilename;
      mimeType = guest.mimeType;
      originalName = guest.originalName;
    }

    const safePath = resolveSafeUploadPath(storageFilename);
    if (!fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Stored file is no longer available.' });
      return;
    }

    const stat = fs.statSync(safePath);
    const totalSize = stat.size;
    const safeDownloadName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');

    // Attachment URLs contain bearer-style HMAC tokens; never let shared caches persist them.
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    if (wantsDownload || (!mimeType.startsWith('image/') && !mimeType.startsWith('audio/') && !mimeType.startsWith('video/') && mimeType !== 'application/pdf')) {
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && (mimeType.startsWith('audio/') || mimeType.startsWith('video/'))) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
        if (start >= totalSize || end < start) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(safePath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(safePath).pipe(res);
  } catch (error) {
    console.error('Attachment file serve error:', error);
    res.status(500).json({ error: 'Failed to serve attachment.' });
  }
});

app.delete('/api/attachments/:id', async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid attachment ID.' });
    return;
  }
  const token = typeof req.query['t'] === 'string' ? req.query['t'] : '';

  try {
    if (req.dbUser) {
      const deleted = await deleteAttachmentForUser(req.dbUser.id, idParse.data);
      if (deleted) {
        await deleteUploadFile(deleted.storageFilename);
        res.json({ ok: true });
        return;
      }
    }
    if (token && verifyAttachmentAccessToken(idParse.data, `guest:${idParse.data}`, token)) {
      const removed = await deleteGuestAttachment(idParse.data);
      if (removed) {
        res.json({ ok: true });
        return;
      }
    }
    res.status(404).json({ error: 'Attachment not found.' });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to remove attachment.' });
  }
});

// ---- Conversations & Messages (strictly authenticated + user-owned) ----
app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [list, counts] = await Promise.all([
      listConversationsForUser(req.dbUser!.id),
      getAttachmentCountsByConversation(req.dbUser!.id),
    ]);
    res.json({
      conversations: list.map((c) => ({
        ...c,
        attachmentCount: counts.get(c.id) ?? 0,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load conversations.' });
  }
});

app.get('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  try {
    const conv = await getConversationWithMessages(req.dbUser!.id, idParse.data);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const ownerKey = `user:${req.dbUser!.id}`;
    const convAttachmentRows = await listAttachmentsForConversation(req.dbUser!.id, conv.id);
    const byMessageId = new Map<string, ReturnType<typeof serializeAttachmentRecord>[]>();
    const serializedAll = convAttachmentRows.map((row) => {
      const ser = serializeAttachmentRecord(row, ownerKey);
      if (row.messageId) {
        const list = byMessageId.get(row.messageId) ?? [];
        list.push(ser);
        byMessageId.set(row.messageId, list);
      }
      return ser;
    });

    const hydratedMessages = await Promise.all(
      conv.messages.map(async (m) => {
        const attachments = byMessageId.get(m.id) ?? [];
        const jobId = m.orchestrationPlan?.videoJobId;
        if (!jobId) {
          return { ...m, attachments };
        }
        try {
          const jobRow = await getVideoJobForUser(req.dbUser!.id, jobId);
          return {
            ...m,
            attachments,
            videoJob: jobRow ? serializeVideoJob(jobRow) : null,
          };
        } catch {
          return { ...m, attachments };
        }
      }),
    );

    res.json({
      conversation: {
        ...conv,
        messages: hydratedMessages,
        attachments: serializedAll,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load conversation.' });
  }
});

app.post('/api/conversations/:id/clear', requireAuth, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  try {
    const cleared = await clearConversationMessagesForUser(req.dbUser!.id, idParse.data);
    if (!cleared) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    await Promise.all(cleared.deletedFilenames.map((f) => deleteUploadFile(f)));
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to clear conversation.' });
  }
});

app.post('/api/conversations/:id/truncate', requireAuth, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  const bodyParse = z
    .object({
      messageId: z.string().uuid(),
      inclusive: z.boolean().default(true),
    })
    .safeParse(req.body);
  if (!idParse.success || !bodyParse.success) {
    res.status(400).json({ error: 'Invalid truncate request.' });
    return;
  }
  try {
    const truncated = await truncateConversationFromMessage(
      req.dbUser!.id,
      idParse.data,
      bodyParse.data.messageId,
      bodyParse.data.inclusive,
    );
    if (!truncated) {
      res.status(404).json({ error: 'Conversation or message not found.' });
      return;
    }
    res.json({ ok: true, deletedCount: truncated.deletedCount });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update conversation.' });
  }
});

app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  try {
    const filenames = await listAttachmentFilenamesForConversation(req.dbUser!.id, idParse.data);
    const deleted = await deleteConversationForUser(req.dbUser!.id, idParse.data);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    await Promise.all(filenames.map((f) => deleteUploadFile(f)));
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete conversation.' });
  }
});

// ---- Central AI Orchestration (JSON + Real SSE Streaming) ----
const orchestrateSchema = z.object({
  prompt: z.string().trim().min(1, 'Please enter a prompt.').max(12000, 'Prompt is too long.'),
  mode: z.enum(['auto', 'manual', 'multi', 'compare']).default('auto'),
  selectedModelIds: z.array(z.string().max(120)).max(3).optional(),
  confirmProviderUsage: z.boolean().default(false),
  conversationId: z.string().uuid().optional().nullable(),
  attachmentIds: z.array(z.string().uuid()).max(8).optional(),
  guestTokens: z.record(z.string(), z.string()).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(8000),
      }),
    )
    .max(12)
    .optional(),
});

app.post('/api/orchestrate/stream', orchestrateLimiter, async (req: AuthRequest, res) => {
  const parsed = orchestrateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid orchestration request.' });
    return;
  }

  const {
    prompt,
    mode,
    selectedModelIds,
    confirmProviderUsage,
    conversationId,
    attachmentIds,
    guestTokens,
    history,
  } = parsed.data;
  const user = req.dbUser;

  // Set SSE headers for real progressive streaming
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortController.abort();
  });

  try {
    let activeConvId: string | null = null;
    let effectiveHistory = history ?? [];

    if (user && conversationId) {
      const existing = await getConversationWithMessages(user.id, conversationId);
      if (!existing) {
        sendEvent('error', { error: 'Conversation not found.' });
        res.end();
        return;
      }
      activeConvId = existing.id;
      effectiveHistory = existing.messages.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));
    }

    const { resolved, newAttachmentIdsToLink } = await resolveAttachmentInputs(
      user?.id,
      attachmentIds,
      guestTokens,
      activeConvId,
    );

    const result = await runOrchestration({
      prompt,
      mode: mode as OrchestrationMode,
      selectedModelIds,
      confirmProviderUsage,
      history: effectiveHistory,
      userId: user?.id,
      attachments: resolved,
      signal: abortController.signal,
      onStatus: (message) => sendEvent('status', { message }),
      onPlan: (plan) => sendEvent('plan', { plan }),
      onTextDelta: (chunk) => sendEvent('delta', { chunk }),
    });

    let persistedConversationId: string | null = activeConvId;
    let userMessageId = `local-u-${Date.now()}`;
    let assistantMessageId = `local-a-${Date.now()}`;
    let serializedTurnAttachments: ReturnType<typeof serializeAttachmentRecord>[] = [];

    if (user) {
      if (!persistedConversationId) {
        const title = prompt.length > 64 ? `${prompt.slice(0, 61)}...` : prompt;
        const created = await createConversationForUser({
          userId: user.id,
          title,
          mode: mode as OrchestrationMode,
          selectedModels: selectedModelIds ?? [],
        });
        persistedConversationId = created.id;
      }

      const savedUserMsg = await appendMessage({
        conversationId: persistedConversationId,
        role: 'user',
        content: prompt,
        mode: mode as OrchestrationMode,
      });
      userMessageId = savedUserMsg.id;

      if (newAttachmentIdsToLink.length > 0) {
        await linkAttachmentsToMessage(
          user.id,
          newAttachmentIdsToLink,
          persistedConversationId,
          userMessageId,
        );
        const linkedRows = await listAttachmentsByIdsForUser(user.id, newAttachmentIdsToLink);
        serializedTurnAttachments = linkedRows.map((r) =>
          serializeAttachmentRecord(r, `user:${user.id}`),
        );
      }

      const savedAiMsg = await appendMessage({
        conversationId: persistedConversationId,
        role: 'assistant',
        content: result.content,
        mode: mode as OrchestrationMode,
        orchestrationPlan: result.plan,
        modelOutputs: result.outputs,
      });
      assistantMessageId = savedAiMsg.id;

      await Promise.all(
        result.plan.steps.map((step) =>
          recordUsageLog({
            userId: user.id,
            providerId: step.executedProviderId,
            modelId: step.executedModelId,
            category: step.categoryId,
            taskType: mode,
            inputTokensEst: step.inputTokensEst,
            outputTokensEst: step.outputTokensEst,
            latencyMs: step.latencyMs,
            status:
              step.status === 'completed'
                ? 'ok'
                : step.status === 'unconfigured'
                  ? 'unconfigured'
                  : 'error',
          }),
        ),
      );
    } else if (attachmentIds && attachmentIds.length > 0) {
      for (const id of attachmentIds) {
        const guest = getGuestAttachment(id);
        if (guest && guestTokens?.[id] && verifyAttachmentAccessToken(id, `guest:${id}`, guestTokens[id])) {
          serializedTurnAttachments.push(serializeAttachmentRecord(guest, `guest:${guest.id}`));
        }
      }
    }

    const nowIso = new Date().toISOString();
    sendEvent('done', {
      conversationId: persistedConversationId,
      persisted: Boolean(user && persistedConversationId),
      aborted: Boolean(result.aborted),
      userMessage: {
        id: userMessageId,
        role: 'user',
        content: prompt,
        mode,
        attachments: serializedTurnAttachments,
        createdAt: nowIso,
      },
      assistantMessage: {
        id: assistantMessageId,
        role: 'assistant',
        content: result.content,
        mode,
        orchestrationPlan: result.plan,
        modelOutputs: result.outputs,
        videoJob: result.videoJob ?? null,
        createdAt: nowIso,
      },
    });
    res.end();
  } catch (error) {
    console.error('Streaming orchestration error:', error);
    const message = error instanceof Error ? error.message : 'AI orchestration failed.';
    sendEvent('error', { error: message });
    res.end();
  }
});

app.post('/api/orchestrate', orchestrateLimiter, async (req: AuthRequest, res) => {
  const parsed = orchestrateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid orchestration request.' });
    return;
  }

  const {
    prompt,
    mode,
    selectedModelIds,
    confirmProviderUsage,
    conversationId,
    attachmentIds,
    guestTokens,
    history,
  } = parsed.data;
  const user = req.dbUser;

  try {
    // Load persisted conversation context if signed in and conversationId is given
    let activeConvId: string | null = null;
    let effectiveHistory = history ?? [];

    if (user && conversationId) {
      const existing = await getConversationWithMessages(user.id, conversationId);
      if (!existing) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      activeConvId = existing.id;
      effectiveHistory = existing.messages.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));
    }

    const { resolved, newAttachmentIdsToLink } = await resolveAttachmentInputs(
      user?.id,
      attachmentIds,
      guestTokens,
      activeConvId,
    );

    const result = await runOrchestration({
      prompt,
      mode: mode as OrchestrationMode,
      selectedModelIds,
      confirmProviderUsage,
      history: effectiveHistory,
      userId: user?.id,
      attachments: resolved,
    });

    let persistedConversationId: string | null = activeConvId;
    let userMessageId: string = `local-u-${Date.now()}`;
    let assistantMessageId: string = `local-a-${Date.now()}`;
    let serializedTurnAttachments: ReturnType<typeof serializeAttachmentRecord>[] = [];

    if (user) {
      if (!persistedConversationId) {
        const title = prompt.length > 64 ? `${prompt.slice(0, 61)}...` : prompt;
        const created = await createConversationForUser({
          userId: user.id,
          title,
          mode: mode as OrchestrationMode,
          selectedModels: selectedModelIds ?? [],
        });
        persistedConversationId = created.id;
      }

      const savedUserMsg = await appendMessage({
        conversationId: persistedConversationId,
        role: 'user',
        content: prompt,
        mode: mode as OrchestrationMode,
      });
      userMessageId = savedUserMsg.id;

      if (newAttachmentIdsToLink.length > 0) {
        await linkAttachmentsToMessage(
          user.id,
          newAttachmentIdsToLink,
          persistedConversationId,
          userMessageId,
        );
        const linkedRows = await listAttachmentsByIdsForUser(user.id, newAttachmentIdsToLink);
        serializedTurnAttachments = linkedRows.map((r) =>
          serializeAttachmentRecord(r, `user:${user.id}`),
        );
      }

      const savedAiMsg = await appendMessage({
        conversationId: persistedConversationId,
        role: 'assistant',
        content: result.content,
        mode: mode as OrchestrationMode,
        orchestrationPlan: result.plan,
        modelOutputs: result.outputs,
      });
      assistantMessageId = savedAiMsg.id;

      // Record per-step real usage telemetry in PostgreSQL
      await Promise.all(
        result.plan.steps.map((step) =>
          recordUsageLog({
            userId: user.id,
            providerId: step.executedProviderId,
            modelId: step.executedModelId,
            category: step.categoryId,
            taskType: mode,
            inputTokensEst: step.inputTokensEst,
            outputTokensEst: step.outputTokensEst,
            latencyMs: step.latencyMs,
            status:
              step.status === 'completed'
                ? 'ok'
                : step.status === 'unconfigured'
                  ? 'unconfigured'
                  : 'error',
          }),
        ),
      );
    } else if (attachmentIds && attachmentIds.length > 0) {
      for (const id of attachmentIds) {
        const guest = getGuestAttachment(id);
        if (guest && guestTokens?.[id] && verifyAttachmentAccessToken(id, `guest:${id}`, guestTokens[id])) {
          serializedTurnAttachments.push(serializeAttachmentRecord(guest, `guest:${guest.id}`));
        }
      }
    }

    res.json({
      conversationId: persistedConversationId,
      persisted: Boolean(user && persistedConversationId),
      userMessage: {
        id: userMessageId,
        role: 'user',
        content: prompt,
        mode,
        attachments: serializedTurnAttachments,
        createdAt: new Date().toISOString(),
      },
      assistantMessage: {
        id: assistantMessageId,
        role: 'assistant',
        content: result.content,
        mode,
        orchestrationPlan: result.plan,
        modelOutputs: result.outputs,
        videoJob: result.videoJob ?? null,
        createdAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error('Orchestration route error:', error);
    const message = error instanceof Error ? error.message : 'AI orchestration failed.';
    res.status(502).json({ error: message });
  }
});

// ---- Usage Analytics ----
app.get('/api/usage', requireAuth, async (req: AuthRequest, res) => {
  try {
    const stats = await getUsageStatsForUser(req.dbUser!.id);
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load usage statistics.' });
  }
});

// ---- Catalog endpoint (verifiable source of truth) ----
app.get('/api/catalog', (_req, res) => {
  res.json({ count: AI_MODELS.length, models: AI_MODELS });
});

// ---- Video Studio Endpoints ----
const videoEnhanceLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 20,
  maxGuest: 8,
  label: 'video prompt enhancement',
});

const videoSubmitLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 10,
  maxGuest: 2,
  label: 'video generation',
});

const videoPollLimiter = createRateLimiter({
  windowMs: 60_000,
  maxAuthenticated: 120,
  maxGuest: 0,
  label: 'video status polling',
});

const activeStitchJobs = new Set<string>();

app.get('/api/video/catalog', async (req: AuthRequest, res) => {
  try {
    const { statuses } = await resolveProvidersForUser(req.dbUser?.id);
    const connectedMap = new Map(statuses.map((s) => [s.id, s.connected]));

    const models: VideoModelWithStatus[] = VIDEO_MODELS.map((m) => {
      const hasProviderAdapter = Boolean(m.providerId && getVideoAdapter(m.providerId));
      const connected = m.providerId
        ? hasProviderAdapter && Boolean(connectedMap.get(m.providerId))
        : false;
      const activatable = Boolean(m.providerId && m.apiModelId && hasProviderAdapter);
      let statusLabel = PRICING_TIER_LABELS[m.pricingTier] ?? m.pricingTier;
      if (!m.providerId) {
        statusLabel = 'Self-Host Only · Completely Free';
      } else if (!hasProviderAdapter) {
        statusLabel = 'Integration Unavailable · No Video Adapter';
      } else if (connected && m.pricingTier === 'completely_free') {
        statusLabel = 'Connected · Ready';
      } else if (connected) {
        statusLabel = 'Connected · Per-Generation Confirmation Required';
      } else {
        statusLabel = `Key Required (${m.providerId})`;
      }
      return {
        ...m,
        connected,
        activatable,
        statusLabel,
      };
    });

    res.json({ models });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load video catalog.' });
  }
});

const videoEnhanceSchema = z.object({
  prompt: z.string().trim().min(3, 'Enter a short video idea first.').max(3000),
  mode: z.enum(['text_to_video', 'image_to_video', 'video_to_video', 'extend']).default('text_to_video'),
  style: z.string().max(80).optional(),
});

const longVideoPlanSchema = z.object({
  prompt: z.string().trim().min(3).max(3000),
  sceneCount: z.number().int().min(2).max(20),
  sceneDurationSec: z.number().int().min(3).max(20),
  style: z.string().max(80).default('Cinematic'),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  plannerModelId: z.string().min(1).max(120),
  confirmPlannerUsage: z.boolean().default(false),
});

app.post('/api/video/long/plan', requireAuth, videoEnhanceLimiter, async (req: AuthRequest, res) => {
  const parsed = longVideoPlanSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid long-video plan.' }); return; }
  try {
    const model = AI_MODELS.find((entry) => entry.id === parsed.data.plannerModelId);
    if (!model || !model.supportsTextChat || !model.apiProviderId || !model.apiModelId || model.pricing === 'paid_only') {
      res.status(400).json({ error: 'Choose a supported connected text model that is not paid-only.' });
      return;
    }
    if (requiresProviderUsageConfirmation(model) && !parsed.data.confirmPlannerUsage) {
      res.status(402).json({ error: model.name + ' uses a limited provider quota or credits. Confirm its use before planning the scenes.', requiresConfirmation: true });
      return;
    }
    const { statuses, decryptedKeys } = await resolveProvidersForUser(req.dbUser!.id);
    const connected = statuses.some((status) => status.id === model.apiProviderId && status.connected);
    if (!connected) { res.status(400).json({ error: 'Connect the selected scene-planning provider in Settings first.' }); return; }
    const apiKey = model.apiProviderId === 'gemini' ? undefined : decryptedKeys.get(model.apiProviderId as ThirdPartyProviderId);
    if (model.apiProviderId !== 'gemini' && !apiKey) { res.status(400).json({ error: 'The selected provider key is not active.' }); return; }
    const plan = await planLongVideoScenes({
      ...parsed.data,
      plannerProviderId: model.apiProviderId,
      plannerModelId: model.apiModelId,
      apiKey,
    });
    res.json({ plan });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Could not plan the long video.' });
  }
});
app.post('/api/video/enhance', videoEnhanceLimiter, async (req: AuthRequest, res) => {
  const parsed = videoEnhanceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enhancement request.' });
    return;
  }

  try {
    const { statuses } = await resolveProvidersForUser(req.dbUser?.id);
    const connectedIds = statuses.filter((s) => s.connected).map((s) => s.id);
    const enhanced = await enhanceVideoPrompt({
      prompt: parsed.data.prompt,
      mode: parsed.data.mode,
      style: parsed.data.style,
      connectedProviderIds: connectedIds,
    });
    res.json(enhanced);
  } catch (error) {
    console.error('Video prompt enhancement failed:', error);
    res.status(502).json({
      error: error instanceof Error ? error.message : 'Could not enhance video prompt.',
    });
  }
});

const submitVideoSchema = z.object({
  modelId: z.string().min(1).max(120),
  mode: z.enum(['text_to_video', 'image_to_video', 'video_to_video', 'extend']),
  prompt: z.string().trim().min(3, 'Please enter a video prompt.').max(3000),
  enhancedPrompt: z.string().max(4000).nullable().optional(),
  style: z.string().max(80).optional(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  durationSec: z.number().int().min(3).max(240).default(5),
  resolution: z.enum(['480p', '540p', '720p', '1080p', '1440p', '2160p']).default('720p'),
  referenceImageDataUrl: z.string().max(7_000_000).optional(),
  sourceVideoUrl: z.string().url().max(1000).optional(),
  cameraMotion: z.enum([
    'dolly_in',
    'dolly_out',
    'dolly_left',
    'dolly_right',
    'jib_up',
    'jib_down',
    'static',
    'focus_shift',
  ]).nullable().optional(),
  generateAudio: z.boolean().optional(),
  // Explicit, one-request consent. Never persist this as a blanket billing authorization.
  confirmPotentialCharges: z.boolean().default(false),
  scenePrompts: z.array(z.string().trim().min(30).max(8000)).min(2).max(20).optional(),
  continuityBible: z.string().trim().min(20).max(2400).optional(),
  sceneDurationSec: z.number().int().min(3).max(20).optional(),
});

app.post('/api/video/jobs', requireAuth, videoSubmitLimiter, async (req: AuthRequest, res) => {
  const parsed = submitVideoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video job parameters.' });
    return;
  }

  const data = parsed.data;
  const spec = VIDEO_MODEL_MAP[data.modelId];
  if (!spec) {
    res.status(404).json({ error: 'Selected video model was not found in the catalog.' });
    return;
  }


  if (!spec.providerId || !spec.apiModelId) {
    res.status(400).json({
      error: `${spec.name} is self-hosted open-source software and does not have a free hosted API endpoint.`,
    });
    return;
  }

  if (!spec.supportedModes.includes(data.mode)) {
    res.status(400).json({
      error: `${spec.name} does not support ${data.mode.replace(/_/g, ' ')} mode.`,
    });
    return;
  }

  if (data.mode === 'image_to_video') {
    if (!data.referenceImageDataUrl) {
      res.status(400).json({ error: 'Please upload a reference image for Image-to-Video mode.' });
      return;
    }
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data.referenceImageDataUrl)) {
      res.status(400).json({ error: 'Reference image must be a valid PNG, JPEG, or WEBP file.' });
      return;
    }
  }

  if (data.mode === 'video_to_video' || data.mode === 'extend') {
    if (!data.sourceVideoUrl) {
      res.status(400).json({
        error: data.mode === 'extend'
          ? 'A source video URL is required to extend a video.'
          : 'A source video URL is required for Video-to-Video generation.',
      });
      return;
    }
    if (!(await isSafeRemoteVideoUrlResolved(data.sourceVideoUrl))) {
      res.status(400).json({ error: 'Source video URL must be a public HTTPS URL without embedded credentials or private IP addresses.' });
      return;
    }
  }

  const adapter = getVideoAdapter(spec.providerId);
  if (!adapter) {
    res.status(400).json({ error: `No video adapter available for ${spec.providerId}.` });
    return;
  }

  const { decryptedKeys } = await resolveProvidersForUser(req.dbUser!.id);
  const apiKey =
    spec.providerId !== 'gemini' ? decryptedKeys.get(spec.providerId as ThirdPartyProviderId) : undefined;

  if (!apiKey) {
    res.status(400).json({
      error: `No active API key configured for ${spec.providerId}. Add your key in Settings > Connected Providers first.`,
    });
    return;
  }

  const effectiveAspect = spec.aspectRatios.includes(data.aspectRatio)
    ? data.aspectRatio
    : spec.aspectRatios[0];
  const effectiveResolution = spec.resolutions.includes(data.resolution)
    ? data.resolution
    : spec.resolutions[0];
  const isLongVideo = Boolean(data.scenePrompts?.length);
  if (isLongVideo && (data.mode !== 'text_to_video' || !data.continuityBible || !data.sceneDurationSec || !spec.supportsMultiClipStitch || !adapter.poll)) {
    res.status(400).json({ error: 'Long Video Maker currently requires a text-to-video model with asynchronous multi-clip stitching.' });
    return;
  }
  if (isLongVideo && (data.scenePrompts!.length < 2 || data.durationSec !== data.scenePrompts!.length * data.sceneDurationSec! || !spec.nativeDurationsSec.includes(data.sceneDurationSec!))) {
    res.status(400).json({ error: 'Long-video scene count, total duration, or native scene duration does not match the selected model.' });
    return;
  }
  const supportedDurations = getSupportedVideoDurations(spec, effectiveResolution);

  if (!isLongVideo && !supportedDurations.includes(data.durationSec)) {
    res.status(400).json({
      error: `${spec.name} does not support ${data.durationSec}s at ${effectiveResolution}. Supported durations: ${supportedDurations.map((d) => `${d}s`).join(', ')}.`,
    });
    return;
  }
  const effectivePrompt =
    data.style && !data.prompt.toLowerCase().includes(data.style.toLowerCase())
      ? `${data.prompt} (Style: ${data.style})`
      : data.prompt;
  const clipPlan = isLongVideo
    ? { clips: data.scenePrompts!.length, clipDurations: data.scenePrompts!.map(() => data.sceneDurationSec!), isStitched: true }
    : getClipPlan(spec, data.durationSec);
  const estimatedCost = estimateVideoCostForClipDurations(spec, clipPlan.clipDurations, effectiveResolution);
  const requiresSpendConsent = spec.pricingTier !== 'completely_free';
  if (requiresSpendConsent && !data.confirmPotentialCharges) {
    const estimateText = estimatedCost.usd === null ? estimatedCost.label : estimatedCost.usd.toFixed(2) + ' USD';
    res.status(402).json({
      error: spec.name + ' requires one-time approval before using provider credits or paid usage. Estimated cost for this generation: ' + estimateText + '. ' + (isLongVideo ? clipPlan.clips + ' separate scene clips will be submitted.' : ''),
      requiresConfirmation: true,
      pricingTier: spec.pricingTier,
      estimatedCostUsd: estimatedCost.usd,
      clipCount: clipPlan.clips,
    });
    return;
  }
  const started = Date.now();
  try {
    let finalRow;

    if (clipPlan.isStitched && adapter.poll) {
      const submittedClips: {
        index: number;
        durationSec: number;
        externalJobId: string | null;
        pollUrl: string | null;
        status: 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';
        outputVideoUrl: string | null;
        errorMessage: string | null;
      }[] = new Array(clipPlan.clips);
      let nextClipIndex = 0;
      const submitWorker = async () => {
        while (true) {
          const idx = nextClipIndex++;
          if (idx >= clipPlan.clipDurations.length) return;
          const clipDur = clipPlan.clipDurations[idx];
          try {
            const clipOut = await adapter.submit({
              apiKey,
              apiModelId: spec.apiModelId!,
              mode: data.mode,
              prompt: data.scenePrompts?.[idx] ?? buildStitchPrompt(effectivePrompt, idx, clipPlan.clips),
              aspectRatio: effectiveAspect,
              durationSec: clipDur,
              resolution: effectiveResolution,
              referenceImageDataUrl: data.referenceImageDataUrl,
              sourceVideoUrl: data.sourceVideoUrl,
              cameraMotion: data.cameraMotion,
              generateAudio: data.generateAudio,
            });
            submittedClips[idx] = {
              index: idx, durationSec: clipDur, externalJobId: clipOut.externalJobId,
              pollUrl: clipOut.pollUrl ?? null, status: clipOut.status,
              outputVideoUrl: clipOut.outputVideoUrl ?? null, errorMessage: clipOut.errorMessage ?? null,
            };
          } catch (clipError) {
            submittedClips[idx] = {
              index: idx, durationSec: clipDur, externalJobId: null, pollUrl: null,
              status: 'failed', outputVideoUrl: null,
              errorMessage: clipError instanceof Error ? clipError.message.slice(0, 500) : 'Scene submission failed.',
            };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, clipPlan.clips) }, () => submitWorker()));

      const hasFailure = submittedClips.some((c) => c.status === 'failed');
      finalRow = await createVideoJobRow({
        userId: req.dbUser!.id,
        providerId: spec.providerId,
        modelId: spec.id,
        modelName: spec.name,
        mode: data.mode,
        prompt: data.prompt,
        enhancedPrompt: data.enhancedPrompt ?? null,
        style: data.style ?? null,
        aspectRatio: effectiveAspect,
        durationSec: data.durationSec,
        resolution: effectiveResolution,
        status: hasFailure ? 'failed' : 'queued',
        externalJobId: encodeStitchEnvelope(submittedClips),
        pollUrl: null,
        outputVideoUrl: null,
        errorMessage: submittedClips.find((c) => c.errorMessage)?.errorMessage ?? null,
      });
    } else {
      const submitted = await adapter.submit({
        apiKey,
        apiModelId: spec.apiModelId,
        mode: data.mode,
        prompt: effectivePrompt,
        aspectRatio: effectiveAspect,
        durationSec: data.durationSec,
        resolution: effectiveResolution,
        referenceImageDataUrl: data.referenceImageDataUrl,
        sourceVideoUrl: data.sourceVideoUrl,
            cameraMotion: data.cameraMotion,
            generateAudio: data.generateAudio,
      });

      const row = await createVideoJobRow({
        userId: req.dbUser!.id,
        providerId: spec.providerId,
        modelId: spec.id,
        modelName: spec.name,
        mode: data.mode,
        prompt: data.prompt,
        enhancedPrompt: data.enhancedPrompt ?? null,
        style: data.style ?? null,
        aspectRatio: effectiveAspect,
        durationSec: data.durationSec,
        resolution: effectiveResolution,
        status: submitted.status,
        externalJobId: submitted.externalJobId,
        pollUrl: submitted.pollUrl ?? null,
        outputVideoUrl: submitted.outputVideoUrl ?? null,
        errorMessage: submitted.errorMessage ?? null,
      });

      finalRow = row;
      if (submitted.videoBuffer) {
        const filename = await saveVideoBuffer(row.id, submitted.videoBuffer);
        const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
          localFilename: filename,
          status: 'succeeded',
        });
        if (updated) finalRow = updated;
      } else if (submitted.status === 'succeeded' && submitted.outputVideoUrl) {
        // Persist immediate provider outputs locally so CDN URLs do not become
        // the only copy in a user's video history.
        try {
          const outputHosts =
            spec.providerId === 'replicate'
              ? ['replicate.delivery']
              : spec.providerId === 'fal'
                ? ['fal.media']
                : [];
          if (outputHosts.length === 0) {
            throw new Error('No trusted archival host is configured for this provider.');
          }
          const downloaded = await downloadRemoteVideoBuffer(submitted.outputVideoUrl, outputHosts);
          const filename = await saveVideoBuffer(row.id, downloaded.buffer);
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            localFilename: filename,
            outputVideoUrl: null,
            status: 'succeeded',
          });
          if (updated) finalRow = updated;
        } catch (downloadError) {
          console.warn(
            'Video rendered successfully but could not be cached locally:',
            downloadError,
          );
        }
      }
    }

    await recordUsageLog({
      userId: req.dbUser!.id,
      providerId: spec.providerId,
      modelId: spec.apiModelId,
      category: 'video',
      taskType: data.mode,
      inputTokensEst: Math.ceil(effectivePrompt.length / 4),
      outputTokensEst: 0,
      latencyMs: Date.now() - started,
      status: finalRow.status === 'failed' ? 'error' : 'ok',
    });

    res.status(201).json({ job: serializeVideoJob(finalRow) });
  } catch (error) {
    console.error('Video job submission error:', error);
    const message = error instanceof Error ? error.message : 'Video generation submission failed.';
    await recordUsageLog({
      userId: req.dbUser!.id,
      providerId: spec.providerId,
      modelId: spec.apiModelId,
      category: 'video',
      taskType: data.mode,
      inputTokensEst: Math.ceil(effectivePrompt.length / 4),
      outputTokensEst: 0,
      latencyMs: Date.now() - started,
      status: 'error',
    });
    res.status(502).json({ error: message });
  }
});

app.get('/api/video/jobs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await listVideoJobsForUser(req.dbUser!.id);
    res.json({ jobs: rows.map(serializeVideoJob) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list video jobs.' });
  }
});

app.get('/api/video/jobs/:id', requireAuth, videoPollLimiter, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid video job ID.' });
    return;
  }

  try {
    let row = await getVideoJobForUser(req.dbUser!.id, idParse.data);
    if (!row) {
      res.status(404).json({ error: 'Video job not found.' });
      return;
    }

    if ((row.status === 'queued' || row.status === 'processing') && row.externalJobId) {
      const adapter = getVideoAdapter(row.providerId);
      const { decryptedKeys } = await resolveProvidersForUser(req.dbUser!.id);
      const apiKey = isThirdPartyProvider(row.providerId)
        ? decryptedKeys.get(row.providerId)
        : undefined;

      const stitchEnvelope = parseStitchEnvelope(row.externalJobId);

      if (stitchEnvelope && adapter?.poll && apiKey) {
        const updatedClips = await Promise.all(
          stitchEnvelope.clips.map(async (clip) => {
            if (
              clip.status === 'succeeded' ||
              clip.status === 'failed' ||
              clip.status === 'canceled' ||
              !clip.externalJobId
            ) {
              return clip;
            }
            const polled = await adapter.poll!(apiKey, clip.externalJobId, clip.pollUrl);
            return {
              ...clip,
              status: polled.status,
              outputVideoUrl: polled.outputVideoUrl ?? clip.outputVideoUrl,
              errorMessage: polled.errorMessage ?? clip.errorMessage,
            };
          }),
        );

        const failedClip = updatedClips.find(
          (c) => c.status === 'failed' || c.status === 'canceled',
        );
        const allSucceeded = updatedClips.every((c) => c.status === 'succeeded' && c.outputVideoUrl);
        const encoded = encodeStitchEnvelope(updatedClips);

        if (failedClip) {
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            status: 'failed',
            externalJobId: encoded,
            errorMessage:
              failedClip.errorMessage || `Clip ${failedClip.index + 1} failed during rendering.`,
          });
          if (updated) row = updated;
        } else if (allSucceeded) {
          if (!activeStitchJobs.has(row.id)) {
            activeStitchJobs.add(row.id);
            try {
              const stitched = await downloadAndStitchClips(
                row.id,
                updatedClips.map((c) => c.outputVideoUrl!),
              );
              const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
                status: 'succeeded',
                localFilename: stitched.filename,
                externalJobId: encoded,
                errorMessage: null,
              });
              if (updated) row = updated;
            } catch (stitchErr) {
              const msg =
                stitchErr instanceof Error ? stitchErr.message : 'Failed to stitch video clips.';
              const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
                status: 'failed',
                externalJobId: encoded,
                errorMessage: msg,
              });
              if (updated) row = updated;
            } finally {
              activeStitchJobs.delete(row.id);
            }
          } else {
            const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
              status: 'processing',
              externalJobId: encoded,
            });
            if (updated) row = updated;
          }
        } else {
          const anyProcessing = updatedClips.some(
            (c) => c.status === 'processing' || c.status === 'succeeded',
          );
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            status: anyProcessing ? 'processing' : 'queued',
            externalJobId: encoded,
          });
          if (updated) row = updated;
        }
      } else if (adapter?.poll && apiKey) {
        const polled = await adapter.poll(apiKey, row.externalJobId, row.pollUrl);
        const outputUrl = polled.outputVideoUrl ?? row.outputVideoUrl;

        if (polled.status === 'succeeded' && outputUrl && !row.localFilename) {
          try {
            const outputHosts =
              row.providerId === 'replicate'
                ? ['replicate.delivery']
                : row.providerId === 'fal'
                  ? ['fal.media']
                  : [];
            if (outputHosts.length === 0) {
              throw new Error('No trusted archival host is configured for this provider.');
            }
            const downloaded = await downloadRemoteVideoBuffer(outputUrl, outputHosts);
            const filename = await saveVideoBuffer(row.id, downloaded.buffer);
            const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
              status: 'succeeded',
              localFilename: filename,
              outputVideoUrl: null,
              errorMessage: null,
            });
            if (updated) row = updated;
          } catch (downloadError) {
            // Keep the provider URL playable if archival fails; do not turn a
            // successful generation into a failed job because of storage trouble.
            console.warn('Could not cache completed provider video locally:', downloadError);
            const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
              status: 'succeeded',
              outputVideoUrl: outputUrl,
              errorMessage: polled.errorMessage ?? row.errorMessage,
            });
            if (updated) row = updated;
          }
        } else {
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            status: polled.status,
            outputVideoUrl: outputUrl,
            errorMessage: polled.errorMessage ?? row.errorMessage,
          });
          if (updated) row = updated;
        }
      }
    }

    res.json({ job: serializeVideoJob(row) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to check video job.' });
  }
});

app.delete('/api/video/jobs/:id', requireAuth, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid video job ID.' });
    return;
  }

  try {
    const deleted = await deleteVideoJobForUser(req.dbUser!.id, idParse.data);
    if (!deleted) {
      res.status(404).json({ error: 'Video job not found.' });
      return;
    }
    await deleteLocalVideo(deleted.localFilename);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete video job.' });
  }
});

app.get('/api/video/media/:id', async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid video ID.' });
    return;
  }

  try {
    const row = await getVideoJobById(idParse.data);
    if (!row || !row.localFilename) {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }

    const token = typeof req.query['t'] === 'string' ? req.query['t'] : '';
    const authorizedBySession = req.dbUser?.id === row.userId;
    const authorizedByToken = token ? verifySignedMediaToken(row.id, row.userId, token) : false;

    if (!authorizedBySession && !authorizedByToken) {
      res.status(401).json({ error: 'Unauthorized video access.' });
      return;
    }

    // Signed media URLs are bearer credentials, so prevent shared/browser cache reuse.
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');

    const safePath = resolveSafeVideoPath(row.localFilename);
    if (!fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Temporary video file expired or missing.' });
      return;
    }

    const stat = fs.statSync(safePath);
    const totalSize = stat.size;
    const rangeHeader = req.headers.range;
    const wantsDownload = req.query['download'] === '1';

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    if (wantsDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="all-ai-${row.id}.mp4"`);
    }

    if (rangeHeader) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
        if (start >= totalSize || end < start) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(safePath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(safePath).pipe(res);
  } catch (error) {
    console.error('Video media stream error:', error);
    res.status(500).json({ error: 'Failed to stream video.' });
  }
});

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ALL AI server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
 + estimatedCost.usd.toFixed(2);
    res.status(402).json({
      error: spec.name + ' requires one-time approval before using provider credits or paid usage. Estimated cost for this generation: ' + estimateText + '. ' + (isLongVideo ? clipPlan.clips + ' separate scene clips will be submitted.' : ''),
      requiresConfirmation: true,
      pricingTier: spec.pricingTier,
      estimatedCostUsd: estimatedCost.usd,
      clipCount: clipPlan.clips,
    });
    return;
  }

  const started = Date.now();
  try {
    let finalRow;

    if (clipPlan.isStitched && adapter.poll) {
      const submittedClips = await Promise.all(
        clipPlan.clipDurations.map(async (clipDur, idx) => {
          const clipOut = await adapter.submit({
            apiKey,
            apiModelId: spec.apiModelId!,
            mode: data.mode,
            prompt: data.scenePrompts?.[idx] ?? buildStitchPrompt(effectivePrompt, idx, clipPlan.clips),
            aspectRatio: effectiveAspect,
            durationSec: clipDur,
            resolution: effectiveResolution,
            referenceImageDataUrl: data.referenceImageDataUrl,
            sourceVideoUrl: data.sourceVideoUrl,
            cameraMotion: data.cameraMotion,
            generateAudio: data.generateAudio,
          });
          return {
            index: idx,
            durationSec: clipDur,
            externalJobId: clipOut.externalJobId,
            pollUrl: clipOut.pollUrl ?? null,
            status: clipOut.status,
            outputVideoUrl: clipOut.outputVideoUrl ?? null,
            errorMessage: clipOut.errorMessage ?? null,
          };
        }),
      );

      const hasFailure = submittedClips.some((c) => c.status === 'failed');
      finalRow = await createVideoJobRow({
        userId: req.dbUser!.id,
        providerId: spec.providerId,
        modelId: spec.id,
        modelName: spec.name,
        mode: data.mode,
        prompt: data.prompt,
        enhancedPrompt: data.enhancedPrompt ?? null,
        style: data.style ?? null,
        aspectRatio: effectiveAspect,
        durationSec: data.durationSec,
        resolution: effectiveResolution,
        status: hasFailure ? 'failed' : 'queued',
        externalJobId: encodeStitchEnvelope(submittedClips),
        pollUrl: null,
        outputVideoUrl: null,
        errorMessage: submittedClips.find((c) => c.errorMessage)?.errorMessage ?? null,
      });
    } else {
      const submitted = await adapter.submit({
        apiKey,
        apiModelId: spec.apiModelId,
        mode: data.mode,
        prompt: effectivePrompt,
        aspectRatio: effectiveAspect,
        durationSec: data.durationSec,
        resolution: effectiveResolution,
        referenceImageDataUrl: data.referenceImageDataUrl,
        sourceVideoUrl: data.sourceVideoUrl,
            cameraMotion: data.cameraMotion,
            generateAudio: data.generateAudio,
      });

      const row = await createVideoJobRow({
        userId: req.dbUser!.id,
        providerId: spec.providerId,
        modelId: spec.id,
        modelName: spec.name,
        mode: data.mode,
        prompt: data.prompt,
        enhancedPrompt: data.enhancedPrompt ?? null,
        style: data.style ?? null,
        aspectRatio: effectiveAspect,
        durationSec: data.durationSec,
        resolution: effectiveResolution,
        status: submitted.status,
        externalJobId: submitted.externalJobId,
        pollUrl: submitted.pollUrl ?? null,
        outputVideoUrl: submitted.outputVideoUrl ?? null,
        errorMessage: submitted.errorMessage ?? null,
      });

      finalRow = row;
      if (submitted.videoBuffer) {
        const filename = await saveVideoBuffer(row.id, submitted.videoBuffer);
        const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
          localFilename: filename,
          status: 'succeeded',
        });
        if (updated) finalRow = updated;
      } else if (submitted.status === 'succeeded' && submitted.outputVideoUrl) {
        // Persist immediate provider outputs locally so CDN URLs do not become
        // the only copy in a user's video history.
        try {
          const outputHosts =
            spec.providerId === 'replicate'
              ? ['replicate.delivery']
              : spec.providerId === 'fal'
                ? ['fal.media']
                : [];
          if (outputHosts.length === 0) {
            throw new Error('No trusted archival host is configured for this provider.');
          }
          const downloaded = await downloadRemoteVideoBuffer(submitted.outputVideoUrl, outputHosts);
          const filename = await saveVideoBuffer(row.id, downloaded.buffer);
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            localFilename: filename,
            outputVideoUrl: null,
            status: 'succeeded',
          });
          if (updated) finalRow = updated;
        } catch (downloadError) {
          console.warn(
            'Video rendered successfully but could not be cached locally:',
            downloadError,
          );
        }
      }
    }

    await recordUsageLog({
      userId: req.dbUser!.id,
      providerId: spec.providerId,
      modelId: spec.apiModelId,
      category: 'video',
      taskType: data.mode,
      inputTokensEst: Math.ceil(effectivePrompt.length / 4),
      outputTokensEst: 0,
      latencyMs: Date.now() - started,
      status: finalRow.status === 'failed' ? 'error' : 'ok',
    });

    res.status(201).json({ job: serializeVideoJob(finalRow) });
  } catch (error) {
    console.error('Video job submission error:', error);
    const message = error instanceof Error ? error.message : 'Video generation submission failed.';
    await recordUsageLog({
      userId: req.dbUser!.id,
      providerId: spec.providerId,
      modelId: spec.apiModelId,
      category: 'video',
      taskType: data.mode,
      inputTokensEst: Math.ceil(effectivePrompt.length / 4),
      outputTokensEst: 0,
      latencyMs: Date.now() - started,
      status: 'error',
    });
    res.status(502).json({ error: message });
  }
});

app.get('/api/video/jobs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await listVideoJobsForUser(req.dbUser!.id);
    res.json({ jobs: rows.map(serializeVideoJob) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list video jobs.' });
  }
});

app.get('/api/video/jobs/:id', requireAuth, videoPollLimiter, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid video job ID.' });
    return;
  }

  try {
    let row = await getVideoJobForUser(req.dbUser!.id, idParse.data);
    if (!row) {
      res.status(404).json({ error: 'Video job not found.' });
      return;
    }

    if ((row.status === 'queued' || row.status === 'processing') && row.externalJobId) {
      const adapter = getVideoAdapter(row.providerId);
      const { decryptedKeys } = await resolveProvidersForUser(req.dbUser!.id);
      const apiKey = isThirdPartyProvider(row.providerId)
        ? decryptedKeys.get(row.providerId)
        : undefined;

      const stitchEnvelope = parseStitchEnvelope(row.externalJobId);

      if (stitchEnvelope && adapter?.poll && apiKey) {
        const updatedClips = await Promise.all(
          stitchEnvelope.clips.map(async (clip) => {
            if (
              clip.status === 'succeeded' ||
              clip.status === 'failed' ||
              clip.status === 'canceled' ||
              !clip.externalJobId
            ) {
              return clip;
            }
            const polled = await adapter.poll!(apiKey, clip.externalJobId, clip.pollUrl);
            return {
              ...clip,
              status: polled.status,
              outputVideoUrl: polled.outputVideoUrl ?? clip.outputVideoUrl,
              errorMessage: polled.errorMessage ?? clip.errorMessage,
            };
          }),
        );

        const failedClip = updatedClips.find(
          (c) => c.status === 'failed' || c.status === 'canceled',
        );
        const allSucceeded = updatedClips.every((c) => c.status === 'succeeded' && c.outputVideoUrl);
        const encoded = encodeStitchEnvelope(updatedClips);

        if (failedClip) {
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            status: 'failed',
            externalJobId: encoded,
            errorMessage:
              failedClip.errorMessage || `Clip ${failedClip.index + 1} failed during rendering.`,
          });
          if (updated) row = updated;
        } else if (allSucceeded) {
          if (!activeStitchJobs.has(row.id)) {
            activeStitchJobs.add(row.id);
            try {
              const stitched = await downloadAndStitchClips(
                row.id,
                updatedClips.map((c) => c.outputVideoUrl!),
              );
              const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
                status: 'succeeded',
                localFilename: stitched.filename,
                externalJobId: encoded,
                errorMessage: null,
              });
              if (updated) row = updated;
            } catch (stitchErr) {
              const msg =
                stitchErr instanceof Error ? stitchErr.message : 'Failed to stitch video clips.';
              const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
                status: 'failed',
                externalJobId: encoded,
                errorMessage: msg,
              });
              if (updated) row = updated;
            } finally {
              activeStitchJobs.delete(row.id);
            }
          } else {
            const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
              status: 'processing',
              externalJobId: encoded,
            });
            if (updated) row = updated;
          }
        } else {
          const anyProcessing = updatedClips.some(
            (c) => c.status === 'processing' || c.status === 'succeeded',
          );
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            status: anyProcessing ? 'processing' : 'queued',
            externalJobId: encoded,
          });
          if (updated) row = updated;
        }
      } else if (adapter?.poll && apiKey) {
        const polled = await adapter.poll(apiKey, row.externalJobId, row.pollUrl);
        const outputUrl = polled.outputVideoUrl ?? row.outputVideoUrl;

        if (polled.status === 'succeeded' && outputUrl && !row.localFilename) {
          try {
            const outputHosts =
              row.providerId === 'replicate'
                ? ['replicate.delivery']
                : row.providerId === 'fal'
                  ? ['fal.media']
                  : [];
            if (outputHosts.length === 0) {
              throw new Error('No trusted archival host is configured for this provider.');
            }
            const downloaded = await downloadRemoteVideoBuffer(outputUrl, outputHosts);
            const filename = await saveVideoBuffer(row.id, downloaded.buffer);
            const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
              status: 'succeeded',
              localFilename: filename,
              outputVideoUrl: null,
              errorMessage: null,
            });
            if (updated) row = updated;
          } catch (downloadError) {
            // Keep the provider URL playable if archival fails; do not turn a
            // successful generation into a failed job because of storage trouble.
            console.warn('Could not cache completed provider video locally:', downloadError);
            const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
              status: 'succeeded',
              outputVideoUrl: outputUrl,
              errorMessage: polled.errorMessage ?? row.errorMessage,
            });
            if (updated) row = updated;
          }
        } else {
          const updated = await updateVideoJobRow(req.dbUser!.id, row.id, {
            status: polled.status,
            outputVideoUrl: outputUrl,
            errorMessage: polled.errorMessage ?? row.errorMessage,
          });
          if (updated) row = updated;
        }
      }
    }

    res.json({ job: serializeVideoJob(row) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to check video job.' });
  }
});

app.delete('/api/video/jobs/:id', requireAuth, async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid video job ID.' });
    return;
  }

  try {
    const deleted = await deleteVideoJobForUser(req.dbUser!.id, idParse.data);
    if (!deleted) {
      res.status(404).json({ error: 'Video job not found.' });
      return;
    }
    await deleteLocalVideo(deleted.localFilename);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete video job.' });
  }
});

app.get('/api/video/media/:id', async (req: AuthRequest, res) => {
  const idParse = z.string().uuid().safeParse(req.params['id']);
  if (!idParse.success) {
    res.status(400).json({ error: 'Invalid video ID.' });
    return;
  }

  try {
    const row = await getVideoJobById(idParse.data);
    if (!row || !row.localFilename) {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }

    const token = typeof req.query['t'] === 'string' ? req.query['t'] : '';
    const authorizedBySession = req.dbUser?.id === row.userId;
    const authorizedByToken = token ? verifySignedMediaToken(row.id, row.userId, token) : false;

    if (!authorizedBySession && !authorizedByToken) {
      res.status(401).json({ error: 'Unauthorized video access.' });
      return;
    }

    // Signed media URLs are bearer credentials, so prevent shared/browser cache reuse.
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');

    const safePath = resolveSafeVideoPath(row.localFilename);
    if (!fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Temporary video file expired or missing.' });
      return;
    }

    const stat = fs.statSync(safePath);
    const totalSize = stat.size;
    const rangeHeader = req.headers.range;
    const wantsDownload = req.query['download'] === '1';

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    if (wantsDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="all-ai-${row.id}.mp4"`);
    }

    if (rangeHeader) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
        if (start >= totalSize || end < start) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(safePath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(safePath).pipe(res);
  } catch (error) {
    console.error('Video media stream error:', error);
    res.status(500).json({ error: 'Failed to stream video.' });
  }
});

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ALL AI server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
