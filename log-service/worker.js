// The log service: takes the plays that js/log.js sends and shows them on a page
// with a password. Runs on Cloudflare Workers with a D1 database (README.md), and
// on this computer through local.mjs.
//
//   POST /log         from the player
//   GET  /            the report   (any user name, the password is REPORT_PASSWORD)
//   GET  /plays.csv   everything, for a spreadsheet
//
// It stores no addresses and nothing that identifies a listener.

const KEEP_DAYS = 365;
const MAX_BYTES = 64 * 1024;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const number = (v, max) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);
const escape = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function clean(p) {
  const id = text(p?.id, 40), visit = text(p?.visit, 40), song = text(p?.song, 200), at = Date.parse(p?.started);
  if (!/^[0-9a-f]{24}$/.test(id) || !/^[0-9a-f]{24}$/.test(visit) || !song || !Number.isFinite(at)) return null;
  // a phone's clock can be wrong: nothing from the future
  const started = new Date(Math.min(at, Date.now())).toISOString();
  const length = number(p.length, 36000);
  return [id, visit, started, text(p.tape, 200), song, length, number(p.seconds, 36000), p.finished === true ? 1 : 0,
    ['iPhone', 'iPad', 'Android', 'Computer'].includes(p.device) ? p.device : 'Other', p.app === true ? 1 : 0];
}

async function take(request, env, headers) {
  const body = await request.text();
  if (body.length > MAX_BYTES) return new Response('Too much', { status: 413, headers });
  let plays;
  try { plays = JSON.parse(body).plays; } catch { plays = null; }
  if (!Array.isArray(plays)) return new Response('Not a list of plays', { status: 400, headers });
  const rows = plays.slice(0, 50).map(clean).filter(Boolean);
  if (rows.length) {
    const insert = env.DB.prepare(`INSERT INTO plays (id, visit, started, tape, song, length, seconds, finished, device, app)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET seconds = max(seconds, excluded.seconds), finished = max(finished, excluded.finished)`);
    const old = env.DB.prepare('DELETE FROM plays WHERE started < ?').bind(new Date(Date.now() - KEEP_DAYS * 864e5).toISOString());
    await env.DB.batch([...rows.map(r => insert.bind(...r)), old]);
  }
  return new Response(null, { status: 204, headers });
}

function allowed(request, env) {
  if (env.LOCAL) return true;
  if (!env.REPORT_PASSWORD) return false;
  const [kind, code] = (request.headers.get('Authorization') || '').split(' ');
  if (kind !== 'Basic' || !code) return false;
  let given;
  try { given = new TextDecoder().decode(Uint8Array.from(atob(code), c => c.charCodeAt(0))); } catch { return false; }
  return given.slice(given.indexOf(':') + 1) === env.REPORT_PASSWORD;
}

