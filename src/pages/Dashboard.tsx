import { ArrowRight, Compass, Layers, Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AI_CATEGORIES, AI_MODELS, CATEGORY_MAP } from '../data/catalog.ts';
import type { AiModelEntry, CategoryId, ProviderStatus, ViewId } from '../types/ecosystem.ts';

interface DashboardProps {
  providers: ProviderStatus[];
  recentModelIds: string[];
  onLaunchPrompt: (prompt: string) => void;
  onNavigate: (view: ViewId) => void;
  onSelectCategory: (categoryId: CategoryId) => void;
  onSelectModel: (model: AiModelEntry) => void;
}

const STARTER_PROMPTS = [
  'Create a marketing strategy for my clothing brand',
  'Design a REST API schema and caching strategy in TypeScript',
  'Compare solar vs. wind storage economics with key formulas',
  'Plan a 4-week study roadmap for learning SQL and Python data analysis',
];

export function Dashboard({
  providers,
  recentModelIds,
  onLaunchPrompt,
  onNavigate,
  onSelectCategory,
  onSelectModel,
}: DashboardProps) {
  const [prompt, setPrompt] = useState('');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [lensImgFailed, setLensImgFailed] = useState(false);
  const [latticeImgFailed, setLatticeImgFailed] = useState(false);

  const connectedCount = providers.filter((p) => p.connected).length;
  const completelyFreeCount = AI_MODELS.filter((m) => m.pricing === 'completely_free').length;
  const apiCapableCount = AI_MODELS.filter((m) => m.apiProviderId !== null).length;

  const recentModels = (
    recentModelIds.length > 0
      ? recentModelIds.map((id) => AI_MODELS.find((m) => m.id === id)).filter(Boolean)
      : AI_MODELS.filter((m) => m.featured).slice(0, 4)
  ) as AiModelEntry[];

  const popularModels = AI_MODELS.filter((m) => m.popular).slice(0, 6);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed) return;
    onLaunchPrompt(trimmed);
    setPrompt('');
  };

  const countForCategory = (catId: CategoryId) =>
    AI_MODELS.filter((m) => m.categoryId === catId || m.secondaryCategories?.includes(catId)).length;

  return (
    <div className="max-w-[1280px] mx-auto px-5 lg:px-8 py-8 space-y-10">
      {/* Hero with Central AI Launcher */}
      <section className="relative rounded-2xl overflow-hidden border border-[#262035] bg-[#0B0912]">
        {!heroImgFailed && (
          <img
            src="/src/assets/images/hero_neural_obsidian_1798137567779.jpg"
            alt="Dark obsidian prisms and diffused violet refraction"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#07060A] via-[#0B0912]/80 to-[#0B0912]/55" />

        <div className="relative z-10 px-6 sm:px-10 py-12 sm:py-16 max-w-3xl">
          <p className="text-[13px] font-medium text-violet-300 mb-3">
            Central AI Orchestration · 12 Specialized Domains
          </p>
          <h1
            className="text-white font-bold tracking-tight leading-[1.08]"
            style={{ fontSize: 'clamp(2rem, 3.8vw, 3.25rem)' }}
          >
            One unified brain across the free AI ecosystem.
          </h1>
          <p className="mt-4 text-[16px] leading-relaxed text-[#CFC9DF] max-w-2xl">
            Ask a single question and let the central assistant analyze your goal, delegate
            subtasks to specialized models, compare outputs side-by-side, and synthesize one clear
            answer.
          </p>

          <form onSubmit={handleSubmit} className="mt-8">
            <div className="flex flex-col sm:flex-row gap-2.5 p-2 rounded-xl bg-[#0F0C18]/90 border border-[#342B4D] backdrop-blur-md">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask the Central AI to research, strategize, write, or code…"
                className="flex-1 bg-transparent px-3 py-2.5 text-[15px] text-white placeholder-[#887FA3] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!prompt.trim()}
                className="inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-[14px] font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <span>Send to Central AI</span>
                <Send size={15} />
              </button>
            </div>
          </form>

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
            {STARTER_PROMPTS.map((sample) => (
              <button
                key={sample}
                onClick={() => onLaunchPrompt(sample)}
                className="text-[#BEB7D4] hover:text-white underline underline-offset-4 decoration-[#4D416E] hover:decoration-violet-400 transition-colors text-left"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 4-column Ecosystem Snapshot */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#E1DCEB] dark:bg-[#1E192B] rounded-xl overflow-hidden border border-[#E1DCEB] dark:border-[#1E192B]">
        <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
          <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">Cataloged Models</div>
          <div className="mt-1.5 text-[28px] font-bold text-[#14111D] dark:text-white tabular-nums">
            {AI_MODELS.length}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
            {completelyFreeCount} open / completely free
          </div>
        </div>
        <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
          <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">AI Categories</div>
          <div className="mt-1.5 text-[28px] font-bold text-[#14111D] dark:text-white tabular-nums">
            {AI_CATEGORIES.length}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
            Browse models by task and capability
          </div>
        </div>
        <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
          <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">Active Providers</div>
          <div className="mt-1.5 text-[28px] font-bold text-[#14111D] dark:text-white tabular-nums">
            {connectedCount} / {providers.length}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
            Live server-side connections
          </div>
        </div>
        <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
          <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">API-Integrable Tools</div>
          <div className="mt-1.5 text-[28px] font-bold text-[#14111D] dark:text-white tabular-nums">
            {apiCapableCount}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
            Direct key-based orchestration
          </div>
        </div>
      </section>

      {/* Dual visual feature row */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <button
          onClick={() => onNavigate('workspace')}
          className="group relative rounded-xl overflow-hidden border border-[#E1DCEB] dark:border-[#231E30] bg-[#0F0C18] text-left min-h-[240px] flex flex-col justify-end p-6"
        >
          {!lensImgFailed && (
            <img
              src="/src/assets/images/card_orchestration_lens_1798137568398.jpg"
              alt="Precision dark aperture optics representing multi-model routing"
              referrerPolicy="no-referrer"
              onError={() => setLensImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-50 group-hover:scale-[1.03] transition-transform duration-300"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#07060A]/95 via-[#0B0912]/65 to-transparent" />
          <div className="relative z-10">
            <div className="flex items-center gap-2 text-[12px] text-violet-300 mb-1.5">
              <Layers size={14} />
              <span>Multi-Model Collaboration</span>
            </div>
            <h2 className="text-[22px] font-semibold text-white">Central AI Workspace</h2>
            <p className="mt-1.5 text-[14px] text-[#CAC3DC] max-w-md">
              Switch between auto orchestration, manual targeting, parallel specialist delegation,
              and side-by-side comparison.
            </p>
            <div className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-white">
              <span>Open Workspace</span>
              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        </button>

        <button
          onClick={() => onNavigate('explorer')}
          className="group relative rounded-xl overflow-hidden border border-[#E1DCEB] dark:border-[#231E30] bg-[#0F0C18] text-left min-h-[240px] flex flex-col justify-end p-6"
        >
          {!latticeImgFailed && (
            <img
              src="/src/assets/images/card_model_lattice_1798137567839.jpg"
              alt="Dark milled basalt surface with amethyst crystal slab"
              referrerPolicy="no-referrer"
              onError={() => setLatticeImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-50 group-hover:scale-[1.03] transition-transform duration-300"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#07060A]/95 via-[#0B0912]/65 to-transparent" />
          <div className="relative z-10">
            <div className="flex items-center gap-2 text-[12px] text-violet-300 mb-1.5">
              <Compass size={14} />
              <span>Model Pricing & Limits</span>
            </div>
            <h2 className="text-[22px] font-semibold text-white">AI Explorer & Directory</h2>
            <p className="mt-1.5 text-[14px] text-[#CAC3DC] max-w-md">
              Filter every tool by category, open-source license, API integration availability, and
              exact free-tier limitations.
            </p>
            <div className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-white">
              <span>Browse Models</span>
              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        </button>
      </section>

      {/* Recently Used / Active Models */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[20px] font-semibold text-[#14111D] dark:text-white">
            Recently Used & Featured Models
          </h2>
          <button
            onClick={() => onNavigate('directory')}
            className="text-[13px] font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap shrink-0"
          >
            View full directory
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {recentModels.slice(0, 4).map((model) => {
            const pStatus = model.apiProviderId
              ? providers.find((p) => p.id === model.apiProviderId)
              : null;
            return (
              <button
                key={model.id}
                onClick={() => onSelectModel(model)}
                className="text-left p-5 rounded-xl bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#E1DCEB] dark:border-[#1E192B] hover:border-violet-500/50 transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center gap-3 mb-3">
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-[12px] font-bold text-white shrink-0"
                      style={{ backgroundColor: model.accentHex }}
                    >
                      {model.monogram}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-[#14111D] dark:text-white truncate">
                        {model.name}
                      </div>
                      <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6] truncate">
                        {model.vendor}
                      </div>
                    </div>
                  </div>
                  <p className="text-[13px] text-[#4E4762] dark:text-[#ABA4C2] line-clamp-2 leading-relaxed">
                    {model.description}
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-[#F0EDF6] dark:border-[#1A1626] flex items-center justify-between text-[12px]">
                  <span className="text-[#6D6682] dark:text-[#8E86A6]">
                    {CATEGORY_MAP[model.categoryId]?.shortName}
                  </span>
                  <span
                    className={
                      pStatus?.connected
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : model.apiProviderId
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-[#6D6682] dark:text-[#8E86A6]'
                    }
                  >
                    {pStatus?.connected
                      ? 'API Active'
                      : model.apiProviderId
                        ? 'Key Required'
                        : 'Web / Open'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Popular AI Tools */}
      <section className="space-y-4">
        <h2 className="text-[20px] font-semibold text-[#14111D] dark:text-white">
          Popular AI Tools
        </h2>
        <div className="divide-y divide-[#E6E2F0] dark:divide-[#1C1728] rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-hidden">
          {popularModels.map((model) => (
            <button
              key={model.id}
              onClick={() => onSelectModel(model)}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[#F7F5FB] dark:hover:bg-[#14111D] transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-md flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                  style={{ backgroundColor: model.accentHex }}
                >
                  {model.monogram}
                </div>
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#14111D] dark:text-white truncate">
                    {model.name}
                  </div>
                  <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6] truncate">
                    {model.vendor} · {CATEGORY_MAP[model.categoryId]?.shortName}
                  </div>
                </div>
              </div>
              <div className="hidden sm:flex items-center gap-3 text-[12px] text-[#665F7A] dark:text-[#968EAD] whitespace-nowrap shrink-0">
                <span>
                  {model.pricing === 'completely_free'
                    ? 'Completely Free'
                    : model.pricing === 'paid_only'
                      ? 'Paid Only'
                      : 'Limited Free Tier'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {model.accessType === 'api_and_web'
                    ? 'API + Web'
                    : model.accessType === 'open_weights'
                      ? 'Open Source'
                      : 'Web Only'}
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Quick Access to All 12 Categories */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[20px] font-semibold text-[#14111D] dark:text-white">
            Explore by Category
          </h2>
          <span className="text-[13px] text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
            12 domains
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {AI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              onClick={() => onSelectCategory(cat.id)}
              className="text-left p-4 rounded-xl bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#E1DCEB] dark:border-[#1E192B] hover:border-violet-500/50 transition-colors"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[14px] font-semibold text-[#14111D] dark:text-white">
                  {String(cat.order).padStart(2, '0')}. {cat.shortName}
                </span>
                <span className="text-[12px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                  {countForCategory(cat.id)}
                </span>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[#5E5773] dark:text-[#968EAD] line-clamp-2">
                {cat.description}
              </p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
