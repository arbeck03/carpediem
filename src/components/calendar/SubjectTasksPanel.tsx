import { t as translate, uiLocale } from "../../i18n/language";
import { TaskProgress } from '../common/TaskProgress';
import { singleKeysOn, isTypingTarget } from '../../services/shortcuts';
import { focusSibling } from '../../services/keyboardFocus';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { DayTask, Subject } from '../../types';
import { formatDuration, isSameDay } from '../../utils/time';
import { useEscapeOverlay, hasOpenOverlay } from '../../services/overlays';
import { useIsMobile } from '../../hooks/useIsMobile';
import { beginTaskDrag, endTaskDrag, DEFAULT_TASK_MINUTES } from '../../services/taskDrag';
import { EST_PRESETS, parseEstimate, stepEstimate } from '../../utils/estimate';
import { ChecklistTaskDialog } from './ChecklistTaskDialog';
import { AutoGrowTextarea } from '../common/AutoGrowTextarea';

interface SubjectTasksPanelProps {
  /** The calendar day being shown — the panel lists that day's checklist. */
  date: Date;
  /** Tasks scheduled on the displayed day. */
  tasks: DayTask[];
  subjects: Subject[];
  onToggleTask: (id: string, done: boolean) => void;
  onAddTask: (text: string, subjectId: string, estMinutes?: number) => void;
  /** Rename / re-subject / re-estimate a task; `estMinutes: undefined` clears it. */
  onEditTask?: (id: string, patch: { text: string; subjectId: string; estMinutes: number | undefined; progress?: number }) => void;
  onDeleteTask: (id: string) => void;
  /** Create a planned block and open its editor. */
  onPlanTask?: (task: DayTask) => void;
  /** Postpone a task to another day ("YYYY-MM-DD"). */
  onMoveTask?: (id: string, to: string) => void;
  /**
   * Whether the new-task form is open — inline on desktop, a window on the
   * phone. Owned by the page, which also opens it (V, double tap).
   */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
  /** The form's text field, so whoever opens the form can focus it. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Other open matrix tasks can be scheduled from this panel. */
  unscheduledTasks?: DayTask[];
  /**
   * Start of the planned block each task was dragged into, by task id. Open
   * tasks can be dragged onto the timeline (desktop) when this is passed.
   */
  scheduled?: Record<string, string>;
}

/** "14:00", or "Oct 12 14:00" when the block is on another day than `date`. */
function scheduledLabel(startIso: string, date: Date): string {
  const d = new Date(startIso);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return isSameDay(d, date) ? time : `${d.toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' })} ${time}`;
}

function ScheduledChip({ start, date }: { start: string; date: Date }) {
  return (
    <span
      className="flex items-center gap-1 font-body-sm text-body-sm lg:text-meta max-lg:!text-[9px] tabular-nums text-on-surface-variant flex-shrink-0 mt-px"
      title={translate("Scheduled in the plan")}
    >
      <span className="material-symbols-outlined text-[13px] max-lg:text-[10px] leading-none">event</span>
      {scheduledLabel(start, date)}
    </span>
  );
}

interface Group {
  key: string;
  name: string;
  color: string;
  items: DayTask[];
}

/**
 * Subject of the last task added here, the default for the next one. Kept on
 * this device so it survives reloads.
 */
const LAST_SUBJECT_KEY = 'cdmm.checklist-subject';

function loadLastSubject(): string {
  try {
    return localStorage.getItem(LAST_SUBJECT_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveLastSubject(id: string): void {
  try {
    localStorage.setItem(LAST_SUBJECT_KEY, id);
  } catch {
    // storage unavailable — the choice just isn't remembered
  }
}

/**
 * Groups folded in the list (subject ids, '__other__', '__todo__'). Kept on
 * this device so they stay folded across days and reloads.
 */
const FOLDED_KEY = 'cdmm.checklist-folded';

function loadFolded(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveFolded(keys: Set<string>): void {
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...keys]));
  } catch {
    // storage unavailable — the folds just aren't remembered
  }
}


/**
 * The day's checklist: tasks added here with "+", grouped under their subject
 * (color dot + name), each with a checkbox. A day needs no event of a subject
 * to hold tasks for it.
 */
