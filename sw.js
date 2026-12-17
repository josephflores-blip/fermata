// Fermata's offline worker. It keeps copies of the app and the files it uses on this device, so Fermata opens
// and plays without a connection, from the home screen or in the browser. Nothing is uploaded: it only keeps
// copies of files Fermata downloads anyway.
//
//  - The app itself (Fermata.html, index.html): fetched fresh whenever the network answers within a few
//    seconds, so an update shows up on the next open. Offline or on a slow connection the saved copy opens
//    instead, and if a newer copy then arrives the page is told, so it can offer to reload.
//  - Libraries and fonts from the CDNs (their addresses name exact versions), the piano samples and the
//    pitch-detection model: saved after the first download and served from the device after that.
//  - Google Fonts' stylesheet, the icons and the manifest: served from the device, then refreshed.
//
// The home-screen app asks for the main files up front (message "warm") so it works offline from the start.

const APP_CACHE = 'fermata-app-v1';   // the app's own pages; a new name drops the old copies
const FILE_CACHE = 'fermata-files';   // versioned libraries, fonts and samples; kept across app updates
const APP = ['./', 'Fermata.html', 'index.html', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
// Keep these in step with LIB, SAMPLE_SETS and the font addresses in Fermata.html. A missing one is harmless:
// every file is also saved the first time the app uses it.
const FILES = [
  'samples/piano-mf.json', 'samples/piano-p.json', 'samples/piano-f.json', 'samples/piano-rel.json',
  'https://cdn.jsdelivr.net/npm/opensheetmusicdisplay@1.8.9/build/opensheetmusicdisplay.min.js',
  'https://cdn.jsdelivr.net/npm/vexflow@3.0.9/src/fonts/petaluma_glyphs.js',
  'https://cdn.jsdelivr.net/gh/steinbergmedia/petaluma@petaluma-1.065/redist/woff/PetalumaScript.woff2',
  'https://cdn.jsdelivr.net/npm/@tonejs/midi@2.0.28/build/Midi.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.gstatic\.com)\//;
const FONT_CSS = /^https:\/\/fonts\.googleapis\.com\//;
const APP_WAIT = 4000;   // ms to wait for a fresh copy of the app before opening the saved one
let updateWaiting = false;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    await cache.addAll(APP.map(u => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('fermata-app-') && k !== APP_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'warm') e.waitUntil(warm());
  if (d.type === 'hello' && updateWaiting && e.source) e.source.postMessage({ type: 'fermata-update' });
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    const scope = new URL(self.registration.scope).pathname;
    if (req.mode === 'navigate' || /\/(Fermata|index)\.html$/.test(url.pathname) || url.pathname === scope) { e.respondWith(appFirst(e)); return; }
    if (/\/samples\/|\/_blob\//.test(url.pathname)) { e.respondWith(keep(req)); return; }
    if (/\/icons\/|\/manifest\.webmanifest$/.test(url.pathname)) { e.respondWith(refresh(e)); return; }
    return;
  }
  if (CDN.test(req.url)) { e.respondWith(keep(req)); return; }
  if (FONT_CSS.test(req.url)) { e.respondWith(refresh(e)); return; }
});

// A script tag's request to a CDN gets an opaque (unreadable) answer; ask for a readable copy instead, so the
// saved copy can be checked and is stored at its real size.
function fetchReadable(req) {
  if (req.mode === 'no-cors' && new URL(req.url).origin !== location.origin)
    return fetch(req.url, { mode: 'cors', credentials: 'omit' }).catch(() => fetch(req));
  return fetch(req);
}

// The app: fresh when the network answers in time, else the saved copy (and a note to the page if a newer copy
// turns up afterwards).
async function appFirst(e) {
  const req = e.request, url = new URL(req.url);
  const key = url.origin + url.pathname;
  const cache = await caches.open(APP_CACHE);
  const net = fetch(req).then(res => {
    if (res.ok) cache.put(key, res.clone()).catch(() => {});
    return res;
  });
  try {
    return await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error('slow')), APP_WAIT))]);
  } catch (err) {
    const saved = await cache.match(key, { ignoreSearch: true });
    if (!saved) return net;
    e.waitUntil(net.then(async res => {
      if (!res.ok) return;
      const [was, now] = await Promise.all([saved.clone().text(), res.clone().text()]);
      if (was !== now) { updateWaiting = true; await tellPages(); }
    }).catch(() => {}));
    return saved;
  }
}

async function tellPages() {
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'fermata-update' });
}

// Versioned files: the saved copy if there is one, else download and save.
async function keep(req) {
  const saved = await caches.match(req.url, { ignoreVary: true });
  if (saved) return saved;
  const res = await fetchReadable(req);
  if (res.ok) {
    const copy = res.clone();
    caches.open(FILE_CACHE).then(c => c.put(req.url, copy)).catch(() => {});
  }
  return res;
}

// Small files that may change: the saved copy now, refreshed in the background.
async function refresh(e) {
  const req = e.request;
  const saved = await caches.match(req.url, { ignoreVary: true });
  const net = fetchReadable(req).then(async res => {
    if (res.ok) await (await caches.open(FILE_CACHE)).put(req.url, res.clone());
    return res;
  });
  if (saved) { e.waitUntil(net.catch(() => {})); return saved; }
  return net;
}

// Download the main files once, one at a time, for the home-screen app.
async function warm() {
  const cache = await caches.open(FILE_CACHE);
  for (const u of FILES) {
    const url = new URL(u, self.registration.scope).href;
    try {
      if (await caches.match(url, { ignoreVary: true })) continue;
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (res.ok) await cache.put(url, res);
    } catch (err) { /* offline or blocked: saved on first use instead */ }
  }
}
