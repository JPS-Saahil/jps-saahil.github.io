/* Kadium offline worker.
   App files: shown instantly from the phone, refreshed in the background (updates appear on next open).
   Libraries + file readers (jsDelivr, esm.sh, Google Fonts): saved once, then used offline.
   Online features (Poly Haven, Sketchfab, online samples): always go to the internet, never cached. */
const V = 'kadium-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-192.png', './icons/maskable-512.png'];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/@google/model-viewer@3.5.0/dist/model-viewer.min.js',
  'https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js',
  'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js',
  'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;800&family=Sora:wght@700;800&display=swap'
];
/* readers that normally download on first use (FBX, USDZ, DWG, IFC) */
const READERS = [
  'https://cdn.jsdelivr.net/npm/three@0.183.0/examples/jsm/loaders/FBXLoader.js/+esm',
  'https://cdn.jsdelivr.net/npm/three@0.183.0/examples/jsm/loaders/USDLoader.js/+esm',
  'https://cdn.jsdelivr.net/npm/web-ifc@0.0.57/+esm',
  'https://cdn.jsdelivr.net/npm/web-ifc@0.0.57/web-ifc.wasm',
  'https://cdn.jsdelivr.net/npm/@mlightcad/libredwg-web@0/+esm'
];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|esm\.sh|www\.gstatic\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

async function put(cache, url) {
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  await cache.put(url, r.clone());
  return r;
}

/* fetch a module, then everything it imports (and any .wasm it names), so readers work offline */
async function crawl(cache, start, seen = new Set()) {
  const queue = [...start];
  while (queue.length && seen.size < 120) {
    const url = queue.shift();
    if (seen.has(url) || !CDN.test(url)) continue;
    seen.add(url);
    let r = await cache.match(url);
    try { if (!r) r = await put(cache, url); } catch (e) { continue; }
    const type = r.headers.get('content-type') || '';
    if (!/javascript|ecmascript/.test(type)) continue;
    const src = await r.clone().text();
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
      try { queue.push(new URL(m[1], url).href); } catch (e) {}
    }
    for (const m of src.matchAll(/["'`]([^"'`\s]+\.wasm)["'`]/g)) {
      try { queue.push(new URL(m[1], url).href); } catch (e) {}
    }
  }
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    await c.addAll(SHELL);                                   /* must succeed */
    await Promise.allSettled(LIBS.map(u => put(c, u)));      /* best effort; also saved on use */
    try {                                                    /* font files named in the fonts CSS */
      const css = await (await c.match(LIBS[3])).text();
      await Promise.allSettled([...css.matchAll(/url\((https:[^)]+)\)/g)].map(m => put(c, m[1])));
    } catch (err) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== V) await caches.delete(k);
    await self.clients.claim();
    try { await crawl(await caches.open(V), READERS); } catch (err) {}
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('Authorization')) return;
  const url = new URL(req.url);

  /* the app itself: instant from cache, refresh in background */
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const c = await caches.open(V);
      const hit = await c.match(req, { ignoreSearch: req.mode === 'navigate' }) ||
                  (req.mode === 'navigate' ? await c.match('./') : null);
      const net = fetch(req).then(r => {
        if (r.ok && r.type === 'basic') c.put(req.mode === 'navigate' ? './' : req, r.clone());
        return r;
      }).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || new Response('Offline', { status: 503, statusText: 'Offline' });
    })());
    return;
  }

  /* libraries, readers, fonts: saved copy first */
  if (CDN.test(req.url)) {
    e.respondWith((async () => {
      const c = await caches.open(V);
      const hit = await c.match(req.url);
      if (hit && !(hit.type === 'opaque' && req.mode === 'cors')) return hit;
      try {
        const r = await fetch(req);
        if (r.ok || r.type === 'opaque') c.put(req.url, r.clone());
        return r;
      } catch (err) {
        return hit || Response.error();
      }
    })());
  }
  /* everything else (Poly Haven, Sketchfab, online samples): normal internet request */
});
