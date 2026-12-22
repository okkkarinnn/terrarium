import * as THREE from 'three';

const { clamp, damp, smoothstep } = THREE.MathUtils;

const CELL = 0.04;
const grids = new WeakMap();
/** Треугольники меша, разложенные по клеткам в плане: чтобы искать точку под ногами, не перебирая весь мох. */
function gridOf(mesh) {
  if (grids.has(mesh)) return grids.get(mesh);
  const { index, attributes: { position } } = mesh.geometry;
  const v = new THREE.Vector3();
  const xyz = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray(xyz, i * 3);
  const count = index ? index.count : position.count;
  const cells = new Map();
  for (let i = 0; i < count; i += 3) {
    const [a, b, c] = index ? [index.getX(i) * 3, index.getX(i + 1) * 3, index.getX(i + 2) * 3] : [i * 3, i * 3 + 3, i * 3 + 6];
    const x1 = Math.floor(Math.max(xyz[a], xyz[b], xyz[c]) / CELL);
    const z1 = Math.floor(Math.max(xyz[a + 2], xyz[b + 2], xyz[c + 2]) / CELL);
    for (let x = Math.floor(Math.min(xyz[a], xyz[b], xyz[c]) / CELL); x <= x1; x++) {
      for (let z = Math.floor(Math.min(xyz[a + 2], xyz[b + 2], xyz[c + 2]) / CELL); z <= z1; z++) {
        const key = x * 1000 + z;
        const list = cells.get(key);
        if (list) list.push(a, b, c);
        else cells.set(key, [a, b, c]);
      }
    }
  }
  const grid = { xyz, cells };
  grids.set(mesh, grid);
  return grid;
}
/** Верхняя точка поверхностей под (x, z): { point, normal } или null. */
function groundAt(surfaces, x, z) {
  let best = null;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  surfaces.forEach((surface) => surface.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const { xyz, cells } = gridOf(mesh);
    const list = cells.get(Math.floor(x / CELL) * 1000 + Math.floor(z / CELL)) ?? [];
    for (let i = 0; i < list.length; i += 3) {
      const [p, q, r] = [list[i], list[i + 1], list[i + 2]];
      const area = (xyz[q] - xyz[p]) * (xyz[r + 2] - xyz[p + 2]) - (xyz[r] - xyz[p]) * (xyz[q + 2] - xyz[p + 2]);
      if (area >= 0) continue; // грань смотрит вниз
      const u = ((xyz[q] - x) * (xyz[r + 2] - z) - (xyz[r] - x) * (xyz[q + 2] - z)) / area;
      const w = ((xyz[r] - x) * (xyz[p + 2] - z) - (xyz[p] - x) * (xyz[r + 2] - z)) / area;
      if (u < 0 || w < 0 || u + w > 1) continue;
      const y = u * xyz[p + 1] + w * xyz[q + 1] + (1 - u - w) * xyz[r + 1];
      if (best && y <= best.point.y) continue;
      a.fromArray(xyz, p);
      b.fromArray(xyz, q).sub(a);
      c.fromArray(xyz, r).sub(a);
      best = { point: new THREE.Vector3(x, y, z), normal: b.clone().cross(c).normalize() };
    }
  }));
  return best;
}

