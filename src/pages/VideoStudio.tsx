import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Download,
  ExternalLink,
  Film,
  ImagePlus,
  Loader2,
  RefreshCw,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { User } from 'firebase/auth';
import { LongVideoMaker } from './LongVideoMaker.tsx';
import {
  PRICING_TIER_LABELS,
  VIDEO_STYLES,
  estimateVideoCost,
  getClipPlan,
  getSupportedVideoDurations,
} from '../data/videoCatalog.ts';
import {
  deleteVideoJobApi,
  enhanceVideoPromptApi,
  fetchVideoCatalog,
  fetchVideoJobsApi,
  pollVideoJobApi,
  submitVideoJobApi,
} from '../lib/api.ts';
import type {
  VideoAspectRatio,
  VideoCameraMotion,
  VideoJobRecord,
  VideoMode,
  VideoModelWithStatus,
  VideoPromptEnhanceResult,
  VideoResolution,
} from '../types/video.ts';

interface VideoStudioProps {
  user: User | null;
  onSignIn: () => void;
  onOpenSettings: () => void;
}

const MODE_TABS: { id: VideoMode; label: string }[] = [
  { id: 'text_to_video', label: 'Text to Video' },
  { id: 'image_to_video', label: 'Image to Video' },
  { id: 'video_to_video', label: 'Video to Video' },
  { id: 'extend', label: 'Extend' },
];

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function downloadHref(job: VideoJobRecord): string | null {
  if (!job.videoUrl) return null;
  if (job.hasLocalFile) {
    return `${job.videoUrl}${job.videoUrl.includes('?') ? '&' : '?'}download=1`;
  }
  return job.videoUrl;
}

