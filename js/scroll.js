import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);
// Панель адреса на телефоне меняет высоту окна: не пересчитываем из-за неё всю прокрутку.
ScrollTrigger.config({ ignoreMobileResize: true });

const SVG = 'http://www.w3.org/2000/svg';

// Шаги сюжета. x, z: предмет, на который смотрит камера; side: куда сдвинут кадр (доля ширины экрана).
export const STOPS = [
  { anchor: 'sand', azimuth: 16, elevation: 15, zoom: 0.56, lookY: 0.55, x: 0.12, z: 0.3, side: 0.15 },
  { anchor: 'moss', azimuth: 76, elevation: 12, zoom: 0.66, lookY: 1.2, x: 0.2, z: -0.05, side: 0.15 },
  { anchor: 'beetles', azimuth: 104, elevation: 24, zoom: 0.4, lookY: 0.72, x: 0.45, z: -0.12, side: 0.15 },
  { anchor: 'mushrooms', azimuth: 258, elevation: 12, zoom: 0.52, lookY: 0.86, x: -0.35, z: -0.05, side: 0.15 },
];

const STEP = 2.9; // длина одного шага на шкале прокрутки

const SHOWN = 'inset(-15% -5% -15% -5%)'; // с запасом, чтобы не срезать хвосты букв
const FOLDED_X = 'inset(-15% 105% -15% -5%)'; // свёрнуто к левому краю
const FOLDED_Y = 'inset(-15% -5% 115% -5%)'; // свёрнуто к верхнему краю
const FOLDED_UP = 'inset(115% -5% -15% -5%)'; // уходит снизу

const DAMPING = 0.08; // какую долю пути до прокрутки рассказ проходит за кадр при 60 FPS
const JUMP = 1.5 * STEP; // рассказ отстал сильнее: страницу перебросили далеко. Летим напрямую, а не мотаем сюжет
const FLIGHT = 1.4; // с
const MAX_SPEED = 7; // единиц таймлайна в секунду, почти два с половиной шага: быстрее мелькает

/** Вступление: контур сменился банкой, пробка поднимается, камера входит. Любое действие ускоряет его. */
export function createIntro(world) {
  const { intro } = world;
  const body = document.body;
  world.wake();
  const finish = () => {
    Object.assign(intro, { cork: 0, enter: 1 });
    body.className = 'is-ready';
  };
  if (intro.enter === 1 || window.scrollY > 40) { // вернулись на середину страницы: не задерживаем
    finish();
    return;
  }
  body.className = 'is-intro';
  const wake = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
  const hurry = () => tl.timeScale(5);
  const hero = document.querySelectorAll('#hero h1, #hero p');
  const tl = gsap.timeline({
    onComplete() {
      finish();
      gsap.set(hero, { clearProps: 'clipPath' });
      wake.forEach((type) => window.removeEventListener(type, hurry));
    },
  });
  wake.forEach((type) => window.addEventListener(type, hurry, { passive: true }));
  tl.set(hero, { clipPath: FOLDED_X }, 0)
    .to(intro, { cork: 0.8, duration: 1.3, ease: 'power2.inOut' }, 0.5) // после кроссфейда с экраном загрузки
    .to(intro, { enter: 1, duration: 2.2, ease: 'power2.inOut' }, 1.2)
    .to(intro, { cork: 0, duration: 1.1, ease: 'power2.inOut' }, 2.4) // пробка возвращается: внутри должно быть влажно
    .to(hero, { clipPath: SHOWN, duration: 0.8, ease: 'power3.inOut', stagger: 0.12 }, 2.6);
}

// кто герой шага и какой путь от него идёт (js/scene.js, js/story.js)
const CAST = {
  sand: { mark: 'markSand', path: 'pathSand' },
  moss: { mark: 'markGreen', path: 'pathLight' },
  beetles: { mark: 'markBeetles', path: 'pathMoss' },
  mushrooms: { mark: 'markMushrooms', path: 'pathBack' },
};

