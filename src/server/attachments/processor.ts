import path from 'node:path';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type { ChatAttachmentKind } from '../../types/ecosystem.ts';
import { getAudioGeminiClient, getGeminiClient, isGeminiConfigured } from '../providers/gemini.ts';

export interface AllowedFileSpec {
  extension: string;
  mimeType: string;
  fileKind: ChatAttachmentKind;
  maxBytes: number;
  label: string;
}

const MB = 1024 * 1024;

export const ALLOWED_FILE_SPECS: Record<string, AllowedFileSpec> = {
  // Documents
  pdf: {
    extension: 'pdf',
    mimeType: 'application/pdf',
    fileKind: 'document',
    maxBytes: 15 * MB,
    label: 'PDF Document',
  },
  docx: {
    extension: 'docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    fileKind: 'document',
    maxBytes: 10 * MB,
    label: 'Word Document',
  },
  txt: {
    extension: 'txt',
    mimeType: 'text/plain',
    fileKind: 'document',
    maxBytes: 5 * MB,
    label: 'Text File',
  },
  md: {
    extension: 'md',
    mimeType: 'text/markdown',
    fileKind: 'document',
    maxBytes: 5 * MB,
    label: 'Markdown Document',
  },
  // Spreadsheets
  csv: {
    extension: 'csv',
    mimeType: 'text/csv',
    fileKind: 'spreadsheet',
    maxBytes: 5 * MB,
    label: 'CSV Spreadsheet',
  },
  xlsx: {
    extension: 'xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileKind: 'spreadsheet',
    maxBytes: 10 * MB,
    label: 'Excel Spreadsheet',
  },
  // Images
  png: {
    extension: 'png',
    mimeType: 'image/png',
    fileKind: 'image',
    maxBytes: 10 * MB,
    label: 'PNG Image',
  },
  jpg: {
    extension: 'jpg',
    mimeType: 'image/jpeg',
    fileKind: 'image',
    maxBytes: 10 * MB,
    label: 'JPEG Image',
  },
  jpeg: {
    extension: 'jpeg',
    mimeType: 'image/jpeg',
    fileKind: 'image',
    maxBytes: 10 * MB,
    label: 'JPEG Image',
  },
  webp: {
    extension: 'webp',
    mimeType: 'image/webp',
    fileKind: 'image',
    maxBytes: 10 * MB,
    label: 'WEBP Image',
  },
  // Code
  py: {
    extension: 'py',
    mimeType: 'text/x-python',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'Python Source',
  },
  js: {
    extension: 'js',
    mimeType: 'text/javascript',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'JavaScript Source',
  },
  ts: {
    extension: 'ts',
    mimeType: 'text/typescript',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'TypeScript Source',
  },
  html: {
    extension: 'html',
    mimeType: 'text/html',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'HTML Document',
  },
  css: {
    extension: 'css',
    mimeType: 'text/css',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'CSS Stylesheet',
  },
  json: {
    extension: 'json',
    mimeType: 'application/json',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'JSON Data',
  },
  sql: {
    extension: 'sql',
    mimeType: 'application/sql',
    fileKind: 'code',
    maxBytes: 5 * MB,
    label: 'SQL Script',
  },
  // Audio
  mp3: {
    extension: 'mp3',
    mimeType: 'audio/mp3',
    fileKind: 'audio',
    maxBytes: 20 * MB,
    label: 'MP3 Audio',
  },
  wav: {
    extension: 'wav',
    mimeType: 'audio/wav',
    fileKind: 'audio',
    maxBytes: 20 * MB,
    label: 'WAV Audio',
  },
  m4a: {
    extension: 'm4a',
    mimeType: 'audio/mp4',
    fileKind: 'audio',
    maxBytes: 20 * MB,
    label: 'M4A Audio',
  },
  // Video
  mp4: {
    extension: 'mp4',
    mimeType: 'video/mp4',
    fileKind: 'video',
    maxBytes: 20 * MB,
    label: 'MP4 Video',
  },
  webm: {
    extension: 'webm',
    mimeType: 'video/webm',
    fileKind: 'video',
    maxBytes: 20 * MB,
    label: 'WEBM Video',
  },
};

export function sanitizeDisplayFilename(raw: string): string {
  const base = path.basename(raw || 'upload')
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]+/g, '_')
    .trim();
  return base.slice(0, 180) || 'upload';
}

export function getExtensionFromName(filename: string): string {
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  return ext;
}

function isProbablyUtf8Text(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0x00) return false;
  }
  return true;
}