export function VideoStudio({ user, onSignIn, onOpenSettings }: VideoStudioProps) {
  const [models, setModels] = useState<VideoModelWithStatus[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [jobs, setJobs] = useState<VideoJobRecord[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);

  const [mode, setMode] = useState<VideoMode>('text_to_video');
  const [selectedModelId, setSelectedModelId] = useState<string>('siliconflow-wan-2.2-t2v');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState<string>('Cinematic');
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState<number>(5);
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [cameraMotion, setCameraMotion] = useState<VideoCameraMotion | null>(null);
  const [generateAudio, setGenerateAudio] = useState(true);
  // Consent is per generation only; changing model/settings requires a fresh acknowledgement.
  const [confirmPotentialCharges, setConfirmPotentialCharges] = useState(false);

  const [referenceImage, setReferenceImage] = useState<string | null>(null);
  const [referenceImageName, setReferenceImageName] = useState<string | null>(null);
  const [sourceVideoUrl, setSourceVideoUrl] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollScheduleRef = useRef(
    new Map<string, { attempts: number; lastAttemptAt: number; inFlight: boolean }>(),
  );

  const [enhancing, setEnhancing] = useState(false);
  const [enhancement, setEnhancement] = useState<VideoPromptEnhanceResult | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const list = await fetchVideoCatalog();
      setModels(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load video models.');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    if (!user) {
      setJobs([]);
      return;
    }
    setJobsLoading(true);
    try {
      const list = await fetchVideoJobsApi();
      setJobs(list);
      setActiveJobId((prev) => prev ?? list[0]?.id ?? null);
    } catch (err) {
      console.error('Failed to load video history:', err);
    } finally {
      setJobsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog, user]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  // Keep selected model compatible with chosen mode
  const modelsForMode = useMemo(
    () => models.filter((m) => m.activatable && m.supportedModes.includes(mode)),
    [models, mode],
  );

  const selectedModel = useMemo(
    () => modelsForMode.find((m) => m.id === selectedModelId) ?? modelsForMode[0] ?? null,
    [modelsForMode, selectedModelId],
  );

  const supportedDurations = useMemo(
    () => selectedModel ? getSupportedVideoDurations(selectedModel, resolution) : [],
    [selectedModel, resolution],
  );

  const supportsLtx25Controls = Boolean(
    selectedModel?.apiModelId?.startsWith('lightricks/ltx-2.5/'),
  );

  useEffect(() => {
    if (modelsForMode.length === 0 || modelsForMode.some((m) => m.id === selectedModelId)) {
      return;
    }
    const preferred =
      modelsForMode.find((m) => m.connected) ??
      modelsForMode.find((m) => m.providerId) ??
      modelsForMode[0];
    setSelectedModelId(preferred.id);
  }, [mode, modelsForMode, selectedModelId]);

  // Clamp settings to the selected model and resolution-specific provider limits.
  useEffect(() => {
    if (!selectedModel) return;

    if (!selectedModel.aspectRatios.includes(aspectRatio)) {
      setAspectRatio(selectedModel.aspectRatios[0]);
    }

    const compatibleResolution = selectedModel.resolutions.includes(resolution)
      ? resolution
      : selectedModel.resolutions[0];
    if (compatibleResolution !== resolution) {
      setResolution(compatibleResolution);
    }

    const allowedDurations = getSupportedVideoDurations(selectedModel, compatibleResolution);
    if (!allowedDurations.includes(durationSec)) {
      setDurationSec(allowedDurations[0] ?? selectedModel.durationsSec[0]);
    }
  }, [selectedModel, aspectRatio, durationSec, resolution]);

  useEffect(() => {
    setConfirmPotentialCharges(false);
  }, [selectedModelId, mode, durationSec, resolution, cameraMotion, generateAudio]);

  useEffect(() => {
    if (!supportsLtx25Controls) {
      setCameraMotion(null);
      setGenerateAudio(true);
    }
  }, [supportsLtx25Controls]);

  // Back off provider polling from 5s to 20s to reduce API pressure on long jobs.
  const hasPendingJobs = useMemo(
    () => jobs.some((j) => j.status === 'queued' || j.status === 'processing'),
    [jobs],
  );

  useEffect(() => {
    if (!user || !hasPendingJobs) return;

    const timer = window.setInterval(async () => {
      const pending = jobs.filter((j) => j.status === 'queued' || j.status === 'processing');
      const pendingIds = new Set(pending.map((job) => job.id));

      for (const jobId of pollScheduleRef.current.keys()) {
        if (!pendingIds.has(jobId)) pollScheduleRef.current.delete(jobId);
      }

      const now = Date.now();
      for (const job of pending) {
        let schedule = pollScheduleRef.current.get(job.id);
        if (!schedule) {
          schedule = { attempts: 0, lastAttemptAt: now, inFlight: false };
          pollScheduleRef.current.set(job.id, schedule);
          continue;
        }

        const intervalMs = Math.min(5000 * Math.pow(1.5, schedule.attempts), 20_000);
        if (schedule.inFlight || now - schedule.lastAttemptAt < intervalMs) continue;

        schedule.inFlight = true;
        schedule.lastAttemptAt = now;
        schedule.attempts += 1;

        try {
          const updated = await pollVideoJobApi(job.id);
          setJobs((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
        } catch (err) {
          console.error('Video job poll failed:', err);
        } finally {
          schedule.inFlight = false;
        }
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [user, hasPendingJobs, jobs]);

  const activeJob = useMemo(
    () => jobs.find((j) => j.id === activeJobId) ?? jobs[0] ?? null,
    [jobs, activeJobId],
  );

  const selectedCost = useMemo(() => {
    if (!selectedModel) return null;
    return estimateVideoCost(selectedModel, durationSec, resolution);
  }, [selectedModel, durationSec, resolution]);

  const handleImagePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setError('Reference image must be a PNG, JPEG, or WEBP file.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Reference image must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReferenceImage(reader.result);
        setReferenceImageName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleEnhance = async () => {
    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setError('Enter a short video idea before asking the Central AI to enhance it.');
      return;
    }
    setError(null);
    setEnhancing(true);
    try {
      const result = await enhanceVideoPromptApi({ prompt: trimmed, mode, style });
      setEnhancement(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt enhancement failed.');
    } finally {
      setEnhancing(false);
    }
  };

  const applyEnhancement = () => {
    if (!enhancement) return;
    setPrompt(enhancement.enhancedPrompt);
    setStyle(enhancement.recommendedStyle);
    const target = models.find((m) => m.id === enhancement.recommendedModelId);
    if (target && target.supportedModes.includes(mode)) {
      setSelectedModelId(target.id);
    }
    setAspectRatio(enhancement.recommendedAspectRatio);
    setDurationSec(enhancement.recommendedDurationSec);
    setResolution(enhancement.recommendedResolution);
  };

  const handleGenerate = async () => {
    setError(null);
    if (!user) {
      onSignIn();
      return;
    }
    if (!selectedModel) return;
    if (prompt.trim().length < 3) {
      setError('Please enter a prompt describing the video you want to create.');
      return;
    }
    if (!selectedModel.supportedModes.includes(mode)) {
      setError('No available video model supports this generation mode yet.');
      return;
    }
    if (mode === 'image_to_video' && !referenceImage) {
      setError('Please upload a reference image for Image-to-Video generation.');
      return;
    }
    if ((mode === 'video_to_video' || mode === 'extend') && !sourceVideoUrl.trim()) {
      setError(
        mode === 'extend'
          ? 'Enter a source video HTTPS URL to extend the clip.'
          : 'Enter a source video HTTPS URL to transform the clip.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitVideoJobApi({
        modelId: selectedModel.id,
        mode,
        prompt: prompt.trim(),
        enhancedPrompt: enhancement?.enhancedPrompt ?? null,
        style,
        aspectRatio,
        durationSec,
        resolution,
        referenceImageDataUrl: mode === 'image_to_video' ? referenceImage ?? undefined : undefined,
        sourceVideoUrl:
          (mode === 'video_to_video' || mode === 'extend') && sourceVideoUrl.trim()
            ? sourceVideoUrl.trim()
            : undefined,
        cameraMotion: supportsLtx25Controls ? cameraMotion : null,
        generateAudio: supportsLtx25Controls ? generateAudio : undefined,
        confirmPotentialCharges,
      });
      setJobs((prev) => [created, ...prev]);
      setActiveJobId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit video generation job.');
    } finally {
      // Consent is deliberately single-use, including when a provider call fails.
      setConfirmPotentialCharges(false);
      setSubmitting(false);
    }
  };

  const handleDeleteJob = async (id: string) => {
    try {
      await deleteVideoJobApi(id);
      setJobs((prev) => prev.filter((j) => j.id !== id));
      if (activeJobId === id) {
        setActiveJobId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete video job.');
    }
  };

  const handleManualPoll = async (id: string) => {
    try {
      const updated = await pollVideoJobApi(id);
      setJobs((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh job status.');
    }
  };

  const canSubmit =
    Boolean(selectedModel?.connected) &&
    Boolean(selectedModel?.providerId) &&
    Boolean(selectedModel?.supportedModes.includes(mode)) &&
    prompt.trim().length >= 3 &&
    (mode !== 'image_to_video' || Boolean(referenceImage)) &&
    ((mode !== 'video_to_video' && mode !== 'extend') || Boolean(sourceVideoUrl.trim())) &&
    (selectedModel?.pricingTier === 'completely_free' || confirmPotentialCharges);

  return (
    <div className="max-w-[1320px] mx-auto px-5 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E1DCEB] dark:border-[#1E192B]">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#14111D] dark:text-white">
            Video Studio
          </h1>
          <p className="mt-1 text-[14px] text-[#5B5470] dark:text-[#9D95B4] max-w-2xl">
            Generate real AI video clips via asynchronous provider APIs with Central AI prompt
            enhancement, job tracking, preview playback, and MP4 download. Paid-only providers stay
            disabled until you explicitly configure or approve them.
          </p>
        </div>
        <button
          onClick={onOpenSettings}
          className="text-[13px] font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap shrink-0"
        >
          Manage video provider keys
        </button>
      </div>

      <LongVideoMaker
        user={user}
        models={models}
        onSignIn={onSignIn}
        onOpenSettings={onOpenSettings}
        onJobCreated={(job) => {
          setJobs((prev) => [job, ...prev]);
          setActiveJobId(job.id);
        }}
      />

      {/* Mode Selector */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EAE6F4] dark:bg-[#14111D] w-fit overflow-x-auto max-w-full">
        {MODE_TABS.map((t) => (
          <button
            key={t.id}
            disabled={models.length > 0 && !models.some((m) => m.activatable && m.supportedModes.includes(t.id))}
            title={
              models.length > 0 && !models.some((m) => m.activatable && m.supportedModes.includes(t.id))
                ? 'No configured integration currently supports this mode.'
                : undefined
            }
            onClick={() => {
              setMode(t.id);
              setError(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              mode === t.id
                ? 'bg-[#FFFFFF] dark:bg-violet-600 text-[#14111D] dark:text-white shadow-xs'
                : 'text-[#5A536F] dark:text-[#9D95B4] hover:text-[#14111D] dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-xl border border-rose-500/30 bg-rose-500/8 text-rose-800 dark:text-rose-200 text-[13px]"
        >
          <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Studio Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Controls & Prompt Composer */}
        <div className="xl:col-span-5 space-y-5 rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] p-5 sm:p-6">
          {/* Prompt Editor */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="video-prompt"
                className="text-[13px] font-semibold text-[#14111D] dark:text-white"
              >
                Video Prompt
              </label>
              <button
                type="button"
                onClick={handleEnhance}
                disabled={enhancing || prompt.trim().length < 3}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-45"
              >
                {enhancing ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Wand2 size={13} />
                )}
                <span>{enhancing ? 'Enhancing…' : 'Enhance with Central AI'}</span>
              </button>
            </div>
            <textarea
              id="video-prompt"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe subject, action, camera movement, lighting, and setting…"
              className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3.5 py-2.5 text-[14px] text-[#14111D] dark:text-white placeholder-[#827A98] focus:border-violet-500 focus:outline-none resize-y"
            />
          </div>

          {/* Central AI Prompt Enhancement Preview */}
          {enhancement && (
            <div className="rounded-lg border border-violet-500/35 bg-violet-600/6 p-4 space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#14111D] dark:text-white">
                  Central AI Suggestion
                </span>
                <button
                  type="button"
                  onClick={() => setEnhancement(null)}
                  aria-label="Dismiss suggestion"
                  className="text-[#7B7391] hover:text-[#14111D] dark:hover:text-white"
                >
                  <X size={14} />
                </button>
              </div>
              <p className="text-[#2D273D] dark:text-[#DDD8EB] leading-relaxed">
                {enhancement.enhancedPrompt}
              </p>
              <p className="text-[12px] text-[#665F7A] dark:text-[#9890AF]">
                {enhancement.rationale} · Camera: {enhancement.cameraNotes}
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-mono text-[#665F7A] dark:text-[#9890AF] tabular-nums">
                  {enhancement.recommendedStyle} · {enhancement.recommendedAspectRatio} ·{' '}
                  {enhancement.recommendedDurationSec}s · {enhancement.recommendedResolution}
                </span>
                <button
                  type="button"
                  onClick={applyEnhancement}
                  className="py-1.5 px-3 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-[12px] font-medium"
                >
                  Apply Suggestion
                </button>
              </div>
            </div>
          )}

          {/* Reference Image Upload (Image-to-Video) */}
          {mode === 'image_to_video' && (
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-[#14111D] dark:text-white">
                Reference Frame
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleImagePick}
                className="hidden"
              />
              {referenceImage ? (
                <div className="relative rounded-lg overflow-hidden border border-[#DBD5E8] dark:border-[#262035] bg-[#14111D]">
                  <img
                    src={referenceImage}
                    alt={referenceImageName || 'Reference frame'}
                    className="w-full max-h-48 object-contain"
                  />
                  <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#0E0C14]/90 text-[12px] text-[#DBD7E8]">
                    <span className="truncate">{referenceImageName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setReferenceImage(null);
                        setReferenceImageName(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="text-rose-400 hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-6 px-4 rounded-lg border border-dashed border-[#C9C1DA] dark:border-[#342C48] bg-[#FAF9FC] dark:bg-[#13101C] hover:border-violet-500 text-center transition-colors"
                >
                  <ImagePlus size={20} className="mx-auto text-violet-600 dark:text-violet-400 mb-1.5" />
                  <div className="text-[13px] font-medium text-[#14111D] dark:text-white">
                    Upload reference image
                  </div>
                  <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
                    PNG, JPEG, or WEBP · max 5 MB
                  </div>
                </button>
              )}
            </div>
          )}

          {mode === 'image_to_video' && selectedModel?.providerId === 'fal' && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/8 p-3 text-[12px] leading-relaxed text-amber-900 dark:text-amber-200">
              Fal requires a hosted image URL. ALL AI will upload this reference image to Fal CDN
              for the model to read. The link is publicly accessible and is set to expire after one
              hour. Do not submit an image you are not comfortable sharing with Fal.
            </p>
          )}

          {/* Source Video URL (Video-to-Video / Extend) */}
          {(mode === 'video_to_video' || mode === 'extend') && (
            <div className="space-y-1.5">
              <label
                htmlFor="source-video-url"
                className="text-[13px] font-semibold text-[#14111D] dark:text-white"
              >
                Source Video URL (HTTPS) · required
              </label>
              <input
                id="source-video-url"
                type="url"
                value={sourceVideoUrl}
                onChange={(e) => setSourceVideoUrl(e.target.value)}
                placeholder="https://example.com/clip.mp4"
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3.5 py-2 text-[14px] text-[#14111D] dark:text-white placeholder-[#827A98] focus:border-violet-500 focus:outline-none"
              />
            </div>
          )}

          {/* Model Selector */}
          <div className="space-y-2">
            <label
              htmlFor="video-model"
              className="text-[13px] font-semibold text-[#14111D] dark:text-white"
            >
              Video Model
            </label>
            {catalogLoading ? (
              <div className="text-[13px] text-[#6D6682] dark:text-[#8E86A6]">Loading models…</div>
            ) : (
              <>
                <select
                  id="video-model"
                  value={selectedModel?.id ?? ''}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3.5 py-2.5 text-[14px] text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none"
                >
                  {modelsForMode.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} — {PRICING_TIER_LABELS[m.pricingTier]} ({m.connected ? 'Ready' : m.statusLabel})
                    </option>
                  ))}
                </select>
                {selectedModel && (
                  <div className="text-[12px] space-y-1 text-[#5E5773] dark:text-[#9D95B4]">
                    <p>{selectedModel.description}</p>
                    <p className="text-[#6D6682] dark:text-[#8B83A3]">
                      Tier: {PRICING_TIER_LABELS[selectedModel.pricingTier]} · {selectedModel.pricingNote}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Generation Settings Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div>
              <label
                htmlFor="video-style"
                className="block text-[12px] text-[#6D6682] dark:text-[#8E86A6] mb-1"
              >
                Style
              </label>
              <select
                id="video-style"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3 py-2 text-[13px] text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none"
              >
                {VIDEO_STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="video-aspect"
                className="block text-[12px] text-[#6D6682] dark:text-[#8E86A6] mb-1"
              >
                Aspect Ratio
              </label>
              <select
                id="video-aspect"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as VideoAspectRatio)}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3 py-2 text-[13px] text-[#14111D] dark:text-white font-mono focus:border-violet-500 focus:outline-none"
              >
                {(selectedModel?.aspectRatios ?? ['16:9', '9:16', '1:1']).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="video-resolution"
                className="block text-[12px] text-[#6D6682] dark:text-[#8E86A6] mb-1"
              >
                Resolution
              </label>
              <select
                id="video-resolution"
                value={resolution}
                onChange={(e) => setResolution(e.target.value as VideoResolution)}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3 py-2 text-[13px] text-[#14111D] dark:text-white font-mono focus:border-violet-500 focus:outline-none"
              >
                {(selectedModel?.resolutions ?? ['720p']).map((res) => (
                  <option key={res} value={res}>
                    {res}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {supportsLtx25Controls && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label
                  htmlFor="video-camera-motion"
                  className="block text-[12px] text-[#6D6682] dark:text-[#8E86A6] mb-1"
                >
                  Camera Motion
                </label>
                <select
                  id="video-camera-motion"
                  value={cameraMotion ?? ''}
                  onChange={(e) =>
                    setCameraMotion(e.target.value ? e.target.value as VideoCameraMotion : null)
                  }
                  className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] px-3 py-2 text-[13px] text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none"
                >
                  <option value="">Follow prompt</option>
                  <option value="dolly_in">Dolly in</option>
                  <option value="dolly_out">Dolly out</option>
                  <option value="dolly_left">Dolly left</option>
                  <option value="dolly_right">Dolly right</option>
                  <option value="jib_up">Jib up</option>
                  <option value="jib_down">Jib down</option>
                  <option value="static">Static camera</option>
                  <option value="focus_shift">Focus shift</option>
                </select>
              </div>
              <label className="flex items-start gap-2.5 rounded-lg border border-[#DBD5E8] dark:border-[#262035] bg-[#FAF9FC] dark:bg-[#14111D] px-3 py-2.5 text-[12px] text-[#514A64] dark:text-[#CFC8E2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={generateAudio}
                  onChange={(event) => setGenerateAudio(event.target.checked)}
                  className="mt-0.5 accent-violet-600"
                />
                <span>
                  <strong className="block text-[#14111D] dark:text-white mb-0.5">
                    Generate synchronized audio
                  </strong>
                  Include native ambient sound and audio with the video.
                </span>
              </label>
            </div>
          )}

          {/* Dynamic Per-Model Duration Selector */}
          {selectedModel && (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[12px] font-medium text-[#14111D] dark:text-white">
                  Duration
                </span>
                <span className="text-[11px] font-mono text-[#6D6682] dark:text-[#968EAD] tabular-nums">
                  {selectedModel.durationsByResolution
                    ? `${Math.max(...supportedDurations)}s max at ${resolution}`
                    : `${selectedModel.maxNativeDurationSec}s native max`}
                  {selectedModel.supportsMultiClipStitch
                    ? ` · up to ${Math.max(...selectedModel.durationsSec)}s stitched`
                    : ''}
                  {` · ${selectedModel.fps} fps`}
                </span>
              </div>

              <div
                className="flex flex-wrap gap-1.5"
                role="radiogroup"
                aria-label="Video duration"
              >
                {supportedDurations.map((d) => {
                  const plan = getClipPlan(selectedModel, d);
                  const active = durationSec === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setDurationSec(d)}
                      className={`px-2.5 py-1.5 rounded-md border text-[12px] font-mono tabular-nums transition-colors ${
                        active
                          ? 'border-violet-600 bg-violet-600 text-white font-medium'
                          : 'border-[#DBD5E8] dark:border-[#262035] bg-[#FAF9FC] dark:bg-[#14111D] text-[#352E47] dark:text-[#CFC8E2] hover:border-violet-400'
                      }`}
                    >
                      <span>{d}s</span>
                      {plan.isStitched && (
                        <span
                          className={`ml-1 text-[10px] font-sans ${
                            active ? 'text-violet-100' : 'text-[#7C7492] dark:text-[#8E86A6]'
                          }`}
                        >
                          ({plan.clips}×{plan.clipDurations[0]}s)
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="text-[12px] text-[#665F7A] dark:text-[#8E86A6] leading-snug">
                {selectedModel.durationNote}
              </p>
            </div>
          )}

          {/* Pre-Generation Cost & Clip Estimate */}
          {selectedModel && selectedCost && (
            <div className="rounded-lg border border-[#E1DCEB] dark:border-[#231D33] bg-[#FAF9FC] dark:bg-[#13101C] px-3.5 py-3 flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="text-[#5B5470] dark:text-[#9D95B4]">
                  {selectedCost.isStitched ? 'Multi-clip stitched estimate' : 'Estimated cost'}
                </span>
                <span className="font-mono font-semibold text-[#14111D] dark:text-white tabular-nums">
                  {selectedCost.label}
                </span>
              </div>
              <div className="text-[12px] text-[#6D6682] dark:text-[#8B83A3] tabular-nums">
                {selectedCost.breakdown}
              </div>
            </div>
          )}

          {/* Per-generation spending consent: trial credits and "free" promotions can expire. */}
          {selectedModel && selectedModel.pricingTier !== 'completely_free' && (
            <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/8 p-3.5 text-[12px] text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmPotentialCharges}
                onChange={(event) => setConfirmPotentialCharges(event.target.checked)}
                className="mt-0.5 accent-violet-600"
              />
              <span className="leading-relaxed">
                <strong className="block mb-0.5">Confirm this generation may consume credits or cost money</strong>
                {selectedModel.pricingTier === 'free_credits'
                  ? 'This provider may offer promotional credits, but can charge after those credits run out. Check the provider balance and pricing before submitting.'
                  : selectedModel.pricingTier === 'limited_free_tier'
                    ? 'A limited trial may not cover this request. The provider may charge your account or require prepaid balance.'
                    : 'This model is marked paid-only. Submitting this job may incur provider charges.'}
                {' '}This approval applies only to this single generation.
              </span>
            </label>
          )}

          {/* Honest Action State */}
          {selectedModel && !selectedModel.connected && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/8 p-3.5 text-[12px] text-amber-900 dark:text-amber-200 space-y-2">
              {selectedModel.requiresPaidApproval ? (
                <p>
                  {selectedModel.name} is paid-only and has not been activated. We will not enable
                  paid billing without your explicit approval.
                </p>
              ) : !selectedModel.providerId ? (
                <p>
                  {selectedModel.name} runs free locally on your own GPU (no hosted free API). Use
                  the official repository to self-host.
                </p>
              ) : (
                <p>
                  Add your {selectedModel.providerId} API key in Settings to submit real video jobs
                  to {selectedModel.name}.
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                {selectedModel.providerId && !selectedModel.requiresPaidApproval && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="font-semibold underline underline-offset-2"
                  >
                    Connect {selectedModel.providerId} key
                  </button>
                )}
                <a
                  href={selectedModel.directUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                >
                  <span>Official Docs</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={submitting || (user !== null && !canSubmit)}
            className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-[14px] font-medium transition-colors"
          >
            {submitting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Clapperboard size={16} />
            )}
            <span>
              {!user
                ? 'Sign in to Generate Video'
                : submitting
                  ? 'Submitting job…'
                  : selectedModel?.pricingTier !== 'completely_free'
                    ? 'Confirm & Generate Video'
                    : 'Generate Video'}
            </span>
          </button>
        </div>

        {/* Right: Video Preview Stage */}
        <div className="xl:col-span-7 space-y-5">
          <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-hidden">
            {activeJob ? (
              <>
                <div className="aspect-video bg-[#07060A] flex items-center justify-center relative">
                  {activeJob.status === 'succeeded' && activeJob.videoUrl ? (
                    <video
                      key={activeJob.videoUrl}
                      src={activeJob.videoUrl}
                      controls
                      playsInline
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : activeJob.status === 'queued' || activeJob.status === 'processing' ? (
                    <div className="text-center px-6 space-y-3">
                      <Loader2 size={28} className="animate-spin text-violet-400 mx-auto" />
                      <div className="text-[15px] font-medium text-white capitalize">
                        {activeJob.status} on {activeJob.providerId}…
                      </div>
                      <p className="text-[13px] text-[#9D95B4] max-w-md mx-auto tabular-nums">
                        {activeJob.isStitched && activeJob.clipCount
                          ? `Rendering ${activeJob.completedClips ?? 0} of ${activeJob.clipCount} clips, then stitching into one continuous ${activeJob.durationSec}s MP4 via ffmpeg.`
                          : 'Tracking job progress automatically. Polling backs off from 5 to 20 seconds to respect provider rate limits.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleManualPoll(activeJob.id)}
                        className="inline-flex items-center gap-1.5 text-[12px] text-violet-300 hover:underline"
                      >
                        <RefreshCw size={12} />
                        <span>Refresh status now</span>
                      </button>
                    </div>
                  ) : (
                    <div className="text-center px-6 space-y-2">
                      <AlertCircle size={26} className="text-rose-400 mx-auto" />
                      <div className="text-[15px] font-medium text-white">
                        Generation {activeJob.status}
                      </div>
                      <p className="text-[13px] text-[#ABA4C2] max-w-md mx-auto">
                        {activeJob.errorMessage || 'Provider did not return a video.'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-t border-[#EAE6F3] dark:border-[#1E192C]">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                      <span className="font-semibold text-[#14111D] dark:text-white">
                        {activeJob.modelName}
                      </span>
                      <span className="text-[#8E86A4]" aria-hidden="true">·</span>
                      <span className="font-mono text-[12px] text-[#6D6682] dark:text-[#968EAD] tabular-nums">
                        {activeJob.aspectRatio} · {activeJob.durationSec}s
                        {activeJob.isStitched && activeJob.clipCount
                          ? ` (${activeJob.clipCount} clips stitched)`
                          : ''}{' '}
                        · {activeJob.resolution}
                        {activeJob.costLabel ? ` · ${activeJob.costLabel}` : ''}
                      </span>
                      <span className="text-[#8E86A4]" aria-hidden="true">·</span>
                      <span
                        className={`text-[12px] font-medium capitalize ${
                          activeJob.status === 'succeeded'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : activeJob.status === 'failed'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {activeJob.status}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#4E4762] dark:text-[#ABA4C2] line-clamp-2">
                      {activeJob.prompt}
                    </p>
                    {activeJob.status === 'succeeded' &&
                      activeJob.videoUrl &&
                      !activeJob.hasLocalFile && (
                        <p className="text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                          This video is still hosted by the provider. Its link may expire, so
                          download a copy while it is available.
                        </p>
                      )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activeJob.status === 'succeeded' && downloadHref(activeJob) && (
                      <a
                        href={downloadHref(activeJob)!}
                        download={`all-ai-${activeJob.id}.mp4`}
                        target={activeJob.hasLocalFile ? undefined : '_blank'}
                        rel={activeJob.hasLocalFile ? undefined : 'noopener noreferrer'}
                        className="inline-flex items-center gap-1.5 py-2 px-3.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium whitespace-nowrap"
                      >
                        <Download size={14} />
                        <span>Download MP4</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteJob(activeJob.id)}
                      aria-label="Delete video job"
                      className="p-2 rounded-lg border border-[#DBD5E8] dark:border-[#282238] text-[#6D6682] hover:text-rose-600 dark:hover:text-rose-400"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="aspect-video flex flex-col items-center justify-center px-6 text-center space-y-2.5 bg-[#FAF9FC] dark:bg-[#0A0810]">
                <Film size={28} className="text-[#9E96B4] dark:text-[#52496A]" />
                <div className="text-[15px] font-medium text-[#14111D] dark:text-white">
                  No video generated yet
                </div>
                <p className="text-[13px] text-[#665F7A] dark:text-[#8E86A6] max-w-md">
                  Draft a prompt, optionally enhance it with the Central AI Brain, connect a video
                  provider key in Settings, and generate your first real clip.
                </p>
              </div>
            )}
          </div>

          {/* Generation History */}
          <div className="space-y-3">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-[16px] font-semibold text-[#14111D] dark:text-white">
                Generation History
              </h2>
              <span className="text-[12px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                {jobs.length} jobs
              </span>
            </div>

            {!user ? (
              <div className="p-6 rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] text-[13px] text-[#665F7A] dark:text-[#968EAD]">
                Sign in with Google to save video job metadata and history in PostgreSQL.
              </div>
            ) : jobsLoading ? (
              <div className="p-6 rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] text-[13px] text-[#665F7A] dark:text-[#968EAD]">
                Loading generation history…
              </div>
            ) : jobs.length === 0 ? (
              <div className="p-6 rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] text-[13px] text-[#665F7A] dark:text-[#968EAD]">
                Completed and in-progress video jobs will appear here automatically.
              </div>
            ) : (
              <div className="divide-y divide-[#E6E2F0] dark:divide-[#1C1728] rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-hidden">
                {jobs.map((job) => (
                  <button
                    key={job.id}
                    onClick={() => setActiveJobId(job.id)}
                    className={`w-full px-4 py-3 flex items-center justify-between gap-4 text-left transition-colors ${
                      activeJob?.id === job.id
                        ? 'bg-violet-600/8 dark:bg-violet-500/12'
                        : 'hover:bg-[#F7F5FB] dark:hover:bg-[#14111D]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-3">
                      {job.status === 'succeeded' ? (
                        <CheckCircle2 size={15} className="text-emerald-500 shrink-0" />
                      ) : job.status === 'failed' || job.status === 'canceled' ? (
                        <AlertCircle size={15} className="text-rose-500 shrink-0" />
                      ) : (
                        <Loader2 size={15} className="text-violet-500 animate-spin shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#14111D] dark:text-white truncate">
                          {job.prompt}
                        </div>
                        <div className="text-[11px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums truncate">
                          {job.modelName} · {job.aspectRatio} · {job.durationSec}s
                          {job.isStitched && job.clipCount ? ` (${job.clipCount}×)` : ''} ·{' '}
                          {job.resolution}
                          {job.costLabel ? ` · ${job.costLabel}` : ''}
                        </div>
                      </div>
                    </div>
                    <span className="text-[12px] text-[#6D6682] dark:text-[#8E86A6] capitalize whitespace-nowrap shrink-0">
                      {job.status}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Honest Provider Availability Matrix */}
      <section className="space-y-3 pt-4">
        <h2 className="text-[18px] font-semibold text-[#14111D] dark:text-white">
          Video Provider Availability & Pricing Matrix
        </h2>
        <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#E1DCEB] dark:border-[#1E192B] text-[#6D6682] dark:text-[#8E86A6] bg-[#FAF9FC] dark:bg-[#110E19]">
                <th className="px-4 py-3 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Provider</th>
                <th className="px-4 py-3 font-medium">Max Duration</th>
                <th className="px-4 py-3 font-medium">Est. Rate</th>
                <th className="px-4 py-3 font-medium">Pricing Tier</th>
                <th className="px-4 py-3 font-medium">Modes</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE8F4] dark:divide-[#1A1626]">
              {models.map((m) => (
                <tr key={m.id} className="hover:bg-[#F7F5FB] dark:hover:bg-[#14111D]">
                  <td className="px-4 py-3 font-medium text-[#14111D] dark:text-white whitespace-nowrap">
                    {m.name}
                  </td>
                  <td className="px-4 py-3 text-[#524B65] dark:text-[#ABA4C2] whitespace-nowrap">
                    {m.vendor}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[#352E47] dark:text-[#CFC8E2] whitespace-nowrap tabular-nums">
                    {m.maxNativeDurationSec}s native
                    {m.supportsMultiClipStitch
                      ? ` · ${Math.max(...m.durationsSec)}s stitched`
                      : ''}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[#524B65] dark:text-[#ABA4C2] whitespace-nowrap tabular-nums">
                    {m.pricingEstimate.unitLabel}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={
                        m.pricingTier === 'completely_free'
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : m.pricingTier === 'paid_only'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }
                    >
                      {PRICING_TIER_LABELS[m.pricingTier]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[#554E6B] dark:text-[#9D95B4] whitespace-nowrap">
                    {m.supportedModes.map((s) => s.replace(/_/g, ' ')).join(' · ')}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={
                        m.connected
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : m.requiresPaidApproval
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-[#6D6682] dark:text-[#968EAD]'
                      }
                    >
                      {m.statusLabel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
