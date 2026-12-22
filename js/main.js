import { ecosystem, loader, reducedMotion } from './boot.js';
import { WORLDS } from './ecosystem.js';
import { createScene } from './scene.js';
import { createIntro, createScroll } from './scroll.js';
import { createStory } from './story.js';
import { createUi } from './ui.js';

window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => window.location.reload()); // настройку сменили на ходу

async function start() {
  loader.progress(0.15); // библиотеки уже здесь, дальше едет модель
  const stage = document.getElementById('stage');
  const world = await createScene(document.getElementById('scene'), stage, {
    reducedMotion,
    climate: WORLDS.whole,
    onProgress: (share) => loader.progress(0.15 + share * 0.6),
  });
  const scroll = createScroll(world, stage, { reducedMotion });
  const story = createStory(world);
  const ui = createUi(world, ecosystem, stage);

  world.onFrame = () => {
    scroll.updateLeaders();
    story.update();
    ui.onFrame();
  };
  await world.start((share) => loader.progress(0.75 + share * 0.25)); // шейдеры и первый кадр
  // ?stats в адресе: terrarium.stats с FPS, вызовами отрисовки, числом кадров и состоянием bloom
  if (new URLSearchParams(window.location.search).has('stats')) window.terrarium = Object.assign(world, { ecosystem });
  await loader.leave(() => {
    scroll.go();
    createIntro(world);
  });
}

start().catch((error) => {
  console.error('Террариум не запустился:', error);
  window.showFallback();
});
