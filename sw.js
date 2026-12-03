const CACHE = 'terrain-v1.0.6';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'protocoles.json', 'gabarits.json', 'manifest.json', 'icon-192.png', 'icon-512.png',
  'lib/pdf-lib.min.js', 'lib/xlsx.full.min.js', 'lib/pdf.min.js', 'lib/pdf.worker.min.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())); });
// Réseau d'abord (mises à jour immédiates), sinon copie hors ligne. Les bibliothèques : copie d'abord.
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isLib = req.url.includes('/lib/');
  const fromCache = () => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'));
  const fromNet = () => fetch(req, { cache: 'no-cache' }).then((resp) => { if (resp.ok) { const cp = resp.clone(); caches.open(CACHE).then((c) => c.put(req, cp)); } return resp; });
  if (isLib) e.respondWith(caches.match(req).then((r) => r || fromNet()));
  else e.respondWith(Promise.race([fromNet(), new Promise((_, rej) => setTimeout(rej, 4000))]).catch(fromCache));
});
