import { t as translate } from "../i18n/language";
import { useSyncExternalStore } from 'react';

/**
 * Keyboard shortcuts: one registry for the keys the pages listen to, with
 * per-device overrides (Settings → Shortcuts).
 *
 * Keys are KeyboardEvent.code values — the physical key — so a shortcut
 * stays on the same key in any layout (R is still R on the Russian layout,
 * where it types "к").
 */

export type ShortcutGroup = 'global' | 'calendar' | 'todo' | 'builtin';

export type ShortcutId =
  | 'shortcut-help'
  | 'search'
  | 'go-date'
  | 'go-settings'
  | 'go-today'
  | 'toggle-note'
  | 'previous-day'
  | 'next-day'
  | 'previous-week'
  | 'next-week'
  | 'context-edit'
  | 'context-delete'
  | 'context-duplicate'
  | 'context-complete'
  | 'context-navigation'
  | 'event-move'
  | 'event-day'
  | 'event-resize'
  | 'context-plan'
  | 'form-save'
  | 'go-calendar'
  | 'go-todo'
  | 'go-stats'
  | 'go-subjects'
  | 'session'
  | 'session-start'
  | 'period'
  | 'view-day'
  | 'view-3day'
  | 'view-week'
  | 'view-month'
  | 'view-year'
  | 'filter-real'
  | 'filter-plan'
  | 'filter-all'
  | 'new-event'
  | 'new-task'
  | 'edit-note'
  | 'todo-new'
  | 'undo'
  | 'redo'
  | 'escape'
  | 'nudge';

/** One key combination as shown in Settings: modifier names, then the key's code. */
export type Combo = string[];

export interface ShortcutDef {
  id: ShortcutId;
  label: string;
  group: ShortcutGroup;
  /** Default keys (codes). For fixed shortcuts, the combos shown in Settings. */
  defaults: Combo[];
  /** Built in: shown, never changed. */
  fixed?: boolean;
  /** Separator between combos in Settings: "or" (default) or "/" (a pair). */
  pair?: boolean;
  /** What the key does, for conflict messages: "T already opens Todo …". */
  does?: string;
  /** Short name, for "… and leave Todo without a key?". */
  short?: string;
  /** Extra line under the row in Settings. */
  hint?: string;
}

