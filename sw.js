/* LotoMatic : garde une copie de la régie pour qu'elle se recharge même sans connexion internet.
   Toujours la version en ligne d'abord ; la copie ne sert que si le réseau ne répond pas. */
const CACHE = 'lotomatic-regie-v1';
const PAGES = ['./', './index.html'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PAGES)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;                         // Firebase et le reste : jamais touchés
  const scope = new URL(self.registration.scope).pathname;
  const isRegie = url.pathname === scope || url.pathname === scope + 'index.html';
  if (!isRegie) return;                                               // la page des spectateurs n'est pas gardée
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(req, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (res.ok) cache.put(url.pathname === scope ? './' : './index.html', res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await cache.match(url.pathname === scope ? './' : './index.html', { ignoreSearch: true })
               || await cache.match('./index.html', { ignoreSearch: true }) || await cache.match('./', { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
