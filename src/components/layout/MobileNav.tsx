import { t as translate } from "../../i18n/language";
import { useLayoutEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { todoRepo } from '../../services/repositories';
import { useSyncRefresh } from '../../hooks/useServerSync';
import { hasTodoDueToday } from '../todo/TodoRows';

// Tab order, left to right; pages slide in from the side of their tab (AppShell).
// No Focus Room on the phone either: the live session is started and finished
// from the session bar right above this nav.
export const navItems = [
  { path: '/', label: translate("Calendar"), icon: 'calendar_today' },
  { path: '/todo', label: translate("Todo"), icon: 'checklist' },
  { path: '/statistics', label: translate("Stats"), icon: 'bar_chart' },
  { path: '/subjects', label: translate("Subjects"), icon: 'layers' },
  { path: '/settings', label: translate("Settings"), icon: 'settings' },
];

/** Gap between the active tab's pill and the tab's edges (px). */
const PILL_INSET = 4;

export function MobileNav() {
  const [todos, setTodos] = useState(() => todoRepo.getAll());
  useSyncRefresh(() => setTodos(todoRepo.getAll()));
  const todoDueToday = hasTodoDueToday(todos);
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);

  // One pill behind the active tab slides to it. A press
  // moves it at once, before the new page renders; the route then confirms it.
  const placePill = (path: string, animate = true) => {
    const nav = navRef.current;
    const pill = pillRef.current;
    const link = nav?.querySelector<HTMLElement>(`[data-nav="${path}"]`);
    if (!pill || !link) {
      if (pill) pill.style.opacity = '0';
      return;
    }
    if (!animate) pill.style.transition = 'none';
    pill.style.opacity = '1';
    pill.style.width = `${link.offsetWidth - 2 * PILL_INSET}px`;
    pill.style.height = `${link.offsetHeight - 2 * PILL_INSET}px`;
    pill.style.transform = `translate(${link.offsetLeft + PILL_INSET}px, ${link.offsetTop + PILL_INSET}px)`;
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = '';
    }
  };
  const placed = useRef(false);
  useLayoutEffect(() => {
    placePill(pathname, placed.current);
    placed.current = true;
  }, [pathname]);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => placePill(window.location.pathname, false));
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  return (
    <nav ref={navRef} aria-label={translate("Sections")} className="m-nav relative flex-none flex bg-surface-container-lowest border-t border-outline-variant lg:hidden safe-area-bottom" style={{ paddingInline: 4 }}>
      <span ref={pillRef} aria-hidden="true" className="m-nav-pill absolute left-0 top-0 bg-secondary-container pointer-events-none" style={{ borderRadius: 12, opacity: 0 }} />
      {navItems.map((item) => (
        <NavLink
          key={item.path}
          to={item.path}
          end={item.path === '/'}
          data-nav={item.path}
          aria-label={item.label}
          onPointerDown={() => placePill(item.path)}
          onPointerCancel={() => placePill(pathname)}
          className={({ isActive }) =>
            `relative flex-1 flex items-center justify-center transition-colors duration-200 ${isActive ? 'text-on-secondary-container' : 'text-on-surface-variant'}`
          }
          style={{ height: 56 }}
        >
          <span
            className="m-nav-ic relative flex items-center justify-center"
            style={{ width: 56, height: 30 }}
            aria-hidden="true"
          >
            <span className="material-symbols-outlined m-ic">{item.icon}</span>
            {item.path === '/todo' && todoDueToday && (
              <span
                className="absolute rounded-full bg-error"
                style={{ top: 2, right: 12, width: 8, height: 8, boxShadow: '0 0 0 2px var(--color-surface-container-lowest)' }}
              />
            )}
          </span>
          {item.path === '/todo' && todoDueToday && (
            <span className="sr-only" role="status">{translate("Tasks due today")}</span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}
