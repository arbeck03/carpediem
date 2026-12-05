import { t as translate, translateHistory } from "../../i18n/language";
import { useMemo } from 'react';
import type { Subject } from '../../types';
import { liveEventForDate } from '../../utils/stats';
import { formatDuration } from '../../utils/time';
import { weekMinutes } from '../../utils/subjectStats';
import { formatGoal } from '../../utils/goals';
import { useActiveSession } from '../../hooks/useActiveSession';
import { requestSessionFinish } from '../../services/liveSession';
import { eventRepo } from '../../services/repositories';
import { undo, undoLabel } from '../../services/history';

interface SubjectListProps {
  subjects: Subject[];
  onEdit: (subject: Subject) => void;
  onAdd: () => void;
}

/**
 * The phone's Subjects page: one row per subject with this week's time
 * against its goal, an edit button and a big start button. The running
 * subject's button finishes it instead; starting another subject finishes
 * the running one first (there is only ever one live session).
 */
export function SubjectList({ subjects, onEdit, onAdd }: SubjectListProps) {
  const { isActive, subjectId: liveId, startTime, elapsed, countInStats, startSession } = useActiveSession();
  const minute = Math.floor(elapsed / 60000);
  const minutes = useMemo(() => {
    const now = startTime ? Date.parse(startTime) + minute * 60000 : Date.now();
    const live = startTime ? liveEventForDate({ subjectId: liveId || '', start: startTime, countInStats }, new Date(now), now) : null;
    return weekMinutes(live ? [...eventRepo.getAll(), live] : eventRepo.getAll(), now);
  }, [startTime, liveId, countInStats, minute]);
  const undoName = undoLabel();

  return (
    <div className="flex flex-col flex-1 min-h-0 relative">
      <header className="m-hdr" style={{ paddingLeft: 16 }}>
        <h1 className="m-h1 flex-1 min-w-0">{translate("Subjects")}</h1>
        <button type="button" className="m-ib" aria-label={undoName ? translate("Undo: %1", translateHistory(undoName).toLocaleLowerCase()) : translate("Undo")} disabled={!undoName} onClick={() => undo()}>
          <span className="material-symbols-outlined m-ic">undo</span>
        </button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto" style={{ marginTop: 8, paddingBottom: 84 }}>
        {subjects.length === 0 && (
          <p className="m-sm m-mut" style={{ padding: '8px 16px' }}>{translate("No subjects yet. Add one with +.")}</p>
        )}
        {subjects.map((s) => {
          const live = isActive && liveId === s.id;
          const week = minutes.get(s.id) || 0;
          const goal = s.weeklyGoalMinutes || 0;
          return (
            <div key={s.id} className="flex items-center border-b border-outline-variant" style={{ gap: 6, minHeight: 84, padding: '0 8px 0 16px' }}>
              <span className="self-stretch flex-none" style={{ width: 4, margin: '14px 0', borderRadius: 2, background: s.color }} />
              <button
                type="button"
                onClick={() => onEdit(s)}
                className="flex flex-col flex-1 min-w-0 text-left bg-transparent border-0 text-inherit"
                style={{ gap: 6, padding: '10px 0 10px 6px' }}
              >
                <span className="flex items-center min-w-0 font-semibold" style={{ gap: 6 }}>
                  <span className="m-tr">{s.name}</span>
                  {live && <span className="m-lbl flex-none" style={{ color: 'var(--color-now)' }}>{translate("Live")}</span>}
                </span>
                {goal > 0 && (
                  <span className="m-bar w-full">
                    <i style={{ width: `${Math.min(100, (week / goal) * 100)}%`, background: s.color }} />
                  </span>
                )}
                <span className="m-sm m-mut m-num">
                  {goal > 0 ? translate("%1 of %2 this week", formatDuration(week), formatGoal(goal)) : translate("No weekly goal · %1 this week", formatDuration(week))}
                </span>
              </button>
              <button type="button" className="m-ib" aria-label={translate("Edit %1", s.name)} onClick={() => onEdit(s)}>
                <span className="material-symbols-outlined m-ic s">edit</span>
              </button>
              <button
                type="button"
                aria-label={live ? translate("Finish %1", s.name) : isActive ? translate("Switch the session to %1", s.name) : translate("Start %1", s.name)}
                onClick={() => {
                  if (live) {
                    requestSessionFinish();
                    return;
                  }
                  if (isActive) requestSessionFinish();
                  startSession(s.id);
                }}
                className="flex items-center justify-center flex-none border-0"
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 9.6,
                  background: live ? 'var(--color-error-container)' : 'var(--color-primary)',
                  color: live ? 'var(--color-on-error-container)' : 'var(--color-on-primary)',
                }}
              >
                <span className="material-symbols-outlined m-ic l">{live ? 'stop' : 'play_arrow'}</span>
              </button>
            </div>
          );
        })}
      </div>

      <button type="button" className="m-fab" aria-label={translate("Add subject")} onClick={onAdd}>
        <span className="material-symbols-outlined m-ic l">add</span>
      </button>
    </div>
  );
}
