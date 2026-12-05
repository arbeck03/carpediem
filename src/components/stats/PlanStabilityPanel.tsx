import { t as translate, uiLocale } from "../../i18n/language";
import { PLAN_FIX_WINDOW_MS, type PlanStability } from '../../utils/analytics';
import type { Subject } from '../../types';
import { EmptyState, Section, StatTile, type StatLayout } from './StatParts';
import { boxClass } from './statLayout';
import { formatDuration } from '../../utils/time';

interface PlanStabilityPanelProps {
  stats: PlanStability;
  subjectMap: Record<string, Subject>;
  periodLabel: string;
  layout?: StatLayout;
}

/**
 * How much of the plan survived its own corrections.
 *
 * Everything on this screen is planned TIME. There is deliberately no count of
 * edits: moving a block to another hour does not cost the plan anything, and a
 * block that only got shorter says more about stability than the number of
 * times the calendar was touched.
 */
export function PlanStabilityPanel({ stats, subjectMap, periodLabel, layout = 'section' }: PlanStabilityPanelProps) {
  // Desktop: nothing lost is one line under a full bar, not a dashed box.
  if (stats.lostMinutes === 0 && layout === 'card') {
    return (
      <Section
        title={translate("Plan stability")}
        delay={480}
        layout="card"
        aside={<span className="font-label-md text-label-md lg:text-control text-on-surface tabular-nums">{translate("100% kept")}</span>}
      >
        <div className="h-2 w-full rounded-full bg-primary origin-left animate-bar-grow-x" />
        <p className="font-body-md text-body-md lg:text-body text-on-surface">{translate("No planned time was cut away in this period.")}</p>
        <p className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant">
          {translate("Only shortening or deleting a block costs plan time. Moving it to another hour, retitling or excluding it from statistics doesn’t count.")}
        </p>
      </Section>
    );
  }

  if (stats.lostMinutes === 0) {
    return (
      <Section title={translate("Plan stability")} delay={480} layout={layout}>
        <div className={boxClass(layout, 'flex flex-col gap-4')}>
          <EmptyState
            text={translate("No planned time was cut away")}
            hint={translate("Nothing was shortened in %1 — the plan kept its length.", periodLabel)}
          />
          <p className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant">
            {translate("Only the planned minutes a correction took away count here. Moving a block to another hour costs nothing, and swapping tasks, retitling or excluding a block from statistics does not count at all.")}
          </p>
        </div>
      </Section>
    );
  }

  const lostPercent = stats.plannedMinutes > 0
    ? Math.min(100, Math.round((stats.lostMinutes / stats.plannedMinutes) * 100))
    : 100;

  return (
    <Section title={translate("Plan stability")} delay={480} layout={layout}>
      <div className={boxClass(layout, 'flex flex-col gap-6')}>
        <div>
          <div className="flex items-baseline justify-between gap-4 mb-2">
            <span className="font-label-sm text-label-sm text-on-surface uppercase tracking-widest lg:text-caption">
              {stats.stability >= 95
                ? translate("Stable")
                : stats.stability >= 75
                  ? translate("Mostly stable")
                  : stats.stability >= 40
                    ? translate("Often trimmed")
                    : translate("Reworked a lot")}
            </span>
            <span className="font-label-md text-label-md lg:text-control text-on-surface tabular-nums">
              {stats.stability}{translate("% kept")}
            </span>
          </div>
          {/* Filled = planned time that survived; the tail = what was cut away. */}
          <div className="h-2 w-full rounded-full bg-on-surface/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-primary origin-left animate-bar-grow-x"
              style={{ width: `${stats.stability}%` }}
            />
          </div>
          <p className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant mt-2">
            {formatDuration(stats.lostMinutes)} {translate("of")} {formatDuration(stats.plannedMinutes)} {translate("planned was cut away (")}{lostPercent}%).
          </p>
        </div>

        <div className="grid grid-cols-2 gap-6">
          <StatTile
            value={formatDuration(stats.lostMinutes)}
            label={translate("Lost time")}
            hint={translate("planned minutes cut")}
            delay={520}
          />
          <StatTile
            value={formatDuration(stats.plannedMinutes)}
            label={translate("Planned")}
            hint={translate("before corrections")}
            delay={560}
          />
        </div>

        {stats.bySubject.length > 0 && (
          <div>
            <p className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-widest lg:eyebrow mb-3">
              {translate("Lost time by subject")}
            </p>
            <div className="flex flex-col gap-2">
              {stats.bySubject.map((row) => {
                const subject = subjectMap[row.subjectId];
                const color = subject?.color || 'var(--color-on-surface-variant)';
                const percent = stats.plannedMinutes > 0
                  ? Math.min(100, (row.lostMinutes / stats.plannedMinutes) * 100)
                  : 0;
                return (
                  <div key={row.subjectId || 'none'}>
                    <div className="flex items-center justify-between gap-4 mb-1.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full flex-shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span className="font-body-sm text-body-sm lg:text-meta text-on-surface truncate">
                          {subject?.name || translate("No subject")}
                        </span>
                      </div>
                      <span className="font-label-sm text-label-sm lg:text-caption text-on-surface tabular-nums flex-shrink-0">
                        −{formatDuration(row.lostMinutes)}
                      </span>
                    </div>
                    <div className="h-1 bg-surface-variant rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full origin-left animate-bar-grow-x"
                        style={{ width: `${percent}%`, backgroundColor: color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {stats.top.length > 0 && (
          <div>
            <p className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-widest lg:eyebrow mb-3">
              {translate("Largest losses")}
            </p>
            <div className="flex flex-col">
              {stats.top.slice(0, 5).map((row) => {
                const subject = subjectMap[row.subjectId];
                const color = subject?.color || 'var(--color-on-surface-variant)';
                return (
                  <div
                    key={row.eventId}
                    className="flex items-center gap-3 py-2 border-b border-outline-variant/60 last:border-b-0"
                  >
                    <span
                      className="w-2 h-2 rounded-full flex-shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="font-body-sm text-body-sm lg:text-meta text-on-surface truncate flex-1 min-w-0">
                      {row.title || translate("Untitled block")}
                    </span>
                    {row.deleted && (
                      <span className="font-label-sm text-label-sm lg:text-caption text-on-surface-variant flex-shrink-0">
                        {translate("deleted")}
                      </span>
                    )}
                    <span className="font-label-md text-label-md lg:text-control text-on-surface tabular-nums flex-shrink-0 w-20 text-right whitespace-nowrap ml-auto">
                      −{formatDuration(row.lostMinutes)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <p className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant">
          {translate("Block duration is fixed %1 minutes after creation. Later, only shortening or deleting a block reduces planned time", Math.round(PLAN_FIX_WINDOW_MS / 60000))}
          {stats.trackedSince
            ? translate(" · tracking since %1", new Date(stats.trackedSince).toLocaleDateString(uiLocale, { month: 'long', day: 'numeric', year: 'numeric' }))
            : ''}
          .
        </p>
      </div>
    </Section>
  );
}