/** Луч из окна и пылинки в нём. Пылинки движутся в шейдере, процессор не занят. */
export function createWindowBeam({ scene, count, pixelRatio }) {
  const from = new THREE.Vector3(-3.4, 4.2, -1.2);
  const target = new THREE.Vector3(0, 0.75, 0);
  const dir = target.clone().sub(from).normalize();
  const LENGTH = 6.4;
  const RADIUS = 0.95;

  const light = new THREE.DirectionalLight('#ffedc8', 0); // без теней: их даёт солнце
  light.position.copy(from);
  light.target.position.copy(target);

  const group = new THREE.Group(); // ось Y группы идёт вдоль луча, 0 = центр банки
  group.position.copy(target);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);

  const uniforms = {
    uTime: { value: 0 }, uPower: { value: 0 }, uColor: { value: new THREE.Color('#fff6dc') },
    uSize: { value: 1 }, uLength: { value: LENGTH }, uRadius: { value: RADIUS },
    uFlow: { value: 0 }, uDrift: { value: 0 }, // поток света: пылинки быстро летят к листьям
  };
  let lastTime = 0;
  const common = { uniforms, transparent: true, depthWrite: false };

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(RADIUS * 0.8, RADIUS * 1.15, LENGTH, 40, 1, true).translate(0, LENGTH / 2 - 0.9, 0),
    new THREE.ShaderMaterial({
      ...common,
      vertexShader: `
        varying vec3 vN; varying vec3 vV; varying float vAlong; varying float vY;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalMatrix * normal; vV = -mv.xyz; vAlong = uv.y;
          vY = (modelMatrix * vec4(position, 1.0)).y;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uPower; uniform float uFlow;
        varying vec3 vN; varying vec3 vV; varying float vAlong; varying float vY;
        void main() {
          float core = pow(abs(dot(normalize(vN), normalize(vV))), 1.8);
          float ends = smoothstep(0.16, 0.6, vAlong) * smoothstep(1.0, 0.55, vAlong) * smoothstep(0.0, 0.5, vY);
          gl_FragColor = vec4(uColor, core * ends * uPower * (1.0 + uFlow));
          #include <colorspace_fragment>
        }`,
    }),
  );
  shaft.renderOrder = 2;

  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const dust = new THREE.Points(geometry, new THREE.ShaderMaterial({
    ...common,
    vertexShader: `
      attribute vec4 seed;
      uniform float uTime; uniform float uSize; uniform float uLength; uniform float uRadius; uniform float uDrift; uniform float uFlow;
      varying float vA;
      void main() {
        float along = fract(seed.x - uDrift * (0.006 + 0.008 * seed.w));
        float a = seed.y * 6.2832 + uTime * (seed.w - 0.5) * 0.12;
        float r = sqrt(seed.z) * uRadius;
        vec3 p = vec3(cos(a) * r, along * uLength - 0.9, sin(a) * r);
        p.x += 0.09 * sin(uTime * 0.31 + seed.y * 40.0);
        p.z += 0.09 * cos(uTime * 0.27 + seed.w * 40.0);
        vec4 world = modelMatrix * vec4(p, 1.0);
        vec4 mv = viewMatrix * world;
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((0.02 + 0.034 * seed.w * seed.w) * (1.0 + 0.5 * uFlow) * uSize / -mv.z, 1.5, 16.0);
        float twinkle = 0.55 + 0.45 * sin(uTime * (0.5 + seed.z) + seed.x * 50.0);
        vA = twinkle * smoothstep(0.0, 0.08, along) * smoothstep(1.0, 0.8, along) * smoothstep(0.02, 0.3, world.y);
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uPower;
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(uColor, smoothstep(0.5, 0.1, d) * vA * min(1.0, uPower * 3.2));
        #include <colorspace_fragment>
      }`,
  }));
  dust.frustumCulled = false;
  dust.renderOrder = 4;
  group.add(shaft, dust);
  scene.add(light, light.target, group);

  return {
    setPower(lightPower, beamPower) {
      light.intensity = lightPower;
      uniforms.uPower.value = beamPower;
      group.visible = beamPower > 0.005;
    },
    // высота экрана в пикселях / высота кадра на расстоянии 1
    resize(height, fov) { uniforms.uSize.value = (height * pixelRatio) / (2 * Math.tan((fov / 2) * THREE.MathUtils.DEG2RAD)); },
    update(time, flow) {
      uniforms.uDrift.value += (time - lastTime) * (1 + flow * 16);
      lastTime = uniforms.uTime.value = time;
      uniforms.uFlow.value = flow;
    },
  };
}

