/** Модель круговорота: он цел или в нём сломано одно звено. Без DOM и three.js. */

const KEY = 'terrarium:v1';
export const CARDS = ['sand', 'moss', 'bush', 'stones', 'beetles', 'mushrooms', 'jar'];
export const LIMITS = { dry: 28, crowded: 78 }; // границы на шкале влажности, %

/**
 * Что видно на сцене. growth: масштаб мха, vigor: скорость жучков, fed: сытость грибов 0..1, beetles: сколько жучков.
 */
export const WORLDS = {
  whole: { wet: 0.55, growth: 1, vigor: 1, fed: 1, beetles: 3, balance: 'stable' },
  water: { wet: 0.91, growth: 1.22, vigor: 1.8, fed: 1, beetles: 5, balance: 'crowded' },
  beetles: { wet: 0.55, growth: 1.4, vigor: 1, fed: 0, beetles: 0, balance: 'overgrown' },
  dry: { wet: 0.12, growth: 0.68, vigor: 0.3, fed: 0.2, beetles: 3, balance: 'dry' },
};
const BREAKS = ['water', 'beetles', 'dry'];

function load() {
  let saved = {};
  try {
    saved = JSON.parse(window.localStorage.getItem(KEY)) ?? {};
  } catch { /* хранилище запрещено или запись повреждена */ }
  return {
    broken: BREAKS.includes(saved.broken) ? saved.broken : null,
    seen: Array.isArray(saved.seen) ? CARDS.filter((id) => saved.seen.includes(id)) : [],
    card: CARDS.includes(saved.card) ? saved.card : CARDS[0],
    lang: saved.lang === 'en' ? 'en' : 'ru',
  };
}

export function createEcosystem() {
  const state = load();
  const listeners = new Set();
  const update = (patch) => {
    Object.assign(state, patch);
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* работаем без сохранения */ }
    listeners.forEach((fn) => fn(state));
  };
  return {
    state,
    subscribe(fn) { listeners.add(fn); fn(state); },
    /** Сухой банке полив возвращает круг, влажную он заливает. */
    breakLink: (name) => update({ broken: name === 'water' && state.broken === 'dry' ? null : name }),
    mend: () => update({ broken: null }),
    openCard: (card) => update({ card, seen: CARDS.filter((id) => id === card || state.seen.includes(id)) }),
    setLang: (lang) => update({ lang }),
  };
}