export const SHORTCUTS: ShortcutDef[] = [
  { id: 'shortcut-help', group: 'global', label: translate("Show keyboard shortcuts"), defaults: [['Shift', 'Slash']], does: translate("opens shortcut help"), short: translate("shortcut help") },
  { id: 'search', group: 'global', label: translate("Search CDMM"), defaults: [['Slash']], does: translate("opens search"), short: 'search' },
  { id: 'go-date', group: 'global', label: translate("Go to a date"), defaults: [['KeyG']], does: translate("opens the date picker"), short: translate("date picker") },
  { id: 'go-settings', group: 'global', label: translate("Open Settings"), defaults: [['Comma']], does: translate("opens Settings"), short: translate("Settings") },
  { id: 'go-calendar', group: 'global', label: translate("Open Calendar"), defaults: [['KeyC']], does: translate("opens Calendar"), short: translate("Calendar") },
  { id: 'go-todo', group: 'global', label: translate("Open Todo"), defaults: [['KeyT']], does: translate("opens Todo"), short: translate("Todo") },
  { id: 'go-stats', group: 'global', label: translate("Open Statistics"), defaults: [['KeyS']], does: translate("opens Statistics"), short: translate("Statistics") },
  { id: 'go-subjects', group: 'global', label: translate("Open Subjects"), defaults: [['KeyU']], does: translate("opens Subjects"), short: translate("Subjects") },
  { id: 'session', group: 'global', label: translate("Start a session, or finish the running one"), defaults: [['KeyF']], does: translate("starts or finishes a session"), short: translate("starting a session") },
  { id: 'session-start', group: 'global', label: translate("Change when the running session started"), defaults: [['KeyB']], does: translate("changes when the session started"), short: translate("the session start") },

  { id: 'go-today', group: 'calendar', label: translate("Go to today"), defaults: [['Home']], does: translate("goes to today"), short: translate("Today") },
  { id: 'toggle-note', group: 'calendar', label: translate("Expand or collapse Notes"), defaults: [['Shift', 'KeyI']], does: translate("toggles Notes"), short: translate("Notes") },
  { id: 'previous-day', group: 'calendar', label: translate("Previous day"), defaults: [['Shift', 'ArrowLeft']], does: translate("goes to the previous day"), short: translate("previous day") },
  { id: 'next-day', group: 'calendar', label: translate("Next day"), defaults: [['Shift', 'ArrowRight']], does: translate("goes to the next day"), short: translate("next day") },
  { id: 'previous-week', group: 'calendar', label: translate("Previous week"), defaults: [['BracketLeft']], does: translate("goes to the previous week"), short: translate("previous week") },
  { id: 'next-week', group: 'calendar', label: translate("Next week"), defaults: [['BracketRight']], does: translate("goes to the next week"), short: translate("next week") },
  { id: 'period', group: 'calendar', label: translate("Previous / next period"), defaults: [['ArrowLeft'], ['ArrowRight']], fixed: true, pair: true },
  { id: 'view-day', group: 'calendar', label: translate("Day view"), defaults: [['KeyD']], does: translate("opens the day view"), short: translate("Day view") },
  { id: 'view-3day', group: 'calendar', label: translate("3-day view"), defaults: [['Digit3']], does: translate("opens the 3-day view"), short: translate("3-day view") },
  { id: 'view-week', group: 'calendar', label: translate("Week view"), defaults: [['KeyW']], does: translate("opens the week view"), short: translate("Week view") },
  { id: 'view-month', group: 'calendar', label: translate("Month view"), defaults: [['KeyM']], does: translate("opens the month view"), short: translate("Month view") },
  { id: 'view-year', group: 'calendar', label: translate("Year view"), defaults: [['KeyY']], does: translate("opens the year view"), short: translate("Year view") },
  { id: 'filter-real', group: 'calendar', label: translate("Show real sessions only"), defaults: [['KeyR']], does: translate("shows real sessions only"), short: translate("the Real filter") },
  { id: 'filter-plan', group: 'calendar', label: translate("Show planned events only"), defaults: [['KeyP']], does: translate("shows planned events only"), short: translate("the Plan filter") },
  { id: 'filter-all', group: 'calendar', label: translate("Show real and plan together"), defaults: [['KeyA']], does: translate("shows real and plan together"), short: translate("the All filter") },
  { id: 'new-event', group: 'calendar', label: translate("New event"), defaults: [['KeyN']], does: translate("creates an event"), short: translate("New event") },
  { id: 'new-task', group: 'calendar', label: translate("New task in the day’s checklist"), defaults: [['KeyV']], does: translate("adds a checklist task"), short: translate("the checklist task") },
  { id: 'edit-note', group: 'calendar', label: translate("Edit the day’s note"), defaults: [['KeyI']], does: translate("edits the day’s note"), short: translate("the note") },

  { id: 'todo-new', group: 'todo', label: translate("New task"), defaults: [['KeyN'], ['KeyA']], does: translate("creates a task"), short: translate("New task") },

  { id: 'context-navigation', group: 'builtin', label: translate("Next / previous task or event"), defaults: [['KeyJ'], ['KeyK']], fixed: true, pair: true, hint: translate("While a checklist row or timeline event has keyboard focus. Tab enters or leaves the list.") },
  { id: 'context-edit', group: 'builtin', label: translate("Edit focused task or event"), defaults: [['Enter'], ['KeyE']], fixed: true },
  { id: 'context-delete', group: 'builtin', label: translate("Delete focused task or event"), defaults: [['Delete']], fixed: true },
  { id: 'context-duplicate', group: 'builtin', label: translate("Duplicate focused task or event"), defaults: [['Shift', 'KeyD']], fixed: true },
  { id: 'context-plan', group: 'builtin', label: translate("Plan focused checklist task and edit its event"), defaults: [['Shift', 'KeyP']], fixed: true },
  { id: 'context-complete', group: 'builtin', label: translate("Complete / reopen focused checklist task"), defaults: [['Space']], fixed: true },
  { id: 'event-move', group: 'builtin', label: translate("Move focused event by 5 minutes"), defaults: [['Shift', 'KeyJ'], ['Shift', 'KeyK']], fixed: true, pair: true, hint: translate("J moves later; K moves earlier.") },
  { id: 'event-day', group: 'builtin', label: translate("Move focused event to previous / next day"), defaults: [['Shift', 'KeyH'], ['Shift', 'KeyL']], fixed: true, pair: true },
  { id: 'event-resize', group: 'builtin', label: translate("Increase / decrease focused event duration by 5 minutes"), defaults: [['Equal'], ['Minus']], fixed: true, pair: true },
  { id: 'form-save', group: 'builtin', label: translate("Save an event or task form; leave Notes"), defaults: [['Ctrl', 'Enter']], fixed: true },
  { id: 'undo', group: 'builtin', label: translate("Undo"), defaults: [['Ctrl', 'KeyZ']], fixed: true },
  { id: 'redo', group: 'builtin', label: translate("Redo"), defaults: [['Ctrl', 'Shift', 'KeyZ'], ['Ctrl', 'KeyY']], fixed: true },
  { id: 'escape', group: 'builtin', label: translate("Close the window or editor"), defaults: [['Escape']], fixed: true },
  { id: 'nudge', group: 'builtin', label: translate("Move a session start by 5 minutes"), defaults: [['ArrowUp'], ['ArrowDown']], fixed: true, pair: true, hint: translate("In the window that changes a session’s start.") },
];

