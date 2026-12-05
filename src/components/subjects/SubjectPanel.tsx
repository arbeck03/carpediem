import { t as translate, uiLocale } from "../../i18n/language";
import { useMemo, useState } from 'react';
import type { CalendarEvent, Subject } from '../../types';
import type { useActiveSession } from '../../hooks/useActiveSession';
import { todoRepo } from '../../services/repositories';
import { formatDuration, formatTimerDuration, timeFromDate } from '../../utils/time';
import { formatGoal } from '../../utils/goals';
import { subjectDetail } from '../../utils/subjectStats';
import { StatTile } from '../stats/StatParts';

interface SubjectPanelProps {
  subject: Subject;
  /** All events, the running session included. */
  events: CalendarEvent[];
  now: number;
  session: ReturnType<typeof useActiveSession>;
  onStartOrFinish: () => void;
  onEdit: () => void;
  /** Called after the panel's own confirmation. */
  onDelete: () => void;
}

const CAPTION = 'text-caption text-on-surface-variant';

/**
 * Desktop Subjects page: the selected subject — its session, this week
 * against the goal, the last 8 weeks, a few totals, what is planned next,
 * its open checklist tasks, and delete (with a confirmation). Remounted per
 * subject, so a pending confirmation closes when another one is picked.
 */
