import * as THREE from 'three';

/* ---------- процедурные текстуры (canvas, без внешних файлов, не больше 1024 px) ---------- */

function random(seed) { // mulberry32: одинаковый рисунок при каждой загрузке
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Бесшовный шум на решётке cols x rows, координаты 0..1. */
function lattice(cols, rows, seed) {
  const rnd = random(seed);
  const v = Float32Array.from({ length: cols * rows }, rnd);
  return (x, y) => {
    const fx = x * cols;
    const fy = y * rows;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    let tx = fx - ix;
    let ty = fy - iy;
    tx *= tx * (3 - 2 * tx);
    ty *= ty * (3 - 2 * ty);
    const x0 = ix % cols;
    const x1 = (ix + 1) % cols;
    const y0 = (iy % rows) * cols;
    const y1 = ((iy + 1) % rows) * cols;
    const a = v[y0 + x0] + (v[y0 + x1] - v[y0 + x0]) * tx;
    const b = v[y1 + x0] + (v[y1 + x1] - v[y1 + x0]) * tx;
    return a + (b - a) * ty;
  };
}

function toTexture(data, w, h, srgb) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false; // как в glTF: v = 0 вверху
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Карта высот -> карта нормалей. */
function normalsFrom(height, w, h, strength) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = ((y + h - 1) % h) * w;
    const dn = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const dx = (height[y * w + ((x + w - 1) % w)] - height[y * w + ((x + 1) % w)]) * strength;
      const dy = (height[dn + x] - height[up + x]) * strength;
      const k = 127.5 / Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      out[i] = dx * k + 127.5;
      out[i + 1] = dy * k + 127.5;
      out[i + 2] = k + 127.5;
      out[i + 3] = 255;
    }
  }
  return toTexture(out, w, h, false);
}

/** Мелкое зерно для песка сверху, камней и пробки. */
export function grainNormal() {
  const size = 512;
  const rnd = random(7);
  let h = Float32Array.from({ length: size * size }, rnd);
  for (let pass = 0; pass < 2; pass++) { // сглаживание превращает белый шум в песчинки
    const src = h;
    h = new Float32Array(src.length);
    for (let y = 0; y < size; y++) {
      const u = ((y + size - 1) % size) * size;
      const c = y * size;
      const d = ((y + 1) % size) * size;
      for (let x = 0; x < size; x++) {
        const l = (x + size - 1) % size;
        const r = (x + 1) % size;
        h[c + x] = (src[u + x] + src[d + x] + src[c + l] + src[c + r] + src[c + x] * 2) / 6;
      }
    }
  }
  return normalsFrom(h, size, size, 5.5);
}

/** Слои грунта на боку: цвет и рельеф. Высота картинки = 0.7 м, внизу галька. */
export function strataTextures() {
  const W = 1024;
  const H = 256;
  const layers = [ // верхняя граница в метрах, цвет, крупность зерна
    [0.145, [84, 82, 76], 0], [0.225, [140, 95, 60], 0.9], [0.265, [227, 201, 154], 0.35], [0.345, [185, 130, 74], 0.8],
    [0.39, [240, 220, 180], 0.3], [0.455, [207, 159, 99], 0.6], [9, [230, 203, 152], 0.4],
  ];
  const fine = lattice(512, 128, 1);
  const mid = lattice(128, 40, 2);
  const broad = lattice(18, 10, 3);
  const COLS = 60;
  const ROWS = 15;
  const rnd = random(5);
  const pebbles = Array.from({ length: COLS * ROWS }, () => [0.2 + rnd() * 0.6, 0.2 + rnd() * 0.6, rnd()]);
  const color = new Uint8ClampedArray(W * H * 4);
  const height = new Float32Array(W * H);
  const wave = Float32Array.from({ length: W }, (_, x) => {
    const a = (x / W) * Math.PI * 2;
    return 0.009 * Math.sin(a * 2 + 1) + 0.007 * Math.sin(a * 3 + 4) + 0.004 * Math.sin(a * 7 + 2);
  });
  for (let y = 0; y < H; y++) {
    const z = 0.7 * (1 - (y + 0.5) / H);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      const f = fine(u, v);
      const m = mid(u, v);
      const edge = z + (f - 0.5) * 0.008 + (m - 0.5) * 0.012;
      let n = 0;
      while (edge > layers[n][0] + wave[x] * (1 + 0.35 * n)) n += 1;
      const [, rgb, grain] = layers[n];
      let shade = 0.86 + 0.16 * f + 0.14 * (m - 0.5) * grain * 2 + 0.16 * (broad(u, v) - 0.5);
      let bump = f * (0.35 + grain * 0.5) + m * grain * 0.7 + (n % 2 ? 0 : 0.25);
      if (n === 0) { // галька: ближайшая ячейка
        const cx = u * COLS;
        const cy = v * ROWS;
        let best = 9;
        let tone = 0;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const gx = Math.floor(cx) + i;
            const gy = Math.floor(cy) + j;
            const p = pebbles[((gy + ROWS) % ROWS) * COLS + ((gx + COLS) % COLS)];
            const d = Math.hypot(gx + p[0] - cx, gy + p[1] - cy);
            if (d < best) { best = d; tone = p[2]; }
          }
        }
        const round = Math.sqrt(Math.max(0, 1 - Math.min(1, best * 1.35) ** 2));
        shade = (0.32 + 0.85 * round) * (0.7 + 0.65 * tone);
        bump = round * 3 + f * 0.3;
      }
      const i = (y * W + x) * 4;
      color[i] = rgb[0] * shade;
      color[i + 1] = rgb[1] * shade;
      color[i + 2] = rgb[2] * shade;
      color[i + 3] = 255;
      height[y * W + x] = bump;
    }
  }
  return { map: toTexture(color, W, H, true), normalMap: normalsFrom(height, W, H, 1.1) };
}

