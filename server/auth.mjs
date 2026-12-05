import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days
/** A session's expiry slides forward at most this often (one write per hour, not per request). */
const TOUCH_INTERVAL_MS = 3600 * 1000;

export const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
export const MIN_PASSWORD_LEN = 8;
export const MAX_PASSWORD_LEN = 1024;

// Hashing runs on the libuv thread pool so a login never stalls other requests.
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

export async function verifyPassword(password, saltHex, hashHex) {
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scryptAsync(password, salt, expected.length, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** A fixed hash to verify against when the username is unknown, so both failures take as long. */
let dummy;
export async function verifyAgainstNothing(password) {
  dummy ??= await hashPassword(randomBytes(16).toString('hex'));
  await verifyPassword(password, dummy.salt, dummy.hash);
  return false;
}

function tokenHash(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** The public id of a session: a prefix of its token hash, safe to show its owner. */
export function sessionId(token) {
  return tokenHash(token).slice(0, 16);
}

export function createSessionToken(db, userId, userAgent = null) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen, user_agent) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(tokenHash(token), userId, now + SESSION_TTL_MS, now, now, userAgent ? String(userAgent).slice(0, 200) : null);
  return token;
}

export function lookupSession(db, token) {
  if (!token) return null;
  const row = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash(token));
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
    return null;
  }
  return row.user_id;
}

export function deleteSession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/** Slide the expiry forward, writing only when the last write is over an hour old. */
export function touchSession(db, token, now = Date.now()) {
  if (!token) return;
  db.prepare(
    'UPDATE sessions SET expires_at = ?, last_seen = ? WHERE token_hash = ? AND (last_seen IS NULL OR last_seen < ?)'
  ).run(now + SESSION_TTL_MS, now, tokenHash(token), now - TOUCH_INTERVAL_MS);
}

/** The account's signed-in devices, newest activity first. */
export function listSessions(db, userId, currentToken) {
  const current = currentToken ? tokenHash(currentToken) : '';
  return db
    .prepare('SELECT token_hash, created_at, last_seen, user_agent, expires_at FROM sessions WHERE user_id = ? AND expires_at >= ? ORDER BY last_seen DESC')
    .all(userId, Date.now())
    .map((row) => ({
      id: row.token_hash.slice(0, 16),
      current: row.token_hash === current,
      createdAt: row.created_at ?? null,
      lastSeen: row.last_seen ?? null,
      userAgent: row.user_agent ?? null,
      expiresAt: row.expires_at,
    }));
}

/** Revoke one session by its public id. Returns whether one was removed. */
export function revokeSession(db, userId, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return false;
  return db.prepare("DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?").run(userId, id).changes > 0;
}

/** Revoke every session of the account except `keepToken`'s. Returns the number removed. */
export function revokeOtherSessions(db, userId, keepToken) {
  return db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, keepToken ? tokenHash(keepToken) : '').changes;
}

export function cleanupExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

export function bearerToken(req) {
  const h = req.headers?.authorization || '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

/** Loopback and private-network peers: where a reverse proxy in front of CDMM connects from. */
function isProxyAddress(address) {
  const ip = String(address || '').replace(/^::ffff:/, '');
  if (!isIP(ip)) return false;
  return ip === '::1' || /^127\./.test(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip);
}

/**
 * The client's address for rate limiting. X-Forwarded-For is only believed
 * when the connection comes from a proxy on this host or its private network,
 * and then only its rightmost entry: the one that proxy appended itself.
 * Entries further left were supplied by the client and can say anything.
 * TRUST_PROXY=0 ignores the header entirely; TRUST_PROXY=1 always uses it.
 */
export function clientIp(req, trust = process.env.TRUST_PROXY) {
  const peer = req.socket?.remoteAddress || 'unknown';
  const fwd = req.headers?.['x-forwarded-for'];
  const believe = trust === '1' || (trust !== '0' && isProxyAddress(peer));
  if (believe && typeof fwd === 'string' && fwd) {
    const last = fwd.split(',').map((part) => part.trim()).filter(Boolean).at(-1);
    if (last) return last;
  }
  return peer;
}

/** Simple in-memory per-key rate limiter. Expired entries are swept so memory stays bounded. */
export function rateLimit({ windowMs, max, maxKeys = 50_000 }) {
  const hits = new Map();
  let nextSweep = Date.now() + windowMs;
  return (key) => {
    const now = Date.now();
    if (now >= nextSweep || hits.size >= maxKeys) {
      for (const [k, rec] of hits) if (rec.reset < now) hits.delete(k);
      nextSweep = now + windowMs;
      // Still full of live entries: refuse new keys rather than grow without bound.
      if (hits.size >= maxKeys && !hits.has(key)) return false;
    }
    const rec = hits.get(key);
    if (!rec || rec.reset < now) {
      hits.set(key, { n: 1, reset: now + windowMs });
      return true;
    }
    rec.n++;
    return rec.n <= max;
  };
}
