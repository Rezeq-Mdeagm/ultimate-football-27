// Computer players: team shape, pressing, marking, runs, on-ball decisions, goalkeeping, set pieces, in-match adaptation.
import { HL, HW, GOAL_HW, GOAL_H, BOX_D, BOX_HW, ACT, PHASE, clamp, lerp, hyp, wrap } from './constants.js';
const A = ACT, P = PHASE;

const go = (p, x, z, spd, look = null) => { p.tx = clamp(x, -HL + .5, HL - .5); p.tz = clamp(z, -HW + .5, HW - .5); p.spd = spd; p.look = look; };
// Value of having the ball at a spot, 0..~0.35: used to compare shooting, passing and carrying on one scale.
export const threat = (m, t, x, z) => { const D = hyp(HL * m.dir[t] - x, z); return .30 * Math.exp(-D / 13) + .24 * (x * m.dir[t] + HL) / 105; };

// Chance that a pass from (x,z) to (tx,tz) beats every opponent to the line.
export function safety(m, t, x, z, tx, tz, v = 15, loft = false) {
  const dx = tx - x, dz = tz - z, D = hyp(dx, dz); let worst = 9;
  for (const o of m.P) {
    if (o.t === t || o.off) continue; const from = loft ? .85 : .12;
    for (let s = from; s <= 1; s += loft ? .15 : .16) { const d = hyp(x + dx * s - o.x, z + dz * s - o.z), mg = Math.max(0, d - .8) / 7.6 - D * s / v * (loft ? .75 : 1) + (loft ? .5 : 0); if (mg < worst) worst = mg; if (d < 1 && !loft) worst = -1; }
  }
  return 1 / (1 + Math.exp(-(worst * 5 + 1.4))) * (1 - D * .004);
}

export function teamThink(m, t, dt) {
  const T = m.T[t], own = m.owner >= 0 ? m.P[m.owner] : null, b = m.ball, d = m.dir[t], play = m.phase === P.PLAY, atk = own ? own.t === t : m.lastT === t && (!m.best[1 - t] || (m.best[t]?.eta ?? 9) <= m.best[1 - t].eta);
  if (m.phase === P.GOAL) return celebrate(m, t);
  if (play && own && own.t === t && (!T.human || (own.s === 0 && m.held && m.time - own.since > 6))) onBall(m, own, dt);
  if ((m.tick + t * 3) % 6) return;
  const team = m.on(t).filter(p => p.s), line = m.offLine(t), press = clamp(T.tac.press + T.adj.press, 0, 1) * (.55 + .45 * T.diff.press);
  for (const p of team) { const s = m.shape(p, b.x, b.z, atk), hd = hyp(s.x - p.x, s.z - p.z); let x = s.x; if (atk && p.line > 1) x = Math.min(x * d, line - (T.diff.vision > m.rng.next() ? .9 : -.3)) * d; go(p, x, s.z, hd > 14 ? .9 : hd > 5 ? .7 : .5, hd < 6 ? b : null); }
  if (!play) return;

  if (!own) {                                       // loose ball: quickest man goes, second covers
    const r = m.recv && m.recv.t === t ? m.P[m.recv.p] : null, c = r && !r.off && r.eta < 3.5 ? r : m.best[t];
    if (c) go(c, c.ex, c.ez, 1); const c2 = m.best[t]; if (c2 && c2 !== c && c2.eta < 1.4) go(c2, c2.ex, c2.ez, .9);
    if (b.y > 2 && c) go(c, c.ex, c.ez, 1);
  }
  if (atk) attackRuns(m, t, team, own, line); else if (own) defend(m, t, team, own, press);
  else mark(m, t, team.filter(p => p !== m.best[t]), .5);
}

