const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/pwa/service-worker.js'), 'utf8');
const ORIGIN = 'https://louvor-ide.web.app';

function createHarness(fetchImpl) {
  const listeners = new Map();
  const stores = new Map(); // cacheName -> Map<url, Response>
  let skipWaitingCalls = 0;
  let claimCalls = 0;

  const keyOf = requestOrUrl => (typeof requestOrUrl === 'string'
    ? new URL(requestOrUrl, ORIGIN).href
    : requestOrUrl.url);

  function openStore(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      async add(url) { store.set(keyOf(url), new Response(`precached:${url}`)); },
      async put(request, response) { store.set(keyOf(request), response); },
      async match(request) {
        const found = store.get(keyOf(request));
        return found ? found.clone() : undefined;
      }
    };
  }

  const caches = {
    async open(name) { return openStore(name); },
    async keys() { return Array.from(stores.keys()); },
    async delete(name) { return stores.delete(name); },
    async match(request) {
      for (const name of stores.keys()) {
        const found = await openStore(name).match(request);
        if (found) return found;
      }
      return undefined;
    }
  };

  const scope = {
    console,
    URL,
    Response,
    caches,
    fetch: fetchImpl,
    location: { origin: ORIGIN },
    addEventListener(name, handler) { listeners.set(name, handler); },
    async skipWaiting() { skipWaitingCalls += 1; },
    clients: {
      async claim() { claimCalls += 1; },
      async matchAll() { return []; }
    },
    registration: { async showNotification() {} }
  };
  scope.self = scope;
  vm.runInNewContext(source, scope, { filename: 'service-worker.js' });

  function dispatch(name, event = {}) {
    const waited = [];
    const enriched = {
      ...event,
      waited,
      waitUntil(promise) { waited.push(Promise.resolve(promise)); },
      respondWith(promise) { this.responsePromise = Promise.resolve(promise); }
    };
    listeners.get(name)(enriched);
    return enriched;
  }

  async function install() {
    const event = dispatch('install');
    await Promise.all(event.waited);
    return event;
  }

  return {
    stores,
    dispatch,
    install,
    get skipWaitingCalls() { return skipWaitingCalls; },
    get claimCalls() { return claimCalls; },
    cachedUrls(cacheName = 'ide-music-pwa-v3') {
      return Array.from((stores.get(cacheName) || new Map()).keys());
    }
  };
}

const get = (url, mode = 'cors') => ({ url: new URL(url, ORIGIN).href, method: 'GET', mode });

test('install precacheia só offline, manifesto e ícones', async () => {
  const harness = createHarness(async () => new Response('network'));
  await harness.install();
  assert.equal(harness.skipWaitingCalls, 1);
  assert.deepEqual(harness.cachedUrls().sort(), [
    '/icons/apple-touch-icon.png',
    '/icons/favicon-32.png',
    '/icons/favicon-48.png',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/icons/icon-maskable-192.png',
    '/icons/icon-maskable-512.png',
    '/manifest.webmanifest',
    '/offline.html'
  ].map(url => new URL(url, ORIGIN).href).sort());
});

test('activate apaga caches antigos do IDE Music e mantém os demais', async () => {
  const harness = createHarness(async () => new Response('network'));
  harness.stores.set('ide-music-pwa-v2', new Map());
  harness.stores.set('ide-music-pwa-v3', new Map());
  harness.stores.set('outro-cache', new Map());
  const event = harness.dispatch('activate');
  await Promise.all(event.waited);
  assert.deepEqual(Array.from(harness.stores.keys()).sort(), ['ide-music-pwa-v3', 'outro-cache']);
  assert.equal(harness.claimCalls, 1);
});

test('navegação online vem da rede e nunca é cacheada; offline cai para offline.html', async () => {
  let online = true;
  const harness = createHarness(async request => {
    if (!online) throw new TypeError('offline');
    return new Response(`fresh:${new URL(request.url).pathname}`);
  });
  await harness.install();

  const navigation = harness.dispatch('fetch', { request: get('/index.html', 'navigate') });
  assert.equal(await (await navigation.responsePromise).text(), 'fresh:/index.html');
  assert.ok(!harness.cachedUrls().some(url => url.endsWith('/index.html')));

  online = false;
  const offlineNavigation = harness.dispatch('fetch', { request: get('/module.html', 'navigate') });
  assert.equal(await (await offlineNavigation.responsePromise).text(), 'precached:/offline.html');
});

test('POST, origens externas (Google/Firebase) e o próprio SW não são interceptados', async () => {
  const harness = createHarness(async () => new Response('network'));
  await harness.install();
  const cases = [
    { url: `${ORIGIN}/alguma-coisa`, method: 'POST', mode: 'cors' },
    get('https://firestore.googleapis.com/v1/projects/x/databases/(default)/documents'),
    get('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword'),
    get('https://www.gstatic.com/firebasejs/10.0.0/firebase-app.js'),
    get('/service-worker.js')
  ];
  for (const request of cases) {
    const event = harness.dispatch('fetch', { request });
    assert.equal(event.responsePromise, undefined, `${request.method} ${request.url} não deveria ser interceptado`);
  }
});

test('asset com ?v= usa stale-while-revalidate', async () => {
  let version = 'v1-body';
  const harness = createHarness(async () => new Response(version));
  await harness.install();
  const request = get('/js/modules/app-shell.js?v=20260902-safari-auth-v2');

  const first = harness.dispatch('fetch', { request });
  assert.equal(await (await first.responsePromise).text(), 'v1-body');

  version = 'v2-body';
  const second = harness.dispatch('fetch', { request });
  assert.equal(await (await second.responsePromise).text(), 'v1-body', 'responde do cache sem esperar a rede');
  await Promise.all(second.waited);

  const third = harness.dispatch('fetch', { request });
  assert.equal(await (await third.responsePromise).text(), 'v2-body', 'cache foi revalidado em segundo plano');
  await Promise.all(third.waited);
});

test('asset sem ?v= é network-first com fallback de cache offline', async () => {
  let online = true;
  let body = 'old';
  const harness = createHarness(async () => {
    if (!online) throw new TypeError('offline');
    return new Response(body);
  });
  await harness.install();
  const request = get('/pwa-runtime.js');

  const first = harness.dispatch('fetch', { request });
  assert.equal(await (await first.responsePromise).text(), 'old');

  body = 'new';
  const second = harness.dispatch('fetch', { request });
  assert.equal(await (await second.responsePromise).text(), 'new', 'online nunca serve a versão em cache');

  online = false;
  const third = harness.dispatch('fetch', { request });
  assert.equal(await (await third.responsePromise).text(), 'new', 'offline usa a última versão vista');
});

test('GET same-origin não estático não grava no cache', async () => {
  const harness = createHarness(async () => new Response('page'));
  await harness.install();
  const before = harness.cachedUrls().length;
  const event = harness.dispatch('fetch', { request: get('/help.html') });
  assert.equal(await (await event.responsePromise).text(), 'page');
  assert.equal(harness.cachedUrls().length, before);
});
