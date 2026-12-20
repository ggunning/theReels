(() => {
  'use strict';

  const CFG = window.REELS_CONFIG || {};
  const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|webm|flac|wav)$/i;
  const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const $ = id => document.getElementById(id);
  const audio = $('audio');
  const cabinet = document.querySelector('.player');
  const art = window.ReelsArt; // pictures, js/art.js
  const songCard = window.ReelsSongCard; // facts and lyrics, js/lyrics.js
  const downloads = window.ReelsDownloads; // local copies of songs, js/downloads.js

  const state = {
    tapes: [],           // the tapes on the shelf being shown
    tape: null,
    index: 0,
    mode: 'stop',        // stop | play | pause
    durations: [],
    whirl: null,         // { dir, until }: the reels racing to another song
    wantPlay: false,     // the listener pressed play (the song may not be here yet)
    loading: false,      // waiting for the current song to download
    source: '',          // local | stream
    startAt: null,       // seconds into the song, once it's ready
    ticket: 0,           // tells a finished download whether it's still wanted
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
  // The top of the machine shows the tapes or the loaded tape's songs
  // =====================================================================

  function setView(name) {
    cabinet.dataset.view = name;
    for (const b of document.querySelectorAll('.views button')) {
      b.disabled = b.dataset.show !== 'tapes' && !state.tape;
      b.setAttribute('aria-pressed', String(b.dataset.show === name));
    }
  }
  document.querySelector('.views').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b) setView(b.dataset.show);
  });

  // =====================================================================
  // Inventory
  // =====================================================================

  async function fetchInventory() {
    const res = await fetch(CFG.inventoryUrl || 'tapes/inventory.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const { tapes, app } = await res.json();
    if (!Array.isArray(tapes)) throw new Error('not a tape inventory');
    return { tapes, app };
  }

  // "complete" is false for the stand-in list from GitHub: saved songs are only
  // cleared out on the word of the real inventory.
  async function loadInventory() {
    try {
      return { ...await fetchInventory(), complete: true };
    } catch {
      return { tapes: await discoverFromGitHub(), complete: false };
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
          hash: i.sha,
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

  async function loadShelves(otherwise = {}) {
    try {
      const res = await fetch(CFG.shelvesUrl || 'tapes/shelves.json', { cache: 'no-cache' });
      return res.ok ? await res.json() : otherwise;
    } catch {
      return otherwise;
    }
  }

  // Returns the tapes to show. Without a (known) shelf name that's every tape
  // not marked "hidden" in its tape.json.
  function openShelf(allTapes, shelves, name) {
    const id = (name || '').trim().toLowerCase();
    const shelf = Object.hasOwn(shelves, id) ? shelves[id] : null;
    if (!shelf) {
      if (id) status(`There's no shelf called "${id}", so here's the main library.`);
      // blank tapes go to the back of the shelf
      return allTapes.filter(t => !t.hidden).sort((a, b) => !a.tracks.length - !b.tracks.length);
    }

    const title = shelf.title || id;
    $('shelf-title').textContent = title;
    document.title = `${title} · The Reels`;
    // so "Add to Home Screen" reopens this shelf rather than the main library
    document.querySelector('link[rel="manifest"]').href = `manifests/${id}.webmanifest`;
    document.querySelector('meta[name="apple-mobile-web-app-title"]').content = title;

    if (shelf.tapes === 'all') return [...allTapes].sort((a, b) => !a.tracks.length - !b.tracks.length);
    return (shelf.tapes || []).map(tid => allTapes.find(t => t.id === tid)).filter(Boolean);
  }

  // =====================================================================
  // Shelf
  // =====================================================================

  function renderShelf() {
    const shelf = $('shelf');
    shelf.replaceChildren();
    if (!state.tapes.length) {
      shelf.append(el('p', { class: 'loading-note' }, 'The shelf is empty. Add a folder to tapes/ and rebuild the inventory.'));
      return;
    }
    for (const tape of state.tapes) {
      const pictures = art.forTape(tape);
      shelf.append(el('button', {
        class: `tape-box${pictures.length > 1 ? ' several' : ''}`,
        style: `--box:${tape.color}`,
        'data-id': tape.id,
        'aria-label': `${tape.title}, ${tape.tracks.length ? `${tape.tracks.length} songs` : 'blank tape'}`,
        onclick: () => {
          if (tape === state.tape) setView('songs'); // already threaded: don't stop it
          else loadTape(tape);
        },
      },
        pictures.slice(0, 3).reverse().map(src => el('img', { src, alt: '', draggable: 'false' })),
        el('span', { class: 'box-label' },
          el('span', { class: 'box-title' }, tape.title),
          el('span', { class: 'box-foot' }, [
            tape.tracks.length ? `${tape.tracks.length} songs` : 'Blank tape', tape.year,
          ].filter(Boolean).join(' · ')))));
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

  function loadTape(tape, { autoplay = false } = {}) {
    unloadTrack();
    state.tape = tape;
    state.index = 0;
    state.durations = tape.tracks.map(() => NaN);
    setMode('stop');
    cabinet.classList.remove('no-tape');
    setView('songs');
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
      songCard?.clear();
      $('np-track').textContent = 'Blank tape';
      status(`This tape is blank — add audio files to ${tape.folder}/`);
    }
    updateCounter();
  }

  function ejectTape() {
    unloadTrack();
    songCard?.clear();
    state.tape = null;
    setMode('stop');
    cabinet.classList.add('no-tape');
    $('np-tape').textContent = '—';
    $('np-track').textContent = 'Select a tape';
    const url = new URL(location.href);
    url.searchParams.delete('tape');
    history.replaceState(null, '', url);
    markLoadedBox();
    updateCounter();
    status('');
    setView('tapes');
  }

  // A breath of silence. iPhones only let a page start sound in answer to a
  // tap, so this plays from the tap until the song has been downloaded.
  const SILENCE = (() => {
    const rate = 8000, n = rate, v = new DataView(new ArrayBuffer(44 + n));
    const str = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    str(36, 'data'); v.setUint32(40, n, true);
    new Uint8Array(v.buffer, 44).fill(128);
    return URL.createObjectURL(new Blob([v], { type: 'audio/wav' }));
  })();

  function setLoading(on) {
    state.loading = on;
    cabinet.classList.toggle('loading', on);
    $('deck-loading').textContent = on ? 'Threading tape…' : '';
    $('deck-progress').textContent = '';
  }

  function emptyAudio() {
    audio.pause();
    audio.loop = false;
    audio.removeAttribute('src');
    audio.load();
  }

  function unloadTrack() {
    state.ticket++;
    state.wantPlay = false;
    state.startAt = null;
    setLoading(false);
    emptyAudio();
    keeping?.abort();
    downloads?.focusOn([]);
  }

  // Play was pressed but the song isn't here yet.
  function playSilence() {
    setMode('pause');
    audio.loop = true;
    audio.src = SILENCE;
    audio.play().catch(() => {});
  }

  function useSource(url, source) {
    setLoading(false);
    state.source = source;
    audio.loop = false;
    audio.src = url;
    if (state.wantPlay) play();
    else fetchNext();
    if (!keeping || keeping.signal.aborted) keepTape();
  }

  // Have the next song ready before this one ends: with the screen locked
  // there may be no chance to download it then.
  function fetchNext() {
    const next = state.tape?.tracks[state.index + 1];
    if (next && !state.loading) downloads?.load(next).catch(() => {});
  }

  function setTrack(i, autoplay) {
    const tape = state.tape;
    if (!tape || !tape.tracks[i]) return;
    state.index = i;
    const t = tape.tracks[i];
    state.startAt = null;
    state.wantPlay = !!autoplay;
    const ticket = ++state.ticket;

    const local = downloads?.ready(t);
    if (local || !downloads) {
      useSource(local || trackUrl(t), local ? 'local' : 'stream');
    } else {
      setLoading(true);
      emptyAudio();
      if (autoplay) playSilence();
      downloads.load(t).then(
        url => { if (ticket === state.ticket) useSource(url, 'local'); },
        err => {
          if (ticket !== state.ticket) return;
          console.warn(`Streaming "${t.title}" instead of downloading it:`, err.message);
          useSource(trackUrl(t), 'stream');
        });
    }
    downloads?.focusOn([t, tape.tracks[i + 1]].filter(Boolean));
    if (state.loading) keeping?.abort(); // this song first, saving the rest goes on after

    songCard?.load(infoUrl(t)); // not awaited: the song plays with or without it
    $('np-track').textContent = `${i + 1}. ${t.title}`;
    showArt(art.forTrack(tape, t));
    highlightTrack();
    updateMediaSession();
  }

  // Read each track's length (metadata only) so the card can show durations.
  async function probeDurations(tape) {
    for (let i = 0; i < tape.tracks.length; i++) {
      if (state.tape !== tape) return;
      const known = tape.tracks[i].duration;
      const d = known || await new Promise(resolve => {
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
    const list = $('rc-tracks');
    $('rc-title').textContent = tape.title;
    $('rc-about').textContent = [tape.artist, tape.year].filter(Boolean).join(' · ');
    list.replaceChildren();
    if (!tape.tracks.length) {
      list.append(el('li', { class: 'blank' }, 'Nothing recorded on this tape yet.'));
    }
    tape.tracks.forEach((t, i) => {
      list.append(el('li', { 'data-i': i },
        el('button', { onclick: () => setTrack(i, true) },
          el('span', { class: 'name' }, `${i + 1}. ${t.title}`),
          el('span', { class: 'dur' }, ''))));
    });
    list.scrollTop = 0;
    highlightTrack();
  }

  // ---------- Pictures of the song ----------
  const PICTURE_MS = 12000;
  let pictures = [], picture = 0, pictureTimer = null;

  function showArt(list) {
    clearInterval(pictureTimer);
    pictures = list;
    picture = 0;
    fadeTo(pictures[0]);
    if (pictures.length > 1) {
      pictureTimer = setInterval(() => {
        if (state.mode !== 'play') return;
        picture = (picture + 1) % pictures.length;
        fadeTo(pictures[picture]);
      }, PICTURE_MS);
    }
  }

  function fadeTo(src) {
    const box = $('art');
    if (box.lastElementChild?.getAttribute('src') === src) return;
    const next = el('img', { src, alt: '' });
    next.addEventListener('error', () => next.remove());
    box.append(next);
    while (box.children.length > 2) box.firstElementChild.remove();
    requestAnimationFrame(() => requestAnimationFrame(() => next.classList.add('on')));
  }

  // ---------- Every tape that's opened is kept on the device ----------
  let keeping = null;

  function keepTape() {
    keeping?.abort(); // one tape at a time; a half-kept one goes on when it's opened again
    const tape = state.tape;
    if (!tape || !downloads) return;
    keeping = new AbortController();
    downloads.keepAll(tape.tracks, { extras: tape.art, signal: keeping.signal });
  }
  window.addEventListener('online', keepTape); // pick up what was missed

  function highlightTrack() {
    const list = $('rc-tracks');
    for (const li of list.children) {
      const current = Number(li.dataset.i) === state.index;
      li.classList.toggle('current', current);
      if (!current) continue;
      // keep it in sight, with the song before it above
      const top = li.offsetTop - li.offsetHeight;
      if (li.offsetTop < list.scrollTop || li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top;
    }
  }

  // =====================================================================
  // Transport
  // =====================================================================

  function setMode(mode) {
    state.mode = mode;
    cabinet.classList.toggle('playing', mode === 'play');
    cabinet.classList.toggle('live', mode !== 'stop'); // the eye projects
    if (mode === 'stop') reloadIfNew();
    $('btn-play').classList.toggle('down', mode === 'play');
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = mode === 'play' ? 'playing' : (mode === 'stop' ? 'none' : 'paused');
    }
  }

  async function play() {
    if (!state.tape && state.tapes.length) { // nothing loaded: take the first tape
      setupAnalyser(); // while the tap still counts as one
      loadTape(state.tapes[0], { autoplay: true });
      return;
    }
    if (!state.tape || !state.tape.tracks.length) return;
    setupAnalyser();
    state.wantPlay = true;
    if (state.loading) { playSilence(); return; }
    const { ticket, source } = state;
    const replaced = () => ticket !== state.ticket || source !== state.source;
    try {
      await audio.play();
      if (replaced()) return;
      setMode('play');
      status('');
      fetchNext();
    } catch (err) {
      if (replaced()) return;
      if (err.name === 'NotSupportedError') return; // the audio error handler deals with it
      state.wantPlay = false;
      if (err.name === 'NotAllowedError') status('Ready. Press Play to start.');
      else if (err.name !== 'AbortError') status('Could not play this track: ' + err.message);
      setMode('pause');
    }
  }

  function pause() { state.wantPlay = false; audio.pause(); setMode('pause'); }

  function stop() {
    state.wantPlay = false;
    audio.pause();
    setMode('stop');
  }

  function togglePlay() {
    if (state.mode === 'play' || (state.loading && state.wantPlay)) pause(); else play();
  }

  // The F.Fwd and Rew keys: the next or previous song. It plays if one was
  // playing, and the reels whirl for a moment on the way there.
  const WHIRL_MS = 800;

  function changeSong(dir) {
    const tracks = state.tape?.tracks;
    if (!tracks?.length) return;
    const i = state.index + dir;
    if (i >= tracks.length) { status('That was the last song on this tape.'); return; }
    status('');
    state.whirl = { dir, until: performance.now() + WHIRL_MS };
    setTrack(Math.max(0, i), state.mode === 'play' || state.wantPlay); // before the first: start it again
  }

  // Arrow keys, lock screen and headphones.
  function skip(dir) {
    if (!state.tape) return;
    const i = state.index + dir;
    if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (i >= 0 && i < state.tape.tracks.length) setTrack(i, state.mode === 'play' || state.wantPlay);
  }

  // Jump within the current track, playing or not.
  function seekTo(seconds) {
    if (state.loading || audio.readyState < 1) { state.startAt = seconds; return; }
    audio.currentTime = seconds;
    updateCounter();
    updatePositionState();
  }

  downloads?.init({ addressOf: trackUrl });
  songCard?.init({ audio, seek: seekTo, mode: () => state.mode });
  window.ReelsLog?.init({
    audio,
    nowOn: () => {
      const t = !state.loading && state.tape?.tracks[state.index];
      return t ? { tape: state.tape.title, song: t.title, length: Math.round(audio.duration) || Math.round(t.duration) || 0 } : null;
    },
  });

  // While a song is loading, these events are about the silence: ignore them.
  audio.addEventListener('ended', () => {
    if (state.loading) return;
    if (state.tape && state.index < state.tape.tracks.length - 1) setTrack(state.index + 1, true);
    else { state.wantPlay = false; setMode('stop'); }
  });
  audio.addEventListener('pause', () => {
    if (state.loading || state.mode !== 'play') return;
    if (!audio.ended) state.wantPlay = false;
    setMode('pause');
  });
  audio.addEventListener('play', () => { if (!state.loading && state.mode !== 'play') setMode('play'); });
  audio.addEventListener('timeupdate', updateCounter);
  audio.addEventListener('loadedmetadata', () => {
    if (state.loading) return;
    if (state.startAt !== null) {
      audio.currentTime = state.startAt;
      state.startAt = null;
    }
    state.durations[state.index] = audio.duration;
    updatePositionState();
  });
  audio.addEventListener('error', () => {
    if (state.loading || !audio.getAttribute('src')) return;
    const t = state.tape?.tracks[state.index];
    if (t && state.source === 'local') { // a bad copy: drop it and stream instead
      downloads.forget(t);
      useSource(trackUrl(t), 'stream');
      return;
    }
    state.wantPlay = false;
    status(navigator.onLine
      ? `Couldn't load "${t?.title}". Check the file is pushed to GitHub.`
      : `You're offline, and "${t?.title}" isn't saved on ${DEVICE}.`);
    setMode('stop');
  });

  // Tapping the empty spindle points to the tapes.
  $('slot').addEventListener('click', () => {
    setView('tapes');
    const shelf = $('shelf');
    shelf.classList.remove('nudge');
    void shelf.offsetWidth; // start the animation afresh
    shelf.classList.add('nudge');
  });

  $('btn-play').addEventListener('click', togglePlay);
  $('btn-stop').addEventListener('click', stop);
  $('btn-ff').addEventListener('click', () => changeSong(1));
  $('btn-rew').addEventListener('click', () => changeSong(-1));
  $('btn-eject').addEventListener('click', ejectTape);

  const vol = $('volume');
  if (IS_IOS || matchMedia('(pointer: coarse)').matches) {
    vol.parentElement.hidden = true; // phones have buttons for it (and iOS allows nothing else)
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
    if (state.loading || !isFinite(audio.duration)) return;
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
  const R_FLANGE = 92, R_HUB = 18, R_MIN = 31, R_MAX = 84;
  // Circles the tape runs round, and which way each turns: 1 = clockwise, -1 = counter-clockwise.
  // Both reels turn counter-clockwise: the tape comes off the outside of the left
  // one, passes under both pivots and winds onto the outside of the right one.
  const PIVOT_L = { cx: 128, cy: 219, r: 7, turn: -1 }, PIVOT_R = { cx: 272, cy: 219, r: 7, turn: -1 };

  function svg(tag, attrs) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  }

  function polar(r, deg) {
    const a = (deg * Math.PI) / 180;
    return [r * Math.cos(a), r * Math.sin(a)];
  }

  function buildReel(group, cx, cy, turn) {
    group.setAttribute('transform', `translate(${cx} ${cy})`);
    group.classList.add('reel');
    const spin = svg('g', {});
    const pack = svg('circle', { class: 'pack', r: R_MAX });
    const song = svg('circle', { class: 'song-tape' });
    const winding = svg('circle', { class: 'winding' });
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

    spin.append(pack, song, winding, sheen, flange, rim, hub);
    group.append(spin);
    return { spin, pack, song, winding, sheen, cx, cy, turn, angle: Math.random() * 360 };
  }

  const reels = {
    left: buildReel($('reel-left'), 100, 104, -1),
    right: buildReel($('reel-right'), 300, 104, -1),
  };

  function setPack(reel, r) {
    reel.r = r;
    reel.pack.setAttribute('r', r.toFixed(2));
    reel.winding.setAttribute('r', (r - TAPE / 2).toFixed(2));
    const [x1, y1] = polar(r - 5, 200), [x2, y2] = polar(r - 5, 250);
    reel.sheen.setAttribute('d', `M ${x1} ${y1} A ${r - 5} ${r - 5} 0 0 1 ${x2} ${y2}`);
  }

  // The straight piece of tape from one circle to the next: where it leaves the
  // first and meets the second, moving the way both of them turn.
  function straight(from, to) {
    const dx = to.cx - from.cx, dy = to.cy - from.cy;
    const k = from.r * from.turn - to.r * to.turn;
    const a = Math.atan2(dy, dx) + Math.atan2(k, Math.sqrt(dx * dx + dy * dy - k * k));
    const point = c => [c.cx + c.r * c.turn * Math.sin(a), c.cy - c.r * c.turn * Math.cos(a)].map(n => n.toFixed(2)).join(' ');
    return [point(from), point(to)];
  }

  // The tape peels off the outermost winding and becomes it on the other side:
  // same colour, same thickness, edge to edge, so there's no end to be seen.
  const TAPE = 2.2; // thickness, as in css/style.css
  const outermost = reel => ({ cx: reel.cx, cy: reel.cy, r: reel.r - TAPE / 2, turn: reel.turn });

  function threadTape() {
    const [off, inL] = straight(outermost(reels.left), PIVOT_L);
    const [outL, inR] = straight(PIVOT_L, PIVOT_R);
    const [outR, on] = straight(PIVOT_R, outermost(reels.right));
    const round = (pivot, end) => `A${pivot.r} ${pivot.r} 0 0 0 ${end}`;
    $('tape-line').setAttribute('d', `M${off}L${inL}${round(PIVOT_L, outL)}L${inR}${round(PIVOT_R, outR)}L${on}`);
  }

  // Where the current song lies on the tape and how far it has played, as parts of
  // the whole tape (0 to 1). Goes by the songs' lengths, or counts every song as
  // equally long until all lengths are known.
  function onTape() {
    const n = state.tape?.tracks.length;
    if (!n) return { start: 0, end: 0, at: 0 };
    const known = state.durations.length === n && state.durations.every(d => d > 0 && isFinite(d));
    const length = i => (known ? state.durations[i] : 1);
    let total = 0, before = 0;
    for (let i = 0; i < n; i++) {
      if (i === state.index) before = total;
      total += length(i);
    }
    const start = before / total, end = (before + length(state.index)) / total;
    const played = !state.loading && audio.duration > 0 && isFinite(audio.duration) ? Math.min(1, audio.currentTime / audio.duration) : 0;
    return { start, end, at: start + played * (end - start) };
  }

  // A soft glow on the tape of the current song: what it will still use up on the
  // left reel, what it has used on the right one.
  function glow(reel, inner, outer) {
    const width = Math.max(0, outer - inner);
    reel.song.setAttribute('r', ((inner + outer) / 2).toFixed(2));
    reel.song.setAttribute('stroke-width', width.toFixed(2));
  }

  // Tape length is proportional to pack area, so radius follows a sqrt curve.
  const packRadius = p => Math.sqrt(R_MIN ** 2 + p * (R_MAX ** 2 - R_MIN ** 2));

  let speed = 0, shownProgress = 0, last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (state.whirl && now > state.whirl.until) state.whirl = null;
    const target = state.whirl ? 8 * state.whirl.dir : (state.mode === 'play' ? 1 : 0);
    speed += (target - speed) * Math.min(1, dt * (Math.abs(target) > 1 ? 3 : 6)); // motors spin up and coast down

    // another song is further along the tape: wind there instead of jumping
    const song = onTape();
    shownProgress += (song.at - shownProgress) * Math.min(1, dt * 5);
    const p = shownProgress;
    setPack(reels.left, packRadius(1 - p));
    setPack(reels.right, packRadius(p));
    glow(reels.left, packRadius(1 - song.end), packRadius(1 - Math.max(p, song.start)));
    glow(reels.right, packRadius(song.start), packRadius(Math.min(p, song.end)));

    // constant linear tape speed -> small packs spin faster
    for (const reel of [reels.left, reels.right]) {
      reel.angle = (reel.angle + reel.turn * speed * 7200 / reel.r * dt) % 360;
      reel.spin.setAttribute('transform', `rotate(${reel.angle.toFixed(2)})`);
    }

    threadTape();

    updateVu(dt);
    window.ReelsBeam?.tick(vuLevel);
    if (!state.loading) songCard?.tick();
    else if (state.tape) showProgress();
    requestAnimationFrame(frame);
  }

  function showProgress() {
    const p = Math.floor((downloads?.progress(state.tape.tracks[state.index]) || 0) * 10) * 10;
    const text = p ? `${p}%` : '';
    if ($('deck-progress').textContent !== text) $('deck-progress').textContent = text;
  }

  // =====================================================================
  // Magic eye + counter
  // =====================================================================

  // The magic eye: a glowing disc with a shadow that closes as the sound gets
  // louder, like the tuning indicator tubes in old radios and tape recorders.
  const EYE_OPEN = 130, EYE_SHUT = 6; // width of the shadow in degrees
  function drawEye(level) {
    const half = (EYE_OPEN + (EYE_SHUT - EYE_OPEN) * Math.min(1, level * 1.15)) / 2;
    const [x1, y1] = polar(25.5, 90 - half), [x2, y2] = polar(25.5, 90 + half);
    $('eye-shadow').setAttribute('d', `M0 0L${x1.toFixed(1)} ${y1.toFixed(1)}A25.5 25.5 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}Z`);
  }

  let analyser = null, vuBuf = null, vuLevel = 0;

  // A Web Audio analyser drives the eye from the real signal. iOS suspends
  // Web Audio in the background (which would mute the lock-screen playback),
  // so there the eye is animated instead.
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
    // quick rise, slower fall
    const k = target > vuLevel ? 14 : 4;
    vuLevel += (target - vuLevel) * Math.min(1, dt * k);
    drawEye(vuLevel);
  }

  let lastPos = 0;
  function updateCounter() {
    const digits = fmt(state.tape && !state.loading ? audio.currentTime : 0).replace(':', '');
    for (let i = 0; i < 4; i++) {
      const d = $('c' + i);
      if (d.textContent !== digits[i]) d.textContent = digits[i];
    }
    const now = Date.now();
    if (now - lastPos > 5000) { lastPos = now; updatePositionState(); }
  }

  // =====================================================================
  // Updates: songs, tapes and the player itself, while it stays open
  // =====================================================================

  const CHECK_EVERY = 10 * 60 * 1000, CHECK_GAP = 60 * 1000;
  let library = null;      // { tapes, shelves, app } as last seen on the site
  let checkedAt = 0, newPlayer = false;

  async function checkForUpdates() {
    if (!library || Date.now() - checkedAt < CHECK_GAP) return;
    checkedAt = Date.now();
    let found;
    try { found = await fetchInventory(); } catch { return; } // no connection: later
    const shelves = await loadShelves(library.shelves);
    if (found.app && library.app && found.app !== library.app) newPlayer = true;
    if (JSON.stringify([found.tapes, shelves]) !== JSON.stringify([library.tapes, library.shelves])) {
      library = { tapes: found.tapes, shelves, app: library.app };
      applyLibrary();
      clearOut();
    }
    reloadIfNew();
  }

  // A new version of the player needs a reload. Never in the middle of a song.
  function reloadIfNew() {
    if (!newPlayer) return;
    setTimeout(() => { if (state.mode === 'stop' && !state.wantPlay) location.reload(); }, 1500);
  }

  // Delete what was changed or removed from this device, and fetch the new
  // versions of songs that had been saved.
  async function clearOut() {
    if (!downloads) return;
    const tracks = library.tapes.flatMap(t => t.tracks);
    const extras = [...library.tapes, ...tracks].flatMap(x => [x.infoUrl, ...(x.art || [])]).filter(Boolean);
    const changed = await downloads.prune(tracks, extras);
    if (changed.length) downloads.keepAll(changed, { signal: new AbortController().signal });
  }

  // Show the new library without disturbing a song that's still the same.
  function applyLibrary() {
    state.tapes = openShelf(library.tapes, library.shelves, new URLSearchParams(location.search).get('shelf'));
    renderShelf();
    const old = state.tape;
    if (!old) return;
    const tape = library.tapes.find(t => t.id === old.id);
    if (!tape) {
      ejectTape();
      status('That tape is no longer in the library.');
      return;
    }
    const was = old.tracks[state.index];
    const i = was ? tape.tracks.findIndex(t => t.url === was.url && t.hash === was.hash) : -1;
    if (i < 0) { // the song on the deck was changed or removed
      loadTape(tape);
      return;
    }
    if (JSON.stringify(tape) !== JSON.stringify(old)) {
      const lengths = new Map(old.tracks.map((t, n) => [t.url, state.durations[n]]));
      state.durations = tape.tracks.map(t => t.duration || lengths.get(t.url) || NaN);
      state.index = i;
    }
    state.tape = tape;
    const now = tape.tracks[i];
    $('np-tape').textContent = tape.title + (tape.artist ? ` · ${tape.artist}` : '');
    $('np-track').textContent = `${i + 1}. ${now.title}`;
    renderReelCard();
    markLoadedBox();
    if (infoUrl(now) !== infoUrl(was)) songCard?.load(infoUrl(now));
    if (String(art.forTrack(tape, now)) !== String(art.forTrack(old, was))) showArt(art.forTrack(tape, now));
    downloads?.focusOn([now, tape.tracks[i + 1]].filter(Boolean));
    probeDurations(tape);
    keepTape();
    fetchNext();
  }

  // Phones freeze an app in the background and bring it back as it was, so
  // coming back counts as opening it.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdates(); });
  window.addEventListener('pageshow', e => { if (e.persisted) checkForUpdates(); });
  window.addEventListener('online', checkForUpdates);
  setInterval(checkForUpdates, CHECK_EVERY);

  // =====================================================================
  // Boot
  // =====================================================================

  setView('tapes');
  requestAnimationFrame(frame);

  Promise.all([loadInventory(), loadShelves()]).then(([{ tapes: allTapes, app, complete }, shelves]) => {
    if (complete) {
      library = { tapes: allTapes, shelves, app };
      checkedAt = Date.now();
    }
    const params = new URLSearchParams(location.search);
    state.tapes = openShelf(allTapes, shelves, params.get('shelf'));
    renderShelf();
    const tape = allTapes.find(t => t.id === params.get('tape'));
    if (tape) loadTape(tape);
    if (complete) clearOut();
  }).catch(err => {
    $('shelf').replaceChildren(el('p', { class: 'loading-note' }, 'Could not reach the tape library.'));
    status(err.message);
  });

  // Opens the player without a connection (needs https or localhost).
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
