import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openDb, applyChanges, getState, importSnapshot, compactChangeLog, getChanges, backupDb } from './db.mjs';
import { clientIp, rateLimit } from './auth.mjs';
import { exportIcs } from './export.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-security-'));
  const db = openDb(dir);
  for (const id of ['alice', 'bob']) db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run(id, id, 'x', 'x', 0);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { db, dir };
}

test('the same record id in two accounts stays two records', (t) => {
  const { db } = fixture(t);
  applyChanges(db, 'alice', { todos: [{ id: 'same', title: 'Alice', updatedAt: 1 }], events: [{ id: 'e', title: 'A', start: 'x', end: 'y', updatedAt: 1 }] });
  applyChanges(db, 'bob', { todos: [{ id: 'same', title: 'Bob', updatedAt: 2 }], events: [{ id: 'e', title: 'B', start: 'x', end: 'y', updatedAt: 2 }] });
  assert.deepEqual(getState(db, 'alice').todos.map((x) => x.title), ['Alice']);
  assert.deepEqual(getState(db, 'bob').todos.map((x) => x.title), ['Bob']);
  assert.deepEqual(getState(db, 'alice').events.map((x) => x.title), ['A']);
  applyChanges(db, 'bob', { tombstones: [{ entity: 'todos', key: 'same', updatedAt: 3 }] });
  assert.deepEqual(getState(db, 'alice').todos.map((x) => x.title), ['Alice']);
});

test('importing another account\'s data creates a copy instead of overwriting it', (t) => {
  const { db } = fixture(t);
  applyChanges(db, 'alice', { subjects: [{ id: 's1', name: 'Math', updatedAt: 1 }] });
  importSnapshot(db, 'bob', { subjects: [{ id: 's1', name: 'Math (copy)', updatedAt: 1 }] });
  assert.equal(getState(db, 'alice').subjects[0].name, 'Math');
  assert.equal(getState(db, 'bob').subjects[0].name, 'Math (copy)');
});

test('a failing push leaves nothing half-applied', (t) => {
  const { db } = fixture(t);
  const poison = { id: 'bad', get title() { throw new Error('boom'); }, updatedAt: 1 };
  assert.throws(() => applyChanges(db, 'alice', { todos: [{ id: 'ok', title: 'fine', updatedAt: 1 }, poison] }));
  assert.equal(getState(db, 'alice').todos.length, 0);
});

