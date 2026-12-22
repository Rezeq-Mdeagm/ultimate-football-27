// Two ways to play online behind one interface.
//   ServerLink: WebSocket to the dedicated authoritative server (server/server.js).
//   RoomLink:   the hosted page's live room; the room creator's browser runs the authoritative match.
// Callbacks: onLobby(state), onStart(cfg, session, slot), onStatus({s, secs}), onError(text), onOver()
import { LocalSession, RemoteSession, applyRemote, metaOf } from './sessions.js';
import { pack } from '../../shared/snapshot.js';
import { teamById, TEAMS } from '../../shared/teams.js';
import { DT, PHASE } from '../../shared/constants.js';

const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789', rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPHA[b % ALPHA.length]).join('');
export const cleanCode = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
const cleanName = s => String(s || 'Player').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 16) || 'Player';
const mem = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { } } };

let found; export function detect() { return found ??= (async () => { try { const r = await fetch('./api/health', { cache: 'no-store' }); if (r.ok && (await r.json()).game === 'uf27') return 'server'; } catch { } try { if (window.claude?.use) { const room = await Promise.race([window.claude.use('room'), new Promise(r => setTimeout(() => r(null), 9000))]); if (room) { RoomLink.room = room; return 'room'; } } } catch { } found = null; return null; })(); }
export const makeLink = (kind, cb, profile) => kind === 'server' ? new ServerLink(cb, profile) : new RoomLink(cb, profile);