function attackRuns(m, t, team, own, line) {
  const d = m.dir[t], b = m.ball, T = m.T[t], g = m.rng, bl = b.x * d; if (!own) return;
  const near = team.filter(p => p !== own).sort((a, q) => hyp(a.x - b.x, a.z - b.z) - hyp(q.x - b.x, q.z - b.z));
  near.slice(0, 2).forEach((p, i) => { if (p.line === 3 && bl < 20) return; const a = (d > 0 ? 0 : Math.PI) + (i ? 2.1 : -.9) * (b.z > 0 ? 1 : -1) * d, R = i ? 10 : 12, o = m.nearOpp(p); go(p, b.x + Math.cos(a) * R, b.z + Math.sin(a) * R + (o.p ? Math.sign(p.z - o.p.z || 1) * 1.5 : 0), .62, b); });
  for (const p of team) {
    if (p === own) continue;
    if (p.run > 0) { p.run -= .1; go(p, (line + (p.runBehind ? 12 : -.8)) * d, p.z + (p.runZ - p.z) * .6, 1); if (p.x * d > line - .4 && m.owner >= 0 && !own.pend && p.runBehind) { p.run = 0; } continue; }
    if (p.line === 3 && bl > -15 && g.chance(.035 + .035 * T.diff.vision)) { p.run = g.range(.9, 1.8); p.runBehind = g.chance(.7); p.runZ = clamp(p.z * .55 + g.range(-6, 6), -26, 26); }
    if (bl > 26 && Math.abs(b.z) > 13 && (p.line === 3 || p.role === 'AM' || (p.line === 2 && g.chance(.4)))) { const k = p.s % 4; go(p, Math.min([45, 42, 46.5, 38][k], Math.max(line - .5, bl)) * d, -Math.sign(b.z) * [1, -4, 5, 0][k], .85, b); }
  }
}

function defend(m, t, team, own, press) {
  const d = m.dir[t], T = m.T[t], g = m.rng, gx = -HL * d, ca = T.human ? m.P[t * 11 + T.active] : null, b = m.ball;
  const lead = { x: own.x + own.vx * .35, z: own.z + own.vz * .35 }, n = hyp(gx - lead.x, lead.z) || 1, D = hyp(gx - own.x, own.z);
  const byDist = team.filter(p => p !== ca && !p.act).sort((a, q) => hyp(a.x - lead.x, a.z - lead.z) + (Math.abs(gx - a.x) > Math.abs(gx - own.x) + 1 ? 4 : 0) - hyp(q.x - lead.x, q.z - lead.z) - (Math.abs(gx - q.x) > Math.abs(gx - own.x) + 1 ? 4 : 0));
  const humanNear = ca && hyp(ca.x - own.x, ca.z - own.z) < 9, hold = own.x * d > 26 + press * 26;    // do not chase deep into their half without pressing
  mark(m, t, team, own.x * d > 0 ? .3 : .5);
  if (m.held) return;
  const c = byDist[0], c2 = byDist[1];
  if (c && !hold && !(humanNear && D > 24)) {
    const dist = hyp(c.x - own.x, c.z - own.z), gap = dist < 3 ? lerp(1.2, .5, press) : .9; go(c, lead.x + (gx - lead.x) / n * gap, lead.z - lead.z / n * gap, dist > 3 ? 1 : .85, dist < 4 ? own : null);
    if (dist < 1.75 && !c.act && c.stun <= 0) {
      const q = (T.human ? .5 : T.diff.tackle), beh = Math.cos(c.f - own.f) > .6; if (g.chance((.09 + .3 * q) * (beh ? .3 : 1) * (own.dodge > 0 ? .3 : 1))) { c.f = Math.atan2(b.z - c.z, b.x - c.x); m.startTackle(c); }
      else if (!T.human && dist > 1.1 && g.chance(.004 + (D < 22 ? .004 : 0))) m.startSlide(c, b.x - c.x, b.z - c.z);
    } else if (!T.human && dist < 2.6 && own.x * -d > c.x * -d + 1 && hyp(own.vx, own.vz) > 6 && g.chance(.02)) m.startSlide(c, b.x + own.vx * .2 - c.x, b.z + own.vz * .2 - c.z);
  }
  if (c2 && (D < 45 || press > .55) && !hold) go(c2, own.x + (gx - own.x) / n * (D < 30 ? 3 : 4), own.z - own.z / n * (D < 30 ? 3 : 4), 1, own);
}

