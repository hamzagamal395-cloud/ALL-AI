import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  ALLOWED_FILE_SPECS,
  processUploadedFile,
  validateZipArchiveBudget,
} from './processor.ts';

test('uses the patched official SheetJS release', () => {
  assert.equal(XLSX.version, '0.20.3');
});

function createZipArchiveMetadata(options: {
  compressedBytes: number;
  uncompressedBytes: number;
  entryCount?: number;
  fileName?: string;
  flags?: number;
  method?: number;
  diskNumber?: number;
  directoryDisk?: number;
}): Buffer {
  const entryCount = options.entryCount ?? 1;
  const fileName = Buffer.from(options.fileName ?? 'word/document.xml', 'utf8');
  const entry = Buffer.alloc(46 + fileName.length);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(options.flags ?? 0, 8); // flags
  entry.writeUInt16LE(options.method ?? 8, 10); // DEFLATE by default
  entry.writeUInt32LE(options.compressedBytes, 20);
  entry.writeUInt32LE(options.uncompressedBytes, 24);
  entry.writeUInt16LE(fileName.length, 28);
  entry.writeUInt16LE(0, 30); // extra
  entry.writeUInt16LE(0, 32); // comment
  fileName.copy(entry, 46);

  const centralDirectory = Buffer.concat(Array.from({ length: entryCount }, () => entry));
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(options.diskNumber ?? 0, 4);
  eocd.writeUInt16LE(options.directoryDisk ?? 0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(0, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([centralDirectory, eocd]);
}

test('accepts normal OOXML ZIP metadata', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 10_000,
    uncompressedBytes: 100_000,
  });
  assert.equal(validateZipArchiveBudget(archive), null);
});

test('rejects a ZIP entry with an extreme decompression ratio', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 10,
    uncompressedBytes: 1_000_000,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /excessive compression ratio/);
});

test('rejects an oversized uncompressed ZIP entry', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 10_000_000,
    uncompressedBytes: 60 * 1024 * 1024,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /50 MB per-entry/);
});

test('rejects a ZIP whose combined uncompressed size exceeds 100 MB', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 1_000_000,
    uncompressedBytes: 40 * 1024 * 1024,
    entryCount: 3,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /100 MB total extraction limit/);
});

test('rejects ZIP archives with too many central directory entries', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 1,
    uncompressedBytes: 1,
    entryCount: 2001,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /too many entries/);
});

test('accepts stored ZIP entries as well as DEFLATE entries', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 100,
    uncompressedBytes: 100,
    method: 0,
  });
  assert.equal(validateZipArchiveBudget(archive), null);
});

test('rejects encrypted ZIP entries before document parsing', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 100,
    uncompressedBytes: 100,
    flags: 0x0001,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /Encrypted ZIP entries/);
});

test('rejects ZIP entries using unsupported compression methods', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 100,
    uncompressedBytes: 100,
    method: 99,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /unsupported compression method/);
});

test('rejects multi-disk ZIP archives', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 100,
    uncompressedBytes: 100,
    diskNumber: 1,
  });
  assert.match(validateZipArchiveBudget(archive) ?? '', /Multi-disk ZIP archives/);
});

test('rejects a central directory that points beyond the end-of-directory record', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 100,
    uncompressedBytes: 100,
  });
  archive.writeUInt32LE(archive.length, archive.length - 22 + 16);
  assert.match(validateZipArchiveBudget(archive) ?? '', /central-directory bounds/);
});

test('rejects ZIP64 archives before reading unsupported 64-bit fields', () => {
  const archive = createZipArchiveMetadata({
    compressedBytes: 100,
    uncompressedBytes: 100,
  });
  archive.writeUInt32LE(0xffffffff, archive.length - 22 + 12);
  assert.match(validateZipArchiveBudget(archive) ?? '', /ZIP64 archives/);
});

test('rejects truncated ZIP end-of-directory metadata safely', () => {
  assert.match(validateZipArchiveBudget(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ?? '', /end-of-directory/);
});

test('parses a small XLSX workbook without evaluating formulas', async () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Name', 'Score'],
    ['Ada', 99],
    ['Grace', 100],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Results');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const result = await processUploadedFile(
    ALLOWED_FILE_SPECS.xlsx,
    buffer,
    'test-results.xlsx',
  );

  assert.equal(result.status, 'ready');
  assert.match(result.extractedText ?? '', /Results/);
  assert.match(result.extractedText ?? '', /Ada/);
  assert.match(result.extractedText ?? '', /Grace/);
  assert.match(result.extractedText ?? '', /99/);
  assert.match(result.extractedText ?? '', /100/);
});
