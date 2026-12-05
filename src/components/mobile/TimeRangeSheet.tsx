import { t as translate } from "../../i18n/language";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { CalendarEvent, Subject } from '../../types';
import { Sheet } from './Sheet';
import { eventRepo } from '../../services/repositories';
import { formatDuration, formatWeekdayDate, layoutOverlapLanes, nextDayNote, startOfDay, timeFromDate } from '../../utils/time';
import { eventFillColor } from '../../utils/color';
import { bodyZoom } from '../../utils/zoom';

type End = 'start' | 'end';

/** Day strip scale: 96 px per hour, as in the design. */
const HOUR_PX = 96;
/** The strip runs past midnight to 06:00 so a block can cross it. */
const SPAN_HOURS = 30;
const STEP_MS = 5 * 60_000;
const MIN_MS = STEP_MS;
const HOUR_MS = 3_600_000;
/** Room above 00:00 and below 06:00 so the edge labels aren't cut. */
const PAD = 8;
/** Hour labels take this much on the left; blocks start after it. */
const GUTTER = 48;
const STRIP_HEIGHT = 320;
/** Dragging within this many px of the strip's top or bottom scrolls it. */
const EDGE_PX = 40;
/** Top autoscroll speed in px per frame, reached after RAMP_MS at the edge. */
const MAX_SCROLL_STEP = 12;
const RAMP_MS = 600;
/** The finger must travel this far before the edge scrolls, so pressing a handle that is already near the edge doesn't. */
const SCROLL_ARM_PX = 8;

const hhmm = (ms: number) => timeFromDate(new Date(ms).toISOString());

interface TimeCardProps {
  label: string;
  value: string;
  /** Small note under the value, e.g. "+1 day". */
  note?: string;
  /** In the picker: the end being changed gets a primary border. */
  selected?: boolean;
  onClick: () => void;
}

/** A Starts / Ends card: label over a big time. Opens or steers the time picker. */
export function TimeCard({ label, value, note, selected, onClick }: TimeCardProps) {
  return (
    <button
      type="button"
      className="m-card flex flex-col text-left flex-1 min-w-0"
      aria-pressed={selected === undefined ? undefined : selected}
      aria-haspopup={selected === undefined ? 'dialog' : undefined}
      aria-label={`${label} ${value}${note ? `, ${note}` : ''}`}
      onClick={onClick}
      style={{
        padding: '8px 14px',
        background: 'var(--color-surface-container-low)',
        border: `1.5px solid ${selected ? 'var(--color-primary)' : 'transparent'}`,
        color: 'var(--color-on-surface)',
      }}
    >
      <span className="m-lbl m-mut">{label}</span>
      <span className="m-h2 m-num">{value}</span>
      {note && <span className="m-sm m-mut">{note}</span>}
    </button>
  );
}

interface TimeRangeSheetProps {
  start: Date;
  end: Date;
  /** Neighbours of this kind are shown on the strip. */
  kind: 'real' | 'plan';
  subjects: Subject[];
  /** The event being edited: left off the strip. */
  excludeId?: string;
  /** Which end the picker opens on (and centers). */
  initial: End;
  onDone: (range: { start: Date; end: Date }) => void;
  onClose: () => void;
  z?: number;
}

/**
 * Phone time picker, variant C "drag on day": the day as a scrollable strip
 * with the new block on it. Drag a handle to move one end, the block to move
 * both, in 5-minute steps. Nothing reaches the form until Done.
 */
