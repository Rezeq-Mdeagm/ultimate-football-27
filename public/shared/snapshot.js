// Compact match state. One format feeds the renderer, the replay buffer and the network (about 1.5 KB as JSON).
import { wrap } from './constants.js';
const R = Math.round, HEAD = 24, PER = 12;
const SP = ['', 'kickoff', 'throw', 'corner', 'goalkick', 'freekick', 'penalty'];

export function pack(m) {
  const b = m.ball, sp = m.sp, a = [m.tick, m.phase, R(m.phT * 20), R(m.clock * 5), m.half, m.score[0], m.score[1], m.added / 60 | 0, m.owner, m.held ? 1 : 0, m.T[0].active, m.T[1].active,
    R(b.x * 100), R(b.y * 100), R(b.z * 100), R(b.wx * 2), R(b.wy * 2), R(b.wz * 2), m.dir[0], sp ? SP.indexOf(sp.type) : 0, sp ? sp.t0 : -1, sp ? sp.taker : -1, sp && sp.ready ? 1 : 0, m.recv ? m.recv.p : -1];
  for (const p of m.P) a.push(R(p.x * 50), R(p.z * 50), R(p.y * 50), R(p.f * 40), R(p.vx * 10), R(p.vz * 10), p.off ? -1 : p.act, R(Math.min(p.actT, 20) * 50), R(p.adir * 10 + 0) , R(p.ay * 20), p.rid, R(p.stam * 99) * 100 + R(p.wind * 99));
  return a;
}
export function unpack(a) {
  if (!Array.isArray(a) || a.length !== HEAD + 22 * PER) return null;
  for (const v of a) if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const v = { tick: a[0], t: a[0] / 60, phase: a[1], phT: a[2] / 20, clock: a[3] / 5, half: a[4], score: [a[5], a[6]], added: a[7], owner: a[8], held: a[9], active: [a[10], a[11]], b: { x: a[12] / 100, y: a[13] / 100, z: a[14] / 100, wx: a[15] / 2, wy: a[16] / 2, wz: a[17] / 2 }, dir: a[18], sp: SP[a[19]] || '', spT: a[20], taker: a[21], ready: a[22], recv: a[23], P: [] };
  for (let i = 0, k = HEAD; i < 22; i++, k += PER) v.P.push({ i, t: i > 10 ? 1 : 0, x: a[k] / 50, z: a[k + 1] / 50, y: a[k + 2] / 50, f: a[k + 3] / 40, vx: a[k + 4] / 10, vz: a[k + 5] / 10, off: a[k + 6] < 0, act: Math.max(0, a[k + 6]), actT: a[k + 7] / 50, adir: a[k + 8] / 10, ay: a[k + 9] / 20, rid: a[k + 10], stam: Math.floor(a[k + 11] / 100) / 99, wind: (a[k + 11] % 100) / 99 });
  return v;
}
const L = (a, b, k) => a + (b - a) * k;
export function mix(a, b, k) {                      // blend two unpacked states; jumps (camera cuts) are not smeared
  if (k <= 0 || a === b) return a; if (k >= 1) return b;
  const cut = Math.hypot(a.b.x - b.b.x, a.b.z - b.b.z) > 6 && a.phase !== b.phase, v = { ...b, t: L(a.t, b.t, k), clock: L(a.clock, b.clock, k), phT: a.phase === b.phase ? L(a.phT, b.phT, k) : b.phT };
  v.b = cut ? b.b : { ...b.b, x: L(a.b.x, b.b.x, k), y: L(a.b.y, b.b.y, k), z: L(a.b.z, b.b.z, k) };
  v.P = b.P.map((q, i) => { const p = a.P[i]; if (Math.hypot(p.x - q.x, p.z - q.z) > 2.5) return q; return { ...q, x: L(p.x, q.x, k), z: L(p.z, q.z, k), y: L(p.y, q.y, k), f: p.f + wrap(q.f - p.f) * k, vx: L(p.vx, q.vx, k), vz: L(p.vz, q.vz, k), actT: p.act === q.act && q.actT >= p.actT ? L(p.actT, q.actT, k) : q.actT }; });
  return v;
}
