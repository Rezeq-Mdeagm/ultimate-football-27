// Match sessions. All expose: view(now), advance(dt), setInput(t, packet), command(t, c), takeEvents().
import { Match, moveStep, topSpeed } from '../../shared/match.js';
import { pack, unpack, mix } from '../../shared/snapshot.js';
import { teamById, FORMATIONS } from '../../shared/teams.js';
import { DT, PHASE, clamp } from '../../shared/constants.js';

export class LocalSession {
  constructor(cfg) { this.cfg = cfg; this.m = new Match(cfg); this.acc = 0; this.a = this.b = unpack(pack(this.m)); this.q = 0; this.paused = false; this.speed = 1; }
  advance(dt) { if (this.paused) return; this.acc += Math.min(dt, .1) * this.speed; while (this.acc >= DT) { this.acc -= DT; this.m.step(DT); this.a = this.b; this.b = unpack(pack(this.m)); this.onStep?.(this.m); } }
  view() { return mix(this.a, this.b, this.acc / DT); }
  setInput(t, i) { this.m.setInput(t, i); }
  command(t, c) { this.m.command(t, c); }
  takeEvents() { const e = this.m.events.filter(x => x.q > this.q); if (e.length) this.q = e[e.length - 1].q; return e; }
  meta() { return this.m.T.map(T => ({ formation: T.formation, slots: T.slots, gone: [...T.gone], subs: T.subs, tac: T.tac, want: T.wantSubs || [], st: T.st })); }
  get goals() { return this.m.goals; }
  close() {}
}

