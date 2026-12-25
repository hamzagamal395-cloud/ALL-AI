import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Clapperboard, Loader2, Sparkles } from 'lucide-react';
import { fetchProviderStatuses, planLongVideoApi, submitLongVideoApi } from '../lib/api.ts';
import { AI_MODELS } from '../data/catalog.ts';
import type { ProviderStatus } from '../types/ecosystem.ts';
import type { VideoAspectRatio, VideoJobRecord, VideoModelWithStatus, VideoResolution } from '../types/video.ts';

interface LongVideoMakerProps {
  user: User | null;
  models: VideoModelWithStatus[];
  onSignIn: () => void;
  onOpenSettings: () => void;
  onJobCreated: (job: VideoJobRecord) => void;
}

const SCENE_COUNTS = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20];

export function LongVideoMaker({ user, models, onSignIn, onOpenSettings, onJobCreated }: LongVideoMakerProps) {
  const candidates = useMemo(
    () => models.filter((model) =>
      model.connected &&
      model.activatable &&
      model.supportedModes.includes('text_to_video') &&
      model.supportsMultiClipStitch &&
      model.supportsAsyncPolling &&
      model.nativeDurationsSec.length > 0
    ),
    [models],
  );
  const [modelId, setModelId] = useState('');
  const [providerStatuses, setProviderStatuses] = useState<ProviderStatus[]>([]);
  const [plannerModelId, setPlannerModelId] = useState('');
  const [confirmPlannerUsage, setConfirmPlannerUsage] = useState(false);
  const selected = candidates.find((model) => model.id === modelId) ?? candidates[0] ?? null;
  const [prompt, setPrompt] = useState('');
  const [sceneCount, setSceneCount] = useState(6);
  const [sceneDurationChoice, setSceneDurationChoice] = useState(5);
  const [style, setStyle] = useState('Cinematic');
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [confirmCharges, setConfirmCharges] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [lastPlan, setLastPlan] = useState<{ scenes: { title: string; prompt: string }[]; totalDurationSec: number } | null>(null);
  useEffect(() => {
    fetchProviderStatuses().then(setProviderStatuses).catch(() => setProviderStatuses([]));
  }, [user?.uid]);

  const connectedProviderIds = new Set(providerStatuses.filter((provider) => provider.connected).map((provider) => provider.id));
  const plannerModels = AI_MODELS.filter((model) =>
    model.supportsTextChat && model.apiProviderId && model.apiModelId && model.pricing !== 'paid_only' && connectedProviderIds.has(model.apiProviderId),
  ).sort((a, b) => {
    const priority = (providerId: string | null) => providerId === 'openrouter' ? 0 : providerId === 'cloudflare' ? 1 : providerId === 'groq' ? 2 : providerId === 'gemini' ? 3 : 4;
    return priority(a.apiProviderId) - priority(b.apiProviderId);
  });
  const plannerModel = plannerModels.find((model) => model.id === plannerModelId) ?? plannerModels[0] ?? null;
  const needsPlannerConsent = Boolean(plannerModel && plannerModel.pricing !== 'completely_free');

  const sceneDurations = selected?.nativeDurationsSec ?? [5];
  const sceneDurationSec = selected && selected.nativeDurationsSec.includes(sceneDurationChoice)
    ? sceneDurationChoice
    : sceneDurations[0] ?? 5;
  const totalDurationSec = sceneCount * sceneDurationSec;
  const effectiveResolution = selected && selected.resolutions.includes(resolution)
    ? resolution
    : selected?.resolutions[0] ?? resolution;
  const rate = selected
    ? selected.pricingEstimate.byResolution[effectiveResolution] ?? Object.values(selected.pricingEstimate.byResolution)[0]
    : undefined;
  const estimatedUsd = !selected
    ? null
    : selected.pricingEstimate.type === 'local_free'
      ? 0
      : typeof rate !== 'number'
      ? null
      : Number(((selected.pricingEstimate.type === 'per_clip' ? rate * sceneCount : rate * totalDurationSec)).toFixed(2));
  const needsConsent = Boolean(selected && selected.pricingTier !== 'completely_free');

  const handleGenerate = async () => {
    setError('');
    setLastPlan(null);
    if (!user) {
      onSignIn();
      return;
    }
    if (!selected) {
      setError('Connect a compatible video provider in Settings first.');
      return;
    }
    if (!plannerModel) {
      setError('Connect a text AI provider in Settings to direct the scenes.');
      return;
    }
    if (needsPlannerConsent && !confirmPlannerUsage) {
      setError('Confirm use of the selected AI provider quota for scene planning.');
      return;
    }
    if (prompt.trim().length < 10) {
      setError('Describe the video idea in at least 10 characters.');
      return;
    }
    if (needsConsent && !confirmCharges) {
      setError('Confirm the displayed provider cost or trial-credit use before generation.');
      return;
    }

    setBusy(true);
    try {
      setStatus('The AI director is writing the complete story and scene prompts…');
      const plan = await planLongVideoApi({
        prompt: prompt.trim(),
        sceneCount,
        sceneDurationSec,
        style,
        aspectRatio,
        plannerModelId: plannerModel.id,
        confirmPlannerUsage,
      });
      setLastPlan(plan);
      setStatus('Submitting all scenes to the video provider…');
      const job = await submitLongVideoApi({
        modelId: selected.id,
        prompt: prompt.trim(),
        style,
        aspectRatio,
        resolution: effectiveResolution,
        sceneDurationSec,
        continuityBible: plan.continuityBible,
        scenePrompts: plan.scenes.map((scene, index) => [
          'GLOBAL CONTINUITY: ' + plan.continuityBible,
          'SCENE ' + (index + 1) + '/' + plan.scenes.length + ': ' + scene.title,
          scene.prompt,
          'TRANSITION: ' + scene.transition,
          'Maintain exactly the same character identity, face, wardrobe, props, setting, lighting direction and colour palette as the rest of this film. This is one consecutive part of a single story, not a new standalone video.',
          'No captions, subtitles, watermarks, logos, or title cards.',
        ].join('\n\n')),
        confirmPotentialCharges: confirmCharges,
      });
      onJobCreated(job);
      setStatus('All scenes were submitted. ALL AI will track them and automatically stitch the finished clips into one MP4.');
      setConfirmCharges(false);
      setConfirmPlannerUsage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Long video generation failed.');
      setStatus('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-violet-500/30 bg-white dark:bg-[#0E0C14] overflow-hidden">
      <div className="p-5 sm:p-6 border-b border-[#E1DCEB] dark:border-[#211B31] bg-violet-500/5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-600/10 text-violet-600 dark:text-violet-300 flex items-center justify-center">
            <Clapperboard size={20} />
          </div>
          <div>
            <h2 className="text-lg font-bold text-[#14111D] dark:text-white">Long Video Maker</h2>
            <p className="text-xs text-[#6D6682] dark:text-[#A49BB9]">One request → complete story → generated scenes → one MP4</p>
          </div>
        </div>
        <p className="mt-3 text-sm text-[#4E4762] dark:text-[#B7AFCB] max-w-3xl">
          Describe the whole video once. The AI director creates connected scenes, repeats the same character and visual references to improve continuity, sends every scene to the provider, then ALL AI joins the clips automatically. You do not need to manage separate generations.
        </p>
      </div>

      <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Your complete video idea</span>
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={5} disabled={busy}
              placeholder="Example: A documentary about a young astronomer discovering an unusual signal from Saturn, following the investigation from the first observation to the final discovery…"
              className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3.5 py-3 text-sm text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none resize-y" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Video length</span>
              <select value={sceneCount} onChange={(event) => setSceneCount(Number(event.target.value))} disabled={busy}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
                {SCENE_COUNTS.map((count) => <option key={count} value={count}>{count} scenes · {count * sceneDurationSec}s</option>)}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Visual style</span>
              <select value={style} onChange={(event) => setStyle(event.target.value)} disabled={busy}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
                {['Cinematic', 'Photorealistic', 'Documentary', '3D Animation', 'Anime', 'Sci-Fi Noir', 'Minimalist Product'].map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Aspect ratio</span>
              <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value as VideoAspectRatio)} disabled={busy}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
                <option value="16:9">16:9 · YouTube</option><option value="9:16">9:16 · Shorts</option><option value="1:1">1:1 · Square</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Clip length</span>
              <select value={sceneDurationSec} onChange={(event) => setSceneDurationChoice(Number(event.target.value))} disabled={busy || !selected}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
                {sceneDurations.map((duration) => <option key={duration} value={duration}>{duration} seconds per scene</option>)}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Resolution</span>
              <select value={effectiveResolution} onChange={(event) => setResolution(event.target.value as VideoResolution)} disabled={busy || !selected}
                className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
                {(selected?.resolutions ?? ['720p']).map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">AI scene director</span>
            <select value={plannerModel?.id ?? ''} onChange={(event) => setPlannerModelId(event.target.value)} disabled={busy || plannerModels.length === 0}
              className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
              {plannerModels.length === 0 && <option value="">No connected text AI provider</option>}
              {plannerModels.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.vendor}</option>)}
            </select>
            {plannerModel && <p className="text-[11px] leading-relaxed text-[#756D89] dark:text-[#A49BB9]">{plannerModel.freeTierLimits || 'Provider usage is subject to its current free-tier limits.'}</p>}
          </label>
          {needsPlannerConsent && plannerModel && (
            <label className="flex items-start gap-2.5 text-xs text-[#5D566F] dark:text-[#B7AFCB]">
              <input type="checkbox" checked={confirmPlannerUsage} onChange={(event) => setConfirmPlannerUsage(event.target.checked)} disabled={busy} className="mt-0.5 accent-violet-600" />
              <span>Allow {plannerModel.name} to use its free-tier quota or trial credits to write the story. If this provider account has billing enabled, usage beyond its free allowance may be billable.</span>
            </label>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#4E4762] dark:text-[#C8C1D8]">Connected video model</span>
            <select value={selected?.id ?? ''} onChange={(event) => setModelId(event.target.value)} disabled={busy || candidates.length === 0}
              className="w-full rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#30283F] px-3 py-2.5 text-sm">
              {candidates.length === 0 && <option value="">No compatible provider connected</option>}
              {candidates.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.pricingTier.replaceAll('_', ' ')}</option>)}
            </select>
          </label>

          <div className="rounded-xl bg-[#F7F5FA] dark:bg-[#15121E] p-4 space-y-2">
            <div className="flex justify-between text-sm"><span className="text-[#6D6682] dark:text-[#A49BB9]">Total duration</span><strong className="text-[#171321] dark:text-white">{totalDurationSec} seconds</strong></div>
            <div className="flex justify-between text-sm"><span className="text-[#6D6682] dark:text-[#A49BB9]">Generated scenes</span><strong className="text-[#171321] dark:text-white">{sceneCount}</strong></div>
            <div className="flex justify-between text-sm"><span className="text-[#6D6682] dark:text-[#A49BB9]">Native scene length</span><strong className="text-[#171321] dark:text-white">{sceneDurationSec} seconds</strong></div>
            <div className="flex justify-between text-sm"><span className="text-[#6D6682] dark:text-[#A49BB9]">Estimated provider cost</span><strong className="text-[#171321] dark:text-white">{estimatedUsd === null ? 'Check provider pricing' : estimatedUsd === 0 ? 'Free / local' : '~$' + estimatedUsd.toFixed(2)}</strong></div>
            {selected && <p className="text-[11px] leading-relaxed text-[#756D89] dark:text-[#A49BB9]">{selected.pricingNote} Scene generation uses separate provider requests; provider credits/limits apply to every scene.</p>}
          </div>

          {needsConsent && selected && (
            <label className="flex items-start gap-2.5 text-xs text-[#5D566F] dark:text-[#B7AFCB]">
              <input type="checkbox" checked={confirmCharges} onChange={(event) => setConfirmCharges(event.target.checked)} disabled={busy} className="mt-0.5 accent-violet-600" />
              <span>I approve this generation using {selected.pricingTier === 'free_credits' ? 'trial credits' : 'the provider quota or possible charges'} for all {sceneCount} scenes. I have reviewed the estimate.</span>
            </label>
          )}

          {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
          {status && <p role="status" className="text-xs text-violet-700 dark:text-violet-300">{status}</p>}
          <button type="button" onClick={handleGenerate} disabled={busy || (Boolean(user) && (candidates.length === 0 || !plannerModel || (needsConsent && !confirmCharges) || (needsPlannerConsent && !confirmPlannerUsage)))}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white font-semibold text-sm py-3">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
            {busy ? 'Creating your complete video…' : 'Create complete long video'}
          </button>
          {user && (!plannerModel || candidates.length === 0) && (
            <button type="button" onClick={onOpenSettings} className="w-full text-xs text-violet-700 dark:text-violet-300 hover:underline">Connect a video provider in Settings</button>
          )}
          {lastPlan && <p className="text-xs text-emerald-700 dark:text-emerald-300">Director prepared {lastPlan.scenes.length} connected scenes for a {lastPlan.totalDurationSec}s video.</p>}
        </div>
      </div>
    </section>
  );
}
