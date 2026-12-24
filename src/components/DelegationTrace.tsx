import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, GitBranch, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { OrchestrationPlan } from '../types/ecosystem.ts';

interface DelegationTraceProps {
  plan: OrchestrationPlan;
}

export function DelegationTrace({ plan }: DelegationTraceProps) {
  const [expanded, setExpanded] = useState(plan.complexity === 'multi_step');

  const totalLatency = plan.steps.reduce((acc, s) => acc + s.latencyMs, 0);
  const totalTokens = plan.steps.reduce(
    (acc, s) => acc + s.inputTokensEst + s.outputTokensEst,
    0,
  );

  return (
    <div className="mb-4 rounded-xl border border-[#E1DCEB] dark:border-[#231E30] bg-[#FAF9FC] dark:bg-[#110E19] overflow-hidden">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F1EEF8] dark:hover:bg-[#171323] transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <GitBranch size={15} className="text-violet-600 dark:text-violet-400 shrink-0" />
          <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
            <span className="font-semibold text-[#14111D] dark:text-white">{plan.intent}</span>
            <span className="text-[#8E86A4]" aria-hidden="true">·</span>
            <span className="text-[#5E5773] dark:text-[#9D95B4] tabular-nums">
              {plan.steps.length} {plan.steps.length === 1 ? 'model step' : 'delegated steps'}
            </span>
            {totalLatency > 0 && (
              <>
                <span className="text-[#8E86A4]" aria-hidden="true">·</span>
                <span className="font-mono text-[12px] text-[#5E5773] dark:text-[#9D95B4] tabular-nums">
                  {(totalLatency / 1000).toFixed(2)}s
                </span>
              </>
            )}
            {totalTokens > 0 && (
              <>
                <span className="text-[#8E86A4]" aria-hidden="true">·</span>
                <span className="font-mono text-[12px] text-[#5E5773] dark:text-[#9D95B4] tabular-nums">
                  ~{totalTokens.toLocaleString()} tok
                </span>
              </>
            )}
          </div>
        </div>
        {expanded ? (
          <ChevronUp size={16} className="text-[#6F6884] dark:text-[#8E86A6] shrink-0" />
        ) : (
          <ChevronDown size={16} className="text-[#6F6884] dark:text-[#8E86A6] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-2 border-t border-[#EAE6F3] dark:border-[#1E192C] space-y-3">
          <p className="text-[13px] text-[#544E68] dark:text-[#A9A2BE]">{plan.summary}</p>
          <div className="divide-y divide-[#EAE6F3] dark:divide-[#1E192C]">
            {plan.steps.map((step, idx) => (
              <div key={step.id} className="py-3 first:pt-1 last:pb-0 flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  {step.status === 'completed' ? (
                    <CheckCircle2
                      size={15}
                      className={
                        step.substituted
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }
                    />
                  ) : step.status === 'unconfigured' ? (
                    <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400" />
                  ) : (
                    <XCircle size={15} className="text-rose-600 dark:text-rose-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="text-[13px] font-semibold text-[#14111D] dark:text-white">
                      {String(idx + 1).padStart(2, '0')}. {step.role}
                    </div>
                    <div className="text-[12px] font-mono text-[#68617E] dark:text-[#9890AF] tabular-nums">
                      {step.executedModelName}
                      {step.latencyMs > 0 ? ` · ${(step.latencyMs / 1000).toFixed(2)}s` : ''}
                    </div>
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#4E4762] dark:text-[#ABA4C2]">
                    {step.rationale}
                  </p>
                  {step.substituted && step.substitutionNote && (
                    <p className="mt-1 text-[12px] text-amber-800 dark:text-amber-300/90">
                      Fallback note: {step.substitutionNote}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
