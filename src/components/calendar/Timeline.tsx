import { t as translate } from "../../i18n/language";
import { Fragment, useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { liveSessionSubject, type LiveSessionRef } from '../../utils/stats';
import type { CalendarEvent, Subject, EventFilter } from '../../types';
import { timeToPixels, shiftEventByMinutes, shiftEventEndByMinutes, layoutOverlapLanes, dayBox, startOfDay } from '../../utils/time';
import { bodyZoom } from '../../utils/zoom';
import { TimelineEvent } from './TimelineEvent';
import { LiveEventBlock } from './LiveEventBlock';
import { CurrentTimeIndicator } from './CurrentTimeIndicator';
import { DraftEventBlock } from './DraftEventBlock';
import { isToday } from '../../utils/time';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useAvailableHeight } from '../../hooks/useAvailableHeight';
import { useDragToCreate, type DragCreateDraft } from '../../hooks/useDragToCreate';
import { draggedTask, endTaskDrag, type TaskDragPayload } from '../../services/taskDrag';

interface TimelineProps {
  events: CalendarEvent[];
  subjects: Subject[];
  date: Date;
  /** Running study session — rendered transiently in the Real column. */
  activeSession?: LiveSessionRef | null;
  onEventClick?: (event: CalendarEvent) => void;
  /** `source: 'touch'` lets the parent skip editor-open / undo snapshots
      (a touch drag must not pop the editor and be rolled back by Cancel). */
  onEventMove?: (eventId: string, newStart: Date, newEnd: Date, source?: 'mouse' | 'touch') => void;
  onEventResize?: (eventId: string, newEnd: Date) => void;
  /** `end` is set when the slot was press-dragged rather than tapped. */
  onBackgroundClick?: (start: Date, kind: 'real' | 'plan', end?: Date) => void;
  /** Which kinds to show: 'all' (default) renders Real|Plan side by side,
      'real'/'plan' renders a single full-width column. */
  mode?: EventFilter;
  /** Static copy of a neighbouring day, shown beside the page in the phone's
   *  SwipePager: drawn only, never touched. */
  peek?: boolean;
  /** The Real | Plan labels are drawn by the parent (TimelineColumnLabels),
   *  above the scroller, so they don't turn with the page. */
  hideHeader?: boolean;
  /** Scroll to the now line when today opens (default). */
  scrollToNow?: boolean;
  /** A Checklist task dropped on the grid: becomes a planned block at `start`. */
  onTaskDrop?: (task: TaskDragPayload, start: Date, end: Date) => void;
  /** Phone: the slot the quick-create sheet is filling, drawn as a ghost. */
  draft?: { start: Date; end: Date; kind: 'real' | 'plan' } | null;
}

const START_HOUR = 0;
const END_HOUR = 24;
const HOUR_HEIGHT_DESKTOP = 96;
/** Lower bound: below this the grid scrolls instead of compressing further.
 *  No upper bound — the grid must reach the bottom of the screen at any
 *  window height. */
const MIN_HOUR_HEIGHT = 24;
const MOBILE_SCALE = 2.5;
/** Phones: a fixed, readable hour height — the day scrolls instead of squeezing to fit. */
const MOBILE_HOUR_HEIGHT = 56;
/**
 * Gap labels between real blocks. A gap tall enough for it gets a dashed box
 * with a coffee icon; a shorter one a small "N min" tag on the column's right
 * edge. Chosen by pixel height, not minutes, so the rule holds at any hour
 * height (desktop stretches hours to fill the window). Phone: 23px is 25 min
 * at 56 px/h. Desktop uses the same look at its larger type size.
 */
const GAP_STYLE = {
  phone: { boxMin: 23, inset: '3px 6px', radius: 6, font: 10, line: 12, icon: 12, tagH: 14, tagPad: 6, tagRight: 12 },
  desktop: { boxMin: 30, inset: '4px 8px', radius: 8, font: 12, line: 16, icon: 15, tagH: 18, tagPad: 8, tagRight: 14 },
} as const;
const SNAP = 15;
const LONG_PRESS_MS = 400;
const TOUCH_MOVE_THRESHOLD = 8;

interface TouchDragState {
  eventId: string;
  startY: number;
  startX: number;
  deltaY: number;
  moved: boolean;
  active: boolean;
  eventStart: string;
  eventEnd: string;
  minDelta: number;
  maxDelta: number;
  timer: number | null;
}

