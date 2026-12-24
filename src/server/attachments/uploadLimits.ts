export const MAX_UPLOAD_FILES = 5;
export const MAX_UPLOAD_BYTES_PER_FILE = 20 * 1024 * 1024;
export const MAX_UPLOAD_BATCH_BYTES = 50 * 1024 * 1024;

export const MULTIPART_LIMITS = {
  fileSize: MAX_UPLOAD_BYTES_PER_FILE,
  files: MAX_UPLOAD_FILES,
  fields: 2,
  fieldSize: 1024,
  parts: MAX_UPLOAD_FILES + 2,
  headerPairs: 100,
} as const;

export function getUploadBatchValidationError(
  fileSizes: readonly number[],
): string | null {
  if (fileSizes.length === 0) return 'No files were attached.';
  if (fileSizes.length > MAX_UPLOAD_FILES) {
    return `You can upload up to ${MAX_UPLOAD_FILES} files at once.`;
  }

  const invalidSize = fileSizes.find(
    (size) => !Number.isSafeInteger(size) || size < 0 || size > MAX_UPLOAD_BYTES_PER_FILE,
  );
  if (invalidSize !== undefined) {
    return 'Each file must be no larger than 20 MB.';
  }

  const totalBytes = fileSizes.reduce((sum, size) => sum + size, 0);
  if (totalBytes > MAX_UPLOAD_BATCH_BYTES) {
    return 'The combined size of files in one upload must not exceed 50 MB.';
  }

  return null;
}
