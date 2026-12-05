import { language, setLanguage, t as translate, type Language } from "../i18n/language";
import { useState, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getUsername, getToken, logoutRemote, clearSession } from '../services/auth';
import { clearAllLocalData } from '../services/repositories';
import { forceSync } from '../services/serverSync';
import { useTheme } from '../hooks/useTheme';
import { useUiScale, UI_SCALES } from '../hooks/useUiScale';
import { useOverscrollSpring } from '../hooks/useOverscrollSpring';
import { SettingsNav } from '../components/settings/SettingsNav';
import { DevicesPanel } from '../components/settings/DevicesPanel';
import { AccountPanel } from '../components/settings/AccountPanel';
import type { ThemeMode } from '../types';
import { useIsMobile } from '../hooks/useIsMobile';
import { ensurePushSubscription, notificationPermission, pushEndpoint, requestNotificationPermission, sendTestPush, showNotification, type NotifyPermission } from '../services/notifications';
import { ShortcutsPanel } from '../components/settings/ShortcutsPanel';

const THEME_OPTIONS: { value: ThemeMode; label: string; hint: string }[] = [
  { value: 'light', label: translate("Light"), hint: translate("Warm paper") },
  { value: 'dark', label: translate("Dark"), hint: translate("Focus room") },
];

const LANGUAGES: ReadonlyArray<{ value: Language; label: string }> = [
  { value: 'ru', label: 'Русский' },
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
];

