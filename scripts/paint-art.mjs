// Paints the pictures of tape 6 through OpenRouter's image API.
//
//   node scripts/paint-art.mjs              paint every picture that is missing
//   node scripts/paint-art.mjs 04 cover     paint only these
//   node scripts/paint-art.mjs 05 --force   paint it again over the old one
//
// Needs OPENROUTER_API_KEY, in the .env file in the project folder or as an
// environment variable. Each picture costs a few cents. They land in art-drafts/; move the good ones to the tape's art/ folder
// and run `npm run inventory`.
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (e) { if (e.code !== 'ENOENT') throw e; }

const API = process.env.OPENROUTER_IMAGES_URL || 'https://openrouter.ai/api/v1/images';
const MODEL = 'bytedance-seed/seedream-5-5';
const OUT = path.resolve(process.env.ART_OUT || path.join(ROOT, 'art-drafts'));
const AT_ONCE = 6;
const TIMEOUT_MS = 240_000;

const STYLE = 'Expressionist oil painting as Jack B. Yeats painted in Dublin in the late 1940s: slashing palette-knife marks, '
  + 'ridges of pure colour squeezed from the tube, scraped bare canvas, figures built from a few broken strokes dissolving '
  + 'into light and darkness, faces only hinted at. Prussian blue, viridian, crimson, lemon yellow, chalk white. '
  + 'The painted scene runs right off all four edges of the image, full bleed: no white margin, no visible canvas edge, no frame. No words or lettering anywhere, no signature, no border, no tape recorders, reels, records or microphones. Subject: ';

const SCENES = {
  cover: 'night in a humble, nearly bare, high-ceilinged room on Henrietta Street, Dublin, 1960s. In the back wall stand two very large, '
    + 'tall Georgian sash windows side by side, both shut, with many small panes of glass. Blue moonlight streams in through the closed '
    + 'glass and falls in long pale shapes across the floorboards. Through both windows we see only the handsome brick fronts of the '
    + 'grand Georgian houses directly opposite, close and filling the whole view, rows of tall windows, a fanlight door; no street, no road, no '
    + 'moon. The room is dim, with a low red coal fire at the left. A very large family of about twenty grown-ups sits spread out around '
    + 'the room in a wide loose ring, each person on their own separate wooden chair with space between the chairs, nobody hugging, nobody touching, '
    + 'no arms around shoulders. The old mother sits on her own chair at the left near the fire and the old father sits on his own chair '
    + 'at the far right, well apart from each other, their grown-up sons and daughters and their partners in between. All adults. '
    + 'Everyone is singing and enjoying themselves, heads back, mouths open, glasses of stout and whiskey raised or in hand. Plenty of '
    + 'drink: many stout bottles, a whiskey bottle and full glasses on a plain table and on the floor by the chairs, with a teapot and a '
    + 'little bread. Two people stand apart at the windows with their backs to us, looking out. Plain dark walls, sparse furniture. Joyful.',
  // Home Boys Home: a sailor longs for home and the girl he left
  '01': 'a homesick sailor\'s farewell, 1960s Dublin at dawn. A young sailor in a navy jacket with a kitbag on his shoulder crosses '
    + 'the Ha\'penny Bridge over the Liffey and looks back at a young woman in an apron at a lit upstairs window in a brick house on '
    + 'the quay. Gulls, a steamer waiting with smoke, wild yellow and blue sky.',
  // Noes Demure: origin unknown, so this is a guess from the title
  '02': 'outside a Dublin ballroom on a wet Saturday night in the 1960s, a demure young woman in a mustard coat and headscarf, eyes '
    + 'lowered, small smile, shyly turns down a hopeful young man in a slim dark suit who holds out his hand to her. Blazing yellow '
    + 'doorway with dancers inside, bicycles, rain-slick street full of reflections.',
  // From the Candy Store on the Corner to the Chapel on the Hill
  '03': 'two young sweethearts in 1960s clothes, seen from behind, walk hand in hand up a steep Dublin street of small brick houses, '
    + 'leaving a glowing corner sweet shop, towards a little granite chapel on the hill against a huge tender evening sky, Dublin Bay beyond.',
  // Danny Boy: most often heard as a parent's goodbye to a son
  '04': 'parents saying goodbye to their emigrating son, 1960s. On the granite pier at Dun Laoghaire an ageing mother in a dark coat '
    + 'and headscarf and a father in a flat cap, seen from behind, raise their hands to the departing mailboat, where a young man with '
    + 'a suitcase stands at the rail looking back. Hills across the bay half in sunshine and half in shadow. Lonely, loving.',
  // I May Never Pass This Way Again: kindness to strangers while there is time
  '05': 'a small kindness to a stranger, 1960s Dublin. In falling rain shot through with sunlight on O\'Connell Bridge, a cheerful '
    + 'young woman shares her umbrella and gives her arm to an elderly blind man with a white cane, cyclists and a dark green '
    + 'double-decker bus passing, the wet road blazing gold.',
  // The Holy Ground: sailors through a storm, then the public house
  '06': 'sailors safe ashore after a storm, 1960s. In a small dark Dublin quayside pub, weathered seamen in jumpers and caps raise '
    + 'pints of stout and roar out a song, while one young sailor gazes out of the window, dreaming of the girl he loves, at a '
    + 'battered ship moored under torn storm clouds and a break of light.',
  // Courting in the Kitchen: caught in Captain Kelly's kitchen near Stephen's Green
  '07': 'comic scene in the basement kitchen of a Georgian house near St Stephen\'s Green, Dublin, 1960s. A grocer\'s assistant in his '
    + 'best suit with oiled hair, arm around the waist of a housemaid in an apron, both in their twenties, cake and bottles on the '
    + 'table; they freeze in alarm as a stern moustached captain in tweeds with a fishing rod storms down the stairs.',
  // The Day We Went to Rothesay, O: a spree that ends among the fleas
  '08': 'comic scene, 1960s: four grown Dublin men on a seaside spree crammed into one cheap boarding house attic at night, on an iron '
    + 'bed and a chair, in shirts, braces and flat caps, all scratching furiously at fleas and helpless with laughter, empty stout '
    + 'bottles on the floor, a paddle steamer at a moonlit pier through the small window.',
  // The Cobbler: hammer, awl and lapstone, and a wife whose tongue goes clickety-clack
  '09': 'a roguish old cobbler in a leather apron sings as he hammers a boot on the stone in his lap, in a tiny basement workshop in '
    + 'the Liberties, Dublin, 1960s, boots and tools hanging everywhere, his wife in the doorway with hands on hips giving out to him '
    + 'while he grins and hammers on, a shaft of street light from the steps above.',
  // Pennies from Heaven: turn your umbrella upside down
  '10': 'Moore Street market in Dublin, 1960s, in a bright thundery shower: big copper pennies fall with the rain out of a torn golden '
    + 'cloud, a laughing woman trader in a shawl holds her open umbrella upside down like a bowl, handle pointing up to the sky and the canopy below it, already heaped with copper pennies, flower stalls and prams of fruit blazing '
    + 'with colour, neighbours dancing with their hands in the air.',
};

