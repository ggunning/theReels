#!/usr/bin/env node
// Scans tapes/<tape-folder>/ for audio files and writes tapes/inventory.json.
//
//   node scripts/build-inventory.mjs
//
// Each sub-folder of tapes/ is one tape. An optional tape.json in the folder
// sets the box details (title, artist, year, color, notes) and can override
// track titles/order. Audio files are picked up automatically and sorted by
// filename, so prefix them "01 - ", "02 - " ... to control the order.
//
// A song file from Hifireels (same name as the audio file, but .json) is linked
// to its track, for the facts and lyrics in the player.
//
// Also checks tapes/shelves.json (the ?shelf=<name> links) and writes one
// manifests/<name>.webmanifest per shelf, so a shelf added to a phone's home
// screen opens on that shelf.

import { mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAPES_DIR = path.join(ROOT, 'tapes');
const OUT_FILE = path.join(TAPES_DIR, 'inventory.json');
const SHELVES_FILE = path.join(TAPES_DIR, 'shelves.json');
const MANIFEST_FILE = path.join(ROOT, 'manifest.webmanifest');
const MANIFESTS_DIR = path.join(ROOT, 'manifests');

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.webm', '.flac', '.wav']);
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

async function buildTape(folder, info, problems) {
  const dir = path.join(TAPES_DIR, folder);
  const meta = (await readJson(path.join(dir, 'tape.json'))) || {};
  const overrides = new Map((meta.tracks || []).map((t, i) => [t.file, { ...t, order: i }]));

  const names = await readdir(dir);
  const baseName = f => path.basename(f, path.extname(f)).toLowerCase();
  const songFiles = new Map(names
    .filter(f => path.extname(f).toLowerCase() === '.json' && f !== 'tape.json')
    .map(f => [baseName(f), f]));

  const files = names
    .filter(f => AUDIO_EXT.has(path.extname(f).toLowerCase()))
    .sort(naturalSort);

  const tracks = [];
  for (const file of files) {
    const { size } = await stat(path.join(dir, file));
    const rel = `tapes/${folder}/${file}`;
    if (size > MAX_BYTES) problems.errors.push(`${rel} is ${(size / 1048576).toFixed(1)} MB - GitHub will reject it (100 MB max).`);
    else if (size > WARN_BYTES) problems.warnings.push(`${rel} is ${(size / 1048576).toFixed(1)} MB - Cloudflare Pages allows 25 MB at most, re-encode it smaller.`);

    // a bad song file only costs the facts and lyrics, so warn and carry on
    const songFile = songFiles.get(baseName(file));
    let duration;
    if (songFile) {
      try {
        const song = await readJson(path.join(dir, songFile));
        if (song?.format !== 'hifireels-song') problems.warnings.push(`tapes/${folder}/${songFile} is not a hifireels-song file - no facts or lyrics for this song.`);
        if (Number.isFinite(song?.duration) && song.duration > 0) duration = song.duration;
      } catch (err) { problems.warnings.push(`${err.message} - no facts or lyrics for this song.`); }
    }

    const o = overrides.get(file) || {};
    const relUrl = urlPath('tapes', folder, file);
    tracks.push({
      title: o.title || titleFromFilename(file),
      file,
      size,
      // fingerprint: tells the player when its saved copy is out of date
      hash: createHash('sha256').update(await readFile(path.join(dir, file))).digest('hex').slice(0, 16),
      ...(duration && { duration }),
      url: relUrl,                       // relative - served by GitHub Pages
      rawUrl: info.rawBase + relUrl,     // direct from the repo
      githubUrl: info.blobBase + relUrl, // page on github.com
      ...(songFile && {                  // facts and lyrics
        infoUrl: urlPath('tapes', folder, songFile),
        infoRawUrl: info.rawBase + urlPath('tapes', folder, songFile),
      }),
      _order: o.order ?? Infinity,
    });
  }
  // tracks listed in tape.json come first, in that order; the rest by filename
  tracks.sort((a, b) => (a._order - b._order) || naturalSort(a.file, b.file));
  tracks.forEach(t => delete t._order);

  return {
    id: folder,
    title: meta.title || titleFromFolder(folder),
    artist: meta.artist || '',
    year: meta.year || '',
    color: meta.color || '#8b2e24',
    notes: meta.notes || '',
    hidden: meta.hidden === true,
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
  const info = repoInfo();
  const entries = await readdir(TAPES_DIR, { withFileTypes: true });
  const folders = entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort(naturalSort);

  const problems = { errors: [], warnings: [] };
  const tapes = [];
  for (const folder of folders) tapes.push(await buildTape(folder, info, problems));

  const inventory = {
    generated: new Date().toISOString(),
    repo: info.repo,
    branch: info.branch,
    pagesUrl: info.pagesUrl,
    tapes,
  };
  await writeFile(OUT_FILE, JSON.stringify(inventory, null, 2) + '\n');
  const shelves = await buildShelves(tapes, problems);

  for (const t of tapes) console.log(`  ${t.id.padEnd(28)} ${String(t.tracks.length).padStart(3)} track(s)  "${t.title}"`);
  console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} (${tapes.length} tapes)`);
  for (const name of shelves) console.log(`  shelf: ${info.pagesUrl}?shelf=${name}`);
  problems.warnings.forEach(w => console.warn('WARNING: ' + w));
  problems.errors.forEach(e => console.error('ERROR: ' + e));
  if (problems.errors.length) process.exit(1);
}

main().catch(err => { console.error(err.message); process.exit(1); });
