import { LOCALES } from './l10n_locales.js';

export let forcedLanguage = undefined;

const FALLBACK_LANGUAGE = 'en';

const LANGUAGE_ALIASES = {
  'es-es': 'es',
  'es-mx': 'es',
  'ca-es': 'ca',
  'eu-es': 'eu',
  'gl-es': 'gl',
  'pt-br': 'pt',
  'pt-pt': 'pt',
  'fr-fr': 'fr',
  'de-de': 'de',
  'ru-ru': 'ru',
  'ja-jp': 'ja',
  'zh-cn': 'zh',
  'zh-tw': 'zh',
  'zh-hk': 'zh'
};

function normalizeLanguageTag(tag) {
  if (!tag || typeof tag !== 'string') return '';
  return tag.trim().toLowerCase().replace('_', '-');
}

function resolveLanguage(tag) {
  const normalized = normalizeLanguageTag(tag);
  if (!normalized) return null;
  if (LOCALES[normalized]) return normalized;
  const base = normalized.split('-')[0];
  if (LOCALES[base]) return base;
  if (LANGUAGE_ALIASES[normalized]) return LANGUAGE_ALIASES[normalized];
  if (LANGUAGE_ALIASES[base]) return LANGUAGE_ALIASES[base];
  return null;
}

function detectBrowserLanguage() {
  if (typeof navigator === 'undefined') return null;
  const candidates = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? [...navigator.languages]
    : [];
  if (navigator.language) candidates.push(navigator.language);

  for (const candidate of candidates) {
    const language = resolveLanguage(candidate);
    if (language) return language;
  }
  return null;
}

export function getPreferredLanguage() {
  return resolveLanguage(forcedLanguage) || detectBrowserLanguage() || FALLBACK_LANGUAGE;
}

export function getL10n(language) {
  const resolved = resolveLanguage(language) || getPreferredLanguage();
  return LOCALES[resolved] || LOCALES[FALLBACK_LANGUAGE];
}

export function setForcedLanguage(language) {
  forcedLanguage = language;
}
