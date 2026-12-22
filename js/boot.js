/** Запускается первым и не зависит от CDN: тексты, экран загрузки и запасной вид. */
import { createEcosystem } from './ecosystem.js';
import { applyLanguage } from './i18n.js';
import { createLoaderArt } from './loader.js';

const SLOW = 8000; // мс: после этого появляется подсказка и «Повторить»

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const ecosystem = createEcosystem();
applyLanguage(ecosystem.state.lang);

const $ = (id) => document.getElementById(id);
const screen = $('loader');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const art = createLoaderArt(screen, { reducedMotion });
let reached = 0;

const slowTimer = setTimeout(() => { $('loaderSlow').hidden = false; }, SLOW);
document.querySelectorAll('[data-retry]').forEach((button) => button.addEventListener('click', () => window.location.reload()));

export const loader = {
  /** share: 0..1 по данным загрузки. Выноска только растёт. */
  progress(share) {
    reached = Math.max(reached, share);
    art.reach(reached);
    screen.setAttribute('aria-valuenow', Math.round(reached * 100));
  },
  /** Выноска доходит до пробки, и контур растворяется в настоящей банке. onReveal запускает вступление. */
  async leave(onReveal) {
    clearTimeout(slowTimer);
    loader.progress(1);
    await wait(reducedMotion ? 0 : 500);
    onReveal();
    screen.classList.add('is-gone');
    await wait(reducedMotion ? 200 : 700); // столько же длится переход в css/style.css
    screen.hidden = true;
    art.stop();
  },
};

/** Не загрузились библиотеки, модель или нет WebGL: страница остаётся читаемым текстом. */
window.showFallback = () => {
  clearTimeout(slowTimer);
  screen.hidden = true;
  art.stop();
  document.documentElement.style.removeProperty('--bg');
  document.body.className = 'is-failed';
};
$('main').addEventListener('error', window.showFallback); // CDN недоступен или файл на нём подменили
