#!/usr/bin/env node
// Scans tapes/<tape-folder>/ for audio files and writes tapes/inventory.json.
//
//   node scripts/build-inventory.mjs          for use on this computer
//   node scripts/build-inventory.mjs --dist   writes the public site to dist/
//
// The public site leaves out songs that Hifireels doesn't mark as "free". Put
// "publishAll": true in a tape's tape.json to publish those recordings as well;
// their lyrics are left out either way.
//
// Each sub-folder of tapes/ is one tape. An optional tape.json in the folder
// sets the box details (title, artist, year, color, notes) and can override
// track titles/order. Audio files are picked up automatically and sorted by
// filename, so prefix them "01 - ", "02 - " ... to control the order.
//
// A tape folder can also hold a folder exported by Hifireels, as "exchange/".
// Its tracks.json then gives the songs, and the files with facts and lyrics.
//
// Also checks tapes/shelves.json (the ?shelf=<name> links) and writes one
// manifests/<name>.webmanifest per shelf, so a shelf added to a phone's home
// screen opens on that shelf.

import { copyFile, cp, mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAPES_DIR = path.join(ROOT, 'tapes');
const DIST = process.argv.includes('--dist');
const OUT = DIST ? path.join(ROOT, 'dist') : ROOT;
const OUT_FILE = path.join(OUT, 'tapes', 'inventory.json');
const SITE_FILES = ['index.html', 'icon.svg', 'icons', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'tapes/shelves.json'];
const SHELVES_FILE = path.join(TAPES_DIR, 'shelves.json');
const MANIFEST_FILE = path.join(ROOT, 'manifest.webmanifest');
const MANIFESTS_DIR = path.join(OUT, 'manifests');

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.webm', '.flac', '.wav']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.svg']);
const WARN_IMAGE_BYTES = 1024 * 1024;  // phones download these too
const WARN_BYTES = 25 * 1024 * 1024;   // Cloudflare Pages won't publish files over this
const MAX_BYTES = 100 * 1024 * 1024;   // GitHub rejects pushes with files over this

function repoInfo() {
  // In GitHub Actions these are provided; locally fall back to the git remote.
  let repo = process.env.GITHUB_REPOSITORY;
  let branch = process.env.GITHUB_REF_NAME || process.env.CF_PAGES_BRANCH;
  if (!repo) {
    try {
      const remote = execSync('git config --get remote.origin.url', { cwd: ROOT }).toString().trim();
      const m = remote.match(/github\.com[:/]([^/]+\/[^/.]+)(\.git)?$/);
      if (m) repo = m[1];
    } catch { /* not a git checkout */ }
  }
  if (!branch) {
    try {
      branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: ROOT }).toString().trim();
    } catch { branch = 'main'; }
  }
  repo ||= 'OWNER/REPO';
  const [owner, name] = repo.split('/');
  return {
    repo,
    branch,
    pagesUrl: `https://${owner.toLowerCase()}.github.io/${name}/`,
    rawBase: `https://raw.githubusercontent.com/${repo}/${branch}/`,
    blobBase: `https://github.com/${repo}/blob/${branch}/`,
  };
}

function titleFromFilename(file) {
  return path.basename(file, path.extname(file))
    .replace(/^\s*(side\s*[ab]\s*)?\d{1,3}\s*[-._)\s]\s*/i, '') // "01 - ", "02. ", "03_"
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || file;
}

function titleFromFolder(folder) {
  return folder
    .replace(/^tape[-_ ]?\d+[-_ ]*/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim() || folder;
}

const urlPath = (...parts) => parts.map(encodeURIComponent).join('/');
const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new Error(`Could not parse ${path.relative(ROOT, file)}: ${err.message}`);
  }
}

const fingerprint = data => createHash('sha256').update(data).digest('hex').slice(0, 16);

// Changes whenever the player itself does, so open players know to reload.
async function siteFingerprint() {
  const parts = [];
  const add = async rel => {
    const full = path.join(ROOT, rel);
    if ((await stat(full)).isDirectory()) for (const f of (await readdir(full)).sort()) await add(`${rel}/${f}`);
    else parts.push(rel, fingerprint(await readFile(full)));
  };
  for (const f of SITE_FILES) if (!f.startsWith('tapes/')) await add(f);
  return fingerprint(parts.join('\n'));
}

async function copyInto(source, rel) {
  const target = path.join(OUT, rel);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
}

async function writeInto(rel, data) {
  const target = path.join(OUT, rel);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(data));
}

