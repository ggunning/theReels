// Runs the log service on this computer, for trying it out. `npm start` starts it
// along with the player. The report is at http://localhost:8788, and only there:
// other devices on the network can send plays but not read them.
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import worker from './worker.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// the part of Cloudflare's D1 that worker.js uses
function openDatabase(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(readFileSync(path.join(HERE, 'schema.sql'), 'utf8'));
  const statement = (sql, values = []) => ({
    bind: (...v) => statement(sql, v),
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: () => db.prepare(sql).run(...values),
  });
  return {
    prepare: sql => statement(sql),
    batch: async list => {
      db.exec('BEGIN');
      try { list.forEach(s => s.run()); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export function start({ port = 8788, file = path.join(HERE, 'data', 'plays.sqlite') } = {}) {
  const env = { DB: openDatabase(file), LOCAL: true };
  const server = createServer(async (req, res) => {
    const here = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    const url = new URL(req.url, `http://localhost:${port}`);
    if (!here && url.pathname !== '/log') { res.writeHead(403).end('Only on the computer itself'); return; }
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 200_000) { res.writeHead(413).end(); return; } chunks.push(c); }
      const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      const answer = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body: hasBody ? Buffer.concat(chunks) : undefined }), env);
      res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
    } catch (e) {
      console.error('log service:', e.message);
      res.writeHead(500).end();
    }
  });
  server.on('error', e => console.warn(`The log service isn't running: ${e.message}`));
  server.listen(port, () => console.log(`Listening log at http://localhost:${port}`));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start({ port: Number(process.env.LOG_PORT) || 8788, ...(process.env.LOG_DB && { file: process.env.LOG_DB }) });
}
