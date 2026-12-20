// Pictures for tapes and songs. Real ones come from a tape's art/ folder (see
// docs/GUIDE.md). Anything without one gets a drawn cover in the style of the
// 1950s, always the same for the same tape or song.
window.ReelsArt = (() => {
  'use strict';

  const CREAM = '#f3e8cf', INK = '#2b1d12';
  const ACCENTS = ['#d9552b', '#e2a72e', '#2f7d78', '#b8473d', '#7fa99b', '#35506b', '#c9803a', '#8f9c4b'];

  // A small repeatable random generator, seeded with a name.
  function dice(seed) {
    let h = 2166136261;
    for (const c of seed) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    };
  }

  const at = (cx, cy, r, deg) => {
    const a = (deg * Math.PI) / 180;
    return `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  };

  // Each draws on a 400 x 400 sheet. c = [ground, a, b, c]
  const MOTIFS = [
    function sunburst(rnd, c) {
      const cx = 120 + rnd() * 160, cy = 250 + rnd() * 60, n = 24;
      let s = '';
      for (let i = 0; i < n; i += 2) s += `<path d="M${cx} ${cy}L${at(cx, cy, 600, i * 15)}L${at(cx, cy, 600, i * 15 + 15)}Z" fill="${i % 4 ? c[1] : c[2]}"/>`;
      return `${s}<circle cx="${cx}" cy="${cy}" r="84" fill="${CREAM}"/><circle cx="${cx}" cy="${cy}" r="62" fill="${c[3]}"/>`;
    },
    function record(rnd, c) {
      const cx = 210 + rnd() * 90, cy = 190 + rnd() * 60;
      let s = `<rect width="${130 + rnd() * 60}" height="400" fill="${c[1]}"/><circle cx="${cx}" cy="${cy}" r="158" fill="${INK}"/>`;
      for (let r = 146; r > 64; r -= 12) s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="2"/>`;
      return `${s}<circle cx="${cx}" cy="${cy}" r="56" fill="${c[2]}"/><circle cx="${cx}" cy="${cy}" r="8" fill="${CREAM}"/>`;
    },
    function atoms(rnd, c) {
      let s = '';
      for (let i = 0; i < 6; i++) {
        const x = 70 + (i % 3) * 130 + (rnd() - 0.5) * 40, y = 110 + Math.floor(i / 3) * 180 + (rnd() - 0.5) * 50, r = 44 + rnd() * 34;
        for (let k = 0; k < 6; k++) {
          const deg = k * 30 + rnd() * 8;
          s += `<path d="M${at(x, y, r, deg)}L${at(x, y, r, deg + 180)}" stroke="${CREAM}" stroke-width="3"/>`
            + [0, 180].map(d => `<circle cx="${at(x, y, r, deg + d).replace(' ', '" cy="')}" r="6" fill="${c[1 + (k % 3)]}"/>`).join('');
        }
        s += `<circle cx="${x}" cy="${y}" r="11" fill="${c[1 + (i % 3)]}"/>`;
      }
      return s;
    },
    function harlequin(rnd, c) {
      let s = '';
      for (let y = -1; y < 5; y++) for (let x = -1; x < 6; x++) {
        const px = x * 80 + (y % 2 ? 40 : 0), py = y * 100;
        if (rnd() < 0.72) s += `<path d="M${px} ${py + 100}l40-100 40 100-40 100Z" fill="${c[1 + Math.floor(rnd() * 3)]}" fill-opacity=".92"/>`;
      }
      return s;
    },
    function boomerangs(rnd, c) {
      let s = '';
      for (let i = 0; i < 7; i++) {
        const x = rnd() * 340 + 30, y = (i + 0.5) * 57, t = rnd() * 360, k = 0.8 + rnd() * 0.6;
        s += `<path transform="translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${t.toFixed(0)}) scale(${k.toFixed(2)})" d="M-70 30C-40-60 40-60 70 30C74 44 56 48 48 36C26 0-26 0-48 36C-56 48-74 44-70 30Z" fill="${i % 4 === 3 ? CREAM : c[1 + (i % 3)]}"/>`;
      }
      return s;
    },
    function hills(rnd, c) {
      const sx = 90 + rnd() * 220;
      let s = `<circle cx="${sx}" cy="120" r="62" fill="${CREAM}"/>`;
      for (let i = 0; i < 4; i++) {
        const y = 200 + i * 52, a = 30 + rnd() * 50, b = 30 + rnd() * 50;
        s += `<path d="M0 ${y}C90 ${y - a} 150 ${y - a} 210 ${y}S340 ${y + b} 400 ${y - 10}V400H0Z" fill="${i === 3 ? INK : c[1 + (i % 3)]}"/>`;
      }
      return s;
    },
    function tiles(rnd, c) {
      let s = '';
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const p = `translate(${x * 100 + 50} ${y * 100 + 50}) rotate(${Math.floor(rnd() * 4) * 90})`, a = c[1 + Math.floor(rnd() * 3)];
        s += `<g transform="${p}"><rect x="-50" y="-50" width="100" height="100" fill="${rnd() < 0.5 ? CREAM : c[0]}"/><path d="M-50-50H50A100 100 0 0 1-50 50Z" fill="${a}"/></g>`;
      }
      return s;
    },
  ];

  const drawn = new Map();
  function draw(seed, color) {
    const id = `${seed}|${color}`;
    if (drawn.has(id)) return drawn.get(id);
    const rnd = dice(seed);
    rnd();
    const motif = MOTIFS[Math.floor(rnd() * MOTIFS.length)];
    const left = ACCENTS.filter(a => a.toLowerCase() !== color.toLowerCase());
    const colors = [color];
    while (colors.length < 4) colors.push(left.splice(Math.floor(rnd() * left.length), 1)[0]);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice"><rect width="400" height="400" fill="${color}"/>${motif(rnd, colors)}</svg>`;
    const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    drawn.set(id, url);
    return url;
  }

  const safeColor = c => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#8b2e24');
  const own = item => (Array.isArray(item.art) ? item.art : []);

  function forTape(tape) {
    return own(tape).length ? own(tape) : [draw(tape.id, safeColor(tape.color))];
  }
  // A song's own pictures, else the tape's, else a drawing.
  function forTrack(tape, track) {
    if (own(track).length) return own(track);
    return own(tape).length ? own(tape) : [draw(`${tape.id}/${track.title}`, safeColor(tape.color))];
  }

  return { forTape, forTrack };
})();
