// Counts which songs are played, per visit. It can't tell who is listening: a visit
// gets a random number that's forgotten when the app is closed or has been quiet for
// half an hour. No cookies, no names, no addresses. Browsers that ask not to be
// tracked aren't counted.
//
// Plays made without a connection are kept here and sent later. Nothing in this
// file can stop a song.
window.ReelsLog = (() => {
  'use strict';

  const CFG = window.REELS_CONFIG || {};
  const QUEUE = 'reels.plays', VISIT = 'reels.visit';
  const QUIET_MS = 30 * 60 * 1000, SEND_EVERY = 60, AT_LEAST = 5; // seconds
  const KEEP = 500; // plays waiting for a connection, at most

  // on this computer or the home network: the service that `npm start` runs
  const atHome = /^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
  const url = atHome ? `http://${location.hostname}:8788/log` : CFG.logUrl;
  const refused = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
  if (!url || refused) return null;

  const random = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  const read = (store, key, otherwise) => { try { return JSON.parse(store.getItem(key)) ?? otherwise; } catch { return otherwise; } };
  const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); } catch { /* not kept */ } };

  const device = /iPhone/.test(navigator.userAgent) ? 'iPhone'
    : /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad'
      : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer';
  const app = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

  let queue = read(localStorage, QUEUE, {}); // play id -> play
  let visit = read(sessionStorage, VISIT, null);
  let audio = null, nowOn = () => null;
  let play = null, songKey = '', lastTime = 0, lastClock = 0, sentAt = 0;

  function visitId() {
    const now = Date.now();
    if (!visit || now - visit.seen > QUIET_MS) visit = { id: random() };
    visit.seen = now;
    write(sessionStorage, VISIT, visit);
    return visit.id;
  }

  function keep() {
    if (!play || play.seconds < AT_LEAST) return;
    queue[play.id] = { ...play, seconds: Math.round(play.seconds) };
    const ids = Object.keys(queue);
    while (ids.length > KEEP) delete queue[ids.shift()];
    write(localStorage, QUEUE, queue);
  }

  // The service knows each play by its number, so sending one twice does no harm.
  async function send() {
    const plays = Object.values(queue).slice(0, 50);
    if (!plays.length || navigator.onLine === false) return;
    try {
      const res = await fetch(url, { method: 'POST', body: JSON.stringify({ plays }), keepalive: true, credentials: 'omit' });
      if (!res.ok) return;
      for (const p of plays) if (JSON.stringify(queue[p.id]) === JSON.stringify(p)) delete queue[p.id];
      write(localStorage, QUEUE, queue);
    } catch { /* later */ }
  }

  function finish() {
    keep();
    play = null;
    songKey = '';
  }

  function listen() {
    const on = nowOn();
    if (!on) return;
    const key = `${on.tape}\n${on.song}`;
    const time = audio.currentTime, clock = Date.now();
    // a new song, or the same one from the start again
    if (key !== songKey || (play?.finished && time < 5)) {
      finish();
      songKey = key;
      play = { id: random(), visit: visitId(), started: new Date().toISOString(), ...on, seconds: 0, finished: false, device, app };
      lastTime = time;
      lastClock = clock;
      sentAt = 0;
      send();
      return;
    }
    // only what was really heard: jumping ahead doesn't count
    const heard = time - lastTime;
    if (!audio.paused && heard > 0 && heard < (clock - lastClock) / 1000 + 1) play.seconds += heard;
    lastTime = time;
    lastClock = clock;
    if (play.seconds - sentAt >= SEND_EVERY) {
      sentAt = play.seconds;
      visitId();
      keep();
      send();
    }
  }

  function init(player) {
    audio = player.audio;
    nowOn = player.nowOn;
    audio.addEventListener('timeupdate', listen);
    audio.addEventListener('pause', () => { if (nowOn()) { listen(); keep(); send(); } });
    audio.addEventListener('ended', () => {
      if (!play || !nowOn()) return;
      play.finished = true;
      keep();
      send();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden || !play) return;
      keep();
      const plays = Object.values(queue).slice(0, 50);
      if (plays.length) navigator.sendBeacon?.(url, JSON.stringify({ plays })); // may be the last chance
    });
    window.addEventListener('online', send);
    document.getElementById('log-note').hidden = false;
    send();
  }

  return { init };
})();
