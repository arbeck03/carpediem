import { t as translate, uiLocale } from "../../i18n/language";
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../services/auth';
import { forceSync } from '../../services/serverSync';

interface SessionInfo {
  id: string;
  current: boolean;
  createdAt: number | null;
  lastSeen: number | null;
  userAgent: string | null;
}

type Note = { ok: boolean; text: string } | null;

async function errorText(res: Response, fallback: string): Promise<string> {
  if (res.status === 429) return translate("Too many tries, wait a minute.");
  try {
    const body = await res.json();
    if (typeof body?.error === 'string') return translate(body.error);
  } catch {
    // not JSON
  }
  return fallback;
}

/** A readable device name from a user-agent string. */
function deviceName(userAgent: string | null): string {
  if (!userAgent) return translate("Unknown device");
  if (/Dalvik|okhttp/i.test(userAgent)) return translate("CDMM app or watch");
  const os = /Android/i.test(userAgent) ? 'Android' : /iPhone|iPad/i.test(userAgent) ? 'iOS'
    : /Windows/i.test(userAgent) ? 'Windows' : /Mac OS X/i.test(userAgent) ? 'macOS' : /Linux/i.test(userAgent) ? 'Linux' : '';
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Firefox\//.test(userAgent) ? 'Firefox'
    : /Chrome\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : '';
  return [browser, os].filter(Boolean).join(' · ') || translate("Unknown device");
}