function validateMagicBytes(spec: AllowedFileSpec, buf: Buffer): string | null {
  if (buf.length === 0) return 'File is empty.';
  switch (spec.extension) {
    case 'pdf':
      if (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return 'Invalid PDF header. The file does not appear to be a valid PDF.';
      }
      return null;
    case 'docx':
    case 'xlsx':
      // OOXML ZIP header: PK\x03\x04 or PK\x05\x06
      if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
        return `Invalid ${spec.extension.toUpperCase()} archive signature.`;
      }
      return null;
    case 'png':
      if (
        buf.length < 8 ||
        buf[0] !== 0x89 ||
        buf[1] !== 0x50 ||
        buf[2] !== 0x4e ||
        buf[3] !== 0x47
      ) {
        return 'Invalid PNG image signature.';
      }
      return null;
    case 'jpg':
    case 'jpeg':
      if (buf.length < 3 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
        return 'Invalid JPEG image signature.';
      }
      return null;
    case 'webp':
      if (
        buf.length < 12 ||
        buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        buf.subarray(8, 12).toString('ascii') !== 'WEBP'
      ) {
        return 'Invalid WEBP image signature.';
      }
      return null;
    case 'wav':
      if (
        buf.length < 12 ||
        buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        buf.subarray(8, 12).toString('ascii') !== 'WAVE'
      ) {
        return 'Invalid WAV audio signature.';
      }
      return null;
    case 'mp3': {
      const hasId3 = buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3';
      const hasFrameSync = buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      if (!hasId3 && !hasFrameSync) {
        return 'Invalid MP3 audio signature.';
      }
      return null;
    }
    case 'm4a':
    case 'mp4':
      if (buf.length < 8 || buf.subarray(4, 8).toString('ascii') !== 'ftyp') {
        return `Invalid ${spec.extension.toUpperCase()} media container signature.`;
      }
      return null;
    case 'webm':
      if (
        buf.length < 4 ||
        buf[0] !== 0x1a ||
        buf[1] !== 0x45 ||
        buf[2] !== 0xdf ||
        buf[3] !== 0xa3
      ) {
        return 'Invalid WEBM media container signature.';
      }
      return null;
    default:
      // Text, markdown, csv, and code files
      if (!isProbablyUtf8Text(buf)) {
        return 'Binary content detected in a text or code file.';
      }
      return null;
  }
}

export function validateIncomingFile(
  originalName: string,
  buffer: Buffer,
): { ok: true; spec: AllowedFileSpec; safeName: string } | { ok: false; error: string } {
  const safeName = sanitizeDisplayFilename(originalName);
  const ext = getExtensionFromName(safeName);
  const spec = ALLOWED_FILE_SPECS[ext];
  if (!spec) {
    return {
      ok: false,
      error: `Unsupported file type ".${ext || 'unknown'}". Allowed formats: PDF, DOCX, TXT, MD, CSV, XLSX, PNG, JPG, JPEG, WEBP, PY, JS, TS, HTML, CSS, JSON, SQL, MP3, WAV, M4A, MP4, WEBM.`,
    };
  }
  if (buffer.length > spec.maxBytes) {
    const maxMb = Math.round(spec.maxBytes / MB);
    return {
      ok: false,
      error: `${safeName} exceeds the ${maxMb} MB limit for ${spec.label} files.`,
    };
  }
  const magicErr = validateMagicBytes(spec, buffer);
  if (magicErr) {
    return { ok: false, error: `${safeName}: ${magicErr}` };
  }
  return { ok: true, spec, safeName };
}

function escapeMdCell(val: unknown): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
  return str.length > 120 ? `${str.slice(0, 117)}...` : str;
}

function formatSheetAsMarkdown(name: string, rows: unknown[][], maxPreviewRows = 80): string {
  if (rows.length === 0) return `### Sheet: ${name}\n(empty sheet)`;
  const maxCols = Math.min(20, Math.max(...rows.slice(0, 50).map((r) => r.length), 1));
  const header = rows[0].slice(0, maxCols).map((cell, idx) => escapeMdCell(cell) || `Col ${idx + 1}`);
  const sep = header.map(() => '---');
  const dataRows = rows.slice(1, maxPreviewRows + 1).map((r) => {
    const padded = Array.from({ length: maxCols }, (_, i) => escapeMdCell(r[i] ?? ''));
    return `| ${padded.join(' | ')} |`;
  });
  const totalDataRows = Math.max(0, rows.length - 1);
  const truncNote =
    totalDataRows > maxPreviewRows
      ? `\n\n*(Showing first ${maxPreviewRows} of ${totalDataRows} rows and up to ${maxCols} columns)*`
      : '';
  return `### Sheet: ${name} (${totalDataRows} rows × ${maxCols} cols)\n| ${header.join(' | ')} |\n| ${sep.join(' | ')} |\n${dataRows.join('\n')}${truncNote}`;
}

