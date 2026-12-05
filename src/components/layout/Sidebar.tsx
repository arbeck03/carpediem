import { t as translate } from "../../i18n/language";
import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { todoRepo } from '../../services/repositories';
import { useSyncRefresh } from '../../hooks/useServerSync';
import { hasTodoDueToday } from '../todo/TodoRows';
import { LogoLockup } from '../common/Logo';
import { LiveSessionCard } from './LiveSessionCard';
import { WeeklyGoalsCard } from './WeeklyGoalsCard';
import { useIsMobile } from '../../hooks/useIsMobile';
import { keyLabel, shortcutHint, shortcutKeys, useShortcutSettings, type ShortcutId } from '../../services/shortcuts';

// No FOCUS ROOM: on a PC the live session is driven from the panel at the
// bottom of this sidebar, so a tab for it would be a second place to look.
const navItems: { path: string; label: string; icon: string; shortcut: ShortcutId }[] = [
  { path: '/', label: translate("Calendar"), icon: 'calendar_today', shortcut: 'go-calendar' },
  { path: '/todo', label: translate("Todo"), icon: 'checklist', shortcut: 'go-todo' },
  { path: '/statistics', label: translate("Statistics"), icon: 'bar_chart', shortcut: 'go-stats' },
  { path: '/subjects', label: translate("Subjects"), icon: 'layers', shortcut: 'go-subjects' },
];

function navClass({ isActive }: { isActive: boolean }): string {
  return `desktop-nav-link relative flex items-center gap-5 px-5 py-3 rounded-full transition-colors text-[14px] leading-[20px] ${
    isActive ? 'bg-secondary-container text-on-secondary-container font-semibold' : 'font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low'
  }`;
}

export function Sidebar() {
  // Red dot on Todo when something is due today; checkpoint() notifies, so the
  // dot follows toggles/creates without a page revisit.
  const [todos, setTodos] = useState(() => todoRepo.getAll());
  useSyncRefresh(() => setTodos(todoRepo.getAll()));
  const todoDueToday = hasTodoDueToday(todos);
  // Below lg the sidebar is hidden and the phone's session bar answers F / B.
  const isMobile = useIsMobile();
  // Settings → Shortcuts: the keys, and whether to label the menu with them.
  const shortcuts = useShortcutSettings();

  return (
    <aside className="fixed left-0 top-0 h-full w-[19rem] bg-surface-dim border-r border-outline-variant z-50 flex flex-col max-lg:hidden">
      <div className="px-7 pt-7 pb-5 flex items-center border-b border-outline-variant">
        <LogoLockup />
      </div>

      <nav className="flex-1 px-5 pt-5 flex flex-col gap-2">
        {navItems.map((item) => {
          const hint = shortcuts.singleKey ? shortcutHint(item.shortcut) : '';
          const keys = shortcuts.hints && shortcuts.singleKey ? shortcutKeys(item.shortcut, shortcuts) : [];
          return (
            <NavLink key={item.path} to={item.path} end={item.path === '/'} className={navClass} title={hint ? translate("%1 (Shortcut: %2)", item.label, hint) : item.label}>
              {({ isActive }) => (
                <>
                  <span className={`material-symbols-outlined text-[18px] ${isActive ? 'text-on-secondary-container' : ''}`}>{item.icon}</span>
                  {item.label}
                  {item.path === '/todo' && todoDueToday && (
                    <span aria-label={translate("Tasks due today")} className={`${keys.length ? 'ml-2' : 'ml-auto'} w-2 h-2 rounded-full bg-error flex-shrink-0`} />
                  )}
                  {keys.length > 0 && (
                    <span className="ml-auto -my-1 flex gap-1" aria-hidden="true">
                      {keys.map((k) => (
                        <span key={k} className="kbd kbd-sm">{keyLabel(k)}</span>
                      ))}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
        <div className="mt-auto pb-6 flex flex-col gap-3">
          <WeeklyGoalsCard />
          <LiveSessionCard shortcuts={!isMobile} />
          <NavLink to="/settings" className={navClass}>
            {({ isActive }) => (
              <>
                <span className={`material-symbols-outlined text-[18px] ${isActive ? 'text-on-secondary-container' : ''}`}>settings</span>
                {translate("Settings")}
              </>
            )}
          </NavLink>
        </div>
      </nav>
    </aside>
  );
}
