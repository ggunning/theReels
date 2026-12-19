(() => {
  'use strict';

  const CFG = window.REELS_CONFIG || {};
  const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|webm|flac|wav)$/i;
  const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const $ = id => document.getElementById(id);
  const audio = $('audio');
  const cabinet = document.querySelector('.cabinet');
  const songCard = window.ReelsSongCard; // facts and lyrics, js/lyrics.js

  const state = {
    tapes: [],           // the tapes on the shelf being shown
    tape: null,
    index: 0,
    mode: 'stop',        // stop | play | pause | ff | rew
    durations: [],
    windTimer: null,
  };

  // ---------- small DOM helper ----------
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'style') node.style.cssText = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null) node.append(c);
    return node;
  }

  const status = msg => { $('status').textContent = msg || ''; };
  const fmt = s => {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), r = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  // =====================================================================
  // Inventory
  // =====================================================================

  async function loadInventory() {
    try {
      const res = await fetch(CFG.inventoryUrl || 'tapes/inventory.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      return (await res.json()).tapes || [];
    } catch {
      return discoverFromGitHub();
    }
  }

  // Fallback: list tapes/ live from the GitHub API (60 requests/hour limit
  // for anonymous visitors, so the generated inventory.json is preferred).
  async function discoverFromGitHub() {
    if (!CFG.repo) return [];
    const branch = CFG.branch || 'main';
    const api = p => fetch(`https://api.github.com/repos/${CFG.repo}/contents/${p}?ref=${branch}`)
      .then(r => (r.ok ? r.json() : []));
    const folders = (await api('tapes')).filter(i => i.type === 'dir');

    return Promise.all(folders.map(async f => {
      const items = await api(f.path);
      const metaItem = items.find(i => i.name === 'tape.json');
      const meta = metaItem ? await fetch(metaItem.download_url).then(r => r.json()).catch(() => ({})) : {};
      const names = new Map((meta.tracks || []).map(t => [t.file, t.title]));
      const songFiles = new Map(items.filter(i => /\.json$/i.test(i.name) && i !== metaItem)
        .map(i => [i.name.replace(/\.json$/i, '').toLowerCase(), i]));
      const tracks = items
        .filter(i => i.type === 'file' && AUDIO_EXT.test(i.name))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map(i => [i, songFiles.get(i.name.replace(AUDIO_EXT, '').toLowerCase())])
        .map(([i, song]) => ({
          title: names.get(i.name) || i.name.replace(AUDIO_EXT, '').replace(/^\s*\d{1,3}\s*[-._)\s]\s*/, '').replace(/_+/g, ' '),
          file: i.name,
          size: i.size,
          url: i.path.split('/').map(encodeURIComponent).join('/'),
          rawUrl: i.download_url,
          githubUrl: i.html_url,
          ...(song && { infoUrl: song.path.split('/').map(encodeURIComponent).join('/'), infoRawUrl: song.download_url }),
        }));
      return {
        id: f.name,
        title: meta.title || f.name,
        artist: meta.artist || '',
        year: meta.year || '',
        color: meta.color || '#8b2e24',
        notes: meta.notes || '',
        hidden: meta.hidden === true,
        folder: f.path,
        githubUrl: f.html_url,
        tracks,
      };
    }));
  }

  const trackUrl = t => (CFG.audioSource === 'raw' && t.rawUrl ? t.rawUrl : t.url);
  const infoUrl = t => (CFG.audioSource === 'raw' && t.infoRawUrl ? t.infoRawUrl : t.infoUrl);

  // =====================================================================
  // Special shelves (?shelf=<name>, defined in tapes/shelves.json)
  // =====================================================================

  async function loadShelves() {
    try {
      const res = await fetch(CFG.shelvesUrl || 'tapes/shelves.json', { cache: 'no-cache' });
      return res.ok ? await res.json() : {};
    } catch {
      return {};
    }
  }

  // Returns the tapes to show. Without a (known) shelf name that's every tape
  // not marked "hidden" in its tape.json.
  function openShelf(allTapes, shelves, name) {
    const id = (name || '').trim().toLowerCase();
    const shelf = Object.hasOwn(shelves, id) ? shelves[id] : null;
    if (!shelf) {
      if (id) status(`There's no shelf called "${id}", so here's the main library.`);
      return allTapes.filter(t => !t.hidden);
    }

    const title = shelf.title || id;
    $('shelf-title').textContent = title;
    document.title = `${title} · The Reels`;
    // so "Add to Home Screen" reopens this shelf rather than the main library
    document.querySelector('link[rel="manifest"]').href = `manifests/${id}.webmanifest`;
    document.querySelector('meta[name="apple-mobile-web-app-title"]').content = title;

    if (shelf.tapes === 'all') return allTapes;
    return (shelf.tapes || []).map(tid => allTapes.find(t => t.id === tid)).filter(Boolean);
  }

  // =====================================================================
  // Shelf
  // =====================================================================

  function renderShelf() {
    const shelf = $('shelf');
    shelf.replaceChildren();
    if (!state.tapes.length) {
      shelf.append(el('p', { class: 'loading' }, 'The shelf is empty. Add a folder to tapes/ and rebuild the inventory.'));
      return;
    }
    const MAX_LISTED = 8;
    for (const tape of state.tapes) {
      const listed = tape.tracks.slice(0, MAX_LISTED);
      const box = el('button', {
        class: 'tape-box',
        style: `--box:${tape.color}`,
        'data-id': tape.id,
        'aria-label': `Load tape ${tape.title}`,
        onclick: () => loadTape(tape, { scroll: true }),
      },
        el('div', { class: 'box-head' },
          el('span', { class: 'maker' }, 'Magnetic Recording Tape'),
          el('span', { class: 'reel-size' }, 'Hi-Fi Reel')),
        el('div', { class: 'box-label' },
          el('h3', {}, tape.title),
          tape.artist ? el('div', { class: 'artist' }, tape.artist) : null,
          tape.tracks.length
            ? el('ol', {}, listed.map(t => el('li', {}, t.title)))
            : el('p', { class: 'blank' }, '— blank tape —'),
          tape.tracks.length > MAX_LISTED ? el('p', { class: 'more' }, `+ ${tape.tracks.length - MAX_LISTED} more`) : null,
          el('div', { class: 'foot' },
            el('span', {}, '7″ · 1200 ft'),
            el('span', {}, tape.year || ''))));
      shelf.append(box);
    }
    markLoadedBox();
  }

  function markLoadedBox() {
    document.querySelectorAll('.tape-box').forEach(b =>
      b.classList.toggle('loaded', !!state.tape && b.dataset.id === state.tape.id));
  }

  // =====================================================================
  // Loading tapes and tracks
  // =====================================================================

  function loadTape(tape, { scroll = false, autoplay = false } = {}) {
    stopWinding();
    audio.pause();
    state.tape = tape;
    state.index = 0;
    state.durations = tape.tracks.map(() => NaN);
    setMode('stop');
    cabinet.classList.remove('no-tape');
    $('np-tape').textContent = tape.title + (tape.artist ? ` · ${tape.artist}` : '');

    const url = new URL(location.href);
    url.searchParams.set('tape', tape.id);
    history.replaceState(null, '', url);

    renderReelCard();
    markLoadedBox();

    if (tape.tracks.length) {
      setTrack(0, autoplay);
      status('');
      probeDurations(tape);
    } else {
      audio.removeAttribute('src');
      audio.load();
      songCard?.clear();
      $('np-track').textContent = 'Blank tape';
      status(`This tape is blank — add audio files to ${tape.folder}/`);
    }
    updateCounter();
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function ejectTape() {
    stopWinding();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    songCard?.clear();
    state.tape = null;
    setMode('stop');
    cabinet.classList.add('no-tape');
    $('np-tape').textContent = '—';
    $('np-track').textContent = 'Select a tape';
    $('reel-card').hidden = true;
    const url = new URL(location.href);
    url.searchParams.delete('tape');
    history.replaceState(null, '', url);
    markLoadedBox();
    updateCounter();
    status('');
    document.querySelector('.shelf').scrollIntoView({ behavior: 'smooth' });
  }

  function setTrack(i, autoplay) {
    const tape = state.tape;
    if (!tape || !tape.tracks[i]) return;
    state.index = i;
    const t = tape.tracks[i];
    audio.src = trackUrl(t);
    songCard?.load(infoUrl(t)); // not awaited: the song plays with or without it
    $('np-track').textContent = `${i + 1}. ${t.title}`;
    highlightTrack();
    updateMediaSession();
    if (autoplay) play();
  }

  // Read each track's length (metadata only) so the card can show durations.
  async function probeDurations(tape) {
    for (let i = 0; i < tape.tracks.length; i++) {
      if (state.tape !== tape) return;
      const d = await new Promise(resolve => {
        const a = new Audio();
        a.preload = 'metadata';
        const done = v => { a.removeAttribute('src'); a.load(); resolve(v); };
        a.onloadedmetadata = () => done(a.duration);
        a.onerror = () => done(NaN);
        a.src = trackUrl(tape.tracks[i]);
      });
      if (state.tape !== tape) return;
      state.durations[i] = d;
      const span = document.querySelector(`#rc-tracks li[data-i="${i}"] .dur`);
      if (span && isFinite(d)) span.textContent = fmt(d);
    }
  }

  function renderReelCard() {
    const tape = state.tape;
    const card = $('reel-card');
    const list = $('rc-tracks');
    $('rc-title').textContent = tape.title;
    list.replaceChildren();
    if (!tape.tracks.length) {
      list.append(el('p', { class: 'blank' }, 'Nothing recorded on this tape yet.'));
    }
    tape.tracks.forEach((t, i) => {
      list.append(el('li', { 'data-i': i },
        el('button', { onclick: () => { stopWinding(); setTrack(i, true); } },
          el('span', {}, t.title),
          el('span', { class: 'dur' }, ''))));
    });
    card.hidden = false;
    highlightTrack();
  }

  function highlightTrack() {
    document.querySelectorAll('#rc-tracks li').forEach(li =>
      li.classList.toggle('current', Number(li.dataset.i) === state.index));
  }

  // =====================================================================
  // Transport
  // =====================================================================

  function setMode(mode) {
    state.mode = mode;
    cabinet.classList.toggle('playing', mode === 'play');
    $('btn-ff').classList.toggle('down', mode === 'ff');
    $('btn-rew').classList.toggle('down', mode === 'rew');
    $('btn-play').classList.toggle('down', mode === 'play');
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = mode === 'play' ? 'playing' : (mode === 'stop' ? 'none' : 'paused');
    }
  }

  async function play() {
    if (!state.tape || !state.tape.tracks.length) return;
    stopWinding();
    setupAnalyser();
    try {
      await audio.play();
      setMode('play');
      status('');
    } catch (err) {
      if (err.name !== 'AbortError') status('Could not play this track: ' + err.message);
      setMode('pause');
    }
  }

  function pause() { audio.pause(); setMode('pause'); }

  function stop() {
    stopWinding();
    audio.pause();
    setMode('stop');
  }

  function togglePlay() {
    if (state.mode === 'play') pause(); else play();
  }

  // Fast wind: move through the tape at ~15x, crossing track boundaries.
  const WIND_STEP = 1.5, WIND_MS = 100;

  function wind(dir) {
    if (!state.tape || !state.tape.tracks.length) return;
    if (state.mode === (dir > 0 ? 'ff' : 'rew')) { stop(); return; } // press again to release
    stopWinding();
    audio.pause();
    setMode(dir > 0 ? 'ff' : 'rew');
    state.windTimer = setInterval(() => {
      const dur = audio.duration;
      if (!isFinite(dur)) return; // waiting on metadata
      const next = audio.currentTime + dir * WIND_STEP;
      if (dir > 0 && next >= dur - 0.25) {
        if (state.index < state.tape.tracks.length - 1) setTrack(state.index + 1, false);
        else { audio.currentTime = dur; stop(); }
      } else if (dir < 0 && next <= 0) {
        if (state.index > 0) {
          setTrack(state.index - 1, false);
          audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.max(0, audio.duration - 0.5); }, { once: true });
        } else { audio.currentTime = 0; stop(); }
      } else {
        audio.currentTime = next;
      }
      updateCounter();
    }, WIND_MS);
  }

  function stopWinding() {
    clearInterval(state.windTimer);
    state.windTimer = null;
    if (state.mode === 'ff' || state.mode === 'rew') setMode('stop');
  }

  function skip(dir) {
    if (!state.tape) return;
    const i = state.index + dir;
    if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (i >= 0 && i < state.tape.tracks.length) setTrack(i, state.mode === 'play');
  }

  // Jump within the current track, playing or not.
  function seekTo(seconds) {
    stopWinding();
    const src = audio.src;
    const go = () => {
      if (audio.src !== src) return; // another track was loaded meanwhile
      audio.currentTime = seconds;
      updateCounter();
      updatePositionState();
    };
    if (audio.readyState >= 1) go();
    else audio.addEventListener('loadedmetadata', go, { once: true });
  }

  songCard?.init({ audio, seek: seekTo, mode: () => state.mode });

  audio.addEventListener('ended', () => {
    if (state.tape && state.index < state.tape.tracks.length - 1) setTrack(state.index + 1, true);
    else setMode('stop');
  });
  audio.addEventListener('pause', () => { if (state.mode === 'play') setMode('pause'); });
  audio.addEventListener('play', () => { if (state.mode !== 'play') setMode('play'); });
  audio.addEventListener('timeupdate', updateCounter);
  audio.addEventListener('loadedmetadata', () => {
    state.durations[state.index] = audio.duration;
    updatePositionState();
  });
  audio.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    const t = state.tape?.tracks[state.index];
    status(`Couldn't load "${t?.title}". Check the file is pushed to GitHub.`);
    setMode('stop');
  });

  $('btn-play').addEventListener('click', togglePlay);
  $('btn-stop').addEventListener('click', stop);
  $('btn-ff').addEventListener('click', () => wind(1));
  $('btn-rew').addEventListener('click', () => wind(-1));
  $('btn-eject').addEventListener('click', ejectTape);

  const vol = $('volume');
  if (IS_IOS) {
    vol.parentElement.hidden = true; // iOS only allows the hardware buttons
  } else {
    audio.volume = Number(vol.value);
    vol.addEventListener('input', () => { audio.volume = Number(vol.value); });
  }

  document.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowRight') skip(1);
    else if (e.code === 'ArrowLeft') skip(-1);
  });

  // ---------- Lock screen / headphone controls ----------
  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !state.tape) return;
    const t = state.tape.tracks[state.index];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: state.tape.artist || 'The Reels',
      album: state.tape.title,
      artwork: [{ src: new URL('icon.svg', location.href).href, sizes: '512x512', type: 'image/svg+xml' }],
    });
  }

  function updatePositionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    if (!isFinite(audio.duration)) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration, playbackRate: 1, position: Math.min(audio.currentTime, audio.duration),
      });
    } catch { /* some browsers are picky */ }
  }

  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const handlers = {
      play: () => play(),
      pause: () => pause(),
      stop: () => stop(),
      nexttrack: () => skip(1),
      previoustrack: () => skip(-1),
      seekto: d => { audio.currentTime = d.seekTime; updatePositionState(); },
      seekforward: d => { audio.currentTime += d.seekOffset || 10; },
      seekbackward: d => { audio.currentTime -= d.seekOffset || 10; },
    };
    for (const [k, fn] of Object.entries(handlers)) {
      try { ms.setActionHandler(k, fn); } catch { /* unsupported action */ }
    }
  }

  // =====================================================================
  // Reels
  // =====================================================================

  const SVGNS = 'http://www.w3.org/2000/svg';
  const R_FLANGE = 92, R_HUB = 18, R_MIN = 24, R_MAX = 84;
  const ROLLER_L = [124, 215], ROLLER_R = [276, 215];

  function svg(tag, attrs) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  }

  function polar(r, deg) {
    const a = (deg * Math.PI) / 180;
    return [r * Math.cos(a), r * Math.sin(a)];
  }

  function buildReel(group, cx, cy) {
    group.setAttribute('transform', `translate(${cx} ${cy})`);
    group.classList.add('reel');
    const spin = svg('g', {});
    const pack = svg('circle', { class: 'pack', r: R_MAX });
    const sheen = svg('path', { class: 'sheen' });

    // flange: a disc with three windows cut out (evenodd fill)
    let d = `M ${-R_FLANGE} 0 a ${R_FLANGE} ${R_FLANGE} 0 1 0 ${2 * R_FLANGE} 0 a ${R_FLANGE} ${R_FLANGE} 0 1 0 ${-2 * R_FLANGE} 0 Z`;
    const r1 = 28, r2 = 84, span = 78;
    for (let k = 0; k < 3; k++) {
      const a0 = k * 120 - 90 - span / 2 + 60, a1 = a0 + span;
      const [x1, y1] = polar(r1, a0), [x2, y2] = polar(r2, a0);
      const [x3, y3] = polar(r2, a1), [x4, y4] = polar(r1, a1);
      d += ` M ${x1} ${y1} L ${x2} ${y2} A ${r2} ${r2} 0 0 1 ${x3} ${y3} L ${x4} ${y4} A ${r1} ${r1} 0 0 0 ${x1} ${y1} Z`;
    }
    const flange = svg('path', { class: 'flange', d, 'fill-rule': 'evenodd' });
    const rim = svg('circle', { r: R_FLANGE - 3, fill: 'none', stroke: 'rgba(255,255,255,.35)', 'stroke-width': 1 });

    const hub = svg('g', {});
    hub.append(svg('circle', { class: 'hub', r: R_HUB }));
    for (let k = 0; k < 3; k++) {
      const [x, y] = polar(R_HUB - 7, k * 120 - 90);
      hub.append(svg('circle', { class: 'hub-hole', cx: x, cy: y, r: 2.4 }));
    }
    hub.append(svg('circle', { class: 'hub-hole', r: 5.5 }));

    spin.append(pack, sheen, flange, rim, hub);
    group.append(spin);
    return { spin, pack, sheen, cx, cy, angle: Math.random() * 360 };
  }

  const reels = {
    left: buildReel($('reel-left'), 100, 104),
    right: buildReel($('reel-right'), 300, 104),
  };

  function setPack(reel, r) {
    reel.r = r;
    reel.pack.setAttribute('r', r.toFixed(2));
    const [x1, y1] = polar(r - 5, 200), [x2, y2] = polar(r - 5, 250);
    reel.sheen.setAttribute('d', `M ${x1} ${y1} A ${r - 5} ${r - 5} 0 0 1 ${x2} ${y2}`);
  }

  // Tangent point on a reel's tape pack for a line running to an external point.
  function tangent(reel, [px, py], side) {
    const dx = px - reel.cx, dy = py - reel.cy;
    const d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx) + side * Math.acos(Math.min(1, reel.r / d));
    return [reel.cx + reel.r * Math.cos(a), reel.cy + reel.r * Math.sin(a)];
  }

  function tapeProgress() {
    const tape = state.tape;
    if (!tape || !tape.tracks.length) return 0;
    const n = tape.tracks.length;
    const f = isFinite(audio.duration) && audio.duration > 0 ? audio.currentTime / audio.duration : 0;
    return Math.min(1, (state.index + f) / n);
  }

  // Tape length is proportional to pack area, so radius follows a sqrt curve.
  const packRadius = p => Math.sqrt(R_MIN ** 2 + p * (R_MAX ** 2 - R_MIN ** 2));

  let speed = 0, last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    const target = { play: 1, ff: 8, rew: -8 }[state.mode] || 0;
    speed += (target - speed) * Math.min(1, dt * (Math.abs(target) > 1 ? 3 : 6)); // motors spin up and coast down

    const p = tapeProgress();
    setPack(reels.left, packRadius(1 - p));
    setPack(reels.right, packRadius(p));

    // constant linear tape speed -> small packs spin faster
    for (const reel of [reels.left, reels.right]) {
      reel.angle = (reel.angle + speed * 7200 / reel.r * dt) % 360;
      reel.spin.setAttribute('transform', `rotate(${reel.angle.toFixed(2)})`);
    }

    const [lx, ly] = tangent(reels.left, ROLLER_L, 1);
    const [rx, ry] = tangent(reels.right, ROLLER_R, -1);
    const tl = $('tape-left'), tr = $('tape-right');
    tl.setAttribute('x1', lx); tl.setAttribute('y1', ly); tl.setAttribute('x2', ROLLER_L[0]); tl.setAttribute('y2', ROLLER_L[1]);
    tr.setAttribute('x1', ROLLER_R[0]); tr.setAttribute('y1', ROLLER_R[1]); tr.setAttribute('x2', rx); tr.setAttribute('y2', ry);

    updateVu(dt);
    songCard?.tick();
    requestAnimationFrame(frame);
  }

  // =====================================================================
  // VU meter + counter
  // =====================================================================

  const VU_MIN = -50, VU_MAX = 50;
  (function drawTicks() {
    const g = document.querySelector('.vu-ticks');
    for (let i = 0; i <= 10; i++) {
      const deg = VU_MIN + (i / 10) * (VU_MAX - VU_MIN) - 90;
      const [x1, y1] = polar(52, deg), [x2, y2] = polar(i % 5 === 0 ? 44 : 47, deg);
      g.append(svg('line', { x1: 60 + x1, y1: 66 + y1, x2: 60 + x2, y2: 66 + y2, stroke: i >= 8 ? '#b3261e' : '#3b2a12' }));
    }
  })();

  let analyser = null, vuBuf = null, vuLevel = 0;

  // A Web Audio analyser drives the needle from the real signal. iOS suspends
  // Web Audio in the background (which would mute the lock-screen playback),
  // so there the needle is animated instead.
  function setupAnalyser() {
    if (analyser || IS_IOS || !window.AudioContext) return;
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaElementSource(audio);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      vuBuf = new Float32Array(analyser.fftSize);
      src.connect(analyser).connect(ctx.destination);
      audio.addEventListener('play', () => ctx.resume());
      ctx.resume();
    } catch { analyser = null; }
  }

  function updateVu(dt) {
    let target = 0;
    if (state.mode === 'play') {
      if (analyser) {
        analyser.getFloatTimeDomainData(vuBuf);
        let sum = 0;
        for (let i = 0; i < vuBuf.length; i++) sum += vuBuf[i] * vuBuf[i];
        target = Math.min(1, Math.sqrt(sum / vuBuf.length) * 3.2);
      } else {
        target = 0.55 + 0.25 * Math.sin(performance.now() / 170) * Math.sin(performance.now() / 410) + (Math.random() - 0.5) * 0.25;
      }
    }
    // VU ballistics: quick rise, slower fall
    const k = target > vuLevel ? 14 : 4;
    vuLevel += (target - vuLevel) * Math.min(1, dt * k);
    const deg = VU_MIN + vuLevel * (VU_MAX - VU_MIN);
    $('vu-needle').style.transform = `rotate(${deg.toFixed(1)}deg)`;
  }

  let lastPos = 0;
  function updateCounter() {
    const digits = fmt(state.tape ? audio.currentTime : 0).replace(':', '');
    for (let i = 0; i < 4; i++) {
      const d = $('c' + i);
      if (d.textContent !== digits[i]) d.textContent = digits[i];
    }
    const now = Date.now();
    if (now - lastPos > 5000) { lastPos = now; updatePositionState(); }
  }

  // =====================================================================
  // Boot
  // =====================================================================

  cabinet.classList.add('no-tape');
  requestAnimationFrame(frame);

  Promise.all([loadInventory(), loadShelves()]).then(([allTapes, shelves]) => {
    const params = new URLSearchParams(location.search);
    state.tapes = openShelf(allTapes, shelves, params.get('shelf'));
    renderShelf();
    const tape = allTapes.find(t => t.id === params.get('tape'));
    if (tape) loadTape(tape);
  }).catch(err => {
    $('shelf').replaceChildren(el('p', { class: 'loading' }, 'Could not reach the tape library.'));
    status(err.message);
  });
})();
