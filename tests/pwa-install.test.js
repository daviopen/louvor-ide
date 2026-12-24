const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { injectPwaHead } = require('../src/scripts/inject-pwa-head.js');

const root = path.resolve(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');
const pngDimensions = relativePath => {
  const png = fs.readFileSync(path.join(root, relativePath));
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
};

test('manifesto PWA usa a identidade e os ícones oficiais do IDE Music', () => {
  const manifest = JSON.parse(read('src/pwa/manifest.webmanifest'));
  assert.equal(manifest.name, 'IDE Music');
  assert.equal(manifest.short_name, 'IDE Music');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/login.html?source=pwa');
  assert.equal(manifest.theme_color, '#090b0c');
  assert.equal(manifest.background_color, '#090b0c');
  assert.ok(manifest.icons.some(icon => icon.sizes === '192x192' && icon.purpose === 'any'));
  assert.ok(manifest.icons.some(icon => icon.sizes === '512x512' && icon.purpose === 'maskable'));
});

test('todos os arquivos de ícone declarados existem e não estão vazios', () => {
  const manifest = JSON.parse(read('src/pwa/manifest.webmanifest'));
  const iconPaths = [
    ...manifest.icons.map(icon => icon.src),
    '/icons/apple-touch-icon.png',
    '/icons/favicon-48.png',
    '/icons/favicon-32.png'
  ];
  for (const iconPath of iconPaths) {
    const absolutePath = path.join(root, 'src/pwa', iconPath);
    assert.ok(fs.statSync(absolutePath).size > 0, `${iconPath} está vazio`);
  }
});

test('ícones PWA possuem as dimensões declaradas para Android e iPhone', () => {
  const expectedDimensions = new Map([
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['icon-maskable-192.png', 192],
    ['icon-maskable-512.png', 512],
    ['apple-touch-icon.png', 180],
    ['favicon-48.png', 48],
    ['favicon-32.png', 32]
  ]);
  for (const [fileName, size] of expectedDimensions) {
    assert.deepEqual(pngDimensions(`src/pwa/icons/${fileName}`), { width: size, height: size });
  }
});

test('injeção PWA é completa e idempotente em qualquer página', () => {
  const input = '<!doctype html><html><head><title>IDE Music</title></head><body></body></html>';
  const once = injectPwaHead(input);
  const twice = injectPwaHead(once);
  assert.equal(twice, once);
  assert.match(once, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(once, /rel="apple-touch-icon"/);
  assert.match(once, /apple-mobile-web-app-capable/);
  assert.match(once, /src="\/pwa-runtime\.js"/);
});

test('runtime global carrega push, central e hooks de notificações', () => {
  const input = '<!doctype html><html><head><title>IDE Music</title></head><body></body></html>';
  const html = injectPwaHead(input);
  assert.match(html, /notification-center\.js/);
  assert.match(html, /notification-push\.js/);
  assert.match(html, /notification-domain-hooks\.js/);
  assert.match(html, /notification-outbox-repository\.js/);
});

test('runtime PWA impede tela branca persistente no modo standalone', () => {
  const runtime = read('src/pwa/pwa-runtime.js');
  assert.match(runtime, /display-mode: standalone/);
  assert.match(runtime, /backgroundColor = '#090b0c'/);
  assert.match(runtime, /classList\.contains\('auth-pending'\)/);
  assert.match(runtime, /classList\.remove\('auth-pending'\)/);
  assert.match(runtime, /\/login\.html\?source=pwa-recovery/);
});

test('dashboard não depende de repintar elementos ocultos após auth no iOS standalone', () => {
  const dashboard = read('src/pages/index.html');
  assert.match(dashboard, /html\.auth-pending::before/);
  assert.match(dashboard, /position:\s*fixed;\s*\n\s*inset:\s*0;/);
  assert.doesNotMatch(dashboard, /html\.auth-pending body > \*\s*\{[^}]*visibility:\s*hidden/is);
});

test('service worker precacheia só offline/manifesto/ícones e trata fetch sem servir HTML velho', () => {
  const worker = read('src/pwa/service-worker.js');
  assert.match(worker, /addEventListener\('install'/);
  assert.match(worker, /addEventListener\('activate'/);
  assert.match(worker, /addEventListener\('fetch'/);
  assert.match(worker, /CACHE_VERSION = 'ide-music-pwa-v3'/);
  assert.match(worker, /'\/offline\.html'/);
  assert.match(worker, /'\/manifest\.webmanifest'/);
  assert.match(worker, /'\/icons\/icon-512\.png'/);
  // Nenhuma página/asset da aplicação no precache.
  assert.doesNotMatch(worker, /PRECACHE_URLS = \[[^\]]*'(?:\/index\.html|\/login\.html|\/js\/|\/styles\/)/s);
});

test('página offline é autossuficiente e o build a copia para a raiz sem injeção PWA', () => {
  const offline = read('src/pages/offline.html');
  assert.match(offline, /Sem conexão/);
  assert.match(offline, /data-ide-pwa-head/);
  // Sem scripts/estilos externos: precisa renderizar só do precache.
  assert.doesNotMatch(offline, /<script[^>]+src=/);
  assert.doesNotMatch(offline, /<link[^>]+rel="stylesheet"/);
  // Injeção do build é idempotente pelo marcador: offline.html não ganha
  // pwa-runtime/notificações (que falhariam sem rede).
  assert.equal(injectPwaHead(offline), offline);
  const makefile = read('Makefile');
  assert.match(makefile, /cp -r src\/pages\/\* \.\//);
});

test('ícones têm cache público de ~30 dias no hosting', () => {
  const firebase = JSON.parse(read('firebase.json'));
  const icons = firebase.hosting.headers.find(rule => rule.source === '/icons/**');
  assert.ok(icons, 'regra de cache de ícones existe');
  const cacheControl = icons.headers.find(header => header.key === 'Cache-Control');
  assert.equal(cacheControl.value, 'public, max-age=2592000');
});

test('Central de Ajuda informa a logo oficial e a reinstalação do atalho antigo', () => {
  const help = read('src/pages/help.html');
  assert.match(help, /Instagram <strong>@music\.ide<\/strong>/);
  assert.match(help, /Remova o atalho antigo e instale novamente/);
});
