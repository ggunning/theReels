# Songs with lyrics: how to read and use this folder

This folder holds one collection of restored tape recordings for a player application: the songs, their lyrics with
times, and the order of the tracks. It was made by Hifireels. Nothing here needs Hifireels to be running.

```
tracks.json          start here: the collection and its tracks, in order
audio/NN-name.mp3    one song each
lyrics/NN-name.json  facts about the song, and its lyrics with times
lyrics/NN-name.lrc   the same lyrics in the LRC format; only for songs with timed lyrics
art/cover.jpg        pictures of the collection and of single songs; only if there are any
```

Treat the folder as read-only. It is replaced as a whole when something is corrected, so do not store your own data in it.

**Read the section "Rights" before any of this goes onto a public website or into a public repository.**

## 1. tracks.json: the order

```json
{
  "format": "hifireels-exchange",
  "version": 1,
  "collection": "name of the collection",
  "art": ["art/cover.jpg"],
  "tracks": [
    {
      "number": 4,
      "id": "04-danny-boy",
      "title": "Danny Boy",
      "duration": 166.7,
      "audio": "audio/04-danny-boy.mp3",
      "bytes": 2529000,
      "details": "lyrics/04-danny-boy.json",
      "lrc": "lyrics/04-danny-boy.lrc",
      "has_lyrics": true,
      "timed": true,
      "rights": "free",
      "art": ["art/04.jpg"]
    }
  ]
}
```

- Play the tracks by `number`, which is their order on the tape. The list is already sorted that way.
- `audio`, `details`, `lrc` and the entries of `art` are paths relative to this folder. Take them from here; do not build file names yourself.
- `duration` is in seconds.
- `has_lyrics` is false for a song without lyrics. Hide the lyrics control there. `lrc` is then null.
- `art` is a list of square pictures, best first. It can be empty or missing: show the pictures of the collection for a
  song without its own, and a plain cover of your own if the collection has none. With several, change between them.
- `id` changes when a title or the order changes. Do not use it as a permanent key.

## 2. The audio

MP3, 48 kHz, mono, about 1 MB per minute, all songs equally loud (-18 LUFS), so no volume adjustment is needed. Title,
album and track number are in the tags. MP3 plays on iPhone, Android and in every current browser.

When serving it over the web, send `Content-Type: audio/mpeg` and support range requests (status 206). Safari needs
them, and so does jumping within a song.

## 3. lyrics/NN-name.json: facts and lyrics

```json
{
  "format": "hifireels-song",
  "version": 1,
  "title": "...",
  "collection": "...",
  "number": 4,
  "duration": 166.7,
  "written": { "year": 1910, "by": "..." },
  "famous_version": { "title": "...", "singer": "...", "year": 1941 },
  "sung_by": null,
  "rights": "free",
  "note": "...",
  "language": "en",
  "lyrics": {
    "timed": true,
    "lines": [
      {
        "text": "one line as it is sung",
        "start": 23.4,
        "end": 28.9,
        "sure": "good",
        "words": [
          { "text": "one", "start": 23.4, "end": 23.8 }
        ]
      }
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `written.year` | For traditional songs the earliest known print, often only approximate. See `note` |
| `famous_version` | The best-known recording. These are not the people heard here |
| `sung_by` | Who sings on this recording, null when not entered |
| `rights` | `free`, `protected` or `unknown`. See "Rights" |
| `lyrics` | null for a song without lyrics |
| `lyrics.timed` | If false, the lines have no `start`, `end`, `sure` or `words`: show them as plain text |
| `lines` | In the order sung, with every repeat written out |
| `start`, `end` | Seconds from the start of the MP3 |
| `sure` | How reliable the times are: `good`, `fair` or `poor` |
| `words` | The single words with times. May be missing |
| `spoken` | true for a spoken line. Only there when true |

Any fact can be null. Leave it out of the display then. Ignore fields you do not know; new ones may be added. Stop with a
clear message if `version` is higher than 1.

The lyrics are what is sung on these recordings. They differ from published versions on purpose: do not correct or replace
them. Some words are hard to hear on the old tapes and may be wrong.

## 4. Showing the lyrics during playback

1. Offer a control to show and hide the lyrics. Remember the choice.
2. Highlight the line being sung and scroll it into view with the next lines visible. Switch about 0.2 s before `start`.
   Remove the highlight when a pause lasts longer than about 1.2 s after `end`.
3. Highlight single words only in lines with `"sure": "good"`. In all other lines light the whole line: their word times
   are not reliable enough, and a wrong word is more disturbing than none.
4. A tap on a line jumps to its `start`. When the person scrolls by hand, pause the automatic scrolling for some seconds.
5. Always take the time from the audio element, never from a timer of your own. Then pausing, jumping and changing songs
   stay in step.
6. A missing or broken lyrics file must never stop the song from playing.
7. Keep the list at a fixed height and do not change the size of the highlighted line, so that the page does not jump.

### Example (JavaScript, no libraries)

`base` is the address of this folder, ending in a slash. Opening a page straight from the disk (`file://`) does not work,
because browsers refuse `fetch` there. Use any small web server.

