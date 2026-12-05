import { t as translate } from "../i18n/language";
import type { DeviceSignals, DeviceSignalSettings, SignalKind, SignalMode, VibrationPattern } from '../types';

export const SIGNAL_KINDS: { kind: SignalKind; label: string; hint: string }[] = [
  { kind: 'reminder', label: translate("Event reminders"), hint: translate("The reminders set on an event") },
  { kind: 'start', label: translate("Event starts"), hint: translate("Every event, at its start") },
  { kind: 'end', label: translate("Event ends"), hint: translate("Every event, at its end") },
  { kind: 'todo', label: translate("Task reminders"), hint: translate("The reminders set on a task") },
];

export const SIGNAL_MODES: { value: SignalMode; label: string }[] = [
  { value: 'off', label: translate("Off") },
  { value: 'vibrate', label: translate("Vibrate") },
  { value: 'sound', label: translate("Sound") },
  { value: 'both', label: translate("Both") },
];

export const VIBRATION_PATTERNS: { value: VibrationPattern; label: string }[] = [
  { value: 'short', label: translate("Short") },
  { value: 'long', label: translate("Long") },
  { value: 'double', label: translate("Double") },
  { value: 'triple', label: translate("Triple") },
];

/** Same defaults as the server (server/glance.mjs) and the Android apps. */
export const DEFAULT_SIGNALS: DeviceSignalSettings = {
  phone: { reminder: 'both', start: 'off', end: 'off', todo: 'both', pattern: 'double' },
  watch: { reminder: 'vibrate', start: 'vibrate', end: 'vibrate', todo: 'vibrate', pattern: 'double' },
};

function device(raw: unknown, fallback: DeviceSignals): DeviceSignals {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...fallback };
  for (const { kind } of SIGNAL_KINDS) {
    if (SIGNAL_MODES.some((m) => m.value === src[kind])) out[kind] = src[kind] as SignalMode;
  }
  if (VIBRATION_PATTERNS.some((p) => p.value === src.pattern)) out.pattern = src.pattern as VibrationPattern;
  return out;
}

/** Remote settings arrive untrusted — fill gaps with the defaults. */
export function normalizeSignals(raw: unknown): DeviceSignalSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { phone: device(r.phone, DEFAULT_SIGNALS.phone), watch: device(r.watch, DEFAULT_SIGNALS.watch) };
}