// Snapshot buffer: adaptive delay, interpolation, brief dead reckoning, and prediction of the local player.
export class RemoteSession {
  constructor(cfg, me, send) { this.cfg = cfg; this.me = me; this.send = send; this.buf = []; this.off = []; this.delay = .1; this.ev = []; this.q = 0; this.goals = []; this.input = null; this.meta_ = cfg.teams.map((id, t) => { const d = teamById(id); return { formation: d.formation, slots: d.players.slice(0, 11).map(p => p.id), gone: [], subs: 5, tac: { ment: 0, line: .5, width: .5, press: .5 }, want: [], st: null }; }); this.pred = null; this.pw = 0; this.bo = [0, 0]; this.rtt = .08; this.cmds = []; this.cseq = Math.floor((Date.now() - 1.7e12) / 50); this.lastPush = 0; this.jit = 0; }
  push(arr, events, meta, now = performance.now() / 1000) {
    const v = unpack(arr); if (!v) return false; const last = this.buf[this.buf.length - 1]; if (last && v.tick <= last.tick) { this.lastPush = now; return true; } this.buf.push(v); if (this.buf.length > 40) this.buf.shift();
    const o = now - v.t; this.off.push(o); if (this.off.length > 50) this.off.shift(); const min = Math.min(...this.off), j = o - min; this.jit += (j - this.jit) * .06; const gap = this.lastPush ? now - this.lastPush : .04; this.gap = (this.gap || .04) + (Math.min(gap, .3) - (this.gap || .04)) * .05; this.lastPush = now; const want = clamp(this.gap * 1.6 + this.jit * 2.2, .045, .3); this.delay += (want - this.delay) * (want > this.delay ? .2 : .02);
    for (const e of Array.isArray(events) ? events : []) if (e && e.q > this.q && typeof e.type === 'string') { this.q = e.q; this.ev.push(e); if (e.type === 'goal') this.goals.push({ t: e.t, n: String(e.n).split('. ').pop(), m: e.min, og: e.og, as: e.as }); }
    if (Array.isArray(meta)) meta.forEach((m, t) => { if (m && FORMATIONS[m.formation]) this.meta_[t] = m; }); return true;
  }
  advance(dt) { this.dt = dt; }
  view(now = performance.now() / 1000) {
    const B = this.buf; if (!B.length) return null; const T = now - Math.min(...this.off) - this.delay; let v; const last = B[B.length - 1];
    if (T >= last.t) { const x = Math.min(T - last.t, .1); v = { ...last, b: { ...last.b }, P: last.P }; if (last.phase === PHASE.PLAY && x > 0) v = { ...v, P: last.P.map(p => ({ ...p, x: p.x + p.vx * x, z: p.z + p.vz * x })) }; } else { let i = B.length - 2; while (i > 0 && B[i].t > T) i--; const a = B[Math.max(0, i)], b = B[i + 1] || a; v = mix(a, b, clamp((T - a.t) / ((b.t - a.t) || 1), 0, 1)); }
    return this.predict(v, last, this.dt || .016);
  }
  predict(v, last, dt) {
    const t = this.me, i = t * 11 + last.active[t], q = v.P[i], s = last.P[i], I = this.input, ok = I && last.phase === PHASE.PLAY && !s.act && !s.off && last.recv !== i && Math.hypot(I.mx, I.mz) > .12;
    if (!this.pred || this.pred.i !== i) { this.pred = { i, x: q.x, z: q.z, vx: q.vx, vz: q.vz, f: q.f }; this.pw = 0; } const p = this.pred;
    if (ok) { const d = teamById(this.cfg.teams[t]).players[s.rid], top = topSpeed(d.pac, s.stam), own = last.owner === i, m = Math.hypot(I.mx, I.mz); moveStep(p, I.mx / m, I.mz / m, top * (I.sprint && s.wind > .04 ? 1 : .66) * Math.min(1, m) * (own ? .885 + d.dri * .0008 : 1), dt); const lead = this.rtt * .5 + this.delay * .3, ex = s.x + s.vx * lead - p.x, ez = s.z + s.vz * lead - p.z, e = Math.hypot(ex, ez), k = e > 3.5 ? 1 : Math.min(1, (e > 1.2 ? 9 : 3.5) * dt); p.x += ex * k; p.z += ez * k; } else { p.x += (q.x - p.x) * Math.min(1, 10 * dt); p.z += (q.z - p.z) * Math.min(1, 10 * dt); p.vx = q.vx; p.vz = q.vz; }
    this.pw = clamp(this.pw + (ok ? dt * 6 : -dt * 5), 0, 1); const dx = (p.x - q.x) * this.pw, dz = (p.z - q.z) * this.pw, own = v.owner === i, k = Math.min(1, dt * (own ? 14 : 7)); this.bo[0] += ((own ? dx : 0) - this.bo[0]) * k; this.bo[1] += ((own ? dz : 0) - this.bo[1]) * k;
    const P = v.P.slice(); P[i] = { ...q, x: q.x + dx, z: q.z + dz, vx: ok ? p.vx : q.vx, vz: ok ? p.vz : q.vz }; return { ...v, P, b: { ...v.b, x: v.b.x + this.bo[0], z: v.b.z + this.bo[1] } };
  }
  setInput(t, i) { this.input = i; this.send({ ...i, cmds: this.cmds }); }
  command(t, c) { this.cmds.push([++this.cseq, c]); if (this.cmds.length > 6) this.cmds.shift(); if (c.k === 'form') this.meta_[this.me].formation = c.v; if (c.k === 'tac') Object.assign(this.meta_[this.me].tac, c); }
  takeEvents() { const e = this.ev; this.ev = []; return e; }
  meta() { return this.meta_; }
  close() {}
}

export function applyRemote(m, t, i, st) {            // host/server side: validate and apply a remote packet
  if (!i || typeof i !== 'object') return; m.setInput(t, { mx: clamp(+i.mx || 0, -1, 1), mz: clamp(+i.mz || 0, -1, 1), sprint: i.sprint, press: i.press, acts: Array.isArray(i.acts) ? i.acts.slice(-6) : [] });
  if (Array.isArray(i.cmds)) for (const c of i.cmds.slice(-6)) if (Array.isArray(c) && c[0] > (st.cseq || 0) && c[1] && typeof c[1] === 'object') { st.cseq = c[0]; m.command(t, c[1]); }
}
export const metaOf = m => m.T.map(T => ({ formation: T.formation, slots: T.slots, gone: [...T.gone], subs: T.subs, tac: T.tac, want: T.wantSubs || [], st: Object.fromEntries(Object.entries(T.st).map(([k, v]) => [k, +v.toFixed(1)])) }));
