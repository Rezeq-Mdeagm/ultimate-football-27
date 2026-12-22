// Dedicated authoritative server: static files, guest accounts, matchmaking, private rooms and the match simulation itself.
// Clients send inputs only. Positions, ball, goals, cards and the clock are decided here.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { WebSocketServer } from 'ws';
import { Match } from '../public/shared/match.js'; import { pack } from '../public/shared/snapshot.js'; import { TEAMS, teamById } from '../public/shared/teams.js'; import { applyRemote, metaOf } from '../public/js/net/sessions.js'; import { DT, PHASE } from '../public/shared/constants.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public'), MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' }, ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';
const id = n => Array.from(crypto.randomBytes(n), b => ALPHA[b % ALPHA.length]).join(''), clean = s => String(s || 'Player').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 16) || 'Player', hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');

export function createServer({ dataFile = null, graceMs = 45000, log = () => { } } = {}) {
  const accounts = new Map(), rooms = new Map(), sockets = new Map(); let queue = []; if (dataFile && fs.existsSync(dataFile)) for (const a of JSON.parse(fs.readFileSync(dataFile, 'utf8'))) accounts.set(a.id, a);
  const persist = () => { if (dataFile) { const t = dataFile + '.tmp'; fs.writeFileSync(t, JSON.stringify([...accounts.values()])); fs.renameSync(t, dataFile); } }, auth = a => { const x = a && accounts.get(a.id); return x && x.hash === hash(a.token) ? x : null; };
  const json = (res, c, o) => { res.writeHead(c, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/health') return json(res, 200, { game: 'uf27', rooms: rooms.size, online: sockets.size });
    if (u.pathname === '/api/accounts' && req.method === 'POST') { let b = ''; req.on('data', d => { b += d; if (b.length > 2000) req.destroy(); }); req.on('end', () => { try { const token = crypto.randomBytes(24).toString('hex'), a = { id: id(10), name: clean(JSON.parse(b || '{}').name), hash: hash(token), w: 0, d: 0, l: 0, gf: 0, ga: 0 }; if (accounts.size > 1e5) return json(res, 503, { error: 'full' }); accounts.set(a.id, a); persist(); json(res, 201, { id: a.id, token }); } catch { json(res, 400, { error: 'bad request' }); } }); return; }
    if (u.pathname.startsWith('/api/accounts/')) { const a = accounts.get(u.pathname.split('/')[3]); return a ? json(res, 200, { name: a.name, w: a.w, d: a.d, l: a.l, gf: a.gf, ga: a.ga }) : json(res, 404, { error: 'not found' }); }
    let p; try { p = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname))); } catch { res.writeHead(400); return res.end(); } if (p !== ROOT && !p.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); } if (u.pathname.endsWith('/')) p = path.join(p, 'index.html');
    fs.readFile(p, (e, d) => { if (e) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'cache-control': p.includes('vendor') ? 'max-age=86400' : 'no-cache', 'x-content-type-options': 'nosniff' }); res.end(d); });
  });

  const tx = (w, o) => { if (w?.readyState === 1) w.send(typeof o === 'string' ? o : JSON.stringify(o)); }, all = (r, o) => { const s = JSON.stringify(o); for (const p of r.p) tx(p?.ws, s); };
  const okOpts = o => ({ half: [2, 3, 4, 6, 8].includes(o?.half) ? o.half : 4, weather: ['clear', 'rain', 'snow'].includes(o?.weather) ? o.weather : 'clear', time: ['day', 'dusk', 'night'].includes(o?.time) ? o.time : 'night' });
  const lobby = r => r.p.forEach((p, slot) => p && tx(p.ws, { e: 'room', code: r.code, slot, token: p.token, opts: r.opts, players: r.p.map(q => q && { name: q.name, team: q.team, ready: q.ready, on: !!q.ws }) }));
  const seat = (r, slot, ws, m) => { r.p[slot] = { ws, name: clean(m.name), acct: auth(m.acct)?.id, team: teamById(m.team).id, ready: false, token: crypto.randomBytes(12).toString('hex'), st: {}, rtt: .08, next: 0, gone: 0 }; ws.room = r; ws.slot = slot; };
  const newRoom = o => { let code; do code = id(5); while (rooms.has(code)); const r = { code, opts: okOpts(o), p: [null, null], m: null, made: Date.now() }; rooms.set(code, r); return r; };
  const startMsg = (r, slot) => ({ e: 'start', slot, cfg: r.cfg, names: r.p.map(p => p.name) });
  const begin = r => { r.cfg = { id: id(6), teams: r.p.map(p => p.team), humans: [true, true], halfMin: r.opts.half, weather: r.opts.weather, time: r.opts.time, seed: crypto.randomInt(2 ** 31), fast: r.opts.fast }; r.m = new Match(r.cfg); r.acc = 0; r.last = performance.now(); r.n = 0; r.p.forEach((p, s) => tx(p.ws, startMsg(r, s))); log('match', r.code, r.cfg.teams.join(' v ')); };
  const end = (r, why) => { all(r, { e: 'over', why }); if (why === 'full' && !r.saved) { r.saved = true; const [a, b] = r.m.score; r.p.forEach((p, s) => { const x = accounts.get(p.acct); if (!x) return; const f = s ? b : a, g = s ? a : b; x.gf += f; x.ga += g; x[f > g ? 'w' : f < g ? 'l' : 'd']++; }); persist(); } r.over = Date.now(); };
  const leave = (ws, hard) => { queue = queue.filter(q => q.ws !== ws); const r = ws.room; if (!r) return; const p = r.p[ws.slot]; if (!p || p.ws !== ws) return; ws.room = null; if (r.m) { p.ws = null; p.gone = Date.now(); if (hard && !r.over) end(r, 'left'); return; } r.p[ws.slot] = null; if (!r.p[0] && r.p[1]) { r.p[0] = r.p[1]; r.p[1] = null; r.p[0].ws.slot = 0; } if (!r.p[0]) rooms.delete(r.code); else if (!r.m) { r.p[0].ready = false; lobby(r); } };

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8192 });
  wss.on('connection', ws => {
    sockets.set(ws, 1); ws.budget = 200; ws.on('error', () => { }); ws.on('close', () => { sockets.delete(ws); leave(ws); });
    ws.on('message', d => {
      if (--ws.budget < 0) return ws.close(1008); let m; try { m = JSON.parse(d); } catch { return; } if (!m || typeof m !== 'object') return; const r = ws.room, p = r?.p[ws.slot];
      switch (m.a) {
        case 'in': if (r?.m && p) applyRemote(r.m, ws.slot, m.i, p.st); break; case 'ping': tx(ws, { e: 'pong', t: m.t }); break; case 'rtt': if (p && m.v > 0 && m.v < 5) p.rtt = m.v; break;
        case 'create': if (r) leave(ws); { const n = newRoom(m.opts); seat(n, 0, ws, m); lobby(n); } break;
        case 'join': { const n = rooms.get(String(m.code || '').toLowerCase()); if (!n || n.over) return tx(ws, { e: 'err', msg: 'No open room with that code. Check it with your friend.' }); const back = m.token ? n.p.findIndex(q => q?.token === m.token) : -1; if (back >= 0) { const q = n.p[back]; if (q.ws && q.ws !== ws) { q.ws.room = null; q.ws.close(); } q.ws = ws; q.gone = 0; q.next = 0; ws.room = n; ws.slot = back; if (n.m) { if (m.team) tx(ws, startMsg(n, back)); } else lobby(n); return; } const s = n.p.findIndex(q => !q); if (s < 0 || n.m) return tx(ws, { e: 'err', msg: 'That room already has two players.' }); seat(n, s, ws, m); lobby(n); break; }
        case 'quick': { queue = queue.filter(q => q.ws !== ws && q.ws.readyState === 1); const o = queue.shift(); if (!o) { queue.push({ ws, m }); break; } const n = newRoom({}); seat(n, 0, o.ws, o.m); seat(n, 1, ws, m); lobby(n); break; }
        case 'team': if (p && !r.m) { p.team = teamById(m.team).id; p.ready = false; lobby(r); } break; case 'ready': if (p && !r.m) { p.ready = !!m.v; lobby(r); if (r.p[0]?.ready && r.p[1]?.ready) begin(r); } break; case 'opts': if (p && ws.slot === 0 && !r.m) { r.opts = okOpts(m.opts); lobby(r); } break; case 'leave': leave(ws, true); break;
      }
    });
  });
  const beat = setInterval(() => {
    const now = performance.now(), wall = Date.now();
    for (const r of rooms.values()) {
      if (!r.m) { if (wall - r.made > 36e5) rooms.delete(r.code); continue; } if (r.over) { if (wall - r.over > 20000) rooms.delete(r.code); continue; }
      const gone = r.p.find(p => !p.ws), dt = Math.min(.25, (now - r.last) / 1000); r.last = now; let wait = 0;
      if (gone) { const left = graceMs - (wall - gone.gone); if (left <= 0) { end(r, 'left'); continue; } wait = Math.ceil(left / 1000); } else { r.acc += dt; while (r.acc >= DT) { r.m.step(DT); r.acc -= DT; } }
      let snap = null; r.n++; for (const p of r.p) { if (!p.ws || now < p.next) continue; const rate = p.rtt > .25 || p.ws.bufferedAmount > 20000 ? 12 : p.rtt > .12 ? 20 : 30; p.next = Math.max(now - 50, p.next || now) + 1000 / rate; if (p.ws.bufferedAmount > 65536) continue; p.k = (p.k || 0) + 1; snap ??= pack(r.m); const o = { e: 's', s: snap, ev: r.m.events.slice(-10) }; if (wait) o.w = wait; if (p.k % 25 === 1) o.meta = metaOf(r.m); tx(p.ws, o); }
      if (r.m.phase === PHASE.FULL) end(r, 'full');
    }
  }, 8), refill = setInterval(() => { for (const w of sockets.keys()) w.budget = Math.min(240, w.budget + 110); }, 1000);
  server.on('close', () => { clearInterval(beat); clearInterval(refill); wss.close(); }); return { server, rooms, accounts };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { const port = +process.env.PORT || 2727, dir = path.join(ROOT, '../data'); fs.mkdirSync(dir, { recursive: true }); createServer({ dataFile: path.join(dir, 'accounts.json'), log: console.log }).server.listen(port, () => console.log(`Ultimate Football 27 is running at http://localhost:${port}`)); }