/** Светлячки: светящиеся сферы, у каждого свой ритм мигания. Без bloom ореол рисуют мягкие точки. */
export function createFireflies({ scene, softTexture, count = 18 }) {
  const BLOOM_LAYER = 1;
  const spheres = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.013, 2), new THREE.MeshBasicMaterial(), count);
  spheres.frustumCulled = false;
  spheres.layers.enable(BLOOM_LAYER);

  const geometry = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const col = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute('position', pos);
  geometry.setAttribute('color', col);
  const halos = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: 0.24, map: softTexture, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  halos.frustumCulled = false;
  halos.renderOrder = 2;
  scene.add(spheres, halos);

  const base = new THREE.Color('#ffd35c');
  const color = new THREE.Color();
  const matrix = new THREE.Matrix4();
  let haloShare = 1;

  return {
    layer: BLOOM_LAYER,
    setBloom(on) { haloShare = on ? 0.25 : 1; },
    update(time, dark, blink) {
      spheres.visible = halos.visible = dark > 0;
      if (dark <= 0) return;
      for (let i = 0; i < count; i++) {
        const a = i * 2.4 + time * (0.1 + (i % 5) * 0.025) * (i % 2 ? 1 : -1);
        const r = 0.42 + 0.36 * Math.sin(i * 1.7 + time * 0.23);
        const x = Math.cos(a) * r;
        const y = 1.3 + 0.5 * Math.sin(i * 2.9 + time * (0.21 + (i % 3) * 0.06));
        const z = Math.sin(a) * r;
        const wave = 0.5 + 0.5 * Math.sin(time * (0.7 + (i % 7) * 0.13) + i * 1.93);
        const lit = dark * (blink ? 0.06 + 0.94 * smoothstep(wave, 0.25, 0.85) : 0.8);
        spheres.setMatrixAt(i, matrix.makeTranslation(x, y, z));
        spheres.setColorAt(i, color.copy(base).multiplyScalar(lit * 3));
        pos.setXYZ(i, x, y, z);
        color.copy(base).multiplyScalar(lit * haloShare);
        col.setXYZ(i, color.r, color.g, color.b);
      }
      spheres.instanceMatrix.needsUpdate = spheres.instanceColor.needsUpdate = true;
      pos.needsUpdate = col.needsUpdate = true;
    },
  };
}

/** Тянет ли устройство bloom: нужны буферы с плавающей точкой, MSAA и запас по текстурам. */
export function canBloom(renderer) {
  const { maxTextureSize, maxSamples } = renderer.capabilities;
  return maxTextureSize >= 8192 && maxSamples >= 4 && renderer.extensions.has('EXT_color_buffer_float');
}

/** Код bloom едет вместе с моделью, чтобы не ждать его посреди рассказа. */
export const loadBloom = () => Promise.all([
  import('three/addons/postprocessing/EffectComposer.js'),
  import('three/addons/postprocessing/RenderPass.js'),
  import('three/addons/postprocessing/UnrealBloomPass.js'),
  import('three/addons/postprocessing/Pass.js'),
]);

/**
 * Bloom только для светлячков. Их слой размывается отдельно и добавляется поверх готового кадра,
 * поэтому дневная картинка, стекло и сглаживание не меняются.
 */
export async function createBloom({ renderer, scene, camera, layer }) {
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { FullScreenQuad }] = await loadBloom();
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, samples: 4 }));
  composer.setPixelRatio(0.5); // размытию полное разрешение не нужно
  composer.renderToScreen = false;
  // чёрная очистка обязательна: иначе bloom размоет цвет фона на весь экран
  composer.addPass(new RenderPass(scene, camera, null, new THREE.Color('#000000'), 1));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 1.1, 0.75, 0);
  // В r170 гауссово ядро обрезано на одной сигме, и ореол точки выходит квадратным. Берём сигму = радиус / 3.
  bloom.separableBlurMaterials.forEach(({ uniforms }) => {
    const weights = uniforms.gaussianCoefficients.value;
    const sigma = weights.length / 3;
    uniforms.gaussianCoefficients.value = weights.map((_, i) => (0.39894 * Math.exp((-0.5 * i * i) / (sigma * sigma))) / sigma);
  });
  composer.addPass(bloom);
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { map: { value: null } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D map; varying vec2 vUv;
      void main() {
        gl_FragColor = vec4(1.0 - exp(-texture2D(map, vUv).rgb), 1.0);
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false,
  }));

  return {
    resize(width, height) { composer.setSize(width, height); },
    render() {
      const { background } = scene;
      const { autoUpdate, needsUpdate } = renderer.shadowMap;
      scene.background = null;
      renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
      camera.layers.set(layer);
      composer.render();
      camera.layers.set(0);
      scene.background = background;
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.shadowMap.needsUpdate = needsUpdate;

      quad.material.uniforms.map.value = composer.readBuffer.texture;
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      quad.render(renderer);
      renderer.autoClear = true;
    },
    dispose() {
      bloom.dispose();
      composer.dispose();
      quad.material.dispose();
      quad.dispose();
    },
  };
}

