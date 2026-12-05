// Account data export: a JSON snapshot that /api/import accepts on a fresh
// account, and an iCalendar file of calendar blocks for other calendar apps.

import { getState } from './db.mjs';

export const EXPORT_FORMAT = 'cdmm-export';
export const EXPORT_VERSION = 1;

/**
 * Everything the account owns, in the same shape the sync engine pushes, so
 * importing it into an empty account is an ordinary `importSnapshot`.
 */
export function exportJson(db, userId, username, now = new Date()) {
  const { empty: _empty, cursor: _cursor, tombstones: _tombstones, ...state } = getState(db, userId);
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), username, ...state };
}

/** Escape a TEXT value (RFC 5545 §3.3.11). */
function icsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Fold a content line to 75 octets (RFC 5545 §3.1), never splitting a UTF-8 character. */
function fold(line) {
  const out = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (size + bytes > limit) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  out.push(current);
  return out.join('\r\n ');
}

/** ISO date-time -> UTC DATE-TIME form (20250101T090000Z), or null when unparsable. */
function icsTime(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Rich-text notes are stored as HTML or Markdown; calendars want plain text. */
function plain(text) {
  return String(text ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').trim();
}

export function exportIcs(db, userId, now = new Date()) {
  const subjects = new Map(db.prepare('SELECT id, name FROM subjects WHERE user_id = ?').all(userId).map((s) => [s.id, s.name]));
  const events = db.prepare('SELECT * FROM events WHERE user_id = ? ORDER BY start').all(userId);
  const stamp = icsTime(now.toISOString());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CDMM//Planner//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:CDMM'];
  for (const event of events) {
    const start = icsTime(event.start);
    const end = icsTime(event.end);
    if (!start || !end) continue;
    const subject = subjects.get(event.subject_id);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${icsText(event.uid || `evt-${event.id}@cdmm`)}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${start}`);
    lines.push(`DTEND:${end}`);
    lines.push(`SUMMARY:${icsText(event.title || subject || 'Event')}`);
    const description = plain(event.description);
    if (description) lines.push(`DESCRIPTION:${icsText(description)}`);
    const categories = [subject, event.kind === 'plan' ? 'Planned' : 'Done'].filter(Boolean).map(icsText);
    lines.push(`CATEGORIES:${categories.join(',')}`);
    if (event.kind === 'plan') lines.push('STATUS:TENTATIVE');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Accept a file from exportJson (or a raw sync snapshot) and return the import payload. */
export function importPayload(body) {
  if (!body || typeof body !== 'object') return {};
  if (body.format === EXPORT_FORMAT && Number(body.version) > EXPORT_VERSION) {
    throw { status: 400, message: 'This export was made by a newer version of CDMM' };
  }
  const { format: _f, version: _v, exportedAt: _e, username: _u, ...rest } = body;
  return rest;
}
