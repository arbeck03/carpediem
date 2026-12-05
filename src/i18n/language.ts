import { messages } from './messages';

export type Language = 'en' | 'ru' | 'de';

const storageKey = 'cdmm.language';

function readLanguage(): Language {
  const saved = localStorage.getItem(storageKey);
  return saved === 'ru' || saved === 'de' ? saved : 'en';
}

export const language = readLanguage();
export const uiLocale = { en: 'en-US', ru: 'ru-RU', de: 'de-DE' }[language];

export function setLanguage(next: Language) {
  if (next === language) return;
  localStorage.setItem(storageKey, next);
  window.location.reload();
}

export function t(message: string, ...values: unknown[]): string {
  const translations = Object.hasOwn(messages, message) ? messages[message] : undefined;
  const localized = (language === 'en' ? message : translations?.[language === 'ru' ? 0 : 1]) ?? message;
  return values.length ? localized.replace(/%(\d+)/g, (_, index) => String(values[Number(index) - 1])) : localized;
}

export function translateHistory(label: string): string {
  const multiple = /^(Create|Edit|Delete) (\d+) events$/.exec(label);
  if (multiple) return t(`${multiple[1]} %1 events`, multiple[2]);
  return t(label);
}
