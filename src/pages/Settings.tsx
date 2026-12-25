import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Moon,
  Sun,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  deleteConversation,
  fetchConversations,
  fetchUsageStats,
  removeProviderKey,
  saveProviderKey,
  setProviderEnabled,
} from '../lib/api.ts';
import type {
  ConversationSummary,
  ProviderStatus,
  ThirdPartyProviderId,
  UsageStatsResponse,
} from '../types/ecosystem.ts';

interface SettingsProps {
  user: User | null;
  providers: ProviderStatus[];
  theme: 'dark' | 'light';
  onChangeTheme: (theme: 'dark' | 'light') => void;
  onProvidersChanged: (providers: ProviderStatus[]) => void;
  onOpenConversation: (id: string) => void;
  onSignIn: () => void;
}

type SettingsTab = 'providers' | 'appearance' | 'history' | 'usage';

export function Settings({
  user,
  providers,
  theme,
  onChangeTheme,
  onProvidersChanged,
  onOpenConversation,
  onSignIn,
}: SettingsProps) {
  const [tab, setTab] = useState<SettingsTab>('providers');
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [history, setHistory] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [usage, setUsage] = useState<UsageStatsResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);

  useEffect(() => {
    if (!user) return;
    if (tab === 'history') {
      setHistoryLoading(true);
      fetchConversations()
        .then(setHistory)
        .catch(() => {})
        .finally(() => setHistoryLoading(false));
    }
    if (tab === 'usage') {
      setUsageLoading(true);
      fetchUsageStats()
        .then(setUsage)
        .catch(() => {})
        .finally(() => setUsageLoading(false));
    }
  }, [tab, user]);

  const handleSaveKey = async (e: FormEvent, providerId: ThirdPartyProviderId) => {
    e.preventDefault();
    const apiKey = (keyDrafts[providerId] || '').trim();
    if (!apiKey) return;
    setFeedback(null);
    setBusyProvider(providerId);
    try {
      const res = await saveProviderKey({ providerId, apiKey, verify: true });
      onProvidersChanged(res.providers);
      setKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
      setFeedback({
        type: 'ok',
        text: `Verified and encrypted your ${providerId} API key on the server.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save API key.',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleToggleProvider = async (providerId: ThirdPartyProviderId, isEnabled: boolean) => {
    setFeedback(null);
    setBusyProvider(providerId);
    try {
      const updated = await setProviderEnabled(providerId, isEnabled);
      onProvidersChanged(updated);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to toggle provider.',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleRemoveKey = async (providerId: ThirdPartyProviderId) => {
    setFeedback(null);
    setBusyProvider(providerId);
    try {
      const updated = await removeProviderKey(providerId);
      onProvidersChanged(updated);
      setFeedback({ type: 'ok', text: `Removed stored ${providerId} key.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove key.',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDeleteConv = async (id: string) => {
    try {
      await deleteConversation(id);
      setHistory((prev) => prev.filter((c) => c.id !== id));
    } catch {
      setFeedback({ type: 'err', text: 'Could not delete conversation.' });
    }
  };

  return (
    <div className="max-w-[1040px] mx-auto px-5 lg:px-8 py-8 space-y-6">
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-[#14111D] dark:text-white">
          Settings
        </h1>
        <p className="mt-1 text-[14px] text-[#5B5470] dark:text-[#9D95B4]">
          Manage connected AI providers, appearance, saved conversations, and real usage metrics.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EAE6F4] dark:bg-[#14111D] w-fit overflow-x-auto max-w-full">
        {(
          [
            { id: 'providers', label: 'Connected Providers' },
            { id: 'appearance', label: 'Theme' },
            { id: 'history', label: 'Chat History' },
            { id: 'usage', label: 'Usage Statistics' },
          ] as { id: SettingsTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setTab(t.id);
              setFeedback(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === t.id
                ? 'bg-[#FFFFFF] dark:bg-violet-600 text-[#14111D] dark:text-white shadow-xs'
                : 'text-[#5A536F] dark:text-[#9D95B4] hover:text-[#14111D] dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-[13px] ${
            feedback.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/8 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
          ) : (
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB: Connected Providers */}
      {tab === 'providers' && (
        <div className="space-y-4">
          {!user && (
            <div className="p-5 rounded-xl border border-violet-500/30 bg-violet-600/8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-[14px] font-semibold text-[#14111D] dark:text-white">
                  Sign in to connect external AI providers
                </div>
                <p className="text-[13px] text-[#5B5470] dark:text-[#ABA4C2]">
                  Your personal provider keys are encrypted server-side in PostgreSQL and never
                  exposed to the browser.
                </p>
              </div>
              <button
                onClick={onSignIn}
                className="py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            </div>
          )}

          <div className="divide-y divide-[#E4DFEF] dark:divide-[#1E192C] rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14]">
            {providers.map((provider) => (
              <div key={provider.id} className="p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-[15px] font-semibold text-[#14111D] dark:text-white">
                        {provider.name}
                      </h2>
                      <span
                        className={`text-[12px] font-medium ${
                          provider.connected
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {provider.connected
                          ? provider.builtIn
                            ? 'Active (Server-managed)'
                            : 'Connected'
                          : 'Not configured'}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#4E4762] dark:text-[#ABA4C2]">
                      {provider.description}
                    </p>
                    <p className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
                      {provider.freeTierInfo}
                    </p>
                    {provider.keyHint && (
                      <p className="text-[12px] font-mono text-[#6D6682] dark:text-[#968EAD]">
                        Stored key: {provider.keyHint}
                        {provider.lastVerifiedAt
                          ? ` · Verified ${new Date(provider.lastVerifiedAt).toLocaleDateString()}`
                          : ''}
                      </p>
                    )}
                  </div>
                  <a
                    href={provider.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>Provider Docs</span>
                    <ExternalLink size={12} />
                  </a>
                </div>

                {/* Never render an API key input for built-in server Gemini */}
                {!provider.builtIn && user && (
                  <div className="pt-2 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                    <form
                      onSubmit={(e) => handleSaveKey(e, provider.id as ThirdPartyProviderId)}
                      className="flex-1 flex gap-2"
                    >
                      <div className="relative flex-1">
                        <KeyRound
                          size={14}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7B7391] pointer-events-none"
                        />
                        <input
                          type="password"
                          value={keyDrafts[provider.id] ?? ''}
                          onChange={(e) =>
                            setKeyDrafts((prev) => ({ ...prev, [provider.id]: e.target.value }))
                          }
                          placeholder={
                            provider.id === 'cloudflare'
                              ? '32-character Account ID:API Token…'
                              : provider.keyHint
                              ? 'Enter a new key to replace stored key…'
                              : `Paste ${provider.name} API key…`
                          }
                          autoComplete="off"
                          className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#FAF9FC] dark:bg-[#14111D] border border-[#DBD5E8] dark:border-[#262035] text-[13px] text-[#14111D] dark:text-white placeholder-[#827A98] focus:border-violet-500 focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={
                          busyProvider === provider.id || !(keyDrafts[provider.id] ?? '').trim()
                        }
                        className="py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white text-[13px] font-medium whitespace-nowrap shrink-0"
                      >
                        {busyProvider === provider.id ? 'Verifying…' : 'Verify & Save'}
                      </button>
                    </form>

                    {provider.keyHint && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() =>
                            handleToggleProvider(
                              provider.id as ThirdPartyProviderId,
                              !provider.isEnabled,
                            )
                          }
                          disabled={busyProvider === provider.id}
                          className="py-2 px-3 rounded-lg border border-[#DBD5E8] dark:border-[#282238] text-[12px] font-medium text-[#14111D] dark:text-white hover:bg-[#F2EFF8] dark:hover:bg-[#191526]"
                        >
                          {provider.isEnabled ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          onClick={() => handleRemoveKey(provider.id as ThirdPartyProviderId)}
                          disabled={busyProvider === provider.id}
                          aria-label={`Remove ${provider.name} key`}
                          className="p-2 rounded-lg border border-[#DBD5E8] dark:border-[#282238] text-[#6D6682] hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: Appearance */}
      {tab === 'appearance' && (
        <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] p-6 space-y-4">
          <h2 className="text-[16px] font-semibold text-[#14111D] dark:text-white">
            Interface Theme
          </h2>
          <p className="text-[13px] text-[#5B5470] dark:text-[#9D95B4]">
            Dark obsidian mode is enabled by default. Switching themes updates immediately across
            every view and saves to your account when signed in.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <button
              onClick={() => onChangeTheme('dark')}
              className={`p-4 rounded-xl border text-left transition-colors ${
                theme === 'dark'
                  ? 'border-violet-500 bg-violet-600/10'
                  : 'border-[#E1DCEB] dark:border-[#231E30] hover:border-violet-400/50'
              }`}
            >
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#14111D] dark:text-white">
                <Moon size={16} />
                <span>Obsidian Dark</span>
              </div>
              <p className="mt-1 text-[12px] text-[#665F7A] dark:text-[#968EAD]">
                Deep black canvas with violet accent lighting.
              </p>
            </button>
            <button
              onClick={() => onChangeTheme('light')}
              className={`p-4 rounded-xl border text-left transition-colors ${
                theme === 'light'
                  ? 'border-violet-500 bg-violet-600/10'
                  : 'border-[#E1DCEB] dark:border-[#231E30] hover:border-violet-400/50'
              }`}
            >
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#14111D] dark:text-white">
                <Sun size={16} />
                <span>Alabaster Light</span>
              </div>
              <p className="mt-1 text-[12px] text-[#665F7A] dark:text-[#968EAD]">
                High-contrast daylight workspace surface.
              </p>
            </button>
          </div>
        </div>
      )}

      {/* TAB: Chat History */}
      {tab === 'history' && (
        <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-hidden">
          {!user ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-[15px] font-medium text-[#14111D] dark:text-white">
                Sign in to view your saved chat history.
              </p>
              <button
                onClick={onSignIn}
                className="py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium"
              >
                Sign in with Google
              </button>
            </div>
          ) : historyLoading ? (
            <div className="p-8 text-[14px] text-[#6D6682] dark:text-[#8E86A6]">
              Loading saved conversations…
            </div>
          ) : history.length === 0 ? (
            <div className="p-10 text-center text-[14px] text-[#6D6682] dark:text-[#8E86A6]">
              No saved conversations yet. Start a prompt in the Central Workspace to save it here.
            </div>
          ) : (
            <div className="divide-y divide-[#EAE6F3] dark:divide-[#1C1728]">
              {history.map((conv) => (
                <div
                  key={conv.id}
                  className="px-5 py-4 flex items-center justify-between gap-4 hover:bg-[#F7F5FB] dark:hover:bg-[#14111D]"
                >
                  <button
                    onClick={() => onOpenConversation(conv.id)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="text-[14px] font-medium text-[#14111D] dark:text-white truncate">
                      {conv.title}
                    </div>
                    <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                      Mode: {conv.mode} · Updated {new Date(conv.updatedAt).toLocaleString()}
                    </div>
                  </button>
                  <button
                    onClick={() => handleDeleteConv(conv.id)}
                    aria-label="Delete conversation"
                    className="p-2 rounded-lg text-[#6D6682] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: Usage Statistics */}
      {tab === 'usage' && (
        <div className="space-y-6">
          {!user ? (
            <div className="p-10 text-center rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] space-y-3">
              <p className="text-[15px] font-medium text-[#14111D] dark:text-white">
                Sign in to track your real AI usage and token estimates.
              </p>
              <button
                onClick={onSignIn}
                className="py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium"
              >
                Sign in with Google
              </button>
            </div>
          ) : usageLoading ? (
            <div className="p-8 text-[14px] text-[#6D6682] dark:text-[#8E86A6]">
              Loading usage analytics…
            </div>
          ) : !usage || usage.totalRequests === 0 ? (
            <div className="p-10 text-center rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] text-[14px] text-[#6D6682] dark:text-[#8E86A6]">
              No requests logged yet. Run a prompt in the Central Workspace to start tracking real
              provider usage and latency.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#E1DCEB] dark:bg-[#1E192B] rounded-xl overflow-hidden border border-[#E1DCEB] dark:border-[#1E192B]">
                <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
                  <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
                    Requests (30d)
                  </div>
                  <div className="mt-1 text-[26px] font-bold text-[#14111D] dark:text-white tabular-nums">
                    {usage.totalRequests}
                  </div>
                </div>
                <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
                  <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
                    Est. Tokens Used
                  </div>
                  <div className="mt-1 text-[26px] font-bold text-[#14111D] dark:text-white tabular-nums">
                    {(usage.totalInputTokens + usage.totalOutputTokens).toLocaleString()}
                  </div>
                </div>
                <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
                  <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">Avg Latency</div>
                  <div className="mt-1 text-[26px] font-bold text-[#14111D] dark:text-white tabular-nums">
                    {(usage.avgLatencyMs / 1000).toFixed(2)}s
                  </div>
                </div>
                <div className="bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
                  <div className="text-[12px] text-[#6D6682] dark:text-[#8E86A6]">Errors</div>
                  <div className="mt-1 text-[26px] font-bold text-[#14111D] dark:text-white tabular-nums">
                    {usage.errorCount}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
                  <h3 className="text-[14px] font-semibold text-[#14111D] dark:text-white mb-4">
                    Requests by Provider
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={usage.byProvider}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(139,92,246,0.14)" />
                        <XAxis dataKey="providerId" tick={{ fontSize: 12, fill: '#8E86A6' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#8E86A6' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#14111D',
                            border: '1px solid #2A233D',
                            borderRadius: '8px',
                            color: '#F1EFF7',
                          }}
                        />
                        <Bar dataKey="requests" fill="#8B5CF6" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] p-5">
                  <h3 className="text-[14px] font-semibold text-[#14111D] dark:text-white mb-4">
                    Daily Activity
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={usage.daily}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(139,92,246,0.14)" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8E86A6' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#8E86A6' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#14111D',
                            border: '1px solid #2A233D',
                            borderRadius: '8px',
                            color: '#F1EFF7',
                          }}
                        />
                        <Bar dataKey="requests" fill="#6366F1" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
