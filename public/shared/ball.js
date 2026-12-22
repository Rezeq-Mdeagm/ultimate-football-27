// Ball flight, bounce, spin, woodwork and net. No dependency on players or rules.
import { HL, GOAL_HW, GOAL_H, GOAL_D, POST_R, BALL_R as R, G, hyp, clamp } from './constants.js';

const DRAG = 0.0115, MAGNUS = 0.0052;
export const SURFACE = {
  clear: { bounce: .60, roll: 1.9, grip: .5 },
  rain:  { bounce: .52, roll: 1.35, grip: .28 },
  snow:  { bounce: .42, roll: 3.0, grip: .4 },
};

export const newBall = () => ({ x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, inGoal: 0, hit: 0 });

function capsule(b, ax, ay, az, bx, by, bz) {     // sphere against one goal-frame bar
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const t = clamp(((b.x - ax) * dx + (b.y - ay) * dy + (b.z - az) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
  let nx = b.x - ax - dx * t, ny = b.y - ay - dy * t, nz = b.z - az - dz * t;
  const d = hyp(nx, ny, nz), min = R + POST_R;
  if (d >= min || d < 1e-6) return false;
  nx /= d; ny /= d; nz /= d;
  b.x += nx * (min - d); b.y += ny * (min - d); b.z += nz * (min - d);
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn < 0) { const j = -1.68 * vn; b.vx += nx * j; b.vy += ny * j; b.vz += nz * j; b.hit = Math.max(b.hit, -vn); }
  return true;
}

function sub(b, dt, s) {
  const sp = hyp(b.vx, b.vy, b.vz);
  const air = b.y > R + .015 || Math.abs(b.vy) > .35;
  let ax = -DRAG * sp * b.vx, ay = -DRAG * sp * b.vy, az = -DRAG * sp * b.vz;
  if (air) {
    ax += MAGNUS * (b.wy * b.vz - b.wz * b.vy);
    ay += MAGNUS * (b.wz * b.vx - b.wx * b.vz) - G;
    az += MAGNUS * (b.wx * b.vy - b.wy * b.vx);
  } else {
    const h = hyp(b.vx, b.vz);
    if (h > 0) {
      const dec = Math.min(s.roll, h / dt);
      ax -= dec * b.vx / h; az -= dec * b.vz / h;
      ax += .0016 * b.wy * b.vz; az -= .0016 * b.wy * b.vx;
    }
    b.wx += (b.vz / R - b.wx) * Math.min(1, 14 * dt);
    b.wz += (-b.vx / R - b.wz) * Math.min(1, 14 * dt);
    b.vy = 0; b.y = R;
  }
  b.vx += ax * dt; b.vy += ay * dt; b.vz += az * dt;
  const k = 1 - (air ? .3 : 1.2) * dt; b.wy *= k; if (air) { b.wx *= k; b.wz *= k; }
  const px = b.x, py = b.y, pz = b.z;
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;

  if (b.y < R && b.vy < 0) {                      // bounce: friction impulse couples spin and travel
    b.y = R;
    const ux = b.vx + b.wz * R, uz = b.vz - b.wx * R, u = hyp(ux, uz), vn = -b.vy;
    if (u > .01) {
      const j = Math.min(.4 * u, s.grip * (1 + s.bounce) * vn), jx = -j * ux / u, jz = -j * uz / u;
      b.vx += jx; b.vz += jz; b.wz += 1.5 * jx / R; b.wx -= 1.5 * jz / R;
    }
    b.vy = vn > .7 ? vn * s.bounce : 0;
  }

  if (Math.abs(b.x) > HL - 1) {
    const sx = Math.sign(b.x), gx = sx * HL, gw = GOAL_HW + POST_R, gh = GOAL_H + POST_R;
    if (!b.inGoal) {
      capsule(b, gx, 0, gw, gx, gh, gw); capsule(b, gx, 0, -gw, gx, gh, -gw); capsule(b, gx, gh, -gw, gx, gh, gw);
      const a = Math.abs(b.x), pa = Math.abs(px);
      if (a > HL && pa <= HL && Math.abs(b.z) < GOAL_HW && b.y < GOAL_H) b.inGoal = sx;
      else if (a > HL + .05 && a < HL + GOAL_D && Math.abs(b.z) < gw && b.y < gh) {   // outside of the net
        if (Math.abs(pz) >= gw) { b.z = pz; b.vz *= -.2; b.vx *= .5; }
        else if (py >= gh) { b.y = py; b.vy *= -.2; b.vx *= .6; }
        else if (pa >= HL + GOAL_D) { b.x = px; b.vx *= -.2; }
      }
    } else {                                      // caught inside the net
      const g = b.inGoal, back = HL + GOAL_D - R - Math.max(0, b.y - .8) * .55;
      if (b.x * g > back) { b.x = g * back; b.net = Math.max(b.net || 0, Math.abs(b.vx)); b.vx *= -.08; b.vz *= .35; b.vy *= .5; }
      if (Math.abs(b.z) > GOAL_HW - R) { b.z = Math.sign(b.z) * (GOAL_HW - R); b.vz *= -.1; b.vx *= .5; }
      if (b.y > GOAL_H - R) { b.y = GOAL_H - R; b.vy *= -.1; }
      if (b.x * g < HL + R) { b.x = g * (HL + R); b.vx = Math.abs(b.vx) * g * .2; }
    }
  }
}

export function stepBall(b, dt, surf = SURFACE.clear) {
  const n = hyp(b.vx, b.vy, b.vz) > 9 ? 4 : 2;
  for (let i = 0; i < n; i++) sub(b, dt / n, surf);
}

export function predict(b, secs, surf, step = .1) {
  const c = { ...b }, out = [{ t: 0, x: c.x, y: c.y, z: c.z }], sub = step / 3;
  for (let t = step; t <= secs + 1e-6; t += step) { stepBall(c, sub, surf); stepBall(c, sub, surf); stepBall(c, sub, surf); out.push({ t, x: c.x, y: c.y, z: c.z }); }
  return out;
}

// --- launch solvers -------------------------------------------------------
export function groundVelocity(b, tx, tz, arrive, surf) {
  const dx = tx - b.x, dz = tz - b.z, d = hyp(dx, dz) || .01;
  const v = Math.min(27, Math.sqrt(arrive * arrive + 2 * surf.roll * d) * (1 + d * .0062));
  return { vx: dx / d * v, vy: 0, vz: dz / d * v, v };
}

// Lofted ball that comes down to height ty at (tx,tz). Iterates on a real flight simulation, so drag and spin are included.
export function loftVelocity(b, tx, tz, elev, surf, ty = R, spin = { x: 0, y: 0, z: 0 }) {
  const D = hyp(tx - b.x, tz - b.z) || .01, base = Math.atan2(tz - b.z, tx - b.x);
  let v = Math.sqrt(D * G / Math.max(.2, Math.sin(2 * elev))), az = base;
  for (let k = 0; k < 7; k++) {
    const c = launch(b, v, az, elev, spin); let t = 0, top = false;
    while (t < 6) { sub(c, 1 / 40, surf); t += 1 / 40; if (c.vy < 0) top = true; if (top && c.y <= ty + .02) break; }
    const d = hyp(c.x - b.x, c.z - b.z);
    v = clamp(v * Math.pow(D / Math.max(.5, d), .55), 4, 38);
    let e = base - Math.atan2(c.z - b.z, c.x - b.x); while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
    az += e * .9;
  }
  const c = launch(b, v, az, elev, spin); return { vx: c.vx, vy: c.vy, vz: c.vz, v };
}

// Shot at a fixed speed through the point (gx, ty, tz) on the goal plane.
export function shotVelocity(b, gx, ty, tz, speed, spin, surf) {
  const D = hyp(gx - b.x, tz - b.z);
  let az = Math.atan2(tz - b.z, gx - b.x), el = Math.atan2(ty - b.y, D) + .5 * G * D / (speed * speed);
  for (let k = 0; k < 7; k++) {
    const c = launch(b, speed, az, el, spin); let t = 0;
    while (t < 4 && (gx - c.x) * Math.sign(gx) > 0) { const s = 1 / 60; c.inGoal = 0; flight(c, s); t += s; }
    az += clamp((tz - c.z) / D, -.3, .3) * Math.sign(Math.cos(az)) * .95;
    el = clamp(el + (ty - c.y) / D * .9, -.12, .9);
  }
  const c = launch(b, speed, az, el, spin); return { vx: c.vx, vy: c.vy, vz: c.vz, v: speed };
}
function flight(c, dt) {
  const sp = hyp(c.vx, c.vy, c.vz);
  const ax = -DRAG * sp * c.vx + MAGNUS * (c.wy * c.vz - c.wz * c.vy), ay = -DRAG * sp * c.vy + MAGNUS * (c.wz * c.vx - c.wx * c.vz) - G, az = -DRAG * sp * c.vz + MAGNUS * (c.wx * c.vy - c.wy * c.vx);
  c.vx += ax * dt; c.vy += ay * dt; c.vz += az * dt; const k = 1 - .3 * dt; c.wx *= k; c.wy *= k; c.wz *= k; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
}
function launch(b, v, az, el, s) {
  const c = Math.cos(el) * v; return { ...b, inGoal: 0, vx: Math.cos(az) * c, vy: Math.sin(el) * v, vz: Math.sin(az) * c, wx: s.x, wy: s.y, wz: s.z };
}
