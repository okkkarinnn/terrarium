/**
 * Собирает сайт для публикации в dist/. Зависимостей нет, нужен только Node 18+.
 *
 *   node build.mjs https://адрес-сайта
 *
 * На Netlify адрес приходит сам. Что делает:
 * - добавляет в пути хеш содержимого, чтобы файлы можно было кэшировать на год;
 * - пишет _headers (кэш, типы, Content-Security-Policy), robots.txt и sitemap.xml;
 * - подставляет полный адрес в мета-теги для соцсетей.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, 'dist');
const CDN = 'https://cdn.jsdelivr.net/npm/';
const MODEL_LIMIT = 3 * 1024 * 1024;

const stop = (text) => { console.error(text); process.exit(1); };
let site;
try {
  site = new URL(process.argv[2] ?? process.env.SITE_URL ?? process.env.URL).href.replace(/\/$/, '');
} catch {
  stop('Укажи адрес сайта: node build.mjs https://example.com');
}

const read = (path) => readFileSync(join(ROOT, path));
const text = (path) => read(path).toString('utf8').replaceAll('\r\n', '\n');
const write = (path, data) => {
  mkdirSync(dirname(join(OUT, path)), { recursive: true });
  writeFileSync(join(OUT, path), data);
};
const files = (dir) => readdirSync(join(ROOT, dir), { recursive: true }).map((f) => join(dir, f)).filter((f) => statSync(join(ROOT, f)).isFile()).sort();
const hash = (...parts) => parts.reduce((sum, part) => sum.update(part), createHash('sha256')).digest('hex').slice(0, 10);
/** Заменяет и проверяет, что было что менять: опечатка в пути не уйдёт в прод. */
const swap = (source, from, to, where) => (source.includes(from) ? source.replaceAll(from, to) : stop(`${where}: не найдено ${from}`));

rmSync(OUT, { recursive: true, force: true });

// --- ресурсы: assets/<хеш>/..., models/terrarium.<хеш>.glb ---
const assets = `assets/${hash(...files('assets').map(read))}/`;
cpSync(join(ROOT, 'assets'), join(OUT, assets), { recursive: true });

const glb = read('models/terrarium.glb');
if (glb.length > MODEL_LIMIT) stop(`Модель больше 3 МБ: ${glb.length} байт`);
const model = `models/terrarium.${hash(glb)}.glb`;
write(model, glb);

// --- css и js: в них уже новые пути, хеш считаем после замены ---
const style = swap(text('css/style.css'), '../assets/', `../${assets}`, 'css/style.css');
const css = `css/style.${hash(style)}.css`;
write(css, style);

const scripts = files('js').map((path) => {
  let source = text(path);
  if (path.endsWith('scene.js')) {
    source = swap(source, "'assets/", `'${assets}`, path);
    source = swap(source, 'models/terrarium.glb', model, path);
  }
  return { name: path.slice(3), source };
});
const js = `js/${hash(...scripts.flatMap(({ name, source }) => [name, source]))}/`; // папка целиком: модули ссылаются друг на друга
scripts.forEach(({ name, source }) => write(js + name, source));

// --- страницы ---
const page = (path) => swap(swap(text(path), 'css/style.css', css, path), '="assets/', `="${assets}`, path);
let index = page('index.html');
index = swap(index, '="js/', `="${js}`, 'index.html');
index = swap(index, 'models/terrarium.glb', model, 'index.html');
index = swap(index, `property="og:image" content="${assets}`, `property="og:image" content="${site}/${assets}`, 'index.html');
index = swap(index, '  <meta property="og:type"', `  <link rel="canonical" href="${site}/">\n  <meta property="og:url" content="${site}/">\n  <meta property="og:type"`, 'index.html');
write('index.html', index);
write('404.html', page('404.html'));

write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${site}/</loc></url>\n</urlset>\n`);

// --- заголовки ---
// Инлайновое в index.html разрешаем по хешу, а не через 'unsafe-inline'
const allow = (pattern) => [...index.matchAll(pattern)].map(([, body]) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`).join(' ');
const packages = [...new Set(index.match(new RegExp(`${CDN}[^/]+/`, 'g')))].join(' ');
const policy = [
  "default-src 'none'",
  `script-src 'self' ${packages} ${allow(/<script type="importmap">([\s\S]*?)<\/script>/g)} 'wasm-unsafe-eval'`, // wasm: декодер Draco
  "worker-src blob:", // в нём же
  `style-src 'self' ${allow(/<style>([\s\S]*?)<\/style>/g)}`,
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
const year = '  Cache-Control: public, max-age=31536000, immutable';
write('_headers', `/*
  Content-Security-Policy: ${policy}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000

/assets/*
${year}

/css/*
${year}

/js/*
${year}

/models/*
${year}

/models/*.glb
  Content-Type: model/gltf-binary

/models/*.gltf
  Content-Type: model/gltf+json
`);

// --- проверка: каждый свой файл, на который ссылаются страницы, стили и js, лежит в dist ---
const missing = [
  ...[index, page('404.html')].flatMap((html) => [...html.matchAll(/(?:href|src)="(?!https?:|\/|\.\/|#)([^"]+)"/g)].map(([, path]) => path)),
  ...[...style.matchAll(/url\("\.\.\/([^"]+)"\)/g)].map(([, path]) => path),
  ...scripts.flatMap(({ source }) => [...source.matchAll(/from '\.\/([^']+)'/g)].map(([, name]) => js + name)),
].filter((path) => !existsSync(join(OUT, path)));
if (missing.length) stop(`Нет файлов: ${missing.join(', ')}`);

const total = readdirSync(OUT, { recursive: true }).map((f) => statSync(join(OUT, f))).filter((s) => s.isFile()).reduce((sum, s) => sum + s.size, 0);
console.log(`dist/ готов для ${site}: ${(total / 1024 / 1024).toFixed(2)} МБ`);