const emptyTouchDrag: TouchDragState = {
  eventId: '',
  startY: 0,
  startX: 0,
  deltaY: 0,
  moved: false,
  active: false,
  eventStart: '',
  eventEnd: '',
  minDelta: 0,
  maxDelta: 0,
  timer: null,
};

function snapToGrid(minutes: number): number {
  return Math.round(minutes / SNAP) * SNAP;
}

export function Timeline({ events, subjects, date, activeSession, onEventClick, onEventMove, onEventResize, onBackgroundClick, mode = 'all', onTaskDrop, draft, peek, hideHeader, scrollToNow = true }: TimelineProps) {
  const isMobile = useIsMobile();
  const TOTAL_HOURS = END_HOUR - START_HOUR;
  // Every position is measured from the start of the shown day, so an event
  // crossing midnight is cut at 00:00 / 24:00 on each day it touches.
  const dayIso = useMemo(() => startOfDay(date).toISOString(), [date]);
  // Single-column mode ('real' or 'plan'): the day is not split — one
  // full-width column showing only that kind.
  const single = mode !== 'all';
  const singleKind: 'real' | 'plan' = mode === 'plan' ? 'plan' : 'real';
  // Exact-fit on desktop AND mobile: the 6:00–24:00 grid always spans the
  // free vertical space (same rule as the 3-day/week view) so no dead space
  // is left below 24:00. Compresses down to MIN_HOUR_HEIGHT — shorter
  // screens keep scrolling. Fractional heights are fine: event math is
  // linear in HOUR_HEIGHT.
  const gridAnchorRef = useRef<HTMLDivElement>(null);
  const availPx = useAvailableHeight(gridAnchorRef);
  const BOTTOM_PAD = 51;
  // Mobile: scroll room below 24:00, so the last hour clears the + button.
  const MOBILE_BOTTOM_PAD = 88;
  const baseHourHeight = isMobile ? Math.round(HOUR_HEIGHT_DESKTOP / MOBILE_SCALE) : HOUR_HEIGHT_DESKTOP;
  const HOUR_HEIGHT = isMobile ? MOBILE_HOUR_HEIGHT : availPx > 0
    ? Math.max(MIN_HOUR_HEIGHT, (availPx - BOTTOM_PAD) / TOTAL_HOURS)
    : baseHourHeight;
  const MINUTES_PER_PIXEL = 60 / HOUR_HEIGHT;
  const [dragOffset, setDragOffset] = useState<{ eventId: string; deltaY: number } | null>(null);
  const [resizeInfo, setResizeInfo] = useState<{ eventId: string; deltaY: number } | null>(null);
  const dragRef = useRef({ eventId: '', startY: 0, deltaY: 0, moved: false, eventStart: '', eventEnd: '', minDelta: 0, maxDelta: 0 });
  const resizeRef = useRef({ eventId: '', startY: 0, deltaY: 0, moved: false, eventStart: '', eventEnd: '', minDelta: 0, maxDelta: 0 });
  const touchDragRef = useRef<TouchDragState>({ ...emptyTouchDrag });
  // Cleanup for an in-flight touch drag (listener removal + body style reset),
  // executed on unmount so a mid-drag unmount doesn't leak document listeners.
  const touchCleanupRef = useRef<(() => void) | null>(null);
  // Timestamp of the last drag/resize that actually moved the pointer: the
  // browser still fires a click on mouse-up, and without this guard it would
  // land on the background column and open the create form ("Add") right
  // after the user just moved an event.
  const lastDragEndRef = useRef(0);

  // Press-and-drag on empty space creates an event over the dragged range.
  const dragCreate = useDragToCreate({
    enabled: !isMobile && !!onBackgroundClick,
    minutesPerPixel: MINUTES_PER_PIXEL,
    totalMinutes: TOTAL_HOURS * 60,
    snap: SNAP,
    markGesture: useCallback(() => {
      lastDragEndRef.current = Date.now();
    }, []),
    onCreate: useCallback(
      ({ kind, startMin, endMin }: DragCreateDraft) => {
        const atMinutes = (m: number) => {
          const d = new Date(date);
          d.setHours(START_HOUR + Math.floor(m / 60), m % 60, 0, 0);
          return d;
        };
        onBackgroundClick?.(atMinutes(startMin), kind, atMinutes(endMin));
      },
      [date, onBackgroundClick]
    ),
  });

  useEffect(() => {
    return () => {
      touchCleanupRef.current?.();
      touchCleanupRef.current = null;
    };
  }, []);

  const subjectMap = useMemo(() => {
    const map: Record<string, Subject> = {};
    subjects.forEach((s) => (map[s.id] = s));
    return map;
  }, [subjects]);

  const hourTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let h = START_HOUR; h <= END_HOUR; h++) ticks.push(h);
    return ticks;
  }, [START_HOUR, END_HOUR]);

  const eventBlocks = useMemo(() => {
    const visible = mode === 'all' ? events : events.filter((e) => (e.kind ?? 'real') === mode);
    return visible.map((event) => {
      const box = dayBox(event.start, event.end, dayIso, START_HOUR, END_HOUR, HOUR_HEIGHT);
      const height = Math.max(box.bottom - box.top, 13);
      return { event, top: box.top, height, clippedTop: box.clippedTop, clippedBottom: box.clippedBottom };
    });
  }, [events, mode, dayIso, HOUR_HEIGHT]);

  const gapIndicators = useMemo(() => {
    const indicators: { top: number; height: number; duration: number }[] = [];
    // Gaps only between VISIBLE real blocks (eventBlocks is pre-filtered).
    const sorted = [...eventBlocks.filter((b) => b.event.kind !== 'plan')].sort(
      (a, b) => new Date(a.event.end).getTime() - new Date(b.event.end).getTime()
    );
    for (let i = 0; i < sorted.length - 1; i++) {
      const gapStart = new Date(sorted[i].event.end).getTime();
      const gapEnd = new Date(sorted[i + 1].event.start).getTime();
      if (gapEnd > gapStart) {
        const gapMinutes = Math.round((gapEnd - gapStart) / 60000);
        if (gapMinutes < 120) {
          const topPx = timeToPixels(sorted[i].event.end, START_HOUR, HOUR_HEIGHT, dayIso);
          const endPx = timeToPixels(sorted[i + 1].event.start, START_HOUR, HOUR_HEIGHT, dayIso);
          indicators.push({ top: topPx, height: endPx - topPx, duration: gapMinutes });
        }
      }
    }
    return indicators;
  }, [eventBlocks, dayIso, HOUR_HEIGHT]);

  const handleDragStart = useCallback((event: CalendarEvent, e: React.MouseEvent) => {
    if (isMobile) return;
    e.preventDefault();
    e.stopPropagation();
    const zoom = bodyZoom();
    const { startPx, endPx } = dayBox(event.start, event.end, dayIso, START_HOUR, END_HOUR, HOUR_HEIGHT);
    // May cross midnight either way while 15 minutes stay on this day.
    const visPx = Math.min(SNAP * HOUR_HEIGHT / 60, endPx - startPx);
    const minDelta = Math.min(0, visPx - endPx);
    const maxDelta = Math.max(0, TOTAL_HOURS * HOUR_HEIGHT - visPx - startPx);
    dragRef.current = {
      eventId: event.id,
      startY: e.clientY,
      deltaY: 0,
      moved: false,
      eventStart: event.start,
      eventEnd: event.end,
      minDelta,
      maxDelta,
    };
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      // clientY is visual px, layout math is layout px (body zoom) —
      // normalize first so drag distance matches what the eye sees.
      const delta = (ev.clientY - dragRef.current.startY) / zoom;
      if (Math.abs(delta) > 4) dragRef.current.moved = true;
      const clamped = Math.max(dragRef.current.minDelta, Math.min(dragRef.current.maxDelta, delta));
      // Snap DURING the drag, same as resize: jump in 15-minute steps
      // instead of gliding smoothly.
      const minsDelta = snapToGrid(Math.round(clamped * MINUTES_PER_PIXEL));
      const { start } = shiftEventByMinutes(
        dragRef.current.eventStart,
        dragRef.current.eventEnd,
        minsDelta,
        START_HOUR,
        END_HOUR,
        dayIso
      );
      const snappedDelta =
        ((start.getTime() - new Date(dragRef.current.eventStart).getTime()) / 60000) /
        MINUTES_PER_PIXEL;
      dragRef.current.deltaY = snappedDelta;
      setDragOffset({ eventId: dragRef.current.eventId, deltaY: snappedDelta });
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      if (dragRef.current.moved) lastDragEndRef.current = Date.now();
      if (dragRef.current.eventId && onEventMove) {
        const minsDelta = snapToGrid(Math.round(dragRef.current.deltaY * MINUTES_PER_PIXEL));
        if (minsDelta !== 0) {
          const { start, end } = shiftEventByMinutes(
            dragRef.current.eventStart,
            dragRef.current.eventEnd,
            minsDelta,
            START_HOUR,
            END_HOUR,
            dayIso
          );
          onEventMove(dragRef.current.eventId, start, end);
        }
        setDragOffset(null);
      }
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [onEventMove, HOUR_HEIGHT, isMobile, dayIso]);

  const handleTouchDragStart = useCallback((event: CalendarEvent, e: React.TouchEvent<HTMLElement>) => {
    if (!isMobile || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const { startPx, endPx } = dayBox(event.start, event.end, dayIso, START_HOUR, END_HOUR, HOUR_HEIGHT);
    const state: TouchDragState = {
      eventId: event.id,
      startY: touch.clientY,
      startX: touch.clientX,
      deltaY: 0,
      moved: false,
      active: false,
      eventStart: event.start,
      eventEnd: event.end,
      // May cross midnight either way while 15 minutes stay on this day.
      minDelta: Math.min(0, Math.min(SNAP * HOUR_HEIGHT / 60, endPx - startPx) - endPx),
      maxDelta: Math.max(0, TOTAL_HOURS * HOUR_HEIGHT - Math.min(SNAP * HOUR_HEIGHT / 60, endPx - startPx) - startPx),
      timer: null,
    };
    touchDragRef.current = state;
    const clearTimer = () => {
      if (touchDragRef.current.timer !== null) {
        window.clearTimeout(touchDragRef.current.timer);
        touchDragRef.current.timer = null;
      }
    };
    const onMove = (ev: TouchEvent) => {
      const current = touchDragRef.current;
      if (current.eventId !== event.id) return;
      const activeTouch = ev.touches[0] ?? ev.changedTouches[0];
      if (!activeTouch) return;
      if (!current.active) {
        // Event blocks allow native vertical panning, so a swipe that starts
        // on one scrolls the page. Once the browser owns the gesture its moves
        // are no longer cancelable — drop the pending long-press so a drag
        // cannot start mid-scroll.
        if (
          !ev.cancelable ||
          Math.abs(activeTouch.clientY - current.startY) > TOUCH_MOVE_THRESHOLD ||
          Math.abs(activeTouch.clientX - current.startX) > TOUCH_MOVE_THRESHOLD
        ) {
          clearTimer();
        }
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      const delta = (activeTouch.clientY - current.startY) / bodyZoom();
      if (Math.abs(delta) > 4) current.moved = true;
      const clamped = Math.max(current.minDelta, Math.min(current.maxDelta, delta));
      const minsDelta = snapToGrid(Math.round(clamped * MINUTES_PER_PIXEL));
      const { start } = shiftEventByMinutes(
        current.eventStart,
        current.eventEnd,
        minsDelta,
        START_HOUR,
        END_HOUR,
        dayIso
      );
      current.deltaY =
        ((start.getTime() - new Date(current.eventStart).getTime()) / 60000) /
        MINUTES_PER_PIXEL;
      setDragOffset({ eventId: current.eventId, deltaY: current.deltaY });
    };
    const finish = (_ev: TouchEvent, cancelled: boolean) => {
      const current = touchDragRef.current;
      if (current.eventId !== event.id) return;
      clearTimer();
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (!cancelled && current.active && current.moved && onEventMove) {
        const minsDelta = snapToGrid(Math.round(current.deltaY * MINUTES_PER_PIXEL));
        if (minsDelta !== 0) {
          const { start, end } = shiftEventByMinutes(
            current.eventStart,
            current.eventEnd,
            minsDelta,
            START_HOUR,
            END_HOUR,
            dayIso
          );
          onEventMove(current.eventId, start, end, 'touch');
        }
      }
      if (current.active) lastDragEndRef.current = Date.now();
      setDragOffset(null);
      touchDragRef.current = { ...emptyTouchDrag };
      touchCleanupRef.current = null;
    };
    const onEnd = (ev: TouchEvent) => finish(ev, false);
    const onCancel = (ev: TouchEvent) => finish(ev, true);
    state.timer = window.setTimeout(() => {
      const current = touchDragRef.current;
      if (current.eventId !== event.id || current.active) return;
      current.active = true;
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';
    }, LONG_PRESS_MS);
    touchCleanupRef.current = () => {
      clearTimer();
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', onCancel);
  }, [onEventMove, HOUR_HEIGHT, MINUTES_PER_PIXEL, TOTAL_HOURS, isMobile, dayIso]);

  const handleResizeStart = useCallback((event: CalendarEvent, e: React.MouseEvent) => {
    if (isMobile) return;
    e.preventDefault();
    e.stopPropagation();
    const zoom = bodyZoom();
    const { startPx, endPx } = dayBox(event.start, event.end, dayIso, START_HOUR, END_HOUR, HOUR_HEIGHT);
    // Allow shrinking down to the 15-minute minimum: the pixel delta needed to
    // reach start + 15min from the current end.
    const minDelta = startPx - endPx + (SNAP * HOUR_HEIGHT) / 60;
    // The end may run past midnight, to the end of the next day.
    const maxDelta = Math.max(0, 2 * TOTAL_HOURS * HOUR_HEIGHT - endPx);
    resizeRef.current = {
      eventId: event.id,
      startY: e.clientY,
      deltaY: 0,
      moved: false,
      eventStart: event.start,
      eventEnd: event.end,
      minDelta,
      maxDelta,
    };
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const delta = (ev.clientY - resizeRef.current.startY) / zoom;
      if (Math.abs(delta) > 4) resizeRef.current.moved = true;
      const clamped = Math.max(resizeRef.current.minDelta, Math.min(resizeRef.current.maxDelta, delta));
      // Snap DURING the drag: convert to 15-min steps first, then back to
      // pixels, so the block jumps in fixed steps instead of gliding smoothly.
      const minsDelta = snapToGrid(Math.round(clamped * MINUTES_PER_PIXEL));
      const snappedEnd = shiftEventEndByMinutes(
        resizeRef.current.eventEnd,
        resizeRef.current.eventStart,
        minsDelta,
        END_HOUR,
        SNAP,
        dayIso
      );
      const snappedDelta =
        ((snappedEnd.getTime() - new Date(resizeRef.current.eventEnd).getTime()) / 60000) /
        MINUTES_PER_PIXEL;
      resizeRef.current.deltaY = snappedDelta;
      setResizeInfo({ eventId: resizeRef.current.eventId, deltaY: snappedDelta });
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      if (resizeRef.current.moved) lastDragEndRef.current = Date.now();
      if (resizeRef.current.eventId && onEventResize) {
        const minsDelta = snapToGrid(Math.round(resizeRef.current.deltaY * MINUTES_PER_PIXEL));
        if (minsDelta !== 0) {
          const newEnd = shiftEventEndByMinutes(
            resizeRef.current.eventEnd,
            resizeRef.current.eventStart,
            minsDelta,
            END_HOUR,
            SNAP,
            dayIso
          );
          onEventResize(resizeRef.current.eventId, newEnd);
        }
        setResizeInfo(null);
      }
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [onEventResize, HOUR_HEIGHT, isMobile, dayIso]);

  const makeColumnTapHandler = useCallback(
    (kind: 'real' | 'plan') =>
      (e: React.MouseEvent) => {
        // Ignore the click the browser fires right after a drag/resize ended
        // over empty space — it is the tail of the move gesture, not a tap.
        if (Date.now() - lastDragEndRef.current < 500) return;
        const rect = e.currentTarget.getBoundingClientRect();
        // Visual px → layout px (body zoom) before converting to minutes.
        const minutes = snapToGrid(Math.round(((e.clientY - rect.top) / bodyZoom()) * MINUTES_PER_PIXEL));
        const clamped = Math.max(0, Math.min(minutes, TOTAL_HOURS * 60 - SNAP));
        const start = new Date(date);
        start.setHours(START_HOUR + Math.floor(clamped / 60), clamped % 60, 0, 0);
        onBackgroundClick?.(start, kind);
      },
    [date, MINUTES_PER_PIXEL, onBackgroundClick]
  );

  // Ghost of a Checklist task hovering over the grid, in minutes from the top.
  const [taskDrop, setTaskDrop] = useState<{ startMin: number; minutes: number } | null>(null);

  /**
   * Drop target for Checklist tasks. Both columns accept the drop — a task
   * always becomes a planned block, so the ghost is painted where plans live —
   * and the block starts where the pointer is, snapped like every other edit.
   */
  const makeColumnDropHandlers = (enabled: boolean) => {
    if (!enabled || !onTaskDrop) return {};
    const slotOf = (e: React.DragEvent, task: TaskDragPayload) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const minutes = snapToGrid(Math.round(((e.clientY - rect.top) / bodyZoom()) * MINUTES_PER_PIXEL));
      const length = Math.max(SNAP, Math.min(task.minutes, TOTAL_HOURS * 60));
      return { startMin: Math.max(0, Math.min(minutes, TOTAL_HOURS * 60 - length)), minutes: length };
    };
    return {
      onDragOver: (e: React.DragEvent) => {
        const task = draggedTask(e);
        if (!task) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        const slot = slotOf(e, task);
        setTaskDrop((cur) => (cur && cur.startMin === slot.startMin && cur.minutes === slot.minutes ? cur : slot));
      },
      onDragLeave: (e: React.DragEvent) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setTaskDrop(null);
      },
      onDrop: (e: React.DragEvent) => {
        const task = draggedTask(e);
        setTaskDrop(null);
        if (!task) return;
        e.preventDefault();
        const { startMin, minutes } = slotOf(e, task);
        const at = (m: number) => {
          const d = new Date(date);
          d.setHours(START_HOUR + Math.floor(m / 60), m % 60, 0, 0);
          return d;
        };
        endTaskDrag();
        onTaskDrop(task, at(startMin), at(startMin + minutes));
      },
    };
  };

  const renderTaskDrop = () =>
    taskDrop && (
      <DraftEventBlock
        top={(taskDrop.startMin / 60) * HOUR_HEIGHT}
        height={(taskDrop.minutes / 60) * HOUR_HEIGHT}
        startMinutes={START_HOUR * 60 + taskDrop.startMin}
        endMinutes={START_HOUR * 60 + taskDrop.startMin + taskDrop.minutes}
        isMobile={isMobile}
        className="right-[6px] w-[calc(100%-1.25rem)] lg:w-[calc(100%-2.25rem)]"
      />
    );

  const renderDraft = (kind: 'real' | 'plan') => {
    if (draft && draft.kind === kind) {
      const dayStart = new Date(date);
      dayStart.setHours(START_HOUR, 0, 0, 0);
      const startMin = Math.max(0, Math.round((draft.start.getTime() - dayStart.getTime()) / 60000));
      const endMin = Math.min(TOTAL_HOURS * 60, Math.round((draft.end.getTime() - dayStart.getTime()) / 60000));
      return (
        <DraftEventBlock
          top={(startMin / 60) * HOUR_HEIGHT}
          height={((endMin - startMin) / 60) * HOUR_HEIGHT}
          startMinutes={START_HOUR * 60 + startMin}
          endMinutes={START_HOUR * 60 + endMin}
          isMobile={isMobile}
          className="right-[6px] w-[calc(100%-1.25rem)] lg:w-[calc(100%-2.25rem)]"
        />
      );
    }
    const d = dragCreate.draft;
    if (!d || d.kind !== kind) return null;
    return (
      <DraftEventBlock
        top={(d.startMin / 60) * HOUR_HEIGHT}
        height={((d.endMin - d.startMin) / 60) * HOUR_HEIGHT}
        startMinutes={START_HOUR * 60 + d.startMin}
        endMinutes={START_HOUR * 60 + d.endMin}
        isMobile={isMobile}
        className="right-[6px] w-[calc(100%-1.25rem)] lg:w-[calc(100%-2.25rem)]"
      />
    );
  };

  const renderEventBlocks = (list: typeof eventBlocks) => {
    const lanes = layoutOverlapLanes(list.map((b) => b.event));
    return list.map(({ event, top, height, clippedTop, clippedBottom }) => {
      let visualTop = top;
      let visualHeight = height;
      let cutTop = clippedTop;
      let cutBottom = clippedBottom;
      let liveStart = event.start;
      let liveEnd = event.end;
      if (dragOffset?.eventId === event.id) {
        const mins = Math.round(dragOffset.deltaY * MINUTES_PER_PIXEL);
        const { start, end } = shiftEventByMinutes(event.start, event.end, mins, START_HOUR, END_HOUR, dayIso);
        liveStart = start.toISOString();
        liveEnd = end.toISOString();
        // Drawn from the new times, so a block dragged past midnight is cut
        // at the grid's edge right away.
        const box = dayBox(liveStart, liveEnd, dayIso, START_HOUR, END_HOUR, HOUR_HEIGHT);
        visualTop = box.top;
        visualHeight = Math.max(box.bottom - box.top, 13);
        cutTop = box.clippedTop;
        cutBottom = box.clippedBottom;
      } else if (resizeInfo?.eventId === event.id) {
        const mins = Math.round(resizeInfo.deltaY * MINUTES_PER_PIXEL);
        const end = shiftEventEndByMinutes(event.end, event.start, mins, END_HOUR, SNAP, dayIso);
        liveEnd = end.toISOString();
        // Drawn from the new end: stretched past midnight, it is cut at 24:00.
        const box = dayBox(liveStart, liveEnd, dayIso, START_HOUR, END_HOUR, HOUR_HEIGHT);
        visualHeight = Math.max(box.bottom - box.top, 13);
        cutBottom = box.clippedBottom;
      }
      return (
        <Fragment key={event.id}>
        <TimelineEvent
          event={event}
          top={visualTop}
          height={visualHeight}
          isMobile={isMobile}
          lane={lanes[event.id]}
          clippedTop={cutTop}
          clippedBottom={cutBottom}
          displayStart={liveStart}
          displayEnd={liveEnd}
          subject={subjectMap[event.subjectId]}
          onClick={(e) => {
            if (Date.now() - lastDragEndRef.current < 500) return;
            e?.stopPropagation();
            onEventClick?.(event);
          }}
          onTouchStart={(e) => handleTouchDragStart(event, e)}
          onDragStart={(e) => handleDragStart(event, e)}
          onResizeStart={(e) => handleResizeStart(event, e)}
        />
        </Fragment>
      );
    });
  };

  const realBlocks = eventBlocks.filter((b) => b.event.kind !== 'plan');
  const planBlocks = eventBlocks.filter((b) => b.event.kind === 'plan');

  return (
    <section
      className={peek ? 'flex flex-col *:pointer-events-none' : 'col-span-12 lg:col-span-8 flex flex-col relative min-h-0 overflow-y-auto max-lg:overflow-visible'}
      aria-hidden={peek || undefined}
    >
      {/* Without the header, the top padding keeps the 00:00 label (which
          rises above the grid line) inside the page. */}
      <div className={`flex-1 relative border-l border-transparent ml-12 pr-4 lg:pr-6 ${hideHeader ? 'pt-2' : ''}`} style={{ paddingBottom: isMobile ? `${MOBILE_BOTTOM_PAD}px` : `${BOTTOM_PAD}px` }}>
        {!hideHeader && <TimelineColumnLabels mode={mode} />}
        {/* Events/grid container - shared coordinate system.
            The fill anchor sits HERE (not on the wrapper above): avail is
            measured from the grid top, so the Real/Plan header row above
            must not be part of the measured space. */}
        <div ref={gridAnchorRef} className="relative w-full" style={{ height: `${TOTAL_HOURS * HOUR_HEIGHT}px` }}>
          {/* The column's left edge starts at 00:00, not above the Real | Plan labels. */}
          <div
            className="absolute -left-px top-0 border-l border-outline-variant pointer-events-none"
            style={{ bottom: -(isMobile ? MOBILE_BOTTOM_PAD : BOTTOM_PAD) }}
          />
          {/* Hour ticks at fixed positions */}
          {hourTicks.map((hour) => (
            <div
              key={hour}
              className="absolute left-0 right-0 border-t border-outline-variant/60"
              style={{ top: `${(hour - START_HOUR) * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
            >
              <span className="absolute -top-2.5 -left-12 max-lg:-top-[6px] max-lg:!text-[10px] max-lg:!leading-[12px] max-lg:font-medium font-label-sm text-label-sm lg:text-tick text-on-surface-variant tabular-nums">
                {String(hour % 24).padStart(2, '0')}:00
              </span>
            </div>
          ))}

          {/* Gap indicators (real column only) */}
          {gapIndicators.map((gap, i) => {
            const g = isMobile ? GAP_STYLE.phone : GAP_STYLE.desktop;
            const column = single ? 'left-0 right-0' : 'left-0 w-1/2';
            const text = { fontSize: g.font, lineHeight: `${g.line}px`, fontWeight: 500, whiteSpace: 'nowrap' } as const;
            return gap.height >= g.boxMin ? (
              <div key={i} className={`absolute ${column} pointer-events-none`} style={{ top: gap.top, height: gap.height, padding: g.inset, boxSizing: 'border-box' }}>
                <span
                  style={{
                    ...text, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, boxSizing: 'border-box',
                    border: '1px dashed var(--color-outline)', borderRadius: g.radius, color: 'var(--color-on-surface-variant)', overflow: 'hidden',
                  }}
                >
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: g.icon }}>coffee</span>
                  <span>{gap.duration} {translate("min gap")}</span>
                </span>
              </div>
            ) : (
              // Too short for a box: a tag on the column's right edge, over the blocks.
              <div key={i} className={`absolute ${column} pointer-events-none`} style={{ top: gap.top, height: gap.height, zIndex: 25 }}>
                <span
                  style={{
                    ...text, position: 'absolute', right: g.tagRight, top: '50%', transform: 'translateY(-50%)', height: g.tagH, boxSizing: 'border-box',
                    padding: `0 ${g.tagPad}px`, display: 'flex', alignItems: 'center',
                    border: '1px solid var(--color-outline)', borderRadius: g.tagH / 2, background: 'var(--color-surface-container-high)',
                    color: 'var(--color-on-surface)',
                  }}
                >
                  {translate("%1 min", gap.duration)}
                </span>
              </div>
            );
          })}

          {/* Single-kind mode: one full-width column, no split. The live
              session block is real — hidden in plan-only mode. */}
          {single ? (
            <div className="absolute left-0 right-0 top-0 bottom-0 overflow-hidden" onClick={makeColumnTapHandler(singleKind)} onMouseDown={(e) => dragCreate.onMouseDown(singleKind, singleKind, e)} {...makeColumnDropHandlers(!isMobile)}>
              {renderEventBlocks(singleKind === 'real' ? realBlocks : planBlocks)}
              {renderDraft(singleKind)}
              {renderTaskDrop()}
              {isToday(date) && activeSession && singleKind === 'real' && (
                <LiveEventBlock
                  start={activeSession.start}
                  startHour={START_HOUR}
                  endHour={END_HOUR}
                  hourHeight={HOUR_HEIGHT}
                  subject={liveSessionSubject(activeSession, subjectMap)}
                  isMobile={isMobile}
                />
              )}
            </div>
          ) : (
            <>
              {/* Left column: real events */}
              <div className="absolute left-0 top-0 bottom-0 w-1/2 overflow-hidden" onClick={makeColumnTapHandler('real')} onMouseDown={(e) => dragCreate.onMouseDown('real', 'real', e)} {...makeColumnDropHandlers(!isMobile)}>
                {renderEventBlocks(realBlocks)}
                {renderDraft('real')}
                {isToday(date) && activeSession && (
                  <LiveEventBlock
                    start={activeSession.start}
                    startHour={START_HOUR}
                    endHour={END_HOUR}
                    hourHeight={HOUR_HEIGHT}
                    subject={liveSessionSubject(activeSession, subjectMap)}
                    isMobile={isMobile}
                  />
                )}
              </div>

              {/* Divider between columns */}
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-outline-variant" />

              {/* Right column: plan events */}
              <div className="absolute right-0 top-0 bottom-0 w-1/2 overflow-hidden" onClick={makeColumnTapHandler('plan')} onMouseDown={(e) => dragCreate.onMouseDown('plan', 'plan', e)} {...makeColumnDropHandlers(!isMobile)}>
                {renderEventBlocks(planBlocks)}
                {renderDraft('plan')}
                {renderTaskDrop()}
              </div>
            </>
          )}

          {/* Current time indicator — last in DOM so it paints above event
              blocks and the live session block (see zIndex inside). */}
          {isToday(date) && <CurrentTimeIndicator startHour={START_HOUR} endHour={END_HOUR} hourHeight={HOUR_HEIGHT} scrollIntoView={scrollToNow && !peek} />}
        </div>
      </div>
    </section>
  );
}

/** The Real | Plan column labels over the grid (one centred label when the
 *  filter shows a single kind). */
export function TimelineColumnLabels({ mode = 'all' }: { mode?: EventFilter }) {
  const label = 'font-label-sm text-label-sm max-lg:m-lbl text-on-surface-variant uppercase tracking-[0.16em] lg:eyebrow';
  return (
    <div className={`flex items-center mb-2 pl-4 max-lg:bg-background max-lg:mb-0 max-lg:h-[22px] ${mode !== 'all' ? 'justify-center' : 'justify-between'}`}>
      {mode !== 'all' ? (
        <span className={label}>{mode === 'plan' ? translate("Plan") : translate("Real")}</span>
      ) : (
        <>
          <span className={label}>{translate("Real")}</span>
          <span className={label}>{translate("Plan")}</span>
        </>
      )}
    </div>
  );
}
