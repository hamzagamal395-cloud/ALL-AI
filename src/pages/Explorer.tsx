import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AI_CATEGORIES, AI_MODELS, CATEGORY_MAP } from '../data/catalog.ts';
import type { AiModelEntry, CategoryId, PricingTier, ProviderStatus } from '../types/ecosystem.ts';

interface ExplorerProps {
  providers: ProviderStatus[];
  initialCategory?: CategoryId | 'all';
  onSelectModel: (model: AiModelEntry) => void;
}

type AccessFilter = 'all' | 'api_and_web' | 'open_weights' | 'web_only' | 'connected_only';

export function Explorer({ providers, initialCategory = 'all', onSelectModel }: ExplorerProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryId | 'all'>(initialCategory);
  const [pricing, setPricing] = useState<'all' | PricingTier>('all');
  const [access, setAccess] = useState<AccessFilter>('all');

  const connectedProviderIds = useMemo(
    () => new Set(providers.filter((p) => p.connected).map((p) => p.id)),
    [providers],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return AI_MODELS.filter((m) => {
      if (
        category !== 'all' &&
        m.categoryId !== category &&
        !m.secondaryCategories?.includes(category)
      ) {
        return false;
      }
      if (pricing !== 'all' && m.pricing !== pricing) return false;
      if (access === 'connected_only') {
        if (!m.apiProviderId || !connectedProviderIds.has(m.apiProviderId)) return false;
      } else if (access !== 'all' && m.accessType !== access) {
        return false;
      }
      if (q) {
        const hay = [
          m.name,
          m.vendor,
          m.description,
          CATEGORY_MAP[m.categoryId]?.name ?? '',
          ...m.capabilities,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [search, category, pricing, access, connectedProviderIds]);

  const resetFilters = () => {
    setSearch('');
    setCategory('all');
    setPricing('all');
    setAccess('all');
  };

  return (
    <div className="max-w-[1280px] mx-auto px-5 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#14111D] dark:text-white">
            AI Explorer
          </h1>
          <p className="mt-1 text-[14px] text-[#5B5470] dark:text-[#9D95B4]">
            Browse verified free and open-source AI models across all 12 domains. Completely free
            tools are clearly distinguished from limited free tiers.
          </p>
        </div>
        <div className="text-[13px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums shrink-0">
          {filtered.length} of {AI_MODELS.length} models
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="space-y-4 pb-6 border-b border-[#E1DCEB] dark:border-[#1E192B]">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B7391] pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search models, vendors, or capabilities…"
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#DBD5E8] dark:border-[#241E33] text-[14px] text-[#14111D] dark:text-white placeholder-[#827A98] focus:border-violet-500 focus:outline-none"
            />
          </div>

          <select
            value={pricing}
            onChange={(e) => setPricing(e.target.value as 'all' | PricingTier)}
            aria-label="Filter by pricing tier"
            className="px-3.5 py-2.5 rounded-lg bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#DBD5E8] dark:border-[#241E33] text-[14px] text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none"
          >
            <option value="all">All Pricing Tiers</option>
            <option value="completely_free">Completely Free / Open</option>
            <option value="limited_free_tier">Limited Free Tier</option>
            <option value="paid_only">Paid Only</option>
          </select>

          <select
            value={access}
            onChange={(e) => setAccess(e.target.value as AccessFilter)}
            aria-label="Filter by integration type"
            className="px-3.5 py-2.5 rounded-lg bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#DBD5E8] dark:border-[#241E33] text-[14px] text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none"
          >
            <option value="all">All Access Types</option>
            <option value="connected_only">Live API Connected</option>
            <option value="api_and_web">API Integrable</option>
            <option value="open_weights">Open Weights / Local</option>
            <option value="web_only">Direct Web Only</option>
          </select>
        </div>

        {/* Category segmented buttons */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => setCategory('all')}
            className={`px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              category === 'all'
                ? 'bg-violet-600 text-white'
                : 'text-[#554E6B] dark:text-[#9D95B4] hover:bg-[#EAE6F4] dark:hover:bg-[#171324]'
            }`}
          >
            All Categories
          </button>
          {AI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setCategory(cat.id)}
              className={`px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                category === cat.id
                  ? 'bg-violet-600 text-white'
                  : 'text-[#554E6B] dark:text-[#9D95B4] hover:bg-[#EAE6F4] dark:hover:bg-[#171324]'
              }`}
            >
              {cat.shortName}
            </button>
          ))}
        </div>
      </div>

      {/* Results grid */}
      {filtered.length === 0 ? (
        <div className="py-16 text-center rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14]">
          <p className="text-[15px] font-medium text-[#14111D] dark:text-white">
            No models match those filters.
          </p>
          <p className="mt-1 text-[13px] text-[#6D6682] dark:text-[#8E86A6]">
            Try clearing your search term or switching to another category.
          </p>
          <button
            onClick={resetFilters}
            className="mt-4 py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((model) => {
            const pStatus = model.apiProviderId
              ? providers.find((p) => p.id === model.apiProviderId)
              : null;
            const connected = Boolean(pStatus?.connected);
            return (
              <button
                key={model.id}
                onClick={() => onSelectModel(model)}
                className="text-left p-5 rounded-xl bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#E1DCEB] dark:border-[#1E192B] hover:border-violet-500/50 transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-lg flex items-center justify-center text-[13px] font-bold text-white shrink-0"
                        style={{ backgroundColor: model.accentHex }}
                      >
                        {model.monogram}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-[15px] font-semibold text-[#14111D] dark:text-white truncate">
                          {model.name}
                        </h3>
                        <p className="text-[12px] text-[#6D6682] dark:text-[#8E86A6] truncate">
                          {model.vendor} · {CATEGORY_MAP[model.categoryId]?.shortName}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-[13px] leading-relaxed text-[#4E4762] dark:text-[#ABA4C2] line-clamp-2">
                    {model.description}
                  </p>

                  <p className="mt-3 text-[12px] text-[#665F7A] dark:text-[#8D85A6] line-clamp-2">
                    Limits: {model.freeTierLimits}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[#F0EDF6] dark:border-[#1A1626] flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-[#524B65] dark:text-[#C0B9D4]">
                    {model.pricing === 'completely_free'
                      ? 'Completely Free'
                      : model.pricing === 'paid_only'
                        ? 'Paid Only'
                        : 'Limited Free Tier'}
                  </span>
                  <span
                    className={
                      connected
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap'
                        : model.apiProviderId
                          ? 'text-amber-700 dark:text-amber-400 whitespace-nowrap'
                          : 'text-[#6D6682] dark:text-[#8E86A6] whitespace-nowrap'
                    }
                  >
                    {connected
                      ? 'API Active'
                      : model.apiProviderId
                        ? `Key Required (${model.apiProviderId})`
                        : model.accessType === 'open_weights'
                          ? 'Open Weights'
                          : 'Direct Web'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