/** Средний FPS за окно в 2 секунды. Скрытая вкладка и разовые паузы не считаются. */
export function createFpsGuard(onSlow, { limit = 40, seconds = 2 } = {}) {
  let frames = 0;
  let elapsed = 0;
  return (dt) => {
    if (dt > 0.25) { frames = elapsed = 0; return; }
    frames += 1;
    elapsed += dt;
    if (elapsed < seconds) return;
    if (frames / elapsed < limit) onSlow(frames / elapsed);
    frames = elapsed = 0;
  };
}

/**
 * Камни и грибы отзываются на курсор, а на телефоне на касание.
 * Предметы склеены в общие меши, поэтому деталь узнаём по атрибуту part, а поднимает её шейдер.
 */
export function createTouchables({ stage, canvas, camera, meshes, blockers }) {
  const LIFT = 0.055;
  const items = meshes.flatMap(({ mesh, parts }) => parts.map((part, index) => ({ mesh, index, name: part.name, amount: 0 })));
  const targets = [...meshes.map((m) => m.mesh), ...blockers];
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const mouse = { inside: false, moved: false, x: 0, y: 0 };
  let active = null;
  let until = Infinity;
  let tick = 0;

  function hitAt(x, y, objects) {
    const box = canvas.getBoundingClientRect();
    ndc.set(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(objects, true)[0] ?? null;
  }
  function pick(x, y) {
    const hit = hitAt(x, y, targets);
    if (!hit) return null;
    const index = hit.object.geometry.attributes.part?.getX(hit.face.a);
    return items.find((item) => item.mesh === hit.object && item.index === index) ?? null;
  }
  const overInterface = (e) => e.target.closest?.('.ui');

  stage.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    Object.assign(mouse, { inside: !overInterface(e), moved: true, x: e.clientX, y: e.clientY });
  }, { passive: true });
  stage.addEventListener('pointerleave', () => { mouse.inside = false; });
  // click, а не pointerdown: прокрутка пальцем не должна задевать предметы
  stage.addEventListener('click', (e) => {
    if (e.pointerType === 'mouse' || overInterface(e)) return;
    let found = null;
    for (const [dx, dy] of [[0, 0], [14, 0], [-14, 0], [0, 14], [0, -14]]) { // палец толще курсора
      found = pick(e.clientX + dx, e.clientY + dy);
      if (found) break;
    }
    active = found;
    until = performance.now() + 1600;
  });

  return {
    items,
    hitAt,
    lift: (name) => items.find((item) => item.name === name).amount * LIFT,
    /** cameraMoved: предмет мог уйти из-под неподвижного курсора. */
    update(dt, cameraMoved) {
      tick += 1;
      if (mouse.inside && tick % 3 === 0 && (mouse.moved || cameraMoved)) {
        active = pick(mouse.x, mouse.y);
        until = Infinity;
        mouse.moved = false;
      } else if (!mouse.inside && until === Infinity) active = null;
      if (performance.now() > until) active = null;
      items.forEach((item) => {
        const goal = item === active ? 1 : 0;
        item.amount = Math.abs(goal - item.amount) < 0.002 ? goal : damp(item.amount, goal, 9, dt);
        item.mesh.userData.lift[item.index] = item.amount;
      });
    },
  };
}

