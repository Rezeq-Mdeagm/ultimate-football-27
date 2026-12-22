// Broadcast direction: follow cameras, set-piece framing, intro fly-in, celebrations and replay angles.
import * as THREE from 'three';
import { HL, HW, PHASE as P, clamp, lerp } from '../../shared/constants.js';
export const CAMERA_MODES = { broadcast: 'Broadcast', tele: 'Tele', dynamic: 'Close', end: 'End to end', tactical: 'Tactical' };
const V = THREE.Vector3, S = Math.sin, C = Math.cos;

export class Director {
  constructor(cam) { this.cam = cam; this.p = new V(0, 26, 62); this.l = new V(); this.f = 34; this.mode = 'broadcast'; this.zoom = 1; this.t = 0; this.snap = true; this.shake = 0; this.yaw = -Math.PI / 2; this.last = ''; }
  cut() { this.snap = true; }
  update(dt, v, ctx) {                                 // ctx: {scene:'menu'|'showcase'|'match', replay, team}
    this.t += dt; const b = v.b, p = new V(), l = new V(); let f = 34, k = 4, shot = this.mode; const asp = this.cam.aspect;
    const speed = Math.hypot(b.vx || 0, b.vz || 0);
    if (ctx.scene === 'menu') { shot = 'menu'; const a = this.t * .035 + 1.2; p.set(C(a) * 58, 15 + S(this.t * .07) * 5, S(a) * 42 + 4); l.set(b.x * .5, 1, b.z * .4 - 2); f = 42; k = 1.6; }
    else if (ctx.scene === 'showcase') { shot = 'showcase'; p.set(S(this.t * .25) * .35, 1.5, 9.35); l.set(0, 1.18, 6); f = asp < 1 ? 58 : 34; k = 6; }
    else if (ctx.replay) { const r = ctx.replay, sd = Math.sign(r.x || 1); shot = 'replay' + r.angle; k = 9;
      if (r.angle === 0) { p.set(sd * (HL + 6.5), 2.6, clamp(b.z * .4, -6, 6) + (r.z > 0 ? -5.5 : 5.5)); l.set(b.x, b.y * .6 + .7, b.z); f = 36; }
      else if (r.angle === 1) { p.set(b.x - sd * 7, 1.7, b.z + (r.z > 0 ? -1 : 1) * 4.6); l.set(b.x + sd * 3, 1, b.z); f = 44; }
      else { p.set(sd * (HL - 13), 6.5, 33); l.set(clamp(b.x, -HL, HL), b.y * .5 + .8, b.z); f = 24; } }
    else if (v.phase === P.INTRO) { const t = v.phT; if (t < 5) { shot = 'fly'; const u = t / 5, e = u * u * (3 - 2 * u); p.set(lerp(-150, -46, e), lerp(92, 24, e), lerp(150, 44, e)); l.set(lerp(0, 4, e), lerp(20, 1, e), 0); f = lerp(50, 38, e); k = 40; } else if (t < 11.4) { shot = 'line'; const u = (t - 5) / 6.4; p.set(lerp(-13.5, 13.5, u), 1.66, 7.7); l.set(lerp(-13.5, 13.5, u) + .5, .62, 4); f = 40; k = 60; } else { shot = 'wide'; p.set(0, 21, 58); l.set(0, 0, 0); f = 40; k = 30; } }
    else if (v.phase === P.GOAL && !ctx.replay && v.phT > .9) { shot = 'cele'; const s = v.P[ctx.focus ?? v.owner] || { x: b.x, z: b.z, f: 0 }; const a = Math.atan2(s.vz || 0, s.vx || 1), run = Math.hypot(s.vx || 0, s.vz || 0) > 2; this.ca = run ? a : this.ca ?? a; p.set(clamp(s.x + C(this.ca) * 6.5, -HL - 5, HL + 5), 1.75, clamp(s.z + S(this.ca) * 6.5 + (run ? 0 : 1), -HW - 4, HW + 4)); l.set(s.x, 1.25, s.z); f = 38; k = 5; }
    else if ((v.phase === P.HALF || v.phase === P.FULL) && v.phT > 2) { shot = 'end-wide'; const a = v.phT * .05 + .6; p.set(C(a) * 40, 8, S(a) * 32); l.set(0, 1, 0); f = 44; k = 2; }
    else if (v.phase === P.SETUP && (v.sp === 'penalty' || (v.sp === 'freekick' && Math.hypot(HL - Math.abs(b.x), b.z) < 31 && b.x * (v.dir * (v.spT ? -1 : 1)) > 20))) { shot = 'spot'; const g = v.dir * (v.spT ? -1 : 1) * HL, dx = g - b.x, dz = -b.z, n = Math.hypot(dx, dz); p.set(b.x - dx / n * 9.5 - dz / n * .5, 2.7, b.z - dz / n * 9.5 + dx / n * .5); l.set(b.x + dx * .6, .9, b.z + dz * .6 - dx / n * .5); f = asp < 1 ? 60 : 38; k = 30; }
    else if (v.phase === P.SETUP && v.sp === 'corner') { shot = 'corner'; const s = Math.sign(b.x), z = Math.sign(b.z); p.set(b.x - s * 14 + s * 1, 13, b.z + 22 * (z > 0 ? 1 : 1)); if (z < 0) p.set(b.x - s * 24, 14, 24); l.set(b.x - s * 9, 0, b.z * .35 - 1); f = 40; k = 30; }
    else {
      const tx = clamp(b.x + (b.vx || 0) * .35, -HL + 6, HL - 6), z = this.zoom, wide = asp < 1 ? 1.35 : 1; k = 2.6;
      if (this.mode === 'tele') { p.set(tx * .8, 24 * z, 66); l.set(tx, 0, b.z * .55 - 1); f = 20 * wide; }
      else if (this.mode === 'dynamic') { p.set(tx, 9.5 * z, b.z * .75 + 22 * z); l.set(tx, 0, b.z * .85 - 2.5); f = 34 * wide; }
      else if (this.mode === 'end') { const d = (ctx.team ? -1 : 1) * v.dir; p.set(clamp(b.x - d * 24, -HL - 9, HL + 9), 13 * z, b.z * .6); l.set(b.x + d * 6, 0, b.z * .75); f = 42 * wide; }
      else if (this.mode === 'tactical') { p.set(tx * .35, 62, 38); l.set(tx * .5, 0, 1); f = 40 * wide; }
      else { p.set(tx * .9, 15 * z, 26 + 22 * z + b.z * .28); l.set(tx, 0, b.z * .62 - 2.4); f = 21.5 * wide; }
    }
    const e = this.snap || shot !== this.last && !(['broadcast', 'tele', 'dynamic', 'end', 'tactical'].includes(shot) && this.last === 'x') ? 1 : 1 - Math.exp(-k * dt); this.last = shot; this.snap = false; this.p.lerp(p, e); this.l.lerp(l, Math.min(1, e * 1.25)); this.f += (f - this.f) * e; this.shot = shot;
    this.shake *= Math.exp(-5 * dt); this.cam.position.copy(this.p); if (this.shake > .002) this.cam.position.add(new V((Math.random() - .5) * this.shake, (Math.random() - .5) * this.shake, 0)); this.cam.fov = this.f; this.cam.lookAt(this.l); this.cam.updateProjectionMatrix();
    this.yaw = Math.atan2(this.l.z - this.p.z, this.l.x - this.p.x);
  }
}
