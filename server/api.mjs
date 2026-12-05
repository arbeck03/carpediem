import { assistantConfirmation, executeAssistantCommand, getAssistantHistory, interpretAssistantCommand } from './assistant.mjs';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import geminiVoices from './gemini-voices.json' with { type: 'json' };
import { focusCommand } from './focus.mjs';
import {
  userHasData, getState, importSnapshot, applyChanges, getChanges, getCursor,
} from './db.mjs';
import {
  USERNAME_RE, MIN_PASSWORD_LEN, MAX_PASSWORD_LEN, hashPassword, verifyPassword, verifyAgainstNothing,
  createSessionToken, lookupSession, deleteSession, touchSession, bearerToken, rateLimit, clientIp,
  listSessions, revokeSession, revokeOtherSessions,
} from './auth.mjs';
import { exportIcs, exportJson, importPayload } from './export.mjs';
import { vapidPublicKey, pushToUser } from './push.mjs';
import { getGlance, setTodoDone, startPairing, confirmPairing, pollPairing } from './glance.mjs';

const MAX_BODY = 5 * 1024 * 1024; // 5 MB

const loginLimiter = rateLimit({ windowMs: 60_000, max: 10 });
// Per account, so guesses spread over many addresses still hit a ceiling.
const accountLimiter = rateLimit({ windowMs: 15 * 60_000, max: 20 });
const registerLimiter = rateLimit({ windowMs: 3600_000, max: 20 });
const assistantLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const transcriptionLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const speechLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const speechCache = new Map();
const speechCacheTtl = 5 * 60_000;
const pairLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const pairPollLimiter = rateLimit({ windowMs: 60_000, max: 60 });
const exportLimiter = rateLimit({ windowMs: 60_000, max: 10 });
/** The assistant's prompts and parsers are Russian; transcription follows them. */
const ASSISTANT_LANGUAGE = process.env.CDMM_ASSISTANT_LANGUAGE || 'ru';

async function synthesizeSpeech({ model, voice, input, responseFormat, signal }) {
  const audio = await fetch('https://openrouter.ai/api/v1/audio/speech', {
    method: 'POST', signal,
    headers: { Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, voice, input, response_format: responseFormat }),
  });
  const mediaType = audio.headers.get('content-type')?.split(';')[0];
  if (!audio.ok || (responseFormat === 'wav' ? mediaType !== 'audio/wav' : !mediaType?.startsWith('audio/'))) {
    await audio.body?.cancel();
    throw new Error(`Speech provider returned HTTP ${audio.status} (${mediaType})`);
  }
  const samples = Buffer.from(await audio.arrayBuffer());
  if (!samples.length) throw new Error('Empty speech response');
  if (responseFormat === 'mp3') return samples;

  return new Promise((resolve, reject) => {
    const encoder = execFile('ffmpeg', [
      '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0',
      '-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1',
    ], { encoding: 'buffer', signal, maxBuffer: 4 * 1024 * 1024 }, (error, mp3) => {
      if (error) reject(error);
      else resolve(mp3);
    });
    encoder.stdin.on('error', reject);
    encoder.stdin.end(samples);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      if (tooLarge) return; // drain the rest so the 413 can still be sent
      size += c.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        chunks.length = 0;
        reject({ status: 413, message: 'Body too large' });
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject({ status: 400, message: 'Invalid JSON' });
      }
    });
    req.on('error', reject);
  });
}

function validateUsername(username) {
  return typeof username === 'string' && USERNAME_RE.test(username.trim());
}

