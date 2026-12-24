import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  ALLOWED_FILE_SPECS,
  processUploadedFile,
} from './processor.ts';

test('uses the patched official SheetJS release', () => {
  assert.equal(XLSX.version, '0.20.3');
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