```js
export async function loadTracks(base) {
  const list = await (await fetch(new URL("tracks.json", base))).json();
  if (list.format !== "hifireels-exchange" || list.version > 1) throw new Error("Unknown format of tracks.json");
  const full = (path) => (path ? new URL(path, base).href : null);
  return list.tracks
    .map((t) => ({ ...t, audio: full(t.audio), details: full(t.details), lrc: full(t.lrc), art: (t.art ?? []).map(full) }))
    .sort((a, b) => a.number - b.number);
}

/** Facts and lyrics of one track, or null: the song must play without them too. */
export async function loadDetails(track) {
  try {
    const answer = await fetch(track.details);
    const song = answer.ok ? await answer.json() : null;
    return song?.format === "hifireels-song" && song.version <= 1 ? song : null;
  } catch {
    return null;
  }
}

/** The number of the line to highlight at this time, or -1 in a pause. */
export function lineAt(lines, time) {
  let i = -1;
  while (i + 1 < lines.length && lines[i + 1].start - 0.2 <= time) i++;
  return i >= 0 && time <= lines[i].end + 1.2 ? i : -1;
}

/** The number of the word to highlight in that line, or -1 to light the whole line. */
export function wordAt(line, time) {
  if (line.sure !== "good" || !line.words) return -1;
  let i = -1;
  while (i + 1 < line.words.length && line.words[i + 1].start <= time) i++;
  return i;
}

/** Calls show(line, word) whenever the highlight changes. Returns a function that ends it. */
export function follow(audio, song, show) {
  if (!song?.lyrics?.timed) return () => {};
  const lines = song.lyrics.lines;
  let last = "", frame = 0;
  const tick = () => {
    const line = lineAt(lines, audio.currentTime);
    const word = line < 0 ? -1 : wordAt(lines[line], audio.currentTime);
    if (`${line}/${word}` !== last) {
      last = `${line}/${word}`;
      show(line, word);
    }
    frame = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(frame);
}
```

Call the function that `follow` returned before starting the next song.

## 5. The LRC files

For players that only read LRC. Lines look like `[00:23.40]text`; an empty time stamp marks a longer pause. Lines with
sure word times carry them as `<00:23.40>` before each word. Some older players show these marks as text. The JSON file has
more information, so prefer it.

## 6. Rights

`rights` concerns the song itself, its words and music:

| Value | What to do |
|---|---|
| `free` | The lyrics may be shown publicly |
| `protected` | Under copyright. Show the lyrics only in private use, not on a public website or in a public repository |
| `unknown` | Not settled. Treat it like `protected` |

This folder contains the full lyrics of **all** songs, also the protected ones. If the application is public, let the build
step leave out the `.json` lyrics and the `.lrc` files of every track whose `rights` is not `free`, rather than only hiding
them on the page. Publishing the recording of a protected song needs permission too. These are private recordings: ask the
owner before making any of them public.

## 7. Check list for the application

- [ ] Tracks appear in the order of `number`
- [ ] A song without lyrics plays, and shows no lyrics control
- [ ] The highlight follows after jumping, pausing and changing songs
- [ ] Lines that are not `good` light up as a whole
- [ ] A song without a picture of its own still shows one
- [ ] A missing lyrics file does not stop the song
- [ ] It works on an iPhone and on an Android phone
- [ ] No lyrics of `protected` or `unknown` songs in anything public