const all = async (env, sql) => (await env.DB.prepare(sql).all()).results;
const minutes = s => (s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`);

async function csv(env) {
  const names = ['visit', 'started', 'tape', 'song', 'length', 'seconds', 'finished', 'device', 'app'];
  const rows = await all(env, `SELECT ${names.join(', ')} FROM plays ORDER BY started`);
  // a leading = + - @ would run as a formula in a spreadsheet
  const cell = v => `"${String(v).replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"`;
  return [names.join(','), ...rows.map(r => names.map(n => cell(r[n])).join(','))].join('\r\n');
}

async function report(env) {
  const [sum] = await all(env, 'SELECT count(DISTINCT visit) visits, count(*) plays, coalesce(sum(seconds), 0) seconds FROM plays');
  const songs = await all(env, `SELECT tape, song, count(*) plays, count(DISTINCT visit) visits, sum(seconds) seconds, sum(finished) finished
    FROM plays GROUP BY tape, song ORDER BY plays DESC, seconds DESC LIMIT 100`);
  const plays = await all(env, `SELECT * FROM plays WHERE visit IN
    (SELECT visit FROM plays GROUP BY visit ORDER BY max(started) DESC LIMIT 200) ORDER BY started`);
  const visits = new Map();
  for (const p of plays) visits.set(p.visit, [...(visits.get(p.visit) || []), p]);
  const newest = [...visits.values()].sort((a, b) => b.at(-1).started.localeCompare(a.at(-1).started));
  const when = iso => `<time datetime="${escape(iso)}">${escape(iso.slice(0, 16).replace('T', ' '))} UTC</time>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Reels: listening log</title><style>
body{margin:0 auto;max-width:860px;padding:20px 16px 60px;font:16px/1.5 system-ui,sans-serif;color:#1d2123;background:#eceeee}
h1{font-size:1.5rem;margin:0}h2{font-size:1.1rem;margin:32px 0 8px}p{margin:4px 0}.quiet{color:#565d60}
.sum{display:flex;flex-wrap:wrap;gap:8px 32px;margin:16px 0}.sum b{display:block;font-size:1.6rem;line-height:1.2}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 12px 6px 0;border-bottom:1px solid #c6cbcc;vertical-align:top}
th{font-weight:600;color:#565d60;white-space:nowrap}.n{text-align:right;white-space:nowrap}details{border-bottom:1px solid #c6cbcc;padding:8px 0}summary{cursor:pointer}ol{margin:6px 0 6px;padding-left:28px}a{color:#0b5c78}
</style></head><body><h1>The Reels: listening log</h1>
<div class="sum"><p><b>${sum.visits}</b>visits</p><p><b>${sum.plays}</b>songs played</p><p><b>${Math.round(sum.seconds / 60)}</b>minutes heard</p></div>
<p><a href="plays.csv">Download everything as CSV</a></p>
<h2>Visits</h2><p class="quiet">Newest first. A visit ends when the app is closed or has been quiet for half an hour.</p>
${newest.map(v => `<details${newest.length < 6 ? ' open' : ''}><summary>${when(v[0].started)} · ${escape(v[0].device)}${v[0].app ? ' (app)' : ''} · ${v.length} ${v.length === 1 ? 'song' : 'songs'}, ${minutes(v.reduce((s, p) => s + p.seconds, 0))}</summary>
<ol>${v.map(p => `<li>${escape(p.song)} <span class="quiet">${escape(p.tape)} · ${p.finished ? 'to the end' : `${minutes(p.seconds)}${p.length ? ` of ${minutes(p.length)}` : ''}`}</span></li>`).join('')}</ol></details>`).join('') || '<p>No visits yet.</p>'}
<h2>Songs</h2><div class="scroll"><table><tr><th>Song<th class="n">Plays<th class="n">Visits<th class="n">To the end<th class="n">Heard</tr>
${songs.map(s => `<tr><td>${escape(s.song)}<br><span class="quiet">${escape(s.tape)}</span><td class="n">${s.plays}<td class="n">${s.visits}<td class="n">${s.finished}<td class="n">${minutes(s.seconds)}</tr>`).join('')}</table></div>
<script>for(const t of document.querySelectorAll('time'))t.textContent=new Date(t.dateTime).toLocaleString([],{dateStyle:'medium',timeStyle:'short'})</script></body></html>`;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/log') {
      const origin = request.headers.get('Origin') || '';
      if (!env.LOCAL && origin !== env.SITE) return new Response('Not from here', { status: 403 });
      const headers = { 'Access-Control-Allow-Origin': origin || '*', Vary: 'Origin' };
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST' } });
      return request.method === 'POST' ? take(request, env, headers) : new Response('Only POST', { status: 405, headers });
    }
    if (!allowed(request, env)) return new Response('Password needed', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="The Reels log", charset="UTF-8"' } });
    const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' };
    if (pathname === '/') return new Response(await report(env), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    if (pathname === '/plays.csv') return new Response(await csv(env), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="plays.csv"' } });
    return new Response('Not found', { status: 404, headers });
  },
};
