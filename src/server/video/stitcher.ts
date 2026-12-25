import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VideoJobStatus } from '../../types/video.ts';
import {
  ensureVideoStorageDirectory,
  isSafeRemoteVideoUrlResolved,
  readResponseBufferLimited,
} from './storage.ts';

const execFileAsync = promisify(execFile);

const STORAGE_DIR = path.resolve(
  process.env['VIDEO_STORAGE_DIR']?.trim() || path.resolve('/tmp', 'all-ai-videos'),
);
const FFMPEG_BIN = '/usr/bin/ffmpeg';
const MAX_SINGLE_CLIP_BYTES = 50 * 1024 * 1024; // 50 MB per clip
const MAX_STITCHED_BYTES = 100 * 1024 * 1024; // 100 MB combined cap
const STITCH_PREFIX = 'stitch:';

export interface StitchClipState {
  index: number;
  durationSec: number;
  externalJobId: string | null;
  pollUrl: string | null;
  status: VideoJobStatus;
  outputVideoUrl: string | null;
  errorMessage: string | null;
}

export interface StitchJobEnvelope {
  v: 1;
  clips: StitchClipState[];
}

export function areAllStitchClipsTerminal(clips: readonly Pick<StitchClipState, 'status'>[]): boolean {
  return clips.length > 0 && clips.every((clip) =>
    clip.status === 'succeeded' || clip.status === 'failed' || clip.status === 'canceled',
  );
}

export function encodeStitchEnvelope(clips: StitchClipState[]): string {
  const payload: StitchJobEnvelope = { v: 1, clips };
  return `${STITCH_PREFIX}${JSON.stringify(payload)}`;
}

export function parseStitchEnvelope(externalJobId: string | null): StitchJobEnvelope | null {
  if (!externalJobId || !externalJobId.startsWith(STITCH_PREFIX)) {
    return null;
  }
  try {
    const parsed = JSON.parse(externalJobId.slice(STITCH_PREFIX.length)) as StitchJobEnvelope;
    if (parsed && parsed.v === 1 && Array.isArray(parsed.clips) && parsed.clips.length > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildStitchPrompt(basePrompt: string, clipIndex: number, totalClips: number): string {
  if (totalClips <= 1) return basePrompt;
  const partNum = clipIndex + 1;
  let cue = 'Continuous narrative beat';
  if (partNum === 1) {
    cue = 'Opening establishing beat, setting the scene and introducing the subject cleanly';
  } else if (partNum === totalClips) {
    cue = 'Concluding resolution beat, completing the motion and holding a balanced final frame';
  } else {
    cue = `Continuous middle beat (${partNum} of ${totalClips}), maintaining consistent lighting, subject appearance, and smooth camera momentum from the previous shot`;
  }
  return `${basePrompt} [Scene ${partNum}/${totalClips}: ${cue}.]`;
}

function confinePath(filename: string): string {
  const safeBase = path.basename(filename);
  if (!/^[a-zA-Z0-9._-]+$/.test(safeBase)) {
    throw new Error('Invalid temporary stitch filename.');
  }
  const resolved = path.resolve(STORAGE_DIR, safeBase);
  if (!resolved.startsWith(STORAGE_DIR + path.sep)) {
    throw new Error('Access outside video storage directory is forbidden.');
  }
  return resolved;
}

async function downloadSafeClip(urlStr: string, targetPath: string): Promise<void> {
  let currentUrl = urlStr;
  let res: Response | null = null;

  // Manually follow up to 3 HTTPS redirects, validating every hop to block private/loopback targets
  for (let hop = 0; hop <= 3; hop++) {
    if (!(await isSafeRemoteVideoUrlResolved(currentUrl))) {
      throw new Error('Blocked unsafe remote video URL during clip download.');
    }
    res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(60_000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Remote video server returned an invalid redirect.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    throw new Error(`Failed to download clip segment (HTTP ${res?.status ?? 'error'}).`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('video/') &&
    !contentType.includes('application/octet-stream')
  ) {
    throw new Error(`Unexpected clip content type: ${contentType}`);
  }

  const buf = await readResponseBufferLimited(
    res,
    MAX_SINGLE_CLIP_BYTES,
    'Downloaded clip segment',
  );

  await fs.writeFile(targetPath, buf, { mode: 0o600 });
}

/**
 * Concatenates multiple local MP4 files into a single continuous MP4 via /usr/bin/ffmpeg.
 * Strictly uses execFile (no shell interpolation) and confines all paths inside STORAGE_DIR.
 */
export async function concatLocalMp4Files(
  jobId: string,
  inputPaths: string[],
): Promise<{ filename: string; byteLength: number }> {
  if (inputPaths.length < 2) {
    throw new Error('At least 2 clips are required to stitch a continuous video.');
  }

  await ensureVideoStorageDirectory();
  const safeId = jobId.replace(/[^a-zA-Z0-9-]/g, '');
  if (!safeId) {
    throw new Error('Invalid job ID for video stitching.');
  }

  const verifiedInputs = inputPaths.map((p) => {
    const resolved = path.resolve(p);
    if (!resolved.startsWith(STORAGE_DIR + path.sep)) {
      throw new Error('Clip input path must reside inside the video storage directory.');
    }
    return resolved;
  });

  const listPath = confinePath(`${safeId}-concat-list.txt`);
  const outFilename = `${safeId}.mp4`;
  const outPath = confinePath(outFilename);

  const listContent = verifiedInputs
    .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
    .join('\n');

  try {
    await fs.writeFile(listPath, `${listContent}\n`, { encoding: 'utf8', mode: 0o600 });

    // Attempt fast lossless stream copy first
    try {
      await execFileAsync(
        FFMPEG_BIN,
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listPath,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
      );
    } catch {
      // Fallback: re-encode to uniform H.264/yuv420p if clips differ in codec/timebase
      await execFileAsync(
        FFMPEG_BIN,
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listPath,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '23',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 },
      );
    }

    const stat = await fs.stat(outPath);
    await fs.chmod(outPath, 0o600);
    if (stat.size === 0 || stat.size > MAX_STITCHED_BYTES) {
      await fs.unlink(outPath).catch(() => {});
      throw new Error('Stitched output video was empty or exceeded the 100 MB limit.');
    }

    return { filename: outFilename, byteLength: stat.size };
  } finally {
    await fs.unlink(listPath).catch(() => {});
  }
}

/**
 * Downloads completed HTTPS clip URLs and stitches them into a single MP4 stored locally.
 * Always deletes intermediate clip files afterward.
 */
export async function downloadAndStitchClips(
  jobId: string,
  clipUrls: string[],
): Promise<{ filename: string; byteLength: number }> {
  await ensureVideoStorageDirectory();
  const safeId = jobId.replace(/[^a-zA-Z0-9-]/g, '');
  if (!safeId) {
    throw new Error('Invalid job ID for video stitching.');
  }

  const tempPaths: string[] = [];
  try {
    for (let i = 0; i < clipUrls.length; i++) {
      const tempPath = confinePath(`${safeId}-seg-${i}.mp4`);
      tempPaths.push(tempPath);
      await downloadSafeClip(clipUrls[i], tempPath);
    }
    return await concatLocalMp4Files(safeId, tempPaths);
  } finally {
    await Promise.all(tempPaths.map((p) => fs.unlink(p).catch(() => {})));
  }
}