// Reads a song's Hifireels file. A bad one only costs the facts and lyrics, so
// warn and carry on.
async function readSong(file, problems) {
  const rel = path.relative(ROOT, file).replaceAll('\\', '/');
  try {
    const song = await readJson(file);
    if (song?.format === 'hifireels-song' && !(song.version > 1)) return song;
    problems.warnings.push(`${rel} ${song ? 'is not a hifireels-song file this version can read' : 'is missing'} - no facts or lyrics for this song.`);
  } catch (err) { problems.warnings.push(`${err.message} - no facts or lyrics for this song.`); }
  return null;
}

// Songs lying loose in the tape folder: "01 - Title.mp3", with an optional
// Hifireels file of the same name.
async function looseSongs(dir, meta, problems) {
  const overrides = new Map((meta.tracks || []).map((t, i) => [t.file, { ...t, order: i }]));
  const names = await readdir(dir);
  const baseName = f => path.basename(f, path.extname(f)).toLowerCase();
  const infoFiles = new Map(names
    .filter(f => path.extname(f).toLowerCase() === '.json' && f !== 'tape.json')
    .map(f => [baseName(f), f]));

  const songs = [];
  for (const file of names.filter(f => AUDIO_EXT.has(path.extname(f).toLowerCase()))) {
    const info = infoFiles.get(baseName(file)) || null;
    const song = info ? await readSong(path.join(dir, info), problems) : null;
    const o = overrides.get(file) || {};
    songs.push({
      file, info, song,
      title: o.title || titleFromFilename(file),
      duration: song?.duration,
      rights: song?.rights,
      order: o.order ?? Infinity,
    });
  }
  // tracks listed in tape.json come first, in that order; the rest by filename
  return songs.sort((a, b) => (a.order - b.order) || naturalSort(a.file, b.file));
}

// A folder exported by Hifireels, dropped in as it is: tracks.json, audio/ and
// lyrics/. All paths come from tracks.json.
async function exportedSongs(dir, sub, list, meta, problems) {
  if (list.version > 1) throw new Error(`${path.relative(ROOT, path.join(dir, sub, 'tracks.json'))} is version ${list.version}, this script only knows version 1.`);
  const inside = p => {
    const rel = path.posix.join(sub, String(p));
    if (rel.startsWith('../') || path.isAbsolute(rel)) throw new Error(`tracks.json points outside its folder: ${p}`);
    return rel;
  };
  const songs = [];
  for (const t of [...list.tracks].sort((a, b) => a.number - b.number)) {
    const file = inside(t.audio);
    const size = (await stat(path.join(dir, file)).catch(() => null))?.size;
    if (size === undefined && (meta.leaveOut || []).includes(t.title)) continue; // not in the public repo
    if (size === undefined) { problems.errors.push(`${path.basename(dir)}/${file} is listed in tracks.json but missing.`); continue; }
    if (t.bytes && size !== t.bytes) problems.warnings.push(`${path.basename(dir)}/${file} is ${size} bytes, tracks.json says ${t.bytes} - copy the folder again.`);
    let info = t.details ? inside(t.details) : null;
    // words that aren't in the public repo: the tape's facts/ folder has the song without them
    const facts = info && `facts/${path.posix.basename(info)}`;
    if (info && !await stat(path.join(dir, info)).catch(() => null) && await stat(path.join(dir, facts)).catch(() => null)) info = facts;
    const song = info ? await readSong(path.join(dir, info), problems) : null;
    songs.push({ number: t.number, file, info, song, title: t.title || titleFromFilename(file), duration: t.duration, rights: t.rights || 'unknown' });
  }
  return songs;
}

