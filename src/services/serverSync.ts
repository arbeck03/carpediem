import { t as translate } from "../i18n/language";
import {
  eventRepo, subjectRepo, todoRepo, tombstoneRepo, settingsRepo, eventEditRepo, dayNoteRepo, dayTaskRepo,
  migrateEventChecklists,
  takeDirtySnapshot, clearDirtySnapshot, isDirtySnapshotCurrent, isSettingsDirty, clearSettingsDirty,
  subscribeRepoChanges, getSettingsRevision,
  type Tombstone, type SyncEntity,
} from './repositories';
import type { CalendarEvent, Subject, TodoTask, UserSettings, EventTimeEdit, DayNote, DayTaskList } from '../types';
import { getToken, getCursor, setCursor, apiFetch } from './auth';
import { nativeDataChanged } from './nativeBridge';

export interface ServerChange {
  entity: string;
  key: string;
  deleted: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any;
}

export interface ServerState {
  empty: boolean;
  subjects: Subject[];
  events: CalendarEvent[];
  todos: TodoTask[];
  eventEdits?: EventTimeEdit[];
  dayNotes?: DayNote[];
  dayTasks?: DayTaskList[];
  tombstones: Tombstone[];
  settings: { data: UserSettings; updatedAt: number } | null;
  cursor: number;
}

// ---- refresh bus: pages re-read the repos after remote changes arrive ----
type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeSync(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function notifySync(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

// Local writes fan out to the same subscribers immediately: a todo toggled,
// deleted or re-dated on the Todo page must move the sidebar dot at once,
// not on the next background pull.
subscribeRepoChanges(() => {
  notifySync();
  pushSoon();
});

// Coalesce local writes and send them promptly on every device.
let pushTimer: ReturnType<typeof setTimeout> | null = null;

function pushSoon(): void {
  if (!getToken()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(flushPush, 800);
}

function flushPush(): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  void syncOnce().catch(() => undefined);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && pushTimer) flushPush();
  });
}

function hasLocalData(): boolean {
  return (
    eventRepo.getAll().length > 0 ||
    subjectRepo.getAll().length > 0 ||
    todoRepo.getAll().length > 0
  );
}

function withTs<T extends { updatedAt?: number }>(rec: T): T & { updatedAt: number } {
  return { ...rec, updatedAt: rec.updatedAt || 0 };
}

/**
 * Wire form of a todo.
 *
 * Optional columns have to travel as explicit `null`, not be omitted: JSON
 * drops keys whose value is `undefined`, and the server reads an absent key as
 * "inherit the existing row". Without this a cleared description, due date or
 * estimate would be silently resurrected on every other device.
 */
function dirtyTodo(rec: TodoTask) {
  return {
    ...withTs(rec),
    description: rec.description ?? null,
    dueDate: rec.dueDate ?? null,
    scheduledDate: rec.scheduledDate ?? null,
    estMinutes: rec.estMinutes ?? null,
    completedAt: rec.completedAt ?? null,
    dueHasTime: rec.dueHasTime === true,
    autoUrgencyDismissed: rec.autoUrgencyDismissed === true,
    reminders: rec.reminders ?? [],
  } as unknown as TodoTask & { updatedAt: number };
}

function collectFullDirty() {
  return {
    subjects: subjectRepo.getAll().map(withTs),
    events: eventRepo.getAll().map(withTs),
    todos: todoRepo.getAll().map(dirtyTodo),
    eventEdits: eventEditRepo.getAll().map(withTs),
    dayNotes: dayNoteRepo.getAll().map(withTs),
    dayTasks: dayTaskRepo.getAll().map(withTs),
    tombstones: tombstoneRepo.getAll().map((t) => ({ ...t })),
    settings: { data: settingsRepo.get(), updatedAt: settingsRepo.getWithMeta().updatedAt || 0 },
  };
}

