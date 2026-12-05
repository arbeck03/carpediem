import { t as translate } from "../../i18n/language";
import type { TaskStats } from '../../utils/analytics';
import { EmptyState, Section, StatTile, type StatLayout } from './StatParts';
import { boxClass } from './statLayout';

interface TaskStatsPanelProps {
  stats: TaskStats;
  periodLabel: string;
  layout?: StatLayout;
}

/**
 * Todo throughput for the period. The cohort is "tasks created inside the
 * period" — created, done, still open and overdue all describe that same set,
 * while "completed" and the deadline split are measured by completion time.
 */
export function TaskStatsPanel({ stats, periodLabel, layout = 'section' }: TaskStatsPanelProps) {
  if (stats.created === 0) {
    return (
      <Section title={translate("Tasks")} delay={400} layout={layout}>
        <EmptyState
          text={translate("No tasks created in this period")}
          hint={translate("Nothing was added to the todo list during %1.", periodLabel)}
        />
      </Section>
    );
  }

  const done = stats.created - stats.stillOpen;
  const ratePercent = Math.round(stats.completionRate * 100);
  const onTimePercent = stats.withDeadline > 0 ? (stats.onTime / stats.withDeadline) * 100 : 0;

  return (
    <Section
      title={translate("Tasks")}
      delay={400}
      layout={layout}
      aside={
        <p className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-widest lg:text-caption">
          {done} / {stats.created} {translate("done")}
        </p>
      }
    >
      <div className={`grid grid-cols-2 lg:grid-cols-4 gap-6 ${layout === 'card' ? '' : 'mb-8'}`}>
        <StatTile value={`${stats.created}`} label={translate("Created")} delay={440} />
        <StatTile value={`${stats.completed}`} label={translate("Completed")} hint={translate("finished in period")} delay={500} />
        <StatTile value={`${ratePercent}%`} label={translate("Done")} hint={translate("%1 of %2", done, stats.created)} delay={560} />
        <StatTile
          value={`${stats.overdue}`}
          label={translate("Overdue")}
          hint={translate("%1 still open", stats.stillOpen)}
          delay={620}
        />
      </div>

      <div className={boxClass(layout, `flex flex-col ${layout === 'card' ? 'gap-4' : 'gap-6'}`)}>
        <div>
          <div className="flex items-baseline justify-between gap-4 mb-2">
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-widest lg:text-caption">
              {translate("Completion")}
            </span>
            <span className="font-label-sm text-label-sm lg:text-caption text-on-surface tabular-nums">
              {ratePercent}%
            </span>
          </div>
          <div className="h-1.5 bg-surface-variant rounded-full overflow-hidden">
            <div
              className="h-full rounded-full bg-primary origin-left animate-bar-grow-x"
              style={{ width: `${ratePercent}%` }}
            />
          </div>
        </div>

        {stats.withDeadline > 0 && (
          <div>
            <div className="flex items-baseline justify-between gap-4 mb-2">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-widest lg:text-caption">
                {translate("Deadline")}
              </span>
              <span className="font-label-sm text-label-sm lg:text-caption text-on-surface tabular-nums">
                {stats.onTime} {translate("on time ·")} {stats.late} {translate("late")}
              </span>
            </div>
            <div className="flex h-1.5 bg-surface-variant rounded-full overflow-hidden">
              <div
                className="h-full bg-primary"
                style={{ width: `${onTimePercent}%` }}
              />
              <div
                className="h-full bg-surface-container-highest"
                style={{ width: `${100 - onTimePercent}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}