// Pictures in the tape's art/ folder. A name that starts with a song's number
// belongs to that song ("04.jpg", "04-2.jpg"), all others to the tape.
// Pictures that come with a Hifireels folder are listed in its tracks.json. The
// art/ folder adds to them, and wins where both have pictures for the same thing.
async function findArt(dir, folder, problems, list, sub) {
  const listed = async paths => {
    const found = [];
    for (const p of Array.isArray(paths) ? paths : []) {
      const rel = path.posix.join('tapes', folder, sub, String(p));
      if (!rel.startsWith(`tapes/${folder}/`)) throw new Error(`tracks.json points outside its folder: ${p}`);
      if (await stat(path.join(ROOT, rel)).catch(() => null)) found.push({ rel, url: `${urlPath(...rel.split('/'))}?v=${fingerprint(await readFile(path.join(ROOT, rel)))}` });
      else problems.warnings.push(`${rel} is listed in tracks.json but missing.`);
    }
    return found;
  };
  const files = (await readdir(path.join(dir, 'art')).catch(() => []))
    .filter(f => IMAGE_EXT.has(path.extname(f).toLowerCase()))
    .sort((a, b) => naturalSort(path.parse(a).name, path.parse(b).name)); // cover, cover-2, cover-3
  const tape = [], songs = new Map();
  for (const f of files) {
    const rel = `tapes/${folder}/art/${f}`;
    const { size } = await stat(path.join(ROOT, rel));
    if (size > WARN_IMAGE_BYTES) problems.warnings.push(`${rel} is ${(size / 1048576).toFixed(1)} MB - make it smaller, 1000 pixels wide is plenty.`);
    // the fingerprint makes a changed picture or lyrics file a new address, so devices drop the old one
    const url = `${urlPath('tapes', folder, 'art', f)}?v=${fingerprint(await readFile(path.join(ROOT, rel)))}`;
    const number = f.match(/^(\d{1,3})(?!\d)/)?.[1];
    if (number) songs.set(Number(number), [...(songs.get(Number(number)) || []), { rel, url }]);
    else tape.push({ rel, url });
  }
  if (!tape.length) tape.push(...await listed(list?.art));
  for (const t of list?.tracks || []) {
    const pictures = songs.has(t.number) ? [] : await listed(t.art);
    if (pictures.length) songs.set(t.number, pictures);
  }
  return { tape, songs };
}

async function buildTape(folder, info, problems) {
  const dir = path.join(TAPES_DIR, folder);
  const meta = (await readJson(path.join(dir, 'tape.json'))) || {};

  let list = null, sub = '';
  for (sub of ['exchange', '']) {
    list = await readJson(path.join(dir, sub, 'tracks.json'));
    if (list) break;
  }
  if (list && list.format !== 'hifireels-exchange') throw new Error(`tapes/${folder}: tracks.json is not a hifireels-exchange file.`);
  const songs = list ? await exportedSongs(dir, sub, list, meta, problems) : await looseSongs(dir, meta, problems);

  const art = await findArt(dir, folder, problems, list, sub);
  if (DIST) for (const a of art.tape) await copyInto(path.join(ROOT, a.rel), a.rel);

  const tracks = [];
  for (const [i, s] of songs.entries()) {
    const number = s.number ?? i + 1;
    // songs are named in tape.json by title: Hifireels may renumber them
    const named = list => (list || []).some(x => x === number || x === s.title);
    if (DIST && named(meta.leaveOut)) {
      problems.heldBack.push(`${folder}: "${s.title}" (leaveOut)`);
      continue;
    }
    const songArt = art.songs.get(number) || [];
    // the owner can settle songs that Hifireels couldn't ("unknown"), not protected ones
    if (named(meta.freeSongs)) {
      if (s.rights === 'protected') problems.warnings.push(`${folder}: "${s.title}" is protected, "freeSongs" doesn't change that.`);
      else {
        s.rights = 'free';
        if (s.song) s.song = { ...s.song, rights: 'free' };
      }
    }
    const free = !s.rights || s.rights === 'free';
    if (DIST && !free && meta.publishAll !== true) {
      problems.heldBack.push(`${folder}: "${s.title}" (${s.rights})`);
      continue;
    }
    const full = path.join(dir, s.file);
    const { size } = await stat(full);
    const rel = `tapes/${folder}/${s.file}`;
    if (size > MAX_BYTES) problems.errors.push(`${rel} is ${(size / 1048576).toFixed(1)} MB - GitHub will reject it (100 MB max).`);
    else if (size > WARN_BYTES) problems.warnings.push(`${rel} is ${(size / 1048576).toFixed(1)} MB - Cloudflare Pages allows 25 MB at most, re-encode it smaller.`);

    const relUrl = urlPath('tapes', folder, ...s.file.split('/'));
    const infoPath = s.song && urlPath('tapes', folder, ...s.info.split('/'));
    // lyrics still under copyright never leave this computer or the repo
    const details = s.song && DIST && (!free || named(meta.holdLyrics)) ? { ...s.song, lyrics: null } : s.song;
    const infoUrl = s.song && `${infoPath}?v=${fingerprint(JSON.stringify(details))}`;
    tracks.push({
      title: s.title,
      file: s.file,
      size,
      // fingerprint: tells the player when its saved copy is out of date
      hash: fingerprint(await readFile(full)),
      ...(Number.isFinite(s.duration) && s.duration > 0 && { duration: s.duration }),
      url: relUrl,                       // relative to the site
      rawUrl: info.rawBase + relUrl,     // direct from the repo
      githubUrl: info.blobBase + relUrl, // page on github.com
      ...(infoUrl && {                   // facts and lyrics
        infoUrl,
        infoRawUrl: info.rawBase + infoPath,
      }),
      ...(songArt.length && { art: songArt.map(a => a.url) }),
    });

    if (DIST) {
      for (const a of songArt) await copyInto(path.join(ROOT, a.rel), a.rel);
      await copyInto(full, rel);
      if (s.song) await writeInto(`tapes/${folder}/${s.info}`, details);
    }
  }

  return {
    id: folder,
    title: meta.title || list?.collection || titleFromFolder(folder),
    artist: meta.artist || '',
    year: meta.year || '',
    color: meta.color || '#8b2e24',
    notes: meta.notes || '',
    hidden: meta.hidden === true,
    ...(art.tape.length && { art: art.tape.map(a => a.url) }),
    folder: `tapes/${folder}`,
    githubUrl: `https://github.com/${info.repo}/tree/${info.branch}/tapes/${encodeURIComponent(folder)}`,
    tracks,
  };
}

