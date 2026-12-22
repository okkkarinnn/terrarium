/** Экран загрузки: контур банки на месте настоящей и выноска, которая тянется к пробке. */
import { FOV, START, isPortrait, placeEye } from './view.js';

const SVG = 'http://www.w3.org/2000/svg';
// Профиль из models/build_terrarium.py: [радиус, высота]
const JAR = [[0.75, 2.47], [0.7, 2.42], [0.7, 2.35], [0.73, 2.28], [0.86, 2.17], [0.94, 2.08], [0.985, 1.97], [1, 1.85], [1, 0.11]];
const FOOT = [[1, 0.11], [0.99, 0.08], [0.975, 0.05], [0.93, 0.015], [0.86, 0]]; // скруглённое дно
const CORK = [[0.627, 2.5], [0.665, 2.72], [0.65, 2.745]];
const SAND = [0.93, 0.52];

export function createLoaderArt(screen, { reducedMotion }) {
  const svg = screen.querySelector('svg');
  const name = screen.querySelector('.loader-name');
  const add = (tag, cls) => {
    const node = svg.appendChild(document.createElementNS(SVG, tag));
    node.setAttribute('class', cls);
    return node;
  };
  const jar = add('path', 'ghost');
  const line = add('path', 'thread');
  const dot = add('circle', 'thread-end');
  line.setAttribute('pathLength', '1');
  dot.setAttribute('r', 5);

  function draw() {
    const width = screen.clientWidth;
    const height = svg.getBoundingClientRect().height; // как у холста сцены: без учёта адресной строки
    const eye = placeEye(START, { width, height, enter: reducedMotion ? 1 : 0 });
    // Банка круглая, поэтому хватает угла наклона: азимут на контур не влияет.
    const focal = height / (2 * Math.tan((FOV / 2) * (Math.PI / 180)));
    const [sin, cos] = [Math.sin(eye.elevation), Math.cos(eye.elevation)];
    const at = (r, y, turn) => { // turn: 0 = правый край, PI/2 = к зрителю
      const x = Math.cos(turn) * r;
      const near = Math.sin(turn) * r;
      const up = y - eye.target[1];
      const depth = eye.distance - near * cos - up * sin;
      return [width / 2 - eye.shiftX + (x * focal) / depth, height / 2 - eye.shiftY - ((up * cos - near * sin) * focal) / depth];
    };
    const arc = (r, y, from, to, n = 24) => Array.from({ length: n + 1 }, (_, i) => at(r, y, from + ((to - from) * i) / n));
    const foot = Array.from({ length: 41 }, (_, i) => { // внешний край всех колец дна сразу
      const turn = Math.PI * (1 - i / 40);
      const reach = ([x, y]) => x * Math.cos(turn) * sin + y * Math.sin(turn);
      return FOOT.map(([r, y]) => at(r, y, turn)).reduce((a, b) => (reach(b) > reach(a) ? b : a));
    });
    const path = (points, close = '') => `M${points.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}${close}`;
    const side = (profile, turn) => profile.map(([r, y]) => at(r, y, turn));
    const [topR, topY] = CORK.at(-1);
    jar.setAttribute('d', [
      path([...side(JAR, Math.PI), ...foot, ...side([...JAR].reverse(), 0)]),
      path(arc(0.75, 2.47, Math.PI, 0)),
      path([...side(CORK, Math.PI), ...arc(topR, topY, Math.PI, Math.PI * 2), ...side([...CORK].reverse(), 0)]),
      path(arc(topR, topY, Math.PI, 0)),
      path(arc(...SAND, Math.PI, 0)),
    ].join(''));

    // Название стоит в стороне, от него выноска с изломом, как у подписей в банке
    const end = at(0.655, 2.62, isPortrait(width, height) ? Math.PI * 0.6 : Math.PI * 0.8);
    const box = { w: name.offsetWidth, h: name.offsetHeight };
    let d;
    if (isPortrait(width, height)) {
      const x = Math.max(16, end[0] - 72 - box.w / 2);
      const y = Math.max(48, end[1] - 168 - box.h);
      name.style.transform = `translate(${x}px, ${y}px)`;
      const from = [x + box.w / 2, y + box.h + 8];
      d = [from, [from[0], end[1] - Math.abs(end[0] - from[0])], end];
    } else {
      const y = end[1] - 72;
      const x = Math.max(24, end[0] - 232 - box.w);
      name.style.transform = `translate(${x}px, ${y - box.h / 2}px)`;
      d = [[x + box.w + 14, y], [end[0] - 72, y], end];
    }
    line.setAttribute('d', path(d));
    dot.setAttribute('cx', end[0]);
    dot.setAttribute('cy', end[1]);
  }

  // Название проявляется сразу своим шрифтом. Шрифт опоздал: остаётся запасной, без подмены на глазах.
  async function displayFont() {
    return (await document.fonts.load('600 40px "Yanone Kaffeesatz"', name.textContent)).length > 0;
  }
  Promise.race([displayFont().catch(() => false), new Promise((done) => setTimeout(done, 1200, false))]).then((ok) => {
    if (!ok) name.style.fontFamily = '"Arial Narrow", sans-serif';
    draw();
    screen.classList.add('is-named');
  });

  draw();
  const watch = new ResizeObserver(draw);
  watch.observe(svg);
  watch.observe(name); // сменился язык
  return {
    /** Сколько выноски прочерчено: 0..1. */
    reach(share) {
      line.style.strokeDashoffset = String(1 - share);
      dot.classList.toggle('is-on', share >= 1);
    },
    stop: () => watch.disconnect(),
  };
}