/** Полив: капли падают из горлышка и расходятся кругами. Одна пачка точек, один вызов отрисовки. */
export function createRain({ scene, count, pixelRatio }) {
  const DURATION = 2.4;
  const seeds = new Float32Array(count * 4);
  const land = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 0.78;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    // высота песка без мелкой ряби: те же холмы, что в build_terrarium.py
    const y = 0.51 + 0.16 * Math.exp(-((x + 0.45) ** 2 + (z + 0.1) ** 2) / 0.14) + 0.1 * Math.exp(-((x - 0.1) ** 2 + (z + 0.15) ** 2) / 0.16);
    land.set([x, y, z], i * 3);
    seeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(land, 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const uniforms = { uT: { value: -1 }, uSize: { value: 1 } };
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec4 seed; uniform float uT; uniform float uSize;
      varying float vRing; varying float vA;
      void main() {
        float t = uT - seed.x * 1.35;
        float fall = 0.5 + 0.12 * seed.y;
        float k = clamp(t / fall, 0.0, 1.0);
        vRing = t > fall ? (t - fall) / 0.4 : 0.0;
        vec3 p = position;
        p.xz *= mix(0.55, 1.0, k);
        p.y = mix(2.32, position.y + 0.02, k * k);
        vA = step(0.0, t) * (1.0 - smoothstep(0.6, 1.0, vRing));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = vA > 0.0 ? (vRing > 0.0 ? 0.03 + 0.14 * vRing : 0.11) * uSize / -mv.z : 0.0;
      }`,
    fragmentShader: `
      varying float vRing; varying float vA;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float a;
        if (vRing > 0.0) {
          float d = length(p * vec2(1.0, 2.2)); // круг лежит на песке, поэтому сплющен
          a = (1.0 - smoothstep(0.03, 0.09, abs(d - 0.38))) * 0.7;
        } else {
          a = 1.0 - smoothstep(0.35, 1.0, length(p * vec2(8.0, 2.1)));
        }
        gl_FragColor = vec4(mix(vec3(0.12, 0.42, 0.6), vec3(0.95, 1.0, 1.0), smoothstep(-0.1, 0.45, p.y)), a * vA * 0.9);
        #include <colorspace_fragment>
      }`,
  }));
  points.visible = false;
  points.frustumCulled = false;
  points.renderOrder = 2;
  scene.add(points);
  return {
    get falling() { return points.visible; },
    start() { uniforms.uT.value = 0; points.visible = true; },
    resize(height, fov) { uniforms.uSize.value = (height * pixelRatio) / (2 * Math.tan((fov / 2) * THREE.MathUtils.DEG2RAD)); },
    update(dt) {
      if (!points.visible) return;
      uniforms.uT.value += dt;
      if (uniforms.uT.value > DURATION) points.visible = false;
    },
  };
}

/**
 * Жучок на замкнутой тропинке. В покое ходит медленно или топчется,
 * при activity = 1 чередует перебежки с едой: останавливается, опускает голову и жуёт.
 */
export function createBeetle({ object, surfaces, at, phase, calm, run }) {
  const N = 60;
  const points = [];
  const raw = [];
  for (let i = 0; i < N; i++) {
    const [x, z] = at((i / N) * Math.PI * 2);
    const ground = groundAt(surfaces, x, z);
    points.push(ground.point);
    raw.push(ground.normal);
  }
  // сглаживаем рельеф, чтобы жучка не трясло на каждой песчинке
  const wrap = (i) => (i + N * 4) % N;
  const near = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  const normals = raw.map((_, i) => near.reduce((v, k) => v.add(raw[wrap(i + k)]), new THREE.Vector3()).normalize());
  const heights = points.map((_, i) => near.reduce((s, k) => s + points[wrap(i + k)].y, 0) / near.length);
  points.forEach((p, i) => { p.y = heights[i]; });
  const perimeter = points.reduce((s, p, i) => s + p.distanceTo(points[wrap(i + 1)]), 0);

  // начинаем с точки тропинки, ближайшей к месту жучка в модели
  let t = points.reduce((best, p, i) => (p.distanceTo(object.position) < points[best].distanceTo(object.position) ? i : best), 0);
  const pos = object.position.clone();
  const up = new THREE.Vector3();
  const look = new THREE.Vector3();
  const side = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const goal = new THREE.Quaternion();
  const rest = object.quaternion.clone();
  const smooth = object.quaternion.clone();
  const wiggle = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  let clock = 0;
  let speed = 0;
  let lastActive = false;
  let strolled = false;
  let steps = 0;
  let bite = 0;

  const sample = (list, k, out) => {
    const i = Math.floor(k);
    return out.lerpVectors(list[wrap(i)], list[wrap(i + 1)], k - i);
  };

  return {
    object,
    /** vigor: 0.2 в засуху, 1 в норме, до 2 во влаге. Возвращает фазу и размах шага для лапок. */
    update(time, dt, activity, lift, vigor = 1) {
      const active = activity > 0.5;
      if (active && !lastActive) clock = 1.2 - phase; // сначала еда, потом перебежка
      const stroll = (calm || (vigor > 1.3 ? 0.03 : 0)) * vigor;
      if ((!active && lastActive) || (strolled && !stroll)) rest.copy(smooth);
      strolled = stroll > 0;
      lastActive = active;
      clock += dt;

      const running = active && clock % 3.6 < 1.2;
      const pace = running ? run * (0.5 + 0.5 * vigor) : active ? 0 : stroll * smoothstep(Math.sin(time * 0.55 + phase), -0.35, 0.2);
      speed = damp(speed, pace, 8, dt);
      t = (t + (speed * dt * N) / perimeter) % N;
      sample(points, t, pos);
      sample(normals, t, up).normalize();

      const eating = active && !running;
      if (active || stroll > 0) {
        sample(points, t + 2, look).sub(pos);
        look.addScaledVector(up, -look.dot(up)).normalize();
        side.crossVectors(up, look);
        goal.setFromRotationMatrix(basis.makeBasis(side, up, look));
      } else {
        const s = Math.sin(time * 0.45 + phase * 2);
        wiggle.setFromAxisAngle(UP, 0.22 * Math.sign(s) * smoothstep(Math.abs(s), 0.2, 0.7));
        goal.copy(rest).multiply(wiggle);
      }
      smooth.slerp(goal, 1 - Math.exp(-dt * 7));
      object.quaternion.copy(smooth);
      if (speed > 0.005) object.rotateZ(Math.sin(time * (running ? 42 : 17)) * 0.035);
      bite = damp(bite, eating ? 1 : 0, 6, dt);
      if (bite > 0.01) object.rotateX(bite * (0.12 + 0.1 * Math.sin(time * 11 * Math.min(1, vigor) + phase))); // голова вниз и кивки
      object.position.copy(pos);
      object.position.y += lift;
      steps += speed * dt * 95; // длина шага постоянна: чем быстрее бег, тем чаще лапки
      return { phase: steps, gait: Math.min(1, speed / 0.03) };
    },
  };
}

/** Разрез песка: ниша в переднем крае, на стенках которой видны слои. Открывается по мере прокрутки. */
export function createCut({ scene, sandTop, strata, at, half, inner, floor }) {
  const OUTER = 0.928;
  const DEEP = 8; // делений от стекла вглубь
  const WIDE = 14; // делений по задней стенке и дну
  // высоту песка снимаем один раз на редкой сетке
  const GA = 6;
  const GR = 4;
  const grid = Array.from({ length: (GA + 1) * (GR + 1) }, (_, i) => {
    const a = at + ((i % (GA + 1)) / GA * 2 - 1) * half;
    const r = inner + (Math.floor(i / (GA + 1)) / GR) * (OUTER - 0.01 - inner);
    return groundAt([sandTop], Math.sin(a) * r, Math.cos(a) * r)?.point.y ?? 0.5;
  });
  const top = (side, depth) => { // side: -1..1, depth: 0 у задней стенки, 1 у стекла
    const u = (side + 1) / 2 * GA;
    const v = depth * GR;
    const i = Math.min(GA - 1, Math.floor(u));
    const j = Math.min(GR - 1, Math.floor(v));
    const row = (k) => THREE.MathUtils.lerp(grid[k * (GA + 1) + i], grid[k * (GA + 1) + i + 1], u - i);
    return THREE.MathUtils.lerp(row(j), row(j + 1), v - j);
  };

  // стенки: две боковые и задняя; дно лежит на гальке
  const strips = [
    { n: DEEP, at: (t, open) => [-open, t] }, { n: DEEP, at: (t, open) => [open, t] }, { n: WIDE, at: (t, open) => [(t * 2 - 1) * open, 0] },
  ];
  const BANDS = 5; // дно из полос: галька на картинке занимает узкую ленту, повторяем её зеркально
  const count = strips.reduce((s, { n }) => s + (n + 1) * 2, 0) + (WIDE + 1) * 2 * BANDS;
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  const index = [];
  let start = 0;
  [...strips.map(({ n }) => n), ...Array(BANDS).fill(WIDE)].forEach((n) => {
    for (let i = 0; i < n; i++) {
      const a = start + i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    start += (n + 1) * 2;
  });
  const geometry = new THREE.BufferGeometry().setIndex(index);
  geometry.setAttribute('position', position).setAttribute('uv', uv);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ ...strata, roughness: 0.95, side: THREE.DoubleSide }));
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.visible = false;
  scene.add(mesh);

  let last = 0;
  return {
    mesh,
    update(open) {
      if (open === last) return;
      last = open;
      mesh.visible = open > 0;
      if (!open) return;
      let i = 0;
      const put = (side, depth, y, u, v) => {
        const a = at + side * half;
        const r = inner + depth * (OUTER - inner);
        position.setXYZ(i, Math.sin(a) * r, y, Math.cos(a) * r);
        uv.setXY(i, u, v);
        i += 1;
      };
      strips.forEach(({ n, at: place }, k) => {
        for (let s = 0; s <= n; s++) {
          const [side, depth] = place(s / n, open);
          const y = top(side, depth);
          const u = k * 0.3 + (k < 2 ? depth * 0.075 : side * 0.03);
          put(side, depth, floor, u, 1 - floor / 0.7);
          put(side, depth, y, u, 1 - y / 0.7);
        }
      });
      for (let band = 0; band < BANDS; band++) {
        for (let s = 0; s <= WIDE; s++) {
          const side = (s / WIDE * 2 - 1) * open;
          put(side, band / BANDS, floor, side * 0.035, band % 2 ? 0.96 : 0.84);
          put(side, (band + 1) / BANDS, floor, side * 0.035, band % 2 ? 0.84 : 0.96);
        }
      }
      position.needsUpdate = uv.needsUpdate = true;
      geometry.computeVertexNormals();
    },
  };
}

/** Опавшие листья и помёт жучков под грибами: копятся, пока едят жучки, и исчезают, пока грибы их разбирают. */
export function createLitter({ scene, sandTop }) {
  const spots = [ // x, z, поворот, размер
    [-0.8, -0.03, 0.4, 1], [-0.74, -0.42, 2.1, 0.9], [-0.83, -0.2, 4.4, 1.15], [-0.62, -0.52, 1.2, 1], [-0.76, -0.12, 3.3, 0.75],
    [-0.5, -0.48, 5.4, 0.85], [-0.86, 0.06, 5.9, 0.7], [-0.7, -0.32, 0.9, 0.7],
  ];
  const leaf = new THREE.CircleGeometry(0.062, 12);
  const p = leaf.attributes.position;
  for (let i = 0; i < p.count; i++) { // острые концы и сгиб по жилке
    const x = p.getX(i);
    const y = p.getY(i) * 0.62 * (1 - Math.abs(x) * 6);
    p.setXYZ(i, x, y, Math.abs(y) * 0.7 + x * x * 3);
  }
  leaf.rotateX(-Math.PI / 2);
  leaf.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(leaf, new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), spots.length);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.visible = false;
  mesh.frustumCulled = false;
  // помёт жучков: тёмные крошки, та же судьба, что и у листьев
  const CRUMBS = 14;
  const crumbs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.013, 1), new THREE.MeshStandardMaterial({ color: '#33231a', roughness: 0.8 }), CRUMBS);
  crumbs.visible = false;
  crumbs.frustumCulled = false;
  const UP = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const lying = spots.map(([x, z, turn, size], i) => {
    const { point, normal } = groundAt([sandTop], x, z);
    mesh.setColorAt(i, color.set(['#7a4a22', '#94602b', '#5f3a1e'][i % 3]));
    const tilt = new THREE.Quaternion().setFromUnitVectors(UP, normal);
    return { at: point.addScaledVector(UP, 0.012), turn: tilt.multiply(new THREE.Quaternion().setFromAxisAngle(UP, turn)), size };
  });
  const dropped = Array.from({ length: CRUMBS }, (_, i) => {
    const a = (262 + 23 * Math.sin(i * 2.7)) * THREE.MathUtils.DEG2RAD;
    const r = 0.72 + 0.14 * Math.sin(i * 1.9 + 1);
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, i * 1.3);
    return { at: groundAt([sandTop], Math.sin(a) * r, Math.cos(a) * r).point.addScaledVector(UP, 0.008), turn };
  });
  scene.add(mesh, crumbs);
  const matrix = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  let last = 0;
  return {
    update(amount) {
      if (amount === last) return;
      last = amount;
      mesh.visible = crumbs.visible = amount > 0;
      lying.forEach(({ at, turn, size }, i) => { // листья появляются и исчезают по одному
        const own = smoothstep(amount * 1.8 - (i / lying.length) * 0.8, 0, 1);
        mesh.setMatrixAt(i, matrix.compose(at, turn, scale.setScalar(Math.max(0.001, own * size))));
      });
      dropped.forEach(({ at, turn }, i) => {
        const own = Math.max(0.001, smoothstep(amount * 1.8 - (i / CRUMBS) * 0.8, 0, 1));
        crumbs.setMatrixAt(i, matrix.compose(at, turn, scale.set(own, own, own * 1.7)));
      });
      mesh.instanceMatrix.needsUpdate = crumbs.instanceMatrix.needsUpdate = true;
    },
  };
}
