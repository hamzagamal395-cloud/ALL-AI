import { onAuthStateChanged, type User } from 'firebase/auth';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { fetchCurrentUser, fetchProviderStatuses, saveUserTheme } from './lib/api.ts';
import { auth, completeGoogleRedirect, logOut, signInWithGoogle } from './lib/firebase.ts';
const ModelDetailDrawer = lazy(() =>
  import('./components/ModelDetailDrawer.tsx').then((module) => ({
    default: module.ModelDetailDrawer,
  })),
);
const Dashboard = lazy(() =>
  import('./pages/Dashboard.tsx').then((module) => ({ default: module.Dashboard })),
);
const Directory = lazy(() =>
  import('./pages/Directory.tsx').then((module) => ({ default: module.Directory })),
);
const Explorer = lazy(() =>
  import('./pages/Explorer.tsx').then((module) => ({ default: module.Explorer })),
);
const Settings = lazy(() =>
  import('./pages/Settings.tsx').then((module) => ({ default: module.Settings })),
);
const VideoStudio = lazy(() =>
  import('./pages/VideoStudio.tsx').then((module) => ({ default: module.VideoStudio })),
);
const Workspace = lazy(() =>
  import('./pages/Workspace.tsx').then((module) => ({ default: module.Workspace })),
);
import type {
  AiModelEntry,
  CategoryId,
  OrchestrationMode,
  ProviderStatus,
  ViewId,
} from './types/ecosystem.ts';

const RECENT_MODELS_KEY = 'all_ai_recent_models';
const THEME_STORAGE_KEY = 'all_ai_theme';

