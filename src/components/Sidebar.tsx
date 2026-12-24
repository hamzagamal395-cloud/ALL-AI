import {
  Clapperboard,
  Compass,
  LayoutDashboard,
  Library,
  LogIn,
  LogOut,
  MessageSquare,
  Settings,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { BrandMark } from './BrandMark.tsx';
import type { ViewId } from '../types/ecosystem.ts';

interface SidebarProps {
  activeView: ViewId;
  onNavigate: (view: ViewId) => void;
  user: User | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  connectedProviderCount: number;
  totalProviderCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: ViewId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'workspace', label: 'Central Workspace', icon: MessageSquare },
  { id: 'video', label: 'Video Studio', icon: Clapperboard },
  { id: 'explorer', label: 'AI Explorer', icon: Compass },
  { id: 'directory', label: 'Tools Directory', icon: Library },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  activeView,
  onNavigate,
  user,
  authLoading,
  onSignIn,
  onSignOut,
  connectedProviderCount,
  totalProviderCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const handleNav = (view: ViewId) => {
    onNavigate(view);
    onCloseMobile();
  };

  const innerContent = (
    <div className="flex flex-col h-full bg-[#FFFFFF] dark:bg-[#0C0A12] border-r border-[#E1DCEB] dark:border-[#1E192B]">
      {/* Brand header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#EAE6F3] dark:border-[#1A1626] shrink-0">
        <button
          onClick={() => handleNav('dashboard')}
          className="flex items-center gap-2.5 text-left focus-visible:rounded-md"
        >
          <BrandMark size={28} />
          <span
            className="text-[17px] font-bold tracking-tight text-[#14111D] dark:text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            ALL AI
          </span>
        </button>
        <button
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-md text-[#5B5470] dark:text-[#9A92B2] hover:text-[#14111D] dark:hover:text-white"
          aria-label="Close navigation"
        >
          <X size={18} />
        </button>
      </div>

      {/* Primary navigation */}
      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Primary">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleNav(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[14px] font-medium transition-colors duration-150 whitespace-nowrap ${
                active
                  ? 'bg-violet-600/12 text-violet-800 dark:bg-violet-500/15 dark:text-violet-200'
                  : 'text-[#524B65] dark:text-[#9D95B4] hover:bg-[#F2EFF8] dark:hover:bg-[#161222] hover:text-[#14111D] dark:hover:text-white'
              }`}
            >
              <Icon
                size={17}
                className={active ? 'text-violet-600 dark:text-violet-400 shrink-0' : 'shrink-0'}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Provider readiness summary */}
      <div className="px-4 py-3 border-t border-[#EAE6F3] dark:border-[#1A1626]">
        <button
          onClick={() => handleNav('settings')}
          className="w-full text-left py-1.5 hover:opacity-80 transition-opacity"
        >
          <div className="text-[12px] text-[#665F7A] dark:text-[#8E86A6]">Connected Providers</div>
          <div className="mt-0.5 text-[14px] font-semibold text-[#14111D] dark:text-white tabular-nums">
            {connectedProviderCount} / {totalProviderCount} active
          </div>
        </button>
      </div>

      {/* User account footer */}
      <div className="px-3 py-3 border-t border-[#EAE6F3] dark:border-[#1A1626] shrink-0">
        {authLoading ? (
          <div className="h-10 px-2 flex items-center text-[13px] text-[#6D6682] dark:text-[#8E86A6]">
            Checking session…
          </div>
        ) : user ? (
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Account avatar'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover shrink-0 border border-[#DCD7E8] dark:border-[#2C2440]"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-violet-600/20 text-violet-700 dark:text-violet-300 flex items-center justify-center text-xs font-semibold shrink-0">
                {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-[#14111D] dark:text-white truncate">
                {user.displayName || 'Account'}
              </div>
              <div className="text-[11px] text-[#6B647F] dark:text-[#8E86A6] truncate">
                {user.email}
              </div>
            </div>
            <button
              onClick={onSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-md text-[#625B77] dark:text-[#968EAE] hover:bg-[#F2EFF8] dark:hover:bg-[#191526] hover:text-[#14111D] dark:hover:text-white shrink-0"
            >
              <LogOut size={15} />
            </button>
          </div>
        ) : (
          <button
            onClick={onSignIn}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#14111D] dark:bg-violet-600 text-white text-[13px] font-medium hover:bg-[#272138] dark:hover:bg-violet-500 transition-colors whitespace-nowrap"
          >
            <LogIn size={15} />
            <span>Sign in with Google</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[248px] shrink-0 h-screen sticky top-0">
        {innerContent}
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[268px] max-w-[85vw] h-full z-10">{innerContent}</aside>
        </div>
      )}
    </>
  );
}