function mark(m, t, team, tight) {                  // goal-side of the nearest free attacker in the zone
  const d = m.dir[t], gx = -HL * d, taken = new Set();
  for (const p of team) {
    if (p.line === 3) continue; let q = null, bs = p.line === 1 ? 13 : 10;
    for (const o of m.on(1 - t)) { if (o.i === m.owner || taken.has(o.i) || !o.s) continue; const s = hyp(o.x - p.tx, o.z - p.tz) - (o.x * -d > 20 ? 2 : 0); if (s < bs) { bs = s; q = o; } }
    if (!q) continue; taken.add(q.i); const n = hyp(gx - q.x, q.z) || 1, k = tight * (Math.abs(gx - q.x) < 30 ? 1.1 : .75), x = q.x + (gx - q.x) / n * 1.6, z = q.z - q.z / n * 1.6;
    const mx = lerp(p.tx, x, clamp(k, 0, .95)), mz = lerp(p.tz, z, clamp(k, 0, .95)), far = hyp(mx - p.x, mz - p.z); go(p, mx, mz, far > 5 ? 1 : far > 2 ? .8 : .55, far < 5 ? m.ball : null);
  }
}

// ---- on the ball -----------------------------------------------------------
function onBall(m, p, dt) {
  const T = m.T[p.t], df = T.diff, g = m.rng, d = m.dir[p.t], b = m.ball; if (p.pend) return;
  p.think -= dt; if (p.s === 0 && m.held) return keeperDistribute(m, p);
  if (p.think > 0) { if (!p.plan) go(p, p.x + d * 2, p.z, .55); return; }
  p.think = g.range(.8, 1.2) * (.08 + df.react * .36);
  const nr = m.nearOpp(p), noise = (1 - df.vision) * .05 + .006, gx = HL * d, D = hyp(gx - p.x, p.z), held = m.time - p.since; let best = null, bs = -9;
  const add = (s, plan) => { s += g.gauss() * noise; if (s > bs) { bs = s; best = plan; } };
  if (D < 32) {                                     // shoot
    const xg = m.xg(p.t, p.x, p.z) + .03, blk = m.on(1 - p.t).filter(o => o.s && hyp(o.x - p.x, o.z - p.z) < 9 && Math.abs(wrap(Math.atan2(o.z - p.z, o.x - p.x) - Math.atan2(-p.z, gx - p.x))) < .16).length, k = m.gk(1 - p.t);
    const side = g.chance(.55 + .35 * df.vision) ? (Math.abs(3 - k.z) > Math.abs(-3 - k.z) ? 1 : -1) : g.pick([-1, 1]), fin = D > 11 && D < 25 && nr.d > 1.6 && g.chance(.45);
    add(xg * (1 - Math.min(.8, blk * .32)) * 1.05 + (D < 20 ? .12 : D < 27 ? .075 : .02) + threat(m, p.t, p.x, p.z) * .55 + (p.d.sho - 78) * .0006 - (Math.abs(wrap(Math.atan2(-p.z, gx - p.x) - p.f)) > 1.4 ? .08 : 0), { k: 'shot', gx, z: side * g.range(2, 3.3), y: g.range(.2, fin ? 2.1 : 1.6), pw: clamp(.35 + D * .017 + g.gauss() * .06, .3, .88), fin });
  }
  const lose = .03 + .05 * clamp((-p.x * d) / 50, 0, 1), line = m.offLine(p.t);
  for (const r of m.on(p.t)) {                      // pass
    if (r === p) continue; const L = hyp(r.x - p.x, r.z - p.z); if (L < 4 || L > 55) continue; const off = r.x * d > line + .1 && r.x * d > 0; if (off && g.chance(.35 + .64 * df.vision)) continue;
    const space = Math.min(6, m.nearOpp(r).d) / 6, back = (r.x - p.x) * d < -3; let plan = m.passPlan(p, r), s = safety(m, p.t, p.x, p.z, plan.x, plan.z);
    if (r.s === 0) s *= .72;
    if (L < 34) add(s * (threat(m, p.t, plan.x, plan.z) * (.72 + .44 * space) + .01) - (1 - s) * lose - (back ? .014 : 0) - (nr.d > 5 && (r.x - p.x) * d < 6 ? .025 : 0) + Math.max(0, r.x - p.x === 0 ? 0 : (r.x - p.x) * d) * .0009 * s, plan);
    if (L > 18 && r.line > 1) { s = safety(m, p.t, p.x, p.z, r.x, r.z, 17, true) * .5; add(s * threat(m, p.t, r.x, r.z) * (.8 + .4 * space) - (1 - s) * lose * 1.1 - .01 + (T.data.style === 'direct' ? .006 : 0), { k: 'loft', x: r.x + r.vx * 1.4, z: r.z + r.vz * 1.4, to: r.i, el: .6 }); }
    if (r.line > 1 && r.x * d > p.x * d - 2 && r.x * d > -15) { const x = clamp(r.x + d * (r.run > 0 ? 11 : 8), -HL + 5, HL - 5), z = r.z * .9; s = safety(m, p.t, p.x, p.z, x, z, 13) * (r.run > 0 ? 1 : .72); add(s * threat(m, p.t, x, z) * 1.45 - (1 - s) * lose * .5 + (r.run > 0 ? .035 : 0), { k: 'through', x, z, to: r.i }); }
  }
  if (p.x * d > 28 && Math.abs(p.z) > 14) { const inb = m.on(p.t).filter(r => r !== p && r.x * d > 36 && Math.abs(r.z) < 12).length; if (inb) add(.17 + inb * .015 + (p.x * d > 40 ? .05 : 0), m.crossPlan(p, g.next())); }
  if (p.x * d < -34 && nr.d < 3 && g.chance(.6)) add(.012, { k: 'loft', x: p.x + d * 38, z: p.z + g.range(-12, 12), el: .7 });
  const base = Math.atan2(-p.z * (p.x * d > 25 ? 1 : .25), gx - p.x);
  for (let i = -3; i <= 3; i++) {                   // carry
    const a = base + i * .5, x = p.x + Math.cos(a) * 6, z = p.z + Math.sin(a) * 6; if (Math.abs(z) > HW - 1 || Math.abs(x) > HL - 1) continue; let c = 9; for (const o of m.on(1 - p.t)) for (const s of [.35, .7, 1]) { const q = hyp(p.x + (x - p.x) * s - o.x, p.z + (z - p.z) * s - o.z); if (q < c) c = q; }
    const s = clamp((c - .8) / 4, .1, .97); add(s * (threat(m, p.t, x, z) * (c > 3 ? 1.16 : 1) + .02) - (1 - s) * lose * 1.2 - Math.abs(i) * .001 - Math.max(0, held - 3) * .006 + (c > 3.5 ? .008 : 0), { k: 'run', a, c });
  }
  p.plan = best; if (!best) return;
  if (best.k !== 'run') { m.queueKick(p, best); if (best.to != null) { const r = m.P[best.to]; r.run = 0; } return; }
  go(p, p.x + Math.cos(best.a) * 7, p.z + Math.sin(best.a) * 7, best.c > 3 || p.x * d > 15 ? 1 : .75);
  if (nr.d < 1.9 && !p.act && p.d.dri > 74 && g.chance(.06 + .16 * df.vision)) m.skill(p, Math.cos(best.a), Math.sin(best.a));
}