const args = process.argv.slice(2);
const force = args.includes('--force');
const asked = args.filter(a => a !== '--force');
const unknown = asked.filter(a => !Object.hasOwn(SCENES, a));
if (unknown.length) {
  console.error(`Unknown picture: ${unknown.join(', ')}. Choose from: ${Object.keys(SCENES).join(', ')}`);
  process.exit(1);
}
const key = process.env.OPENROUTER_API_KEY?.trim();
if (!key) {
  console.error('No key yet. Paste it after OPENROUTER_API_KEY= in the .env file in the project folder.');
  process.exit(1);
}

const exists = file => access(file).then(() => true, () => false);

async function paint(name) {
  const file = path.join(OUT, `${name}.jpg`);
  if (!force && await exists(file)) return console.log(`${name}: already there, skipped`);
  const started = Date.now();
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt: STYLE + SCENES[name], aspect_ratio: '1:1', resolution: '1K', output_format: 'jpeg', n: 1 }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  const body = JSON.parse(text);
  const b64 = body.data?.[0]?.b64_json;
  if (!b64) throw new Error(`no picture in the answer: ${text.slice(0, 300)}`);
  const bytes = Buffer.from(b64, 'base64');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('the answer is not a JPEG');
  await writeFile(file, bytes);
  const cost = body.usage?.cost;
  if (typeof cost === 'number') spent += cost;
  console.log(`${name}: done in ${Math.round((Date.now() - started) / 1000)} s, ${Math.round(bytes.length / 1024)} KB${typeof cost === 'number' ? `, $${cost.toFixed(3)}` : ''}`);
}

let spent = 0;
let failed = 0;
const queue = asked.length ? [...new Set(asked)] : Object.keys(SCENES);
await mkdir(OUT, { recursive: true });
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let name; (name = queue.shift());) {
    await paint(name).catch(e => { failed++; console.error(`${name}: FAILED, ${e.message}`); });
  }
}));
console.log(`Spent $${spent.toFixed(3)}. Pictures are in ${OUT}`);
if (failed) process.exitCode = 1;