async function buildShelves(tapes, problems) {
  const shelves = (await readJson(SHELVES_FILE)) || {};
  const base = await readJson(MANIFEST_FILE);
  const ids = new Set(tapes.map(t => t.id));

  await rm(MANIFESTS_DIR, { recursive: true, force: true }); // drop removed shelves
  await mkdir(MANIFESTS_DIR, { recursive: true });

  const names = [];
  for (const [name, shelf] of Object.entries(shelves)) {
    if (!/^[a-z0-9-]+$/.test(name)) {
      problems.errors.push(`Shelf "${name}" in tapes/shelves.json: use only lowercase letters, numbers and dashes.`);
      continue;
    }
    if (shelf.tapes !== 'all') {
      if (!Array.isArray(shelf.tapes)) {
        problems.errors.push(`Shelf "${name}" in tapes/shelves.json: "tapes" must be a list of tape folders or "all".`);
        continue;
      }
      for (const id of shelf.tapes) {
        if (!ids.has(id)) problems.errors.push(`Shelf "${name}" in tapes/shelves.json: there is no tape folder "${id}".`);
      }
    }
    const title = shelf.title || name;
    const manifest = {
      ...base,
      name: `${title} - ${base.name}`,
      short_name: title,
      start_url: `../?shelf=${name}`,
      scope: '../',
      icons: base.icons.map(i => ({ ...i, src: `../${i.src}` })),
    };
    await writeFile(path.join(MANIFESTS_DIR, `${name}.webmanifest`), JSON.stringify(manifest, null, 2) + '\n');
    names.push(name);
  }
  return names;
}

async function main() {
  // Publishing the project folder itself would put every song and lyric online.
  if (process.env.CF_PAGES && !DIST) {
    throw new Error('Set the Cloudflare build command to "npm run build" and the output directory to "dist" (see docs/GUIDE.md, Hosting).');
  }
  if (DIST) {
    await rm(OUT, { recursive: true, force: true });
    for (const f of SITE_FILES) await cp(path.join(ROOT, f), path.join(OUT, f), { recursive: true });
  }

  const info = repoInfo();
  const entries = await readdir(TAPES_DIR, { withFileTypes: true });
  const folders = entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort(naturalSort);

  const problems = { errors: [], warnings: [], heldBack: [] };
  const tapes = [];
  for (const folder of folders) tapes.push(await buildTape(folder, info, problems));

  const inventory = {
    generated: new Date().toISOString(),
    repo: info.repo,
    branch: info.branch,
    pagesUrl: info.pagesUrl,
    app: await siteFingerprint(),
    tapes,
  };
  await writeFile(OUT_FILE, JSON.stringify(inventory, null, 2) + '\n');
  const shelves = await buildShelves(tapes, problems);

  for (const t of tapes) console.log(`  ${t.id.padEnd(28)} ${String(t.tracks.length).padStart(3)} track(s)  "${t.title}"`);
  console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} (${tapes.length} tapes)`);
  for (const name of shelves) console.log(`  shelf: ${info.pagesUrl}?shelf=${name}`);
  if (problems.heldBack.length) {
    console.log(`Left out of the public site (${problems.heldBack.length}):`);
    problems.heldBack.forEach(s => console.log('  ' + s));
  }
  problems.warnings.forEach(w => console.warn('WARNING: ' + w));
  problems.errors.forEach(e => console.error('ERROR: ' + e));
  if (problems.errors.length) process.exit(1);
}

main().catch(err => { console.error(err.message); process.exit(1); });
