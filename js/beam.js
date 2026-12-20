// The light of the magic eye. The line being sung gets a soft beam, which leaves the
// eye as a point and lands as wide as the words it shows. Where its words are timed,
// the light gathers a little on the word. The other lines just glow faintly
// (css/style.css, which also blurs this canvas, so nothing here has a hard edge).
//
// Kept apart from the lyrics: without this file they're simply there.
window.ReelsBeam = (() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const machine = document.querySelector('.player'), bay = document.querySelector('.reel-bay');
  const box = $('lyrics'), list = $('lyrics-lines'), canvas = $('beam');
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  const BELOW = 44;        // the canvas reaches this far below the bay, down to the eye
  const PAD = 7;           // light spills this far past the text
  const FADE_TOP = 22, FADE_BOTTOM = 44; // where the lyrics fade out too (css/style.css)

  const light = new WeakMap(); // element -> how brightly it's lit right now
  let ray = null;              // { x, y, w, a } towards the word being sung
  let seen = '', settling = true, last = 0;

  const ease = (from, to, dt, speed) => {
    const next = still.matches ? to : from + (to - from) * Math.min(1, dt * speed);
    return Math.abs(next - to) < 0.004 ? to : next;
  };

  // The lines as they're laid out on screen: a long one that wraps has several.
  function textLines(element, origin) {
    // the words only: the buttons around them are as wide as the screen
    const range = document.createRange(), words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const rects = [], lines = [];
    while (words.nextNode()) {
      if (words.currentNode.parentElement.classList.contains('sr-only')) continue;
      range.selectNodeContents(words.currentNode);
      rects.push(...range.getClientRects());
    }
    for (const r of rects) {
      if (r.width < 3 || r.height < 3) continue;
      const x1 = r.left - origin.left, x2 = r.right - origin.left, y1 = r.top - origin.top, y2 = r.bottom - origin.top;
      const same = lines.find(l => Math.abs((l.y1 + l.y2) / 2 - (y1 + y2) / 2) < (y2 - y1) / 2);
      if (!same) lines.push({ x1, x2, y1, y2 });
      else {
        same.x1 = Math.min(same.x1, x1);
        same.x2 = Math.max(same.x2, x2);
        same.y1 = Math.min(same.y1, y1);
        same.y2 = Math.max(same.y2, y2);
      }
    }
    return lines;
  }

  const visible = e => e.offsetTop + e.offsetHeight > box.scrollTop - 10 && e.offsetTop < box.scrollTop + box.clientHeight + 10;

  function beamTo(l, eye, strength, height) {
    const middle = (l.y1 + l.y2) / 2;
    const edge = Math.min(1, Math.max(0, (middle - 4) / FADE_TOP)) * Math.min(1, Math.max(0, (height - middle) / FADE_BOTTOM));
    const a = strength * edge;
    if (a < 0.01) return;
    const x1 = l.x1 - PAD, x2 = l.x2 + PAD, reach = Math.hypot(Math.max(eye.x - x1, x2 - eye.x), eye.y - l.y1);

    // the light, from the eye to the line
    const fan = ctx.createRadialGradient(eye.x, eye.y, 0, eye.x, eye.y, reach);
    fan.addColorStop(0, `rgba(150, 255, 195, ${0.6 * a})`);
    fan.addColorStop(0.35, `rgba(90, 250, 155, ${0.23 * a})`);
    fan.addColorStop(1, `rgba(70, 240, 140, ${0.19 * a})`);
    ctx.fillStyle = fan;
    ctx.beginPath();
    ctx.moveTo(eye.x - 4, eye.y);
    ctx.lineTo(x1, (l.y1 + l.y2) / 2);
    ctx.lineTo(x2, (l.y1 + l.y2) / 2);
    ctx.lineTo(eye.x + 4, eye.y);
    ctx.fill();

    // and where it lands, behind the words
    ctx.fillStyle = `rgba(80, 245, 145, ${0.2 * a})`;
    ctx.fillRect(x1, l.y1 + 2, x2 - x1, l.y2 - l.y1 - 4);
  }

  function draw(dt) {
    const origin = bay.getBoundingClientRect(), eyeBox = $('eye').getBoundingClientRect();
    const eye = { x: eyeBox.left + eyeBox.width / 2 - origin.left, y: eyeBox.top + eyeBox.height / 2 - origin.top };
    const width = origin.width, height = origin.height, sharp = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * sharp), h = Math.round((height + BELOW) * sharp);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
    ctx.clearRect(0, 0, width, height + BELOW);
    ctx.globalCompositeOperation = 'lighter';

    settling = false;
    const current = list.querySelector('.current');
    for (const li of list.children) {
      // only the line being sung is lit; the one before it fades out
      const before = light.get(li) || 0, target = li === current ? 1 : 0;
      if (!before && !target) continue;
      const now = ease(before, target, dt, 5);
      light.set(li, now);
      if (now !== target) settling = true;
      if (now && visible(li)) for (const l of textLines(li, origin)) beamTo(l, eye, now, height);
    }

    const word = current?.querySelector('.word.sung');
    if (word) {
      const r = word.getBoundingClientRect();
      const to = { x: r.left + r.width / 2 - origin.left, y: r.bottom - origin.top, w: r.width / 2 + 2 };
      ray ??= { ...to, a: 0 };
      ray = { x: ease(ray.x, to.x, dt, 16), y: ease(ray.y, to.y, dt, 16), w: ease(ray.w, to.w, dt, 16), a: ease(ray.a, 1, dt, 12) };
      if (ray.x !== to.x || ray.y !== to.y || ray.a !== 1) settling = true;
    } else if (ray) {
      ray.a = ease(ray.a, 0, dt, 8);
      if (ray.a) settling = true; else ray = null;
    }
    if (ray) {
      const g = ctx.createLinearGradient(0, eye.y, 0, ray.y);
      g.addColorStop(0, `rgba(190, 255, 218, ${0.4 * ray.a})`);
      g.addColorStop(1, `rgba(130, 255, 185, ${0.2 * ray.a})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(eye.x - 2, eye.y);
      ctx.lineTo(ray.x - ray.w, ray.y);
      ctx.lineTo(ray.x + ray.w, ray.y);
      ctx.lineTo(eye.x + 2, eye.y);
      ctx.fill();
    }
  }

  // Called on every animation frame with how loud the sound is (0 to 1). Only
  // draws when something moved.
  function tick(level) {
    const on = machine.classList.contains('live') && machine.classList.contains('projecting') && !machine.classList.contains('titles-over');
    if (!on) { seen = ''; return; } // the last picture fades out by itself
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    canvas.style.opacity = (0.78 + 0.22 * Math.min(1, level * 1.3)).toFixed(2); // it breathes with the music
    const words = list.querySelector('.word.sung');
    const state = [box.scrollTop, box.clientWidth, box.clientHeight, box.scrollHeight, list.children.length,
      [...list.children].indexOf(list.querySelector('.current')), words ? words.offsetLeft : '', $('song-title').textContent].join();
    if (state === seen && !settling) return;
    seen = state;
    draw(dt);
  }

  document.fonts?.ready.then(() => { seen = ''; }); // the text gets another width
  return { tick };
})();
