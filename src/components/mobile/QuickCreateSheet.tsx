import { t as translate } from "../../i18n/language";
import { useState } from 'react';
import type { Subject } from '../../types';
import { Sheet } from './Sheet';
import { TimeCard, TimeRangeSheet } from './TimeRangeSheet';
import { formatWeekdayDate, nextDayNote, timeFromDate } from '../../utils/time';

interface QuickCreateSheetProps {
  start: Date;
  end: Date;
  kind: 'real' | 'plan';
  subjects: Subject[];
  /** New times or kind; the draft block on the timeline follows. */
  onChange: (next: { start: Date; end: Date; kind: 'real' | 'plan' }) => void;
  /** One tap on a subject saves the block straight away. */
  onPick: (subjectId: string) => void;
  /** Open the full editor (notes, reminders, repeat, custom title). */
  onMore: (custom: boolean) => void;
  onClose: () => void;
}

/**
 * Phone: a tap on an empty slot (or the + button) opens this instead of the
 * full form. Starts / Ends (the drag-on-day picker), Plan / Real, and one tap
 * on a subject creates the block; anything else goes through "More".
 */
export function QuickCreateSheet({ start, end, kind, subjects, onChange, onPick, onMore, onClose }: QuickCreateSheetProps) {
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const day = formatWeekdayDate(start, { weekday: 'short', day: 'numeric', month: 'short' });
  const title = kind === 'plan' ? translate("New plan") : translate("New session");

  return (
    <>
      <Sheet label={title} onClose={onClose}>
        <div className="m-shd">
          <div className="flex flex-col min-w-0">
            <h2 className="m-h2">{title}</h2>
            <span className="m-sm m-mut m-num">{day}</span>
          </div>
          <button type="button" className="m-ib" aria-label={translate("Close")} onClick={onClose}>
            <span className="material-symbols-outlined m-ic">close</span>
          </button>
        </div>

        <div className="m-seg" role="radiogroup" aria-label={translate("Event kind")}>
          {(['plan', 'real'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => onChange({ start, end, kind: k })}>
              {k === 'plan' ? translate("Plan") : translate("Real")}
            </button>
          ))}
        </div>

        <div className="flex" style={{ gap: 8 }}>
          <TimeCard label={translate("Starts")} value={timeFromDate(start.toISOString())} onClick={() => setPicking('start')} />
          <TimeCard label={translate("Ends")} value={timeFromDate(end.toISOString())} note={nextDayNote(start, end)} onClick={() => setPicking('end')} />
        </div>

        <div className="m-fld">
          <span className="m-lbl m-mut">{translate("Tap a subject to add")}</span>
          <div className="m-wrap">
            {subjects.map((s) => (
              <button key={s.id} type="button" className="m-chip" onClick={() => onPick(s.id)}>
                <span className="m-sw" style={{ background: s.color }} />
                {s.name}
              </button>
            ))}
            <button type="button" className="m-chip" onClick={() => onMore(true)}>
              <span className="material-symbols-outlined m-ic s m-mut">edit</span>
              {translate("Custom event")}
            </button>
          </div>
        </div>

        <button type="button" className="m-btn wide" style={{ justifyContent: 'space-between' }} onClick={() => onMore(false)}>
          <span>{translate("More: notes, reminders, repeat")}</span>
          <span className="material-symbols-outlined m-ic s">expand_less</span>
        </button>
      </Sheet>

      {picking && (
        <TimeRangeSheet
          start={start}
          end={end}
          kind={kind}
          subjects={subjects}
          initial={picking}
          onDone={(range) => {
            onChange({ ...range, kind });
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}