export const GROUPS: { id: ShortcutGroup; title: string; scope: string; where: string }[] = [
  { id: 'global', title: translate("Everywhere"), scope: translate("On every page"), where: translate("on every page") },
  { id: 'calendar', title: translate("Calendar"), scope: translate("On the calendar page"), where: translate("on the calendar page") },
  { id: 'todo', title: translate("Todo"), scope: translate("On the todo page"), where: translate("on the todo page") },
  { id: 'builtin', title: translate("Built in"), scope: translate("Always on"), where: 'everywhere' },
];

const BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));

export function shortcutDef(id: ShortcutId): ShortcutDef {
  return BY_ID.get(id)!;
}

// ---- Per-device settings -------------------------------------------------

const STORAGE_KEY = 'cdmm.shortcuts';

export interface ShortcutSettings {
  /** Changed keys only, by shortcut id; [] = no key. */
  keys: Partial<Record<ShortcutId, string[]>>;
  /** Letters, digits and arrows without a modifier. */
  singleKey: boolean;
  /** Key labels next to the sidebar's menu items. */
  hints: boolean;
}

const DEFAULT_SETTINGS: ShortcutSettings = { keys: {}, singleKey: true, hints: false };

function load(): ShortcutSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
    const keys: ShortcutSettings['keys'] = {};
    for (const [id, codes] of Object.entries(raw.keys ?? {})) {
      const def = BY_ID.get(id as ShortcutId);
      if (def && !def.fixed && Array.isArray(codes)) keys[def.id] = codes.filter((c): c is string => typeof c === 'string');
    }
    return {
      keys,
      singleKey: raw.singleKey !== false,
      hints: raw.hints === true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let settings: ShortcutSettings = load();
const listeners = new Set<() => void>();

function save(next: ShortcutSettings): void {
  settings = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable — the change lasts until reload
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current settings; re-renders when they change. */
export function useShortcutSettings(): ShortcutSettings {
  return useSyncExternalStore(subscribe, () => settings);
}

export function setSingleKeyShortcuts(on: boolean): void {
  save({ ...settings, singleKey: on });
}

export function setKeyHints(on: boolean): void {
  save({ ...settings, hints: on });
}

/** Default keys of an editable shortcut, as plain codes. */
function defaultCodes(id: ShortcutId): string[] {
  return shortcutDef(id).defaults.map((c) => c.join('+'));
}

/** Keys (codes) that trigger the shortcut on this device. */
export function shortcutKeys(id: ShortcutId, s: ShortcutSettings = settings): string[] {
  return s.keys[id] ?? defaultCodes(id);
}

export function isChanged(id: ShortcutId, s: ShortcutSettings = settings): boolean {
  const cur = s.keys[id];
  if (!cur) return false;
  const def = defaultCodes(id);
  return cur.length !== def.length || cur.some((c) => !def.includes(c));
}

export function anyChanged(s: ShortcutSettings = settings): boolean {
  return SHORTCUTS.some((d) => isChanged(d.id, s)) || s.singleKey !== DEFAULT_SETTINGS.singleKey || s.hints !== DEFAULT_SETTINGS.hints;
}

/** Set the shortcut's keys; back to the defaults drops the override. */
export function setShortcutKeys(id: ShortcutId, codes: string[]): void {
  const keys = { ...settings.keys, [id]: codes };
  if (!isChanged(id, { ...settings, keys })) delete keys[id];
  save({ ...settings, keys });
}

export function resetShortcut(id: ShortcutId): void {
  const keys = { ...settings.keys };
  delete keys[id];
  save({ ...settings, keys });
}

export function resetAllShortcuts(): void {
  save(DEFAULT_SETTINGS);
}

/**
 * Shortcuts that may not share a key with one in `group`: the same group,
 * and global against every page group. Page groups may share keys with each
 * other (N is New event on the calendar and New task on the todo page).
 */
function clashes(a: ShortcutGroup, b: ShortcutGroup): boolean {
  if (a === 'builtin' || b === 'builtin') return false;
  return a === b || a === 'global' || b === 'global';
}

/** The shortcut that already uses `code` where `id` would use it, if any. */
export function findConflict(id: ShortcutId, code: string, s: ShortcutSettings = settings): ShortcutDef | undefined {
  const group = shortcutDef(id).group;
  return SHORTCUTS.find((d) => d.id !== id && !d.fixed && clashes(group, d.group) && shortcutKeys(d.id, s).includes(code));
}

/** Give `code` to `id` alone, taking it from the shortcut it clashed with. */
export function replaceShortcutKey(id: ShortcutId, code: string, from: ShortcutId): void {
  const keys = { ...settings.keys, [from]: shortcutKeys(from).filter((c) => c !== code), [id]: [code] };
  for (const k of [id, from]) if (!isChanged(k, { ...settings, keys })) delete keys[k];
  save({ ...settings, keys });
}

/** Keys a shortcut can be set to: letters, digits and punctuation. */
export function isAssignableCode(code: string): boolean {
  return /^(Key[A-Z]|Digit[0-9]|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Comma|Period|Slash|Backslash|Backquote|Home|ArrowLeft|ArrowRight)$/.test(code);
}

// ---- Matching --------------------------------------------------------------

/**
 * The key's code, or one made up from e.key for keyboards that send no
 * usable code (some on-screen keyboards), so letters and digits still match.
 */
function eventCode(e: KeyboardEvent): string {
  if (/^(Key[A-Z]|Digit[0-9])$/.test(e.code)) return e.code;
  const k = e.key;
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  return e.code;
}

/** Stored representation of a single key or a Shift combination. */
export function shortcutCode(e: Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey'>): string {
  return `${e.shiftKey ? 'Shift+' : ''}${eventCode(e as KeyboardEvent)}`;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
}

/** Whether single-key shortcuts (letters, digits, arrows) are on. */
export function singleKeysOn(): boolean {
  return settings.singleKey;
}

/**
 * Whether the key press triggers the shortcut. Only single keys: a press
 * with Ctrl, Cmd or Alt never matches. Shift is part of the combination.
 */
export function matchShortcut(e: KeyboardEvent, id: ShortcutId): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || !settings.singleKey) return false;
  if (e.isComposing || e.defaultPrevented) return false;
  return shortcutKeys(id).includes(shortcutCode(e));
}

// ---- Labels ----------------------------------------------------------------

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: '\'',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Backquote: '`',
};

/** "KeyT" → "T", "Digit3" → "3", "Ctrl" → "⌘" on macOS. */
export function keyLabel(code: string): string {
  if (code.includes('+')) return code.split('+').map(keyLabel).join(' + ');
  if (code === 'Space') return 'Space';
  if (code === 'Ctrl') return IS_MAC ? '⌘' : 'Ctrl';
  if (code === 'Shift') return IS_MAC ? '⇧' : 'Shift';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return NAMES[code] ?? code;
}

/** The shortcut's keys for a tooltip ("N or A"), or '' with none set. */
export function shortcutHint(id: ShortcutId): string {
  return shortcutKeys(id).map(keyLabel).join(' or ');
}
