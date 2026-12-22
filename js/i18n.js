import { TEXTS } from './texts.js';

/** Подставляет тексты из js/texts.js во все элементы с data-i18n / data-i18n-label. */
export function applyLanguage(lang) {
  const t = TEXTS[lang];
  document.documentElement.lang = lang;
  document.title = t.title;
  document.querySelector('meta[name="description"]').content = t.description;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t[el.dataset.i18n]; });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t[el.dataset.i18nLabel]));
}

export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);
