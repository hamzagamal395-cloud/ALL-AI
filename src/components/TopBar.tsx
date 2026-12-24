import { Menu, Plus } from 'lucide-react';
import type { ViewId } from '../types/ecosystem.ts';

interface TopBarProps {
  activeView: ViewId;
  onOpenMobile: () => void;
  onNewChat: () => void;
}

const VIEW_TITLES: Record<ViewId, { section: string; page: string }> = {
  dashboard: { section: 'Ecosystem', page: 'Overview' },
  workspace: { section: 'Central AI', page: 'Workspace' },
  video: { section: 'Studio', page: 'Video Studio' },
  explorer: { section: 'Catalog', page: 'AI Explorer' },
  directory: { section: 'Catalog', page: 'Tools Directory' },
  settings: { section: 'Account', page: 'Settings' },
};

export function TopBar({ activeView, onOpenMobile, onNewChat }: TopBarProps) {
  const crumb = VIEW_TITLES[activeView];

  return (
    <header className="h-16 sticky top-0 z-30 flex items-center justify-between gap-4 px-5 lg:px-8 bg-[#F6F5FA]/90 dark:bg-[#07060A]/90 backdrop-blur-md border-b border-[#E1DCEB] dark:border-[#1B1628]">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onOpenMobile}
          className="lg:hidden p-2 -ml-2 rounded-lg text-[#4D4661] dark:text-[#A59EC0] hover:bg-[#EAE6F4] dark:hover:bg-[#171324]"
          aria-label="Open navigation"
        >
          <Menu size={20} />
        </button>
        <div className="flex items-center gap-2 text-[14px] min-w-0 whitespace-nowrap">
          <span className="text-[#6F6884] dark:text-[#867EA0] hidden sm:inline">{crumb.section}</span>
          <span className="text-[#B6AFC7] dark:text-[#443B5E] hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="font-semibold text-[#14111D] dark:text-white truncate">
            {crumb.page}
          </span>
        </div>
      </div>

      <button
        onClick={onNewChat}
        className="inline-flex items-center gap-1.5 py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0"
      >
        <Plus size={15} />
        <span>New Session</span>
      </button>
    </header>
  );
}
