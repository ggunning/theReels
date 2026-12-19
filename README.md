# The Reels

A 1950s reel-to-reel tape player that runs in the browser, built for phones.
Visitors pick a tape box off the shelf (each box label lists its tracks), it
threads onto the deck and plays through the reels.

**Live site:** https://ggunning.github.io/theReels/
**Share a single tape:** add `?tape=<folder-name>`, e.g.
`https://ggunning.github.io/theReels/?tape=tape-01-midnight-sessions`

**Special shelves:** each link shows its own set of tapes (see [Special shelves](#special-shelves)):

- https://ggunning.github.io/theReels/?shelf=tomwatson
- https://ggunning.github.io/theReels/?shelf=bond
- https://ggunning.github.io/theReels/?shelf=everything

---

## Hosting log: can the whole site be served from GitHub?

**Yes.** The player is a plain static site (HTML/CSS/JS, no server code), and
the audio files are static files, so **GitHub Pages** serves both the site and
the music from this repo for free.

How it's set up:

- `.github/workflows/pages.yml` runs on every push to `main`. It rebuilds
  `tapes/inventory.json` from the `tapes/` folder and publishes the repo to
  GitHub Pages.
- **One-time setup:** on GitHub go to **Settings → Pages → Build and deployment
  → Source** and choose **GitHub Actions**. After that, every push deploys
  automatically (watch it in the **Actions** tab).
- Audio is streamed from the same site (`audioSource: 'pages'` in
  `js/config.js`). Setting it to `'raw'` streams from
  `raw.githubusercontent.com` instead, but Pages is the better option because
  it's served from a CDN.

GitHub limits to keep in mind:

| Limit | Value | What it means for us |
|---|---|---|
| Single file | warning over 50 MB, **rejected over 100 MB** | Keep every song under 50 MB. A 128–192 kbps MP3 is about 1–1.5 MB per minute. The inventory script warns over 50 MB and fails over 100 MB. |
| Published Pages site | **1 GB max** | Room for roughly 150–250 songs at typical MP3 sizes. |
| Pages bandwidth | ~100 GB/month (soft limit) | Around 15,000–20,000 full song plays a month. Fine for sharing with friends. |
| Repo size | under 1 GB recommended | Same ballpark as the Pages limit. |
| Git LFS | **not supported by Pages** | Commit audio as normal files. LFS files get served as text pointers and won't play. |
| Private repo | Pages on a private repo needs a paid plan | On the free plan the repo must be public, so the songs are publicly downloadable. |

If the library outgrows these limits, the player code doesn't change. Only
the track URLs do, and they could point at Cloudflare R2, Backblaze B2 or
similar storage.

---

## Adding music

1. Put the audio files in a tape folder, e.g. `tapes/tape-01-midnight-sessions/`.
   - Formats: `.mp3` (best everywhere), `.m4a`/`.aac`, `.ogg`/`.opus`, `.flac`, `.wav`.
     Use compressed MP3 or M4A. WAV and FLAC are large, and iPhones won't play OGG or Opus.
   - Track order follows the filenames, so number them:
     `01 - Blue Moon.mp3`, `02 - Tailfins.mp3` …
   - The title is taken from the filename without the number
     (`03_Dance_at_the_Diner.mp3` → "Dance at the Diner").
2. Run `npm run inventory` (or `node scripts/build-inventory.mjs`) to rebuild
   `tapes/inventory.json`. The deploy workflow also does this on every push, so
   this step only matters for local preview.
3. Commit and push.

### A new tape

Make a new folder under `tapes/`. Each folder is one tape box on the shelf.
Add a `tape.json` to set what's printed on the box (all fields are optional):

```json
{
  "title": "Midnight Sessions",
  "artist": "Various Artists",
  "year": "1957",
  "color": "#8b2e24",
  "notes": "Late night recordings.",
  "tracks": [
    { "file": "02 - Tailfins.mp3", "title": "Chrome & Tailfins" }
  ]
}
```

`tracks` is only needed to rename a track or force an order. Listed tracks
play first in that order and the rest follow by filename.

### Song facts and lyrics (from Hifireels)

Put a song's `.json` file from Hifireels next to its audio file, with the same
name:

```
04 - Danny Boy.mp3
04 - Danny Boy.json     facts and lyrics, read by the player
04 - Danny Boy.lrc      for other music players, not used here
```

The player then shows a card under the deck with the song's title, when and by
whom it was written, its famous version and who sings it here. If the file has
lyrics there's also a **Show lyrics** button. Lyrics are off until someone turns
them on, and the choice is remembered on that device.

- The line being sung is highlighted. Single words are only highlighted in lines
  marked `"sure": "good"` whose words match the text of the line.
- Tap a line to jump to it. After scrolling by hand, the lyrics stay put for 4
  seconds before following the song again.
- Keyboard: Tab into the lyrics, up/down arrows to move, Enter or Space to jump.
- Lyrics without times are shown as plain text.
- A missing or broken file never stops the song. The inventory script warns
  about broken ones.

### Special shelves

`tapes/shelves.json` defines the `?shelf=<name>` links:

```json
{
  "bond": { "title": "Bond", "tapes": ["tape-05-bond"] },
  "everything": { "title": "Everything", "tapes": "all" }
}
```

- The name goes in the link: lowercase letters, numbers and dashes only.
- `title` is the heading above the shelf. `tapes` lists tape folders in the
  order to show them, or is `"all"` for every tape, hidden ones included.
- A tape can be on several shelves.
- To keep a tape off the main library, add `"hidden": true` to its `tape.json`.
- Add `&tape=<folder-name>` to open a shelf with that tape already loaded.
- The inventory script checks this file and writes `manifests/<name>.webmanifest`
  for each shelf, so "Add to Home Screen" reopens the same shelf.

Shelves are **not private**. Anyone who looks in a public repo can find every
shelf and song.

### What's in the inventory

`scripts/build-inventory.mjs` scans `tapes/*/` and writes
`tapes/inventory.json`. Each track gets:

- `url`: relative path the player streams from (GitHub Pages)
- `rawUrl`: `https://raw.githubusercontent.com/ggunning/theReels/main/tapes/...`
- `githubUrl`: the file's page on github.com
- `size`: file size in bytes
- `infoUrl`, `infoRawUrl`: the song's Hifireels JSON file, if it has one

If `inventory.json` is ever missing, the player falls back to listing
`tapes/` live through the GitHub API (repo set in `js/config.js`).

---

## Running locally

```sh
npm start              # rebuild inventory + serve on http://localhost:8080
```

The server prints a network address too (`http://192.168.x.x:8080`), so you
can open it on your phone over the same Wi-Fi.

## On the phone

- Open the link and use **Share → Add to Home Screen** (iOS) or **Install app**
  (Android). It then opens full-screen like an app.
- Lock-screen and headphone controls work (play/pause/next/previous).
- Controls: **Play** toggles play/pause, **Stop**, **Rew / F.Fwd** wind through
  the tape at speed (press again to release), **Eject** puts the tape back on
  the shelf. Tap a track on the card to jump to it.

## Project layout

```
index.html               the deck
css/style.css            1950s styling (walnut, cream enamel, chrome)
js/config.js             repo name, audio source
js/app.js                player, reels animation, VU meter, inventory loading
js/lyrics.js             song facts and lyrics card
tapes/<tape>/            one folder per tape: audio files + optional tape.json
tapes/shelves.json       special shelves for ?shelf=<name> links
manifests/               generated home-screen manifest for each shelf
tapes/inventory.json     generated list of tapes and track URLs
scripts/build-inventory.mjs
scripts/serve.mjs        local preview server
.github/workflows/pages.yml
```
