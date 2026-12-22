import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  canBloom, createBeetle, createBloom, createCut, createFireflies, createFpsGuard, createLitter, createRain, createTouchables, createWindowBeam, loadBloom,
} from './effects.js';
import { WIND, extend, glassMaterial, grainNormal, readParts, strataTextures } from './materials.js';
import { FOV, START, isPortrait, placeEye } from './view.js';

const MODEL_URL = 'models/terrarium.glb';
const DRACO_URL = 'assets/draco/';
const RAD = Math.PI / 180;
const CUT = { at: 1 * RAD, half: 16 * RAD, inner: 0.5, floor: 0.09 }; // вырез в песке: направление, полуширина, глубина
const AWAKE = 12000; // мс: столько мир живёт после последнего действия, потом засыпает
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
const pause = (ms = 0) => new Promise((done) => setTimeout(done, ms)); // отдаёт главный поток: экран загрузки не замирает

// Время суток: 0 = день, 0.5 = закат, 1 = ночь
const SKY = [
  { bg: '#c6dcd3', sun: '#fff3dc', sunI: 3.4, hemi: '#e8f4f0', ground: '#b79a72', hemiI: 1.1, env: 0.55, glass: '#4f7f6e', win: 0.55, beam: 0.34, glint: 1 },
  { bg: '#d99a78', sun: '#ff9a52', sunI: 2.8, hemi: '#f0b9a0', ground: '#7a5548', hemiI: 0.7, env: 0.35, glass: '#8a5a50', win: 0.9, beam: 0.42, glint: 0.8 },
  { bg: '#0d1d2b', sun: '#8fb4e8', sunI: 0.75, hemi: '#3f6690', ground: '#12202a', hemiI: 0.5, env: 0.1, glass: '#9cc4da', win: 0, beam: 0.05, glint: 0.22 },
].map((s) => ({
  ...s,
  bg: new THREE.Color(s.bg), sun: new THREE.Color(s.sun), hemi: new THREE.Color(s.hemi),
  ground: new THREE.Color(s.ground), glass: new THREE.Color(s.glass),
}));

// Утро после поломки: без ночной жизни, зато видно, что стало с миром
const DAWN = {
  water: { bg: '#a3bcc2', sun: '#dfeaf0', hemi: '#dcebf0', ground: '#7d8a86' },
  beetles: { bg: '#b3c596', sun: '#f3f2cf', hemi: '#e3efcf', ground: '#7f8a5a' },
  dry: { bg: '#e0c899', sun: '#ffdf9e', hemi: '#fbeccb', ground: '#b58a55' },
};
Object.values(DAWN).forEach((d) => {
  Object.keys(d).forEach((key) => { d[key] = new THREE.Color(d[key]); });
  Object.assign(d, { sunI: 3, hemiI: 1, env: 0.5, glass: SKY[0].glass, win: 0.25, beam: 0.12, glint: 0.8 });
});

