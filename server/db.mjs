import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Entity names as they travel on the wire (the client mirrors them).
const ENTITIES = ['subjects', 'events', 'todos', 'eventEdits', 'dayNotes', 'dayTasks'];

/** Wire entity name -> SQL table. Only the plan-stability log differs. */
const TABLE = {
  subjects: 'subjects',
  events: 'events',
  todos: 'todos',
  eventEdits: 'event_edits',
  dayNotes: 'day_notes',
  dayTasks: 'day_tasks',
};

/**
 * Upsert conflict target. Day notes and day checklists are keyed by calendar
 * date (the id is "YYYY-MM-DD"), which is shared by every account, so their
 * key is per user.
 */
const CONFLICT_TARGET = { day_notes: 'user_id, id', day_tasks: 'user_id, id' };

export function openDb(dir) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, 'cdmm.db'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS assistant_requests (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      text TEXT NOT NULL,
      zone TEXT NOT NULL,
      result TEXT NOT NULL,
      PRIMARY KEY (user_id, id)
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      pass_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS focus_commands (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      command_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, command_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      icon TEXT,
      progress REAL,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_subjects_user ON subjects(user_id);
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      uid TEXT NOT NULL DEFAULT '',
      subject_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      description TEXT,
      start TEXT NOT NULL DEFAULT '',
      end TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'real',
      recurrence_id TEXT,
      count_in_stats INTEGER NOT NULL DEFAULT 1,
      checklist TEXT,
      notify_before INTEGER,
      created_at TEXT,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id);
    CREATE TABLE IF NOT EXISTS event_edits (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL DEFAULT 0,
      from_start TEXT NOT NULL DEFAULT '',
      from_end TEXT NOT NULL DEFAULT '',
      to_start TEXT NOT NULL DEFAULT '',
      to_end TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      subject_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'real',
      count_in_stats INTEGER NOT NULL DEFAULT 1,
      deleted INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_event_edits_user ON event_edits(user_id);
    CREATE TABLE IF NOT EXISTS todos (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      description TEXT,
      important INTEGER NOT NULL DEFAULT 0,
      urgent INTEGER NOT NULL DEFAULT 0,
      auto_urgency_dismissed INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      due_has_time INTEGER NOT NULL DEFAULT 0,
      scheduled_date TEXT,
      progress REAL,
      est_minutes INTEGER,
      subject_id TEXT,
      completed_at TEXT,
      reminders TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_todos_user ON todos(user_id);
    CREATE TABLE IF NOT EXISTS day_notes (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS day_tasks (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tasks TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS tombstones (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entity TEXT NOT NULL,
      key TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, entity, key)
    );
    CREATE TABLE IF NOT EXISTS settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS change_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entity TEXT NOT NULL,
      key TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      payload TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_changelog_user_seq ON change_log(user_id, seq);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      tz TEXT,
      origin TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
    CREATE TABLE IF NOT EXISTS push_sent (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (user_id, key)
    );
  `);
  // Migration for DBs created before recurrence support: no-op when present.
  try {
    db.exec('ALTER TABLE events ADD COLUMN recurrence_id TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for custom event colors.
  try {
    db.exec('ALTER TABLE events ADD COLUMN color TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for the "count in stats" event flag (default: counted).
  try {
    db.exec('ALTER TABLE events ADD COLUMN count_in_stats INTEGER NOT NULL DEFAULT 1');
  } catch {
    // column already exists — ignore
  }
  // Migration for the todo estimated-duration field (NULL = not estimated).
  try {
    db.exec('ALTER TABLE todos ADD COLUMN est_minutes INTEGER');
  } catch {
    // column already exists — ignore
  }
  // Migration for per-event checklist tasks (JSON array, NULL = none).
  try {
    db.exec('ALTER TABLE events ADD COLUMN checklist TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for event reminders (minutes before start, NULL = off).
  try {
    db.exec('ALTER TABLE events ADD COLUMN notify_before INTEGER');
  } catch {
    // column already exists — ignore
  }
  // Migration for extra event reminders (JSON array of leads, NULL = none).
  try {
    db.exec('ALTER TABLE events ADD COLUMN notify_extra TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for todo reminder lists (JSON [{at, lead?}], NULL = none).
  try {
    db.exec('ALTER TABLE todos ADD COLUMN reminders TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for the event creation stamp (plan-stability grace period).
  try {
    db.exec('ALTER TABLE events ADD COLUMN created_at TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for the plan-stability log: the event's stats flag at the time
  // of the change, so excluded blocks can be filtered out later.
  try {
    db.exec('ALTER TABLE event_edits ADD COLUMN count_in_stats INTEGER NOT NULL DEFAULT 1');
  } catch {
    // column already exists — ignore
  }
  // Migration for deleted planned blocks (their length is the plan-stability
  // loss; without the marker the removal leaves nothing behind).
  try {
    db.exec('ALTER TABLE event_edits ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
  } catch {
    // column already exists — ignore
  }
  // Migration for the todo subject link (drives subject task statistics).
  try {
    db.exec('ALTER TABLE todos ADD COLUMN subject_id TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for the todo completion timestamp (deadline statistics).
  try {
    db.exec('ALTER TABLE todos ADD COLUMN completed_at TEXT');
  } catch {
    // column already exists — ignore
  }
  // Migration for todo due times (0 = date only, the time is a placeholder).
  try {
    db.exec('ALTER TABLE todos ADD COLUMN due_has_time INTEGER NOT NULL DEFAULT 0');
  } catch {
    // column already exists — ignore
  }
  // Migration for subject weekly goals (minutes per week, NULL = no goal).
  try {
    db.exec('ALTER TABLE subjects ADD COLUMN weekly_goal INTEGER');
  } catch {
    // column already exists — ignore
  }
  // Migration for the post-session focus rating (1-3, NULL = not rated).
  try {
    db.exec('ALTER TABLE events ADD COLUMN focus INTEGER');
  } catch {
    // column already exists — ignore
  }
  // Migration for the checklist/todo task a planned block was dragged from.
  try {
    db.exec('ALTER TABLE events ADD COLUMN task_id TEXT');
  } catch {
    // column already exists — ignore
  }
  const todoColumns = new Set(db.prepare('PRAGMA table_info(todos)').all().map(column => column.name));
  if (!todoColumns.has('scheduled_date')) db.exec('ALTER TABLE todos ADD COLUMN scheduled_date TEXT');
  if (!todoColumns.has('in_progress')) db.exec('ALTER TABLE todos ADD COLUMN in_progress INTEGER NOT NULL DEFAULT 0');
  if (!todoColumns.has('progress')) db.exec('ALTER TABLE todos ADD COLUMN progress REAL');
  if (!todoColumns.has('auto_urgency_dismissed')) {
    db.exec('ALTER TABLE todos ADD COLUMN auto_urgency_dismissed INTEGER NOT NULL DEFAULT 0');
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of db.prepare("SELECT * FROM day_tasks WHERE tasks != '[]' ORDER BY updated_at DESC, id DESC").iterate()) {
      migrateDayTasks(db, row.user_id, row.id, row.tasks, row.updated_at);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return db;
}

export function newId() {
  return randomUUID();
}

function logChange(db, userId, entity, key, deleted, payload, at) {
  db.prepare(
    'INSERT INTO change_log (user_id, entity, key, deleted, payload, at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, entity, key, deleted ? 1 : 0, payload ? JSON.stringify(payload) : null, at);
}

export function userHasData(db, userId) {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM subjects WHERE user_id = ?) +
         (SELECT COUNT(*) FROM events WHERE user_id = ?) +
         (SELECT COUNT(*) FROM todos WHERE user_id = ?) AS n`
    )
    .get(userId, userId, userId);
  return (row?.n ?? 0) > 0;
}

export function getState(db, userId) {
  const settingsRow = db.prepare('SELECT data, updated_at FROM settings WHERE user_id = ?').get(userId);
  let settings = null;
  if (settingsRow) {
    let data = {};
    try {
      data = JSON.parse(settingsRow.data);
    } catch {
      data = {};
    }
    settings = { data, updatedAt: settingsRow.updated_at };
  }
  return {
    empty: !userHasData(db, userId),
    subjects: db.prepare('SELECT * FROM subjects WHERE user_id = ?').all(userId).map((r) => rowToPayload('subjects', r)),
    events: db.prepare('SELECT * FROM events WHERE user_id = ?').all(userId).map((r) => rowToPayload('events', r)),
    todos: db.prepare('SELECT * FROM todos WHERE user_id = ?').all(userId).map((r) => rowToPayload('todos', r)),
    eventEdits: db.prepare('SELECT * FROM event_edits WHERE user_id = ?').all(userId).map((r) => rowToPayload('eventEdits', r)),
    dayNotes: db.prepare('SELECT * FROM day_notes WHERE user_id = ?').all(userId).map((r) => rowToPayload('dayNotes', r)),
    dayTasks: db.prepare('SELECT * FROM day_tasks WHERE user_id = ?').all(userId).map((r) => rowToPayload('dayTasks', r)),
    tombstones: db.prepare('SELECT entity, key, updated_at AS updatedAt FROM tombstones WHERE user_id = ?').all(userId),
    settings,
    cursor: db.prepare('SELECT COALESCE(MAX(seq), 0) AS c FROM change_log WHERE user_id = ?').get(userId).c,
  };
}

/** One-time bulk import for a fresh account. Throws {status} on conflict. */
export function importSnapshot(db, userId, data) {
  if (userHasData(db, userId)) {
    throw { status: 409, message: 'Account already has data' };
  }
  return applyChanges(db, userId, data || {});
}

function rowToPayload(entity, row) {
  if (entity === 'subjects') {
    return { id: row.id, name: row.name, color: row.color, icon: row.icon, progress: row.progress, weeklyGoalMinutes: row.weekly_goal == null ? undefined : row.weekly_goal, updatedAt: row.updated_at };
  }
  if (entity === 'dayNotes') {
    return { id: row.id, content: row.content, updatedAt: row.updated_at };
  }
  if (entity === 'dayTasks') {
    return { id: row.id, tasks: parseDayTasks(row.tasks), updatedAt: row.updated_at };
  }
  if (entity === 'eventEdits') {
    return {
      id: row.id, eventId: row.event_id, at: row.at,
      fromStart: row.from_start, fromEnd: row.from_end,
      toStart: row.to_start, toEnd: row.to_end,
      title: row.title, subjectId: row.subject_id,
      kind: row.kind === 'plan' ? 'plan' : 'real',
      countInStats: row.count_in_stats === 0 ? false : true,
      deleted: row.deleted === 1 ? true : undefined, updatedAt: row.updated_at,
    };
  }
  if (entity === 'events') {
    return { id: row.id, uid: row.uid, subjectId: row.subject_id, title: row.title, description: row.description, start: row.start, end: row.end, kind: row.kind, createdAt: row.created_at || undefined, recurrenceId: row.recurrence_id || undefined, color: row.color || undefined, countInStats: row.count_in_stats === 0 ? false : true, checklist: parseChecklist(row.checklist), notifyBefore: row.notify_before == null ? undefined : row.notify_before, notifyExtra: parseLeads(row.notify_extra), focus: row.focus == null ? undefined : row.focus, taskId: row.task_id || undefined, updatedAt: row.updated_at };
  }
  return {
    id: row.id, title: row.title, description: row.description ?? null,
    important: row.important === 1, urgent: row.urgent === 1,
    autoUrgencyDismissed: row.auto_urgency_dismissed === 1,
    dueDate: row.due_date ?? null,
    dueHasTime: row.due_has_time === 1 ? true : undefined,
    estMinutes: row.est_minutes == null ? undefined : row.est_minutes,
    subjectId: row.subject_id || '',
    scheduledDate: row.scheduled_date || null,
    progress: row.progress ?? undefined,
    completedAt: row.completed_at || undefined,
    reminders: parseReminders(row.reminders),
    inProgress: row.in_progress === 1,
    completed: row.completed === 1,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

const COLS = {
  subjects: ['name', 'color', 'icon', 'progress', 'weekly_goal'],
  events: ['uid', 'subject_id', 'title', 'description', 'start', 'end', 'kind', 'recurrence_id', 'color', 'count_in_stats', 'checklist', 'notify_before', 'notify_extra', 'created_at', 'focus', 'task_id'],
  todos: ['in_progress', 'title', 'description', 'important', 'urgent', 'auto_urgency_dismissed', 'due_date', 'due_has_time', 'scheduled_date', 'progress', 'est_minutes', 'subject_id', 'completed_at', 'reminders', 'completed', 'created_at'],
  dayNotes: ['content'],
  dayTasks: ['tasks'],
  eventEdits: ['event_id', 'at', 'from_start', 'from_end', 'to_start', 'to_end', 'title', 'subject_id', 'kind', 'count_in_stats', 'deleted'],
};

const FROM_CLIENT = {
  inProgress: 'in_progress',
  name: 'name', color: 'color', icon: 'icon', progress: 'progress', weeklyGoalMinutes: 'weekly_goal',
  focus: 'focus', taskId: 'task_id',
  uid: 'uid', subjectId: 'subject_id', title: 'title', description: 'description',
  start: 'start', end: 'end', kind: 'kind', recurrenceId: 'recurrence_id',
  countInStats: 'count_in_stats', checklist: 'checklist', notifyBefore: 'notify_before', notifyExtra: 'notify_extra', reminders: 'reminders',
  important: 'important', urgent: 'urgent', dueDate: 'due_date', dueHasTime: 'due_has_time', scheduledDate: 'scheduled_date', estMinutes: 'est_minutes',
  autoUrgencyDismissed: 'auto_urgency_dismissed',
  completedAt: 'completed_at', completed: 'completed',
  createdAt: 'created_at', updatedAt: 'updated_at',
  content: 'content', tasks: 'tasks', eventId: 'event_id', at: 'at', deleted: 'deleted',
  fromStart: 'from_start', fromEnd: 'from_end', toStart: 'to_start', toEnd: 'to_end',
};

/**
 * Checklist wire form is a JSON array; anything else (or an empty list)
 * reads back as "no tasks" so old records and cleared lists stay clean.
 */
export function parseLeads(value) {
  if (value == null || value === '') return undefined;
  try {
    const arr = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(arr)) return undefined;
    const leads = [...new Set(arr.map(Number).filter((n) => Number.isFinite(n) && n >= 0).map(Math.round))];
    return leads.length > 0 ? leads : undefined;
  } catch {
    return undefined;
  }
}

export function parseReminders(value) {
  if (value == null || value === '') return undefined;
  try {
    const arr = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(arr)) return undefined;
    const seen = new Set();
    const out = [];
    for (const r of arr) {
      const ms = r && typeof r.at === 'string' ? Date.parse(r.at) : NaN;
      if (!Number.isFinite(ms)) continue;
      const at = new Date(ms).toISOString();
      if (seen.has(at)) continue;
      seen.add(at);
      const lead = Number(r.lead);
      out.push(Number.isFinite(lead) && lead >= 0 ? { at, lead: Math.round(lead) } : { at });
    }
    return out.length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function parseChecklist(value) {
  if (value == null || value === '') return undefined;
  try {
    const arr = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(arr)) return undefined;
    const items = arr
      .filter((t) => t && typeof t === 'object')
      .map((t) => ({ id: String(t.id || ''), text: String(t.text ?? ''), done: t.done === true }))
      .filter((t) => t.id && t.text);
    return items.length > 0 ? items : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A day's checklist: JSON array of {id, text, done, subjectId, estMinutes?}. Always reads
 * back as an array; malformed entries are dropped.
 */
function parseDayTasks(value) {
  if (value == null || value === '') return [];
  try {
    const arr = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((t) => t && typeof t === 'object')
      .map((t) => ({
        id: String(t.id || ''),
        text: String(t.text ?? ''),
        done: t.done === true,
        ...(typeof t.progress === 'number' && Number.isFinite(t.progress)
          ? { progress: Math.max(0, Math.min(100, Math.round(t.progress))) } : {}),
        subjectId: typeof t.subjectId === 'string' ? t.subjectId : '',
        // Estimated minutes; dropped when absent or not a positive number.
        ...(Number(t.estMinutes) > 0 ? { estMinutes: Math.round(Number(t.estMinutes)) } : {}),
      }))
      .filter((t) => t.id && t.text);
  } catch {
    return [];
  }
}

// The old list stays readable for legacy clients. Existing Todos and their
// tombstones take precedence if the list arrives again.
function migrateDayTasks(db, userId, day, tasks, updatedAt) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const insert = db.prepare(`
    INSERT INTO todos (id, user_id, title, subject_id, scheduled_date, est_minutes, completed, progress, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM tombstones WHERE user_id = ? AND entity = 'todos' AND key = ?)
    ON CONFLICT(id) DO NOTHING
  `);
  const stamp = updatedAt || 1;
  for (const task of parseDayTasks(tasks)) {
    const row = {
      id: task.id, title: task.text, subject_id: task.subjectId, scheduled_date: day,
      est_minutes: task.estMinutes ?? null, completed: Number(task.done),
      progress: task.done ? 100 : Math.min(task.progress ?? 0, 99),
      created_at: new Date(stamp).toISOString(), updated_at: stamp,
    };
    const result = insert.run(row.id, userId, row.title, row.subject_id, row.scheduled_date,
      row.est_minutes, row.completed, row.progress, row.created_at, stamp, userId, row.id);
    if (result.changes) logChange(db, userId, 'todos', row.id, false, rowToPayload('todos', row), Date.now());
  }
}

/**
 * Apply client dirty records with last-write-wins on updated_at.
 * `dirty` = { subjects?: [...], events?: [...], todos?: [...], tombstones?: [{entity,key}], settings?: {data, updatedAt} }
 * tombstone entries remove the record and log a deletion.
 */
export function applyChanges(db, userId, dirty) {
  const now = Date.now();

  const forced = [];

  const fullRow = (entity, id) => {
    const row = db.prepare(`SELECT * FROM ${TABLE[entity]} WHERE id = ? AND user_id = ?`).get(id, userId);
    return row ? { entity, key: id, deleted: false, payload: rowToPayload(entity, row) } : null;
  };

  const upsert = (entity, rec) => {
    if (!rec || typeof rec.id !== 'string' || !rec.id) return;
    const ts = Number(rec.updatedAt) > 0 ? Number(rec.updatedAt) : now;
    const table = TABLE[entity];
    const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`).get(rec.id, userId);
    if (existing && existing.updated_at > ts) {
      // Server copy is newer — keep it and force it back to the sender,
      // otherwise the sender diverges permanently.
      const cur = fullRow(entity, rec.id);
      if (cur) forced.push(cur);
      return;
    }
    // Do not resurrect tombstoned records.
    const tomb = db.prepare('SELECT updated_at FROM tombstones WHERE user_id = ? AND entity = ? AND key = ?').get(userId, entity, rec.id);
    if (tomb && tomb.updated_at >= ts) {
      forced.push({ entity, key: rec.id, deleted: true, payload: null });
      return;
    }

    // Partial records are accepted: absent keys inherit the existing row
    // (an explicit null still clears a nullable column).
    const prev = existing || {};
    const colVals = {};
    for (const col of COLS[entity]) {
      const clientKey = Object.keys(FROM_CLIENT).find((k) => FROM_CLIENT[k] === col);
      let v = clientKey && Object.prototype.hasOwnProperty.call(rec, clientKey) ? rec[clientKey] : prev[col];
      if (col === 'in_progress' || col === 'important' || col === 'urgent' || col === 'completed' || col === 'due_has_time' || col === 'auto_urgency_dismissed') {
        v = v ? 1 : 0;
      } else if (col === 'at') {
        // Epoch column of the plan-stability log: never store a string.
        v = Number(v) || 0;
      } else if (col === 'scheduled_date') {
        v = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
      } else if (entity === 'todos' && col === 'progress') {
        if (rec.completed === true) v = 100;
        else if (rec.completed === false && !Object.hasOwn(rec, 'progress') && existing?.completed === 1) v = 0;
        else if (typeof v === 'number' && Number.isFinite(v)) v = Math.max(0, Math.min(99, Math.round(v)));
        else v = null;
      } else if (col === 'deleted') {
        // Flag column of the same log: 0/1, never a string.
        v = v ? 1 : 0;
      } else if (col === 'subject_id' && v === null) {
        // The subject link is optional and a client clears it by sending null.
        // Older databases created the column NOT NULL, so normalize instead of
        // failing the whole push over one nullable link.
        v = '';
      } else if (col === 'kind') {
        v = v === 'plan' ? 'plan' : 'real';
      } else if (col === 'count_in_stats') {
        if (v === undefined) v = prev[col] === undefined ? 1 : prev[col];
        else v = v ? 1 : 0;
      } else if (col === 'checklist') {
        // JSON array on the wire, TEXT in the column. Absent inherits the
        // stored value; an empty list (or explicit null) clears to NULL.
        if (v === undefined) v = prev[col] === undefined ? null : prev[col];
        else if (v === null) v = null;
        else if (Array.isArray(v)) v = v.length > 0 ? JSON.stringify(v) : null;
        else v = prev[col] === undefined ? null : prev[col];
      } else if (col === 'tasks') {
        // A day's checklist, JSON on the wire and in the column. Absent
        // inherits; anything else is normalized (an empty list is kept).
        if (v === undefined) v = prev[col] === undefined ? '[]' : prev[col];
        else v = JSON.stringify(parseDayTasks(v));
      } else if (col === 'weekly_goal') {
        // Whole minutes per week; null/absent-on-new/garbage = no goal.
        const n = v == null || v === '' ? NaN : Number(v);
        v = Number.isFinite(n) && n > 0 ? Math.round(n) : null;
      } else if (col === 'focus') {
        // Focus rating 1-3; anything else (null included) = not rated.
        const n = Number(v);
        v = n === 1 || n === 2 || n === 3 ? n : null;
      } else if (col === 'task_id') {
        v = typeof v === 'string' && v ? v : null;
      } else if (col === 'notify_before') {
        // Reminder lead in whole minutes; null/absent-on-new/garbage = off.
        const n = v == null || v === '' ? NaN : Number(v);
        v = Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
      } else if (col === 'notify_extra' || col === 'reminders') {
        // JSON arrays on the wire, TEXT in the column. Absent inherits; an
        // empty list, null or garbage clears to NULL.
        if (v === undefined) v = prev[col] === undefined ? null : prev[col];
        else {
          const list = col === 'notify_extra' ? parseLeads(v) : parseReminders(v);
          v = list ? JSON.stringify(list) : null;
        }
      } else if (v === undefined) {
        // Absent on a NEW record: nullable columns stay NULL so a later
        // partial update that omits them does not invent a value.
        v = col === 'description' || col === 'icon' || col === 'due_date' || col === 'est_minutes' || col === 'completed_at' ? null : '';
      }
      colVals[col] = v;
    }
    const cols = ['id', 'user_id', ...COLS[entity], 'updated_at'];
    const params = [rec.id, userId, ...COLS[entity].map((c) => colVals[c]), ts];
    const updates = [...COLS[entity].map((c) => `${c} = excluded.${c}`), 'updated_at = excluded.updated_at'];
    db.prepare(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
       ON CONFLICT(${CONFLICT_TARGET[table] || 'id'}) DO UPDATE SET ${updates.join(', ')}`
    ).run(...params);
    if (tomb) {
      db.prepare('DELETE FROM tombstones WHERE user_id = ? AND entity = ? AND key = ?').run(userId, entity, rec.id);
    }
    logChange(
      db, userId, entity, rec.id, false,
      rowToPayload(entity, { id: rec.id, ...colVals, updated_at: ts }), now
    );
    if (entity === 'dayTasks') migrateDayTasks(db, userId, rec.id, colVals.tasks, ts);
  };

  for (const entity of ENTITIES) {
    const list = dirty?.[entity];
    if (Array.isArray(list)) for (const rec of list) upsert(entity, rec);
  }

  for (const t of dirty?.tombstones || []) {
    if (!t || !t.entity || !t.key) continue;
    const entity = String(t.entity);
    if (!ENTITIES.includes(entity)) continue;
    const ts = Number(t.updatedAt) > 0 ? Number(t.updatedAt) : now;
    const table = TABLE[entity];
    const record = db.prepare(`SELECT updated_at FROM ${table} WHERE id = ? AND user_id = ?`).get(t.key, userId);
    if (record && record.updated_at > ts) {
      // The record was edited elsewhere after this deletion — keep it and
      // force it back to the sender so it does not diverge.
      const cur = fullRow(entity, t.key);
      if (cur) forced.push(cur);
      continue;
    }
    const prevTomb = db.prepare('SELECT updated_at FROM tombstones WHERE user_id = ? AND entity = ? AND key = ?').get(userId, entity, t.key);
    db.prepare(
      `INSERT INTO tombstones (user_id, entity, key, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, entity, key) DO UPDATE SET updated_at = MAX(updated_at, excluded.updated_at)`
    ).run(userId, entity, t.key, ts);
    if (record) {
      db.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).run(t.key, userId);
    }
    // Log the deletion only when it is new information; re-pushed
    // tombstones (every sync sends the full local list) must not spam the log.
    if (!prevTomb || prevTomb.updated_at < ts) {
      logChange(db, userId, entity, t.key, true, null, now);
    }
  }

  if (dirty?.settings && typeof dirty.settings.data !== 'undefined') {
    const ts = Number(dirty.settings.updatedAt) > 0 ? Number(dirty.settings.updatedAt) : now;
    const parse = (d) => {
      if (typeof d !== 'string') return d && typeof d === 'object' ? d : {};
      try { return JSON.parse(d) || {}; } catch { return {}; }
    };
    const incoming = parse(dirty.settings.data);
    const existing = db.prepare('SELECT data, updated_at FROM settings WHERE user_id = ?').get(userId);
    // Merge per field, like the client: the live session has its own clock
    // (`activeSessionAt`), so a theme change from a device with a stale session
    // can't undo a session another device just ended, and a device whose clock
    // runs behind can't have its Finish dropped by the record-level stamp.
    const current = existing ? parse(existing.data) : null;
    const merged = { ...(current || {}), ...incoming };
    let mergedTs = ts;
    if (current) {
      const curAt = Number(current.activeSessionAt) || 0;
      const inAt = Number(incoming.activeSessionAt) || 0;
      if (curAt > inAt) {
        merged.activeSession = current.activeSession ?? null;
        merged.activeSessionAt = curAt;
      }
      if ((Number(current.assistantVoiceAt) || 0) > (Number(incoming.assistantVoiceAt) || 0)) {
        merged.assistantVoice = current.assistantVoice;
        merged.assistantVoiceAt = current.assistantVoiceAt;
      }
      // Phone/watch signal choices carry their own clock too.
      if ((Number(current.signalsAt) || 0) > (Number(incoming.signalsAt) || 0)) {
        merged.signals = current.signals;
        merged.signalsAt = current.signalsAt;
      }
      if (existing.updated_at > ts) {
        merged.theme = current.theme ?? merged.theme;
        mergedTs = existing.updated_at;
      }
    }
    const mergedJson = JSON.stringify(merged);
    if (!existing || existing.data !== mergedJson || existing.updated_at !== mergedTs) {
      db.prepare(
        `INSERT INTO settings (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
      ).run(userId, mergedJson, mergedTs);
      logChange(db, userId, 'settings', 'settings', false, { data: merged, updatedAt: mergedTs }, now);
    }
  }

  return { ok: true, forced };
}

/** All change_log rows with seq > cursor (ascending, capped). */
export function getChanges(db, userId, cursor, limit = 1000) {
  const rows = db
    .prepare('SELECT seq, entity, key, deleted, payload FROM change_log WHERE user_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
    .all(userId, Number(cursor) || 0, limit);
  const last = db.prepare('SELECT COALESCE(MAX(seq), 0) AS c FROM change_log WHERE user_id = ?').get(userId).c;
  const pageEnd = rows.at(-1)?.seq ?? last;
  return {
    cursor: pageEnd,
    hasMore: pageEnd < last,
    changes: rows.map((r) => ({
      entity: r.entity,
      key: r.key,
      deleted: r.deleted === 1,
      payload: r.payload ? JSON.parse(r.payload) : null,
    })),
  };
}

export function getCursor(db, userId) {
  return db.prepare('SELECT COALESCE(MAX(seq), 0) AS c FROM change_log WHERE user_id = ?').get(userId).c;
}
