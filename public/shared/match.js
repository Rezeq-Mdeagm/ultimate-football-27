// The match: rules, restarts, ball contact, player motion. Fixed-step and renderer-free, so the same
// code runs in the browser (solo, local), in a host browser (page rooms) and on the dedicated server.
import { HL, HW, GOAL_HW, GOAL_H, BOX_D, BOX_HW, SIX_D, SIX_HW, SPOT, CIRCLE_R, BALL_R, ACT, ACT_DUR, PHASE, DIFFICULTY, clamp, lerp, hyp, wrap, Rng } from './constants.js';
import { newBall, stepBall, predict, SURFACE, groundVelocity, loftVelocity, shotVelocity } from './ball.js';
import { FORMATIONS, LINE, STYLE_TACTICS, pickKits, teamById } from './teams.js';
import { teamThink, keeperThink, aiSetPiece, aiSubs, adaptTactics, safety } from './ai.js';

const A = ACT, P = PHASE;
const KICKS = { p: 1, t: 1, l: 1, s: 1 };

// Shared with the online client for local prediction, so it must stay a pure function of its inputs.
export function moveStep(p, mx, mz, speed, dt, grip = 1) {
  const s = hyp(p.vx, p.vz), tx = mx * speed, tz = mz * speed, dx = tx - p.vx, dz = tz - p.vz, d = hyp(dx, dz);
  const braking = tx * p.vx + tz * p.vz < s * s * .7, a = (braking ? 13 : 9.5 - s * .55) * grip * dt;
  if (d > a) { p.vx += dx / d * a; p.vz += dz / d * a; } else { p.vx = tx; p.vz = tz; }
  p.x += p.vx * dt; p.z += p.vz * dt;
}
export const topSpeed = (pac, stam, boost = 1) => (6.2 + pac * .032) * (.84 + .16 * stam) * boost;

export class Match {
  constructor(o) {
    this.o = o; this.rng = new Rng(o.seed ?? 1); this.surf = SURFACE[o.weather] || SURFACE.clear; this.grip = o.weather === 'snow' ? .8 : o.weather === 'rain' ? .9 : 1;
    const data = o.teams.map(t => typeof t === 'string' ? teamById(t) : t), kits = o.kits || pickKits(...data);
    this.T = data.map((d, t) => {
      const formation = o.formations?.[t] || d.formation;
      return { t, data: d, kit: kits[t], formation, slots: d.players.slice(0, 11).map(p => p.id), gone: new Set(), subs: 5, human: !!o.humans?.[t],
        tac: { ...STYLE_TACTICS[d.style], ...(o.tactics?.[t] || {}) }, adj: { shift: 0, line: 0, press: 0 }, seen: { l: 0, c: 0, r: 0, thr: 0, long: 0, shots: 0 },
        diff: DIFFICULTY[o.humans?.[t] ? 2 : Array.isArray(o.difficulty) ? o.difficulty[t] : (o.difficulty ?? 2)], input: { mx: 0, mz: 0, sprint: 0 }, lastSeq: 0, active: 9, buf: null, swT: 0, queue: [],
        st: { shots: 0, on: 0, poss: 0, pass: 0, passOk: 0, fouls: 0, corners: 0, yel: 0, red: 0, off: 0, saves: 0, xg: 0, tackles: 0 } };
    });
    this.P = []; for (let t = 0; t < 2; t++) for (let s = 0; s < 11; s++) this.P.push(this.makePlayer(t, s));
    this.ball = newBall(); this.owner = -1; this.held = false; this.score = [0, 0]; this.dir = [1, -1]; this.half = 1;
    this.clock = 0; this.rate = 2700 / ((o.halfMin || 4) * 60); this.added = 0; this.stop = 0; this.tick = 0; this.time = 0;
    this.events = []; this.evSeq = 0; this.goals = []; this.lastT = 0; this.lastP = -1; this.lastKick = null; this.offs = null; this.recv = null; this.shot = null; this.pred = predict(this.ball, 1, this.surf); this.best = [null, null];
    this.phase = P.INTRO; this.phT = 0; this.phD = o.skipIntro ? 0 : 14; this.sp = null; this.next = null; this.firstKick = this.rng.chance(.5) ? 0 : 1;
    this.lineup();
  }
  makePlayer(t, s) {
    const T = this.T[t], f = FORMATIONS[T.formation][s], d = T.data.players[T.slots[s]];
    return { i: t * 11 + s, t, s, rid: T.slots[s], d, role: f[0], line: LINE[f[0]], ax: f[1], az: f[2], x: 0, y: 0, z: 0, vx: 0, vz: 0, f: 0, act: 0, actT: 0, adir: 0, ay: 0, stam: 1, wind: 1, yc: 0, off: false, cd: 0, think: 0, tx: 0, tz: 0, spd: .6, look: null, run: 0, stun: 0, plan: null, dodge: 0, touch: 0, pend: null, seenT: 0 };
  }
  lineup() { for (const p of this.P) { p.x = (p.t ? 1 : -1) * (2.2 + p.s * 1.05); p.z = 4; p.f = Math.PI / 2; p.act = 0; } this.ball.x = 0; this.ball.z = 6; }

  ev(type, d = {}) { this.events.push({ q: ++this.evSeq, type, m: Math.floor(this.clock / 60) + 1, ...d }); if (this.events.length > 60) this.events.shift(); }
  team(t) { return this.P.slice(t * 11, t * 11 + 11); }
  on(t) { return this.team(t).filter(p => !p.off); }
  gk(t) { return this.P[t * 11]; }
  nearOpp(p, x = p.x, z = p.z) { let b = 99, q = null; for (const o of this.P) if (o.t !== p.t && !o.off && o.act !== A.FALL) { const d = hyp(o.x - x, o.z - z); if (d < b) { b = d; q = o; } } return { d: b, p: q }; }
  // Offside line for attackers of team t, in t's own forward direction.
  offLine(t) { const d = this.dir[t], xs = this.on(1 - t).map(p => p.x * d).sort((a, b) => b - a); return Math.max(xs[1] ?? 0, this.ball.x * d, 0); }
  inBox(x, z, t) { return Math.abs(z) < BOX_HW && x * -this.dir[t] > HL - BOX_D && Math.abs(x) <= HL; }       // team t's own box

