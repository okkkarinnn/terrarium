/** Сюжет поверх сцены: пути, которые бегут от звена к звену, и схема круга в углу. */

const SVG = 'http://www.w3.org/2000/svg';
const ARROWS = 3; // стрелок на каждой линии

const make = (parent, tag, cls) => {
  const node = parent.appendChild(document.createElementNS(SVG, tag));
  node.setAttribute('class', cls);
  return node;
};

/** Дуга p -> r с контрольной точкой q и бегущими стрелками. shown: какая доля уже прочерчена. */
export function createRoute(svg, cls = '') {
  const group = make(svg, 'g', `route ${cls}`);
  const lines = [make(group, 'path', 'link-halo'), make(group, 'path', 'link')];
  const arrows = Array.from({ length: ARROWS }, () => make(group, 'path', 'arrow'));
  lines.forEach((line) => {
    line.setAttribute('pathLength', '1');
    line.setAttribute('stroke-dasharray', '1 1');
  });
  arrows.forEach((arrow) => arrow.setAttribute('d', 'M-8 -8L9 0L-8 8L-4 0Z'));
  return {
    draw([p, q, r], shown, run) {
      group.style.display = shown > 0.01 ? '' : 'none';
      if (shown <= 0.01) return;
      lines.forEach((line) => {
        line.setAttribute('d', `M${p.x} ${p.y}Q${q.x} ${q.y} ${r.x} ${r.y}`);
        line.setAttribute('stroke-dashoffset', String(1 - shown));
      });
      arrows.forEach((arrow, k) => {
        const s = (run + (k + 0.75) / ARROWS) % 1;
        const u = 1 - s;
        const x = u * u * p.x + 2 * u * s * q.x + s * s * r.x;
        const y = u * u * p.y + 2 * u * s * q.y + s * s * r.y;
        const angle = Math.atan2(u * (q.y - p.y) + s * (r.y - q.y), u * (q.x - p.x) + s * (r.x - q.x)) * (180 / Math.PI);
        arrow.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`);
        arrow.setAttribute('opacity', String(Math.max(0, Math.min(1, s * 8, u * 8, (shown - s) * 8))));
      });
    },
  };
}

// Что ломается в круге: номера дуг и звеньев (песок 0, мох и куст 1, жучки 2, грибы 3)
const BREAKS = { water: { arcs: [1], nodes: [] }, beetles: { arcs: [1, 2], nodes: [2] }, dry: { arcs: [0], nodes: [0] } };
const RING = { x: 150, y: 88, r: 54 };

function createRing(svg) {
  const names = ['ringSand', 'ringMoss', 'ringBeetles', 'ringMushrooms'];
  const at = (deg) => [RING.x + Math.cos((deg * Math.PI) / 180) * RING.r, RING.y + Math.sin((deg * Math.PI) / 180) * RING.r];
  const back = make(svg, 'circle', 'ring-back'); // подложка для телефона, где схема лежит поверх листьев
  Object.entries({ cx: RING.x, cy: RING.y, r: RING.r + 22 }).forEach(([name, value]) => back.setAttribute(name, value));
  // песок внизу, дальше по часовой стрелке
  const arcs = names.map((_, i) => {
    const from = 90 + i * 90;
    const [x1, y1] = at(from + 15);
    const [x2, y2] = at(from + 70);
    const group = make(svg, 'g', 'arc');
    const line = make(group, 'path', 'arc-line');
    line.setAttribute('d', `M${x1} ${y1}A${RING.r} ${RING.r} 0 0 1 ${x2} ${y2}`);
    line.setAttribute('pathLength', '1');
    const head = make(group, 'path', 'arc-head');
    head.setAttribute('d', 'M-5 -6L6 0L-5 6Z');
    head.setAttribute('transform', `translate(${x2} ${y2}) rotate(${from + 160})`);
    return { group, line, head };
  });
  const labels = [[0, 32, 'middle'], [-18, 7, 'end'], [0, -17, 'middle'], [18, 7, 'start']];
  const nodes = names.map((name, i) => {
    const [x, y] = at(90 + i * 90);
    const group = make(svg, 'g', 'knot');
    const dot = make(group, 'circle', 'knot-dot');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    const text = make(group, 'text', 'knot-name');
    text.setAttribute('x', x + labels[i][0]);
    text.setAttribute('y', y + labels[i][1]);
    text.setAttribute('text-anchor', labels[i][2]);
    text.dataset.i18n = name;
    return { group, dot };
  });
  let last = '';
  return (shown, progress, broken) => {
    const key = `${shown.toFixed(2)}|${progress.toFixed(3)}|${broken}`;
    if (key === last) return;
    last = key;
    svg.style.opacity = shown;
    const cut = BREAKS[broken];
    svg.classList.toggle('is-cut', Boolean(cut));
    arcs.forEach(({ group, line, head }, i) => {
      const part = Math.max(0, Math.min(1, progress - i));
      const torn = Boolean(cut?.arcs.includes(i));
      group.classList.toggle('is-torn', torn);
      line.setAttribute('stroke-dasharray', torn ? '0.12 0.14' : `${part} 2`);
      line.style.display = part > 0 ? '' : 'none';
      head.style.display = part > 0.95 && !torn ? '' : 'none';
    });
    const now = Math.floor(progress + 0.02);
    nodes.forEach(({ group, dot }, i) => {
      group.classList.toggle('is-met', i <= now);
      group.classList.toggle('is-now', i === now);
      group.classList.toggle('is-torn', Boolean(cut?.nodes.includes(i)));
      dot.setAttribute('r', i === now ? 9 : 6);
    });
  };
}

export function createStory(world) {
  const { state, reducedMotion } = world;
  const svg = document.getElementById('routes');
  const routes = [
    { key: 'pathSand', points: ['routeSandA', 'routeSandB', 'routeSandC'], route: createRoute(svg) },
    { key: 'pathLight', points: ['routeLightA', 'routeLightB', 'routeLightC'], route: createRoute(svg, 'route--light') },
    { key: 'pathMoss', points: ['routeMossA', 'routeMossB', 'beetles'], route: createRoute(svg) },
    { key: 'pathBack', points: ['routeBackA', 'routeBackB', 'routeBackC'], route: createRoute(svg) },
  ];
  const ring = createRing(document.getElementById('ring'));
  let run = 0;
  let last = 0;
  return {
    /** Вызывается из кадра сцены: когда мир спит, стрелки тоже стоят. */
    update() {
      const stamp = performance.now();
      if (!reducedMotion) run = (run + Math.min(0.05, (stamp - last) / 1000) * 0.32) % 1;
      last = stamp;
      routes.forEach(({ key, points, route }) => route.draw(state[key] > 0.01 ? points.map(world.project) : [], state[key], run));
      ring(state.ringShown, state.ring, world.broken());
    },
  };
}