// ---- goalkeeper --------------------------------------------------------------
export function keeperThink(m, p, dt) {
  const T = m.T[p.t], d = m.dir[p.t], gx = -HL * d, b = m.ball, q = (T.human ? .85 : T.diff.gk) * (.72 + p.d.gk * .003);
  if (m.owner === p.i || p.act === A.DIVE) return; if (T.human && T.active === 0 && m.recv?.p !== p.i) T.active = m.best[p.t]?.s ?? 9;
  if (m.owner < 0 && !b.inGoal) {
    let c = null; const toward = b.vx * d < -2; if (toward) for (let i = 1; i < m.pred.length; i++) { const a = m.pred[i - 1], e = m.pred[i], lim = p.x; if ((e.x - lim) * d <= 0 && (a.x - lim) * d > 0) { const k = (a.x - lim) / ((a.x - e.x) || 1); c = { t: lerp(a.t, e.t, k), z: lerp(a.z, e.z, k), y: lerp(a.y, e.y, k) }; break; } }
    const sp = hyp(b.vx, b.vz);
    if (c && sp > 9 && Math.abs(c.z) < GOAL_HW + 1.1 && c.y < GOAL_H + .5) {
      p.seenT += dt; const T_ = Math.max(0, c.t - (m.tick % 6) * dt), rx = .30 - q * .14; if (p.seenT < rx) { return; }
      const z = c.z + (p.err || 0) * .42 * (1.25 - q), dz = z - p.z;
      if (Math.abs(dz) > .75 || c.y > 2.1) { const need = .16 + Math.max(0, Math.abs(dz) - 1) * .17; if (T_ < Math.max(need, .22) + .06 && T_ > .02) m.dive(p, z, c.y, T_ + .04); else go(p, p.x, z, .75, b); } else go(p, p.x, z, .8, b); return;
    }
    p.seenT = 0; const inb = m.inBox(p.ex ?? 0, p.ez ?? 0, p.t), o = m.best[1 - p.t]; if (inb && p.eta < 3 && (!o || p.eta < o.eta + (b.y > 1.5 ? .15 : -.05)) && (m.best[p.t]?.eta ?? 9) > p.eta - .3) { go(p, p.ex, p.ez, 1); return; }
  }
  const own = m.owner >= 0 ? m.P[m.owner] : null, D = hyp(gx - b.x, b.z);
  if (own && own.t !== p.t && D < 20 && D > 4) { const last = !m.on(p.t).some(o => o.s && Math.abs(gx - o.x) < Math.abs(gx - own.x) + 1 && Math.abs(o.z - own.z) < 7); if (last) { go(p, lerp(gx, b.x, .55), lerp(0, b.z, .55), .95, b); if (hyp(p.x - b.x, p.z - b.z) < 1.5 && own.dodge <= 0 && m.rng.chance(.05 * q)) { m.touch(p); m.gain(p, true); m.setAct(p, A.CATCH); p.hold = 0; } return; } }
  const out = clamp((D - 5) * .13, .7, D > 45 ? 11 : 4.5), n = hyp(b.x - gx, b.z) || 1; go(p, gx + (b.x - gx) / n * out, b.z / n * out, D < 30 ? .7 : .5, b);
}
function keeperDistribute(m, p) {
  p.tx = p.x + m.dir[p.t] * .5; p.tz = p.z; p.spd = .3; if (p.think > 0) return; const g = m.rng; let b = null, bs = .72;
  for (const r of m.on(p.t)) if (r.s && r.line < 3) { const L = hyp(r.x - p.x, r.z - p.z), s = safety(m, p.t, p.x, p.z, r.x, r.z) * (L < 38 ? 1 : .5) + g.next() * .08; if (L > 7 && s > bs) { bs = s; b = r; } }
  m.ball.y = .5; m.ball.x = p.x + m.dir[p.t] * .8;
  if (b) { m.setAct(p, A.THROW); m.strike(p, m.passPlan(p, b)); } else { m.setAct(p, A.KICK); const r = m.on(p.t).filter(o => o.line > 1); const q = g.pick(r) || p; m.strike(p, { k: 'loft', x: clamp(q.x, p.x + m.dir[p.t] * 35 - 15, p.x + m.dir[p.t] * 35 + 15), z: q.z, to: q.i, el: .72 }); }
}