test('old databases migrate to per-user keys without losing rows', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = new DatabaseSync(join(dir, 'cdmm.db'));
  old.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE todos (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', description TEXT,
      important INTEGER NOT NULL DEFAULT 0, urgent INTEGER NOT NULL DEFAULT 0, due_date TEXT, completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0);
    INSERT INTO users VALUES ('alice', 'alice', 'x', 'x', 0);
    INSERT INTO todos (id, user_id, title, updated_at) VALUES ('t1', 'alice', 'Old task', 5);
  `);
  old.close();
  const db = openDb(dir);
  t.after(() => db.close());
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.deepEqual(getState(db, 'alice').todos.map((x) => x.title), ['Old task']);
  const pk = db.prepare('PRAGMA table_info(todos)').all().filter((c) => c.pk).map((c) => c.name).sort();
  assert.deepEqual(pk, ['id', 'user_id']);
});

test('change-log compaction keeps the latest state reachable from any cursor', (t) => {
  const { db } = fixture(t);
  for (let i = 1; i <= 5; i++) applyChanges(db, 'alice', { todos: [{ id: 'a', title: `v${i}`, updatedAt: i }] });
  applyChanges(db, 'alice', { todos: [{ id: 'b', title: 'other', updatedAt: 1 }] });
  applyChanges(db, 'alice', { tombstones: [{ entity: 'todos', key: 'b', updatedAt: 2 }] });
  assert.equal(compactChangeLog(db), 5);
  for (const cursor of [0, 1, 3]) {
    const { changes } = getChanges(db, 'alice', cursor);
    assert.equal(changes.find((c) => c.key === 'a').payload.title, 'v5');
    assert.equal(changes.find((c) => c.key === 'b').deleted, true);
  }
});

test('backups are written and pruned', (t) => {
  const { db, dir } = fixture(t);
  for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) backupDb(db, dir, 2, new Date(day + 'T12:00Z'));
  assert.deepEqual(readdirSync(join(dir, 'backups')).sort(), ['cdmm-2026-01-02.db', 'cdmm-2026-01-03.db']);
});

test('X-Forwarded-For is only believed from a proxy, and only its own entry', () => {
  const req = (peer, fwd) => ({ socket: { remoteAddress: peer }, headers: fwd ? { 'x-forwarded-for': fwd } : {} });
  assert.equal(clientIp(req('203.0.113.9', '1.2.3.4'), undefined), '203.0.113.9');
  assert.equal(clientIp(req('127.0.0.1', 'spoofed, 198.51.100.7'), undefined), '198.51.100.7');
  assert.equal(clientIp(req('::ffff:172.18.0.3', '198.51.100.7'), undefined), '198.51.100.7');
  assert.equal(clientIp(req('127.0.0.1', '198.51.100.7'), '0'), '127.0.0.1');
});

test('the rate limiter forgets expired keys', async () => {
  const limit = rateLimit({ windowMs: 20, max: 1, maxKeys: 3 });
  assert.equal(limit('a'), true);
  assert.equal(limit('a'), false);
  limit('b'); limit('c');
  assert.equal(limit('d'), false); // full of live keys
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(limit('d'), true); // expired keys swept
});

test('iCalendar export escapes and folds text', (t) => {
  const { db } = fixture(t);
  applyChanges(db, 'alice', {
    subjects: [{ id: 's', name: 'Physics', updatedAt: 1 }],
    events: [{ id: 'e1', uid: 'u1@cdmm', subjectId: 's', title: 'Lab; part 1, ' + 'x'.repeat(100), description: '<p>Bring notes</p>', start: '2026-03-01T09:00:00.000Z', end: '2026-03-01T10:30:00.000Z', kind: 'plan', updatedAt: 1 }],
  });
  const ics = exportIcs(db, 'alice');
  assert.match(ics, /DTSTART:20260301T090000Z\r\n/);
  assert.match(ics, /SUMMARY:Lab\\; part 1\\, x+\r\n x+/);
  assert.match(ics, /DESCRIPTION:Bring notes\r\n/);
  assert.match(ics, /CATEGORIES:Physics,Planned\r\n/);
  assert.ok(ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
});

// ---- over HTTP ----

async function startServer(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cdmm-http-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [join(root, 'server.mjs')], {
    env: { ...process.env, PORT: String(port), API_PORT: '', HOST: '127.0.0.1', DATA_DIR: dir, BACKUP_KEEP: '0' },
    stdio: 'ignore',
  });
  t.after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  const call = async (path, { token, body, method } = {}) => {
    const res = await fetch(base + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { base, call, child };
}

test('a malformed URL gets 400 and the server keeps running', async (t) => {
  const { base, call } = await startServer(t);
  const bad = await fetch(base + '/%E0%A4%A');
  assert.equal(bad.status, 400);
  assert.equal((await call('/api/health')).status, 200);
});

test('responses carry security headers; API responses are not cached', async (t) => {
  const { call } = await startServer(t);
  const res = await call('/api/health');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('an oversized body gets a 413 answer', async (t) => {
  const { call } = await startServer(t);
  const res = await call('/api/login', { body: { username: 'x', password: 'y'.repeat(6 * 1024 * 1024) } });
  assert.equal(res.status, 413);
});

test('password change, session list and revocation, export and account deletion', async (t) => {
  const { call } = await startServer(t);
  const reg = await call('/api/register', { body: { username: 'carol', password: 'first-pass' } });
  assert.equal(reg.status, 201);
  const phone = (await call('/api/login', { body: { username: 'carol', password: 'first-pass' } })).json.token;
  const laptop = reg.json.token;

  const sessions = (await call('/api/sessions', { token: laptop })).json.sessions;
  assert.equal(sessions.length, 2);
  assert.equal(sessions.filter((s) => s.current).length, 1);
  const other = sessions.find((s) => !s.current);
  assert.equal((await call('/api/sessions/revoke', { token: laptop, body: { id: other.id } })).status, 200);
  assert.equal((await call('/api/me', { token: phone })).status, 401);

  const tablet = (await call('/api/login', { body: { username: 'carol', password: 'first-pass' } })).json.token;
  assert.equal((await call('/api/password', { token: laptop, body: { currentPassword: 'wrong-pass', newPassword: 'second-pass' } })).status, 403);
  const changed = await call('/api/password', { token: laptop, body: { currentPassword: 'first-pass', newPassword: 'second-pass' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.revoked, 1);
  assert.equal((await call('/api/me', { token: tablet })).status, 401);
  assert.equal((await call('/api/me', { token: laptop })).status, 200);
  assert.equal((await call('/api/login', { body: { username: 'carol', password: 'first-pass' } })).status, 401);

  await call('/api/sync', { token: laptop, body: { cursor: 0, dirty: { subjects: [{ id: 's', name: 'Math', updatedAt: 1 }] } } });
  const exported = await call('/api/export', { token: laptop });
  assert.equal(exported.json.format, 'cdmm-export');
  assert.equal(exported.json.subjects[0].name, 'Math');
  assert.match(exported.headers.get('content-disposition'), /attachment/);
  const ics = await call('/api/export.ics', { token: laptop });
  assert.match(ics.text, /^BEGIN:VCALENDAR/);

  // The export restores into a fresh account.
  const dave = (await call('/api/register', { body: { username: 'dave', password: 'dave-pass' } })).json.token;
  assert.equal((await call('/api/import', { token: dave, body: exported.json })).status, 200);
  assert.equal((await call('/api/state', { token: dave })).json.subjects[0].name, 'Math');

  assert.equal((await call('/api/account/delete', { token: laptop, body: { password: 'first-pass' } })).status, 403);
  assert.equal((await call('/api/account/delete', { token: laptop, body: { password: 'second-pass' } })).status, 200);
  assert.equal((await call('/api/me', { token: laptop })).status, 401);
  assert.equal((await call('/api/login', { body: { username: 'carol', password: 'second-pass' } })).status, 401);
  assert.equal((await call('/api/state', { token: dave })).json.subjects[0].name, 'Math');
});