// A timer that keeps running when the tab is hidden, so a host switching tabs does not freeze the opponent.
function steady(fn, ms) { try { const w = new Worker(URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`]))); w.onmessage = fn; return () => w.terminate(); } catch { const i = setInterval(fn, ms); return () => clearInterval(i); } }

// ---------------------------------------------------------------- dedicated server
export class ServerLink {
  constructor(cb, profile) { this.cb = cb; this.p = profile; this.kind = 'server'; this.tries = 0; }
  open() { return new Promise((ok, no) => { const u = new URL('./ws', location.href); u.protocol = u.protocol.replace('http', 'ws'); u.search = ''; u.hash = ''; const w = this.ws = new WebSocket(u); w.onopen = () => { this.tries = 0; clearInterval(this.pi); this.pi = setInterval(() => this.tx({ a: 'ping', t: performance.now() }), 1000); ok(); }; w.onerror = () => no(Error('The game server is not answering.')); w.onmessage = e => { try { this.rx(JSON.parse(e.data)); } catch (x) { console.error(x); } }; w.onclose = () => this.drop(); }); }
  tx(o) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); }
  async create(team, opts) { await this.open(); this.tx({ a: 'create', name: cleanName(this.p.name), acct: this.p.acct, team, opts }); }
  async join(code, team) { await this.open(); const t = mem.get('uf27.tok.' + code); this.tx({ a: 'join', code, name: cleanName(this.p.name), acct: this.p.acct, team, token: t }); }
  async quick(team) { await this.open(); this.tx({ a: 'quick', name: cleanName(this.p.name), acct: this.p.acct, team }); this.cb.onLobby({ searching: true }); }
  team(id) { this.tx({ a: 'team', team: id }); } ready(v) { this.tx({ a: 'ready', v }); } options(o) { this.tx({ a: 'opts', opts: o }); }
  rx(m) {
    if (m.e === 's') { if (this.ses) { this.ses.push(m.s, m.ev, m.meta); this.cb.onStatus({ s: m.w ? 'waiting' : 'ok', secs: m.w, rtt: this.ses.rtt }); } return; }
    if (m.e === 'pong') { const r = (performance.now() - m.t) / 1000; this.rtt = this.rtt ? this.rtt * .8 + r * .2 : r; if (this.ses) this.ses.rtt = this.rtt; this.tx({ a: 'rtt', v: this.rtt }); return; }
    if (m.e === 'room') { this.code = m.code; this.slot = m.slot; this.token = m.token; mem.set('uf27.tok.' + m.code, m.token); this.cb.onLobby({ code: m.code, slot: m.slot, players: m.players, opts: m.opts, host: m.slot === 0 }); return; }
    if (m.e === 'start') { this.ses = new RemoteSession(m.cfg, m.slot, i => this.tx({ a: 'in', i })); this.slot = m.slot; this.cb.onStart(m.cfg, this.ses, m.slot, m.names); return; }
    if (m.e === 'over') { this.done = true; this.cb.onOver(m.why); return; } if (m.e === 'err') { this.cb.onError(m.msg); this.close(); }
  }
  drop() { clearInterval(this.pi); if (this.closed || this.done) return; if (!this.token || this.tries > 14) { this.cb.onError('Connection to the server was lost.'); return; } this.cb.onStatus({ s: 'lost' }); this.tries++; setTimeout(async () => { try { await this.open(); this.tx({ a: 'join', code: this.code, token: this.token, name: cleanName(this.p.name) }); } catch { } }, Math.min(3000, 400 * this.tries)); }
  close() { this.closed = true; clearInterval(this.pi); this.tx({ a: 'leave' }); this.ws?.close(); if (this.code) mem.set('uf27.tok.' + this.code, null); }
}

// ---------------------------------------------------------------- hosted page room
export class RoomLink {
  constructor(cb, profile) { this.cb = cb; this.p = profile; this.kind = 'room'; this.R = RoomLink.room; this.pid = mem.get('uf27.pid') || rnd(8); mem.set('uf27.pid', this.pid); this.me = { v: 27, pid: this.pid, n: cleanName(profile.name), rdy: 0 }; }
  async enter(code) { this.code = code; this.room = await this.R.join('uf-' + code); this.offs = [this.room.onPeers(c => this.peers(c.peers), () => this.cb.onError('The live connection to this page ended.')), this.room.onConnection(c => { this.up = c; if (!c) { clearTimeout(this.ct); this.ct = setTimeout(() => !this.up && !this.closed && this.cb.onStatus({ s: 'lost' }), 2200); } })]; await this.room.presence({ ...this.me }); }
  async create(team, opts) { this.host = true; this.slot = 0; Object.assign(this.me, { r: 'host', team, opts, g: '' }); await this.enter(rnd(5)); this.lobby(); }
  async join(code, team) { this.host = false; this.slot = 1; Object.assign(this.me, { r: 'guest', team, at: Date.now() }); await this.enter(code); this.wt = setTimeout(() => { if (!this.other) { this.cb.onError('No open room with that code. Ask your friend to keep the lobby open and check the code.'); this.close(); } }, 9000); }
  async quick(team) {                                 // pair the two longest-waiting players in the lobby
    this.cb.onLobby({ searching: true }); const lob = await this.R.join('uf-lobby'); this.lob = lob; const mine = { seek: Date.now(), pid: this.pid }; await lob.presence(mine); let settled = false;
    const look = () => { if (settled || this.closed) return; const q = lob.peers().filter(p => p.presence.seek && typeof p.presence.pid === 'string' && Date.now() - p.updatedAt < 6e5).sort((a, b) => a.peer < b.peer ? -1 : 1), i = q.findIndex(p => p.sameTab); if (i < 0) return; const j = i ^ 1, o = q[j]; if (!o || o.presence.pid === this.pid) return; settled = true; const [h, g] = i < j ? [q[i], o] : [o, q[i]], code = 'q' + (h.peer + g.peer).replace(/[^a-z0-9]/g, '').slice(0, 30); setTimeout(async () => { off(); await lob.leave(); if (this.closed) return; if (i < j) { this.host = true; this.slot = 0; Object.assign(this.me, { r: 'host', team, opts: { half: 4 }, g: '' }); await this.enter(code); this.lobby(); } else this.join(code, team).catch(e => this.cb.onError(e.message)); }, 900); };
    const off = lob.onPeers(look, () => this.cb.onError('Matchmaking is not available in this view.'));
  }
  peers(list) {
    if (this.closed) return; const ok = p => !p.sameTab && p.kind === 'viewer' && p.presence.v === 27 && typeof p.presence.pid === 'string'; let o;
    if (this.host) { const gs = list.filter(p => ok(p) && p.presence.r === 'guest'); o = this.gp && gs.find(p => p.presence.pid === this.gp); if (!o && !this.m) o = gs.sort((a, b) => (a.presence.at || 0) - (b.presence.at || 0))[0]; const g = o ? o.presence.pid : this.m ? this.gp : ''; if (g !== this.me.g) { this.gp = this.me.g = g; this.set({ g }); } }
    else { o = list.find(p => ok(p) && p.presence.r === 'host'); if (o) { clearTimeout(this.wt); if (o.presence.g && o.presence.g !== this.pid) { this.cb.onError('That room already has two players.'); return this.close(); } } }
    this.other = o || null; if (o) this.seen = performance.now(); this.data(o?.presence);
    if (!this.ses) { this.lobby(); if (this.host && o && this.me.rdy && o.presence.rdy) this.begin(); }
  }
  data(q) {
    if (!q) return; if (q.bye && this.ses) { if (!this.done) { this.done = true; this.cb.onOver('left'); } return; } if (this.host) { if (this.m && q.i) { if (q.i.k !== this.lk) { this.lk = q.i.k; this.lastIn = performance.now(); } applyRemote(this.m, 1, q.i, this.gs ??= {}); this.echo = q.i.pt; } return; }
    if (q.cfg && q.cfg.id !== this.cid && TEAMS.some(t => t.id === q.cfg.teams?.[0]) && TEAMS.some(t => t.id === q.cfg.teams?.[1])) { this.cid = q.cfg.id; let k = 0, last = 0; this.ses = new RemoteSession(q.cfg, 1, i => { const n = performance.now(); if (n - last < 32) return; last = n; this.set({ i: { ...i, k: ++k, pt: Date.now() } }); }); this.cb.onStart(q.cfg, this.ses, 1, [cleanName(q.n), this.me.n]); this.watch(); }
    if (this.ses && q.s && q.k !== this.lk) { this.lk = q.k; this.lastIn = performance.now(); if (q.pr && q.pr !== this.lpr) { this.lpr = q.pr; const r = (Date.now() - q.pr) / 1000; if (r >= 0 && r < 5) this.ses.rtt = this.ses.rtt * .85 + r * .15; } this.ses.push(q.s, q.e, q.mt); if (q.over) { this.done = true; this.cb.onOver(q.over === 2 ? 'left' : 'full'); } }
  }
  set(o) { Object.assign(this.me, o); this.room?.presence(o).catch(() => { }); }
  lobby() { const o = this.other?.presence, me = { name: this.me.n, team: this.me.team, ready: !!this.me.rdy, on: true }, ot = o ? { name: cleanName(o.n), team: teamById(o.team).id, ready: !!o.rdy, on: true } : null; this.cb.onLobby({ code: this.code, slot: this.slot, host: this.host, players: this.host ? [me, ot] : [ot, me], opts: this.host ? this.me.opts : o?.opts || {} }); }
  team(id) { this.set({ team: id, rdy: 0 }); this.lobby(); } ready(v) { this.set({ rdy: v ? 1 : 0 }); this.lobby(); if (this.host && v && this.other?.presence.rdy) this.begin(); } options(o) { this.set({ opts: o }); this.lobby(); }
  begin() {
    if (this.ses) return; const o = this.me.opts || {}, cfg = { id: rnd(6), teams: [this.me.team, teamById(this.other.presence.team).id], humans: [true, true], halfMin: [2, 3, 4, 6, 8].includes(o.half) ? o.half : 4, weather: o.weather || 'clear', time: o.time || 'night', seed: crypto.getRandomValues(new Uint32Array(1))[0] }; this.set({ cfg }); const s = this.ses = new LocalSession(cfg); this.m = s.m; s.adv = s.advance; s.advance = () => { }; const cmd = s.command.bind(s); s.command = (t, c) => cmd(0, c); this.lastIn = performance.now(); let last = performance.now(), sent = 0, k = 0;
    this.stop = steady(() => { const n = performance.now(), dt = (n - last) / 1000; last = n; const quiet = n - this.lastIn; s.hold = quiet > 3500 && this.m.phase !== PHASE.FULL; if (s.hold) { this.cb.onStatus({ s: 'waiting', secs: Math.max(0, Math.ceil(45 - quiet / 1000)) }); if (quiet > 45000 && !this.done) { this.done = true; this.cb.onOver('left'); } } else { let d = Math.min(dt, .5); while (d > 0) { s.adv(Math.min(d, .1)); d -= .1; } this.cb.onStatus({ s: 'ok', rtt: null }); } if (n - sent > 38) { sent = n; const q = { s: pack(this.m), e: this.m.events.slice(-7), k: ++k, pr: this.echo }; if (k % 25 === 1) q.mt = metaOf(this.m); if (this.m.phase === PHASE.FULL) q.over = 1; this.set(q); } }, 1000 / 60); this.cb.onStart(cfg, s, 0, [this.me.n, cleanName(this.other.presence.n)]);
  }
  watch() { this.wi = setInterval(() => { if (this.closed || this.done) return; const q = performance.now() - this.lastIn; this.cb.onStatus(q > 2500 ? { s: 'waiting', secs: Math.max(0, Math.ceil(45 - q / 1000)) } : { s: 'ok', rtt: this.ses.rtt }); if (q > 45000) { this.done = true; this.cb.onOver('left'); } }, 500); }
  close() { this.closed = true; clearTimeout(this.wt); clearInterval(this.wi); this.stop?.(); this.offs?.forEach(f => f()); this.lob?.leave().catch(() => { }); this.set({ bye: 1, s: null, e: null, mt: null }); setTimeout(() => this.room?.leave().catch(() => { }), 500); }
}
