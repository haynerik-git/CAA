/*
 * CAA Loui — service worker : l'application fonctionne sans connexion.
 *
 *  interface (page, icônes)          réseau d'abord, copie locale si hors connexion
 *  /api/me, tableau, réglages        réseau d'abord (5 s), copie locale si hors connexion
 *  images /media/… et voix /api/tts  copie locale d'abord : leur adresse ne change jamais de contenu
 *  vidéos des signes /api/video      copie locale d'abord, lue par morceaux (Range) comme le veut le lecteur vidéo
 *  polices Google, personnages 3D    copie locale, mise à jour en arrière-plan
 *  moteur et signes de l'avatar      réseau d'abord (copie locale hors connexion)
 *
 * Connexion, déconnexion ou liaison d'une tablette : la copie de /api/… est effacée
 * (elle appartient à la personne connectée).
 */
const SHELL = 'caa-shell-v2', API = 'caa-api', MEDIA = 'caa-media', VOICE = 'caa-voice', FONTS = 'caa-fonts', AVATAR = 'caa-avatar', VIDEO = 'caa-video';
const SHELL_FILES = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('caa-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const offline = () => new Response(JSON.stringify({ error: 'Hors connexion' }), { status: 503, headers: { 'content-type': 'application/json' } });

async function networkFirst(req, cacheName, ms, key = req) {
  const cache = await caches.open(cacheName);
  const net = fetch(req).then((r) => { if (r.ok) cache.put(key, r.clone()); return r; });
  try {
    return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('lent')), ms))]);
  } catch (e) {
    const hit = await cache.match(key);
    if (hit) return hit;
    try { return await net; } catch (e2) { return null; }
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (r.ok) cache.put(req, r.clone());
    return r;
  } catch (e) {
    return new Response('', { status: 504, statusText: 'Hors connexion' });
  }
}

/* vidéo : la copie entière est gardée (clé sans l'en-tête Range) ; le lecteur demande des morceaux -> réponse 206 */
async function videoCached(req) {
  const cache = await caches.open(VIDEO), key = req.url;
  let full = await cache.match(key);
  if (!full) {
    try {
      const r = await fetch(key, { credentials: 'same-origin' });
      if (!r.ok) return r;
      await cache.put(key, r.clone()); full = r;
    } catch (e) { return new Response('', { status: 504, statusText: 'Hors connexion' }); }
  }
  const range = req.headers.get('range'), m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m) return full;
  const buf = await full.arrayBuffer(), size = buf.byteLength;
  let a = m[1] ? Number(m[1]) : size - Number(m[2]), b = m[1] && m[2] ? Number(m[2]) : size - 1;
  if (a < 0) a = 0; if (b >= size) b = size - 1;
  return new Response(buf.slice(a, b + 1), { status: 206, headers: { 'content-type': full.headers.get('content-type') || 'video/mp4', 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': String(b - a + 1), 'accept-ranges': 'bytes' } });
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') cache.put(req, r.clone()); return r; }).catch(() => hit || new Response('', { status: 504, statusText: 'Hors connexion' }));
  return hit || net;
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (url.origin === location.origin) {
    const p = url.pathname;
    if (req.method !== 'GET') {
      if (/^\/api\/(auth\/(login|logout)|profiles\/\d+\/link-device)$/.test(p)) {
        e.respondWith(fetch(req).then((r) => caches.delete(API).then(() => r)));
      }
      return;
    }
    if (p.startsWith('/media/')) return e.respondWith(cacheFirst(req, MEDIA));
    if (p === '/api/tts') return e.respondWith(cacheFirst(req, VOICE));
    if (p === '/api/video') return e.respondWith(videoCached(req));
    if (p === '/api/me' || p === '/api/tts/status' || /^\/api\/signs\/[a-z]{2}(\/(liens|sources))?$/.test(p) || /^\/api\/profiles\/\d+\/(board|settings)$/.test(p)) {
      return e.respondWith(networkFirst(req, API, 5000).then((r) => r || offline()));
    }
    if (p.startsWith('/api/')) return;
    // avatar 3D (gros fichier) et fichier des signes : copie locale tout de suite, mise à jour en arrière-plan
    if (p.startsWith('/avatar/')) {
      // l'atelier demande le fichier à jour (cache: 'no-cache') : réseau d'abord
      if (req.cache === 'no-cache' || req.cache === 'reload') return e.respondWith(networkFirst(req, AVATAR, 5000).then((r) => r || caches.match(req)));
      // personnages 3D (gros, changent rarement) : copie locale tout de suite, mise à jour en arrière-plan.
      // Le moteur (avatar.js), les pages et les signes : réseau d'abord, sinon la page à jour et un moteur
      // ancien ne se comprennent pas (nouveaux mouvements ignorés) ; la copie locale sert hors connexion.
      if (p.endsWith('.glb')) return e.respondWith(staleWhileRevalidate(req, AVATAR));
      return e.respondWith(networkFirst(req, AVATAR, 4000).then((r) => r || caches.match(req)));
    }
    if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL, 4000, '/').then((r) => r || caches.match('/')));
    if (SHELL_FILES.includes(p)) return e.respondWith(networkFirst(req, SHELL, 4000).then((r) => r || caches.match(req)));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(staleWhileRevalidate(req, FONTS));
});
