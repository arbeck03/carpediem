import { t as translate, uiLocale } from "../../i18n/language";
import { useState } from 'react';
import { dateKey, formatDurationLong } from '../../utils/time';
import {
  heatmapCellClass,
  historyLevel,
  parseISODate,
  toISODate,
  type ActivityHistory,
  type ConsistencyStats,
  type Period,
  type StudyDay,
} from '../../utils/analytics';
import { EmptyState, HeatLegend, Section, StatTile, anchorOf, Tooltip } from './StatParts';

interface ConsistencyCardProps {
  history: ActivityHistory;
  /** Period figures (active days); the streaks come from `history`. */
  stats: ConsistencyStats;
  period: Period;
}

const MONTHS = [translate("Jan"), translate("Feb"), translate("Mar"), translate("Apr"), translate("May"), translate("Jun"), translate("Jul"), translate("Aug"), translate("Sep"), translate("Oct"), translate("Nov"), translate("Dec")];
const EMPTY_EDGE = 'inset 0 0 0 1px color-mix(in srgb, var(--color-outline) 60%, transparent)';

function shortDate(key: string): string {
  const d = parseISODate(key);
  return d ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : key;
}

/**
 * Desktop Consistency: one continuous grid of weeks (Monday on top), the
 * selected period outlined inside its history. Shades are relative to the
 * visible days (historyLevel), not the phone calendar's fixed thresholds.
 */
export function ConsistencyCard({ history, stats, period }: ConsistencyCardProps) {
  const [hover, setHover] = useState<{ day: StudyDay; future: boolean; x: number; y: number; below: boolean } | null>(
    null
  );

  if (history.activeMinutes.length === 0) {
    return (
      <Section title={translate("Consistency")} delay={320} layout="card">
        <EmptyState
          text={translate("No study days in these weeks")}
          hint={translate("Nothing was studied in these %1 weeks. Finished Focus Room sessions fill this calendar.", history.weeks)}
        />
      </Section>
    );
  }

  const todayKey = dateKey(new Date());
  const fromKey = toISODate(period.from);
  const toKey = toISODate(period.to);
  const { weeks, longest } = history;
  const gap = weeks > 30 ? 2 : 3;
  // A period that fills the whole grid (Year) would outline every cell and
  // mark nothing, so the outline only appears when it picks out a part.
  const outline = fromKey > history.days[7].date;

  // A month's name sits over the week holding its 1st, except near the end,
  // where it is right-aligned to the grid's edge. A name takes about 6% of
  // the grid's width; one that would crowd the previous name is dropped.
  const labelWeeks = Math.max(2, Math.ceil(weeks * 0.065));
  const months: { label: string; week: number; end: boolean }[] = [];
  history.days.forEach((d, i) => {
    if (!d.date.endsWith('-01')) return;
    const week = Math.floor(i / 7);
    const end = week > weeks - labelWeeks;
    const prev = months[months.length - 1];
    if (prev && (end ? weeks - labelWeeks : week) - prev.week < labelWeeks) return;
    months.push({ label: shortDate(d.date).slice(0, 3), week, end });
  });

  return (
    <Section
      title={translate("Consistency")}
      delay={320}
      layout="card"
      aside={
        <span className="text-meta text-on-surface-variant">
          {history.endsNow ? translate("last %1 weeks", weeks) : translate("%1 weeks to %2", weeks, shortDate(history.days[history.days.length - 1].date))}
        </span>
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <StatTile value={`${stats.activeDays} / ${period.days}`} label={translate("Active days")} hint={translate("in this period")} />
        <StatTile value={history.currentStreak} label={translate("Current streak")} hint={translate("days in a row")} delay={60} />
        <StatTile
          value={longest?.length ?? 0}
          label={translate("Longest")}
          hint={longest ? `${shortDate(longest.from)} – ${shortDate(longest.to)}` : translate("no streak yet")}
          delay={120}
        />
      </div>

      <div className="grid gap-x-2 gap-y-1.5" style={{ gridTemplateColumns: '1.6rem minmax(0, 1fr)' }}>
        <span />
        <div className="relative h-4">
          {months.map((m) => (
            <span
              key={`${m.label}-${m.week}`}
              className="absolute top-0 text-caption text-on-surface-variant whitespace-nowrap"
              style={m.end ? { right: 0 } : { left: `${(m.week / weeks) * 100}%` }}
            >
              {m.label}
            </span>
          ))}
        </div>

        <div className="grid grid-rows-7" style={{ rowGap: gap }}>
          {[translate("Mon"), '', translate("Wed"), '', translate("Fri"), '', ''].map((w, i) => (
            <span key={i} className="self-center font-label-sm text-[10px] leading-none text-on-surface-variant">
              {w}
            </span>
          ))}
        </div>
        <div
          role="img"
          aria-label={translate("Study days over the last %1 weeks. Current streak %2 days, longest %3.", weeks, history.currentStreak, longest?.length ?? 0)}
          className="grid grid-flow-col grid-rows-7"
          style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`, gap }}
        >
          {history.days.map((d) => {
            const future = d.date > todayKey;
            const level = future ? 0 : historyLevel(d.minutes, history.activeMinutes);
            const inPeriod = d.date >= fromKey && d.date <= toKey;
            const edge =
              d.date === todayKey
                ? '0 0 0 2px var(--color-on-surface)'
                : outline && inPeriod && !future
                  ? '0 0 0 1px var(--color-on-surface-variant)'
                  : level === 0
                    ? EMPTY_EDGE
                    : undefined;
            return (
              <span
                key={d.date}
                className={`aspect-square ${weeks > 30 ? 'rounded-[2px]' : 'rounded-[3px]'} ${future ? 'opacity-50' : heatmapCellClass(level)}`}
                style={{ boxShadow: edge }}
                onMouseEnter={(e) => setHover({ day: d, future, ...anchorOf(e.currentTarget) })}
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-meta text-on-surface-variant">
          {outline ? translate("Outlined: this period · ringed: today.") : translate("Ringed: today.")} {translate("Shades follow your own busy and quiet days.")}
        </p>
        <HeatLegend />
      </div>

      {hover && (
        <Tooltip x={hover.x} y={hover.y} below={hover.below}>
          <p className="text-control whitespace-nowrap">
            {parseISODate(hover.day.date)?.toLocaleDateString(uiLocale, { weekday: 'short', month: 'short', day: 'numeric' })}
          </p>
          <p className="text-meta whitespace-nowrap opacity-90">
            {hover.future
              ? translate("Ahead")
              : hover.day.minutes > 0
                ? translate("%1 · %2 session%3", formatDurationLong(hover.day.minutes), hover.day.sessions, hover.day.sessions === 1 ? '' : 's')
                : translate("No study")}
          </p>
        </Tooltip>
      )}
    </Section>
  );
}
