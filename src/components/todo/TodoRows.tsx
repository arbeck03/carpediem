import { t as translate, uiLocale } from "../../i18n/language";
import { TaskProgress } from '../common/TaskProgress';
import { singleKeysOn } from '../../services/shortcuts';
import { focusSibling } from '../../services/keyboardFocus';
import type { TodoTask } from '../../types';
import { dateKey, formatDuration } from '../../utils/time';
import { TodoCheckbox } from './TodoCheckbox';
import { subjectRepo } from '../../services/repositories';

/** Relative day label for a due date (mockup style). The time is shown only
 *  when the user set one: otherwise it is a fixed 18:00 placeholder. */
export function formatDueLabel(iso: string | undefined, completed: boolean, hasTime = false): string | null {
  if (!iso) return completed ? null : translate("Someday");
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  if (hasTime && !(!completed && d.getTime() < Date.now())) {
    const day = formatDueLabel(iso, completed);
    return `${day} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  // A timed task is overdue the moment its time passes, not only from the next day.
  if (hasTime) return translate("Overdue");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((day.getTime() - today.getTime()) / 86400000);
  if (!completed && d.getTime() < Date.now() && diff < 0) return translate("Overdue");
  if (diff === 0) return translate("Today");
  if (diff === 1) return translate("Tomorrow");
  if (diff > 1 && diff < 7) return d.toLocaleDateString(uiLocale, { weekday: 'short' });
  return d.toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' });
}

export function isOverdue(task: TodoTask): boolean {
  return !!task.dueDate && !task.completed && new Date(task.dueDate).getTime() < Date.now();
}

/** True when a task belongs on the "Urgent & Important" card for a given day. */
export function matchesUrgentImportant(task: TodoTask, day: string): boolean {
  return (
    !!task.important &&
    !!task.urgent &&
    !task.completed &&
    !!task.dueDate &&
    dateKey(new Date(task.dueDate)) === day
  );
}

/** True when at least one incomplete task is due today or overdue — drives the red dot. */
export function hasTodoDueToday(todos: TodoTask[]): boolean {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return todos.some((t) => {
    if (t.completed || !t.dueDate) return false;
    const d = new Date(t.dueDate);
    if (Number.isNaN(d.getTime())) return false;
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return day.getTime() <= today.getTime();
  });
}

/** Total estimate of the given tasks, in minutes (0 when none is estimated). */
export function totalEstMinutes(tasks: TodoTask[]): number {
  let sum = 0;
  for (const t of tasks) if (t.estMinutes && t.estMinutes > 0) sum += t.estMinutes;
  return sum;
}

/** "45m" chip shown next to the due label; nothing when unset. */
function EstLabel({ task }: { task: TodoTask }) {
  if (!task.estMinutes || task.estMinutes <= 0) return null;
  return (
    <span className="font-label-sm text-label-sm lg:text-caption flex-shrink-0 uppercase tracking-[0.1em] text-on-surface-variant inline-flex items-center gap-1">
      <span className="material-symbols-outlined text-[12px] leading-none">timer</span>
      {formatDuration(task.estMinutes)}
    </span>
  );
}

/** Bell shown while a reminder is still to come (titled with the next one); nothing once done or all passed. */
function RemindIcon({ task }: { task: TodoTask }) {
  const now = Date.now();
  const next = task.completed
    ? undefined
    : (task.reminders ?? []).map((r) => Date.parse(r.at)).filter((t) => t > now).sort((a, b) => a - b)[0];
  if (next === undefined) return null;
  const at = new Date(next).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <span
      className="material-symbols-outlined text-[14px] leading-none flex-shrink-0 text-on-surface-variant"
      title={translate("Reminder %1", at)}
      aria-label={translate("Reminder %1", at)}
    >
      notifications
    </span>
  );
}

function DueLabel({ task }: { task: TodoTask }) {
  const label = formatDueLabel(task.dueDate, task.completed, task.dueHasTime);
  if (!label) return null;
  const overdue = isOverdue(task);
  return (
    <span
      className={`font-label-sm text-label-sm lg:text-caption flex-shrink-0 uppercase tracking-[0.1em] ${
        overdue ? 'text-error' : 'text-on-surface-variant'
      }`}
    >
      {label}
    </span>
  );
}

export function CompactTodoRow({
  task,
  onToggle,
  onOpen,
}: {
  task: TodoTask;
  onToggle: (id: string, completed: boolean) => void;
  onOpen: (task: TodoTask) => void;
}) {
  return (
    <div
      role="button"
      data-todo-task={task.id}
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        if (e.key === 'Enter' || (singleKeysOn() && e.code === 'KeyE')) {
          e.preventDefault(); e.stopPropagation(); onOpen(task);
        } else if (singleKeysOn() && e.key === ' ') {
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) { focusSibling(e.currentTarget, '[data-todo-task]', 1, e.currentTarget.parentElement ?? document); onToggle(task.id, !task.completed); }
        } else if (singleKeysOn() && (e.code === 'KeyJ' || e.code === 'KeyK')) {
          e.preventDefault(); e.stopPropagation(); focusSibling(e.currentTarget, '[data-todo-task]', e.code === 'KeyJ' ? 1 : -1, e.currentTarget.parentElement ?? document);
        }
      }}
      className={`flex items-center gap-3 min-w-0 border border-outline-variant rounded-xl px-4 py-3 transition-colors hover:border-outline cursor-pointer no-press focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        task.completed ? 'opacity-60' : ''
      }`}
    >
      <TodoCheckbox task={task} onToggle={onToggle} />
      <span className="flex items-center gap-3 min-w-0 flex-1 text-left">
        <span
          className={`font-body-md text-body-md lg:text-body truncate min-w-0 flex-1 ${
            task.completed ? 'line-through text-on-surface-variant' : 'text-on-surface'
          }`}
        >
          {task.title} <TaskProgress value={task.completed ? 100 : task.progress} />
        </span>
        {task.subjectId && (
          <span className="text-caption text-on-surface-variant truncate max-w-[8rem]">
            {subjectRepo.getById(task.subjectId)?.name}
          </span>
        )}
        <EstLabel task={task} />
        <RemindIcon task={task} />
        <DueLabel task={task} />
      </span>
    </div>
  );
}

export function FullTodoRow({
  task,
  onToggle,
  onOpen,
}: {
  task: TodoTask;
  onToggle: (id: string, completed: boolean) => void;
  onOpen: (task: TodoTask) => void;
}) {
  const overdue = isOverdue(task);
  return (
    <div
      role="button"
      data-todo-task={task.id}
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        if (e.key === 'Enter' || (singleKeysOn() && e.code === 'KeyE')) {
          e.preventDefault(); e.stopPropagation(); onOpen(task);
        } else if (singleKeysOn() && e.key === ' ') {
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) { focusSibling(e.currentTarget, '[data-todo-task]', 1, e.currentTarget.parentElement ?? document); onToggle(task.id, !task.completed); }
        } else if (singleKeysOn() && (e.code === 'KeyJ' || e.code === 'KeyK')) {
          e.preventDefault(); e.stopPropagation(); focusSibling(e.currentTarget, '[data-todo-task]', e.code === 'KeyJ' ? 1 : -1, e.currentTarget.parentElement ?? document);
        }
      }}
      className={`flex items-start gap-3 py-3 border-b border-outline-variant last:border-b-0 cursor-pointer no-press rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${task.completed ? 'opacity-60' : ''}`}
    >
      <div className="pt-0.5">
        <TodoCheckbox task={task} onToggle={onToggle} />
      </div>
      <span className="flex-1 min-w-0 text-left">
        <span
          className={`font-body-md text-body-md lg:text-body break-words block ${
            task.completed ? 'line-through text-on-surface-variant' : 'text-on-surface font-medium'
          }`}
        >
          {task.title} <TaskProgress value={task.completed ? 100 : task.progress} />
        </span>
        {task.description && (
          <span className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant mt-1 break-words block">
            {task.description}
          </span>
        )}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
          {task.subjectId && (
            <span className="text-caption text-on-surface-variant">{subjectRepo.getById(task.subjectId)?.name}</span>
          )}
          {task.scheduledDate && (
            <span className="text-caption text-on-surface-variant">
              {translate("Scheduled")} {new Date(task.scheduledDate + 'T12:00:00').toLocaleDateString(uiLocale, { month: 'short', day: 'numeric' })}
            </span>
          )}
          {task.estMinutes != null && task.estMinutes > 0 && (
            <span className="font-label-sm text-label-sm lg:text-caption inline-flex items-center gap-1 uppercase tracking-[0.1em] text-on-surface-variant">
              <span className="material-symbols-outlined text-[12px] leading-none">timer</span>
              {translate("Est.")} {formatDuration(task.estMinutes)}
            </span>
          )}
          <RemindIcon task={task} />
          {task.dueDate && (
            <span className={`font-label-sm text-label-sm lg:text-caption uppercase tracking-[0.1em] ${overdue ? 'text-error' : 'text-on-surface-variant'}`}>
              {formatDueLabel(task.dueDate, task.completed, task.dueHasTime)}
            </span>
          )}
        </span>
      </span>
    </div>
  );
}