export default function App() {
  const [activeView, setActiveView] = useState<ViewId>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [selectedModel, setSelectedModel] = useState<AiModelEntry | null>(null);
  const [explorerCategory, setExplorerCategory] = useState<CategoryId | 'all'>('all');

  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<OrchestrationMode>('auto');
  const [workspaceModelIds, setWorkspaceModelIds] = useState<string[] | undefined>(undefined);
  const [workspaceConvId, setWorkspaceConvId] = useState<string | null>(null);
  const [newSessionSignal, setNewSessionSignal] = useState(0);

  const [recentModelIds, setRecentModelIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_MODELS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  // Sync `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const refreshProviders = useCallback(async () => {
    try {
      const list = await fetchProviderStatuses();
      setProviders(list);
    } catch (error) {
      console.error('Failed to fetch provider statuses:', error);
    }
  }, []);

  // Complete a Google redirect sign-in when the browser returns to the app.
  useEffect(() => {
    completeGoogleRedirect().catch((err) => {
      console.error('Google redirect sign-in failed:', err);
      const code = (err as { code?: string })?.code;
      window.alert(code === 'auth/unauthorized-domain'
        ? 'Google sign-in is blocked for this website. Add all-ai-production.up.railway.app to Firebase Authentication > Settings > Authorized domains.'
        : `Google sign-in failed: ${code || (err as Error).message || 'Unknown error'}`);
    });
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthLoading(false);
      if (fbUser) {
        try {
          const profile = await fetchCurrentUser();
          if (profile.theme === 'light' || profile.theme === 'dark') {
            setTheme(profile.theme);
          }
        } catch (err) {
          console.error('Profile sync failed:', err);
        }
      }
      refreshProviders();
    });
    return unsubscribe;
  }, [refreshProviders]);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Google Sign-In failed:', err);
      const code = (err as { code?: string })?.code;
      const message = code === 'auth/unauthorized-domain'
        ? 'Google sign-in is blocked because this website domain is not authorized in Firebase. Add all-ai-production.up.railway.app under Firebase Authentication > Settings > Authorized domains.'
        : code === 'auth/operation-not-allowed'
          ? 'Google sign-in is not enabled. Enable the Google provider in Firebase Authentication > Sign-in method.'
          : code === 'auth/popup-closed-by-user'
            ? 'The Google sign-in window was closed before completing sign-in.'
            : `Google sign-in failed (${code || 'unknown error'}): ${(err as Error).message || 'Please try again.'}`;
      window.alert(message);
    }
  };

  const handleSignOut = async () => {
    await logOut();
    setWorkspaceConvId(null);
    refreshProviders();
  };

  const handleChangeTheme = async (next: 'dark' | 'light') => {
    setTheme(next);
    if (user) {
      try {
        await saveUserTheme(next);
      } catch (err) {
        console.error('Could not save theme preference:', err);
      }
    }
  };

  const recordRecentModels = (ids: string[]) => {
    setRecentModelIds((prev) => {
      const merged = Array.from(new Set([...ids, ...prev])).slice(0, 6);
      try {
        localStorage.setItem(RECENT_MODELS_KEY, JSON.stringify(merged));
      } catch {
        // ignore
      }
      return merged;
    });
  };

  const handleLaunchPrompt = (prompt: string) => {
    setWorkspaceMode('auto');
    setWorkspaceConvId(null);
    setPendingPrompt(prompt);
    setActiveView('workspace');
  };

  const handleUseModelInWorkspace = (model: AiModelEntry) => {
    setWorkspaceMode('manual');
    setWorkspaceModelIds([model.id]);
    setWorkspaceConvId(null);
    recordRecentModels([model.id]);
    setActiveView('workspace');
  };

  const handleSelectCategory = (catId: CategoryId) => {
    setExplorerCategory(catId);
    setActiveView('explorer');
  };

  const handleOpenConversation = (id: string) => {
    setWorkspaceConvId(id);
    setActiveView('workspace');
  };

  const handleNewSession = () => {
    setWorkspaceConvId(null);
    setWorkspaceMode('auto');
    setNewSessionSignal((s) => s + 1);
    setActiveView('workspace');
  };

  const connectedCount = providers.filter((p) => p.connected).length;

  return (
    <div className="min-h-screen flex bg-[#F6F5FA] dark:bg-[#07060A] text-[#14111D] dark:text-[#F1EFF7]">
      <Sidebar
        activeView={activeView}
        onNavigate={(view) => {
          if (view === 'explorer') setExplorerCategory('all');
          setActiveView(view);
        }}
        user={user}
        authLoading={authLoading}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        connectedProviderCount={connectedCount}
        totalProviderCount={providers.length || 7}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeView={activeView}
          onOpenMobile={() => setMobileNavOpen(true)}
          onNewChat={handleNewSession}
        />

        <main className="flex-1 min-w-0">
          <Suspense
            fallback={
              <div
                className="flex min-h-[45vh] items-center justify-center text-sm text-[#6D6682] dark:text-[#9D95B4]"
                role="status"
                aria-live="polite"
              >
                Loading workspace…
              </div>
            }
          >
          {activeView === 'dashboard' && (
            <Dashboard
              providers={providers}
              recentModelIds={recentModelIds}
              onLaunchPrompt={handleLaunchPrompt}
              onNavigate={setActiveView}
              onSelectCategory={handleSelectCategory}
              onSelectModel={setSelectedModel}
            />
          )}

          {activeView === 'workspace' && (
            <Workspace
              user={user}
              providers={providers}
              pendingPrompt={pendingPrompt}
              onConsumePendingPrompt={() => setPendingPrompt(null)}
              initialMode={workspaceMode}
              initialModelIds={workspaceModelIds}
              initialConversationId={workspaceConvId}
              newSessionSignal={newSessionSignal}
              onUsedModels={recordRecentModels}
              onSignIn={handleSignIn}
              onOpenSettings={() => setActiveView('settings')}
              onOpenVideoStudio={() => setActiveView('video')}
            />
          )}

          {activeView === 'video' && (
            <VideoStudio
              user={user}
              onSignIn={handleSignIn}
              onOpenSettings={() => setActiveView('settings')}
            />
          )}

          {activeView === 'explorer' && (
            <Explorer
              key={explorerCategory}
              providers={providers}
              initialCategory={explorerCategory}
              onSelectModel={setSelectedModel}
            />
          )}

          {activeView === 'directory' && (
            <Directory providers={providers} onSelectModel={setSelectedModel} />
          )}

          {activeView === 'settings' && (
            <Settings
              user={user}
              providers={providers}
              theme={theme}
              onChangeTheme={handleChangeTheme}
              onProvidersChanged={setProviders}
              onOpenConversation={handleOpenConversation}
              onSignIn={handleSignIn}
            />
          )}
          </Suspense>
        </main>
      </div>

      {selectedModel && (
        <Suspense fallback={null}>
          <ModelDetailDrawer
            model={selectedModel}
            providers={providers}
            onClose={() => setSelectedModel(null)}
            onUseInWorkspace={handleUseModelInWorkspace}
            onOpenSettings={() => setActiveView('settings')}
          />
        </Suspense>
      )}
    </div>
  );
}