function collectDirty() {
  const ids = takeDirtySnapshot();
  const dirty = {
    subjects: [] as Array<Subject & { updatedAt: number }>,
    events: [] as Array<CalendarEvent & { updatedAt: number }>,
    todos: [] as Array<TodoTask & { updatedAt: number }>,
    eventEdits: [] as Array<EventTimeEdit & { updatedAt: number }>,
    dayNotes: [] as Array<DayNote & { updatedAt: number }>,
    dayTasks: [] as Array<DayTaskList & { updatedAt: number }>,
    tombstones: tombstoneRepo.getAll().filter((t) => ids[t.entity]?.includes(t.key)),
    settings: undefined as { data: UserSettings; updatedAt: number } | undefined,
  };
  for (const id of ids.subjects) {
    const rec = subjectRepo.getById(id);
    if (rec) dirty.subjects.push(withTs(rec));
  }
  for (const id of ids.events) {
    const rec = eventRepo.getById(id);
    if (rec) dirty.events.push(withTs(rec));
  }
  for (const id of ids.todos) {
    const rec = todoRepo.getById(id);
    if (rec) dirty.todos.push(dirtyTodo(rec));
  }
  for (const id of ids.eventEdits) {
    const rec = eventEditRepo.getById(id);
    if (rec) dirty.eventEdits.push(withTs(rec));
  }
  for (const id of ids.dayNotes) {
    const rec = dayNoteRepo.getAll().find((n) => n.id === id);
    if (rec) dirty.dayNotes.push(withTs(rec));
  }
  for (const id of ids.dayTasks) {
    const rec = dayTaskRepo.getById(id);
    if (rec) dirty.dayTasks.push(withTs(rec));
  }
  if (isSettingsDirty()) {
    const meta = settingsRepo.getWithMeta();
    dirty.settings = { data: meta.data, updatedAt: meta.updatedAt || 0 };
  }
  return { ids, dirty };
}

function applyChange(change: ServerChange): boolean {
  const entity = change.entity;
  if (change.deleted) {
    if (entity === 'subjects' || entity === 'events' || entity === 'todos' ||
        entity === 'eventEdits' || entity === 'dayNotes' || entity === 'dayTasks') {
      if (!tombstoneRepo.has(entity, change.key)) {
        tombstoneRepo.replaceAll([...tombstoneRepo.getAll(), {
          entity, key: change.key, updatedAt: 0,
        }]);
      }
    }
    if (entity === 'subjects') return subjectRepo.removeLocal(change.key);
    if (entity === 'events') return eventRepo.removeLocal(change.key);
    if (entity === 'todos') return todoRepo.removeLocal(change.key);
    if (entity === 'eventEdits') return eventEditRepo.removeLocal(change.key);
    if (entity === 'dayNotes') return dayNoteRepo.removeLocal(change.key);
    if (entity === 'dayTasks') return dayTaskRepo.removeLocal(change.key);
    return false;
  }
  if (entity !== 'settings') tombstoneRepo.remove(entity as SyncEntity, change.key);
  if (entity === 'subjects') return subjectRepo.applyRemote(change.payload as Subject);
  if (entity === 'events') return eventRepo.applyRemote(change.payload as CalendarEvent);
  if (entity === 'todos') return todoRepo.applyRemote(change.payload as TodoTask);
  if (entity === 'eventEdits') return eventEditRepo.applyRemote(change.payload as EventTimeEdit);
  if (entity === 'dayNotes') return dayNoteRepo.applyRemote(change.payload as DayNote);
  if (entity === 'dayTasks') return dayTaskRepo.applyRemote(change.payload as DayTaskList);
  if (entity === 'settings' && change.payload) {
    const data = change.payload.data as UserSettings;
    const updatedAt = Number(change.payload.updatedAt) || 0;
    if (data) return settingsRepo.applyRemote(data, updatedAt);
  }
  return false;
}

/** Adopt the server snapshot while retaining edits made during the request. */
function applyState(state: ServerState): void {
  const dirty = takeDirtySnapshot();
  function reconcile<T extends { id: string }>(remote: T[], local: T[], pending: string[]): T[] {
    const ids = new Set(pending);
    return [...remote.filter((record) => !ids.has(record.id)), ...local.filter((record) => ids.has(record.id))];
  }

  subjectRepo.replaceAll(reconcile(state.subjects, subjectRepo.getAll(), dirty.subjects));
  eventRepo.replaceAll(reconcile(state.events, eventRepo.getAll(), dirty.events));
  todoRepo.replaceAll(reconcile(state.todos, todoRepo.getAll(), dirty.todos));
  eventEditRepo.replaceAll(reconcile(state.eventEdits ?? [], eventEditRepo.getAll(), dirty.eventEdits));
  dayNoteRepo.replaceAll(reconcile(state.dayNotes ?? [], dayNoteRepo.getAll(), dirty.dayNotes));
  dayTaskRepo.replaceAll(reconcile(state.dayTasks ?? [], dayTaskRepo.getAll(), dirty.dayTasks));
  const pendingDeletes = tombstoneRepo.getAll().filter((t) => dirty[t.entity]?.includes(t.key));
  tombstoneRepo.replaceAll([
    ...state.tombstones.filter((t) => !state[t.entity]?.some((record) => record.id === t.key) && !dirty[t.entity]?.includes(t.key)),
    ...pendingDeletes,
  ]);
  if (state.settings) settingsRepo.applyRemote(state.settings.data, state.settings.updatedAt);
  setCursor(state.cursor);
  migrateEventChecklists();
  notifySync();
  nativeDataChanged();
}