/* ---------- добавки к стандартным материалам ---------- */

/**
 * Встраивает куски GLSL в материал three.js. Те же сдвиги вершин получает и материал теней.
 * vertex меняет `transformed`, color меняет `diffuseColor`, emissive меняет `totalEmissiveRadiance`.
 */
export function extend(mesh, key, { uniforms, head = '', vertex = '', fragmentHead = '', color = '', roughness = '', emissive = '', final = '' }) {
  const inject = (shader, withFragment) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${head}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex}`);
    if (!withFragment) return;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragmentHead}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${color}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${roughness}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${emissive}`)
      .replace('#include <opaque_fragment>', `${final}\n#include <opaque_fragment>`);
  };
  mesh.material.onBeforeCompile = (shader) => inject(shader, true);
  mesh.material.customProgramCacheKey = () => key;
  if (vertex && mesh.castShadow) {
    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    mesh.customDepthMaterial.onBeforeCompile = (shader) => inject(shader, false);
    mesh.customDepthMaterial.customProgramCacheKey = () => `${key}-depth`;
  }
}

/** Второй UV-слой из Blender -> атрибут part: x = номер детали, y = вес. */
export function readParts(geometry) {
  const uv = geometry.attributes.uv1 ?? geometry.attributes.uv;
  const part = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    part[i * 2] = Math.round(uv.getX(i));
    part[i * 2 + 1] = THREE.MathUtils.clamp(1 - uv.getY(i), 0, 1); // glTF переворачивает V
  }
  geometry.setAttribute('part', new THREE.BufferAttribute(part, 2));
}

export const WIND = `
  uniform float uTime; uniform float uBreeze;
  vec2 wind(vec3 p) {
    float gust = 0.65 + 0.35 * sin(uTime * 0.37 + p.x);
    return uBreeze * gust * vec2(sin(uTime * 1.1 + p.x * 2.0 + p.z * 1.4), cos(uTime * 0.9 + p.z * 2.2 + p.y));
  }`;

/** Стекло: френель, движущийся блик от окна, испарина. Дешевле, чем transmission. */
export function glassMaterial(color, uniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color, roughness: 0.05, metalness: 0, transparent: true,
    depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.3,
  });
  const mesh = { material: mat };
  extend(mesh, 'glass', {
    uniforms,
    head: 'varying vec3 vJar;',
    vertex: 'vJar = position;',
    fragmentHead: `
      varying vec3 vJar;
      uniform float uGlint; uniform float uFog; uniform float uMark;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float strip(float a, float at, float w) { return 1.0 - smoothstep(w * 0.35, w, abs(a - at)); }`,
    final: `
      vec3 toEye = normalize(vViewPosition);
      float rim = pow(1.0 - abs(dot(normal, toEye)), 2.6);
      float shine = max(max(totalSpecular.r, totalSpecular.g), totalSpecular.b);
      float alpha = mix(0.015, 0.5, rim) + min(shine, 1.0) * 0.45;
      vec3 outside = inverseTransformDirection(normal, viewMatrix);
      if (dot(outside.xz, vJar.xz) > 0.0 && gl_FrontFacing) {
        // Отражение высокого окна: зависит от направления взгляда, поэтому скользит при повороте
        vec3 r = inverseTransformDirection(reflect(-toEye, normal), viewMatrix);
        float turn = atan(r.x, r.z) + 1.25;
        turn = abs(mod(turn + PI, PI2) - PI);
        float ends = smoothstep(0.35, 0.8, vJar.y) * (1.0 - smoothstep(1.75, 2.12, vJar.y));
        float glint = (strip(turn, 0.0, 0.2) + 0.55 * strip(turn, 0.36, 0.09)) * ends * uGlint;
        outgoingLight = mix(outgoingLight, vec3(1.0), glint);
        alpha = max(alpha, glint * 0.3);
        if (uFog > 0.01) {
          vec2 cell = vec2(atan(vJar.x, vJar.z) * 26.0, vJar.y * 26.0);
          vec2 id = floor(cell);
          float size = hash(id);
          vec2 at = 0.3 + 0.4 * vec2(hash(id + 3.1), hash(id + 7.7));
          float drop = (1.0 - smoothstep(0.05, 0.06 + 0.24 * size, length(fract(cell) - at))) * step(0.45, size);
          float mist = smoothstep(0.7, 1.9, vJar.y) * (1.0 - smoothstep(2.0, 2.4, vJar.y));
          outgoingLight = mix(outgoingLight, vec3(0.93, 0.98, 0.97) * (0.25 + 0.75 * uGlint), uFog * mist * 0.6);
          alpha += uFog * mist * (0.2 + 0.4 * drop);
        }
      }
      outgoingLight += uMark * rim * vec3(0.3, 0.9, 0.6);
      diffuseColor.a = clamp(alpha + uMark * rim * 0.4, 0.0, 0.9);`,
  });
  return mat;
}
