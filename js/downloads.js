// Downloads whole songs so they play from the device instead of the network.
//
// iPhones will only stream audio from a server that can send part of a file,
// which not every static host does. A local copy avoids that, works offline
// and isn't downloaded twice.
//
// Songs are saved with the Cache API under their address + fingerprint, so a
// replaced song gets fetched again. Where that isn't available (plain http on
// the local network, some private windows) they are only held in memory.
window.ReelsDownloads = (() => {
  'use strict';

  const SONGS = 'reels-songs-v1';
  const APP = 'reels-app-v1';     // shared with sw.js
  const STALL_MS = 20000;         // give up when nothing arrives for this long
  const TYPES = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg',
    opus: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac', wav: 'audio/wav',
  };

  const canSave = 'caches' in window;
  const urls = new Map();     // key -> object URL, for the songs in focus
  const inFlight = new Map(); // key -> { promise, controller, keep, progress }
  let focus = new Set();      // keys of the current and next song
  let addressOf = t => t.url;

  const version = t => t.hash || t.size || '';
  const key = t => `${new URL(t.url, document.baseURI).href}?v=${version(t)}`;
  const openSongs = () => caches.open(SONGS);

  async function saved(k) {
    if (!canSave) return null;
    try {
      const hit = await (await openSongs()).match(k);
      return hit ? await hit.blob() : null;
    } catch { return null; }
  }

  async function save(k, blob) {
    if (!canSave) return false;
    try {
      await (await openSongs()).put(k, new Response(blob, { headers: { 'Content-Type': blob.type } }));
      return true;
    } catch { return false; } // out of space: it still plays from memory
  }

  // Files that go with a song (facts, lyrics, pictures), so they're there offline.
  async function saveExtra(url) {
    if (!canSave || !url) return;
    try {
      const app = await caches.open(APP);
      if (!(await app.match(url))) await app.add(url);
    } catch { /* not essential */ }
  }

  async function fetchSong(t, entry) {
    const { controller } = entry;
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('the download stalled')), STALL_MS);
    };
    try {
      alive();
      const res = await fetch(`${addressOf(t)}?v=${version(t)}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const chunks = [];
      let size = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        chunks.push(value);
        size += value.length;
        if (t.size) entry.progress = Math.min(1, size / t.size);
      }
      // catches cut-off downloads and error pages served in place of a song
      if (t.size && size !== t.size) throw new Error(`got ${size} of ${t.size} bytes`);
      return new Blob(chunks, { type: TYPES[t.file.split('.').pop().toLowerCase()] || 'audio/mpeg' });
    } finally {
      clearTimeout(timer);
    }
  }

  // Resolves to { blob, stored }.
  function download(t, { keep = false } = {}) {
    const k = key(t);
    const running = inFlight.get(k);
    if (running) {
      running.keep ||= keep;
      return running.promise;
    }
    const entry = { controller: new AbortController(), keep, progress: 0 };
    entry.promise = (async () => {
      const old = await saved(k);
      if (old) return { blob: old, stored: true };
      const blob = await fetchSong(t, entry);
      const stored = await save(k, blob);
      for (const url of [t.infoUrl, ...(t.art || [])]) saveExtra(url);
      return { blob, stored };
    })().finally(() => { if (inFlight.get(k) === entry) inFlight.delete(k); });
    inFlight.set(k, entry);
    return entry.promise;
  }

  // Taken off the list at once, so asking for the song again starts afresh.
  function cancel(k) {
    inFlight.get(k).controller.abort();
    inFlight.delete(k);
  }

  // A playable address for a song, downloading it first if need be.
  async function load(t) {
    const k = key(t);
    if (urls.has(k)) return urls.get(k);
    const { blob } = await download(t);
    if (!focus.has(k)) throw new DOMException('No longer wanted', 'AbortError');
    if (!urls.has(k)) urls.set(k, URL.createObjectURL(blob));
    return urls.get(k);
  }

  // Frees every song but these, and drops downloads nobody is waiting for.
  function focusOn(tracks) {
    focus = new Set(tracks.map(key));
    for (const [k, url] of urls) {
      if (!focus.has(k)) { URL.revokeObjectURL(url); urls.delete(k); }
    }
    for (const [k, entry] of inFlight) {
      if (!focus.has(k) && !entry.keep) cancel(k);
    }
  }

  // For a copy that turns out not to play.
  async function forget(t) {
    const k = key(t);
    if (urls.has(k)) { URL.revokeObjectURL(urls.get(k)); urls.delete(k); }
    if (canSave) await (await openSongs()).delete(k).catch(() => {});
  }

  // =====================================================================
  // Whole tapes
  // =====================================================================

  // Saves all songs of a tape, one after the other. A song that fails is skipped;
  // it gets another chance the next time.
  async function keepAll(tracks, { signal, extras = [] }) {
    if (!canSave) return;
    // ask the browser not to clear them out (Firefox would bother the listener about it)
    if (!/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {});
    extras.forEach(saveExtra);
    for (const t of tracks) {
      if (signal.aborted) return;
      const stop = () => {
        const k = key(t), entry = inFlight.get(k);
        if (!entry) return;
        entry.keep = false;
        if (!focus.has(k)) cancel(k);
      };
      signal.addEventListener('abort', stop, { once: true });
      try {
        const { stored } = await download(t, { keep: true });
        if (!stored) return; // no room left on this device
      } catch (err) {
        if (!signal.aborted) console.warn(`Couldn't save "${t.title}":`, err.message);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    }
  }

  // The folders of the tapes that have songs on this device.
  async function savedTapes() {
    if (!canSave) return [];
    try {
      const tapes = new URL('tapes/', document.baseURI).href;
      const songs = await (await openSongs()).keys();
      return [...new Set(songs.filter(r => r.url.startsWith(tapes)).map(r => r.url.slice(tapes.length).split('/')[0]))];
    } catch { return []; }
  }

  // Deletes songs, lyrics and pictures that were replaced or taken off the site.
  // Returns the songs that have a new version, as the old one had been saved.
  async function prune(tracks, extras) {
    if (!canSave) return [];
    try {
      const current = new Set(tracks.map(t => new URL(key(t)).href));
      const gone = new Set();
      const songs = await openSongs();
      for (const req of await songs.keys()) {
        if (current.has(req.url)) continue;
        await songs.delete(req);
        gone.add(req.url.split('?')[0]);
      }

      const wanted = new Set(extras.map(url => new URL(url, document.baseURI).href));
      wanted.add(new URL('tapes/inventory.json', document.baseURI).href);
      const ours = ['tapes/', 'codes/'].map(dir => new URL(dir, document.baseURI).href);
      const app = await caches.open(APP);
      for (const req of await app.keys()) {
        if (ours.some(dir => req.url.startsWith(dir)) && !wanted.has(req.url)) await app.delete(req);
      }
      return tracks.filter(t => gone.has(new URL(t.url, document.baseURI).href));
    } catch { return []; } // tidy up another time
  }

  return {
    canSave,
    init: o => { addressOf = o.addressOf; },
    ready: t => urls.get(key(t)) || null,
    progress: t => inFlight.get(key(t))?.progress || 0,
    load, focusOn, forget, keepAll, saveExtra, savedTapes, prune,
  };
})();
