import { gsap } from 'gsap';
import { CARDS, LIMITS, WORLDS } from './ecosystem.js';
import { applyLanguage, fill } from './i18n.js';
import { STOPS } from './scroll.js';
import { createRoute } from './story.js';
import { TEXTS } from './texts.js';

const SVG = 'http://www.w3.org/2000/svg';
const stop = (anchor) => STOPS.find((s) => s.anchor === anchor);

// Откуда смотреть на предмет, пока открыта его карточка
const VIEWS = {
  sand: stop('sand'),
  moss: stop('moss'),
  beetles: stop('beetles'),
  mushrooms: stop('mushrooms'),
  bush: { azimuth: 340, elevation: 9, zoom: 0.66, lookY: 1.2 },
  stones: { azimuth: 166, elevation: 14, zoom: 0.6, lookY: 0.9 },
  jar: { azimuth: 328, elevation: 13, zoom: 1, lookY: 1.36 },
  chain: { azimuth: 146, elevation: 16, zoom: 0.72, lookY: 0.95 },
};
const CHAIN = ['chainSand', 'chainMoss', 'beetles', 'mushrooms'];
const CHAIN_CARDS = ['sand', 'moss', 'beetles', 'mushrooms'];

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export function createUi(world, ecosystem, stage) {
  const { focus, reducedMotion } = world;
  const { state } = ecosystem;
  const $ = (id) => document.getElementById(id);
  const drawer = $('drawer');
  const body = $('drawerBody');
  const heading = $('drawerTitle');
  let mode = null; // null | 'cards' | 'chain'
  let opener = null;

  /* ---------- камера ---------- */
  function lookAt(name) {
    const { azimuth, elevation, zoom, lookY, x = 0, z = 0 } = VIEWS[name];
    // поворачиваем к предмету по короткой дороге
    const from = focus.weight > 0 ? focus.azimuth : world.state.azimuth;
    const near = from + ((((azimuth - from) % 360) + 540) % 360) - 180;
    const to = { azimuth: near, elevation, zoom, lookY, x, z, side: -0.13 };
    gsap.killTweensOf(focus);
    if (reducedMotion) Object.assign(focus, to, { weight: 1 });
    else {
      if (focus.weight === 0) Object.assign(focus, to);
      gsap.to(focus, { ...to, weight: 1, duration: 1.1, ease: 'power2.inOut' });
    }
    world.wake();
  }
  function lookAway() {
    gsap.killTweensOf(focus);
    if (reducedMotion) focus.weight = 0;
    else gsap.to(focus, { weight: 0, duration: 0.9, ease: 'power2.inOut' });
    world.wake();
  }

  /* ---------- панель ---------- */
  function renderCards(t) {
    const card = t.card[state.card];
    const tabs = el('div', { className: 'tabs' });
    CARDS.forEach((id) => {
      const seen = state.seen.includes(id);
      const button = el('button', { type: 'button', className: 'btn tab', textContent: t.card[id].name });
      button.classList.toggle('is-seen', seen);
      button.setAttribute('aria-pressed', String(id === state.card));
      button.dataset.card = id;
      tabs.append(button);
    });
    const step = (id, shift, look) => {
      const button = el('button', { type: 'button', id, className: look, textContent: t[id] });
      button.dataset.card = CARDS[(CARDS.indexOf(state.card) + shift + CARDS.length) % CARDS.length];
      return button;
    };
    body.replaceChildren(
      tabs,
      el('h3', { textContent: card.name }),
      el('p', { className: 'say', textContent: card.text }),
      el('div', { className: 'foot' }, step('back', -1, 'btn'), step('next', 1, 'btn btn--main'), el('span', { textContent: fill(t.seen, { n: state.seen.length, all: CARDS.length }) })),
      el('p', { className: 'hint', textContent: t.hint }),
    );
  }
  function renderChain(t) {
    body.replaceChildren(el('p', { className: 'say', textContent: t.chainText }));
  }
  function render() {
    const t = TEXTS[state.lang];
    if (mode === 'cards') renderCards(t);
    if (mode === 'chain') renderChain(t);
    if (mode) heading.textContent = t[`${mode}Title`];
  }
  function sync() {
    drawer.hidden = !mode;
    document.body.classList.toggle('has-drawer', Boolean(mode));
    $('openCards').setAttribute('aria-expanded', String(mode === 'cards'));
    $('openChain').setAttribute('aria-expanded', String(mode === 'chain'));
    world.highlight(mode === 'chain' ? CHAIN_CARDS : mode === 'cards' ? [state.card] : []);
    chain.toggle(mode === 'chain');
  }
  function open(next, from) {
    if (mode === next) { close(); return; }
    mode = next;
    opener = from;
    if (mode === 'cards') ecosystem.openCard(state.card);
    render();
    sync();
    lookAt(mode === 'cards' ? state.card : 'chain');
    body.scrollTop = 0;
    heading.focus({ preventScroll: true });
  }
  function close() {
    if (!mode) return;
    mode = null;
    sync();
    body.replaceChildren();
    heading.textContent = '';
    $('chain').querySelectorAll('text').forEach((label) => { label.textContent = ''; });
    lookAway();
    opener?.focus({ preventScroll: true });
  }
  function showCard(id, focusOn) { // панель перерисована, фокус возвращаем на нажатую кнопку
    ecosystem.openCard(id); // подписка перерисует панель
    world.highlight([id]);
    lookAt(id);
    body.scrollTop = 0;
    if (focusOn) body.querySelector(focusOn).focus({ preventScroll: true });
  }

  $('openCards').addEventListener('click', (e) => open('cards', e.currentTarget));
  $('openChain').addEventListener('click', (e) => open('chain', e.currentTarget));
  $('closeDrawer').addEventListener('click', close);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  body.addEventListener('click', (e) => {
    const button = e.target.closest('[data-card]');
    if (button) showCard(button.dataset.card, button.id ? `#${button.id}` : `.tab[data-card="${button.dataset.card}"]`);
  });
  // пока карточки открыты, можно нажимать на сами предметы
  stage.addEventListener('click', (e) => {
    // путь события, а не closest: нажатая кнопка панели к этому моменту уже заменена новой
    if (mode !== 'cards' || e.composedPath().some((node) => node.classList?.contains('ui'))) return;
    const id = world.pickCard(e.clientX, e.clientY);
    if (id && id !== state.card) showCard(id);
  });
  // прокрутка страницы возвращает к обычному облёту
  let openedAt = 0;
  window.addEventListener('scroll', () => {
    if (!mode) { openedAt = window.scrollY; return; }
    if (Math.abs(window.scrollY - openedAt) > 80) close();
  }, { passive: true });

  /* ---------- финал: сломать звено и вернуть его ---------- */
  let pouring = null;
  let falling = 0;
  function pour() {
    if (reducedMotion) { ecosystem.breakLink('water'); return; }
    // пробка приоткрывается, капли падают, влага растёт, когда они долетели
    world.pour();
    pouring?.kill();
    pouring = gsap.timeline()
      .to(world.intro, { cork: 0.42, duration: 0.45, ease: 'power2.out' })
      .to(world.intro, { cork: 0, duration: 0.7, ease: 'power2.inOut' }, 1.9);
    falling = window.setTimeout(() => ecosystem.breakLink('water'), 650);
  }
  const breakers = [...document.querySelectorAll('[data-break]')];
  breakers.forEach((button) => button.addEventListener('click', () => {
    window.clearTimeout(falling);
    if (button.dataset.break === 'water') pour();
    else ecosystem.breakLink(button.dataset.break);
  }));
  $('mend').addEventListener('click', () => {
    window.clearTimeout(falling);
    const pressed = breakers.find((b) => b.dataset.break === state.broken);
    ecosystem.mend();
    pressed?.focus({ preventScroll: true }); // кнопка исчезла, фокус не должен потеряться
  });

  ecosystem.subscribe(({ broken, lang, seen }) => {
    const t = TEXTS[lang];
    const now = WORLDS[broken ?? 'whole'];
    const humidity = Math.round(now.wet * 100);
    if (document.documentElement.lang !== lang || !document.body.dataset.translated) {
      applyLanguage(lang);
      document.body.dataset.translated = 'yes';
    }
    document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
    breakers.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.break === broken)));
    $('finaleText').textContent = t.finaleText[broken ?? 'whole'];
    $('mend').hidden = !broken;
    $('again').hidden = Boolean(broken);
    $('balance').dataset.state = now.balance;
    $('balanceState').textContent = t.states[now.balance];
    $('meter').style.setProperty('--level', `${humidity}%`);
    $('meter').style.setProperty('--dry', `${LIMITS.dry}%`);
    $('meter').style.setProperty('--crowded', `${LIMITS.crowded}%`);
    $('meter').setAttribute('aria-valuenow', humidity);
    $('cardCount').textContent = `${seen.length}/${CARDS.length}`;
    world.setBroken(broken, now);
    render();
  });
  document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => ecosystem.setLang(b.dataset.lang)));

  /* ---------- круговорот: четыре звена и стрелки между ними ---------- */
  const chain = (() => {
    const svg = $('chain');
    const links = CHAIN.map(() => ({ route: createRoute(svg), points: null }));
    const nodes = CHAIN.map(() => {
      const [dot, plate, label] = ['circle', 'rect', 'text'].map((tag) => svg.appendChild(document.createElementNS(SVG, tag)));
      dot.setAttribute('class', 'node');
      plate.setAttribute('class', 'plate');
      plate.setAttribute('height', 24);
      label.setAttribute('class', 'name');
      return { dot, plate, label };
    });
    let on = false;
    let run = 0;
    let last = 0;

    function place() {
      if (!on) return;
      const t = TEXTS[state.lang];
      const at = CHAIN.map((name) => world.project(name));
      nodes.forEach(({ dot, plate, label }, i) => {
        dot.setAttribute('cx', at[i].x);
        dot.setAttribute('cy', at[i].y);
        dot.setAttribute('r', 6);
        const { name } = t.card[CHAIN_CARDS[i]];
        if (label.textContent !== name) {
          label.textContent = name;
          plate.setAttribute('width', label.getComputedTextLength() + 16);
        }
        const y = at[i].y + (i === 0 ? 32 : -16);
        label.setAttribute('x', at[i].x);
        label.setAttribute('y', y);
        plate.setAttribute('x', at[i].x - plate.getAttribute('width') / 2);
        plate.setAttribute('y', y - 18);
      });
      links.forEach((l, i) => {
        const [a, b] = [at[i], at[(i + 1) % at.length]];
        const bow = Math.min(70, Math.hypot(b.x - a.x, b.y - a.y) * 0.35);
        const middle = i === 3 // последняя дуга возвращается в песок снаружи
          ? { x: Math.max(a.x, b.x) + bow, y: (a.y + b.y) / 2 + bow }
          : { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - bow };
        l.points = [a, middle, b];
      });
      drawArrows();
    }
    const drawArrows = () => links.forEach(({ route, points }) => points && route.draw(points, 1, run));
    // Стрелки это SVG, поэтому бегут сами, не заставляя перерисовывать 3D-сцену.
    function tick(stamp) {
      if (!on) return;
      run = (run + Math.min(0.05, last ? (stamp - last) / 1000 : 0) * 0.32) % 1;
      last = stamp;
      drawArrows();
      requestAnimationFrame(tick);
    }
    return {
      place,
      toggle(next) {
        if (next === on) return;
        on = next;
        svg.classList.toggle('is-on', on);
        last = 0;
        if (on) {
          place();
          if (!reducedMotion) requestAnimationFrame(tick);
        }
      },
    };
  })();

  return { onFrame: chain.place };
}