export function SubjectPanel({ subject, events, now, session, onStartOrFinish, onEdit, onDelete }: SubjectPanelProps) {
  // `events` changes with every repo change, so the checklist is re-read with it.
  const d = useMemo(() => subjectDetail(subject.id, events, todoRepo.getAll(), now), [subject.id, events, now]);
  const [askDelete, setAskDelete] = useState(false);

  const live = session.isActive && session.subjectId === subject.id;
  const goal = subject.weeklyGoalMinutes ?? 0;
  const reached = goal > 0 && d.thisWeek >= goal;
  const max = Math.max(goal, ...d.last8Weeks.map((w) => w.minutes), 1);
  const chartLabel = translate("Last 8 weeks: %1%2", d.last8Weeks.map((w) => `${w.label} ${formatDuration(w.minutes)}`).join(', '), goal > 0 ? `; goal ${formatGoal(goal)}` : '');

  return (
    <aside
      aria-label={subject.name}
      className="flex-[2_1_400px] max-w-[40rem] min-w-0 bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 p-5 flex flex-col gap-5"
    >
      <div className="flex items-center gap-2.5">
        <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: subject.color }} />
        <h2 className="text-heading text-on-surface truncate flex-1 min-w-0">{subject.name}</h2>
        <button
          type="button"
          onClick={onEdit}
          aria-label={translate("Edit %1", subject.name)}
          title={translate("Name, colour and weekly goal")}
          className="w-8 h-8 flex items-center justify-center rounded-[0.6rem] border border-outline-variant text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="material-symbols-outlined text-[16px] leading-none">edit</span>
        </button>
      </div>

      {live ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <span className="eyebrow text-now">{translate("Live session")}</span>
            {session.startTime && (
              <span className="text-meta text-on-surface-variant tabular-nums">{translate("Started")} {timeFromDate(session.startTime)}</span>
            )}
          </div>
          <button
            type="button"
            onClick={onStartOrFinish}
            className="w-full py-2.5 rounded-[0.6rem] bg-error-container text-on-error-container text-control flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
          >
            <span className="material-symbols-outlined text-[18px] leading-none" aria-hidden="true">stop</span>
            {translate("Finish ·")} <span className="tabular-nums">{formatTimerDuration(session.elapsed)}</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onStartOrFinish}
          className="w-full py-2.5 rounded-[0.6rem] bg-primary text-on-primary text-control flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity"
        >
          <span className="material-symbols-outlined text-[18px] leading-none" aria-hidden="true">play_arrow</span>
          {session.isActive ? translate("Switch session here") : translate("Start session")}
        </button>
      )}

      <section className="flex flex-col gap-2">
        <span className={CAPTION}>{translate("This week")}</span>
        <p className="flex items-baseline gap-1.5">
          <span className="text-big text-on-surface">{formatDuration(d.thisWeek)}</span>
          <span className="text-body text-on-surface-variant tabular-nums">{goal > 0 ? `/ ${formatGoal(goal)} goal` : translate("this week")}</span>
        </p>
        {goal > 0 && (
          <div className="h-1.5 rounded-full bg-surface-container-high overflow-hidden">
            <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.min(100, (d.thisWeek / goal) * 100)}%`, backgroundColor: subject.color }} />
          </div>
        )}
        <p className={`text-meta tabular-nums ${reached ? 'text-success' : 'text-on-surface-variant'}`}>
          {goal <= 0
            ? translate("No weekly goal. Set one with Edit.")
            : reached
            ? translate("Goal reached")
            : translate("%1 to go · %2 %3 left", formatDuration(goal - d.thisWeek), d.daysLeft, d.daysLeft === 1 ? 'day' : 'days')}
        </p>
      </section>

      <section className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <span className={CAPTION}>{translate("Last 8 weeks")}</span>
          {goal > 0 && (
            <span className="flex items-center gap-1.5 text-meta text-on-surface-variant">
              <span className="w-3.5 border-t border-dashed border-on-surface-variant" aria-hidden="true" />
              {translate("goal")}
            </span>
          )}
        </div>
        <div role="img" aria-label={chartLabel} className="relative h-[5.6rem] flex items-end gap-1.5">
          {goal > 0 && (
            <div
              className="absolute inset-x-0 border-t border-dashed border-on-surface-variant opacity-70 pointer-events-none"
              style={{ bottom: `${(goal / max) * 100}%` }}
            />
          )}
          {d.last8Weeks.map((w, i) => (
            <div
              key={w.label + i}
              title={translate("Week %1: %2", w.label.slice(1), formatDuration(w.minutes))}
              className="flex-1 min-h-[2px] rounded-t-[3px]"
              style={{
                height: `${(w.minutes / max) * 100}%`,
                background: i === 7 ? subject.color : `color-mix(in srgb, ${subject.color} 42%, var(--color-surface-dim))`,
              }}
            />
          ))}
        </div>
        <div className="flex gap-1.5" aria-hidden="true">
          {d.last8Weeks.map((w, i) => (
            <span
              key={w.label + i}
              className={`flex-1 text-center text-[10px] leading-[13px] font-bold tabular-nums ${i === 7 ? 'text-on-surface' : 'text-on-surface-variant'}`}
            >
              {w.label}
            </span>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-3 gap-3">
        <StatTile value={String(d.sessionsThisWeek)} label={translate("Sessions")} hint={translate("this week")} />
        <StatTile value={d.avgFocus === null ? '—' : d.avgFocus.toFixed(1)} label={translate("Avg focus")} hint={translate("out of 3")} />
        <StatTile
          value={formatDuration(d.allTimeMinutes)}
          label={translate("All time")}
          hint={d.firstSession ? translate("since %1", d.firstSession.toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' })) : translate("no sessions yet")}
        />
      </div>

      <section className="flex flex-col gap-1.5">
        <span className={CAPTION}>{translate("Next in plan")}</span>
        {d.upcoming.length > 0 ? (
          <ul className="flex flex-col">
            {d.upcoming.map((p, i) => (
              <li key={p.id} className={`flex items-center gap-2.5 py-1.5 ${i > 0 ? 'border-t border-outline-variant' : ''}`}>
                <span className="w-[3px] h-5 rounded-sm flex-shrink-0" style={{ backgroundColor: subject.color }} />
                <span className="text-body text-on-surface tabular-nums w-[4.6rem] flex-shrink-0">{p.day}</span>
                <span className="text-body text-on-surface-variant tabular-nums flex-1">{p.time}</span>
                <span className="text-meta text-on-surface-variant tabular-nums">{p.length}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-meta text-on-surface-variant">{translate("Nothing planned. Drag a block onto the calendar’s Plan column.")}</p>
        )}
      </section>

      <section className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between">
          <span className={CAPTION}>{translate("Open tasks")}</span>
          <span className="text-meta text-on-surface-variant tabular-nums">{d.openTaskCount}</span>
        </div>
        {d.openTasks.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {d.openTasks.map((t) => (
              <li key={t.id} className="flex items-start gap-2 py-0.5">
                <span className="w-4 h-4 mt-px rounded-full border border-outline flex-shrink-0" aria-hidden="true" />
                <span className="text-body text-on-surface flex-1 min-w-0 break-words">{t.text}</span>
                <span className="text-meta text-on-surface-variant tabular-nums flex-shrink-0 mt-px">{t.day}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-meta text-on-surface-variant">{translate("No open checklist tasks.")}</p>
        )}
      </section>

      <div className="border-t border-outline-variant pt-3">
        {askDelete ? (
          <div role="alertdialog" aria-label={translate("Delete %1?", subject.name)} className="flex flex-col gap-2.5 p-3 rounded-[0.6rem] bg-error-container">
            <p className="text-body text-on-error-container">
              <b>{translate("Delete %1?", subject.name)}</b>{' '}
              {translate("%1 logged and %2 planned entries will stay in the calendar without a subject.", d.realCount, d.planCount)}
              {goal > 0 && <> {translate("The weekly goal will be removed.")}</>}
            </p>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                autoFocus
                onClick={() => setAskDelete(false)}
                className="px-3 py-1.5 rounded-[0.6rem] text-control text-on-surface-variant hover:text-on-surface"
              >
                {translate("Cancel")}
              </button>
              <button
                type="button"
                onClick={onDelete}
                className="px-3 py-1.5 rounded-[0.6rem] text-control bg-error text-on-error hover:opacity-90"
              >
                {translate("Delete")}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAskDelete(true)} className="text-body text-error hover:underline">
            {translate("Delete subject…")}
          </button>
        )}
      </div>
    </aside>
  );
}
