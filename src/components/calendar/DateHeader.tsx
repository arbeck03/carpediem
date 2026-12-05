import { t as translate, uiLocale } from "../../i18n/language";
import { formatWeekdayDate, formatFullDate, addDays, startOfWeek } from '../../utils/time';

interface DateHeaderProps {
  currentDate: Date;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  view: string;
  /** Middle slot (e.g. the view switcher) — centered between title and Today. */
  center?: React.ReactNode;
  /** Right slot (e.g. the event filter) — just left of the Today button. */
  right?: React.ReactNode;
  /** Small print after the title, desktop only (the year's "302 days so far"). */
  subtitle?: string;
}

export function DateHeader({ currentDate, onPrev, onNext, onToday, view, center, right, subtitle }: DateHeaderProps) {
  const getViewTitle = () => {
    switch (view) {
      case 'day':
        return formatWeekdayDate(currentDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      case '3day': {
        const end = addDays(currentDate, 2);
        return `${currentDate.toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' })} – ${formatFullDate(end)}`;
      }
      case 'week': {
        const ws = startOfWeek(currentDate);
        const we = addDays(ws, 6);
        const sameMonth = ws.getMonth() === we.getMonth();
        if (sameMonth) {
          return `${ws.toLocaleDateString(uiLocale, { month: 'long', day: 'numeric' })} – ${we.toLocaleDateString(uiLocale, { day: 'numeric', year: 'numeric' })}`;
        }
        return `${ws.toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' })} – ${formatFullDate(we)}`;
      }
      case 'month':
        return currentDate.toLocaleDateString(uiLocale, { month: 'long', year: 'numeric' });
      case 'year':
        return String(currentDate.getFullYear());
      default:
        return formatFullDate(currentDate);
    }
  };

  return (
    <header className="@container flex flex-wrap items-center gap-x-4 gap-y-2 mb-5 max-lg:mb-2 flex-shrink-0">
      {/* Too narrow for one row: the date keeps the first line (full width)
          and the view switcher / filter / Today drop below it. */}
      <div className="order-first w-auto min-w-0 flex items-center gap-2 lg:@max-[64rem]:w-full lg:@min-[64rem]:flex-auto">
        <button
          onClick={onPrev}
          aria-label={translate("Previous")}
          title={translate("Previous period (←)")}
          className="p-1.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors rounded-full flex-shrink-0"
        >
          <span className="material-symbols-outlined text-[16px] max-lg:text-[14px]">chevron_left</span>
        </button>
        <h1 className="font-headline-md text-headline-md max-lg:!text-[14px] max-lg:leading-tight text-on-surface tracking-tight truncate lg:text-heading">
          <span key={`${view}:${currentDate.toDateString()}`} className="desktop-date-in block truncate">{getViewTitle()}</span>
        </h1>
        <button
          onClick={onNext}
          aria-label={translate("Next")}
          title={translate("Next period (→)")}
          className="p-1.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors rounded-full flex-shrink-0"
        >
          <span className="material-symbols-outlined text-[16px] max-lg:text-[14px]">chevron_right</span>
        </button>
        {subtitle && <span className="max-lg:hidden ml-1 text-meta text-on-surface-variant whitespace-nowrap truncate">{subtitle}</span>}
      </div>
      {center && (
        <div className="flex-shrink-0 max-lg:hidden">
          {center}
        </div>
      )}
      <div className="flex-1 max-lg:hidden" />
      {right && (
        <div className="flex-shrink-0 max-lg:hidden">
          {right}
        </div>
      )}
      <button
        onClick={onToday}
        className="px-5 py-2 max-lg:px-3 max-lg:py-1 max-lg:!text-[9px] bg-transparent border border-outline-variant text-on-surface-variant font-label-md text-label-md rounded-full max-lg:rounded-[8px] hover:text-on-surface hover:border-outline transition-colors uppercase tracking-[0.12em] lg:text-control flex-shrink-0"
      >
        {translate("Today")}
      </button>
    </header>
  );
}
