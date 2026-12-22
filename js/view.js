/**
 * Откуда камера смотрит на банку. Считает числа без three.js, поэтому контур на экране загрузки
 * (js/loader.js) и настоящая камера (js/scene.js) стоят в одной и той же точке.
 */
export const FOV = 30;
export const START = { azimuth: -32, elevation: 13, zoom: 1, lookY: 1.36, side: 0.17, x: 0, z: 0 };

const RAD = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;

/** Как в css/style.css: на вертикальном экране банка сверху, текст снизу. */
export const isPortrait = (width, height) => (width <= 760 ? height > 520 || width < height : width < height);

/** enter: 0 = камера ещё снаружи, 1 = вошла. panel: насколько открыта панель. */
export function placeEye(view, { width, height, enter, panel = 0 }) {
  const portrait = isPortrait(width, height);
  const away = 1 - enter;
  // Банка (2 x 2.76) должна помещаться и в широкий, и в узкий экран.
  const k = 2 * Math.tan((FOV / 2) * RAD);
  const distance = Math.max((portrait ? 6 : 3.95) / k, 2.5 / (k * (width / height))) * view.zoom * (1 + 0.45 * away) * (portrait ? 1 + 0.2 * panel : 1);
  const az = (view.azimuth - 55 * away) * RAD;
  const el = (view.elevation + 5 * away) * RAD;
  const target = [view.x, view.lookY + 0.3 * away, view.z];
  return {
    target,
    position: [
      target[0] + Math.sin(az) * Math.cos(el) * distance,
      target[1] + Math.sin(el) * distance,
      target[2] + Math.cos(az) * Math.cos(el) * distance,
    ],
    distance,
    elevation: el,
    // Сдвигаем кадр, а не камеру: банка уступает место тексту и панелям.
    shiftX: portrait ? 0 : -view.side * width * enter,
    shiftY: (portrait ? lerp(0.155, 0.285, panel) : 0.045) * height * enter,
  };
}
