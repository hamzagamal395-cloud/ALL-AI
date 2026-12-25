import { ExternalLink, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AI_CATEGORIES, AI_MODELS, CATEGORY_MAP } from '../data/catalog.ts';
import type { AiModelEntry, CategoryId, ProviderStatus } from '../types/ecosystem.ts';

interface DirectoryProps {
  providers: ProviderStatus[];
  onSelectModel: (model: AiModelEntry) => void;
}

export function Directory({ providers, onSelectModel }: DirectoryProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryId | 'all'>('all');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return AI_MODELS.filter((m) => {
      if (category !== 'all' && m.categoryId !== category) return false;
      if (!q) return true;
      return `${m.name} ${m.vendor} ${m.capabilities.join(' ')} ${m.freeTierLimits}`
        .toLowerCase()
        .includes(q);
    });
  }, [search, category]);

  return (
    <div className="max-w-[1280px] mx-auto px-5 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#14111D] dark:text-white">
            AI Tools Directory
          </h1>
          <p className="mt-1 text-[14px] text-[#5B5470] dark:text-[#9D95B4]">
            Detailed matrix comparing pricing models, documented pricing tiers and usage limits, direct web links,
            and live API integration status.
          </p>
        </div>
        <div className="text-[13px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
          {rows.length} entries
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B7391] pointer-events-none"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter directory by name, vendor, or limitation…"
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#DBD5E8] dark:border-[#241E33] text-[14px] text-[#14111D] dark:text-white placeholder-[#827A98] focus:border-violet-500 focus:outline-none"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as CategoryId | 'all')}
          aria-label="Filter directory by category"
          className="px-3.5 py-2.5 rounded-lg bg-[#FFFFFF] dark:bg-[#0E0C14] border border-[#DBD5E8] dark:border-[#241E33] text-[14px] text-[#14111D] dark:text-white focus:border-violet-500 focus:outline-none"
        >
          <option value="all">All 12 Categories</option>
          {AI_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {String(c.order).padStart(2, '0')}. {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* Data table */}
      <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#E1DCEB] dark:border-[#1E192B] text-[#6D6682] dark:text-[#8E86A6] bg-[#FAF9FC] dark:bg-[#110E19]">
              <th className="px-4 py-3 font-medium">Model / Tool</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Tier</th>
              <th className="px-4 py-3 font-medium">API Status</th>
              <th className="px-4 py-3 font-medium">Free-Tier Limitations</th>
              <th className="px-4 py-3 font-medium text-right">Access</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECE8F4] dark:divide-[#1A1626]">
            {rows.map((model) => {
              const pStatus = model.apiProviderId
                ? providers.find((p) => p.id === model.apiProviderId)
                : null;
              const isConnected = Boolean(pStatus?.connected);
              return (
                <tr
                  key={model.id}
                  onClick={() => onSelectModel(model)}
                  className="hover:bg-[#F7F5FB] dark:hover:bg-[#14111D] transition-colors cursor-pointer"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                        style={{ backgroundColor: model.accentHex }}
                      >
                        {model.monogram}
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-[#14111D] dark:text-white whitespace-nowrap">
                          {model.name}
                        </div>
                        <div className="text-[11px] text-[#6D6682] dark:text-[#8E86A6] whitespace-nowrap">
                          {model.vendor}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#4F4863] dark:text-[#B5AECB] whitespace-nowrap">
                    {CATEGORY_MAP[model.categoryId]?.shortName}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={
                        model.pricing === 'completely_free'
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : model.pricing === 'paid_only'
                            ? 'text-rose-700 dark:text-rose-400 font-medium'
                            : 'text-[#524B65] dark:text-[#ABA4C2]'
                      }
                    >
                      {model.pricing === 'completely_free'
                        ? 'Completely Free'
                        : model.pricing === 'paid_only'
                          ? 'Paid Only'
                          : 'Limited Free'}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={
                        isConnected
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : model.apiProviderId
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-[#6D6682] dark:text-[#8E86A6]'
                      }
                    >
                      {isConnected
                        ? 'Connected'
                        : model.apiProviderId
                          ? `Key needed (${model.apiProviderId})`
                          : 'Web / Local only'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[#554E6B] dark:text-[#9D95B4] max-w-[300px]">
                    <span className="line-clamp-2">{model.freeTierLimits}</span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <a
                      href={model.directUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-400 hover:underline font-medium"
                    >
                      <span>Site</span>
                      <ExternalLink size={12} />
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
