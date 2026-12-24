import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { videoJobs } from './schema.ts';
import type {
  VideoAspectRatio,
  VideoJobStatus,
  VideoMode,
  VideoResolution,
} from '../types/video.ts';

function videoDbError(label: string, error: unknown): Error {
  console.error(`${label}:`, error);
  return new Error('Video database operation failed. Please try again later.', { cause: error });
}

export async function createVideoJobRow(params: {
  userId: number;
  providerId: string;
  modelId: string;
  modelName: string;
  mode: VideoMode;
  prompt: string;
  enhancedPrompt?: string | null;
  style?: string | null;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  status: VideoJobStatus;
  externalJobId?: string | null;
  pollUrl?: string | null;
  outputVideoUrl?: string | null;
  localFilename?: string | null;
  errorMessage?: string | null;
}) {
  try {
    const [row] = await db
      .insert(videoJobs)
      .values({
        userId: params.userId,
        providerId: params.providerId,
        modelId: params.modelId,
        modelName: params.modelName,
        mode: params.mode,
        prompt: params.prompt,
        enhancedPrompt: params.enhancedPrompt ?? null,
        style: params.style ?? null,
        aspectRatio: params.aspectRatio,
        durationSec: params.durationSec,
        resolution: params.resolution,
        status: params.status,
        externalJobId: params.externalJobId ?? null,
        pollUrl: params.pollUrl ?? null,
        outputVideoUrl: params.outputVideoUrl ?? null,
        localFilename: params.localFilename ?? null,
        errorMessage: params.errorMessage ?? null,
      })
      .returning();
    return row;
  } catch (error) {
    throw videoDbError('Create video job failed', error);
  }
}

export async function listVideoJobsForUser(userId: number) {
  try {
    return await db
      .select()
      .from(videoJobs)
      .where(eq(videoJobs.userId, userId))
      .orderBy(desc(videoJobs.createdAt))
      .limit(50);
  } catch (error) {
    throw videoDbError('List video jobs failed', error);
  }
}

export async function getVideoJobForUser(userId: number, jobId: string) {
  try {
    const [row] = await db
      .select()
      .from(videoJobs)
      .where(and(eq(videoJobs.id, jobId), eq(videoJobs.userId, userId)))
      .limit(1);
    return row ?? null;
  } catch (error) {
    throw videoDbError('Get video job failed', error);
  }
}

export async function getVideoJobById(jobId: string) {
  try {
    const [row] = await db.select().from(videoJobs).where(eq(videoJobs.id, jobId)).limit(1);
    return row ?? null;
  } catch (error) {
    throw videoDbError('Get video job by ID failed', error);
  }
}

export async function updateVideoJobRow(
  userId: number,
  jobId: string,
  patch: {
    status?: VideoJobStatus;
    externalJobId?: string | null;
    outputVideoUrl?: string | null;
    localFilename?: string | null;
    errorMessage?: string | null;
  },
) {
  try {
    const [updated] = await db
      .update(videoJobs)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(and(eq(videoJobs.id, jobId), eq(videoJobs.userId, userId)))
      .returning();
    return updated ?? null;
  } catch (error) {
    throw videoDbError('Update video job failed', error);
  }
}

export async function deleteVideoJobForUser(userId: number, jobId: string) {
  try {
    const [deleted] = await db
      .delete(videoJobs)
      .where(and(eq(videoJobs.id, jobId), eq(videoJobs.userId, userId)))
      .returning({ id: videoJobs.id, localFilename: videoJobs.localFilename });
    return deleted ?? null;
  } catch (error) {
    throw videoDbError('Delete video job failed', error);
  }
}