export function SubjectTasksPanel({ date, tasks, subjects, onToggleTask, onAddTask, onDeleteTask, adding, onAddingChange, inputRef, unscheduledTasks = [], scheduled, onEditTask, onMoveTask, onPlanTask }: SubjectTasksPanelProps) {
  const groups = useMemo<Group[]>(() => {
    const subjectMap = new Map(subjects.map((s) => [s.id, s]));
    const byKey = new Map<string, Group>();
    for (const t of tasks) {
      // A task whose subject was deleted falls back to the no-subject group.
      const key = subjectMap.has(t.subjectId) ? t.subjectId : '__other__';
      let group = byKey.get(key);
      if (!group) {
        const subject = subjectMap.get(key);
        group = {
          key,
          name: subject?.name || translate("No subject"),
          color: subject?.color || 'var(--color-on-surface-variant)',
          items: [],
        };
        byKey.set(key, group);
      }
      group.items.push(t);
    }
    // Subject order first (as in the Subjects page), no-subject group last.
    const ordered = subjects.flatMap((s) => {
      const g = byKey.get(s.id);
      return g ? [g] : [];
    });
    const other = byKey.get('__other__');
    if (other) ordered.push(other);
    return ordered;
  }, [tasks, subjects]);

  const isMobile = useIsMobile();
  // Drag-to-schedule is a mouse gesture; the phone shows the checklist on its
  // own tab, away from the timeline, so there is nothing to drop on.
  const canDrag = !!scheduled && !isMobile;
  const dragProps = (taskId: string, text: string, subjectId: string, minutes: number, done: boolean) =>
    canDrag && !done
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => beginTaskDrag(e, { taskId, text, subjectId, minutes }),
          onDragEnd: endTaskDrag,
          title: translate("Drag onto the timeline to plan it"),
          className: 'cursor-grab active:cursor-grabbing',
        }
      : { className: '' };
  const [text, setText] = useState('');
  const [pickedSubjectId, setSubjectId] = useState(loadLastSubject);
  // Estimate for the next task; cleared after each add, since it rarely repeats.
  const [est, setEst] = useState<number | undefined>(undefined);
  // Typed custom estimate ("50", "1h 20m"); a preset or Shift+arrow clears it.
  const [estText, setEstText] = useState('');
  const estInvalid = parseEstimate(estText) === null;
  // Task open in the edit window.
  const [editingId, setEditingId] = useState<string | null>(null);
  const allTasks = [...tasks, ...unscheduledTasks];
  const editingTask = editingId ? allTasks.find((t) => t.id === editingId) : undefined;
  // A day swipe that ends on a task's text is followed by a synthesized click
  // there; only a touch that stayed put opens the editor.
  const touchRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const editTouch = {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      touchRef.current = { x: t.clientX, y: t.clientY, moved: false };
    },
    onTouchMove: (e: React.TouchEvent) => {
      const t = e.touches[0];
      const start = touchRef.current;
      if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) start.moved = true;
    },
  };
  const openEdit = (id: string) => {
    const touch = touchRef.current;
    touchRef.current = null;
    if (touch?.moved) return;
    setEditingId(id);
  };
  // A remembered subject that was deleted since falls back to none.
  const subjectId = subjects.some((s) => s.id === pickedSubjectId) ? pickedSubjectId : '';

  const closeAdd = useCallback(() => {
    onAddingChange(false);
    setText('');
  }, [onAddingChange]);

  // Render the form now and focus it inside the same tap: iOS only raises
  // the keyboard for a focus() made during the user's gesture.
  const openAdd = () => {
    flushSync(() => onAddingChange(true));
    inputRef.current?.focus();
  };

  const pickSubject = (id: string) => {
    setSubjectId(id);
    inputRef.current?.focus();
  };

  // "No subject" first, then subjects in Subjects-page order.
  const subjectChoices = [{ id: '', name: translate("No subject"), color: '' }, ...subjects];

  // Keyboard subject choice while typing: ↓ / ↑ step between subjects.
  // Tab stays available to reach the custom estimate field. (Alt+digit was tried first, but
  // browsers on Linux/Windows switch tabs on it before the page sees it.)
  // Shift+← / Shift+→ step the estimate: plain arrows must keep moving the
  // caret, and Alt/Ctrl+arrows belong to the browser and word jumps.
  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      setEst((cur) => stepEstimate(cur, e.key === 'ArrowRight' ? 1 : -1));
      setEstText('');
      return;
    }
    const step =
      e.key === 'ArrowDown' ? 1
      : e.key === 'ArrowUp' ? -1
      : 0;
    if (!step) return;
    e.preventDefault();
    const i = subjectChoices.findIndex((s) => s.id === subjectId);
    const n = subjectChoices.length;
    pickSubject(subjectChoices[(i + step + n) % n].id);
  };

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || estInvalid) return;
    onAddTask(trimmed, subjectId, est);
    saveLastSubject(subjectId);
    // Stay open for the next one.
    setText('');
    setEst(undefined);
    setEstText('');
    inputRef.current?.focus();
  };

  const openEstimate = tasks.reduce((sum, t) => sum + (t.done ? 0 : t.estMinutes || 0), 0);
  const total = tasks.length;
  const done = tasks.filter(t => t.done).length;
  const dayLabel = date.toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' });
  const [showOther, setShowOther] = useState(false);

  // Finished tasks collect in the folded Done row.
  const openGroups = useMemo(
    () => groups.map((g) => ({ ...g, items: g.items.filter((t) => !t.done) })).filter((g) => g.items.length > 0),
    [groups]
  );
  const doneTasks = groups.flatMap((g) => g.items.filter((t) => t.done).map((t) => ({ task: t, group: g })));
  const doneCount = doneTasks.length;
  const [showDone, setShowDone] = useState(false);
  const [folded, setFolded] = useState(loadFolded);
  const toggleFold = (key: string) =>
    setFolded((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      saveFolded(next);
      return next;
    });

  // The list's bottom edge fades only while there is more below it.
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const updateFade = useCallback(() => {
    const el = listRef.current;
    if (el) setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
  }, []);
  useEffect(() => {
    const el = listRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    updateFade();
    const ro = new ResizeObserver(updateFade);
    ro.observe(el);
    ro.observe(content);
    return () => ro.disconnect();
  }, [updateFade]);
  const fade = moreBelow ? 'linear-gradient(to bottom, #000 calc(100% - 2rem), transparent)' : undefined;

  // Header of a group of open tasks: folds it, and sticks to the top of the
  // list while its tasks scroll by.
  const groupHeader = (key: string, name: string, left: number, mark: React.ReactNode) => {
    const isFolded = folded.has(key);
    return (
      <button
        type="button"
        onClick={() => toggleFold(key)}
        aria-expanded={!isFolded}
        title={isFolded ? translate("Unfold %1", name) : translate("Fold %1", name)}
        className="sticky top-0 z-[1] w-full flex items-center gap-2 pt-1.5 pb-1 bg-surface-container-lowest text-left focus:outline-none focus-visible:underline"
      >
        {mark}
        <span className="font-body-md text-body-md lg:text-body max-lg:!text-[11px] text-on-surface font-semibold truncate min-w-0">{name}</span>
        <span className="ml-auto font-body-sm text-body-sm lg:text-meta text-on-surface-variant tabular-nums flex-shrink-0">{left} left</span>
        <span className="material-symbols-outlined text-[14px] leading-none text-on-surface-variant flex-shrink-0" aria-hidden="true">
          {isFolded ? 'expand_more' : 'expand_less'}
        </span>
      </button>
    );
  };

  // Subject dot after a finished task in the Done row.
  const doneDot = (color: string, title: string) => (
    <span title={title} className="w-2 h-2 mt-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
  );

  // One day-task row; `dot` marks the subject when it is listed under Done.
  const taskRow = (item: DayTask, dot?: React.ReactNode) => {
    const { className: dragClass, ...drag } = dragProps(item.id, item.text, item.subjectId, item.estMinutes || DEFAULT_TASK_MINUTES, item.done);
    return (
      <li key={item.id} data-checklist-task={item.id} tabIndex={isMobile ? undefined : 0} aria-label={item.text} className={`group focus-visible:outline-2 focus-visible:outline-primary rounded-lg flex items-start gap-2.5 max-lg:gap-2 py-1 ${dragClass}`} {...drag}>
        <button
          type="button"
          role="checkbox"
          aria-checked={item.done}
          aria-label={item.done ? translate("Mark \"%1\" as not done", item.text) : translate("Mark \"%1\" as done", item.text)}
          onClick={() => onToggleTask(item.id, !item.done)}
          className={`w-5 h-5 max-lg:w-4 max-lg:h-4 rounded-full border flex items-center justify-center flex-shrink-0 mt-px transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            item.done
              ? 'bg-primary border-primary text-on-primary'
              : 'border-outline hover:border-primary bg-transparent'
          }`}
        >
          {item.done && (
            <span className="material-symbols-outlined text-[11px] max-lg:text-[9px] leading-none">check</span>
          )}
        </button>
        {/* Click / tap the text to rename it or change its estimate. */}
        <button
          type="button"
          disabled={!onEditTask}
          onClick={() => openEdit(item.id)}
          {...editTouch}
          title={onEditTask ? translate("Edit task") : undefined}
          className={`font-body-md text-body-md lg:text-body max-lg:!text-[10px] min-w-0 flex-1 break-words text-left focus:outline-none focus-visible:underline ${
            item.done ? 'text-on-surface-variant/70 line-through' : 'text-on-surface'
          } ${onEditTask ? 'cursor-pointer hover:underline decoration-outline-variant underline-offset-2' : ''}`}
        >
          {item.text} <TaskProgress value={item.done ? 100 : item.progress} />
        </button>
        {scheduled?.[item.id] && <ScheduledChip start={scheduled[item.id]} date={date} />}
        {/* Estimate: opens the edit window. Unset, the button only
            appears on hover (desktop). */}
        {(item.estMinutes || (onEditTask && !isMobile)) && (
          <button
            type="button"
            disabled={!onEditTask}
            onClick={() => openEdit(item.id)}
            {...editTouch}
            aria-label={item.estMinutes ? translate("Estimate %1, change", formatDuration(item.estMinutes)) : translate("Add an estimate to \"%1\"", item.text)}
            title={item.estMinutes ? translate("Estimated time — click to edit") : translate("Add an estimate")}
            className={`flex items-center gap-0.5 flex-shrink-0 mt-px font-body-sm text-body-sm lg:text-meta max-lg:!text-[9px] tabular-nums rounded-full transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              item.estMinutes
                ? item.done ? 'text-on-surface-variant/50' : 'text-on-surface-variant hover:text-on-surface'
                : 'text-on-surface-variant/50 hover:text-on-surface lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100'
            }`}
          >
            {item.estMinutes ? (
              `~${formatDuration(item.estMinutes)}`
            ) : (
              <span className="material-symbols-outlined text-[15px] leading-none">timer</span>
            )}
          </button>
        )}
        {dot}
        {/* Always visible on touch screens; on desktop it shows on hover. */}
        <button
          type="button"
          onClick={() => onDeleteTask(item.id)}
          aria-label={translate("Delete \"%1\"", item.text)}
          title={translate("Delete task")}
          className="flex-shrink-0 -my-0.5 w-6 h-6 max-lg:w-5 max-lg:h-5 flex items-center justify-center rounded-full text-on-surface-variant/50 hover:text-error lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity focus:outline-none"
        >
          <span className="material-symbols-outlined text-[16px] max-lg:text-[13px] leading-none">close</span>
        </button>
      </li>
    );
  };

  const addForm = (
        <form
          className={`flex flex-col animate-fade-in ${isMobile ? 'gap-3' : 'gap-2 mb-4'}`}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit(); }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <EscapeToClose onClose={closeAdd} />
          <div className="flex items-center gap-2">
            <AutoGrowTextarea
              ref={inputRef}
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={translate("New task")}
              aria-label={translate("New task")}
              enterKeyHint="done"
              // 16px on the phone: iOS zooms into smaller fields on focus.
              className={`flex-1 min-w-0 bg-surface-container-low border border-outline-variant focus:border-primary rounded-xl font-body-md text-body-md lg:text-body text-on-surface outline-none transition-colors placeholder:text-on-surface-variant/60 ${
                isMobile ? 'py-3 px-4 !text-[16px]' : 'py-2 px-3'
              }`}
            />
            <button
              type="submit"
              disabled={!text.trim() || estInvalid}
              aria-label={translate("Add task")}
              onMouseDown={(e) => e.preventDefault()}
              className={`${isMobile ? 'w-12 h-12' : 'w-9 h-9'} flex-shrink-0 flex items-center justify-center rounded-xl bg-primary text-on-primary disabled:opacity-40 transition-opacity`}
            >
              <span className="material-symbols-outlined text-[18px] leading-none">check</span>
            </button>
          </div>
          <div className={`flex flex-wrap ${isMobile ? 'gap-2' : 'gap-1.5'}`} role="radiogroup" aria-label={translate("Subject")}>
            {subjectChoices.map((s) => {
              const selected = subjectId === s.id;
              return (
                <button
                  key={s.id || '__none__'}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  // Keep the caret (and the phone keyboard) in the text field.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pickSubject(s.id)}
                  className={`flex items-center gap-1.5 rounded-full border font-body-sm text-body-sm lg:text-meta transition-colors ${
                    isMobile ? 'px-3 py-1.5 !text-[14px]' : 'px-2.5 py-1'
                  } ${
                    selected
                      ? 'bg-secondary-container border-secondary-container text-on-secondary-container'
                      : 'border-outline-variant text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {s.color && (
                    <span className={`${isMobile ? 'w-2.5 h-2.5' : 'w-2 h-2'} rounded-full flex-shrink-0`} style={{ backgroundColor: s.color }} />
                  )}
                  {s.name}
                </button>
              );
            })}
          </div>
          <div className={`flex flex-wrap items-center ${isMobile ? 'gap-2' : 'gap-1.5'}`} role="radiogroup" aria-label={translate("Estimated time")}>
            <span className={`material-symbols-outlined text-on-surface-variant leading-none ${isMobile ? 'text-[18px]' : 'text-[15px]'}`} aria-hidden="true">timer</span>
            {EST_PRESETS.map((m) => {
              const selected = est === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onMouseDown={(e) => e.preventDefault()}
                  // A second tap on the chosen estimate clears it.
                  onClick={() => {
                    setEst(selected ? undefined : m);
                    setEstText('');
                    inputRef.current?.focus();
                  }}
                  className={`rounded-full border font-body-sm text-body-sm lg:text-meta tabular-nums transition-colors ${
                    isMobile ? 'px-3 py-1.5 !text-[14px]' : 'px-2.5 py-1'
                  } ${
                    selected
                      ? 'bg-secondary-container border-secondary-container text-on-secondary-container'
                      : 'border-outline-variant text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  ~{formatDuration(m)}
                </button>
              );
            })}
            <input
              type="text"
              value={estText}
              onChange={(e) => {
                setEstText(e.target.value);
                setEst(parseEstimate(e.target.value) ?? undefined);
              }}
              placeholder={translate("Custom")}
              aria-label={translate("Custom estimate, e.g. 50m or 1h 20m")}
              aria-invalid={estInvalid}
              title={translate("Any length: 50, 50m, 1.5h, 1h 20m or 1:20")}
              enterKeyHint="done"
              className={`w-24 rounded-full border bg-transparent font-body-sm text-body-sm lg:text-meta tabular-nums text-on-surface outline-none transition-colors placeholder:text-on-surface-variant/60 focus:border-primary ${
                isMobile ? 'px-3 py-1.5 !text-[16px]' : 'px-2.5 py-1'
              } ${estInvalid ? '!border-error' : est && !EST_PRESETS.includes(est) ? 'border-secondary-container bg-secondary-container' : 'border-outline-variant'}`}
            />
          </div>
          <p className="max-lg:hidden font-body-sm text-[11px] lg:text-caption text-on-surface-variant/70">
            {translate("↑ / ↓ — subject · Shift+← / → — estimate · Enter — add · Esc — close")}
          </p>
        </form>
  );

  return (
    <section
      aria-label={translate("Checklist for %1", dayLabel)}
      onKeyDown={e => {
        if (isMobile || !singleKeysOn() || hasOpenOverlay() || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
        const row = (e.target as HTMLElement).closest<HTMLElement>('[data-checklist-task]');
        const task = allTasks.find(t => t.id === row?.dataset.checklistTask);
        if (!row || !task) return;
        const key = e.code;
        const consume = () => { e.preventDefault(); e.stopPropagation(); };
        if (!e.shiftKey && (key === 'KeyJ' || key === 'KeyK')) { consume(); focusSibling(row, '[data-checklist-task]', key === 'KeyJ' ? 1 : -1, e.currentTarget); }
        else if (!e.shiftKey && (key === 'KeyE' || (e.key === 'Enter' && e.target === row))) { consume(); openEdit(task.id); }
        else if (!e.shiftKey && e.key === ' ' && e.target === row) { consume(); if (!e.repeat) { focusSibling(row, '[data-checklist-task]', 1, e.currentTarget); onToggleTask(task.id, !task.done); } }
        else if (!e.shiftKey && e.key === 'Delete') { consume(); if (!e.repeat) { focusSibling(row, '[data-checklist-task]', 1, e.currentTarget); onDeleteTask(task.id); } }
        else if (e.shiftKey && key === 'KeyD') { consume(); if (!e.repeat) onAddTask(task.text, task.subjectId, task.estMinutes); }
        else if (e.shiftKey && key === 'KeyP' && onPlanTask && !task.done) { consume(); if (!e.repeat) onPlanTask(task); }
      }}
      // Desktop: shares the side column with the Today card and the note; keeps
      // a few rows when the note is open, and scrolls inside.
      className="bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 px-6 pt-6 max-lg:px-4 max-lg:pt-4 flex flex-col min-h-0 lg:min-h-[9rem] flex-[1_1_0] overflow-hidden animate-fade-in"
    >
      <div className="flex-none flex items-center justify-between gap-3 mb-3 max-lg:mb-2">
        <h2 className="font-label-sm text-label-sm lg:text-section max-lg:!text-[8px] text-on-surface-variant tracking-[0.16em]">
          {translate("Checklist")}
        </h2>
        <span className="font-body-sm text-body-sm lg:text-meta max-lg:!text-[9px] max-lg:leading-none text-on-surface-variant tabular-nums flex-shrink-0 ml-auto">
          {openEstimate > 0 && <span className="text-on-surface-variant/70" title={translate("Estimated time of the open tasks")}>~{formatDuration(openEstimate)} · </span>}
          {total > 0 ? `${done}/${total}` : '0'}
        </span>
        <button
          type="button"
          onClick={() => (adding ? closeAdd() : openAdd())}
          aria-label={adding ? translate("Close new task") : translate("Add a task")}
          aria-expanded={adding}
          title={adding ? translate("Close") : translate("Add a task (Shortcut: V)")}
          className={`w-7 h-7 max-lg:w-6 max-lg:h-6 flex-shrink-0 flex items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            adding
              ? 'bg-secondary-container border-secondary-container text-on-secondary-container'
              : 'border-outline-variant text-on-surface hover:border-primary hover:text-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[18px] max-lg:text-[15px] leading-none">{adding ? 'close' : 'add'}</span>
        </button>
      </div>

      {adding && isMobile && createPortal(
        <div
          className="overlay-root z-[100] flex items-center justify-center bg-scrim p-4 animate-fade-in"
          onClick={closeAdd}
          // React bubbles portal events to the page behind: keep its day
          // swipe and double tap from seeing touches made in this window.
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          onTouchCancel={(e) => e.stopPropagation()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={translate("New checklist task")}
            className="bg-surface-container-lowest rounded-2xl p-5 shadow-elev-3 w-full max-w-md max-h-full overflow-y-auto flex flex-col gap-3 animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline-md text-headline-md lg:text-heading !text-[16px] text-on-surface">
                {translate("New task")} <span className="text-on-surface-variant font-normal">· {dayLabel}</span>
              </h2>
              <button
                type="button"
                onClick={closeAdd}
                aria-label={translate("Close new task")}
                className="w-9 h-9 flex items-center justify-center rounded-full text-on-surface-variant hover:text-on-surface"
              >
                <span className="material-symbols-outlined text-[22px] leading-none">close</span>
              </button>
            </div>
            {addForm}
          </div>
        </div>,
        document.body
      )}

      {editingTask && onEditTask && (
        <ChecklistTaskDialog
          key={editingTask.id}
          task={editingTask}
          subjects={subjects}
          dayLabel={dayLabel}
          date={date}
          onSave={(patch) => {
            onEditTask(editingTask.id, patch);
            setEditingId(null);
          }}
          onMove={
            onMoveTask &&
            ((to) => {
              onMoveTask(editingTask.id, to);
              setEditingId(null);
            })
          }
          onDelete={() => {
            onDeleteTask(editingTask.id);
            setEditingId(null);
          }}
          onClose={() => setEditingId(null)}
        />
      )}

      <div
        ref={listRef}
        onScroll={updateFade}
        className="flex-1 min-h-0 overflow-y-auto pb-6 max-lg:pb-4"
        style={{ maskImage: fade, WebkitMaskImage: fade }}
      >
        <div ref={contentRef}>
          {adding && !isMobile && addForm}
          {groups.length === 0 && unscheduledTasks.length === 0 ? (
            !adding && (
              <p className="font-body-sm text-body-sm lg:text-meta max-lg:!text-[9px] text-on-surface-variant">
                {translate("Nothing to check for")} {dayLabel} — {isMobile ? translate("double-tap to add a task") : translate("press + or V to add a task")}
              </p>
            )
          ) : (
            <ul className="flex flex-col gap-3 max-lg:gap-3">
              {groups.length === 0 && !adding && (
                <li className="font-body-sm text-body-sm lg:text-meta max-lg:!text-[9px] text-on-surface-variant">
                  {translate("Nothing to check for")} {dayLabel} — {isMobile ? translate("double-tap to add a task") : translate("press + or V to add a task")}
                </li>
              )}
              {openGroups.map((group) => (
                <li key={group.key} className="min-w-0">
                  {groupHeader(
                    group.key,
                    group.name,
                    group.items.length,
                    <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: group.color }} />
                  )}
                  {!folded.has(group.key) && (
                    <ul className="flex flex-col gap-1">{group.items.map((item) => taskRow(item))}</ul>
                  )}
                </li>
              ))}
              {doneCount > 0 && (
                <li className="min-w-0 pt-2 border-t border-outline-variant">
                  <button
                    type="button"
                    onClick={() => setShowDone((v) => !v)}
                    aria-expanded={showDone}
                    className="flex items-center gap-2 mb-1.5 bg-transparent border-0 p-0 cursor-pointer text-left"
                  >
                    <span className="material-symbols-outlined text-[14px] max-lg:text-[12px] leading-none text-on-surface-variant flex-shrink-0">
                      {showDone ? 'expand_more' : 'chevron_right'}
                    </span>
                    <span className="font-body-md text-body-md lg:text-body max-lg:!text-[11px] text-on-surface-variant font-semibold truncate">
                      {translate("Done ·")} {doneCount}
                    </span>
                  </button>
                  {showDone && (
                    <ul className="flex flex-col gap-1">
                      {doneTasks.map(({ task, group }) => taskRow(task, doneDot(group.color, group.name)))}
                    </ul>
                  )}
                </li>
              )}
              {unscheduledTasks.length > 0 && (
                <li className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setShowOther((v) => !v)}
                    aria-expanded={showOther}
                    className="flex items-center gap-2 mb-1.5 bg-transparent border-0 p-0 cursor-pointer text-left"
                  >
                    <span className="material-symbols-outlined text-[14px] max-lg:text-[12px] leading-none text-on-surface-variant flex-shrink-0">
                      {showOther ? 'expand_more' : 'chevron_right'}
                    </span>
                    <span className="font-body-md text-body-md lg:text-body max-lg:!text-[11px] text-on-surface-variant font-semibold truncate">
                      {translate("Unscheduled tasks ·")} {unscheduledTasks.length}
                    </span>
                  </button>
                  {showOther && <ul className="flex flex-col gap-1">{unscheduledTasks.map(task => {
                    const subject = subjects.find(subject => subject.id === task.subjectId);
                    return taskRow(task, subject && doneDot(subject.color, subject.name));
                  })}</ul>}
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/** While mounted, Escape closes the new-task row (via the shared overlay stack). */
function EscapeToClose({ onClose }: { onClose: () => void }) {
  useEscapeOverlay(onClose);
  return null;
}