export interface FileProcessResult {
  status: 'ready' | 'failed';
  extractedText: string | null;
  extractionSummary: string;
  processorModel: string;
  errorMessage?: string;
}

const MAX_EXTRACTED_CHARS = 80_000;

export async function processUploadedFile(
  spec: AllowedFileSpec,
  buffer: Buffer,
  safeName: string,
): Promise<FileProcessResult> {
  try {
    // 1. Plain text & Markdown
    if (spec.extension === 'txt' || spec.extension === 'md') {
      const text = buffer.toString('utf8');
      const lines = text.split(/\r?\n/).length;
      const truncated = text.length > MAX_EXTRACTED_CHARS;
      return {
        status: 'ready',
        extractedText: truncated ? text.slice(0, MAX_EXTRACTED_CHARS) : text,
        extractionSummary: `${lines.toLocaleString()} lines · ${text.length.toLocaleString()} chars${truncated ? ' (truncated for context)' : ''}`,
        processorModel: 'UTF-8 Text Parser',
      };
    }

    // 2. Code files
    if (spec.fileKind === 'code') {
      const text = buffer.toString('utf8');
      const lines = text.split(/\r?\n/).length;
      let extra = '';
      if (spec.extension === 'json') {
        try {
          JSON.parse(text);
          extra = ' · valid JSON';
        } catch (err) {
          extra = ` · JSON syntax error: ${(err as Error).message.slice(0, 60)}`;
        }
      }
      const truncated = text.length > MAX_EXTRACTED_CHARS;
      return {
        status: 'ready',
        extractedText: truncated ? text.slice(0, MAX_EXTRACTED_CHARS) : text,
        extractionSummary: `${spec.extension.toUpperCase()} · ${lines.toLocaleString()} lines${extra}`,
        processorModel: 'Source Code Parser',
      };
    }

    // 3. DOCX documents (pure JS via mammoth)
    if (spec.extension === 'docx') {
      const result = await mammoth.extractRawText({ buffer });
      const text = (result.value || '').trim();
      if (!text) {
        return {
          status: 'ready',
          extractedText: '',
          extractionSummary: 'DOCX parsed — no readable text content found.',
          processorModel: 'Mammoth DOCX Extractor',
        };
      }
      const words = text.split(/\s+/).filter(Boolean).length;
      const truncated = text.length > MAX_EXTRACTED_CHARS;
      return {
        status: 'ready',
        extractedText: truncated ? text.slice(0, MAX_EXTRACTED_CHARS) : text,
        extractionSummary: `${words.toLocaleString()} words extracted from Word document${truncated ? ' (truncated)' : ''}`,
        processorModel: 'Mammoth DOCX Extractor',
      };
    }

    // 4. CSV & XLSX spreadsheets (pure JS via xlsx, formulas disabled)
    if (spec.extension === 'csv' || spec.extension === 'xlsx') {
      const workbook = XLSX.read(buffer, {
        type: 'buffer',
        cellFormula: false,
        cellHTML: false,
        sheetRows: 2000,
      });
      const sheetNames = workbook.SheetNames.slice(0, 8);
      if (sheetNames.length === 0) {
        return {
          status: 'failed',
          extractedText: null,
          extractionSummary: 'No sheets found.',
          processorModel: 'SheetJS Parser',
          errorMessage: 'The spreadsheet contains no readable sheets.',
        };
      }
      let totalRows = 0;
      const sections: string[] = [];
      for (const sName of sheetNames) {
        const sheet = workbook.Sheets[sName];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: '',
          blankrows: false,
        });
        totalRows += Math.max(0, rows.length - 1);
        sections.push(formatSheetAsMarkdown(sName, rows, 80));
      }
      const combined = sections.join('\n\n');
      const truncated = combined.length > MAX_EXTRACTED_CHARS;
      return {
        status: 'ready',
        extractedText: truncated ? combined.slice(0, MAX_EXTRACTED_CHARS) : combined,
        extractionSummary: `${sheetNames.length} sheet${sheetNames.length === 1 ? '' : 's'} · ${totalRows.toLocaleString()} data rows parsed`,
        processorModel: 'SheetJS Table Parser',
      };
    }

    // 5. PDF — native document block for Gemini; also report readiness honestly
    if (spec.extension === 'pdf') {
      if (!isGeminiConfigured()) {
        return {
          status: 'failed',
          extractedText: null,
          extractionSummary: 'PDF reading requires an active multimodal AI key.',
          processorModel: 'None configured',
          errorMessage: 'Server Gemini key is not configured for PDF analysis.',
        };
      }
      return {
        status: 'ready',
        extractedText: null, // Sent natively as PDF document bytes to Gemini
        extractionSummary: `PDF ready for native multimodal reading (${Math.max(1, Math.round(buffer.length / 1024))} KB)`,
        processorModel: 'Gemini Helium (Native PDF)',
      };
    }

    // 6. Images — native vision input for Gemini
    if (spec.fileKind === 'image') {
      if (!isGeminiConfigured()) {
        return {
          status: 'failed',
          extractedText: null,
          extractionSummary: 'Image analysis requires an active vision model.',
          processorModel: 'None configured',
          errorMessage: 'Server Gemini key is not configured for image vision analysis.',
        };
      }
      return {
        status: 'ready',
        extractedText: null, // Sent natively as image bytes to Gemini Vision
        extractionSummary: `${spec.label} ready for native vision analysis`,
        processorModel: 'Gemini Helium (Vision)',
      };
    }

    // 7. Audio — real transcription via gemini-3.5-transcribe (v1beta)
    if (spec.fileKind === 'audio') {
      if (!isGeminiConfigured()) {
        return {
          status: 'failed',
          extractedText: null,
          extractionSummary: 'Audio transcription requires an active Gemini key.',
          processorModel: 'None configured',
          errorMessage: 'Server Gemini key is not configured for audio transcription.',
        };
      }
      const audioAi = getAudioGeminiClient();
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            mime_type: spec.mimeType,
            data: buffer.toString('base64'),
          },
          {
            type: 'text',
            text: 'Provide an accurate, clean verbatim transcript of this audio. Preserve the original spoken language. Include brief speaker labels if multiple speakers are clearly distinguishable.',
          },
        ],
        store: false,
      });
      const transcript = (interaction.output_text ?? '').trim();
      const wordCount = transcript.split(/\s+/).filter(Boolean).length;
      return {
        status: 'ready',
        extractedText: transcript.slice(0, MAX_EXTRACTED_CHARS),
        extractionSummary:
          wordCount > 0
            ? `Transcribed ${wordCount.toLocaleString()} words via Gemini 3.5 Transcribe`
            : 'Audio processed — no clear speech detected.',
        processorModel: 'Gemini 3.5 Transcribe',
      };
    }

    // 8. Video — native multimodal input for Gemini Helium
    if (spec.fileKind === 'video') {
      if (!isGeminiConfigured()) {
        return {
          status: 'failed',
          extractedText: null,
          extractionSummary: 'Video analysis requires an active multimodal model.',
          processorModel: 'None configured',
          errorMessage: 'Server Gemini key is not configured for video understanding.',
        };
      }
      return {
        status: 'ready',
        extractedText: null, // Sent natively as video bytes to Gemini Helium
        extractionSummary: `${spec.label} ready for native multimodal video analysis`,
        processorModel: 'Gemini Helium (Video)',
      };
    }

    return {
      status: 'failed',
      extractedText: null,
      extractionSummary: 'Unsupported format.',
      processorModel: 'None',
      errorMessage: `No processor registered for ${safeName}.`,
    };
  } catch (error) {
    console.error(`File processing failed for ${safeName}:`, error);
    return {
      status: 'failed',
      extractedText: null,
      extractionSummary: 'Extraction failed.',
      processorModel: 'Processor Error',
      errorMessage:
        error instanceof Error ? error.message.slice(0, 240) : 'Could not process uploaded file.',
    };
  }
}

