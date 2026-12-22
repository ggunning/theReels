# The Reels: guide

How to add music, give albums a code and put the player online. For what it is,
see the [front page](../README.md).

- [Addresses](#addresses)
- [Hosting](#hosting)
- [Songs play from the device](#songs-play-from-the-device)
- [Adding music](#adding-music), [Hifireels folders](#hifireels-folders), [album codes](#album-codes)
- [Running locally](#running-locally)
- [Project layout](#project-layout)

## Addresses

Add these to the site's address, `https://ggunning.github.io/theReels/`:

| Ending | Opens |
|---|---|
| nothing | the albums this device already has, or just the **+** |
| `?code=<code>` | the same, and adds the album with that code |
| `?code=<code>,<code>` | adds several albums |
| `?code=<group code>` | adds every album of a group, see below |

See [album codes](#album-codes). `npm run inventory` prints the link of every album.

## Hosting

The player is a plain static site (HTML/CSS/JS, no server code).

**GitHub Pages** publishes it on every push to `main`, through
`.github/workflows/pages.yml`. One-time setup: **Settings → Pages → Source →
GitHub Actions**. On GitHub's free plan the repo has to be public for this. A
public repo shows everything in it, including the lyrics of every song and the
files of earlier versions.

**Cloudflare Pages** can publish from a private repo for free. One-time setup, in the Cloudflare dashboard under **Workers & Pages → Create
application → Pages → Import an existing Git repository**:

| Setting | Value |
|---|---|
| Repository | `theReels` |
| Production branch | `main` |
| Framework preset | None |
| Build command | `npm run build` |
| Build output directory | `dist` |

After that every push to `main` publishes the site.

- `dist/` holds only what the public site needs. Songs that Hifireels doesn't mark
  as `free` are left out (see [Hifireels folders](#hifireels-folders)).
- **The site itself is public.** Anyone with an album's code can play and download its songs.
- Files can be **25 MB at most**, about 25 minutes at 1 MB per minute. The
  inventory script warns above that. GitHub refuses files over 100 MB.
- Commit audio as normal files, not with Git LFS.

## Songs play from the device

Songs are downloaded whole and played from the local copy. iPhones only stream
from servers that can send part of a file, which Cloudflare Pages doesn't do.

- The current song and the next one are downloaded first. Then the rest of the tape
  follows and stays saved, so every tape that has been opened plays without a
  connection. That takes about 1 MB per minute of music, also over mobile data.
- Songs, lyrics and pictures that are replaced or taken off the site are deleted from
  the device, and the new version of a saved song is fetched. The player checks when it's
  opened, when it comes back from the background, when the connection returns, and every
  10 minutes while it's open. A device that stays offline keeps its copies until then.
- A new version of the player itself loads as soon as no song is on.
- A song is only downloaded again when its file changes: the inventory holds a
  fingerprint (`hash`) of each one.
- If a download fails, the player streams the song instead.
- `sw.js` keeps a copy of the site itself so it opens offline. It always asks
  the network first.
- Phones can clear saved songs when space is low or the site hasn't been used for
  a while. They are then downloaded again.
- Saving needs https or `localhost`. Over plain http, such as opening
  `http://192.168.x.x:8080` on a phone, songs are only held in memory.

---

## Adding music

1. Put the audio files in a tape folder, e.g. `tapes/tape-06-reel-to-reel-in-the-years/`.
   - Formats: `.mp3` (best everywhere), `.m4a`/`.aac`, `.ogg`/`.opus`, `.flac`, `.wav`.
     Use compressed MP3 or M4A. WAV and FLAC are large, and iPhones won't play OGG or Opus.
   - Track order follows the filenames, so number them:
     `01 - Blue Moon.mp3`, `02 - Tailfins.mp3` …
   - The title is taken from the filename without the number
     (`03_Dance_at_the_Diner.mp3` → "Dance at the Diner").
2. Run `npm run inventory` (or `node scripts/build-inventory.mjs`) to rebuild
   the lists the player reads. The site does this itself on every push, so
   this step only matters for local preview.
3. Commit and push.

### Hifireels folders

A folder exported by Hifireels goes into a tape folder as it is, named
`exchange`:

```
tapes/tape-06-reel-to-reel-in-the-years/
  tape.json            yours: code, colour, title ...
  exchange/            from Hifireels, replace it as a whole
    tracks.json
    audio/
    lyrics/
```

Then run `npm run inventory`. Order, titles, facts and lyrics come from
`tracks.json`. The tape is named after the collection unless `tape.json` has a
`title`.

**Rights:** on this computer every song plays with its lyrics. `npm run build`,
which makes the public site, leaves out songs marked `protected` or `unknown`
and lists them. To publish those recordings too, put `"publishAll": true` in
`tape.json`. Their lyrics stay out either way. If you know that a song marked
`unknown` is free, add its title, as in `"freeSongs": ["The Cobbler"]`, and its lyrics are
published too. `"leaveOut": ["..."]` keeps a recording off the public site altogether.
`"holdLyrics": ["..."]` keeps the lyrics of a song off the public site
whatever its mark says; the recording is still published. Recordings that aren't published should stay out of a public repo too: list their
files in `.gitignore`, as is done for the albums from `tape-08` on. To keep the words out of a
public repo as well, list the song's `.json` and `.lrc` in `.gitignore` and put a copy of
the `.json` with `"lyrics": null` in the tape's `facts` folder.

### A new tape

Make a new folder under `tapes/`. Each folder is one tape box on the shelf.
Add a `tape.json` with its [code](#album-codes) and what's printed on the box (all other
fields are optional):

```json
{
  "code": "midnight",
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

### Cover art

Hifireels makes the pictures and sends them along in its folder, listed under `art` in
`tracks.json`. Nothing needs doing here then. Pictures in the tape's own `art` folder,
as described below, take their place.

Put pictures in an `art` folder inside the tape folder. They can be JPG, PNG, WebP,
AVIF, GIF or SVG; about 1000 pixels wide is plenty.

```
tapes/tape-06-reel-to-reel-in-the-years/art/
  cover.jpg            the tape: shown on the shelf
  cover-2.jpg          more pictures of the tape
  04.jpg               song 4
  04-2.jpg             another one for song 4
```

- A name that starts with a song's number belongs to that song. Any other name
  belongs to the tape. Pictures are shown in the order of their names.
- A song with several pictures changes between them every 12 seconds.
- A song without its own picture shows the tape's. If the tape has none either, the
  player draws a 1950s-style cover (`js/art.js`).
- Run `npm run inventory` after adding pictures.

### Song facts and lyrics (from Hifireels)

Songs in a Hifireels folder have these already. For a loose audio file, put the
song's `.json` file from Hifireels next to its audio file, with the same
name:

```
04 - Danny Boy.mp3
04 - Danny Boy.json     facts and lyrics, read by the player
04 - Danny Boy.lrc      for other music players, not used here
```

The songs of the tape are listed at the top, next to the current song's picture.
While a song plays, the magic eye above **Stop** projects its lyrics over the turning
reels. They open with the title, when and by whom the song was written, its famous
version and who sings it here. A song without lyrics shows just that, for its first
12 seconds. **Hide lyrics**, or a tap on the eye, switches the projection off. The
choice is remembered on that device.

- The line being sung is highlighted. Single words are only highlighted in lines
  marked `"sure": "good"` whose words match the text of the line.
- Tap a line to jump to it. After scrolling by hand, the lyrics stay put for 4
  seconds before following the song again.
- Keyboard: Tab into the lyrics, up/down arrows to move, Enter or Space to jump.
- Lyrics without times are shown as plain text.
- A missing or broken file never stops the song. The inventory script warns
  about broken ones.

### Album codes

An album only appears for people who have its code. Set it in the album's `tape.json`,
in lowercase letters and numbers. Every album needs its own:

```json
{ "code": "mycode" }
```

- Listeners open a link with `?code=mycode`, or tap **+** and type the code. Capitals,
  spaces and punctuation don't matter when typing.
- The album stays on that device. It goes, with its saved songs, once its folder
  is taken off the site or its code is changed. To get it back they enter the new code.
- Devices that had saved songs of an album before there were codes keep that album.
- An iPhone's Home Screen app doesn't share anything with Safari. So on iPhones the codes
  stay in the address, and the icon opens with the same albums.
- An album without a code can't be opened by anyone. The inventory script warns about it.
- `tapes/groups.json` gives codes that open several albums at once. `"all"` opens every
  album, including ones added later; a list of album codes opens just those:

  ```json
  { "hereitalls": "all", "family": ["tomandannie", "ballads"] }
  ```

- Albums of which no song can be published aren't put online, nor in `"all"`.

Codes are **not a lock**. The site has no list of them, but this repo is public, and the
codes and songs can be found in it.

### What the build makes

`scripts/build-inventory.mjs` scans `tapes/*/` and writes `codes/<code>.json` for each
album, and `tapes/inventory.json` with the version of the player. None of them are kept in
git. Each track gets:

- `url`: relative path the player downloads or streams from
- `rawUrl`: `https://raw.githubusercontent.com/ggunning/theReels/main/tapes/...`
- `githubUrl`: the file's page on github.com
- `size`: file size in bytes
- `hash`: fingerprint of the file's contents
- `duration`: length in seconds, if the song's Hifireels file gives it
- `infoUrl`, `infoRawUrl`: the song's Hifireels JSON file, if it has one

---

## Running locally

```sh
npm start              # rebuild inventory + serve on http://localhost:8080
```

The server prints a network address too (`http://192.168.x.x:8080`), so you
can open it on your phone over the same Wi-Fi.

## On the phone

- Open the link and use **Share → Add to Home Screen** (iOS) or **Install app**
  (Android). It then opens full-screen like an app. iPhones and iPads get a short
  note explaining this (`js/install.js`), which stays away for 30 days once closed.
- On an iPhone, open a tape once in the Home Screen app to have it offline there:
  the app doesn't share saved songs with Safari.
- Lock-screen and headphone controls work (play/pause/next/previous).
- Controls: **Play** toggles play/pause, or loads the first tape if there is none, **Stop**, **Rew / F.Fwd** go to the
  previous or next song, **Eject** puts the tape back on the shelf.
- The soft glow on the left reel is the tape the current song will still use up, and
  on the right reel what it has used. Its width follows the song's length.
- **Tapes** and **Songs** at the top switch between the library and the loaded tape's
  songs. The music plays on. Tap a song in the list to play it.

## Project layout

```
index.html               the deck
css/style.css            the look: metal faceplate, bakelite keys, projection
js/config.js             audio source, listening log
js/app.js                player, reels animation, magic eye, inventory loading
js/lyrics.js             song facts, and the projected lyrics
js/art.js                pictures, and drawn covers where there are none
js/beam.js               the eye's light: a soft beam to the line being sung
js/log.js                counts plays per visit, see log-service/README.md
log-service/             keeps the counts and shows the report
js/install.js            how to add the app on an iPhone
icons/                   home screen icons, made from icon.svg
js/downloads.js          downloads and saves songs
sw.js                    opens the player offline
tapes/<tape>/            one folder per tape: audio files + optional tape.json
codes/                   generated: one album per code
tapes/inventory.json     generated: version of the player
scripts/build-inventory.mjs
scripts/serve.mjs        local preview server
.github/workflows/pages.yml
```
