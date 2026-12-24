import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { chatAttachments, conversations, messages } from './schema.ts';
import type { ChatAttachmentKind, ChatAttachmentStatus } from '../types/ecosystem.ts';

function dbError(label: string, error: unknown): Error {
  console.error(`${label}:`, error);
  return new Error('Database operation failed. Please try again later.', { cause: error });
}

export async function createAttachmentRow(params: {
  userId: number;
  conversationId?: string | null;
  messageId?: string | null;
  originalName: string;
  storageFilename: string;
  mimeType: string;
  fileKind: ChatAttachmentKind;
  extension: string;
  sizeBytes: number;
  status: ChatAttachmentStatus;
  extractedText?: string | null;
  extractionSummary?: string | null;
  processorModel?: string | null;
  errorMessage?: string | null;
}) {
  try {
    const [row] = await db
      .insert(chatAttachments)
      .values({
        userId: params.userId,
        conversationId: params.conversationId ?? null,
        messageId: params.messageId ?? null,
        originalName: params.originalName.slice(0, 240),
        storageFilename: params.storageFilename,
        mimeType: params.mimeType,
        fileKind: params.fileKind,
        extension: params.extension,
        sizeBytes: params.sizeBytes,
        status: params.status,
        extractedText: params.extractedText ?? null,
        extractionSummary: params.extractionSummary ?? null,
        processorModel: params.processorModel ?? null,
        errorMessage: params.errorMessage ?? null,
      })
      .returning();
    return row;
  } catch (error) {
    throw dbError('Create attachment failed', error);
  }
}

export async function updateAttachmentRow(
  userId: number,
  attachmentId: string,
  patch: Partial<{
    status: ChatAttachmentStatus;
    extractedText: string | null;
    extractionSummary: string | null;
    processorModel: string | null;
    errorMessage: string | null;
    conversationId: string | null;
    messageId: string | null;
  }>,
) {
  try {
    const [row] = await db
      .update(chatAttachments)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(chatAttachments.id, attachmentId), eq(chatAttachments.userId, userId)))
      .returning();
    return row ?? null;
  } catch (error) {
    throw dbError('Update attachment failed', error);
  }
}

export async function getAttachmentForUser(userId: number, attachmentId: string) {
  try {
    const [row] = await db
      .select()
      .from(chatAttachments)
      .where(and(eq(chatAttachments.id, attachmentId), eq(chatAttachments.userId, userId)))
      .limit(1);
    return row ?? null;
  } catch (error) {
    throw dbError('Get attachment failed', error);
  }
}

export async function getAttachmentById(attachmentId: string) {
  try {
    const [row] = await db
      .select()
      .from(chatAttachments)
      .where(eq(chatAttachments.id, attachmentId))
      .limit(1);
    return row ?? null;
  } catch (error) {
    throw dbError('Get attachment by ID failed', error);
  }
}

export async function listAttachmentsByIdsForUser(userId: number, ids: string[]) {
  if (ids.length === 0) return [];
  try {
    return await db
      .select()
      .from(chatAttachments)
      .where(and(eq(chatAttachments.userId, userId), inArray(chatAttachments.id, ids)));
  } catch (error) {
    throw dbError('List attachments by IDs failed', error);
  }
}

export async function listAttachmentsForConversation(userId: number, conversationId: string) {
  try {
    return await db
      .select()
      .from(chatAttachments)
      .where(
        and(
          eq(chatAttachments.userId, userId),
          eq(chatAttachments.conversationId, conversationId),
        ),
      )
      .orderBy(asc(chatAttachments.createdAt));
  } catch (error) {
    throw dbError('List conversation attachments failed', error);
  }
}

export async function linkAttachmentsToMessage(
  userId: number,
  attachmentIds: string[],
  conversationId: string,
  messageId: string,
) {
  if (attachmentIds.length === 0) return;
  try {
    await db
      .update(chatAttachments)
      .set({
        conversationId,
        messageId,
        updatedAt: new Date(),
      })
      .where(and(eq(chatAttachments.userId, userId), inArray(chatAttachments.id, attachmentIds)));
  } catch (error) {
    throw dbError('Link attachments to message failed', error);
  }
}

export async function deleteAttachmentForUser(userId: number, attachmentId: string) {
  try {
    const [deleted] = await db
      .delete(chatAttachments)
      .where(and(eq(chatAttachments.id, attachmentId), eq(chatAttachments.userId, userId)))
      .returning();
    return deleted ?? null;
  } catch (error) {
    throw dbError('Delete attachment failed', error);
  }
}

export async function listAttachmentFilenamesForConversation(
  userId: number,
  conversationId: string,
): Promise<string[]> {
  try {
    const rows = await db
      .select({ storageFilename: chatAttachments.storageFilename })
      .from(chatAttachments)
      .where(
        and(
          eq(chatAttachments.userId, userId),
          eq(chatAttachments.conversationId, conversationId),
        ),
      );
    return rows.map((r) => r.storageFilename);
  } catch (error) {
    console.error('List attachment filenames failed:', error);
    return [];
  }
}

export async function clearConversationMessagesForUser(userId: number, conversationId: string) {
  try {
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .limit(1);
    if (!conv) return null;

    const files = await listAttachmentFilenamesForConversation(userId, conversationId);
    await db.delete(chatAttachments).where(eq(chatAttachments.conversationId, conversationId));
    await db.delete(messages).where(eq(messages.conversationId, conversationId));
    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));
    return { deletedFilenames: files };
  } catch (error) {
    throw dbError('Clear conversation failed', error);
  }
}

export async function truncateConversationFromMessage(
  userId: number,
  conversationId: string,
  targetMessageId: string,
  inclusive: boolean,
) {
  try {
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .limit(1);
    if (!conv) return null;

    const [target] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, targetMessageId), eq(messages.conversationId, conversationId)))
      .limit(1);
    if (!target) return null;

    // Fetch messages strictly after target (or including target)
    const allMsgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.createdAt));

    const idx = allMsgs.findIndex((m) => m.id === targetMessageId);
    if (idx === -1) return null;

    const sliceStart = inclusive ? idx : idx + 1;
    const toDelete = allMsgs.slice(sliceStart).map((m) => m.id);
    const remaining = allMsgs.slice(0, sliceStart);

    // Keep attachments belonging to the target user message when editing/regenerating
    if (toDelete.length > 0) {
      await db
        .delete(messages)
        .where(and(eq(messages.conversationId, conversationId), inArray(messages.id, toDelete)));
    }

    // Re-ensure updated_at ticks
    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    return {
      target,
      remaining,
      deletedCount: toDelete.length,
    };
  } catch (error) {
    throw dbError('Truncate conversation failed', error);
  }
}

export async function getAttachmentCountsByConversation(userId: number): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  try {
    const rows = await db
      .select({ conversationId: chatAttachments.conversationId })
      .from(chatAttachments)
      .where(eq(chatAttachments.userId, userId))
      .orderBy(desc(chatAttachments.createdAt))
      .limit(1000);
    for (const r of rows) {
      if (r.conversationId) {
        counts.set(r.conversationId, (counts.get(r.conversationId) ?? 0) + 1);
      }
    }
  } catch (error) {
    console.error('Attachment counts query failed:', error);
  }
  return counts;
}

export async function getConversationMessagesSince(conversationId: string, since: Date) {
  return db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), gte(messages.createdAt, since)))
    .orderBy(asc(messages.createdAt));
}
