// Lets the player open without a connection. It asks the network first, so a
// new version of the site shows up straight away, and uses the copy it kept
// when that fails or takes too long.
//
// Songs are not handled here: js/downloads.js saves those.

const APP = 'reels-app-v1'; // shared with js/downloads.js
const PATIENCE_MS = 4000;
const SHELL = [
  './', 'css/style.css', 'js/config.js', 'js/downloads.js', 'js/art.js', 'js/lyrics.js', 'js/beam.js', 'js/log.js', 'js/app.js', 'js/install.js',
  'icon.svg', 'icons/apple-touch-icon.png', 'manifest.webmanifest', 'tapes/inventory.json', 'tapes/shelves.json',
];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const AUDIO = /\.(mp3|m4a|aac|ogg|oga|opus|webm|flac|wav)$/i;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP)
    .then(c => c.addAll(SHELL.map(url => new Request(url, { cache: 'no-cache' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (FONT_HOSTS.includes(url.host)) e.respondWith(keptFirst(request));
  else if (url.origin === self.location.origin && !AUDIO.test(url.pathname)) e.respondWith(networkFirst(e));
});

async function keptFirst(request) {
  const app = await caches.open(APP);
  const kept = await app.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (res.ok || res.type === 'opaque') app.put(request, res.clone()).catch(() => {});
  return res;
}

async function networkFirst(e) {
  const { request } = e;
  const app = await caches.open(APP);
  // ?shelf= and ?tape= are read by the page: it's one and the same file
  const name = request.mode === 'navigate' ? new URL('./', self.registration.scope).href : request;

  // "no-cache": ask the server whether it changed, whatever the browser remembers
  const fresh = fetch(request, { cache: 'no-cache' }).then(async res => {
    if (res.ok) await app.put(name, res.clone()).catch(() => {});
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));

  const kept = await app.match(name);
  if (!kept) return fresh;
  const tooLong = new Promise(resolve => setTimeout(resolve, PATIENCE_MS, kept));
  return Promise.race([fresh.catch(() => kept), tooLong]);
}