/**
 * Fallback extractor when a user explicitly selects a text-only third-party model
 * for an image, PDF, or video attachment. Never fakes content — uses real Gemini extraction.
 */
export async function extractBinaryAttachmentWithGemini(params: {
  fileKind: ChatAttachmentKind;
  mimeType: string;
  buffer: Buffer;
  originalName: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const blockType =
    params.fileKind === 'image'
      ? ('image' as const)
      : params.fileKind === 'video'
        ? ('video' as const)
        : ('document' as const);

  const instruction =
    params.fileKind === 'image'
      ? `Describe every important visual detail, visible text (OCR), charts, tables, UI elements, and numbers in "${params.originalName}" accurately so another AI model can answer questions about it.`
      : params.fileKind === 'video'
        ? `Summarize the scenes, timeline events, visible text, and key spoken/audio details in "${params.originalName}" accurately so another AI model can answer questions about it.`
        : `Extract the full readable text, tables, headings, and key numeric values from PDF "${params.originalName}" faithfully without summarizing away facts.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: blockType,
        mime_type: params.mimeType,
        data: params.buffer.toString('base64'),
      },
      { type: 'text', text: instruction },
    ],
    store: false,
    stream: false,
  });

  return (interaction.output_text ?? '').trim().slice(0, MAX_EXTRACTED_CHARS);
}