export function TimeRangeSheet({ start, end, kind, subjects, excludeId, initial, onDone, onClose, z = 110 }: TimeRangeSheetProps) {
  const dayStart = useMemo(() => startOfDay(start).getTime(), [start]);
  const dayEnd = dayStart + SPAN_HOURS * HOUR_MS;
  /** The start stays on its own day; only the end may run past midnight. */
  const lastStart = dayStart + 24 * HOUR_MS - STEP_MS;

  const [range, setRange] = useState(() => {
    const s = Math.min(Math.max(start.getTime(), dayStart), lastStart);
    const e = Math.min(Math.max(end.getTime(), s + MIN_MS), dayEnd);
    return { s, e };
  });
  const [active, setActive] = useState<End>(initial);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  const y = (ms: number) => PAD + ((ms - dayStart) / HOUR_MS) * HOUR_PX;
  const snap = (ms: number) => dayStart + Math.round((ms - dayStart) / STEP_MS) * STEP_MS;

  /** Clamp a proposed change of one end (or both, for a move) to the strip. */
  const clampTo = (mode: End | 'move', s0: number, e0: number, deltaMs: number) => {
    if (mode === 'start') {
      const s = Math.min(Math.max(snap(s0 + deltaMs), dayStart), Math.min(e0 - MIN_MS, lastStart));
      return { s, e: e0 };
    }
    if (mode === 'end') {
      const e = Math.min(Math.max(snap(e0 + deltaMs), s0 + MIN_MS), dayEnd);
      return { s: s0, e };
    }
    const len = e0 - s0;
    const s = Math.min(Math.max(snap(s0 + deltaMs), dayStart), Math.min(lastStart, dayEnd - len));
    return { s, e: s + len };
  };

  const centerOn = (ms: number, smooth: boolean) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: Math.max(0, y(ms) - el.clientHeight / 2), behavior: smooth ? 'smooth' : 'auto' });
  };

  // Open centered on the chosen end.
  useEffect(() => {
    const { s, e } = rangeRef.current;
    centerOn(initial === 'start' ? s : e, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // useSheetDrag listens on the sheet natively: keep strip drags from it, or
  // dragging a block down would pull the sheet closed.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const stop = (e: TouchEvent) => e.stopPropagation();
    el.addEventListener('touchstart', stop, { passive: true });
    return () => el.removeEventListener('touchstart', stop);
  }, []);

  // ---- dragging ----

  const drag = useRef<{ mode: End | 'move'; id: number; y0: number; scroll0: number; s0: number; e0: number; lastY: number; edge: number; armed: boolean; edgeSince: number } | null>(null);
  const raf = useRef(0);

  const applyDrag = () => {
    const d = drag.current;
    const el = scrollerRef.current;
    if (!d || !el) return null;
    const dyPx = (d.lastY - d.y0) / bodyZoom() + (el.scrollTop - d.scroll0);
    const next = clampTo(d.mode, d.s0, d.e0, (dyPx / HOUR_PX) * HOUR_MS);
    setRange(next);
    return next;
  };

  const autoScroll = () => {
    const d = drag.current;
    const el = scrollerRef.current;
    raf.current = 0;
    if (!d || !el || d.edge === 0) return;
    // Ease in: a brief brush past the edge nudges, holding there speeds up.
    const ramp = Math.min(1, (performance.now() - d.edgeSince) / RAMP_MS);
    const step = Math.sign(d.edge) * Math.max(1, Math.round(Math.abs(d.edge) * ramp));
    const before = el.scrollTop;
    el.scrollTop += step;
    if (el.scrollTop !== before) {
      const next = applyDrag();
      // The dragged edge hit a limit and stopped following the finger:
      // don't scroll it out of view.
      const down = step > 0;
      const edgeMs = next && (d.mode === 'start' ? next.s : d.mode === 'end' ? next.e : down ? next.e : next.s);
      const edgeY = edgeMs == null ? 0 : y(edgeMs);
      const lost = down ? edgeY < el.scrollTop + el.clientHeight - 2 * EDGE_PX : edgeY > el.scrollTop + 2 * EDGE_PX;
      if (next && lost) {
        el.scrollTop = before;
        applyDrag();
        return;
      }
    }
    raf.current = requestAnimationFrame(autoScroll);
  };

  const begin = (mode: End | 'move') => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !scrollerRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (mode !== 'move') setActive(mode);
    const { s, e: en } = rangeRef.current;
    drag.current = { mode, id: e.pointerId, y0: e.clientY, scroll0: scrollerRef.current.scrollTop, s0: s, e0: en, lastY: e.clientY, edge: 0, armed: false, edgeSince: 0 };
  };

  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    const el = scrollerRef.current;
    if (!d || !el || e.pointerId !== d.id) return;
    d.lastY = e.clientY;
    if (Math.abs(e.clientY - d.y0) >= SCROLL_ARM_PX) d.armed = true;
    // Speed up the closer the finger is to the strip's top or bottom edge.
    const rect = el.getBoundingClientRect();
    const fromTop = e.clientY - rect.top;
    const fromBottom = rect.bottom - e.clientY;
    const wasEdge = d.edge;
    d.edge = !d.armed ? 0 : fromTop < EDGE_PX ? -Math.ceil(MAX_SCROLL_STEP * (1 - Math.max(0, fromTop) / EDGE_PX))
      : fromBottom < EDGE_PX ? Math.ceil(MAX_SCROLL_STEP * (1 - Math.max(0, fromBottom) / EDGE_PX))
      : 0;
    if (d.edge !== 0 && Math.sign(d.edge) !== Math.sign(wasEdge)) d.edgeSince = performance.now();
    if (d.edge !== 0 && !raf.current) raf.current = requestAnimationFrame(autoScroll);
    applyDrag();
  };

  const finish = (e: ReactPointerEvent<HTMLElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
  };

  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);

  const nudge = (which: End) => (e: KeyboardEvent<HTMLElement>) => {
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    setActive(which);
    const { s, e: en } = rangeRef.current;
    setRange(clampTo(which, s, en, dir * STEP_MS));
  };

  // ---- the day's other blocks ----

  const neighbours = useMemo(() => {
    const subjectMap = new Map(subjects.map((s) => [s.id, s]));
    return eventRepo.getAll()
      .filter((ev: CalendarEvent) => ev.id !== excludeId && (ev.kind ?? 'real') === kind)
      .filter((ev) => new Date(ev.end).getTime() > dayStart && new Date(ev.start).getTime() < dayEnd)
      .map((ev) => {
        const subject = subjectMap.get(ev.subjectId);
        return { ev, color: eventFillColor(ev, subject), title: ev.title || subject?.name || translate("Event") };
      });
  }, [subjects, excludeId, kind, dayStart, dayEnd]);

  const lanes = useMemo(() => layoutOverlapLanes(neighbours.map(({ ev }) => ev)), [neighbours]);
  const overlaps = (ev: CalendarEvent) => new Date(ev.start).getTime() < range.e && new Date(ev.end).getTime() > range.s;
  const anyOverlap = neighbours.some(({ ev }) => overlaps(ev));

  /** x inside the block area: a fraction of its width plus a px offset. */
  const x = (frac: number, px = 0) => `calc(${GUTTER}px + (100% - ${GUTTER}px) * ${frac} + ${px}px)`;

  const top = y(range.s);
  const height = y(range.e) - top;
  const blockFrac = anyOverlap ? 0.5 : 1;
  const len = Math.round((range.e - range.s) / 60_000);
  const startLabel = hhmm(range.s);
  const endLabel = hhmm(range.e);
  const endNote = nextDayNote(new Date(range.s), new Date(range.e));
  const day = formatWeekdayDate(new Date(dayStart), { weekday: 'short', day: 'numeric', month: 'short' });

  const handle = (which: End): CSSProperties => ({
    position: 'absolute',
    width: 44,
    height: 44,
    left: which === 'start' ? x(0, 14 - 22) : x(blockFrac, -4 - 14 - 22),
    top: (which === 'start' ? top : top + height) - 22,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    touchAction: 'none',
    zIndex: 4,
    cursor: 'ns-resize',
    outline: 'none',
  });

  const slider = (which: End) => {
    const ms = which === 'start' ? range.s : range.e;
    const value = which === 'start' ? startLabel : `${endLabel}${endNote ? ` (${endNote})` : ''}`;
    return {
      role: 'slider' as const,
      tabIndex: 0,
      'aria-label': which === 'start' ? translate("Change start") : translate("Change end"),
      'aria-orientation': 'vertical' as const,
      'aria-valuemin': 0,
      'aria-valuemax': SPAN_HOURS * 60,
      'aria-valuenow': Math.round((ms - dayStart) / 60_000),
      'aria-valuetext': value,
      onPointerDown: begin(which),
      onPointerMove: move,
      onPointerUp: finish,
      onPointerCancel: finish,
      onKeyDown: nudge(which),
      onFocus: () => setActive(which),
      style: handle(which),
      className: 'focus-visible:[&>span]:outline focus-visible:[&>span]:outline-2 focus-visible:[&>span]:outline-offset-2 focus-visible:[&>span]:outline-primary',
    };
  };

  const pick = (which: End) => {
    setActive(which);
    centerOn(which === 'start' ? range.s : range.e, true);
  };

  return (
    <Sheet label={translate("Choose time")} onClose={onClose} z={z}>
      <div className="m-shd">
        <div className="flex flex-col min-w-0">
          <h2 className="m-h2">{translate("Time")}</h2>
          <span className="m-sm m-mut m-num">{day} · {formatDuration(len)}</span>
        </div>
        <button type="button" className="m-ib" aria-label={translate("Close")} onClick={onClose}>
          <span className="material-symbols-outlined m-ic">close</span>
        </button>
      </div>

      <div className="flex" style={{ gap: 8 }}>
        <TimeCard label={translate("Starts")} value={startLabel} selected={active === 'start'} onClick={() => pick('start')} />
        <TimeCard label={translate("Ends")} value={endLabel} note={endNote} selected={active === 'end'} onClick={() => pick('end')} />
      </div>

      <div
        ref={scrollerRef}
        className="flex-none overflow-y-auto overscroll-contain"
        style={{ height: STRIP_HEIGHT, margin: '0 -4px', padding: '0 4px' }}
      >
        <div className="relative" style={{ height: PAD * 2 + SPAN_HOURS * HOUR_PX }}>
          {Array.from({ length: SPAN_HOURS + 1 }, (_, h) => (
            <div key={h} aria-hidden="true">
              <span
                className="m-num"
                style={{ position: 'absolute', left: 0, top: PAD + h * HOUR_PX - 7, fontSize: 11, lineHeight: '14px', color: 'var(--color-on-surface-variant)' }}
              >
                {String(h % 24).padStart(2, '0')}:00
              </span>
              <div style={{ position: 'absolute', left: 44, right: 0, top: PAD + h * HOUR_PX, borderTop: '1px solid var(--color-outline-variant)' }} />
            </div>
          ))}

          {neighbours.map(({ ev, color, title }) => {
            const lane = lanes[ev.id] ?? { left: 0, width: 100 };
            // Beside the new block, neighbours give it the left half.
            const right = overlaps(ev);
            const frac = (right ? 0.5 : 0) + (lane.left / 100) * (right ? 0.5 : 1);
            const width = (lane.width / 100) * (right ? 0.5 : 1);
            const nTop = y(Math.max(new Date(ev.start).getTime(), dayStart));
            const nBottom = y(Math.min(new Date(ev.end).getTime(), dayEnd));
            return (
              <div
                key={ev.id}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: x(frac, frac > 0 ? 2 : 0),
                  width: `calc((100% - ${GUTTER}px) * ${width} - ${frac > 0 ? 2 : 0}px)`,
                  top: nTop,
                  height: Math.max(nBottom - nTop, 14),
                  boxSizing: 'border-box',
                  borderRadius: 6,
                  borderLeft: `3px solid ${color}`,
                  background: `color-mix(in srgb, ${color} 32%, var(--color-surface-dim))`,
                  padding: '4px 8px',
                  overflow: 'hidden',
                  color: 'var(--color-on-surface)',
                }}
              >
                <div className="truncate" style={{ fontSize: 12, lineHeight: '15px', fontWeight: 600 }}>{title}</div>
                <div className="m-num" style={{ fontSize: 11, lineHeight: '14px', color: 'var(--color-on-surface-variant)' }}>
                  {timeFromDate(ev.start)} - {timeFromDate(ev.end)}
                </div>
              </div>
            );
          })}

          <div
            onPointerDown={begin('move')}
            onPointerMove={move}
            onPointerUp={finish}
            onPointerCancel={finish}
            style={{
              position: 'absolute',
              left: x(0),
              width: `calc((100% - ${GUTTER}px) * ${blockFrac} - 4px)`,
              top,
              height,
              boxSizing: 'border-box',
              border: '2px solid var(--color-primary)',
              borderRadius: 8,
              background: 'color-mix(in srgb, var(--color-primary) 22%, var(--color-surface-dim))',
              // Left padding keeps the label clear of the start handle.
              padding: '5px 8px 0 30px',
              overflow: 'hidden',
              touchAction: 'none',
              cursor: 'grab',
              zIndex: 3,
              color: 'var(--color-on-surface)',
            }}
          >
            <div className="m-num truncate" style={{ fontSize: 11, lineHeight: '14px', fontWeight: 600 }}>
              {startLabel} - {endLabel}
            </div>
          </div>

          {(['start', 'end'] as const).map((which) => (
            <div key={which} {...slider(which)}>
              <span
                aria-hidden="true"
                style={{
                  width: 18,
                  height: 18,
                  boxSizing: 'border-box',
                  borderRadius: '50%',
                  background: 'var(--color-primary)',
                  border: '3px solid var(--color-surface)',
                  boxShadow: active === which ? '0 0 0 2px var(--color-primary)' : undefined,
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <button
        type="button"
        className="m-btn pri wide"
        style={{ justifyContent: 'center' }}
        onClick={() => onDone({ start: new Date(range.s), end: new Date(range.e) })}
      >
        {translate("Done")}
      </button>
    </Sheet>
  );
}