// ---- set pieces, substitutions, adaptation -------------------------------------
export function aiSetPiece(m, sp, tk) {
  const t = sp.t0, d = m.dir[t], g = m.rng, gx = HL * d, team = m.on(t).filter(p => p !== tk);
  if (sp.type === 'penalty') return { k: 'shot', gx, z: g.pick([-1, 1]) * g.range(2, 3.2), y: g.range(.2, 1.7), pw: g.range(.45, .72), fin: false };
  if (sp.direct && g.chance(.75)) return { k: 'shot', gx, z: -Math.sign(sp.z || 1) * g.range(2.2, 3.2), y: g.range(1.6, 2.2), pw: .5, fin: true };
  if (sp.type === 'corner') { const r = team.filter(p => p.s && Math.abs(gx - p.x) < 14 && Math.abs(p.z) < 10), q = g.pick(r.length ? r : team); return { k: 'cross', x: q.x, z: q.z, to: q.i, el: g.range(.42, .6) }; }
  if (sp.type === 'freekick' && sp.x * d > 8) { const r = team.filter(p => p.x * d > 32 && p.s), q = r.length ? g.pick(r) : null; if (q) return { k: 'cross', x: Math.min(q.x * d + 4, 46) * d, z: q.z, to: q.i, el: .55 }; }
  let b = null, bs = -9; const max = sp.type === 'throw' ? 20 : 32; for (const r of team) { const L = hyp(r.x - sp.x, r.z - sp.z); if (L > max || L < 3 || (r.s === 0 && sp.type === 'kickoff')) continue; const s = safety(m, t, sp.x, sp.z, r.x, r.z) + r.x * d * .004 + g.next() * .15; if (s > bs) { bs = s; b = r; } }
  if (sp.type === 'goalkick' && (!b || bs < .75 || g.chance(.35))) { const q = g.pick(team.filter(p => p.line > 1)); return { k: 'loft', x: clamp(q.x * d, -5, 12) * d, z: q.z, to: q.i, el: .7 }; }
  return b ? m.passPlan(tk, b) : { k: 'pass', x: sp.x + d * 10, z: sp.z * .6 };
}
export function aiSubs(m, t) {
  const T = m.T[t]; if (m.half < 2 || T.subs < 3 || m.clock < 3300 || m.clock < (T.nextSub || 0)) return; const tired = m.on(t).filter(p => p.s).sort((a, b) => a.stam - b.stam);
  for (const p of tired.slice(0, 4)) { const r = T.data.players.slice(11).find(q => !T.slots.includes(q.id) && !T.gone.has(q.id) && q.role !== 'GK' && lineOf(q.role) === p.line); if (r && m.substitute(t, p.s, r.id)) { T.nextSub = m.clock + 420; return; } }
}
const lineOf = r => r === 'GK' ? 0 : /B$/.test(r) ? 1 : /M$/.test(r) ? 2 : 3;

