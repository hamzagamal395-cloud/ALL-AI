import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getUploadBatchValidationError,
  MAX_UPLOAD_BATCH_BYTES,
  MAX_UPLOAD_BYTES_PER_FILE,
  MAX_UPLOAD_FILES,
  MULTIPART_LIMITS,
} from './uploadLimits.ts';

test('allows a normal batch of attachments', () => {
  assert.equal(getUploadBatchValidationError([1024, 2048, 4096]), null);
});

test('limits batches to five files', () => {
  assert.equal(MAX_UPLOAD_FILES, 5);
  assert.match(
    getUploadBatchValidationError([1, 1, 1, 1, 1, 1]) ?? '',
    /up to 5 files/,
  );
});

test('rejects a file larger than the 20 MB per-file limit', () => {
  assert.equal(MAX_UPLOAD_BYTES_PER_FILE, 20 * 1024 * 1024);
  assert.match(
    getUploadBatchValidationError([MAX_UPLOAD_BYTES_PER_FILE + 1]) ?? '',
    /no larger than 20 MB/,
  );
});

test('rejects a combined upload batch larger than 50 MB', () => {
  assert.equal(MAX_UPLOAD_BATCH_BYTES, 50 * 1024 * 1024);
  assert.match(
    getUploadBatchValidationError([20 * 1024 * 1024, 20 * 1024 * 1024, 11 * 1024 * 1024]) ?? '',
    /combined size.*50 MB/,
  );
});

test('rejects non-finite, negative, and non-integer file sizes', () => {
  for (const size of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
    assert.match(getUploadBatchValidationError([size]) ?? '', /no larger than 20 MB/);
  }
});

test('bounds multipart fields and headers in addition to files', () => {
  assert.equal(MULTIPART_LIMITS.fields, 2);
  assert.equal(MULTIPART_LIMITS.fieldSize, 1024);
  assert.equal(MULTIPART_LIMITS.parts, MAX_UPLOAD_FILES + 2);
  assert.equal(MULTIPART_LIMITS.headerPairs, 100);
});