function LanguagePicker({ mobile = false }: { mobile?: boolean }) {
  return (
    <section className="flex flex-col gap-2">
      <span id="set-language" className={mobile ? 'm-lbl m-mut' : 'text-caption text-on-surface-variant'}>
        {translate("Language")}
      </span>
      <div className={mobile ? 'm-seg' : 'flex flex-wrap gap-2'} role="group" aria-labelledby="set-language">
        {LANGUAGES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            lang={value}
            aria-pressed={language === value}
            className={mobile ? (language === value ? 'on' : '') : `rounded-full border border-outline-variant px-4 py-2 text-control ${language === value ? 'bg-primary text-on-primary' : 'text-on-surface hover:bg-surface-container'}`}
            onClick={() => setLanguage(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

interface SettingsPageProps {
  onLogout: () => void;
}

export function SettingsPage({ onLogout }: SettingsPageProps) {
  const isMobile = useIsMobile();
  const springRef = useOverscrollSpring<HTMLDivElement>();
  const [searchParams] = useSearchParams();
  const [activeSection, setActiveSection] = useState(
    searchParams.get('section') ?? 'general'
  );
  const { theme, setTheme } = useTheme();
  const { scale, setScale } = useUiScale();
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotifyPermission>(notificationPermission);
  const [pushOn, setPushOn] = useState(() => pushEndpoint() !== null);
  const [testMessage, setTestMessage] = useState<string | null>(null);

  useEffect(() => {
    if (permission === 'granted') void ensurePushSubscription().then(setPushOn);
  }, [permission]);

  const handleTestNotification = useCallback(async () => {
    setTestMessage(null);
    if (!pushOn) {
      const shown = await showNotification('CDMM', { body: translate("Test reminder — notifications work."), tag: 'cdmm-test' });
      setTestMessage(shown ? translate("Shown on this device (push is not set up here).") : translate("Could not show a notification."));
      return;
    }
    const result = await sendTestPush();
    if (!result) setTestMessage(translate("Server could not send the test."));
    else setTestMessage(translate("Sent via push to %1 of %2 device%3.", result.delivered, result.devices, result.devices === 1 ? '' : 's'));
  }, [pushOn]);

  useEffect(() => {
    const section = searchParams.get('section');
    if (section) setActiveSection(section);
  }, [searchParams]);

  const handleLogout = useCallback(() => {
    void logoutRemote();
    clearSession();
    clearAllLocalData();
    onLogout();
  }, [onLogout]);

  // The server already removed the account and its sessions: only clear this device.
  const handleAccountDeleted = useCallback(() => {
    clearSession();
    clearAllLocalData();
    onLogout();
  }, [onLogout]);

  const handleSync = useCallback(() => {
    if (!getToken()) {
      setSyncError(translate("Not signed in"));
      return;
    }
    setSyncing(true);
    setSyncMessage(null);
    setSyncError(null);
    void (async () => {
      try {
        await forceSync();
        setSyncMessage(translate("Synced %1", new Date().toLocaleTimeString()));
      } catch (err) {
        setSyncError(err instanceof Error ? translate(err.message) : translate("Sync failed"));
      } finally {
        setSyncing(false);
      }
    })();
  }, []);

  // Phone: every section in one grouped list instead of a section menu.
  if (isMobile) {
    const reminderStatus =
      permission === 'granted'
        ? pushOn
          ? translate("Push is on for this device.")
          : translate("Allowed, but push is unavailable here: reminders show only while CDMM is open.")
        : permission === 'denied'
          ? translate("Blocked. Allow notifications for this site in the browser settings.")
          : permission === 'unsupported'
            ? translate("This browser does not support notifications.")
            : translate("Off. Turn on to get reminders even when CDMM is closed.");
    const remindersOn = permission === 'granted';
    const row = 'm-li w-full text-left !bg-transparent border-0 border-b border-outline-variant last:border-b-0';
    const group = 'flex flex-col overflow-hidden';
    const groupStyle = { border: '1px solid var(--color-outline-variant)', borderRadius: 12, background: 'var(--color-surface-container-lowest)' };
    return (
      <div className="flex flex-col w-full flex-1 min-h-0 relative overflow-hidden">
        <header className="m-hdr" style={{ paddingLeft: 16 }}>
          <h1 className="m-h1 flex-1">{translate("Settings")}</h1>
        </header>
        <div ref={springRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col" style={{ padding: '8px 16px 16px', gap: 18 }}>
          <LanguagePicker mobile />

          <section className="flex flex-col" style={{ gap: 8 }}>
            <span className="m-lbl m-mut" id="m-set-theme">{translate("Theme")}</span>
            <div className="m-seg" role="radiogroup" aria-labelledby="m-set-theme">
              {THEME_OPTIONS.map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={theme === o.value} className={theme === o.value ? 'on' : ''} onClick={() => setTheme(o.value)}>
                  {o.label}
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-col" style={{ gap: 8 }}>
            <span className="m-lbl m-mut" id="m-set-scale">{translate("Interface size")}</span>
            <div className="m-seg" role="radiogroup" aria-labelledby="m-set-scale">
              {UI_SCALES.map((v) => (
                <button key={v} type="button" role="radio" aria-checked={scale === v} className={`m-num ${scale === v ? 'on' : ''}`} onClick={() => setScale(v)}>
                  {Math.round(v * 100)}%
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-col" style={{ gap: 8 }}>
            <span className="m-lbl m-mut">{translate("Synchronization")}</span>
            <div className={group} style={groupStyle}>
              <div className={row}>
                <span className="material-symbols-outlined m-ic s m-mut">person</span>
                <div className="flex flex-col flex-1 min-w-0" style={{ padding: '8px 0' }}>
                  <span className="m-tr">{getUsername() ?? '—'}</span>
                  <span className="m-sm m-mut">{translate("Your data syncs across devices under this account.")}</span>
                </div>
              </div>
              <button type="button" className={row} onClick={handleSync} disabled={syncing}>
                <span className={`material-symbols-outlined m-ic s m-mut ${syncing ? 'animate-spin' : ''}`}>sync</span>
                <div className="flex flex-col flex-1 min-w-0" style={{ padding: '8px 0' }}>
                  <span>{syncing ? translate("Syncing…") : translate("Force Sync")}</span>
                  {syncError ? (
                    <span role="alert" className="m-sm" style={{ color: 'var(--color-error)' }}>{syncError}</span>
                  ) : syncMessage ? (
                    <span className="m-sm" style={{ color: 'var(--color-now)' }}>{syncMessage}</span>
                  ) : (
                    <span className="m-sm m-mut">{translate("Push and pull all local changes right now.")}</span>
                  )}
                </div>
                <span className="material-symbols-outlined m-ic s m-mut">chevron_right</span>
              </button>
            </div>
          </section>

          <section className="flex flex-col" style={{ gap: 8 }}>
            <span className="m-lbl m-mut">{translate("Notifications")}</span>
            <div className={group} style={groupStyle}>
              <button
                type="button"
                role="switch"
                aria-checked={remindersOn}
                className={row}
                disabled={permission !== 'default'}
                onClick={() => void requestNotificationPermission().then(setPermission)}
              >
                <span className="material-symbols-outlined m-ic s m-mut">notifications</span>
                <div className="flex flex-col flex-1 min-w-0" style={{ padding: '8px 0' }}>
                  <span>{translate("Event reminders")}</span>
                  <span className="m-sm m-mut">{reminderStatus}</span>
                </div>
                <span
                  className="material-symbols-outlined flex-none"
                  style={{ fontSize: 40, width: 40, height: 40, lineHeight: 1, color: remindersOn ? 'var(--color-primary)' : 'var(--color-outline)' }}
                  aria-hidden="true"
                >
                  {remindersOn ? 'toggle_on' : 'toggle_off'}
                </span>
              </button>
              {remindersOn && (
                <button type="button" className={row} onClick={() => void handleTestNotification()}>
                  <span className="material-symbols-outlined m-ic s m-mut">send</span>
                  <div className="flex flex-col flex-1 min-w-0" style={{ padding: '8px 0' }}>
                    <span>{translate("Send a test reminder")}</span>
                    {testMessage && <span className="m-sm m-mut">{testMessage}</span>}
                  </div>
                  <span className="material-symbols-outlined m-ic s m-mut">chevron_right</span>
                </button>
              )}
            </div>
            <span className="m-sm m-mut">
              {translate("Pick a reminder per event in the event editor, or per task in the task editor.")}
            </span>
          </section>

          <section className="flex flex-col" style={{ gap: 8 }}>
            <span className="m-lbl m-mut">{translate("Phone & watch")}</span>
            <DevicesPanel mobile />
          </section>

          <section className="flex flex-col" style={{ gap: 8 }}>
            <span className="m-lbl m-mut">{translate("Account")}</span>
            <AccountPanel mobile onDeleted={handleAccountDeleted} />
          </section>

          <button type="button" className="m-btn err wide" style={{ marginTop: 'auto' }} onClick={handleLogout}>
            <span className="material-symbols-outlined m-ic s">logout</span>
            {translate("Logout")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full relative overflow-anchor-none flex-1 min-h-0 overflow-hidden lg:flex-none lg:h-[calc(100dvh/var(--app-zoom)-4rem)]">
      <div className="grid grid-cols-12 gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-10 lg:grid-rows-[minmax(0,1fr)] lg:items-start relative max-lg:flex max-lg:flex-col flex-1 min-h-0 lg:h-full">
        <div className="col-span-12 lg:col-span-1 lg:self-start mb-10 max-lg:mb-3 lg:mb-0 overflow-anchor-none max-lg:flex-shrink-0">
          <h2 className="text-title text-on-surface mb-10 max-lg:mb-3">{translate("Settings")}</h2>
          <SettingsNav active={activeSection} onChange={setActiveSection} />
        </div>
        <div ref={springRef} className="col-span-12 lg:col-span-1 overflow-anchor-none flex-1 min-h-0 overflow-y-auto overscroll-contain lg:h-full">
          {activeSection === 'account' && (
            <div className="mb-20 flex flex-col gap-6">
              <h1 className="text-title text-on-surface lg:sticky lg:top-0 lg:z-10 lg:bg-background lg:pt-12 lg:pb-2">{translate("Account")}</h1>
              <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 p-8 flex flex-col gap-7 max-w-xl">
                <div className="flex flex-col gap-1">
                  <span className="text-caption text-on-surface-variant">
                    {translate("Username")}
                  </span>
                  <span className="text-lead text-on-surface">{getUsername() ?? '—'}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSync}
                    disabled={syncing}
                    className="px-6 py-3 rounded-full bg-surface-container-high text-on-surface text-control flex items-center gap-2 hover:bg-surface-container-highest disabled:opacity-50 transition-colors"
                  >
                    <span className={`material-symbols-outlined text-[14px] ${syncing ? 'animate-spin' : ''}`}>
                      sync
                    </span>
                    {syncing ? translate("Syncing…") : translate("Force Sync")}
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="px-6 py-3 rounded-full bg-error-container text-on-error-container text-control hover:opacity-80 transition-opacity"
                  >
                    {translate("Logout")}
                  </button>
                </div>
                {syncMessage && (
                  <p className="text-meta text-success">{syncMessage}</p>
                )}
                {syncError && (
                  <p role="alert" className="text-meta text-error">{syncError}</p>
                )}
                <p className="text-meta text-on-surface-variant">
                  {translate("Your data syncs across devices under this account.")}
                </p>
              </div>
              <AccountPanel mobile={false} onDeleted={handleAccountDeleted} />
            </div>
          )}
          {activeSection === 'general' && (
            <div className="mb-20 flex flex-col gap-6">
              <h1 className="text-title text-on-surface lg:sticky lg:top-0 lg:z-10 lg:bg-background lg:pt-12 lg:pb-2">{translate("General")}</h1>
              <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 p-8 flex flex-col gap-4 max-w-xl">
                <label className="text-caption text-on-surface-variant">
                  {translate("Appearance")}
                </label>
                <div className="flex flex-col gap-3 mt-1">
                  {THEME_OPTIONS.map((option) => {
                    const isSelected = theme === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setTheme(option.value)}
                        aria-pressed={isSelected}
                        className={`flex items-center justify-between gap-2 px-6 py-4 rounded-2xl border border-outline-variant text-left transition-colors ${
                          isSelected
                            ? 'border-outline bg-surface-container'
                            : 'border-outline-variant hover:border-outline bg-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-3 text-body text-on-surface">
                          <span
                            className={`w-4 h-4 rounded-full border flex items-center justify-center ${isSelected ? 'border-primary' : 'border-outline'}`}
                          >
                            {isSelected && <span className="w-2 h-2 rounded-full bg-primary" />}
                          </span>
                          {option.label}
                        </span>
                        {isSelected && (
                          <span className="text-caption text-on-surface-variant">
                            {translate("Active")}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <LanguagePicker />
                <label id="set-scale" className="text-caption text-on-surface-variant mt-4">
                  {translate("Interface size")}
                </label>
                <div className="flex gap-2 mt-1" role="radiogroup" aria-labelledby="set-scale">
                  {UI_SCALES.map((v) => {
                    const isSelected = scale === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => setScale(v)}
                        className={`flex-1 px-3 py-3 rounded-2xl border text-body text-on-surface tabular-nums transition-colors ${
                          isSelected ? 'border-outline bg-surface-container' : 'border-outline-variant hover:border-outline bg-transparent'
                        }`}
                      >
                        {Math.round(v * 100)}%
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 p-8 flex flex-col gap-4 max-w-xl">
                <label className="text-caption text-on-surface-variant">
                  {translate("Synchronization")}
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSync}
                    disabled={syncing}
                    className="px-6 py-3 rounded-full bg-primary text-on-primary text-control flex items-center gap-2 disabled:opacity-50 hover:opacity-90 transition-opacity"
                  >
                    <span className={`material-symbols-outlined text-[14px] ${syncing ? 'animate-spin' : ''}`}>
                      sync
                    </span>
                    {syncing ? translate("Syncing…") : translate("Force Sync")}
                  </button>
                  {syncMessage && (
                    <span className="text-meta text-success">{syncMessage}</span>
                  )}
                  {syncError && (
                    <span role="alert" className="text-meta text-error">{syncError}</span>
                  )}
                </div>
                <p className="text-meta text-on-surface-variant">
                  {translate("Force push/pull all local changes right now.")}
                </p>
              </div>
            </div>
          )}
          {activeSection === 'shortcuts' && <ShortcutsPanel />}
          {activeSection === 'notifications' && (
            <div className="mb-20 flex flex-col gap-4">
              <h1 className="text-title text-on-surface lg:sticky lg:top-0 lg:z-10 lg:bg-background lg:pt-12 lg:pb-2">
                {translate("Notifications")}
              </h1>
              <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant shadow-elev-1 p-8 flex flex-col gap-4 max-w-xl">
                <label className="text-caption text-on-surface-variant">
                  {translate("Reminders")}
                </label>
                <p className="text-meta text-on-surface-variant">
                  {translate("Pick a reminder per event in the event editor, or per task in the task editor. With push enabled, the server sends reminders even when CDMM is closed.")}
                </p>
                <p className="text-body text-on-surface">
                  {permission === 'granted'
                    ? pushOn
                      ? translate("Push notifications are on for this device.")
                      : translate("Notifications are allowed, but push is unavailable here — reminders show only while CDMM is open.")
                    : permission === 'denied'
                      ? translate("Notifications are blocked — allow them for this site in the browser settings.")
                      : permission === 'unsupported'
                        ? translate("This browser does not support notifications.")
                        : translate("Notifications are not enabled yet.")}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {permission === 'default' && (
                    <button
                      type="button"
                      onClick={() => void requestNotificationPermission().then(setPermission)}
                      className="px-6 py-3 rounded-full bg-primary text-on-primary text-control hover:opacity-90 transition-opacity"
                    >
                      {translate("Enable")}
                    </button>
                  )}
                  {permission === 'granted' && (
                    <button
                      type="button"
                      onClick={() => void handleTestNotification()}
                      className="px-6 py-3 rounded-full border border-outline-variant text-on-surface-variant text-control hover:bg-surface-container hover:text-on-surface transition-colors"
                    >
                      {translate("Send test")}
                    </button>
                  )}
                  {testMessage && (
                    <span className="text-meta text-on-surface-variant">{testMessage}</span>
                  )}
                </div>
              </div>
            </div>
          )}
          {activeSection === 'devices' && (
            <div className="mb-20 flex flex-col gap-4">
              <h1 className="text-title text-on-surface lg:sticky lg:top-0 lg:z-10 lg:bg-background lg:pt-12 lg:pb-2">
                {translate("Phone & watch")}
              </h1>
              <DevicesPanel mobile={false} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