  // ---- input -------------------------------------------------------------
  setInput(t, inp) {
    const T = this.T[t]; if (!T.human || !inp) return;
    let mx = +inp.mx || 0, mz = +inp.mz || 0; const l = hyp(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    T.input = { mx, mz, sprint: inp.sprint ? 1 : 0, press: inp.press ? 1 : 0 };
    for (const a of inp.acts || []) if (Array.isArray(a) && a[0] > T.lastSeq) { T.lastSeq = a[0]; T.queue.push(a); }
  }
  command(t, c) {                                   // tactics, substitutions, skip
    const T = this.T[t]; if (!c) return;
    if (c.k === 'tac') for (const k of ['ment', 'line', 'width', 'press']) { if (typeof c[k] === 'number') T.tac[k] = clamp(c[k], k === 'ment' ? -2 : 0, k === 'ment' ? 2 : 1); }
    if (c.k === 'form' && FORMATIONS[c.v]) this.setFormation(t, c.v);
    if (c.k === 'sub') { T.wantSubs = (T.wantSubs || []).filter(s => s[0] !== c.slot && s[1] !== c.rid); if (T.subs - T.wantSubs.length > 0 && c.slot >= 0 && c.slot < 11) T.wantSubs.push([c.slot, c.rid]); }
    if (c.k === 'skip' && [P.INTRO, P.HALF, P.GOAL].includes(this.phase)) this.phT = this.phD;
  }
  setFormation(t, f) { this.T[t].formation = f; for (const p of this.team(t)) { const s = FORMATIONS[f][p.s]; p.role = s[0]; p.line = LINE[s[0]]; p.ax = s[1]; p.az = s[2]; } }
  substitute(t, slot, rid) {
    const T = this.T[t], p = this.P[t * 11 + slot], d = T.data.players[rid];
    if (!d || T.subs < 1 || p.off || T.slots.includes(rid) || T.gone.has(rid)) return false;
    T.gone.add(p.rid); T.subs--; T.slots[slot] = rid; this.ev('sub', { t, out: p.d.name, in: d.name });
    p.rid = rid; p.d = d; p.stam = 1; p.wind = 1; p.yc = 0; return true;
  }
  doSubs() { for (const T of this.T) { if (!T.human) aiSubs(this, T.t); for (const [s, r] of T.wantSubs || []) this.substitute(T.t, s, r); T.wantSubs = []; } }

  // ---- main step ---------------------------------------------------------
  step(dt) {
    this.tick++; this.time += dt; this.phT += dt;
    const ph = this.phase;
    if (ph === P.FULL) return this.idle(dt);
    if (ph === P.INTRO) { if (this.phT >= this.phD) this.setup('kickoff', this.firstKick, 0, 0); return; }
    if (ph === P.HALF) { this.idle(dt); if (this.phT >= this.phD) { this.half = 2; this.dir = [-1, 1]; this.clock = 2700; this.stop = 0; this.added = 0; for (const p of this.P) p.stam = Math.min(1, p.stam + .1); this.doSubs(); this.setup('kickoff', 1 - this.firstKick, 0, 0); } return; }
    if (ph === P.PLAY || ph === P.DEAD || ph === P.SETUP) { this.clock += dt * this.rate * (ph === P.PLAY ? 1 : .55); if (ph === P.PLAY && this.owner >= 0) this.T[this.P[this.owner].t].st.poss += dt; }
    if (this.tick % 6 === 0) this.updatePred();
    this.humans(dt);
    if (ph === P.SETUP) this.stepSetup(dt);
    else {
      for (let t = 0; t < 2; t++) teamThink(this, t, dt);
      for (const p of this.P) if (p.s === 0 && !p.off && ph === P.PLAY) keeperThink(this, p, dt);
    }
    for (const p of this.P) if (!p.off) this.movePlayer(p, dt);
    this.separate();
    if (ph !== P.SETUP) { this.stepBallAndContacts(dt); }
    if (ph === P.PLAY) { this.boundaries(); this.checkHalf(); if (this.tick % 1200 === 0) for (const T of this.T) if (!T.human) adaptTactics(this, T.t); }
    if (this.phase === P.DEAD && this.phT >= this.phD && this.next) { const n = this.next; this.next = null; this.doSubs(); this.setup(n.type, n.t, n.x, n.z); }
    if (this.phase === P.GOAL && this.phT >= this.phD) { this.doSubs(); if (this.timeUp()) this.endHalf(); else this.setup('kickoff', this.next.t, 0, 0); }
  }
  idle(dt) { for (const p of this.P) { p.vx *= .92; p.vz *= .92; p.x += p.vx * dt; p.z += p.vz * dt; p.actT += dt; } }
  updatePred() {
    this.pred = predict(this.ball, 3.2, this.surf); this.best = [null, null];
    for (const p of this.P) {
      if (p.off || p.act === A.FALL || p.act === A.SLIDE) { p.eta = 99; continue; }
      const v = topSpeed(p.d.pac, p.stam) * .93; p.eta = 99;
      for (const q of this.pred) { if (q.y > 2.1) continue; const d = hyp(q.x - p.x, q.z - p.z) - .7; if (d <= v * Math.max(0, q.t - .12)) { p.eta = q.t; p.ex = q.x; p.ez = q.z; break; } }
      if (p.eta === 99) { const q = this.pred[this.pred.length - 1]; p.eta = 3.2 + hyp(q.x - p.x, q.z - p.z) / v; p.ex = q.x; p.ez = q.z; }
      if (p.s && (!this.best[p.t] || p.eta < this.best[p.t].eta)) this.best[p.t] = p;
    }
  }

  // ---- human control -----------------------------------------------------
  humans(dt) {
    for (const T of this.T) {
      if (!T.human) { T.queue.length = 0; continue; }
      T.swT -= dt; const own = this.owner >= 0 ? this.P[this.owner] : null;
      let ap = this.P[T.t * 11 + T.active];
      if (this.phase === P.SETUP) { if (this.sp.t0 === T.t) T.active = this.sp.taker % 11; }
      else if (own && own.t === T.t) T.active = own.s;
      else if (this.recv && this.recv.t === T.t) T.active = this.recv.p % 11;
      else if (this.best[T.t] && T.swT <= 0 && ap.eta - this.best[T.t].eta > (own ? 1.5 : .7)) { T.active = this.best[T.t].s; T.swT = 1; }
      if (this.P[T.t * 11 + T.active].off) T.active = this.on(T.t)[1].s;
      ap = this.P[T.t * 11 + T.active];
      while (T.queue.length) {
        const [, type, pw = .4, fin = 0, mx = 0, mz = 0] = T.queue.shift(), a = { type, pw: clamp(+pw || 0, 0, 1), fin: !!fin, mx: +mx || 0, mz: +mz || 0, t: this.time };
        if (this.phase === P.SETUP) { if (this.sp.t0 === T.t && KICKS[type] && !this.sp.go && this.sp.ready) this.sp.go = a; continue; }
        if (this.phase !== P.PLAY) continue;
        if (type === 'w') this.switchPlayer(T);
        else if (KICKS[type]) { if (this.owner === ap.i) this.humanKick(ap, a); else if (!own || own.t === T.t) T.buf = a; }
        else if (type === 'k') this.startTackle(ap); else if (type === 'd') this.startSlide(ap, a.mx, a.mz);
        else if (type === 'x' && this.owner === ap.i) this.skill(ap, a.mx, a.mz);
        ap = this.P[T.t * 11 + T.active];
      }
      if (T.buf && this.time - T.buf.t > 1) T.buf = null;
    }
  }
  switchPlayer(T) {
    const b = this.pred[Math.min(5, this.pred.length - 1)], g = -HL * this.dir[T.t];
    const c = this.on(T.t).filter(p => p.s && p.s !== T.active).sort((a, q) => (hyp(a.x - b.x, a.z - b.z) + hyp(a.x - g, a.z) * .12) - (hyp(q.x - b.x, q.z - b.z) + hyp(q.x - g, q.z) * .12));
    if (c[0]) { T.active = c[0].s; T.swT = 2.5; }
  }
  humanKick(p, a) {
    const dx = a.mx || a.mz ? a.mx : Math.cos(p.f), dz = a.mx || a.mz ? a.mz : Math.sin(p.f), ang = Math.atan2(dz, dx);
    if (a.type === 's') {
      const g = HL * this.dir[p.t]; let z = Math.abs(a.mz) > .25 ? Math.sign(a.mz) * lerp(2.2, 3.35, clamp((Math.abs(a.mz) - .25) / .6, 0, 1)) : clamp(-p.z * .12, -2, 2);
      return this.queueKick(p, { k: 'shot', gx: g, z, y: a.fin ? .5 + a.pw * 2 : .25 + a.pw ** 1.8 * 2.55, pw: a.pw, fin: a.fin });
    }
    if (a.type === 'l') {
      const d = this.dir[p.t];
      if (p.x * d > 24 && Math.abs(p.z) > 14) return this.queueKick(p, this.crossPlan(p, a.pw));
      const want = 14 + a.pw * 42, r = this.pickReceiver(p, ang, want, .7);
      if (r) { const k = clamp(want, 14, 60), D = hyp(r.x - p.x, r.z - p.z), T = 1 + D * .025; return this.queueKick(p, { k: 'loft', x: r.x + r.vx * T, z: r.z + r.vz * T, to: r.i, el: .62 }); }
      return this.queueKick(p, { k: 'loft', x: p.x + dx * want, z: p.z + dz * want, el: .62 });
    }
    const want = 7 + a.pw * 34, r = this.pickReceiver(p, ang, want, a.type === 't' ? .75 : .85);
    if (!r) return this.queueKick(p, { k: a.type === 't' ? 'through' : 'pass', x: p.x + dx * want, z: p.z + dz * want });
    if (a.type === 't') { const L = 6 + a.pw * 12, h = this.dir[p.t], bx = lerp(h, dx, .35), bz = dz * .35, n = hyp(bx, bz) || 1; return this.queueKick(p, { k: 'through', x: r.x + bx / n * L + r.vx * .5, z: r.z + bz / n * L + r.vz * .4, to: r.i }); }
    this.queueKick(p, this.passPlan(p, r));
  }
  pickReceiver(p, ang, want, cone) {
    let b = null, bs = 1e9;
    for (const r of this.on(p.t)) { if (r === p) continue; const dx = r.x - p.x, dz = r.z - p.z, d = hyp(dx, dz), da = Math.abs(wrap(Math.atan2(dz, dx) - ang)); if (da > cone || d < 3) continue; const s = da * 22 + Math.abs(d - want) * .55 + (r.s ? 0 : 12); if (s < bs) { bs = s; b = r; } }
    return b;
  }
  passPlan(p, r) { const D = hyp(r.x - p.x, r.z - p.z), T = D / (12 + D * .16); return { k: 'pass', x: r.x + r.vx * T * .9, z: r.z + r.vz * T * .9, to: r.i }; }
  crossPlan(p, pw) {
    const d = this.dir[p.t]; let b = null, bs = -1e9;
    for (const r of this.on(p.t)) if (r !== p && r.s && r.x * d > 34 && Math.abs(r.z) < 14) { const s = this.nearOpp(r).d + r.d.phy * .03 + (Math.sign(r.z) !== Math.sign(p.z) ? pw * 3 : (1 - pw) * 3); if (s > bs) { bs = s; b = r; } }
    const z = b ? b.z + b.vz * 1.1 : -Math.sign(p.z) * lerp(-3, 6, pw), x = b ? clamp((b.x + b.vx * 1.1) * d, 38, 48) * d : (HL - 8) * d;
    return { k: 'cross', x, z, to: b?.i, el: lerp(.36, .6, pw) };
  }

  // ---- kicks -------------------------------------------------------------
  queueKick(p, plan) { if (p.pend || p.act === A.FALL) return; const shot = plan.k === 'shot'; this.setAct(p, shot || plan.k === 'loft' || plan.k === 'cross' ? A.KICK : A.PASS); p.pend = { plan, t: shot ? .15 : .1 }; const tx = plan.gx ?? plan.x; p.want = Math.atan2(plan.z - p.z, tx - p.x); }
  setAct(p, a, dir = 0, ay = 0) { p.act = a; p.actT = 0; p.adir = dir; p.ay = ay; }
  strike(p, plan, o = {}) {
    const b = this.ball, T = this.T[p.t], d = p.d, near = this.nearOpp(p).d, press = clamp((2.6 - near) / 2.6, 0, 1), g = this.rng;
    const err = (T.human ? 1 : T.diff.err) * (1 + press * .7) * (1.25 - .25 * p.stam) * (o.err || 1);
    const zero = { x: 0, y: 0, z: 0 }; let v, sp = zero;
    if (plan.k === 'shot') {
      const D = hyp(plan.gx - b.x, plan.z - b.z), q = 1 - d.sho / 100, sx = Math.sign(plan.gx);
      const speed = (plan.fin ? 20 + plan.pw * 5 : 18 + plan.pw * 15) * (.86 + d.sho * .0016) * (o.pow || 1);
      const sg = (.034 + q * .11) * err * (plan.fin ? .82 : .8 + plan.pw * .45) * D;
      const z = plan.z + g.gauss() * sg, y = Math.max(.12, plan.y + g.gauss() * sg * .55 + (plan.pw > .9 ? (plan.pw - .9) * 9 : 0));
      sp = plan.fin ? { x: 0, y: (plan.z > b.z ? -1 : 1) * sx * -48 * (.6 + d.sho / 250), z: sx * 10 } : { x: 0, y: g.gauss() * 7, z: sx * (14 - plan.pw * 20) };
      v = shotVelocity(b, plan.gx, y, z, speed, sp, this.surf);
      const on = Math.abs(z) < GOAL_HW && y < GOAL_H, xg = this.xg(p.t, b.x, b.z) * (o.head ? .5 : 1);
      T.st.shots++; T.st.xg += o.pen ? .78 : xg; if (on) T.st.on++; T.seen.shots++;
      this.shot = { p: p.i, t: p.t, on, at: this.time, D }; this.ev('shot', { t: p.t, p: p.i, n: d.last, D: Math.round(D), pw: plan.pw, fin: plan.fin ? 1 : 0, head: o.head ? 1 : 0 });
    } else if (plan.k === 'pass' || plan.k === 'through') {
      const D = hyp(plan.x - b.x, plan.z - b.z), s = (.02 + (1 - d.pas / 100) * .15) * err, a = g.gauss() * s, c = Math.cos(a), n = Math.sin(a), dx = plan.x - b.x, dz = plan.z - b.z;
      const l = 1 + g.gauss() * s * 1.2; v = groundVelocity(b, b.x + (dx * c - dz * n) * l, b.z + (dx * n + dz * c) * l, plan.k === 'through' ? 5.5 : 7.5 + Math.min(4, D * .14), this.surf);
      this.shot = null;
    } else {
      const D = hyp(plan.x - b.x, plan.z - b.z), s = (.02 + (1 - d.pas / 100) * .11) * err * D * .8;
      if (plan.k === 'cross') sp = { x: 0, y: (b.z > 0 ? 1 : -1) * this.dir[p.t] * 22, z: 0 };
      v = loftVelocity(b, plan.x + g.gauss() * s, plan.z + g.gauss() * s, plan.el || .6, this.surf, plan.k === 'cross' ? 1.7 : BALL_R, sp); this.shot = null;
    }
    b.vx = v.vx; b.vy = v.vy; b.vz = v.vz; b.wx = sp.x; b.wy = sp.y; b.wz = sp.z; b.inGoal = 0;
    this.launch(p, plan, v.v, o);
  }
  launch(p, plan, speed, o = {}) {
    this.owner = -1; this.held = false; p.cd = .5; p.plan = null; p.pend = null;
    const d = this.dir[p.t], line = this.offLine(p.t);
    this.offs = o.noOff ? null : { t: p.t, set: this.on(p.t).filter(r => r !== p && r.x * d > line + .15 && r.x * d > 0).map(r => r.i) };
    const T = this.T[p.t]; this.prevKick = this.lastKick && this.lastKick.t === p.t ? this.lastKick : null;
    this.lastKick = { p: p.i, t: p.t, k: plan.k, at: this.time, x: this.ball.x, z: this.ball.z };
    if (plan.k !== 'shot') { T.st.pass++; T.pend = true; if (plan.k === 'through') T.seen.thr++; if (plan.k === 'loft') T.seen.long++; } else T.pend = false;
    T.inKick = [T.input.mx, T.input.mz]; this.lastT = p.t; this.lastP = p.i; this.recv = plan.to != null ? { p: plan.to, t: p.t, x: plan.x, z: plan.z, at: this.time } : null;
    this.ev('kick', { t: p.t, s: Math.round(speed), k: plan.k }); this.updatePred();
    for (const g of [this.gk(0), this.gk(1)]) { g.seenT = 0; g.err = this.rng.gauss(); }
  }
  xg(t, x, z) {
    const gx = HL * this.dir[t], D = hyp(gx - x, z), a = Math.abs(wrap(Math.atan2(GOAL_HW - z, Math.abs(gx - x)) - Math.atan2(-GOAL_HW - z, Math.abs(gx - x))));
    return .82 / (1 + Math.exp(-(.35 - .135 * D + 1.35 * a)));
  }

  // ---- defending actions -------------------------------------------------
  startTackle(p) { if (p.act && p.act !== A.PASS || p.stun > 0) return; this.setAct(p, A.TACKLE); p.hit = false; }
  startSlide(p, mx, mz) { if (p.act || p.stun > 0) return; if (mx || mz) p.f = Math.atan2(mz, mx); const s = clamp(hyp(p.vx, p.vz) + 2.2, 5.5, 9); p.vx = Math.cos(p.f) * s; p.vz = Math.sin(p.f) * s; this.setAct(p, A.SLIDE); p.hit = false; }
  skill(p, mx, mz) { if (p.act || p.wind < .12) return; const a = mx || mz ? Math.atan2(mz, mx) : p.f, side = Math.sign(wrap(a - p.f)) || 1; this.setAct(p, A.SKILL, side); p.dodge = .55; p.wind -= .1; const s = 4 + p.d.dri * .035; p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; this.ev('skill', { t: p.t, n: p.d.last }); }
  resolveTackle(p) {
    if (p.hit) return; const slide = p.act === A.SLIDE, t = p.actT; if (slide ? t < .05 || t > .62 : t < .08 || t > .28) return;
    const b = this.ball, fx = Math.cos(p.f), fz = Math.sin(p.f), reach = slide ? .9 : .5, hx = p.x + fx * reach, hz = p.z + fz * reach;
    const db = hyp(b.x - hx, b.z - hz), own = this.owner >= 0 ? this.P[this.owner] : null, g = this.rng, T = this.T[p.t];
    if (own && own.t === p.t) return;
    if (this.held) return;
    if (db < (slide ? .85 : .8) && b.y < .8) {
      p.hit = true;
      if (!own) { this.touch(p); b.vx = fx * 7 + g.gauss(); b.vz = fz * 7 + g.gauss(); b.vy = slide ? 1 : 0; p.cd = .3; this.recv = null; return; }
      const behind = Math.cos(p.f - own.f) > .55, q = T.human ? 1 : .62 + .38 * T.diff.tackle;
      const win = clamp((.62 + (p.d.def - own.d.dri) * .007 + (slide ? .08 : 0) - (behind ? .22 : 0) - (own.dodge > 0 ? .34 : 0)) * q, .08, .93);
      if (g.chance(win)) {
        this.touch(p); T.st.tackles++; own.cd = .55; this.owner = -1; own.pend = null; this.ev('tackle', { t: p.t, n: p.d.last, slide: slide ? 1 : 0 });
        const a = p.f + g.gauss() * .8, s = slide ? 7 : g.range(2.5, 8); b.vx = Math.cos(a) * s; b.vz = Math.sin(a) * s; this.updatePred();
        if (slide) { this.setAct(own, A.STUMBLE); } else own.stun = .35; return;
      }
      p.stun = slide ? 0 : .3; const dirty = (slide ? .5 : .16) + (behind ? .3 : 0);
      if (g.chance(dirty)) this.foul(p, own, slide, behind); return;
    }
    if (own && hyp(own.x - hx, own.z - hz) < (slide ? .7 : .4)) { p.hit = true; if (g.chance(slide ? .8 : .3)) this.foul(p, own, slide, Math.cos(p.f - own.f) > .55); }
  }
  foul(p, v, slide, behind) {
    const T = this.T[p.t], g = this.rng, gx = -HL * this.dir[p.t]; v.pend = null; this.setAct(v, A.FALL); v.vx *= .5; v.vz *= .5; T.st.fouls++;
    const ahead = this.on(p.t).filter(o => o.s && o !== p && Math.abs(gx - o.x) < Math.abs(gx - v.x)).length, dogso = ahead === 0 && hyp(gx - v.x, v.z) < 32;
    let card = 0; const y = (slide ? .3 : .07) + (behind ? .28 : 0); if (g.chance(y)) card = 1; if (slide && behind && g.chance(.12)) card = 2; if (dogso) card = Math.max(card, this.inBox(v.x, v.z, p.t) ? 1 : 2);
    const pen = this.inBox(v.x, v.z, p.t), x = v.x, z = v.z; this.ev('whistle'); this.ev('foul', { t: p.t, n: p.d.last, v: v.d.last, pen: pen ? 1 : 0 }); this.stop += 20;
    if (card) this.card(p, card);
    this.dead(pen ? 'penalty' : 'freekick', 1 - p.t, pen ? gx - Math.sign(gx) * SPOT : clamp(x, -HL + 1, HL - 1), pen ? 0 : clamp(z, -HW + .6, HW - .6), 2.6);
  }
  card(p, c) {
    if (p.off) return; const T = this.T[p.t]; if (c === 1) { p.yc++; T.st.yel++; this.ev('yellow', { t: p.t, n: p.d.name, p: p.i }); if (p.yc > 1) c = 2; }
    if (c === 2 && this.on(p.t).length > 7) { T.st.red++; p.off = true; this.ev('red', { t: p.t, n: p.d.name, p: p.i, second: p.yc > 1 ? 1 : 0 }); p.leave = true; if (p.s === 0) { const s = this.on(p.t).find(o => o.s); if (s) p.off = false; } if (T.active === p.s) T.active = this.on(p.t)[1].s; }
    this.stop += 25;
  }

  // ---- ball ownership and contact ---------------------------------------
  touch(p) { this.lastT = p.t; this.lastP = p.i; this.shotTouched = true; }
  gain(p, held = false) {
    if (this.offs && this.offs.t === p.t && this.offs.set.includes(p.i)) return this.offside(p);
    if (this.lastKick && this.lastKick.t === p.t && this.T[p.t].pend && this.lastKick.p !== p.i) this.T[p.t].st.passOk++;
    this.T[0].pend = this.T[1].pend = false; if (this.lastT !== p.t || !this.lastKick || this.lastKick.t !== p.t) this.lastKick = null;
    const was = this.lastOwnT; this.owner = p.i; this.held = held; this.touch(p); this.offs = null; this.recv = null; p.dodge = Math.max(p.dodge, .18); p.think = this.T[p.t].diff.react * this.rng.range(.6, 1.1); p.since = this.time; this.lastOwnT = p.t;
    if (was !== p.t) this.wonAt = this.time;
    this.ball.inGoal = 0; const T = this.T[p.t];
    if (T.human && T.buf && !held) { const a = T.buf; T.buf = null; T.active = p.s; this.humanKick(p, a); if (p.pend) p.pend.t = .06; }
  }
  offside(p) { this.T[p.t].st.off++; this.ev('whistle'); this.ev('offside', { t: p.t, n: p.d.last }); this.dead('freekick', 1 - p.t, clamp(p.x, -HL + 2, HL - 2), p.z, 2); }

  stepBallAndContacts(dt) {
    const b = this.ball, o = this.owner >= 0 ? this.P[this.owner] : null;
    if (o) {
      if (o.off) { this.owner = -1; return; }
      if (this.held) { b.x = o.x + Math.cos(o.f) * .42; b.z = o.z + Math.sin(o.f) * .42; b.y = 1.12 + o.y; if (o.act === A.DIVE) { b.x = o.x + .1 * Math.cos(o.f); b.z = o.z + o.adir * 1.15; b.y = .28 + o.y; } b.vx = o.vx; b.vz = o.vz; b.vy = 0; b.wx = b.wy = b.wz = 0; }
      else {
        const s = hyp(o.vx, o.vz); o.touch += dt * (1.5 + s * .27) * Math.PI;
        const ah = .42 + s * .05 + (s > 5.5 ? .3 * Math.abs(Math.sin(o.touch)) : .1 * Math.abs(Math.sin(o.touch))), sk = o.act === A.SKILL ? Math.sin(o.actT * 12) * .3 * o.adir : 0;
        const tx = o.x + Math.cos(o.f) * ah - Math.sin(o.f) * sk, tz = o.z + Math.sin(o.f) * ah + Math.cos(o.f) * sk, px = b.x, pz = b.z, k = Math.min(1, 13 * dt);
        b.x += (tx - b.x) * k + o.vx * dt * (1 - k); b.z += (tz - b.z) * k + o.vz * dt * (1 - k); b.y += (BALL_R - b.y) * Math.min(1, 12 * dt);
        b.vx = (b.x - px) / dt; b.vz = (b.z - pz) / dt; b.vy = 0; b.wx = b.vz / BALL_R; b.wz = -b.vx / BALL_R; b.wy = 0;
        if (this.phase === P.PLAY) {
          if (hyp(b.x - o.x, b.z - o.z) > 1.7) { this.owner = -1; b.vx = o.vx; b.vz = o.vz; }
          for (const q of this.P) if (q.t !== o.t && !q.off && !q.act && q.stun <= 0 && o.dodge <= 0) {      // shoulder-to-shoulder pressure
            const dd = hyp(q.x - b.x, q.z - b.z);
            if (dd < .5 && this.rng.chance(dt * .95 * (this.T[q.t].human ? 1 : .5 + this.T[q.t].diff.tackle * .5) * (.4 + q.d.def / 100 + (q.d.phy - o.d.phy) / 150))) { this.owner = -1; o.cd = .4; o.pend = null; const a = this.rng.range(0, 6.28); b.vx = o.vx * .4 + Math.cos(a) * 2.5; b.vz = o.vz * .4 + Math.sin(a) * 2.5; this.touch(q); this.updatePred(); break; }
          }
        }
      }
      const pk = o.pend; if (pk && this.phase === P.PLAY) { pk.t -= dt; if (pk.t <= 0 && this.owner === o.i) this.strike(o, pk.plan); }
      return;
    }
    const hit = b.hit; stepBall(b, dt, this.surf);
    if (b.hit > 2 && !hit) { if (this.phase === P.PLAY) this.ev('post', { s: Math.round(b.hit) }); this.offs = null; } if (b.hit) b.hit = Math.max(0, b.hit - dt * 60);
    if (this.phase !== P.PLAY || b.inGoal) return;
    const sp = hyp(b.vx, b.vy, b.vz), c = [];
    for (const p of this.P) {
      if (p.off || p.cd > 0 || p.act === A.FALL || p.act === A.DIVE || p.stun > 0) continue;
      const d = hyp(b.x - p.x, b.z - p.z); if (d < 1.5) c.push([d + this.rng.next() * .3 - p.d.phy * .002 - (this.recv?.p === p.i ? .3 + (this.lastKick?.k === 'cross' ? .25 : 0) : 0), d, p]);
    }
    c.sort((a, q) => a[0] - q[0]);
    for (const [, d, p] of c) if (this.contact(p, d, sp)) break;
  }
  contact(p, d, sp) {
    const b = this.ball, T = this.T[p.t], g = this.rng, gkBox = p.s === 0 && this.inBox(p.x, p.z, p.t);
    if (gkBox && d < 1.05 && b.y < 2.7 && !(this.lastKick && this.lastKick.t === p.t && this.lastKick.k !== 'shot' && this.lastT === p.t && b.y < .6)) return this.keeperTouch(p, sp, false);
    if (b.y > 1.25 && b.y < 2.75 && d < 1) {                          // aerial
      if (p.act && p.act !== A.HEADER) return false;
      const wantH = T.human && T.active === p.s ? T.buf : null;
      if (this.offs && this.offs.t === p.t && this.offs.set.includes(p.i)) { this.offside(p); return true; }
      const calm = !wantH && b.y < 2 && this.nearOpp(p).d > 2.2 && !(Math.abs(HL * this.dir[p.t] - p.x) < 14 && Math.abs(p.z) < 12);
      if (calm && sp < 24) { if (g.chance(.85)) { b.y = Math.min(b.y, 1.1); this.gain(p); } else { this.touch(p); b.vx *= .25; b.vz *= .25; b.vy = 1; p.cd = .3; } return true; }     // chest or cushion
      return this.header(p, wantH), true;
    }
    if (b.y > 1.25) return false;
    const mine = this.recv && this.recv.p === p.i, lim = mine ? 24 : 9 + p.d.dri * .06 + p.d.def * .03, r = mine ? 1 : .72;
    const rel = hyp(b.vx - p.vx, b.vz - p.vz);
    if (d < r && rel < lim) {
      if (p.act && p.act !== A.PASS && p.act !== A.KICK) return false;
      const buf = T.human && T.buf && T.active === p.s;
      const slip = clamp((rel - 11) * .025 + (1 - p.d.dri / 100) * .1 + (b.y > .5 ? .08 : 0), 0, .5) * (mine ? .6 : 1.2);
      if (!buf && g.chance(slip)) { if (this.offs?.t === p.t && this.offs.set.includes(p.i)) { this.offside(p); return true; } this.touch(p); p.cd = .22; const a = Math.atan2(b.vz, b.vx) + g.gauss() * .6; b.vx = Math.cos(a) * rel * .3 + p.vx * .5; b.vz = Math.sin(a) * rel * .3 + p.vz * .5; b.vy = 1; this.offs = null; if (!mine) this.recv = null; this.updatePred(); return true; }
      this.gain(p); return true;
    }
    if (d < .4 && this.time - (this.lastKick?.at ?? -9) > .06) {        // block
      this.touch(p); const nx = (b.x - p.x) / (d || 1), nz = (b.z - p.z) / (d || 1), vn = b.vx * nx + b.vz * nz;
      if (vn < 0) { b.vx -= 1.4 * vn * nx; b.vz -= 1.4 * vn * nz; } b.vx = b.vx * .5 + g.gauss() * 2; b.vz = b.vz * .5 + g.gauss() * 3; b.vy = Math.abs(b.vy) * .3 + g.range(0, 2.5); p.cd = .25; this.recv = null; if (this.offs?.t !== p.t) this.offs = null;
      if (this.shot) this.ev('block', { t: p.t, n: p.d.last }); this.updatePred(); return true;
    }
    return false;
  }
  header(p, h) {
    const b = this.ball, d = this.dir[p.t], g = this.rng; this.setAct(p, A.HEADER, 0, Math.max(0, b.y - p.d.look.h + .05)); p.actT = .28; p.y = p.ay;
    b.y = Math.max(b.y, 1.3); const D = hyp(HL * d - p.x, p.z), attack = p.x * d > 0 && D < 17;
    if (this.T[p.t].human && this.T[p.t].buf) this.T[p.t].buf = null;
    this.touch(p); p.f = Math.atan2(-p.z, HL * d - p.x);
    if (h ? h.type === 's' || (attack && h.type !== 'p') : attack && D < 15) {
      const z = h && Math.abs(h.mz) > .25 ? Math.sign(h.mz) * 3 : g.pick([-1, 1]) * g.range(1.6, 3.2);
      return this.strike(p, { k: 'shot', gx: HL * d, z, y: g.range(.3, 1.9), pw: .15 }, { head: true, err: 1.5, pow: .78 });
    }
    const r = this.pickReceiver(p, h && (h.mx || h.mz) ? Math.atan2(h.mz, h.mx) : d > 0 ? 0 : Math.PI, 11, 1.4), deep = p.x * d < -25;
    const tx = deep ? p.x + d * g.range(14, 22) : r ? r.x : p.x + d * 9, tz = deep ? p.z + g.range(-10, 10) : r ? r.z : p.z + g.range(-6, 6);
    this.strike(p, { k: 'loft', x: tx, z: tz, el: .5, to: deep ? undefined : r?.i }, { err: 1.3 }); if (this.lastKick) this.lastKick.k = 'header'; this.T[p.t].st.pass--; this.T[p.t].pend = false;
  }
  keeperTouch(p, sp, dive) {
    const b = this.ball, g = this.rng, T = this.T[p.t], q = (T.human ? .85 : T.diff.gk) * (.7 + p.d.gk * .0033);
    const shot = this.shot && this.shot.t !== p.t && this.time - this.shot.at < 4; this.touch(p); this.offs = this.offs?.t === p.t ? this.offs : null;
    if (sp > 12 && g.chance((sp - 12) * .012 * (1.6 - q))) { b.vx *= .72; b.vz *= .8; b.vy += g.range(-1, 2); p.cd = .5; if (shot) this.shot.palm = 1; return true; }     // gets a hand to it, not enough
    if (shot && this.shot.on) { T.st.saves++; this.ev('save', { t: p.t, n: p.d.last, dive: dive ? 1 : 0 }); }
    const hold = clamp(1.25 - sp * .036 - (dive ? .16 : 0) + (q - .85), .05, .98);
    this.shot = null; this.recv = null;
    if (g.chance(hold)) { this.gain(p, true); if (!dive) this.setAct(p, A.CATCH); p.hold = 0; p.think = g.range(1.4, 2.6); return true; }
    const side = Math.sign(b.z - p.z) || g.pick([-1, 1]), s = Math.min(11, sp * .42); b.vx = this.dir[p.t] * s * g.range(-.75, .6); b.vz = side * s * g.range(.6, 1.1); b.vy = g.range(1, 4); p.cd = .5; this.ev('parry', { t: p.t, n: p.d.last }); this.updatePred(); return true;
  }

  // ---- movement ----------------------------------------------------------
  movePlayer(p, dt) {
    const T = this.T[p.t], a = p.act; if (p.cd > 0) p.cd -= dt; if (p.stun > 0) p.stun -= dt; if (p.dodge > 0) p.dodge -= dt; p.actT += dt;
    if (a && p.actT > ACT_DUR[a]) { if (a === A.SLIDE || a === A.DIVE) p.stun = .15; p.act = 0; p.y = 0; }
    if (a === A.SLIDE || a === A.TACKLE) this.phase === P.PLAY && this.resolveTackle(p);
    if (a === A.SLIDE || a === A.FALL) { const k = 1 - (a === A.SLIDE ? 1.7 : 3.4) * dt / (this.o.weather === 'rain' ? 1.3 : 1); p.vx *= k; p.vz *= k; p.x += p.vx * dt; p.z += p.vz * dt; return; }
    if (a === A.DIVE) { this.stepDive(p, dt); return; }
    if (a === A.HEADER) { const k = p.actT / ACT_DUR[a]; p.y = Math.max(0, p.ay * 4 * k * (1 - k)); }
    let mx, mz, v; const human = T.human && T.active === p.s && this.phase === P.PLAY, top = topSpeed(p.d.pac, p.stam, T.human ? 1 : T.diff.speed), I = T.input;
    if (human && !(this.held && this.owner === p.i && false)) {
      mx = I.mx; mz = I.mz; let m = hyp(mx, mz);
      const K = T.inKick, same = K && (mx * K[0] + mz * K[1]) > .6 * m * hyp(K[0], K[1]);        // stick still held from the pass: help the receiver meet the ball
      if ((m < .12 || same) && this.recv && this.recv.p === p.i) { mx = p.ex - p.x; mz = p.ez - p.z; m = hyp(mx, mz); if (m > .25) { mx /= m; mz /= m; v = top * .85; } else mx = mz = v = 0; }
      else if (m < .12 && I.press && this.owner >= 0 && this.P[this.owner].t !== p.t) { const o = this.P[this.owner], g = -HL * this.dir[p.t], n = hyp(g - o.x, o.z) || 1, x = o.x + (g - o.x) / n * 1.4 - p.x, z = o.z - o.z / n * 1.4 - p.z; m = hyp(x, z) || 1; mx = x / m; mz = z / m; v = Math.min(top, m * 5); }
      else { v = top * (I.sprint && p.wind > .04 ? 1 : .66); if (m > .12) { mx /= m; mz /= m; v *= Math.min(1, m); } else mx = mz = v = 0; }
      if (this.owner >= 0 && this.P[this.owner].t !== p.t && !I.sprint) p.look = this.ball; else p.look = null;
      if (this.held && this.owner === p.i) v = Math.min(v, 3.2);
    } else {
      const dx = p.tx - p.x, dz = p.tz - p.z, d = hyp(dx, dz); if (d > .12) { mx = dx / d; mz = dz / d; v = Math.min(top * p.spd, d * 3.2); } else mx = mz = v = 0;
    }
    if (this.owner === p.i && !this.held) v *= .885 + p.d.dri * .0008;
    if (a === A.TACKLE || p.stun > 0) v *= .35; if (p.pend) v *= .7; if (a === A.KICK && !p.pend) v *= .75; if (a === A.CATCH || a === A.THROW) v *= .2;
    if (a === A.SKILL) { p.x += p.vx * dt; p.z += p.vz * dt; } else moveStep(p, mx, mz, v, dt, this.grip);
    const s = hyp(p.vx, p.vz);
    let want = p.pend ? p.want : p.look && s < top * .72 ? Math.atan2(p.look.z - p.z, p.look.x - p.x) : s > .5 ? Math.atan2(p.vz, p.vx) : p.face ?? p.f;
    const w = wrap(want - p.f), rate = (p.pend ? 14 : 11 - s * .55) * dt; p.f = wrap(p.f + clamp(w, -rate, rate));
    const load = s / 9; p.stam = Math.max(.25, p.stam - dt * this.rate / 5400 * (.17 + 1.15 * load * load) * (1.35 - p.d.phy * .005)); p.wind = clamp(p.wind + dt * (load > .74 ? -.085 : .075), 0, 1);
    if (p.s && this.phase === P.PLAY) { p.x = clamp(p.x, -HL - 2, HL + 2); p.z = clamp(p.z, -HW - 2.5, HW + 2.5); }
  }
  stepDive(p, dt) {
    const e = p.actT; if (e < .5) { p.x += p.vx * dt; p.z += p.vz * dt; } else { p.vx *= .9; p.vz *= .9; p.x += p.vx * dt; p.z += p.vz * dt; } p.y = p.ay * Math.sin(Math.min(1, e / .55) * Math.PI) * .55;
    if (this.owner >= 0 || p.cd > 0 || e > .8 || this.phase !== P.PLAY) return; const b = this.ball;
    const k = Math.min(1, e / .28), hz = p.z + p.adir * (.55 + 1.15 * k), hy = .5 + p.ay * k * .95, z0 = p.z, t = clamp((b.z - z0) / ((hz - z0) || 1), 0, 1), dy = b.y - lerp(.75, hy, t), dz = b.z - lerp(z0, hz, t), dx = b.x - p.x;
    if (hyp(dx * .8, dy * .8, dz) < .46) this.keeperTouch(p, hyp(b.vx, b.vy, b.vz), true);
  }
  separate() {
    const Q = this.P; for (let i = 0; i < 22; i++) { const a = Q[i]; if (a.off || a.act === A.SLIDE || a.act === A.FALL) continue; for (let j = i + 1; j < 22; j++) { const b = Q[j]; if (b.off || b.act === A.SLIDE || b.act === A.FALL) continue; const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz; if (d2 < .42 && d2 > 1e-6) { const d = Math.sqrt(d2), k = (.65 - d) / d * .5, w = clamp(.5 + (b.d.phy - a.d.phy) * .008, .2, .8); a.x -= dx * k * w * 2 * .5; a.z -= dz * k * w; b.x += dx * k * (1 - w); b.z += dz * k * (1 - w); } } }
  }

  // ---- laws of the game --------------------------------------------------
  boundaries() {
    const b = this.ball; if (this.phase !== P.PLAY) return;
    if (b.inGoal && Math.abs(b.x) > HL + BALL_R) return this.goal(b.inGoal);
    if (this.held && this.owner >= 0) return;
    const last = this.lastT, to = 1 - last;
    if (Math.abs(b.z) > HW + BALL_R) { this.ev('out'); return this.dead('throw', to, clamp(b.x, -HL + .5, HL - .5), Math.sign(b.z) * HW, 1); }
    if (Math.abs(b.x) > HL + BALL_R && !b.inGoal) {
      const s = Math.sign(b.x), att = this.dir[0] === s ? 0 : 1; if (this.shot && this.shot.t === att && last === att) this.ev('miss', { t: att, n: this.P[this.shot.p].d.last, near: Math.abs(b.z) < 6 && b.y < 4 ? 1 : 0 });
      if (last === att) return this.dead('goalkick', 1 - att, s * (HL - SIX_D), Math.sign(b.z || 1) * 5, 1.6);
      this.T[att].st.corners++; this.ev('corner', { t: att }); return this.dead('corner', att, s * (HL - .25), Math.sign(b.z || 1) * (HW - .25), 1.8);
    }
  }
  dead(type, t, x, z, secs) { if (this.phase !== P.PLAY) return; this.phase = P.DEAD; this.phT = 0; this.phD = secs; this.next = { type, t, x, z }; this.recv = null; this.offs = null; this.shot = null; this.held = false; this.owner = -1; for (const p of this.P) p.pend = null; }
  goal(side) {
    const t = this.dir[0] === side ? 0 : 1; this.score[t]++; const l = this.P[this.lastP]; let sc = null, og = false;
    if (l && l.t === t) sc = l; else if (this.shot && this.shot.t === t && this.shot.on) sc = this.P[this.shot.p]; else if (this.lastKick?.t === t && this.lastKick.k === 'shot') sc = this.P[this.lastKick.p]; else { sc = l; og = true; }
    const pk = this.prevKick, as = !og && pk && pk.t === t && pk.p !== sc.i && this.time - pk.at < 12 ? this.P[pk.p].d.last : '';
    const min = this.minute(); this.goals.push({ t, n: sc.d.last, m: min, og: og ? 1 : 0, as }); this.ev('goal', { t, n: sc.d.name, p: sc.i, og: og ? 1 : 0, as, min, sc: [...this.score] }); this.stop += 35;
    this.phase = P.GOAL; this.phT = 0; this.phD = this.o.fast ? 2 : 13; this.next = { t: 1 - t }; this.owner = -1; this.held = false; this.offs = null; this.recv = null; this.shot = null; this.scorer = og ? null : sc.i;
    for (const p of this.P) { p.pend = null; if (p.t !== t) this.setAct(p, A.SAD); else if (p.act !== A.SLIDE) p.act = 0; }
  }
  minute() { const m = Math.floor(this.clock / 60) + 1, cap = this.half * 45; return m > cap ? `${cap}+${m - cap}` : `${m}`; }
  timeUp() { if (!this.added && this.clock >= this.half * 2700 - 60) this.added = clamp(Math.round(this.stop / 60) + 1, 1, 6) * 60; return this.added > 0 && this.clock >= this.half * 2700 + this.added; }
  checkHalf() {
    const had = this.added; const up = this.timeUp(); if (!had && this.added) this.ev('added', { n: this.added / 60 });
    if (up) { const b = this.ball, danger = Math.abs(b.x) > 34 && this.clock < this.half * 2700 + this.added + 45; if (!danger) this.endHalf(); }
  }
  endHalf() {
    this.ev('whistle', { long: 1 }); this.phase = this.half === 1 ? P.HALF : P.FULL; this.phT = 0; this.phD = this.o.fast ? 1 : 14; this.owner = -1; this.held = false; this.recv = null; this.ev(this.half === 1 ? 'half' : 'full', { sc: [...this.score] });
    if (this.half === 2) for (const p of this.P) { p.act = this.score[p.t] > this.score[1 - p.t] ? A.CELEBRATE : this.score[p.t] < this.score[1 - p.t] ? A.SAD : 0; p.actT = 0; p.y = 0; }
  }

  // ---- restarts ----------------------------------------------------------
  setup(type, t, x, z) {
    const b = this.ball, d = this.dir[t]; this.phase = P.SETUP; this.phT = 0; Object.assign(b, newBall()); b.x = x; b.z = z; this.owner = -1; this.held = false; this.pred = predict(b, 1, this.surf);
    for (const p of this.P) { p.act = 0; p.pend = null; p.y = 0; p.stun = 0; p.cd = 0; p.plan = null; p.look = b; }
    for (const T of this.T) T.buf = null;
    const field = this.on(t).filter(p => p.s), near = f => [...f].sort((a, q) => hyp(a.x - x, a.z - z) - hyp(q.x - x, q.z - z))[0], best = k => [...field].sort((a, q) => q.d[k] - a.d[k])[0];
    const gD = hyp(HL * d - x, z), direct = type === 'freekick' && gD < 30 && x * d > 20 && Math.abs(z) < 24;
    const taker = type === 'goalkick' ? this.gk(t) : type === 'kickoff' ? field.reduce((a, q) => q.ax > a.ax ? q : a) : type === 'corner' ? [...field].sort((a, q) => q.d.pas + q.d.dri * .3 - q.line * 0 - (a.d.pas + a.d.dri * .3))[0] : type === 'penalty' || direct ? best('sho') : near(field);
    const cut = type !== 'throw' && !(type === 'freekick' && !direct && x * d < 15);
    this.sp = { type, t0: t, x, z, taker: taker.i, ready: false, go: null, direct, wait: this.rng.range(1.2, 2.2), cut, runT: 0 }; this.placeAll();
    if (cut) { for (const p of this.P) if (!p.off) { p.x = p.tx; p.z = p.tz; p.vx = p.vz = 0; p.f = Math.atan2(b.z - p.z, b.x - p.x); } this.ev('cut', { k: type }); }
    this.T[t].active = taker.s; this.ev('restart', { k: type, t, n: taker.d.last });
  }
  placeAll() {
    const { type, t0, x, z, taker, direct } = this.sp, tk = this.P[taker], d = this.dir[t0], gx = HL * d, r = new Rng(this.tick + 7);
    for (const p of this.P) {
      if (p.off) continue; const atk = p.t === t0, s = this.shape(p, x, z, atk); p.tx = s.x; p.tz = s.z; p.spd = .8; p.face = null;
      if (p.s === 0) { const g = -HL * this.dir[p.t]; p.tx = g + this.dir[p.t] * (type === 'penalty' && !atk ? .1 : clamp(Math.abs(g - x) * .09, .6, 9)); p.tz = atk ? 0 : clamp(z * .08, -1.5, 1.5); }
    }
    const push = (min) => { for (const p of this.P) if (p.t !== t0 && !p.off) { const dx = p.tx - x, dz = p.tz - z, D = hyp(dx, dz); if (D < min) { const own = -HL * this.dir[p.t], a = D > 1 ? Math.atan2(dz, dx) : Math.atan2(-z, own - x); p.tx = x + Math.cos(a) * min; p.tz = z + Math.sin(a) * min; if (Math.abs(p.tz) > HW) p.tz = Math.sign(p.tz) * (HW - 1); } } };
    const A_ = this.on(t0).filter(p => p.s && p !== tk), D_ = this.on(1 - t0).filter(p => p.s);
    if (type === 'kickoff') {
      for (const p of this.P) if (p.s && !p.off) { const e = this.dir[p.t]; p.tx = Math.min(-1.2, -40 + p.ax * 37) * e; p.tz = p.az * 27 * e; } push(CIRCLE_R + .3);
      const m = A_.filter(p => p.line === 3)[0] || A_[A_.length - 1]; m.tx = -8 * d; m.tz = 6;
    } else if (type === 'corner') {
      const sz = Math.sign(z), box = [[-6, 3], [-8, -4], [-10, 1], [-5, -1], [-12, 6], [-11, -6]], tall = [...A_].sort((a, q) => q.d.phy + (q.role === 'CB' ? 9 : 0) - a.d.phy - (a.role === 'CB' ? 9 : 0));
      tall.forEach((p, i) => { if (i < 6) { p.tx = gx + box[i][0] * d; p.tz = -box[i][1] * sz; } else if (i === 6) { p.tx = gx - 19 * d; p.tz = sz * 6; } else if (i === 7) { p.tx = gx - 9 * d; p.tz = sz * 25; } else { p.tx = (i === 8 ? -3 : 4) * d; p.tz = i === 8 ? 9 : -9; } });
      [...D_].sort((a, q) => q.d.def - a.d.def).forEach((p, i) => { if (i < 6) { p.tx = gx - (-box[i][0] - 1) * d; p.tz = -box[i][1] * sz + .5; } else if (i < 8) { p.tx = gx - (i === 6 ? 1.5 : 14) * d; p.tz = i === 6 ? sz * 3.2 : 0; } else { p.tx = (i === 8 ? 22 : 8) * d; p.tz = i === 8 ? sz * 12 : 0; } }); push(CIRCLE_R);
    } else if (type === 'penalty') {
      for (const p of A_.concat(D_)) { p.tx = gx - (BOX_D + 1.2 + (p.s % 3) * 1.2 + (p.line === 1 && p.t === t0 ? 25 : 0)) * d; p.tz = (p.s - 5.5) * 3 + (p.t === t0 ? 1.4 : 0); }
    } else if (type === 'freekick' && x * d > 8) {
      const dg = Math.atan2(-z, gx - x), n = direct ? 4 : 2, line = Math.min(gx * d - 8, Math.max(x * d + 11, 34));
      A_.sort((a, q) => q.ax - a.ax).forEach((p, i) => { if (i < 6) { p.tx = Math.min(line - .6, HL - 7) * d; p.tz = (i - 2.5) * 5 - z * .15; } });
      D_.sort((a, q) => Math.abs(a.line - 2.6) - Math.abs(q.line - 2.6)).forEach((p, i) => { if (i < n) { const o = (i - (n - 1) / 2) * .62; p.tx = x + Math.cos(dg) * 9.3 - Math.sin(dg) * o; p.tz = z + Math.sin(dg) * 9.3 + Math.cos(dg) * o + (direct ? Math.sign(z || 1) * .7 : 0); p.wall = 1; } else if (i < n + 5) { p.tx = line * d; p.tz = (i - n - 2) * 5 - z * .15 + 1; } });
      for (const p of D_.slice(n)) { const dx = p.tx - x, dz = p.tz - z, D = hyp(dx, dz); if (D < 9.15) { p.tx = x + dx / D * 9.4; p.tz = z + dz / D * 9.4; } }
    } else if (type === 'throw') {
      A_.sort((a, q) => hyp(a.tx - x, a.tz - z) - hyp(q.tx - x, q.tz - z)).slice(0, 3).forEach((p, i) => { p.tx = clamp(x + [7, -6, 1][i] * d, -HL + 2, HL - 2); p.tz = z - Math.sign(z) * [5, 6, 11][i]; }); push(3);
    } else if (type === 'goalkick') { const cb = A_.filter(p => p.line === 1); cb.forEach((p, i) => { p.tx = -HL * d + (Math.abs(p.az) > .6 ? 17 : 9) * d; p.tz = p.az * 24 * d; }); for (const p of D_) if (this.inBox(p.tx, p.tz, t0)) p.tx = -(HL - BOX_D - 1.5) * d; }
    else push(CIRCLE_R);
    const back = type === 'throw' ? 0 : type === 'penalty' ? 3.4 : direct ? 3 : type === 'kickoff' ? .5 : 2, aim = type === 'corner' ? Math.atan2(-z, gx - 9 * d - x) : type === 'kickoff' ? Math.atan2(.6, -d) : type === 'throw' ? Math.atan2(-z, 0) : type === 'penalty' || direct ? Math.atan2(-z, gx - x) : d > 0 ? 0 : Math.PI;
    const off = type === 'penalty' || direct ? .45 : 0; tk.tx = x - Math.cos(aim + off) * back; tk.tz = z - Math.sin(aim + off) * back + (type === 'throw' ? Math.sign(z) * .35 : 0); tk.spd = .9; this.sp.aim = aim;
  }
  stepSetup(dt) {
    const sp = this.sp, tk = this.P[sp.taker], b = this.ball, T = this.T[sp.t0], g = this.rng;
    for (const p of this.P) { p.look = b; if (sp.type === 'corner' && sp.ready && p !== tk && p.s) { p.tx += g.gauss() * .05; p.tz += g.gauss() * .05; } }
    const there = hyp(tk.tx - tk.x, tk.tz - tk.z) < .5; if (!sp.ready && (there || this.phT > 4.5)) { if (!there) { tk.x = tk.tx; tk.z = tk.tz; } sp.ready = true; sp.at = this.phT; }
    if (sp.type === 'throw' && sp.ready) { tk.act = A.THROW; tk.actT = sp.go ? tk.actT : 0; b.x = tk.x; b.z = tk.z; b.y = 2.15; tk.f = Math.atan2(-tk.z, T.human && sp.t0 >= 0 ? T.input.mx * 20 : 0); }
    if (!sp.ready) return; const since = this.phT - sp.at;
    if (!T.human && since > sp.wait && !sp.go) sp.go = { ai: aiSetPiece(this, sp, tk) };
    if (T.human && since > 12 && !sp.go) sp.go = { ai: aiSetPiece(this, sp, tk) };
    if (!sp.go) return; const kick = sp.type !== 'throw', dur = !kick ? .22 : sp.type === 'kickoff' ? .12 : sp.type === 'penalty' || sp.direct ? .62 : .42; sp.runT += dt;
    if (kick) { const k = Math.min(1, sp.runT / dur), fx = b.x - Math.cos(tk.f) * .35, fz = b.z - Math.sin(tk.f) * .35; tk.f = Math.atan2(b.z - tk.tz, b.x - tk.tx); tk.x = lerp(tk.tx, fx, k); tk.z = lerp(tk.tz, fz, k); tk.vx = (fx - tk.tx) / dur; tk.vz = (fz - tk.tz) / dur; if (k > .7 && tk.act !== A.KICK) this.setAct(tk, A.KICK); }
    else tk.actT = Math.max(.1, tk.actT);
    if (sp.runT < dur) return;
    let plan; if (sp.go.ai) plan = sp.go.ai; else { this.owner = tk.i; if (sp.go.type === 's' && (sp.type === 'throw' || sp.type === 'kickoff')) sp.go.type = 'p'; tk.f = sp.go.mx || sp.go.mz ? Math.atan2(sp.go.mz, sp.go.mx) : sp.aim; this.humanKick(tk, sp.go); plan = tk.pend?.plan || { k: 'pass', x: b.x, z: 0 }; tk.pend = null; if (sp.type === 'corner' && sp.go.type === 'l') plan = this.crossPlan(tk, sp.go.pw); if (sp.type === 'freekick' && plan.k === 'shot') plan.y = Math.max(plan.y, 1); }
    this.phase = P.PLAY; this.phT = 0; this.sp = null; for (const p of this.P) p.wall = 0;
    if (!kick) {
      const D = Math.min(26, hyp(plan.x - b.x, plan.z - b.z)), a = Math.atan2(plan.z - b.z, plan.x - b.x); this.setAct(tk, A.THROW); tk.actT = .2; tk.x = clamp(tk.x, -HL, HL);
      b.z = Math.sign(b.z) * (HW - .1); const v = loftVelocity(b, b.x + Math.cos(a) * D, b.z + Math.sin(a) * D, D > 14 ? .5 : .12, this.surf, .9); b.vx = v.vx; b.vy = v.vy; b.vz = v.vz; b.wx = b.wy = b.wz = 0; this.launch(tk, { ...plan, k: 'throw' }, v.v, { noOff: true }); T.st.pass--; T.pend = false; tk.cd = .9; return;
    }
    this.strike(tk, plan, { noOff: sp.type === 'corner' || sp.type === 'goalkick', pen: sp.type === 'penalty', err: sp.type === 'penalty' ? .75 : .85 }); tk.cd = .9;
    if (sp.type === 'penalty') { const k = this.gk(1 - sp.t0), q = (this.T[k.t].human ? .85 : this.T[k.t].diff.gk) * .62, z = plan.z * (g.chance(q) ? 1 : -1); k.guess = 1; this.dive(k, z * .92, g.range(.2, 1.4), .42); }
  }
  dive(p, z, y, T) { const dz = z - p.z, s = Math.sign(dz) || 1, need = Math.max(0, Math.abs(dz) - 1.35); this.setAct(p, A.DIVE, s, clamp(y - .3, 0, 1.75)); p.vx = 0; p.vz = s * clamp(need / Math.max(.18, Math.min(T, .5)), .6, 4.6 + p.d.gk * .016); p.f = this.dir[p.t] > 0 ? 0 : Math.PI; }

  // Team shape: where slot p belongs for a ball at (bx,bz).
  shape(p, bx, bz, atk) {
    const T = this.T[p.t], d = this.dir[p.t], bl = bx * d, line = (T.tac.line + T.adj.line - .5) * 15 + T.tac.ment * 2.5; let back, front;
    if (atk) { back = clamp(bl - 25 + line * .6, -40, 4); front = clamp(bl + 17 + T.tac.ment * 2, -6, 43); }
    else { back = clamp(bl - 16 + line * .7, -44, -4 + line * .5); front = clamp(back + 33, -22, 20 + line * .4); }
    const w = (atk ? 25 + T.tac.width * 11 : 18 + T.tac.width * 8), sh = (atk ? .22 : .46) + (p.line === 3 ? -.1 : 0);
    let lx = back + (front - back) * p.ax, z = p.az * d * w + bz * sh + T.adj.shift * (atk ? 0 : 4);
    if (atk && (p.role === 'LB' || p.role === 'RB' || p.role === 'LM' || p.role === 'RM') && bl > -5) lx += 7 + T.tac.ment * 2;
    return { x: clamp(lx, -47, 46) * d, z: clamp(z, -HW + 2, HW - 2) };
  }
}
export { safety };