function when(ms: number | null): string {
  return ms ? new Date(ms).toLocaleString(uiLocale, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

async function download(path: string, fallbackName: string): Promise<boolean> {
  const res = await apiFetch(path);
  if (!res.ok) return false;
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/**
 * Password, signed-in devices, data export/import and account deletion.
 * `onDeleted` runs after the server removed the account, to clear this device.
 */
export function AccountPanel({ mobile, onDeleted }: { mobile: boolean; onDeleted: () => void }) {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [sessionNote, setSessionNote] = useState<Note>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordNote, setPasswordNote] = useState<Note>(null);
  const [dataNote, setDataNote] = useState<Note>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteNote, setDeleteNote] = useState<Note>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadSessions = useCallback(async () => {
    try {
      const res = await apiFetch('/api/sessions');
      if (res.ok) setSessions((await res.json()).sessions);
    } catch {
      setSessionNote({ ok: false, text: translate("Could not reach the server.") });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    apiFetch('/api/sessions')
      .then(async (res) => { if (alive && res.ok) setSessions((await res.json()).sessions); })
      .catch(() => { if (alive) setSessionNote({ ok: false, text: translate("Could not reach the server.") }); });
    return () => { alive = false; };
  }, []);

  const run = async (key: string, task: () => Promise<void>, setNote: (note: Note) => void) => {
    setBusy(key);
    setNote(null);
    try {
      await task();
    } catch {
      setNote({ ok: false, text: translate("Could not reach the server.") });
    } finally {
      setBusy(null);
    }
  };

  const revoke = (body: { id: string } | { others: true }) => run('revoke', async () => {
    const res = await apiFetch('/api/sessions/revoke', { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) return setSessionNote({ ok: false, text: await errorText(res, translate("Could not sign the device out.")) });
    const { revoked } = await res.json();
    setSessionNote({ ok: true, text: translate("Signed out %1 device(s).", revoked) });
    await loadSessions();
  }, setSessionNote);

  const changePassword = () => run('password', async () => {
    if (newPassword !== confirmPassword) return setPasswordNote({ ok: false, text: translate("The new passwords do not match.") });
    const res = await apiFetch('/api/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
    if (!res.ok) return setPasswordNote({ ok: false, text: await errorText(res, translate("Could not change the password.")) });
    const { revoked } = await res.json();
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordNote({ ok: true, text: translate("Password changed. Other devices were signed out (%1).", revoked) });
    await loadSessions();
  }, setPasswordNote);

  const exportData = (format: 'json' | 'ics') => run('export', async () => {
    const ok = format === 'json'
      ? await download('/api/export', 'cdmm.json')
      : await download('/api/export.ics', 'cdmm.ics');
    setDataNote(ok ? { ok: true, text: translate("Download started.") } : { ok: false, text: translate("Export failed.") });
  }, setDataNote);

  const importData = (file: File) => run('import', async () => {
    let body: unknown;
    try {
      body = JSON.parse(await file.text());
    } catch {
      return setDataNote({ ok: false, text: translate("That file is not a CDMM export.") });
    }
    const res = await apiFetch('/api/import', { method: 'POST', body: JSON.stringify(body) });
    if (res.status === 409) return setDataNote({ ok: false, text: translate("Import only works on an account without data.") });
    if (!res.ok) return setDataNote({ ok: false, text: await errorText(res, translate("Import failed.")) });
    await forceSync();
    setDataNote({ ok: true, text: translate("Import finished.") });
  }, setDataNote);

  const deleteAccount = () => run('delete', async () => {
    const res = await apiFetch('/api/account/delete', { method: 'POST', body: JSON.stringify({ password: deletePassword }) });
    if (!res.ok) return setDeleteNote({ ok: false, text: await errorText(res, translate("Could not delete the account.")) });
    onDeleted();
  }, setDeleteNote);

  const label = mobile ? 'm-lbl m-mut' : 'text-caption text-on-surface-variant';
  const hint = mobile ? 'm-sm m-mut' : 'text-meta text-on-surface-variant';
  const card = mobile
    ? 'flex flex-col gap-3 p-3'
    : 'bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 p-8 flex flex-col gap-4 max-w-xl';
  const cardStyle = mobile
    ? { border: '1px solid var(--color-outline-variant)', borderRadius: 12, background: 'var(--color-surface-container-lowest)' }
    : undefined;
  const input = 'w-full min-w-0 bg-surface-container-low border border-outline-variant focus:border-primary rounded-xl py-2 px-3 max-lg:min-h-[40px] max-lg:!text-[16px] text-[14px] lg:text-body text-on-surface outline-none transition-colors';
  const button = mobile
    ? 'm-btn'
    : 'px-5 py-2.5 rounded-full border border-outline-variant text-on-surface text-control hover:bg-surface-container disabled:opacity-50 transition-colors';
  const primary = mobile
    ? 'm-btn pri'
    : 'px-5 py-2.5 rounded-full bg-primary text-on-primary text-control hover:opacity-90 disabled:opacity-50 transition-opacity';
  const danger = mobile
    ? 'm-btn err'
    : 'px-5 py-2.5 rounded-full bg-error-container text-on-error-container text-control hover:opacity-80 disabled:opacity-50 transition-opacity';
  const note = (value: Note) => value && (
    <p role={value.ok ? 'status' : 'alert'} className={mobile ? 'm-sm' : 'text-meta'} style={{ color: value.ok ? 'var(--color-now)' : 'var(--color-error)' }}>
      {value.text}
    </p>
  );

  return (
    <div className="flex flex-col" style={{ gap: mobile ? 18 : 24 }}>
      <section className={card} style={cardStyle} aria-labelledby="acct-password">
        <span id="acct-password" className={label}>{translate("Change password")}</span>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => { e.preventDefault(); void changePassword(); }}
        >
          <input type="text" name="username" autoComplete="username" hidden readOnly />
          <input className={input} type="password" autoComplete="current-password" placeholder={translate("Current password")}
            aria-label={translate("Current password")} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          <input className={input} type="password" autoComplete="new-password" placeholder={translate("New password")} minLength={8}
            aria-label={translate("New password")} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          <input className={input} type="password" autoComplete="new-password" placeholder={translate("Repeat new password")} minLength={8}
            aria-label={translate("Repeat new password")} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          <div><button type="submit" className={primary} disabled={busy === 'password'}>{translate("Change password")}</button></div>
        </form>
        {note(passwordNote)}
        <p className={hint}>{translate("Changing the password signs out every other device.")}</p>
      </section>

      <section className={card} style={cardStyle} aria-labelledby="acct-sessions">
        <span id="acct-sessions" className={label}>{translate("Signed-in devices")}</span>
        {sessions === null ? (
          <p className={hint}>{translate("Loading…")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-3">
                <span className="material-symbols-outlined text-on-surface-variant" aria-hidden="true">devices</span>
                <div className="flex flex-col flex-1 min-w-0">
                  <span className="text-on-surface truncate">
                    {deviceName(s.userAgent)}{s.current ? ` · ${translate("this device")}` : ''}
                  </span>
                  <span className={hint}>{translate("Last active %1", when(s.lastSeen ?? s.createdAt))}</span>
                </div>
                {!s.current && (
                  <button type="button" className={button} disabled={busy === 'revoke'} onClick={() => void revoke({ id: s.id })}>
                    {translate("Sign out")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {sessions && sessions.length > 1 && (
          <div><button type="button" className={button} disabled={busy === 'revoke'} onClick={() => void revoke({ others: true })}>
            {translate("Sign out all other devices")}
          </button></div>
        )}
        {note(sessionNote)}
      </section>

      <section className={card} style={cardStyle} aria-labelledby="acct-data">
        <span id="acct-data" className={label}>{translate("Your data")}</span>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy === 'export'} onClick={() => void exportData('json')}>
            {translate("Export backup (JSON)")}
          </button>
          <button type="button" className={button} disabled={busy === 'export'} onClick={() => void exportData('ics')}>
            {translate("Export calendar (.ics)")}
          </button>
          <button type="button" className={button} disabled={busy === 'import'} onClick={() => fileRef.current?.click()}>
            {translate("Import backup")}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importData(file);
            }}
          />
        </div>
        {note(dataNote)}
        <p className={hint}>{translate("A backup restores into a new, empty account. The calendar file opens in other calendar apps.")}</p>
      </section>

      <section className={card} style={cardStyle} aria-labelledby="acct-delete">
        <span id="acct-delete" className={label}>{translate("Delete account")}</span>
        <p className={hint}>{translate("This permanently deletes the account and all its data on the server. Export a backup first if you may want it back.")}</p>
        {!confirmDelete ? (
          <div><button type="button" className={danger} onClick={() => setConfirmDelete(true)}>{translate("Delete account…")}</button></div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void deleteAccount(); }}>
            <input className={input} type="password" autoComplete="current-password" placeholder={translate("Password")}
              aria-label={translate("Password")} value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} required />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={danger} disabled={busy === 'delete' || !deletePassword}>{translate("Delete permanently")}</button>
              <button type="button" className={button} onClick={() => { setConfirmDelete(false); setDeletePassword(''); setDeleteNote(null); }}>
                {translate("Cancel")}
              </button>
            </div>
          </form>
        )}
        {note(deleteNote)}
      </section>
    </div>
  );
}