async function fetchState(): Promise<ServerState> {
  const res = await apiFetch('/api/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(translate("State fetch failed (%1)", res.status));
  return res.json() as Promise<ServerState>;
}

let syncQueue: Promise<unknown> = Promise.resolve();

function enqueueSync<T>(run: (sessionIsCurrent: () => boolean) => Promise<T>): Promise<T | undefined> {
  const token = getToken();
  const sessionIsCurrent = () => token !== null && token === getToken();
  const next = syncQueue.then(() => sessionIsCurrent() ? run(sessionIsCurrent) : undefined);
  syncQueue = next.catch(() => undefined);
  return next;
}

/** Recover local data by pushing pending edits and reading a fresh snapshot. */
export function forceSync(): Promise<void> {
  return enqueueSync(reconcileWithServer);
}

async function reconcileWithServer(sessionIsCurrent: () => boolean): Promise<void> {
  await runCycle(sessionIsCurrent, true);
  if (!sessionIsCurrent()) return;
  const state = await fetchState();
  if (sessionIsCurrent()) applyState(state);
}

/** Import pre-account data only on first sync with a fresh account. */
export function initialSync(): Promise<void> {
  return enqueueSync(async (sessionIsCurrent) => {
    if (getCursor() === 0 && hasLocalData()) {
      const state = await fetchState();
      if (!sessionIsCurrent()) return;
      if (state.empty && state.cursor === 0 && state.tombstones.length === 0) {
        const res = await apiFetch('/api/import', {
          method: 'POST',
          body: JSON.stringify(collectFullDirty()),
        });
        if (!res.ok && res.status !== 409) throw new Error(translate("Import failed (%1)", res.status));
      }
    }
    await reconcileWithServer(sessionIsCurrent);
  });
}

/** One push/pull cycle against the cursor. */
let queuedDelta: Promise<boolean | undefined> | undefined;

export function syncOnce(): Promise<boolean | undefined> {
  if (!getToken()) return Promise.resolve(false);
  if (!queuedDelta) {
    const next = enqueueSync((sessionIsCurrent) => {
      queuedDelta = undefined;
      return runCycle(sessionIsCurrent);
    });
    const queued = next.finally(() => {
      if (queuedDelta === queued) queuedDelta = undefined;
    });
    queuedDelta = queued;
  }
  return queuedDelta;
}

async function runCycle(sessionIsCurrent: () => boolean, snapshotFollows = false): Promise<boolean> {
  if (!sessionIsCurrent()) return false;
  const settingsRev = getSettingsRevision();
  const { ids, dirty } = collectDirty();
  const hasDirty =
    dirty.subjects.length > 0 || dirty.events.length > 0 || dirty.todos.length > 0 ||
    dirty.eventEdits.length > 0 || dirty.dayNotes.length > 0 || dirty.dayTasks.length > 0 || dirty.tombstones.length > 0 || dirty.settings !== undefined;
  if (snapshotFollows && !hasDirty) return false;
  let cursor = getCursor();
  let guard = 0;
  let changed = false;

  // Loop while the server reports more pages (large accounts).
  for (;;) {
    const res = await apiFetch('/api/sync', {
      method: 'POST',
      body: JSON.stringify({ cursor, dirty: guard === 0 ? dirty : undefined }),
    });
    if (!res.ok) throw new Error(translate("Sync failed (%1)", res.status));
    const data = await res.json();
    if (!sessionIsCurrent()) return false;
    if (snapshotFollows) break;
    cursor = Number(data.cursor) || 0;
    const pending = takeDirtySnapshot();
    for (const change of (data.changes || []) as ServerChange[]) {
      const entity = change.entity as SyncEntity;
      if (pending[entity]?.includes(change.key) &&
          !isDirtySnapshotCurrent(ids, pending, entity, change.key)) continue;
      changed = applyChange(change) || changed;
    }
    setCursor(cursor);
    guard++;
    if (!data.hasMore || guard > 10) break;
  }
  if (hasDirty) {
    clearDirtySnapshot(ids);
    if (dirty.settings !== undefined && settingsRev === getSettingsRevision()) clearSettingsDirty();
  }
  if (snapshotFollows) return false;
  // Migrations create new pending edits only after the pushed revisions are cleared.
  changed = migrateEventChecklists() || changed;
  if (changed) notifySync();
  // The server now has every local edit: the Android app's widgets and alarms
  // can refetch.
  if (changed || hasDirty) nativeDataChanged();
  return changed;
}