export async function handleApi(db, req, res, pathname) {
  if (!pathname.startsWith('/api/')) return false;
  const method = (req.method || 'GET').toUpperCase();

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, { ok: true }), true;
  }

  if (pathname === '/api/register' && method === 'POST') {
    if (!registerLimiter(clientIp(req))) return sendJson(res, 429, { error: 'Too many requests' }), true;
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!validateUsername(username)) return sendJson(res, 400, { error: 'Username must be 3-32 chars: letters, digits, _ or -' }), true;
    if (password.length < MIN_PASSWORD_LEN) return sendJson(res, 400, { error: `Password must be at least ${MIN_PASSWORD_LEN} characters` }), true;
    if (password.length > MAX_PASSWORD_LEN) return sendJson(res, 400, { error: 'Password is too long' }), true;
    if (db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username)) {
      return sendJson(res, 409, { error: 'Username is taken' }), true;
    }
    const { salt, hash } = await hashPassword(password);
    const id = randomUUID();
    try {
      db.prepare('INSERT INTO users (id, username, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id, username, hash, salt, Date.now()
      );
    } catch {
      // Taken by a concurrent registration while the password was hashing.
      return sendJson(res, 409, { error: 'Username is taken' }), true;
    }
    const token = createSessionToken(db, id, req.headers['user-agent']);
    return sendJson(res, 201, { token, username }), true;
  }

  if (pathname === '/api/login' && method === 'POST') {
    if (!loginLimiter(clientIp(req))) return sendJson(res, 429, { error: 'Too many requests' }), true;
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length > MAX_PASSWORD_LEN) return sendJson(res, 401, { error: 'Invalid username or password' }), true;
    if (!accountLimiter(`login:${username.toLowerCase()}`)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    const user = username ? db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username) : null;
    // An unknown name still pays for one scrypt, so timing doesn't reveal which names exist.
    const ok = user ? await verifyPassword(password, user.salt, user.pass_hash) : await verifyAgainstNothing(password);
    if (!ok) {
      return sendJson(res, 401, { error: 'Invalid username or password' }), true;
    }
    const token = createSessionToken(db, user.id, req.headers['user-agent']);
    return sendJson(res, 200, { token, username: user.username }), true;
  }

  // Watch pairing: the watch has no account yet, so these two are open.
  if (pathname === '/api/pair/start' && method === 'POST') {
    if (!pairLimiter(clientIp(req))) return sendJson(res, 429, { error: 'Too many requests' }), true;
    const pairing = startPairing();
    if (!pairing) return sendJson(res, 503, { error: 'Too many pending pairings, try again shortly' }), true;
    return sendJson(res, 200, pairing), true;
  }

  if (pathname === '/api/pair/poll' && method === 'POST') {
    if (!pairPollLimiter(clientIp(req))) return sendJson(res, 429, { error: 'Too many requests' }), true;
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const result = pollPairing(typeof body.pairId === 'string' ? body.pairId : '');
    if (result === 'expired') return sendJson(res, 410, { error: 'Code expired' }), true;
    if (result === 'pending') return sendJson(res, 202, { pending: true }), true;
    return sendJson(res, 200, result), true;
  }

  // ---- authenticated routes ----
  const userId = lookupSession(db, bearerToken(req));
  if (!userId) return sendJson(res, 401, { error: 'Unauthorized' }), true;
  touchSession(db, bearerToken(req));

  if (pathname === '/api/logout' && method === 'POST') {
    // A signed-out device must stop getting this account's reminders.
    let body = {};
    try { body = await readBody(req); } catch { /* logout regardless */ }
    if (typeof body.pushEndpoint === 'string') {
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(body.pushEndpoint, userId);
    }
    deleteSession(db, bearerToken(req));
    return sendJson(res, 200, { ok: true }), true;
  }

  if (pathname === '/api/me' && method === 'GET') {
    const user = db.prepare('SELECT username, created_at FROM users WHERE id = ?').get(userId);
    return sendJson(res, 200, { username: user.username, createdAt: user.created_at }), true;
  }

  if (pathname === '/api/state' && method === 'GET') {
    return sendJson(res, 200, getState(db, userId)), true;
  }

  if (pathname === '/api/import' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    try {
      importSnapshot(db, userId, importPayload(body));
      return sendJson(res, 200, { ok: true, cursor: getCursor(db, userId) }), true;
    } catch (e) {
      return sendJson(res, e.status || 500, { error: e.message || 'Import failed' }), true;
    }
  }

  if (pathname === '/api/sync' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const cursor = Number(body?.cursor) || 0;
    let forced = [];
    try {
      if (body?.dirty) forced = applyChanges(db, userId, body.dirty).forced || [];
    } catch (e) {
      return sendJson(res, 400, { error: e.message || 'Bad changes' }), true;
    }
    const out = getChanges(db, userId, cursor);
    if (forced.length > 0) {
      // Records where the sender lost LWW: converge the sender immediately.
      const forcedKeys = new Set(forced.map((change) => `${change.entity}:${change.key}`));
      out.changes = out.changes.filter((change) => !forcedKeys.has(`${change.entity}:${change.key}`));
      out.changes.push(...forced);
    }
    return sendJson(res, 200, out), true;
  }

  if (pathname === '/api/assistant/transcribe' && method === 'POST') {
    if (!transcriptionLimiter(userId)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    try {
      const { pcm } = await readBody(req);
      if (typeof pcm !== 'string' || pcm.length > 640000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(pcm)) {
        return sendJson(res, 400, { error: 'Invalid recording' }), true;
      }
      const samples = Buffer.from(pcm, 'base64');
      if (!samples.length || samples.length % 2 || samples.toString('base64') !== pcm) {
        return sendJson(res, 400, { error: 'Invalid recording' }), true;
      }
      // PCM16, mono, 16 kHz. Construct the header here to enforce the duration limit.
      const wav = Buffer.alloc(44 + samples.length);
      wav.write('RIFF');
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(16000, 24);
      wav.writeUInt32LE(32000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write('data', 36);
      wav.writeUInt32LE(samples.length, 40);
      samples.copy(wav, 44);
      const transcribe = model => fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
        method: 'POST', signal: AbortSignal.timeout(12000),
        headers: { Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, language: ASSISTANT_LANGUAGE,
          input_audio: { data: wav.toString('base64'), format: 'wav' } }),
      });
      let upstream = await transcribe('microsoft/mai-transcribe-2');
      if (upstream.status === 429 || upstream.status >= 500) {
        await upstream.body?.cancel();
        upstream = await transcribe('elevenlabs/scribe-v2');
      }
      if (!upstream.ok) throw Error();
      const { text } = await upstream.json();
      if (typeof text !== 'string' || text.length > 1000) throw Error();
      return sendJson(res, 200, { text: text.trim() }), true;
    } catch (error) {
      return sendJson(res, error.status || 503, { error: 'Распознавание записи недоступно' }), true;
    }
  }

  if (pathname === '/api/assistant/speech' && method === 'POST') {
    if (!speechLimiter(userId)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    try {
      const { id } = await readBody(req);
      const row = typeof id === 'string' && db.prepare('SELECT result FROM assistant_requests WHERE user_id = ? AND id = ?').get(userId, id);
      if (!row) return sendJson(res, 404, { error: 'Ответ не найден' }), true;
      const reply = JSON.parse(row.result);
      const items = reply.list?.items;
      const shown = items?.slice(0, 3) ?? [];
      const remaining = (items?.length ?? 0) - shown.length + (reply.list?.remaining ?? 0);
      const parts = shown.length ? [
        reply.list.title, ...shown.map(item => item.text),
        ...(remaining ? ['Ещё ' + remaining + ' на экране'] : []),
      ] : [reply.message];
      const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      const minuteForm = new Intl.PluralRules('ru');
      const narration = parts.join('. ').replace(/в TODO/g, 'в списке задач').replace(/TODO/g, 'туду')
        .replace(/ · /g, ', ')
        .replace(/\b\d{4}-\d{2}-\d{2}\b/g, value => {
          const date = new Date(value + 'T12:00Z');
          return Number.isFinite(+date) ? dateFormat.format(date).replace(/ г\.$/, ' года') : value;
        })
        .replace(/(\d+) мин(?![а-яё])/giu, (_, n) => n + ' ' + ({ one: 'минута', few: 'минуты' }[minuteForm.select(+n)] ?? 'минут'));
      const settings = db.prepare('SELECT data FROM settings WHERE user_id = ?').get(userId);
      const selected = settings && JSON.parse(settings.data)?.assistantVoice;
      const voice = geminiVoices.includes(selected) ? selected : process.env.CDMM_GEMINI_VOICE || 'Kore';
      const input = narration.length > 300
        ? narration.slice(0, 275).replace(/\s+\S*$/, '').trimEnd() + '. Продолжение на экране.' : narration;
      const cacheKey = JSON.stringify([userId, voice, input]);
      let cached = speechCache.get(cacheKey);
      if (!cached || cached.expires <= Date.now()) {
        const mp3 = await synthesizeSpeech({
          model: 'google/gemini-3.8-flash-lite-tts',
          voice, input, responseFormat: 'wav',
          signal: AbortSignal.timeout(5500),
        });
        cached = { mp3: mp3.toString('base64'), expires: Date.now() + speechCacheTtl };
        speechCache.delete(cacheKey);
        speechCache.set(cacheKey, cached);
        if (speechCache.size > 64) speechCache.delete(speechCache.keys().next().value);
      }
      return sendJson(res, 200, { mp3: cached.mp3 }), true;
    } catch {
      return sendJson(res, 503, { error: 'Озвучка временно недоступна' }), true;
    }
  }

  if (['/api/assistant/preview', '/api/assistant/command'].includes(pathname) && method === 'POST') {
    if (!assistantLimiter(userId)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    try {
      const body = await readBody(req);
      if (pathname.endsWith('/preview')) {
        return sendJson(res, 200, await interpretAssistantCommand(body)), true;
      }
      if (typeof body?.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id)) {
        return sendJson(res, 400, { error: 'Expected a request UUID' }), true;
      }
      if (typeof body.timeZone !== 'string' || !body.timeZone || body.timeZone.length > 100) {
        return sendJson(res, 400, { error: 'Expected an IANA time zone' }), true;
      }
      const cached = db.prepare('SELECT 1 FROM assistant_requests WHERE user_id = ? AND id = ?').get(userId, body.id);
      const command = cached ? null : assistantConfirmation(body.text) ?? await interpretAssistantCommand(body, {
        history: typeof body.timeZone === 'string' ? getAssistantHistory(db, userId, body.timeZone) : [],
      });
      const result = executeAssistantCommand(db, userId, command, body.timeZone ?? null, body.id, body.text ?? null);
      return sendJson(res, 200, result), true;
    } catch (e) {
      return sendJson(res, e.status || 500, { error: e.status ? e.message : 'Assistant preview failed' }), true;
    }
  }

  if (pathname === '/api/glance' && method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    return sendJson(res, 200, getGlance(db, userId, Date.now(), params.get('day'), params.get('timeZone'))), true;
  }

  if (pathname === '/api/focus' && method === 'POST') {
    let body;
    try {
      body = await readBody(req);
      return sendJson(res, 200, focusCommand(db, userId, body)), true;
    } catch (e) {
      return sendJson(res, e.status || 500, { error: e.status ? e.message : 'Could not save session' }), true;
    }
  }

  if (pathname === '/api/glance/todo' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    if (typeof body.id !== 'string') return sendJson(res, 400, { error: 'Missing id' }), true;
    if (!setTodoDone(db, userId, body.id, body.completed !== false)) return sendJson(res, 404, { error: 'No such task' }), true;
    // Answer for the caller's own day, as GET /api/glance does.
    const day = typeof body.day === 'string' ? body.day : null;
    const timeZone = typeof body.timeZone === 'string' ? body.timeZone : null;
    return sendJson(res, 200, getGlance(db, userId, Date.now(), day, timeZone)), true;
  }

  if (pathname === '/api/pair/confirm' && method === 'POST') {
    if (!pairLimiter(`confirm:${userId}`)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const code = typeof body.code === 'string' ? body.code.replace(/\D/g, '') : '';
    const user = db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
    if (code.length !== 6 || !confirmPairing(db, userId, user.username, code)) {
      return sendJson(res, 404, { error: 'Wrong or expired code' }), true;
    }
    return sendJson(res, 200, { ok: true }), true;
  }

  // ---- account ----

  if (pathname === '/api/sessions' && method === 'GET') {
    return sendJson(res, 200, { sessions: listSessions(db, userId, bearerToken(req)) }), true;
  }

  if (pathname === '/api/sessions/revoke' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    if (body.others === true) {
      return sendJson(res, 200, { ok: true, revoked: revokeOtherSessions(db, userId, bearerToken(req)) }), true;
    }
    if (!revokeSession(db, userId, body.id)) return sendJson(res, 404, { error: 'No such session' }), true;
    return sendJson(res, 200, { ok: true, revoked: 1 }), true;
  }

  if (pathname === '/api/password' && method === 'POST') {
    if (!accountLimiter(`password:${userId}`)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const next = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (next.length < MIN_PASSWORD_LEN) return sendJson(res, 400, { error: `Password must be at least ${MIN_PASSWORD_LEN} characters` }), true;
    if (next.length > MAX_PASSWORD_LEN) return sendJson(res, 400, { error: 'Password is too long' }), true;
    const user = db.prepare('SELECT salt, pass_hash FROM users WHERE id = ?').get(userId);
    if (current.length > MAX_PASSWORD_LEN || !(await verifyPassword(current, user.salt, user.pass_hash))) {
      return sendJson(res, 403, { error: 'Current password is wrong' }), true;
    }
    const { salt, hash } = await hashPassword(next);
    db.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?').run(hash, salt, userId);
    // Anyone holding an old session (a lost phone, a shared computer) is signed out.
    const revoked = revokeOtherSessions(db, userId, bearerToken(req));
    return sendJson(res, 200, { ok: true, revoked }), true;
  }

  if (pathname === '/api/account/delete' && method === 'POST') {
    if (!accountLimiter(`delete:${userId}`)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const password = typeof body.password === 'string' ? body.password : '';
    const user = db.prepare('SELECT salt, pass_hash FROM users WHERE id = ?').get(userId);
    if (password.length > MAX_PASSWORD_LEN || !(await verifyPassword(password, user.salt, user.pass_hash))) {
      return sendJson(res, 403, { error: 'Password is wrong' }), true;
    }
    // Every table except push_sent cascades from users.
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM push_sent WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return sendJson(res, 200, { ok: true }), true;
  }

  if ((pathname === '/api/export' || pathname === '/api/export.ics') && method === 'GET') {
    if (!exportLimiter(userId)) return sendJson(res, 429, { error: 'Too many requests' }), true;
    const day = new Date().toISOString().slice(0, 10);
    if (pathname.endsWith('.ics')) {
      res.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="cdmm-${day}.ics"`,
        'Cache-Control': 'no-store',
      });
      res.end(exportIcs(db, userId));
      return true;
    }
    const user = db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="cdmm-${day}.json"`,
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(exportJson(db, userId, user.username)));
    return true;
  }

  if (pathname === '/api/push/key' && method === 'GET') {
    const key = vapidPublicKey();
    if (!key) return sendJson(res, 503, { error: 'Push unavailable' }), true;
    return sendJson(res, 200, { key }), true;
  }

  if (pathname === '/api/push/subscribe' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    const sub = body?.subscription;
    const endpoint = sub?.endpoint;
    const p256dh = sub?.keys?.p256dh;
    const auth = sub?.keys?.auth;
    if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string') {
      return sendJson(res, 400, { error: 'Invalid subscription' }), true;
    }
    const tz = typeof body.tz === 'string' ? body.tz.slice(0, 64) : null;
    // The public site address (via Caddy) — used as the VAPID contact.
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.slice(0, 200) : null;
    // Upsert by endpoint: a device that changes account moves with it.
    db.prepare(`
      INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, tz, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, tz = excluded.tz, origin = excluded.origin
    `).run(endpoint, userId, p256dh, auth, tz, origin, Date.now());
    return sendJson(res, 200, { ok: true }), true;
  }

  if (pathname === '/api/push/unsubscribe' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message || 'Bad request' }), true; }
    if (typeof body.endpoint === 'string') {
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(body.endpoint, userId);
    }
    return sendJson(res, 200, { ok: true }), true;
  }

  if (pathname === '/api/push/test' && method === 'POST') {
    const result = await pushToUser(db, userId, {
      title: 'CDMM',
      body: 'Test reminder — push notifications work.',
      tag: 'cdmm-test',
      url: '/',
    });
    return sendJson(res, 200, result), true;
  }

  return sendJson(res, 404, { error: 'Not found' }), true;
}

export { userHasData };
