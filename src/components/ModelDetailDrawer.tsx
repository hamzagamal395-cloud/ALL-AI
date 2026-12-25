import { ArrowRight, ExternalLink, X } from 'lucide-react';
import { CATEGORY_MAP } from '../data/catalog.ts';
import type { AiModelEntry, ProviderStatus } from '../types/ecosystem.ts';

interface ModelDetailDrawerProps {
  model: AiModelEntry | null;
  providers: ProviderStatus[];
  onClose: () => void;
  onUseInWorkspace: (model: AiModelEntry) => void;
  onOpenSettings: () => void;
}

function isValidExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function ModelDetailDrawer({
  model,
  providers,
  onClose,
  onUseInWorkspace,
  onOpenSettings,
}: ModelDetailDrawerProps) {
  if (!model) return null;

  const category = CATEGORY_MAP[model.categoryId];
  const providerStatus = model.apiProviderId
    ? providers.find((p) => p.id === model.apiProviderId)
    : null;
  const isApiConnected = Boolean(providerStatus?.connected);

  const safeExternalUrl = isValidExternalUrl(model.directUrl) ? model.directUrl : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${model.name} details`}
        className="relative z-10 w-full max-w-lg h-full overflow-y-auto bg-[#FFFFFF] dark:bg-[#0E0C14] border-l border-[#E1DCEB] dark:border-[#231E30] p-6 sm:p-8 flex flex-col"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 pb-6 border-b border-[#EAE6F3] dark:border-[#1E192C]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center text-[15px] font-bold text-white shrink-0"
              style={{ backgroundColor: model.accentHex }}
            >
              {model.monogram}
            </div>
            <div className="min-w-0">
              <h2 className="text-[20px] font-semibold text-[#14111D] dark:text-white truncate">
                {model.name}
              </h2>
              <p className="text-[13px] text-[#665F7A] dark:text-[#968EAD]">
                {model.vendor} · {category?.shortName}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close model details"
            className="p-2 rounded-lg text-[#665F7A] dark:text-[#968EAD] hover:bg-[#F2EFF8] dark:hover:bg-[#191526] shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 py-6 space-y-6">
          <p className="text-[15px] leading-relaxed text-[#2D273D] dark:text-[#DBD7E8]">
            {model.description}
          </p>

          {/* Specification grid */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 py-5 border-y border-[#EAE6F3] dark:border-[#1E192C] text-[13px]">
            <div>
              <dt className="text-[#6F6884] dark:text-[#8880A0]">Pricing Tier</dt>
              <dd className="mt-1 font-medium text-[#14111D] dark:text-white">
                {model.pricing === 'completely_free'
                  ? 'Completely Free / Open'
                  : model.pricing === 'paid_only'
                    ? 'Paid Only'
                    : 'Limited Free Tier'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6F6884] dark:text-[#8880A0]">Access Type</dt>
              <dd className="mt-1 font-medium text-[#14111D] dark:text-white">
                {model.accessType === 'api_and_web'
                  ? 'API & Web Access'
                  : model.accessType === 'open_weights'
                    ? 'Open Weights / Self-Host'
                    : 'Direct Web Access Only'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6F6884] dark:text-[#8880A0]">API Integration</dt>
              <dd
                className={`mt-1 font-medium ${
                  isApiConnected
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : model.apiProviderId
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-[#554E6B] dark:text-[#968EAD]'
                }`}
              >
                {isApiConnected
                  ? `Connected (${providerStatus?.name})`
                  : model.apiProviderId
                    ? `Requires ${providerStatus?.name ?? model.apiProviderId} Key`
                    : 'Web / Local Only'}
              </dd>
            </div>
            <div>
              <dt className="text-[#6F6884] dark:text-[#8880A0]">Availability</dt>
              <dd className="mt-1 font-medium text-[#14111D] dark:text-white capitalize">
                {model.availability.replace('_', ' ')}
              </dd>
            </div>
          </dl>

          {/* Pricing and usage limits */}
          <div>
            <h3 className="text-[13px] font-semibold text-[#14111D] dark:text-white mb-1.5">
              Pricing & Usage Limits
            </h3>
            <p className="text-[14px] leading-relaxed text-[#4F4863] dark:text-[#ABA4C2]">
              {model.freeTierLimits}
            </p>
          </div>

          {/* Capabilities */}
          <div>
            <h3 className="text-[13px] font-semibold text-[#14111D] dark:text-white mb-2">
              Core Capabilities
            </h3>
            <p className="text-[14px] text-[#4F4863] dark:text-[#C4BDD8]">
              {model.capabilities.join(' · ')}
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="pt-5 border-t border-[#EAE6F3] dark:border-[#1E192C] flex flex-col sm:flex-row gap-3">
          {model.supportsTextChat && model.apiProviderId && isApiConnected && (
            <button
              onClick={() => {
                onUseInWorkspace(model);
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[14px] font-medium transition-colors"
            >
              <span>Run in Workspace</span>
              <ArrowRight size={15} />
            </button>
          )}
          {model.apiProviderId && !isApiConnected && (
            <button
              onClick={() => {
                onOpenSettings();
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#14111D] dark:bg-violet-600 hover:bg-[#272138] dark:hover:bg-violet-500 text-white text-[14px] font-medium transition-colors"
            >
              <span>Configure API Key</span>
            </button>
          )}
          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-[#DCD6E9] dark:border-[#2C253D] text-[#14111D] dark:text-white hover:bg-[#F2EFF8] dark:hover:bg-[#181424] text-[14px] font-medium transition-colors"
            >
              <span>Open Official Site</span>
              <ExternalLink size={14} />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
