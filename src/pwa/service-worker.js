const CACHE_VERSION = 'ide-music-pwa-v3';
const OFFLINE_URL = '/offline.html';

// Precache enxuto: só o necessário para a tela offline e a identidade do PWA.
// HTML/JS/CSS da aplicação NÃO entram aqui: online eles vêm sempre da rede
// (navegação network-first, assets sem ?v= network-first) para nunca servir
// versão velha; assets com ?v= são imutáveis por URL e usam
// stale-while-revalidate no fetch abaixo.
const PRECACHE_URLS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-48.png',
  '/icons/favicon-32.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // allSettled: um ícone indisponível não pode impedir a instalação do SW
    // (push continua funcionando); a navegação offline degrada sem cache.
    await Promise.allSettled(PRECACHE_URLS.map(url => cache.add(url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter(cacheName => cacheName.startsWith('ide-music-pwa-') && cacheName !== CACHE_VERSION)
      .map(cacheName => caches.delete(cacheName)));
    await self.clients.claim();
  })());
});

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const data = payload && typeof payload.data === 'object' ? payload.data : payload;
  const title = String(data.title || 'IDE Music');
  const body = String(data.body || 'Você tem uma nova atualização.');
  const url = String(data.url || '/');
  const tag = String(data.tag || data.outboxId || 'ide-music-notification');
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-48.png',
    data: { url },
    renotify: false
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = String(event.notification?.data?.url || '/');
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      try {
        const current = new URL(client.url);
        const target = new URL(targetUrl, self.location.origin);
        if (current.origin === target.origin) {
          if (typeof client.navigate === 'function') await client.navigate(target.href);
          if (typeof client.focus === 'function') return client.focus();
        }
      } catch (_) {}
    }
    if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    return null;
  })());
});

// Fetch: só GET same-origin é interceptado. POST e qualquer origem externa
// (googleapis.com, Firebase Auth/Firestore, gstatic etc.) passam direto,
// sem respondWith, para a aplicação sempre usar os dados mais recentes.
const STATIC_ASSET_PATTERN = /\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf)$/i;

function isCacheableStaticAsset(url) {
  return url.pathname.startsWith('/icons/')
    || url.pathname === '/manifest.webmanifest'
    || STATIC_ASSET_PATTERN.test(url.pathname);
}

async function putInCache(request, response) {
  if (!response || !response.ok) return;
  try {
    const cache = await caches.open(CACHE_VERSION);
    await cache.put(request, response.clone());
  } catch (_) {
    // Cache é otimização: quota/erro de escrita nunca quebra a resposta.
  }
}

async function navigationNetworkFirst(request) {
  try {
    // Online: sempre a rede. HTML de navegação nunca é cacheado nem servido
    // do cache, então não existe risco de exibir página antiga com internet.
    return await fetch(request);
  } catch (error) {
    const offline = await caches.match(OFFLINE_URL);
    if (offline) return offline;
    throw error;
  }
}

async function staleWhileRevalidate(event, request) {
  const cached = await caches.match(request);
  const network = fetch(request)
    .then(async response => {
      await putInCache(request, response);
      return response;
    })
    .catch(error => {
      if (cached) return cached;
      throw error;
    });
  if (cached) {
    // Responde já do cache e atualiza em segundo plano (?v= é imutável por
    // URL, então o conteúdo em cache é o daquela versão).
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  return network;
}

async function networkFirstWithCacheFallback(request, { cacheResponse }) {
  try {
    const response = await fetch(request);
    if (cacheResponse) await putInCache(request, response);
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // O próprio SW é atualizado pelo navegador (header no-store); nunca cachear.
  if (url.pathname === '/service-worker.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(navigationNetworkFirst(request));
    return;
  }

  if (isCacheableStaticAsset(url)) {
    if (url.searchParams.has('v')) {
      event.respondWith(staleWhileRevalidate(event, request));
    } else {
      // Sem ?v= a URL pode mudar de conteúdo a cada deploy: rede primeiro,
      // cache só como fallback offline.
      event.respondWith(networkFirstWithCacheFallback(request, { cacheResponse: true }));
    }
    return;
  }

  // Demais GET same-origin (ex.: HTML via fetch): rede primeiro, sem gravar
  // no cache, com fallback apenas para o que já estiver precacheado.
  event.respondWith(networkFirstWithCacheFallback(request, { cacheResponse: false }));
});
