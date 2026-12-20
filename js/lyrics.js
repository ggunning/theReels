// Facts about the current track, and its lyrics projected above the reels, read
// from the song's "hifireels-song" JSON file.
//
// Kept apart from app.js on purpose: whatever is wrong with a song's JSON, the
// worst that can happen is that these stay hidden. Playback never waits
// for it.
window.ReelsSongCard = (() => {
  'use strict';

  const LEAD = 0.2;          // switch to a line this long before it starts (s)
  const LINGER = 1.2;        // drop the highlight once a pause lasts longer (s)
  const HAND_SCROLL = 4000;  // leave the lyrics alone after a scroll by hand (ms)
  const STORE_KEY = 'reels.lyrics-open';

  const $ = id => document.getElementById(id);
  const card = $('song-card'), toggle = $('btn-lyrics'), box = $('lyrics'), list = $('lyrics-lines');
  const machine = document.querySelector('.player'), playing = document.querySelector('.view-playing');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let player = null;       // { audio, seek, mode } supplied by app.js
  let request = 0;         // ignores answers for a track that's no longer loaded
  let song = null;
  let rows = [];           // one per line: { line, node, button, words }
  let shown = recall();
  let current = -1, currentWord = -1;
  let anchor = null;       // line the box was last scrolled to (-1 = the top)
  let holdUntil = 0;

  // Open unless closed before. Private browsing may refuse storage.
  function recall() {
    try { return localStorage.getItem(STORE_KEY) !== 'off'; } catch { return true; }
  }
  function remember() {
    try { localStorage.setItem(STORE_KEY, shown ? 'on' : 'off'); } catch { /* not kept */ }
  }

  // =====================================================================
  // Reading the file. Any value may be null, missing or the wrong type.
  // =====================================================================

  const text = v => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const time = v => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
  const year = v => (Number.isInteger(v) ? String(v) : text(v));
  const object = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const array = v => (Array.isArray(v) ? v : []);

  function readSong(raw) {
    const data = object(raw);
    if (data.format !== 'hifireels-song' || data.version > 1) return null;
    const written = object(data.written), famous = object(data.famous_version);
    return {
      title: text(data.title),
      written: { year: year(written.year), by: text(written.by) },
      famous: { title: text(famous.title), singer: text(famous.singer), year: year(famous.year) },
      sungBy: text(data.sung_by),
      language: text(data.language),
      lyrics: readLyrics(data.lyrics),
    };
  }

  function readLyrics(raw) {
    const data = object(raw);
    const lines = array(data.lines).map(object).filter(l => text(l.text)).map(l => ({
      text: text(l.text),
      start: time(l.start),
      end: time(l.end),
      spoken: l.spoken === true,
      words: l.sure === 'good' ? placeWords(text(l.text), l.words) : null,
    }));
    if (!lines.length) return null;
    return { lines, timed: data.timed === true && lines.some(l => l.start !== null) };
  }

  // Finds each timed word inside the line, so the line is always shown exactly
  // as written. If they don't match up, the whole line is highlighted instead.
  function placeWords(line, raw) {
    const words = [];
    let from = 0;
    for (const w of array(raw).map(object)) {
      const word = text(w.text), start = time(w.start);
      if (!word || start === null) return null;
      const at = line.indexOf(word, from);
      if (at < 0) return null;
      words.push({ at, to: at + word.length, start, end: time(w.end) });
      from = at + word.length;
    }
    return words.length ? words : null;
  }

  // =====================================================================
  // Drawing
  // =====================================================================

  function make(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content) node.textContent = content;
    return node;
  }

  function drawFacts() {
    const { written, famous, sungBy } = song;
    const join = (...parts) => parts.filter(Boolean).join(' ');
    const facts = [
      ['Written', join(written.year, written.by && `by ${written.by}`)],
      ['Famous version', join(
        famous.title && `“${famous.title}”`,
        famous.singer && (famous.title ? `by ${famous.singer}` : famous.singer),
        famous.year && (famous.title || famous.singer ? `(${famous.year})` : famous.year))],
      ['Sung here by', sungBy],
    ].filter(([, value]) => value);

    $('song-facts').replaceChildren(...facts.flatMap(([name, value]) => [make('dt', '', name), make('dd', '', value)]));
    $('song-facts').hidden = !facts.length;
    return facts.length > 0;
  }

  function drawLyrics() {
    const { lines, timed } = song.lyrics;
    rows = lines.map((line, i) => {
      const node = make('li', line.spoken ? 'spoken' : '');
      const tappable = timed && line.start !== null;
      const holder = tappable ? make('button') : make('span', 'plain');
      if (line.spoken) holder.append(make('span', 'sr-only', 'Spoken: '));

      const words = [];
      if (tappable && line.words) {
        let from = 0;
        for (const w of line.words) {
          const span = make('span', 'word', line.text.slice(w.at, w.to));
          holder.append(line.text.slice(from, w.at), span);
          words.push(span);
          from = w.to;
        }
        holder.append(line.text.slice(from));
      } else {
        holder.append(line.text);
      }

      if (tappable) {
        holder.type = 'button';
        holder.tabIndex = -1;
        holder.addEventListener('click', () => {
          holdUntil = 0;
          player.seek(line.start);
        });
        holder.addEventListener('focus', () => setTabStop(i));
      }
      node.append(holder);
      return { line, node, button: tappable ? holder : null, words };
    });

    list.replaceChildren(...rows.map(r => r.node));
    if (song.language) list.lang = song.language; else list.removeAttribute('lang');
    box.classList.toggle('timed', timed);
    // timed lines take the focus themselves; plain text needs the box to have
    // it, or it couldn't be scrolled from the keyboard
    if (timed) { box.removeAttribute('tabindex'); setTabStop(rows.findIndex(r => r.button)); }
    else box.tabIndex = 0;
  }

  // While the next song's file is on its way the (empty) panel stays as it was, so
  // the projection doesn't flicker between two songs with lyrics.
  function showLyrics({ waiting = false } = {}) {
    const available = !!(song && song.lyrics);
    if (!waiting) {
      toggle.hidden = !available;
      toggle.replaceChildren(make('span', '', shown ? 'Hide lyrics' : 'Show lyrics'));
      box.hidden = !(available && shown);
      // the facts open the projection like a title card, or stand on their own
      if (box.hidden) playing.append(card); else box.prepend(card);
      machine.classList.toggle('projecting', !box.hidden);
    }
    highlight(-1);
    anchor = null;
    holdUntil = 0;
    tick();
  }

  // =====================================================================
  // Following the song
  // =====================================================================

  function highlight(i) {
    if (i === current) return;
    const old = rows[current], row = rows[i];
    if (old) {
      old.node.classList.remove('current', 'by-word');
      old.button.removeAttribute('aria-current');
      old.words[currentWord]?.classList.remove('sung');
    }
    current = i;
    currentWord = -1;
    if (row) {
      row.node.classList.add('current');
      row.node.classList.toggle('by-word', row.words.length > 0);
      row.button.setAttribute('aria-current', 'true');
      if (!list.contains(document.activeElement)) setTabStop(i);
    }
  }

  function highlightWord(t) {
    const row = rows[current];
    if (!row || !row.words.length) return;
    const times = row.line.words;
    let w = -1;
    times.forEach((word, i) => { if (word.start <= t) w = i; });
    // after the last word there's nothing left to point at
    if (w === times.length - 1 && times[w].end !== null && t > times[w].end) w = -1;
    if (w === currentWord) return;
    row.words[currentWord]?.classList.remove('sung');
    row.words[w]?.classList.add('sung');
    currentWord = w;
  }

  // Scrolls the lyrics box only (never the page), leaving the current line
  // near the top so the next ones are in view.
  function follow(i) {
    if (!box.clientHeight) { anchor = null; return; } // another view is showing
    if (i === anchor || performance.now() < holdUntil) return;
    const jump = anchor === null || reducedMotion.matches || player.mode() !== 'play';
    const top = i < 0 ? 0 : rows[i].node.offsetTop - box.clientHeight * 0.3;
    box.scrollTo({ top: Math.max(0, top), behavior: jump ? 'auto' : 'smooth' });
    anchor = i;
  }

  // Called on every animation frame. The audio element is the only clock, so
  // pausing, seeking and changing songs need no handling of their own.
  function tick() {
    if (!player || box.hidden || !song || !song.lyrics || !song.lyrics.timed) return;
    const t = player.audio.currentTime;
    let i = -1;
    rows.forEach((r, n) => { if (r.button && r.line.start - LEAD <= t) i = n; });
    const end = i < 0 ? null : rows[i].line.end;
    highlight(end !== null && t > end + LINGER ? -1 : i);
    highlightWord(t);
    follow(i);
  }

  function heldByHand() {
    holdUntil = performance.now() + HAND_SCROLL;
    // catch up afterwards, unless the tape is standing still
    if (player && player.mode() === 'play') anchor = NaN;
  }

  for (const type of ['wheel', 'touchmove', 'pointerdown']) {
    box.addEventListener(type, heldByHand, { passive: true });
  }
  // a flicked list keeps rolling after the finger has gone
  box.addEventListener('scroll', () => { if (performance.now() < holdUntil) heldByHand(); }, { passive: true });

  // =====================================================================
  // Controls
  // =====================================================================

  toggle.addEventListener('click', () => {
    shown = !shown;
    remember();
    showLyrics();
  });

  // The magic eye does the same as the button.
  $('eye').addEventListener('click', () => { if (!toggle.hidden) toggle.click(); });

  // The lyrics are a single Tab stop; the up and down arrows move between lines.
  function setTabStop(i) {
    rows.forEach((r, n) => { if (r.button) r.button.tabIndex = n === i ? 0 : -1; });
  }

  // Elsewhere on the page Space plays and pauses; here it presses the button.
  function spacePresses(e) {
    if (e.code === 'Space' && e.target.closest('button')) e.stopPropagation();
  }
  toggle.addEventListener('keydown', spacePresses);
  box.addEventListener('keydown', e => {
    spacePresses(e);
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) heldByHand();
    const buttons = rows.map(r => r.button).filter(Boolean);
    const at = buttons.indexOf(e.target);
    if (at < 0) return;
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    buttons[to]?.focus();
  });

  // =====================================================================
  // Used by app.js
  // =====================================================================

  function clear(options) {
    request++;
    song = null;
    card.hidden = true;
    showLyrics(options);
    rows = [];
    list.replaceChildren();
  }

  async function load(url) {
    clear({ waiting: !!url });
    if (!url) return;
    const mine = request;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const found = readSong(await res.json());
      if (mine !== request) return;
      if (!found) { clear(); return; }
      song = found;
      card.hidden = !drawFacts();
      if (song.lyrics) drawLyrics();
      $('song-title').textContent = song.title || 'About this song';
      showLyrics();
    } catch (err) {
      if (mine !== request) return;
      console.warn(`No song details from ${url}:`, err.message);
      clear();
    }
  }

  return { init: p => { player = p; }, load, clear, tick };
})();