export function adaptTactics(m, t) {
  const T = m.T[t], O = m.T[1 - t], s = O.seen, k = T.diff.adapt; if (!k) return; const n = s.l + s.c + s.r || 1, was = JSON.stringify(T.adj), side = (s.r - s.l) / n, left = 90 - m.clock / 60, diff = m.score[t] - m.score[1 - t];
  T.adj.shift = Math.abs(side) > .25 ? Math.sign(side) * k : 0; T.adj.line = s.thr > 3 ? -.25 * k : diff < 0 && left < 25 ? .2 * k : 0; T.adj.press = O.st.poss > T.st.poss * 1.3 ? .25 * k : diff > 0 && left < 15 ? -.2 * k : 0;
  T.tac.ment = diff < 0 && left < 20 ? 2 : diff < 0 && left < 40 ? 1 : diff > 0 && left < 12 ? -1 : 0;
  if (JSON.stringify(T.adj) !== was) m.ev('adapt', { t, why: T.adj.line < 0 ? 'drop' : T.adj.shift ? 'flank' : T.adj.press > 0 ? 'press' : 'shape' }); s.l *= .5; s.c *= .5; s.r *= .5; s.thr *= .5;
}

function celebrate(m, t) {
  const sc = m.scorer != null ? m.P[m.scorer] : null, b = m.ball;
  for (const p of m.on(t)) {
    if (sc && sc.t === t) {
      const cx = Math.sign(b.x) * (HL - 5), cz = (sc.z >= 0 ? 1 : -1) * (HW - 5);
      if (p === sc) { const D = hyp(cx - p.x, cz - p.z); if (D > 1.5 && m.phT < 5) { go(p, cx, cz, .9); p.act = m.phT > 1 ? 0 : 0; p.look = null; } else { go(p, p.x, p.z, 0); if (p.act !== A.CELEBRATE) m.setAct(p, A.CELEBRATE, m.goals.length % 3); p.face = Math.PI / 2; } }
      else if (p.s && p.line > 1) { const a = p.s * 1.3; if (m.phT > .5) go(p, sc.x + Math.cos(a) * 2, sc.z + Math.sin(a) * 2, .9); if (hyp(p.x - sc.x, p.z - sc.z) < 3 && m.phT > 3 && p.act !== A.CELEBRATE) m.setAct(p, A.CELEBRATE, 1); } else go(p, p.x, p.z, .3, b);
    } else { go(p, p.x, p.z, .2); }
  }
}
