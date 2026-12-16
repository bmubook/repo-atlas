// Tiny dependency-free i18n engine.
//  • English is the primary locale and the fallback for any missing key.
//  • Other locales are lazy-loaded ES modules from ./locales/<code>.js
//  • Direction (ltr/rtl), <html lang>, number formatting and DOM binding are handled here.
//
// Add a language in 2 steps:
//   1) create ./locales/<code>.js (copy en.js, translate; partial files are OK)
//   2) add { code, native, dir } to LOCALES below.
import en from './locales/en.js';

export const LOCALES = [
  { code: 'en', native: 'English', dir: 'ltr' },
  { code: 'ar', native: 'العربية', dir: 'rtl' },
  { code: 'fr', native: 'Français', dir: 'ltr' },
  { code: 'es', native: 'Español', dir: 'ltr' }
];

const STORAGE_KEY = 'ra-lang';
const loaded = { en };
let currentCode = 'en';
let currentDict = en;
let numberFmt = new Intl.NumberFormat('en');
const listeners = new Set();

export function currentLocale() {
  return currentCode;
}

export function currentIntlLocale() {
  return currentDict?.meta?.intl || currentCode;
}

export function onLocaleChange(fn) {
  listeners.add(fn);
}

/** English is primary: use the saved choice, otherwise always English. */
export function initialLocale() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && LOCALES.some((l) => l.code === saved)) return saved;
  } catch {
    /* storage unavailable */
  }
  return 'en';
}

async function loadDict(code) {
  if (loaded[code]) return loaded[code];
  const mod = await import(`./locales/${code}.js`);
  loaded[code] = mod.default;
  return loaded[code];
}

export async function setLocale(code) {
  const meta = LOCALES.find((l) => l.code === code) || LOCALES[0];
  const dict = await loadDict(meta.code).catch(() => en);
  currentCode = meta.code;
  currentDict = dict;
  numberFmt = new Intl.NumberFormat(dict.meta?.intl || meta.code);

  const root = document.documentElement;
  root.lang = meta.code;
  root.dir = meta.dir;
  try {
    localStorage.setItem(STORAGE_KEY, meta.code);
  } catch {
    /* ignore */
  }

  applyDom(document);
  document.title = t('meta.title');
  listeners.forEach((fn) => fn(meta.code));
}

/** Translate with {var} interpolation. Falls back to English, then to the key. */
export function t(key, vars = {}) {
  const raw = currentDict[key] ?? en[key] ?? key;
  return String(raw).replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{${k}}`));
}

export function fmt(n) {
  return numberFmt.format(Number(n) || 0);
}

/** Bind translations to the DOM through data-i18n* attributes. */
export function applyDom(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n'));
  });
  for (const attr of ['placeholder', 'aria-label', 'title']) {
    root.querySelectorAll(`[data-i18n-${attr}]`).forEach((el) => {
      el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
    });
  }
}