/** Мягкое круглое пятно: для тени под банкой, свечения и светлячков. */
function radialTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export async function createScene(canvas, stage, { reducedMotion, climate, onProgress }) {
  // Модель качаем первой, остальное готовим, пока она едет.
  const manager = new THREE.LoadingManager();
  let files = { done: 0, all: 1 };
  let modelShare = 0; // доля самой модели, пока она в пути
  const report = () => onProgress?.(Math.min(1, (files.done + (files.done < files.all ? modelShare : 0)) / files.all));
  manager.onProgress = (url, done, all) => {
    files = { done, all };
    report();
  };
  const draco = new DRACOLoader(manager).setDecoderPath(DRACO_URL).setWorkerLimit(2).preload();
  const loading = new GLTFLoader(manager).setDRACOLoader(draco).loadAsync(MODEL_URL, (e) => {
    if (e.lengthComputable) modelShare = e.loaded / e.total;
    report();
  });
  loading.catch(() => {}); // ошибку поймает await ниже

  const compact = window.matchMedia('(pointer: coarse)').matches;
  const bloomCode = compact || reducedMotion ? null : loadBloom().catch(() => null);
  await pause();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, compact ? 1.5 : 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = !compact;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // пересчитываем сами, через кадр

  const scene = new THREE.Scene();
  scene.background = SKY[0].bg.clone();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  await pause();

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);

  // --- свет: тени даёт только солнце, на телефоне их нет ---
  const sun = new THREE.DirectionalLight();
  sun.position.set(-3.2, 5.2, 3.4);
  sun.target.position.set(0, 0.8, 0);
  sun.castShadow = !compact;
  sun.shadow.mapSize.setScalar(2048);
  Object.assign(sun.shadow.camera, { left: -2.2, right: 2.2, top: 2.2, bottom: -2.2, near: 1, far: 14 });
  sun.shadow.normalBias = 0.015;
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  const hemi = new THREE.HemisphereLight();
  const glow = new THREE.PointLight('#7dffc4', 0, 2.6, 1.6);
  scene.add(sun, sun.target, hemi, glow);

  const grain = grainNormal();
  await pause();
  const strata = strataTextures();

  // --- модель ---
  const model = (await loading).scene;
  draco.dispose();
  await pause();
  scene.add(model);
  const get = (name) => {
    const node = model.getObjectByName(name);
    if (!node) throw new Error(`В модели нет объекта ${name}`);
    return node;
  };
  const partsOf = (mesh) => JSON.parse(mesh.userData.parts);
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = !['Sand', 'Sand_Side', 'Glass'].includes(o.material.name);
    o.receiveShadow = o.material.name !== 'Glass';
  });

  // --- материалы: общие числа для шейдеров ---
  const shared = {
    uTime: { value: 0 }, uBreeze: { value: reducedMotion ? 0 : 1 }, uWet: { value: climate.wet }, uDark: { value: 0 }, uFed: { value: climate.fed },
    uCut: { value: 0 }, uEaten: { value: 0 },
  };
  const marks = {}; // подсветка для карточек и цепочки: id -> { uniform, goal }
  const mark = (id) => {
    marks[id] ??= { uniform: { value: 0 }, goal: 0, panel: 0 };
    return marks[id].uniform;
  };
  const useGrain = (mesh, strength) => {
    mesh.material.normalMap = grain;
    mesh.material.normalScale.setScalar(strength);
  };

  const stones = get('Stones');
  const mushrooms = get('Mushrooms');
  const moss = get('Moss');
  const bush = get('Bush');
  const stoneParts = partsOf(stones);
  const mushroomParts = partsOf(mushrooms);
  const mossParts = partsOf(moss);
  [stones, mushrooms, moss, bush, ...['Beetle_01', 'Beetle_02', 'Beetle_03'].map(get)].forEach((o) => readParts(o.geometry));
  stones.userData.lift = new Float32Array(stoneParts.length);
  mushrooms.userData.lift = new Float32Array(mushroomParts.length);

  const HUNGRY = 0.7; // во сколько раз съёживаются голодные грибы
  const liftHead = (n) => `attribute vec2 part; uniform float uLift[${n}]; varying float vHover; varying float vKind;`;
  const liftBody = 'int id = int(part.x + 0.5); transformed.y += uLift[id] * 0.055; vHover = uLift[id]; vKind = part.y;';
  useGrain(stones, 0.55);
  extend(stones, 'stones', {
    uniforms: { ...shared, uLift: { value: stones.userData.lift }, uMark: mark('stones') },
    head: liftHead(stoneParts.length), vertex: liftBody,
    fragmentHead: 'varying float vHover; uniform float uWet; uniform float uMark;',
    color: 'diffuseColor.rgb *= mix(1.04, 0.78, uWet);',
    roughness: 'roughnessFactor *= mix(1.0, 0.7, uWet);',
    emissive: 'totalEmissiveRadiance += vec3(1.0, 0.57, 0.19) * 0.3 * max(vHover, uMark * 0.7);',
  });
  extend(mushrooms, 'mushrooms', {
    uniforms: { ...shared, uLift: { value: mushrooms.userData.lift }, uMark: mark('mushrooms'), uPivot: { value: mushroomParts.map((p) => new THREE.Vector3(...p.pivot)) } },
    head: `${liftHead(mushroomParts.length)} uniform float uFed; uniform vec3 uPivot[${mushroomParts.length}];`,
    vertex: `
      ${liftBody}
      transformed = uPivot[id] + (transformed - uPivot[id]) * mix(${HUNGRY}, 1.0, uFed); // голодные грибы съёживаются`,
    fragmentHead: 'varying float vHover; varying float vKind; uniform float uDark; uniform float uMark; uniform float uFed;',
    color: 'diffuseColor.rgb = mix(vec3(0.62, 0.5, 0.4) * dot(diffuseColor.rgb, vec3(0.5, 0.4, 0.1)), diffuseColor.rgb, mix(0.25, 1.0, uFed));',
    roughness: 'roughnessFactor = vKind < 0.25 ? 0.35 : 0.75;',
    emissive: `
      float lit = 0.45 * max(vHover, uMark * 0.7);
      totalEmissiveRadiance += vKind < 0.25 ? vec3(1.0, 0.102, 0.023) * (0.28 * uDark + lit)
        : vKind < 0.75 ? vec3(0.153, 1.0, 0.491) * (0.9 * uDark + lit)
        : vec3(0.095, 0.694, 0.352) * (0.22 * uDark + lit);`,
  });
  const BITTEN = 0.45; // какую долю подушки съедают за шаг «Кто ест?»
  const growth = { value: climate.growth };
  extend(moss, 'moss', {
    uniforms: { ...shared, uGrow: growth, uPivot: { value: mossParts.map((p) => new THREE.Vector3(...p.pivot)) }, uMark: mark('moss') },
    head: `attribute vec2 part; uniform float uGrow; uniform float uEaten; uniform vec3 uPivot[${mossParts.length}]; ${WIND}`,
    vertex: `
      int cushion = int(part.x + 0.5);
      vec3 pivot = uPivot[cushion];
      float size = uGrow * (cushion == 0 || cushion == 3 ? 1.0 - ${BITTEN} * uEaten : 1.0); // эти две подушки едят жучки
      transformed -= pivot;
      transformed.y *= transformed.y > 0.0 ? size : 1.0;
      transformed.xz *= 1.0 + (size - 1.0) * 0.4;
      transformed += pivot;
      transformed.xz += wind(transformed * 3.0) * part.y * 0.007;
      transformed.xz *= min(1.0, 0.935 / max(0.001, length(transformed.xz))); // не протыкаем стекло`,
    fragmentHead: 'uniform float uGrow; uniform float uMark;',
    color: `
      float thirst = clamp((0.95 - uGrow) / 0.27, 0.0, 1.0);
      float grey = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.7, 1.15, 0.5) * grey, thirst * 0.85);`,
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uMark * 0.8;',
  });
  extend(bush, 'bush', {
    uniforms: { ...shared, uMark: mark('bush') },
    head: `attribute vec2 part; ${WIND}`,
    vertex: `
      transformed.xz += wind(transformed) * part.y * 0.03;
      transformed.y += uBreeze * part.y * 0.006 * sin(uTime * 2.3 + dot(transformed, vec3(17.0, 11.0, 23.0)));`,
    fragmentHead: 'uniform float uMark;',
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uMark * 0.8;',
  });

  // Песок: сверху зерно, сбоку нарисованные слои. Влага поднимается снизу и темнит его.
  const sand = get('Sand');
  let sandTop = null;
  const wetSand = `
        float edge = 0.03 * sin(vPos.x * 9.0 + vPos.z * 5.0) + 0.02 * sin(vPos.z * 17.0);
        float damp = clamp((uWet * 1.15 - vPos.y * 0.9 + edge) / 0.3 + 0.35, 0.0, 1.0) * smoothstep(0.02, 0.5, uWet);
        diffuseColor.rgb *= mix(vec3(1.07, 1.04, 0.97), vec3(0.3, 0.235, 0.18), damp * mix(0.22, 1.0, uWet * uWet));`;
  const sandShader = {
    uniforms: { ...shared, uMark: mark('sand') },
    head: 'varying vec3 vPos;', vertex: 'vPos = position;',
    fragmentHead: 'varying vec3 vPos; uniform float uWet; uniform float uMark; uniform float uCut;',
    roughness: 'roughnessFactor = mix(roughnessFactor, 0.5, damp * uWet);',
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uMark * 0.45;',
  };
  sand.traverse((o) => {
    if (!o.isMesh) return;
    const side = o.material.name === 'Sand_Side';
    if (side) {
      Object.assign(o.material, { ...strata, vertexColors: false });
      o.material.normalScale.setScalar(1);
    } else {
      useGrain(o, 0.9);
      sandTop = o;
    }
    extend(o, side ? 'sand-side' : 'sand', {
      ...sandShader,
      color: `
        if (uCut > 0.0 && vPos.y > ${CUT.floor} && length(vPos.xz) > ${CUT.inner} && abs(atan(vPos.x, vPos.z) - ${CUT.at.toFixed(4)}) < uCut * ${CUT.half.toFixed(4)}) discard;
        ${wetSand}`,
    });
  });

  const cork = get('Jar_Cork');
  const corkY = cork.position.y;
  useGrain(cork, 0.7);
  const jar = get('Jar_Glass');
  const air = { uGlint: { value: 1 }, uFog: { value: 0 }, uMark: mark('jar') };
  const glass = glassMaterial(SKY[0].glass.clone(), air);
  jar.material = glass;
  jar.renderOrder = 3;
  model.updateMatrixWorld(true);

  await pause();

  // --- разрез песка и опавшие листья (js/effects.js) ---
  const cut = createCut({ scene, sandTop, strata, ...CUT });
  extend(cut.mesh, 'sand-cut', { ...sandShader, color: `${wetSand}\n diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.05, 0.5, vPos.y));` });
  const litter = createLitter({ scene, sandTop });

  // --- мягкая тень под дном ---
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 3.1),
    new THREE.MeshBasicMaterial({
      map: radialTexture([[0, 'rgba(8,28,22,.75)'], [0.6, 'rgba(8,28,22,.6)'], [0.72, 'rgba(8,28,22,.2)'], [1, 'rgba(8,28,22,0)']]),
      transparent: true, depthWrite: false, toneMapped: false,
    }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = -0.004;
  scene.add(contact);

  // --- луч из окна с пылью, капли полива (js/effects.js) ---
  const pixelRatio = renderer.getPixelRatio();
  const beam = reducedMotion ? null : createWindowBeam({ scene, count: compact ? 100 : 300, pixelRatio });
  const rain = reducedMotion ? null : createRain({ scene, count: compact ? 60 : 130, pixelRatio });

  // --- жучки: зелёный и синий едят мох, божья коровка гуляет; во влаге к трём добавляются ещё двое ---
  const beetleHead = 'attribute vec2 part; uniform float uStep; uniform float uGait; uniform float uReach;';
  const beetleBody = `
    int leg = int(part.x + 0.5);
    if (leg > 0) { // походка треножником: три лапки идут, три стоят
      float swing = uStep + float(leg % 2) * PI;
      transformed.z += sin(swing) * part.y * uReach * uGait;
      transformed.y += max(0.0, cos(swing)) * part.y * uReach * 0.7 * uGait;
    }`;
  function prepareBeetle(object, size) {
    object.material = object.material.clone();
    const step = { uStep: { value: 0 }, uGait: { value: 0 }, uReach: { value: size * 0.13 } };
    extend(object, 'beetle', {
      uniforms: { ...step, uMark: mark('beetles') },
      head: beetleHead, vertex: beetleBody,
      fragmentHead: 'uniform float uMark;',
      emissive: 'totalEmissiveRadiance += (diffuseColor.rgb + 0.03) * uMark * 0.8;',
    });
    return step;
  }
  const beetleOne = get('Beetle_01');
  const guest = (name, scale) => {
    const o = get('Beetle_03').clone();
    o.name = name;
    o.userData = { scale };
    o.visible = false;
    model.add(o);
    return o;
  };
  const loop = (x, z, rx, rz) => (a) => [x + Math.sin(a) * rx, z + Math.cos(a) * rz];
  const beetles = [];
  for (const b of [
    { object: beetleOne, size: 0.25, surfaces: [moss], phase: 0, calm: 0.012, run: 0.12, at: loop(0.6, -0.02, 0.09, 0.11), bites: true },
    { object: get('Beetle_02'), size: 0.2, surfaces: [sand], phase: 0.5, calm: 0.026, run: 0.16, at: loop(-0.08, 0.36, 0.15, 0.07) },
    { object: get('Beetle_03'), size: 0.19, surfaces: [moss], phase: 0.9, calm: 0.01, run: 0.09, at: loop(0.55, -0.43, 0.05, 0.05), bites: true },
    { object: guest('Beetle_04', 0.85), size: 0.2, surfaces: [moss], phase: 1.4, calm: 0.03, run: 0.15, at: loop(-0.58, 0.28, 0.08, 0.07), guest: true },
    { object: guest('Beetle_05', 0.75), size: 0.2, surfaces: [sand], phase: 2.2, calm: 0.028, run: 0.15, at: loop(-0.2, 0.62, 0.06, 0.05), guest: true },
  ]) {
    beetles.push({ ...b, step: prepareBeetle(b.object, b.size), walk: createBeetle(b), pop: b.guest ? 0 : 1 });
    await pause();
  }
  // сразу ставим всех на тропинки: при reduced motion они не ходят
  beetles.forEach((b) => b.walk.update(0, 5, 0, 0));

  // --- камни и грибы отзываются на курсор и касание ---
  const touchables = createTouchables({
    stage, canvas, camera, blockers: [bush],
    meshes: [{ mesh: stones, parts: stoneParts }, { mesh: mushrooms, parts: mushroomParts }],
  });

  // --- состояние, которым управляет прокрутка (js/scroll.js) и панели (js/ui.js) ---
  const state = {
    ...START, // азимут, наклон, приближение; x, z: предмет, на который смотрит камера
    night: 0,
    finale: 0, // 1 = дошли до финала: только здесь видно сломанное звено
    cut: 0, light: 0, beetles: 0, eaten: 0, litter: 0, // разрез, поток света, еда, съеденный мох, опавшие листья
    markSand: 0, markGreen: 0, markBeetles: 0, markMushrooms: 0, // подсветка героя шага
    pathSand: 0, pathLight: 0, pathMoss: 0, pathBack: 0, // пути, js/story.js
    ring: 0, ringShown: 0,
  };
  const STORY_MARKS = { sand: 'markSand', moss: 'markGreen', bush: 'markGreen', beetles: 'markBeetles', mushrooms: 'markMushrooms' };
  const focus = { weight: 0, azimuth: 0, elevation: 10, zoom: 0.7, lookY: 1, side: 0, x: 0, z: 0 }; // вид, который просит панель
  // Вступление: cork = высота пробки, enter = 1, когда камера вошла в сцену
  const intro = { cork: 0, enter: reducedMotion ? 1 : 0 };

  // --- ночь: светлячки, свечение грибов, bloom. Готовим под экраном загрузки, чтобы закат не дёргался ---
  let flies = null;
  let bloom = null;
  let halos = null;
  const stats = { fps: 0, calls: 0, frames: 0, asleep: false, bloom: 'loading' };

  function stopBloom(reason) {
    bloom?.dispose();
    bloom = null;
    flies?.setBloom(false);
    stats.bloom = reason;
  }
  function createHalos() {
    const soft = radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,.45)'], [1, 'rgba(255,255,255,0)']]);
    const geometry = new THREE.BufferGeometry();
    const spots = mushroomParts.map((p) => [p.top[0], p.top[1] - p.radius, p.top[2]]);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(spots.flat(), 3));
    geometry.setAttribute('size', new THREE.Float32BufferAttribute(mushroomParts.map((p) => p.radius * 6), 1));
    const uniforms = { map: { value: soft }, uDark: shared.uDark, uSize: { value: 1 } };
    const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute float size; uniform float uSize;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uSize / -mv.z;
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform float uDark;
        void main() {
          gl_FragColor = vec4(vec3(0.115, 1.0, 0.456), texture2D(map, gl_PointCoord).a * 0.3 * uDark);
          #include <colorspace_fragment>
        }`,
    }));
    points.renderOrder = 1;
    points.frustumCulled = false;
    return { points, uniforms };
  }
  function createNight() {
    const spark = radialTexture([[0, 'rgba(255,255,255,1)'], [0.22, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,.3)'], [1, 'rgba(255,255,255,0)']]);
    flies = createFireflies({ scene, softTexture: spark });
    flies.update(0, 1, false);
    halos = createHalos();
    scene.add(halos.points);
  }
  async function startBloom() {
    if (!bloomCode) { stats.bloom = compact ? 'off: phone' : 'off: reduced motion'; return; }
    if (!canBloom(renderer)) { stats.bloom = 'off: not supported'; return; }
    try {
      if (!(await bloomCode)) throw new Error('bloom');
      const made = await createBloom({ renderer, scene, camera, layer: flies.layer });
      made.resize(width, height);
      await pause();
      made.render(); // шейдеры и буферы готовы заранее
      bloom = made;
      flies.setBloom(true);
      stats.bloom = 'on';
    } catch {
      stopBloom('off: failed to load'); // ореолы светлячков нарисуют обычные точки
    }
  }
  /**
   * Проводит через видеокарту всё, что появится позже: разрез, листья, гостей, капли, светлячков, тени.
   * По одному предмету за раз, иначе первое появление каждого дёргало бы прокрутку.
   */
  async function warmUp() {
    const things = [];
    scene.traverse((o) => { if (o.isMesh || o.isPoints) things.push([o, o.visible]); });
    things.forEach(([o]) => { o.visible = false; });
    for (const [o] of things) {
      o.visible = true;
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      await pause();
    }
    things.forEach(([o, shown]) => { o.visible = shown; });
  }
  const guard = createFpsGuard((fps) => {
    if (bloom) stopBloom(`off: ${fps.toFixed(0)} fps`);
  });
  renderer.info.autoReset = false; // считаем вызовы за весь кадр, вместе с bloom

  // --- влажность ---
  let link = null; // сломанное звено
  let changed = climate; // мир с этой поломкой
  let dawn = 0; // 1 = круг разорван, вместо ночи утро
  let dawnSky = DAWN.dry;
  let panelOpen = false;
  const now = { ...climate };
  const broken = () => (state.finale > 0.5 ? link : null);
  let mist = 0; // испарина сразу после полива
  function applyClimate(dt) {
    let busy = false;
    const target = broken() ? changed : climate; // выше финала история идёт в целом мире
    if (broken()) dawnSky = DAWN[link];
    const morning = broken() ? 1 : 0;
    if (dawn !== morning) {
      dawn = Math.abs(morning - dawn) < 0.004 || reducedMotion ? morning : damp(dawn, morning, 2.4, dt);
      busy = true;
    }
    for (const key of ['wet', 'growth', 'vigor', 'fed']) {
      const gap = target[key] - now[key];
      if (Math.abs(gap) < 0.002 || reducedMotion) now[key] = target[key];
      else {
        now[key] = damp(now[key], target[key], 1.8, dt);
        busy = true;
      }
    }
    mist = mist < 0.01 ? 0 : damp(mist, 0, 0.5, dt);
    shared.uWet.value = now.wet;
    growth.value = now.growth;
    shared.uFed.value = now.fed;
    shared.uEaten.value = state.eaten;
    shared.uCut.value = state.cut;
    cut.update(state.cut);
    litter.update(state.litter);
    air.uFog.value = Math.min(1, smoothstep(now.wet, 0.5, 1) * 0.55 + mist);
    beetles.forEach((b, i) => {
      const goal = i < target.beetles ? 1 : 0;
      b.pop = Math.abs(goal - b.pop) < 0.01 || reducedMotion ? goal : damp(b.pop, goal, 4, dt);
      b.object.visible = b.pop > 0;
      b.object.scale.setScalar(Math.max(0.001, b.pop * (b.object.userData.scale ?? 1)));
      busy ||= b.pop !== goal;
    });
    Object.entries(marks).forEach(([id, m]) => {
      const gap = Math.abs(m.goal - m.panel);
      m.panel = gap < 0.01 || reducedMotion ? m.goal : damp(m.panel, m.goal, 7, dt);
      m.uniform.value = Math.max(m.panel, panelOpen ? 0 : (state[STORY_MARKS[id]] ?? 0) * 0.55);
      busy ||= gap >= 0.01;
    });
    return busy;
  }

  const root = document.documentElement;
  const mix = new THREE.Color();
  let dark = 0;
  let lastSky = '';
  function applySky() {
    const n = clamp(state.night, 0, 1);
    const key = `${n}|${dawn}|${link}`;
    if (key === lastSky) return;
    lastSky = key;
    const [a, b, t] = n < 0.5 ? [SKY[0], SKY[1], n * 2] : [SKY[1], SKY[2], n * 2 - 1];
    const d = dawnSky;
    const level = (name) => lerp(lerp(a[name], b[name], t), d[name], dawn);
    scene.background.lerpColors(a.bg, b.bg, t).lerp(d.bg, dawn);
    sun.color.lerpColors(a.sun, b.sun, t).lerp(d.sun, dawn);
    sun.intensity = level('sunI');
    hemi.color.lerpColors(a.hemi, b.hemi, t).lerp(d.hemi, dawn);
    hemi.groundColor.lerpColors(a.ground, b.ground, t).lerp(d.ground, dawn);
    hemi.intensity = level('hemiI');
    scene.environmentIntensity = level('env');
    beam?.setPower(level('win'), level('beam'));
    glass.color.lerpColors(a.glass, b.glass, t).lerp(d.glass, dawn);
    air.uGlint.value = level('glint');
    dark = smoothstep(n, 0.55, 1) * smoothstep(1 - dawn, 0.35, 1); // круг разорван: светлячки гаснут первыми
    shared.uDark.value = dark;
    glow.intensity = 1.5 * dark;
    root.style.setProperty('--bg', `#${mix.copy(scene.background).getHexString()}`);
    root.classList.toggle('is-dark', n > 0.5 && dawn < 0.5);
  }

  let width = 0;
  let height = 0;
  let portrait = false;
  function resize(force) {
    // Меряем холст, а не сцену: он не меняет высоту вместе с адресной строкой, и банка стоит на месте.
    if (force !== true && canvas.clientWidth === width && canvas.clientHeight === height) return;
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      renderer.setSize(width, height, false);
    }
    portrait = isPortrait(width, height);
    camera.aspect = width / height;
    beam?.resize(height, FOV);
    rain?.resize(height, FOV);
    if (halos) halos.uniforms.uSize.value = (height * pixelRatio) / (2 * Math.tan((FOV / 2) * RAD));
    bloom?.resize(width, height);
    wake();
  }

  const view = {};
  const lastEye = new THREE.Vector3();
  function placeCamera() {
    const w = focus.weight;
    for (const key of ['azimuth', 'elevation', 'zoom', 'lookY', 'side', 'x', 'z']) view[key] = lerp(state[key], focus[key], w);
    const eye = placeEye(view, { width, height, enter: intro.enter, panel: w });
    camera.position.set(...eye.position);
    camera.lookAt(...eye.target);
    camera.setViewOffset(width, height, eye.shiftX, eye.shiftY, width, height);
    camera.updateMatrixWorld();
    const moved = lastEye.distanceToSquared(camera.position) > 1e-8;
    lastEye.copy(camera.position);
    return moved;
  }

  // --- точки, к которым тянутся выноски и цепочка ---
  const wall = (deg, y) => new THREE.Vector3(Math.sin(deg * RAD) * 0.93, y, Math.cos(deg * RAD) * 0.93);
  const cap = mushroomParts[0];
  const anchors = {
    sand: new THREE.Vector3(0.0, 0.31, 0.52),
    moss: new THREE.Vector3(0.4, 1.2, 0.08), // лист куста
    mushrooms: new THREE.Vector3(cap.top[0], cap.top[1] - cap.radius * 0.5, cap.top[2]),
    chainSand: wall(150, 0.3),
    chainMoss: new THREE.Vector3(0.5, 0.66, -0.43),
    // пути по шагам: начало, изгиб, конец
    routeSandA: new THREE.Vector3(0.1, 0.24, 0.72), routeSandB: new THREE.Vector3(0.62, 0.2, 0.75), routeSandC: new THREE.Vector3(0.64, 0.62, 0.16),
    routeLightA: new THREE.Vector3(-0.8, 2.25, -0.42), routeLightB: new THREE.Vector3(-0.2, 2.0, -0.2), routeLightC: new THREE.Vector3(0.2, 1.4, -0.05),
    routeMossA: new THREE.Vector3(0.62, 0.6, -0.5), routeMossB: new THREE.Vector3(0.72, 1.05, -0.3),
    routeBackA: new THREE.Vector3(-0.66, 0.78, -0.16), routeBackB: new THREE.Vector3(-1.0, 0.75, -0.42), routeBackC: wall(246, 0.26),
  };
  glow.position.set(cap.top[0] - 0.05, cap.top[1] - cap.radius - 0.12, cap.top[2] + 0.1);
  const projected = new THREE.Vector3();

  // --- цикл: кадры рисуются, только пока что-то меняется ---
  let awakeUntil = 0;
  let running = false;
  let visible = true;
  let life = reducedMotion ? 0 : 1; // скорость местного времени: мир не обрывается, а засыпает
  let time = 0;
  let last = 0;
  let cameraMoved = true;

  function frame(stamp) {
    if (!visible) { running = false; return; }
    const delta = last ? (stamp - last) / 1000 : 0;
    last = stamp;
    const dt = Math.min(delta, 0.05);
    if (intro.enter === 1 && delta) guard(delta);

    const changing = applyClimate(dt);
    const wanted = stamp < awakeUntil || changing || intro.enter < 1 || rain?.falling;
    if (!reducedMotion) life = wanted ? Math.min(1, life + dt * 2) : Math.max(0, life - dt / 1.2);
    const step = dt * life;
    time += step;

    shared.uTime.value = time;
    beetles.forEach((b) => {
      if (!b.object.visible) return;
      // мох растёт или убывает под лапками: жучок поднимается и опускается вместе с ним
      const cushion = now.growth * (b.bites ? 1 - BITTEN * state.eaten : 1);
      const ride = b.surfaces[0] === moss ? (cushion - 1) * 0.19 : 0;
      const { phase, gait } = b.walk.update(time, step, state.beetles, ride, now.vigor);
      b.step.uStep.value = phase;
      b.step.uGait.value = gait;
    });
    if (!reducedMotion) {
      touchables.update(dt, cameraMoved);
      beam.update(time, state.light);
      rain.update(dt);
    }
    // солнце неподвижно, предметы двигаются медленно: теням хватает каждого второго кадра
    if (!compact && stats.frames % 2 === 0) renderer.shadowMap.needsUpdate = true;
    cork.position.y = corkY + intro.cork;
    cork.rotation.z = intro.cork * 0.16;
    applySky();
    root.classList.toggle('is-finale', state.finale > 0.5);
    if (halos) halos.points.visible = dark > 0;
    flies?.update(time, dark, !reducedMotion);
    cameraMoved = placeCamera();

    renderer.info.reset();
    renderer.render(scene, camera);
    if (bloom && dark > 0) bloom.render();
    stats.calls = renderer.info.render.calls;
    stats.frames += 1;
    if (delta > 0) stats.fps += (1 / delta - stats.fps) * 0.05;
    world.onFrame?.();

    if (!wanted && life === 0) {
      running = false;
      stats.asleep = true;
      return;
    }
    requestAnimationFrame(frame);
  }

  function wake(ms = reducedMotion ? 400 : AWAKE) {
    awakeUntil = Math.max(awakeUntil, performance.now() + ms);
    if (running || !visible || !world.started) return;
    running = true;
    stats.asleep = false;
    last = 0;
    requestAnimationFrame(frame);
  }

  let onScreen = true;
  const setVisible = () => {
    const next = onScreen && !document.hidden;
    if (next === visible) return;
    visible = next;
    if (visible) wake();
    else stats.asleep = true;
  };

  const world = {
    state,
    focus,
    intro,
    stats,
    reducedMotion,
    parts: { beetles, touchables, camera, now },
    started: false,
    onFrame: null,
    wake,
    isPortrait: () => portrait,
    size: () => ({ width, height }),
    project(name) {
      if (name === 'beetles') {
        projected.copy(beetleOne.position);
        projected.y += 0.08;
      } else projected.copy(anchors[name]);
      if (name === 'mushrooms') projected.y = lerp(lerp(cap.pivot[1], projected.y, HUNGRY), projected.y, now.fed) + touchables.lift('Mushroom_01');
      projected.project(camera);
      return { x: (projected.x * 0.5 + 0.5) * width, y: (-projected.y * 0.5 + 0.5) * height };
    },
    /** Ломает звено: name из DAWN и мир из js/ecosystem.js. null = круг цел. */
    setBroken(name, next) {
      link = name;
      changed = next;
      wake();
    },
    broken,
    /** true, когда утро после поломки полностью закрыло ночь. */
    isMorning: () => dawn > 0.98,
    highlight(ids) {
      panelOpen = ids.length > 0;
      Object.entries(marks).forEach(([id, m]) => { m.goal = ids.includes(id) ? 1 : 0; });
      wake();
    },
    pour() {
      if (!rain) return;
      rain.start();
      mist = 0.8;
      wake();
    },
    /** Какой жилец банки под точкой экрана: id карточки или null. */
    pickCard(x, y) {
      const groups = [[stones, 'stones'], [mushrooms, 'mushrooms'], [moss, 'moss'], [bush, 'bush'], [sand, 'sand'], [cork, 'jar'], ...beetles.filter((b) => b.object.visible).map((b) => [b.object, 'beetles'])];
      const hit = touchables.hitAt(x, y, groups.map(([o]) => o)) ?? touchables.hitAt(x, y, [jar]);
      if (!hit) return null;
      if (hit.object === jar) return 'jar';
      return groups.find(([o]) => o === hit.object || o === hit.object.parent)[1];
    },
    /** Готовит всё тяжёлое до показа сцены. onStep: доля готовности 0..1. */
    async start(onStep) {
      new ResizeObserver(resize).observe(canvas);
      new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; setVisible(); }).observe(stage);
      document.addEventListener('visibilitychange', setVisible);
      ['pointermove', 'pointerdown', 'touchmove', 'wheel', 'keydown'].forEach((type) => window.addEventListener(type, () => wake(), { passive: true }));
      window.addEventListener('scroll', () => wake(), { passive: true });
      resize();
      applySky();
      placeCamera();
      createNight();
      resize(true); // размеры точек для светлячков и ореолов
      await renderer.compileAsync(scene, camera); // шейдеры собирает драйвер в своих потоках
      onStep?.(0.5);
      await warmUp();
      onStep?.(0.8);
      const late = await Promise.race([startBloom(), pause(1500).then(() => 'late')]); // сеть подвела: bloom включится позже сам
      if (late) stats.bloom = 'loading';
      renderer.info.reset();
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      performance.mark('first-frame');
      world.started = true;
      wake();
    },
  };
  return world;
}