export function createScroll(world, stage, { reducedMotion }) {
  const { state } = world;
  const svg = document.getElementById('leaders');

  const captions = STOPS.map(({ anchor }) => {
    const el = stage.querySelector(`[data-anchor="${anchor}"]`);
    const halo = svg.appendChild(document.createElementNS(SVG, 'path'));
    halo.setAttribute('class', 'halo');
    const path = svg.appendChild(document.createElementNS(SVG, 'path'));
    const dot = svg.appendChild(document.createElementNS(SVG, 'circle'));
    [halo, path].forEach((line) => {
      line.setAttribute('pathLength', '1');
      line.setAttribute('stroke-dasharray', '1');
    });
    return { anchor, el, title: el.querySelector('h2'), text: document.createRange(), halo, path, dot, line: 0 };
  });

  // Весь рассказ на одном таймлайне. Сам он не идёт: его головку двигает drive() ниже.
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' }, onUpdate: () => world.wake() });

  // Текст разворачивается из маски; при reduced motion просто показывается целиком.
  const unfold = (el, at) => {
    const parts = [el.querySelector('h2'), ...el.querySelectorAll('p, button')];
    if (reducedMotion) return;
    parts.forEach((part, i) => {
      tl.fromTo(part, { clipPath: i ? FOLDED_Y : FOLDED_X }, { clipPath: SHOWN, duration: 0.35, ease: 'power2.out' }, at + i * 0.12);
    });
  };
  const fold = (el, at) => {
    if (!reducedMotion) tl.to([el.querySelector('h2'), el.querySelector('p')], { clipPath: FOLDED_UP, duration: 0.25, ease: 'power2.in' }, at);
  };
  const blink = reducedMotion ? 0.001 : 0.2; // прозрачность нужна только подложке на телефоне

  tl.to('#hero', { autoAlpha: 0, duration: 0.5 }, 0.35);

  STOPS.forEach((stop, i) => {
    const { anchor, azimuth, ...view } = stop;
    const at = 0.3 + i * STEP;
    const caption = captions[i];
    tl.to(state, { azimuth, ...view, duration: 1.2, ease: 'sine.inOut' }, at)
      .to(state, { azimuth: azimuth + 9, duration: STEP - 1.2 }, at + 1.2) // пока читают, камера чуть плывёт
      .to(caption.el, { opacity: 1, duration: blink }, at + 1.0)
      .to(caption, { line: 1, duration: 0.4, ease: 'power1.inOut' }, at + 1.05)
      .to(caption, { line: 0, duration: 0.25 }, at + STEP - 0.15)
      .to(caption.el, { opacity: 0, duration: blink }, at + STEP + 0.05);
    unfold(caption.el, at + 1.0);
    fold(caption.el, at + STEP - 0.15);
    const leave = at + STEP - 0.15;
    // герой шага подсвечен, пока о нём рассказ; на круге прочерчивается дуга к нему
    const { mark, path } = CAST[anchor];
    tl.to(state, { [mark]: 1, duration: 0.4 }, at + 0.8).to(state, { [mark]: 0, duration: 0.3 }, leave)
      .to(state, { [path]: 1, duration: 0.6, ease: 'power1.inOut' }, at + (anchor === 'mushrooms' ? 1.5 : 1.3))
      .to(state, { [path]: 0, duration: 0.15 }, leave);
    if (i > 0) tl.to(state, { ring: i, duration: 0.7 }, at + 0.3);
  });

  // что происходит с предметами по ходу рассказа
  const [sand, moss, beetles, mushrooms] = STOPS.map((_, i) => 0.3 + i * STEP);
  tl.to(state, { ringShown: 1, duration: 0.3 }, sand + 0.7)
    .to(state, { cut: 1, duration: 0.6, ease: 'power1.inOut' }, sand + 0.7).to(state, { cut: 0, duration: 0.4 }, sand + STEP - 0.05)
    .to(state, { light: 1, duration: 0.5 }, moss + 0.8).to(state, { light: 0, duration: 0.4 }, moss + STEP - 0.1)
    .to(state, { beetles: 1, duration: 0.1 }, beetles + 0.8).to(state, { beetles: 0, duration: 0.1 }, beetles + STEP - 0.1)
    .to(state, { eaten: 1, duration: 1.3 }, beetles + 1.1) // мох убывает под жучками...
    .to(state, { litter: 1, duration: 1 }, beetles + 1.4)
    .to(state, { litter: 0, duration: 0.9 }, mushrooms + 1.1) // ...грибы разбирают остатки...
    .to(state, { ring: 4, duration: 0.6 }, mushrooms + 1.6) // ...круг замыкается...
    .to(state, { eaten: 0, duration: 0.8 }, mushrooms + 1.8); // ...и мох отрастает

  const end = 0.3 + STOPS.length * STEP;
  tl.to(state, { azimuth: 328, elevation: 13, zoom: 1, lookY: 1.36, side: 0.17, x: 0, z: 0, duration: 1.8, ease: 'sine.inOut' }, end)
    .to(state, { night: 1, duration: 1.5 }, end + 0.3)
    .to(state, { finale: 1, duration: 0.01 }, end + 1.6) // дальше видно, цел ли круг
    .to('#dock', { autoAlpha: 1, duration: blink }, end + 1.75)
    .to('#finale', { autoAlpha: 1, duration: blink }, end + 1.75);
  unfold(document.getElementById('finale'), end + 1.75);
  tl.to({}, { duration: 0.5 });

  const length = tl.duration();
  let goal = 0; // куда просит прокрутка
  let head = 0; // где рассказ сейчас
  let mode = 'snap'; // snap: до показа сцены; follow: догоняем; wait: ждём конца большого прыжка; fly: летим
  let calmSince = 0;
  ScrollTrigger.create({
    trigger: '#track',
    start: 'top top',
    end: 'bottom bottom',
    onUpdate: (self) => { goal = self.progress * length; calmSince = performance.now(); },
    onRefresh: (self) => { goal = self.progress * length; },
  });
  const seek = (time) => {
    head = time;
    tl.time(time);
    fillBar(time);
    markStep(time);
  };

  /* ---------- где мы: полоска, «02 / 06» и кнопка «В начало» на телефоне ---------- */
  const rests = [0, ...STOPS.map((_, i) => 0.3 + i * STEP + 2.3), length]; // спокойная точка каждого шага
  const restFor = (time) => {
    if (time < 0.8) return 0;
    if (time > end + 0.9) return rests.length - 1;
    return Math.max(1, Math.min(STOPS.length, Math.floor((time - 0.3) / STEP) + 1));
  };
  const bar = document.getElementById('progress'); // --done: пройденная доля
  const counter = document.getElementById('step');
  const two = (n) => String(n).padStart(2, '0');
  const fillBar = (time) => { bar.style.setProperty('--done', (time / length).toFixed(4)); };
  const markStep = (time) => {
    const label = `${two(restFor(time) + 1)} / ${two(rests.length)}`;
    if (counter.textContent !== label) counter.textContent = label;
    stage.classList.toggle('is-under-way', restFor(time) > 0);
  };
  markStep(0);

  /* ---------- прямой перелёт между далёкими шагами ---------- */
  const blocks = ['#hero', '.caption', '.finale'].flatMap((q) => [...stage.querySelectorAll(q)]);
  const linesOf = (block) => [...block.querySelectorAll('h1, h2, p, button')];
  const lines = blocks.flatMap(linesOf);
  const dock = document.getElementById('dock');
  const shown = (el) => { const css = getComputedStyle(el); return css.visibility === 'visible' && css.opacity > 0.01; };
  const visibleLines = () => blocks.filter(shown).flatMap(linesOf);
  const fade = (vars) => {
    const targets = visibleLines();
    if (targets.length) gsap.to(targets, { ...vars, overwrite: true });
  };
  const hush = () => { // тексты гаснут по одному, выноски вместе с ними
    fade({ opacity: 0, duration: 0.3, stagger: 0.07, ease: 'power1.out' });
    gsap.to(svg, { opacity: 0, duration: 0.3 });
  };
  const speak = () => {
    fade({ opacity: 1, duration: 0.45, stagger: 0.15, ease: 'power1.inOut' });
    gsap.to(svg, { opacity: 1, duration: 0.45, delay: 0.3 });
  };

  const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];
  const hold = (e) => { if (e.type !== 'keydown' || SCROLL_KEYS.includes(e.key)) e.preventDefault(); };
  const lock = (on) => ['wheel', 'touchmove', 'keydown'].forEach((type) => {
    window[on ? 'addEventListener' : 'removeEventListener'](type, hold, { passive: false });
  });

  function fly(to, onLand) {
    mode = 'fly';
    lock(true);
    // подсматриваем, каким мир будет в конце пути, и возвращаемся: на экран это не попадает
    const from = { ...state };
    tl.time(to, true);
    const next = { ...state };
    tl.time(head, true);
    Object.assign(state, from);
    // полный оборот не нужен: 328 и -32 градуса это одна и та же точка
    const azimuth = next.azimuth + 360 * Math.round((from.azimuth - next.azimuth) / 360);
    if (world.isMorning() && next.night === 0) state.night = 0; // ночь уже скрыта утром, второй раз её не показываем

    if (restFor(to) === 0) stage.classList.remove('is-under-way'); // кнопка своё дело сделала
    const way = { time: head };
    hush();
    gsap.timeline({
      defaults: { duration: FLIGHT, ease: 'power2.inOut' },
      onUpdate: () => world.wake(),
      onComplete() {
        seek(to);
        Object.assign(state, next);
        mode = 'follow';
        lock(false);
        onLand?.();
      },
    })
      .to(state, { ...next, azimuth }, 0)
      .to(way, { time: to, onUpdate: () => fillBar(way.time) }, 0)
      .to(dock, { yPercent: 100, duration: 0.5, ease: 'power2.in' }, 0)
      .add(() => { // тексты погасли: незаметно переставляем рассказ на новое место
        const flying = { ...state };
        tl.time(to, true);
        Object.assign(state, flying);
        markStep(to);
        gsap.killTweensOf(lines, 'opacity');
        gsap.set(lines, { opacity: 0 });
      }, 0.62)
      .to(dock, { yPercent: 0, duration: 0.5, ease: 'power2.out' }, 0.9)
      .add(speak, 0.95);
  }

  /* ---------- reduced motion: шаг меняется сразу, под коротким затуханием ---------- */
  let rest = -1;
  let fading = 0;
  function cutTo() {
    if (restFor(goal) === rest || fading) return;
    stage.classList.add('is-fading');
    fading = window.setTimeout(() => {
      rest = restFor(goal);
      seek(rests[rest]);
      world.wake();
      fading = window.setTimeout(() => { // один-два кадра на перерисовку
        stage.classList.remove('is-fading');
        fading = 0;
      }, 50);
    }, 170);
  }

  function drive(_, elapsed) {
    if (mode === 'fly') return;
    if (reducedMotion) {
      if (mode !== 'snap') cutTo();
      else if (restFor(goal) !== rest) {
        rest = restFor(goal);
        seek(rests[rest]);
      }
      return;
    }
    const gap = goal - head;
    if (mode === 'snap') {
      if (gap) seek(goal);
      return;
    }
    if (mode === 'wait') {
      if (performance.now() - calmSince < 90) return; // страница ещё едет
      if (Math.abs(gap) > JUMP) fly(goal);
      else {
        mode = 'follow';
        speak();
      }
      return;
    }
    if (gap === 0) return;
    if (Math.abs(gap) > JUMP) {
      mode = 'wait';
      hush();
      return;
    }
    const share = 1 - (1 - DAMPING) ** (Math.min(elapsed, 50) * 0.06); // одинаково при 60 и 120 FPS
    const most = (MAX_SPEED * Math.min(elapsed, 50)) / 1000;
    seek(Math.abs(gap) < 0.001 ? goal : head + gsap.utils.clamp(-most, most, gap * share));
  }
  gsap.ticker.add(drive);

  /** «Пройти снова», «В начало», Home и End. Сцена прилипла к экрану, поэтому скачка самой страницы не видно. */
  function jump(to) {
    if (mode === 'fly') return;
    const place = () => window.scrollTo({ top: to ? document.documentElement.scrollHeight : 0, behavior: 'instant' });
    // инерция пальца могла увезти страницу, пока летели: ставим её на место ещё раз
    if (!reducedMotion && Math.abs(to - head) > 0.05) fly(to, () => { if (Math.abs(goal - to) > 0.05) place(); });
    place();
  }
  ['again', 'toTop'].forEach((id) => document.getElementById(id).addEventListener('click', () => jump(0)));
  window.addEventListener('keydown', (e) => {
    if (!['Home', 'End'].includes(e.key) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (mode === 'snap' || e.defaultPrevented || e.target.closest?.('.drawer')) return;
    e.preventDefault();
    jump(e.key === 'Home' ? 0 : length);
  });

  /** Каждый кадр протягивает выноски от заголовка к точке на модели. */
  function updateLeaders() {
    const box = stage.getBoundingClientRect();
    const portrait = world.isPortrait();
    captions.forEach((c) => {
      const visible = c.line > 0.001;
      c.halo.style.display = c.path.style.display = c.dot.style.display = visible ? '' : 'none';
      if (!visible) return;
      const r = c.title.getBoundingClientRect();
      c.text.selectNodeContents(c.title);
      const end = [...c.text.getClientRects()].at(-1) ?? r; // последняя строка заголовка: от неё и ведём линию
      const to = world.project(c.anchor);
      // предмет у края кадра или за ним: линия гаснет, подпись остаётся
      const inside = Math.min(to.x, box.width - to.x, to.y, box.height - to.y) - 8;
      [c.halo, c.path, c.dot].forEach((part) => { part.style.opacity = gsap.utils.clamp(0, 1, inside / 24); });
      let d;
      if (portrait) {
        // текст снизу: линия поднимается от заголовка
        const x = r.left - box.left + r.width / 2;
        const y = r.top - box.top - 6;
        const bend = Math.min(y - 12, to.y + Math.abs(to.x - x));
        d = `M${x} ${y}L${x} ${Math.max(bend, to.y)}L${to.x} ${to.y}`;
      } else {
        const x = end.right - box.left + 14;
        const y = end.top - box.top + end.height * 0.5;
        const room = Math.abs(to.x - x);
        const bend = x + Math.max(room - Math.abs(to.y - y), room * 0.3);
        d = `M${x} ${y}L${bend} ${y}L${to.x} ${to.y}`;
      }
      [c.halo, c.path].forEach((line) => {
        line.setAttribute('d', d);
        line.setAttribute('stroke-dashoffset', String(1 - c.line));
      });
      c.dot.setAttribute('cx', to.x);
      c.dot.setAttribute('cy', to.y);
      c.dot.setAttribute('r', String(5 * Math.max(0, (c.line - 0.8) / 0.2)));
    });
  }

  return { updateLeaders, timeline: tl, go: () => { mode = 'follow'; } };
}
