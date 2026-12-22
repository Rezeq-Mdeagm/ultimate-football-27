// Footballers: one skinned mesh each, lofted from anatomical cross-sections, painted from a per-player atlas and posed procedurally.
import * as THREE from 'three';
import { ACT, clamp, lerp } from '../../shared/constants.js';
const A = ACT, PI = Math.PI, S = Math.sin, C = Math.cos;

// index: parent, local offset
const BONES = [[-1, 0, .95, 0], [0, 0, .12, 0], [1, 0, .2, 0], [2, 0, .235, 0], [3, 0, .085, .01],
  [2, .185, .165, 0], [5, .012, -.285, 0], [6, .004, -.255, 0], [2, -.185, .165, 0], [8, -.012, -.285, 0], [9, -.004, -.255, 0],
  [0, .095, -.045, 0], [11, .005, -.415, 0], [12, 0, -.41, 0], [0, -.095, -.045, 0], [14, -.005, -.415, 0], [15, 0, -.41, 0]];
const B = { HIPS: 0, SPINE: 1, CHEST: 2, NECK: 3, HEAD: 4, LA: 5, LF: 6, LH: 7, RA: 8, RF: 9, RH: 10, LT: 11, LS: 12, LFT: 13, RT: 14, RS: 15, RFT: 16 };
const WORLD = []; BONES.forEach(([p, x, y, z], i) => WORLD[i] = p < 0 ? [x, y, z] : [WORLD[p][0] + x, WORLD[p][1] + y, WORLD[p][2] + z]);

// Atlas regions in 1024-space: x, y, w, h
const UV = { shirt: [0, 0, 512, 512], sleeve: [512, 0, 256, 256], skin: [768, 0, 256, 256], shorts: [512, 256, 512, 256], sock: [0, 512, 256, 256], boot: [256, 512, 256, 256], hair: [512, 512, 256, 256], hand: [768, 512, 256, 256], face: [0, 768, 512, 256] };

class Mesh {
  constructor() { this.p = []; this.u = []; this.si = []; this.sw = []; this.ix = []; }
  v(x, y, z, r, u, v, w) { const q = UV[r]; this.p.push(x, y, z); this.u.push((q[0] + 2 + u * (q[2] - 4)) / 1024, (q[1] + 2 + v * (q[3] - 4)) / 1024); this.si.push(w[0], w[2] ?? 0, 0, 0); this.sw.push(w[1], w[2] === undefined ? 0 : 1 - w[1], 0, 0); return this.p.length / 3 - 1; }
  // rings: [cx, cy, cz, rx, rz, weights, squareness]
  loft(rings, seg, region, { v0 = 0, v1 = 1, capA = false, capB = false } = {}) {
    const base = this.p.length / 3, n = rings.length;
    rings.forEach((r, i) => { for (let s = 0; s <= seg; s++) { const a = s / seg * 2 * PI, e = r[6] ?? 1, c = C(a), d = S(a), x = Math.sign(c) * Math.abs(c) ** e, z = Math.sign(d) * Math.abs(d) ** e; this.v(r[0] + x * r[3], r[1], r[2] + z * r[4], region, 1 - s / seg, lerp(v0, v1, i / (n - 1)), r[5]); } });
    for (let i = 0; i < n - 1; i++) for (let s = 0; s < seg; s++) { const a = base + i * (seg + 1) + s, b = a + seg + 1; rings[i][1] > rings[i + 1][1] ? this.ix.push(a, a + 1, b, a + 1, b + 1, b) : this.ix.push(a, b, a + 1, a + 1, b, b + 1); }
    const cap = (i, up) => { const r = rings[i], c = this.v(r[0], r[1], r[2], region, .5, i ? v1 : v0, r[5]); for (let s = 0; s < seg; s++) { const a = base + i * (seg + 1) + s; up ? this.ix.push(c, a + 1, a) : this.ix.push(c, a, a + 1); } };
    const down = rings[0][1] > rings[n - 1][1]; if (capA) cap(0, down); if (capB) cap(n - 1, !down);
  }
  grid(nu, nv, region, f, w, flip) { const base = this.p.length / 3; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const [x, y, z, u = i / nu, v = j / nv] = f(i / nu, j / nv); this.v(x, y, z, region, u, v, w); } for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = base + j * (nu + 1) + i, b = a + nu + 1; flip ? this.ix.push(a, a + 1, b, a + 1, b + 1, b) : this.ix.push(a, b, a + 1, a + 1, b, b + 1); } }
  build() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4)); g.setIndex(this.ix); g.computeVertexNormals();
    const m = new Map(), N = g.attributes.normal, P = this.p;                  // weld normals along texture seams
    for (let i = 0; i < N.count; i++) { const k = `${Math.round(P[i * 3] * 2e3)},${Math.round(P[i * 3 + 1] * 2e3)},${Math.round(P[i * 3 + 2] * 2e3)}`, e = m.get(k) || [0, 0, 0, []]; e[0] += N.getX(i); e[1] += N.getY(i); e[2] += N.getZ(i); e[3].push(i); m.set(k, e); }
    for (const e of m.values()) { const l = Math.hypot(e[0], e[1], e[2]) || 1; for (const i of e[3]) N.setXYZ(i, e[0] / l, e[1] / l, e[2] / l); }
    return g;
  }
}
const mixW = (a, k, b) => k >= 1 ? [a, 1] : k <= 0 ? [b, 1] : [a, k, b];

function headPoint(u, v, grow = 1) {                // u around (face at .75), v top to bottom
  const a = (1 - u) * 2 * PI, t = v * PI, sy = C(t), sr = S(t), cx = C(a), cz = S(a), front = Math.max(0, cz);
  let rx = .081, rz = .097, y = sy * .113; if (sy < 0) { rx *= 1 - .3 * sy * sy; rz *= 1 - .12 * sy * sy; } else { rx *= 1 + .03 * sy; rz *= 1.02; }
  let x = cx * sr * rx, z = cz * sr * rz; const f8 = front ** 14, f3 = front ** 4;
  z += f8 * .024 * Math.exp(-(((sy + .12) / .15) ** 2)) + f8 * .010 * Math.exp(-(((sy - .08) / .14) ** 2));     // nose
  z += f3 * .006 * Math.exp(-(((sy - .22) / .09) ** 2)) - f3 * .005 * Math.exp(-(((sy - .06) / .08) ** 2)) * (1 - f8);   // brow, sockets
  z += front ** 6 * .007 * Math.exp(-(((sy + .42) / .09) ** 2)) + front ** 3 * .012 * Math.exp(-(((sy + .8) / .16) ** 2)); // lips, chin
  if (cz < 0 && sy < -.3) z *= .82; return [x * grow, 1.678 + y * grow, .012 + z * grow];
}

const cache = {};
function bodyGeometry(hair, sleeve) {
  const key = hair + (sleeve ? 'L' : 'S'); if (cache[key]) return cache[key]; const m = new Mesh();
  m.loft([[0, 1.525, -.004, .07, .068, [B.CHEST, 1]], [0, 1.5, -.004, .105, .078, [B.CHEST, 1]], [0, 1.47, -.002, .165, .098, [B.CHEST, 1], .9], [0, 1.42, .002, .192, .116, [B.CHEST, 1], .86], [0, 1.35, .008, .194, .13, [B.CHEST, 1], .86], [0, 1.26, .008, .18, .126, mixW(B.CHEST, .7, B.SPINE), .88], [0, 1.16, .004, .166, .116, mixW(B.SPINE, .9, B.CHEST), .9], [0, 1.06, .002, .163, .115, mixW(B.SPINE, .6, B.HIPS), .9], [0, .97, 0, .184, .134, mixW(B.HIPS, .8, B.SPINE), .92], [0, .89, 0, .198, .152, [B.HIPS, 1], .92]], 22, 'shirt');
  m.loft([[0, 1.6, .006, .052, .056, mixW(B.HEAD, .5, B.NECK)], [0, 1.555, .002, .055, .057, [B.NECK, 1]], [0, 1.5, -.004, .066, .062, mixW(B.NECK, .4, B.CHEST)]], 12, 'skin');
  m.grid(26, 20, 'face', headPoint, [B.HEAD, 1]);
  for (const s of [1, -1]) m.grid(6, 5, 'skin', (u, v) => { const a = u * 2 * PI, t = v * PI; return [s * (.081 + .009 * S(t) * Math.abs(C(a))), 1.672 + C(t) * .03, .004 + S(t) * S(a) * .018]; }, [B.HEAD, 1], s < 0);
  hairGeo(m, hair);
  for (const s of [1, -1]) {
    const L = s > 0, up = L ? B.LA : B.RA, fo = L ? B.LF : B.RF, ha = L ? B.LH : B.RH, x = s * .185, end = sleeve ? 1.0 : 1.255;
    const arm = [[x - s * .075, 1.478, 0, .03, .05, mixW(up, .15, B.CHEST)], [x - s * .022, 1.466, 0, .05, .064, mixW(up, .5, B.CHEST)], [x + s * .004, 1.43, 0, .054, .068, mixW(up, .82, B.CHEST)], [x + s * .012, 1.38, 0, .054, .065, [up, 1]], [x + s * .014, 1.31, 0, .055, .062, [up, 1]], [x + s * .014, 1.255, 0, .056, .062, [up, 1]]];
    if (sleeve) arm.push([x + s * .013, 1.16, 0, .047, .05, mixW(up, .5, fo)], [x + s * .013, 1.06, .002, .042, .045, [fo, 1]], [x + s * .014, .93, .002, .034, .037, [fo, 1]]);
    m.loft(arm, 14, 'sleeve', { capA: true });
    m.loft(sleeve ? [[x + s * .014, .94, .002, .029, .032, [fo, 1]], [x + s * .015, .9, .002, .026, .032, [ha, 1]]] : [[x + s * .013, 1.29, 0, .046, .052, [up, 1]], [x + s * .013, 1.21, 0, .042, .046, mixW(up, .8, fo)], [x + s * .013, 1.165, 0, .038, .041, mixW(up, .5, fo)], [x + s * .013, 1.1, .002, .041, .043, mixW(fo, .9, up)], [x + s * .014, 1.0, .002, .034, .037, [fo, 1]], [x + s * .015, .91, .002, .026, .031, mixW(fo, .6, ha)]], 12, 'skin');
    m.loft([[x + s * .015, .92, .002, .025, .031, mixW(fo, .4, ha)], [x + s * .015, .875, .004, .022, .043, [ha, 1]], [x + s * .013, .83, .008, .022, .045, [ha, 1]], [x + s * .008, .785, .013, .019, .038, [ha, 1]], [x + s * .002, .755, .017, .011, .022, [ha, 1]]], 10, 'hand', { capB: true });
    const T = L ? B.LT : B.RT, K = L ? B.LS : B.RS, F = L ? B.LFT : B.RFT, h = s * .097;
    m.loft([[s * .055, .97, 0, .108, .116, [B.HIPS, 1]], [s * .072, .89, 0, .108, .122, mixW(T, .12, B.HIPS)], [h, .82, .002, .1, .118, mixW(T, .6, B.HIPS)], [h + s * .004, .74, .003, .1, .113, [T, 1]], [h + s * .006, .65, .004, .104, .114, [T, 1]], [h + s * .006, .605, .004, .107, .117, [T, 1]]], 16, 'shorts', { capA: false });
    m.loft([[h, .7, .004, .083, .09, [T, 1]], [h, .6, .006, .072, .08, [T, 1]], [h + s * .003, .535, .008, .06, .066, mixW(T, .8, K)], [h + s * .003, .49, .01, .056, .062, mixW(T, .5, K)], [h + s * .003, .45, .004, .053, .057, mixW(K, .85, T)], [h + s * .003, .41, -.002, .053, .056, [K, 1]]], 14, 'skin');
    m.loft([[h + s * .003, .435, .001, .056, .06, mixW(K, .95, T)], [h + s * .004, .39, -.006, .059, .064, [K, 1]], [h + s * .004, .33, -.012, .059, .065, [K, 1]], [h + s * .003, .25, -.008, .049, .053, [K, 1]], [h + s * .002, .16, -.002, .038, .042, [K, 1]], [h, .1, 0, .036, .042, mixW(K, .5, F)], [h, .06, .002, .036, .044, [F, 1]]], 14, 'sock');
    const foot = [[-.062, .05, .012, .02], [-.05, .052, .033, .046], [-.01, .054, .037, .054], [.05, .045, .041, .043], [.11, .034, .046, .032], [.16, .029, .042, .026], [.195, .025, .026, .018], [.206, .023, .008, .008]];
    m.grid(12, foot.length - 1, 'boot', (u, v) => { const r = foot[Math.round(v * (foot.length - 1))], a = u * 2 * PI; return [h + C(a) * r[2], Math.max(.004, r[1] + S(a) * r[3]), r[0], u, v]; }, [F, 1]);
  }
  return cache[key] = m.build();
}
function hairGeo(m, style) {
  if (style === 0) return; const line = [0, .37, .44, .40, .46, .42, .43][style], g = [1, 1.045, 1.10, 1.24, 1.09, 1.07, 1.12][style];
  const hash = (a, b) => { const v = S(a * 127.1 + b * 311.7) * 43758.5; return v - Math.floor(v); };
  m.grid(26, 10, 'hair', (u, v) => {
    const f = Math.max(0, C((u - .75) * 2 * PI)), bk = Math.max(0, -C((u - .75) * 2 * PI)), edge = f > 0 ? lerp(line + .03, .305, Math.min(1, f * 1.9) ** 1.3) : lerp(line + .03, .6, Math.min(1, bk * 1.6)), vv = v * edge, end = v > .97 ? 1.0 : 1; let k = lerp(g, 1.012, v ** 5) * end;
    if (style === 3 || style === 6) k += (hash(Math.round(u * 26) % 26, Math.round(v * 10)) - .5) * (v < .95 ? .07 : 0);
    const [x, y, z] = headPoint(u, vv, k); let dy = 0; if (style === 5) dy = Math.max(0, 1 - Math.abs(x) / .03) * .022 * (1 - v); if (style === 2) dy = f * (1 - v) * .016; return [x, y + dy, z, u, v]; }, [B.HEAD, 1]);
  if (style === 4) m.grid(10, 8, 'hair', (u, v) => { const a = u * 2 * PI, t = v * PI; return [S(t) * C(a) * .036, 1.715 - C(t) * -.045, -.108 + S(t) * S(a) * .034]; }, [B.HEAD, 1], true);
}

// ---- painting ----------------------------------------------------------------
export const SKINS = ['#f3cdb0', '#e6b593', '#d19d77', '#b27a52', '#8a5a3a', '#603c27', '#432a1d'], HAIRS = ['#17120f', '#2e2018', '#5a3a22', '#a67c45', '#d3b27a'], BOOTS = ['#f4f5f7', '#15161a', '#ff4d2e', '#3ad0c0', '#e8e04a', '#e84a9b'];
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), mixC = (a, b, k) => { const x = hex(a), y = hex(b); return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], k)))})`; };
const lum = c => { const [r, g, b] = hex(c); return (r * .3 + g * .59 + b * .11) / 255; };
export const skinAt = k => { const f = clamp(k, 0, 1) * (SKINS.length - 1), i = Math.min(SKINS.length - 2, Math.floor(f)); return '#' + [0, 1, 2].map(j => Math.round(lerp(hex(SKINS[i])[j], hex(SKINS[i + 1])[j], f - i)).toString(16).padStart(2, '0')).join(''); };

export function paintAtlas(kit, look, num, name, size, gk = false) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.scale(size / 1024, size / 1024);
  const box = (r, f) => { g.save(); g.beginPath(); g.rect(...UV[r]); g.clip(); g.translate(UV[r][0], UV[r][1]); f(UV[r][2], UV[r][3]); g.restore(); }, fill = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const fabric = (w, h, k = .026) => { for (let i = 0; i < 90; i++) { const x = Math.random() * w, y = Math.random() * h; g.strokeStyle = Math.random() < .5 ? `rgba(0,0,0,${k})` : `rgba(255,255,255,${k})`; g.lineWidth = 3 + Math.random() * 9; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 30 * (Math.random() - .5), y + 30, x + 40 * (Math.random() - .5), y + 60 + Math.random() * 60); g.stroke(); } };
  box('shirt', (w, h) => {
    fill(kit.shirt, 0, 0, w, h); const t = kit.trim;
    if (kit.style === 'stripes') for (let i = 0; i < 16; i += 2) fill(t, i * w / 16 + w / 64, 0, w / 16, h);
    if (kit.style === 'hoops') for (let i = 1; i < 8; i += 2) fill(t, 0, h * (.18 + i * .1), w, h * .07);
    if (kit.style === 'halves') { fill(t, w * .25, 0, w * .5, h); }
    if (kit.style === 'band') fill(t, 0, h * .38, w, h * .11);
    if (kit.style === 'sash') { g.fillStyle = t; for (const x of [0, w / 2]) { g.beginPath(); g.moveTo(x + 20, h * .12); g.lineTo(x + 75, h * .12); g.lineTo(x + w / 2 - 20, h * .92); g.lineTo(x + w / 2 - 75, h * .92); g.fill(); } }
    fill(t, 0, 0, w, 26); fill(t, 0, h - 12, w, 12); fabric(w, h);
    const ink = lum(kit.shirt) > .55 ? '#15171c' : '#ffffff', panel = kit.style !== 'plain';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (panel) { g.fillStyle = kit.shirt; g.beginPath(); g.roundRect(w * .25 - 72, h * .2, 144, h * .52, 12); g.fill(); }
    g.fillStyle = ink; g.font = '800 44px "Sofia Sans Extra Condensed","Arial Narrow",sans-serif'; const put = (t, x, y, mw) => { g.save(); g.translate(x, y); g.scale(.6, 1); g.fillText(t, 0, 0, mw); g.restore(); }; put((name || '').toUpperCase().slice(0, 14), w * .25, h * .235, 250);
    g.font = '900 235px "Sofia Sans Extra Condensed","Arial Narrow",sans-serif'; put(num ?? '', w * .25, h * .5, 290);
    if (panel) { g.fillStyle = kit.shirt; g.beginPath(); g.ellipse(w * .75, h * .5, 24, 36, 0, 0, 7); g.fill(); }
    g.fillStyle = ink; g.font = '900 62px "Sofia Sans Extra Condensed","Arial Narrow",sans-serif'; put(num ?? '', w * .75, h * .5);
    g.fillStyle = t; g.beginPath(); g.moveTo(w * .665, h * .27); g.lineTo(w * .7, h * .27); g.lineTo(w * .7, h * .335); g.lineTo(w * .6825, h * .37); g.lineTo(w * .665, h * .335); g.fill();
  });
  box('sleeve', (w, h) => { fill(kit.style === 'halves' ? kit.trim : kit.shirt, 0, 0, w, h); if (kit.style === 'stripes') for (let i = 0; i < 8; i += 2) fill(kit.trim, i * w / 8, 0, w / 8, h); if (kit.style === 'hoops') fill(kit.trim, 0, h * .55, w, h * .16); fill(kit.trim, 0, h - 22, w, 22); fabric(w, h); });
  box('shorts', (w, h) => { fill(kit.shorts, 0, 0, w, h); fill(kit.trim, w * .47, 0, 16, h); fill(kit.trim, 0, h - 14, w, 14); fabric(w, h, .034); g.fillStyle = lum(kit.shorts) > .55 ? '#15171c' : '#fff'; g.font = '800 60px "Arial Narrow",sans-serif'; g.fillText(num ?? '', w * .66, h * .75); });
  box('sock', (w, h) => { fill(kit.socks, 0, 0, w, h); fill(lum(kit.socks) > .5 && kit.trim === kit.socks ? '#222' : kit.trim, 0, h * .06, w, h * .1); fill('rgba(0,0,0,.05)', 0, h * .5, w, h * .5); });
  box('boot', (w, h) => { const b = BOOTS[look.boots]; fill(b, 0, 0, w, h); fill(lum(b) > .5 ? '#20232b' : '#f2f2f2', 0, h * .4, w, 22); fill('#1a1b1f', w * .55, 0, w * .42, h); for (let i = 0; i < 4; i++) fill('#fff', w * .12 + 6, h * (.45 + i * .07), w * .28, 5); });
  const skin = skinAt(look.skin), dark = mixC(skin, '#2a0f08', .28), hair = HAIRS[look.skin > .55 ? look.hairC % 2 : look.hairC];
  box('skin', (w, h) => { fill(skin, 0, 0, w, h); for (let i = 0; i < 40; i++) { g.fillStyle = i % 2 ? 'rgba(120,40,20,.04)' : 'rgba(255,230,200,.05)'; g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 20 + Math.random() * 40, 0, 7); g.fill(); } });
  box('hand', (w, h) => { fill(gk ? '#f3f3f3' : skin, 0, 0, w, h); if (gk) { fill(kit.trim, 0, h * .3, w, h * .14); fill('#ff5a3c', 0, h * .7, w, h * .1); } else for (let i = 0; i < 9; i++) fill(dark, w * i / 9, h * .62, 4, h * .38); });
  box('hair', (w, h) => { fill(hair, 0, 0, w, h); for (let i = 0; i < 500; i++) { g.strokeStyle = i % 2 ? 'rgba(255,240,220,.10)' : 'rgba(0,0,0,.22)'; g.lineWidth = 1.5; const x = Math.random() * w, y = Math.random() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - .5) * 14, y + 34); g.stroke(); } });
  box('face', (w, h) => {
    fill(skin, 0, 0, w, h); const X = w * .75, Y = q => h * Math.acos(clamp(q, -1, 1)) / PI;            // same mapping as headPoint
    const blot = (x, y, rx, ry, col) => { const q = g.createRadialGradient(0, 0, 0, 0, 0, 1); q.addColorStop(0, col); q.addColorStop(1, 'rgba(0,0,0,0)'); g.save(); g.translate(x, y); g.scale(rx, ry); g.fillStyle = q; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore(); };
    const ey = Y(.08), sh = look.skin > .6 ? 'rgba(20,5,0,.34)' : 'rgba(110,45,25,.30)'; blot(X, Y(-.3), 120, 60, look.skin > .6 ? 'rgba(90,30,20,.12)' : 'rgba(230,110,80,.16)');
    if (look.hair === 0) blot(X - w * .5, h * .2, w * .6, 60, 'rgba(0,0,0,.16)'); else { g.fillStyle = hair; g.globalAlpha = .55; g.fillRect(0, h * .3, w * .5 - 14, h * .22); g.fillRect(w - 6, h * .3, 6, h * .2); g.globalAlpha = 1; }
    for (const s of [-1, 1]) {
      const x = X + s * 25; blot(x, ey, 19, 12, sh); g.fillStyle = '#f2ede6'; g.beginPath(); g.ellipse(x, ey, 9.5, 4.4, 0, 0, 7); g.fill(); g.fillStyle = ['#3a2415', '#2a1a10', '#4a6a86', '#5a6b3a'][look.skin > .4 ? 0 : (look.hairC + look.boots) % 4]; g.beginPath(); g.arc(x, ey, 4.2, 0, 7); g.fill(); g.fillStyle = '#050505'; g.beginPath(); g.arc(x, ey, 2, 0, 7); g.fill(); g.fillStyle = '#fff'; g.fillRect(x + 1, ey - 2.4, 1.6, 1.6);
      g.strokeStyle = 'rgba(25,10,5,.85)'; g.lineWidth = 2; g.beginPath(); g.ellipse(x, ey + .5, 10.5, 5.2, 0, PI * 1.05, PI * 1.95); g.stroke(); g.strokeStyle = hair; g.globalAlpha = .85; g.lineWidth = 5; g.beginPath(); g.moveTo(x - 13, ey - 11 + (s > 0 ? 1 : 2)); g.quadraticCurveTo(x, ey - 17, x + 13, ey - 11 + (s > 0 ? 2 : 1)); g.stroke(); g.globalAlpha = 1;
      blot(X + s * 9, Y(-.2), 7, 5, sh); blot(X + s * 48, Y(-.35), 26, 40, 'rgba(60,20,10,.10)');
    }
    const my = Y(-.43); if (look.beard) { g.save(); g.filter = 'blur(7px)'; g.globalAlpha = .5; g.fillStyle = hair; g.beginPath(); g.moveTo(X - 66, Y(-.05)); g.quadraticCurveTo(X - 56, Y(-.62), X - 36, h * .97); g.lineTo(X + 36, h * .97); g.quadraticCurveTo(X + 56, Y(-.62), X + 66, Y(-.05)); g.quadraticCurveTo(X + 42, Y(-.34), X + 24, Y(-.3)); g.lineTo(X - 24, Y(-.3)); g.quadraticCurveTo(X - 42, Y(-.34), X - 66, Y(-.05)); g.fill(); g.restore(); }
    g.fillStyle = mixC(skin, look.skin > .55 ? '#5a2a28' : '#b1463f', .5); g.beginPath(); g.ellipse(X, my, 17, 5.5, 0, 0, 7); g.fill(); g.strokeStyle = 'rgba(60,15,10,.75)'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(X - 17, my); g.quadraticCurveTo(X, my + 2.5, X + 17, my); g.stroke();
  });
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ---- posing --------------------------------------------------------------------
const kf = (t, ...k) => { if (t <= k[0]) return k[1]; for (let i = 2; i < k.length; i += 2) if (t < k[i]) { const a = (t - k[i - 2]) / (k[i] - k[i - 2]), e = a * a * (3 - 2 * a); return lerp(k[i - 1], k[i + 1], e); } return k[k.length - 1]; };
const NCH = 17 * 3 + 6;                               // joint eulers, then root: y, pitch, roll, yaw, spare, spare

export class Figure {
  constructor(shadows = true) {
    this.root = new THREE.Group(); this.tilt = new THREE.Group(); this.root.add(this.tilt); this.bones = BONES.map(([, x, y, z]) => { const b = new THREE.Bone(); b.position.set(x, y, z); return b; }); BONES.forEach(([p], i) => p >= 0 && this.bones[p].add(this.bones[i]));
    this.mat = new THREE.MeshStandardMaterial({ roughness: .72, metalness: 0, envMapIntensity: .55 }); this.cur = new Float32Array(NCH); this.tgt = new Float32Array(NCH); this.ph = Math.random() * 6; this.shadows = shadows; this.idle = Math.random() * 9; this.key = '';
  }
  dress(kit, d, size, gk) {
    const key = [kit.shirt, kit.trim, kit.style, d.name, d.num, size].join(); if (key === this.key) return; this.key = key; const old = this.mat.map; this.mat.map = paintAtlas(kit, d.look, d.num, d.last, size, gk); old?.dispose(); this.mat.needsUpdate = true;
    const geo = bodyGeometry(d.look.hair, d.look.sleeve || gk); if (!this.mesh) { this.mesh = new THREE.SkinnedMesh(geo, this.mat); this.mesh.add(this.bones[0]); this.tilt.add(this.mesh); this.root.updateMatrixWorld(true); this.mesh.bind(new THREE.Skeleton(this.bones)); this.mesh.castShadow = this.shadows; this.mesh.receiveShadow = false; this.mesh.frustumCulled = false; } else this.mesh.geometry = geo;
    this.scale = d.look.h / 1.825; this.root.scale.set(this.scale * (.97 + (d.phy - 60) * .0012), this.scale, this.scale * (.97 + (d.phy - 60) * .0012));
  }
  // q: view player. ctx: {held, ball, ready}
  pose(q, dt, ctx) {
    const T = this.tgt; T.fill(0); const R = (b, x, y = 0, z = 0) => { T[b * 3] = x; T[b * 3 + 1] = y; T[b * 3 + 2] = z; }, add = (b, x, y = 0, z = 0) => { T[b * 3] += x; T[b * 3 + 1] += y; T[b * 3 + 2] += z; }, Y = 51, PT = 52, RL = 53, YW = 54;
    const s = Math.hypot(q.vx, q.vz), fw = q.vx * C(q.f) + q.vz * S(q.f), lat = -q.vx * S(q.f) + q.vz * C(q.f); this.idle += dt; const run = clamp(s / 8.5, 0, 1), act = q.act, t = q.actT, stride = lerp(1.25, 3.9, clamp(s / 9, 0, 1)), dirn = fw < -.4 ? -1 : 1;
    this.ph += dirn * s / stride * 2 * PI * dt; const f = this.ph, mv = clamp(s / 1.2, 0, 1), Am = lerp(.42, .98, run) * mv * (dirn < 0 ? .6 : 1), Kn = lerp(.75, 1.75, run) * mv, sw = clamp(Math.abs(lat) / (s + .1), 0, 1) * mv;
    // locomotion
    const leg = (o, th, sh, ft, sd) => { const a = f + o, h = Am * S(a) * (1 - sw * .5) + .12 * run, k = .14 + Kn * Math.max(0, C(a + .25)) ** 1.25 + (S(a) < 0 ? .1 * run : 0); R(th, -h - k * .12, 0, sd * .03 + S(a) * sw * .28 * Math.sign(lat)); R(sh, k); R(ft, -.12 + h * .15 + Math.max(0, -S(a)) * .55 * mv); };
    leg(0, B.LT, B.LS, B.LFT, 1); leg(PI, B.RT, B.RS, B.RFT, -1);
    const ar = lerp(.35, .95, run) * mv, el = -lerp(.35, 1.55, clamp(s / 5, 0, 1)); R(B.LA, ar * S(f) + .1 * run, 0, .16 + .1 * run); R(B.RA, -ar * S(f) + .1 * run, 0, -.16 - .1 * run); R(B.LF, el - .25 * S(f) * run); R(B.RF, el + .25 * S(f) * run);
    R(B.HIPS, .02 + .07 * run, S(f) * -.12 * mv, C(f) * .03 * mv); R(B.SPINE, .04 + .1 * run, S(f) * .14 * mv); R(B.CHEST, .03 + .06 * run, S(f) * .1 * mv); R(B.NECK, -.05 - .1 * run); R(B.HEAD, -.04 - .06 * run);
    T[RL] = clamp((this.turn || 0) * s * .012, -.22, .22);
    if (s < 1.2) { const k = 1 - s / 1.2, br = S(this.idle * 1.7) * .02, w = S(this.idle * .55) * .05; add(B.CHEST, br * k); add(B.LA, .04 * k + br, 0, .05 * k); add(B.RA, .04 * k - br, 0, -.05 * k); add(B.HIPS, 0, w * k, 0); add(B.LT, 0, 0, .06 * k); add(B.RT, 0, 0, -.06 * k); add(B.LF, -.18 * k); add(B.RF, -.18 * k); }
    if (ctx.ready && s < 3) { add(B.HIPS, .3); add(B.LT, -.75); add(B.RT, -.75); add(B.LS, .75); add(B.RS, .75); add(B.LA, -.4, 0, .35); add(B.RA, -.4, 0, -.35); add(B.LF, -.8); add(B.RF, -.8); add(B.LT, 0, 0, .14); add(B.RT, 0, 0, -.14); add(B.NECK, -.25); }
    if (ctx.look != null) { add(B.HEAD, 0, ctx.look * .55); add(B.NECK, 0, ctx.look * .35); }
    let rate = 16, air = false, free = false;
    if (act === A.KICK || act === A.PASS) {
      rate = 34; const k = act === A.KICK ? 1 : .62, u = act === A.KICK ? t : t * 1.25;
      R(B.RT, kf(u, 0, .35 * k, .09, .95 * k, .19, -.95 * k, .3, -1.55 * k, .5, -.1), 0, act === A.PASS ? -.12 : -.18); R(B.RS, kf(u, 0, .7 * k, .09, 1.75 * k, .18, .15, .3, .05, .5, .3)); R(B.RFT, act === A.PASS ? .1 : .7, act === A.PASS ? -.9 : 0);
      R(B.LT, kf(u, 0, -.35, .15, -.12, .5, .1)); R(B.LS, .3); R(B.LA, kf(u, 0, .2, .1, -.6 * k, .3, .5 * k, .5, 0), 0, .9 * k); R(B.RA, kf(u, 0, -.1, .1, .3, .3, -.5 * k, .5, 0), 0, -.75 * k); R(B.LF, -.5); R(B.RF, -.6);
      R(B.HIPS, kf(u, 0, -.05, .1, -.16 * k, .28, .14 * k, .5, .05), kf(u, 0, -.1, .09, -.5 * k, .28, .45 * k, .5, 0)); R(B.SPINE, kf(u, 0, 0, .1, -.1, .28, .28 * k, .5, .08), kf(u, 0, .1, .09, .4 * k, .28, -.35 * k, .5, 0)); R(B.HEAD, .18);
    } else if (act === A.TACKLE) { rate = 30; const k = kf(t, 0, 0, .12, 1, .3, 1, .5, 0); add(B.RT, -.95 * k, 0, -.1); T[B.RS * 3] = lerp(T[B.RS * 3], .15, k); add(B.LT, .25 * k); add(B.LS, .55 * k); add(B.HIPS, -.12 * k); add(B.LA, 0, 0, .8 * k); add(B.RA, 0, 0, -.8 * k); }
    else if (act === A.SLIDE) {
      rate = 26; const k = kf(t, 0, 0, .16, 1, .72, 1, 1.12, 0), up = kf(t, .72, 0, .95, 1, 1.15, 0); T[PT] = -1.12 * k; T[RL] = .3 * k; free = k > .1; T[Y] = lerp(.93, .24, k); R(B.RT, lerp(-.2, -.42, k), 0, -.12); R(B.RS, lerp(.3, .08, k)); R(B.RFT, -.35); R(B.LT, lerp(-.2, -.75, k) - up * .5, 0, .25); R(B.LS, lerp(.3, 1.85, k)); R(B.SPINE, .55 * k); R(B.CHEST, .3 * k); R(B.NECK, .3 * k); R(B.LA, .5 * k, 0, .8); R(B.RA, 1.0 * k, 0, -.7); R(B.LF, -.5); R(B.RF, -.25);
    } else if (act === A.FALL) {
      rate = 20; const k = kf(t, 0, 0, .34, 1, 1.25, 1, 1.85, 0), r = kf(t, .3, 0, .8, 1); free = k > .1; T[Y] = lerp(.93, .15, k); T[PT] = 1.42 * k; T[RL] = lerp(0, .5, r) * k; R(B.LT, -.3 * k, 0, .15); R(B.RT, .1, 0, -.15); R(B.LS, .9 * k); R(B.RS, .35); R(B.LA, -2.2 * k, 0, .5); R(B.RA, -1.7 * k, 0, -.6); R(B.LF, -.7); R(B.RF, -.8); R(B.SPINE, -.15 * k); R(B.NECK, -.4 * k);
    } else if (act === A.STUMBLE) { rate = 20; const k = kf(t, 0, 0, .2, 1, .7, 0); add(B.HIPS, .5 * k); add(B.SPINE, .25 * k); add(B.LA, -1 * k, 0, .7 * k); add(B.RA, -1.2 * k, 0, -.7 * k); }
    else if (act === A.HEADER) { rate = 26; air = q.y > .05; const u = t / .75, k = kf(u, 0, 0, .3, 1, .5, -1, .75, 0); R(B.SPINE, -.28 * k); R(B.CHEST, -.2 * k); R(B.NECK, -.3 * k); R(B.HEAD, -.15 * k); R(B.LA, -.9, 0, .9); R(B.RA, -.9, 0, -.9); R(B.LF, -1.1); R(B.RF, -1.1); if (air) { R(B.LT, .15, 0, .06); R(B.RT, -.15, 0, -.06); R(B.LS, .8); R(B.RS, .6); R(B.LFT, .5); R(B.RFT, .5); } }
    else if (act === A.DIVE) {
      rate = 32; const sg = q.adir * (C(q.f) > 0 ? 1 : -1), k = kf(t, 0, 0, .2, .75, .42, 1, .95, 1, 1.32, 0), hi = clamp(q.ay, 0, 1.6) / 1.6; free = true; T[RL] = sg * lerp(1.42, .85, hi) * k; T[Y] = lerp(.93, t < .55 ? .55 + hi * .3 : .17, k); const near = sg > 0 ? B.RA : B.LA, far = sg > 0 ? B.LA : B.RA, z = sg > 0 ? -1 : 1; R(near, -.35 * k, 0, z * lerp(.3, 2.85, k)); R(far, -.5 * k, 0, -z * lerp(.3, 2.5, k)); R(sg > 0 ? B.RF : B.LF, -.12); R(sg > 0 ? B.LF : B.RF, -.35); R(sg > 0 ? B.RT : B.LT, -.35 * k, 0, z * .1); R(sg > 0 ? B.RS : B.LS, .75 * k); R(sg > 0 ? B.LT : B.RT, -.1, 0, -z * .35 * k); R(sg > 0 ? B.LS : B.RS, .3); R(B.SPINE, 0, 0, sg * -.12 * k); R(B.HEAD, 0, 0, sg * -.3 * k);
    } else if (act === A.SKILL) { rate = 30; const k = S(clamp(t / .5, 0, 1) * PI), o = S(t * 14); add(B.HIPS, .1 * k, o * .35 * k, 0); add(B.RT, -.4 * k, 0, -.45 * Math.max(0, o) * k); add(B.LT, -.3 * k, 0, .45 * Math.max(0, -o) * k); add(B.LA, 0, 0, .6 * k); add(B.RA, 0, 0, -.6 * k); T[RL] += o * .2 * k * q.adir; }
    else if (act === A.THROW) { rate = 24; const k = kf(t, 0, 0, .12, 0, .3, 1, .6, 1); R(B.LA, lerp(-2.85, -1.25, k), 0, -.12); R(B.RA, lerp(-2.85, -1.25, k), 0, .12); R(B.LF, lerp(-1.0, -.1, k)); R(B.RF, lerp(-1.0, -.1, k)); R(B.SPINE, lerp(-.25, .3, k)); R(B.CHEST, lerp(-.15, .15, k)); }
    else if (act === A.CATCH) { rate = 26; R(B.LA, -1.6, 0, -.1); R(B.RA, -1.6, 0, .1); R(B.LF, -.5); R(B.RF, -.5); }
    else if (act === A.CELEBRATE) {
      rate = 14; const j = Math.abs(S(t * 5.2)), v = q.adir | 0;
      if (v === 2) { free = t < 9; const k = kf(t, 0, 0, .4, 1); T[Y] = lerp(.93, .47, k); R(B.LT, -.1, 0, .16); R(B.RT, -.1, 0, -.16); R(B.LS, 1.65 * k); R(B.RS, 1.65 * k); R(B.LFT, .8 * k); R(B.RFT, .8 * k); R(B.SPINE, -.25 * k); R(B.LA, -.5, 0, 2 * k); R(B.RA, -.5, 0, -2 * k); R(B.NECK, -.3); }
      else if (v === 1) { T[Y] = j * .28; R(B.LA, -2.7 + j * .3, 0, .35); R(B.RA, -2.7 + j * .3, 0, -.35); R(B.LF, -.3); R(B.RF, -.3); R(B.LS, .2 + (1 - j) * .5); R(B.RS, .2 + (1 - j) * .5); R(B.LT, -.1 - (1 - j) * .3); R(B.RT, -.1 - (1 - j) * .3); R(B.NECK, -.25); air = j > .15; }
      else { R(B.LA, 0, 0, 1.45 + S(t * 3) * .1); R(B.RA, 0, 0, -1.45 - S(t * 3) * .1); R(B.LF, -.1); R(B.RF, -.1); R(B.CHEST, -.2); R(B.NECK, -.3); add(B.HIPS, 0, S(t * 1.5) * .3); }
    } else if (act === A.SAD) { const k = kf(t, 0, 0, .8, 1); add(B.NECK, .5 * k); add(B.HEAD, .25 * k); if (q.i % 3 === 0) { R(B.LA, -2.5 * k, 0, .75 * k); R(B.RA, -2.5 * k, 0, -.75 * k); R(B.LF, -2.1 * k); R(B.RF, -2.1 * k); } else if (q.i % 3 === 1) { R(B.LA, .45 * k, 0, .6 * k); R(B.RA, .45 * k, 0, -.6 * k); R(B.LF, -1.5 * k); R(B.RF, -1.5 * k); } }
    if (ctx.held && act !== A.THROW) { R(B.LA, -.75, 0, -.1); R(B.RA, -.75, 0, .1); R(B.LF, -1.05, 0, -.25); R(B.RF, -1.05, 0, .25); }

    const c = this.cur, k = Math.min(1, rate * dt); for (let i = 0; i < NCH; i++) c[i] += (T[i] - c[i]) * (i === Y && !free ? 1 : k); for (let i = 0; i < 17; i++) this.bones[i].rotation.set(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
    // plant the lower foot on the turf instead of letting it float
    const drop = (h, n) => .415 * C(h) + .41 * C(h + n) + .1 * 1, low = Math.max(drop(c[B.LT * 3] + c[0], c[B.LS * 3]), drop(c[B.RT * 3] + c[0], c[B.RS * 3])) + .02, hop = act ? 0 : Math.abs(C(f)) * .035 * run * mv;
    this.pel = this.pel ?? .95; const want = free ? c[Y] : air ? .95 + (act === A.CELEBRATE ? c[Y] : 0) : low + .03 + hop; this.pel += (want - this.pel) * Math.min(1, 24 * dt); this.bones[0].position.y = this.pel;
    this.tilt.rotation.set(0, 0, 0); this.bones[0].rotation.set(c[0] + c[PT], c[1], c[2] + c[RL]);
    const da = ((q.f - (this.pf ?? q.f) + PI * 3) % (2 * PI)) - PI; this.turn = lerp(this.turn || 0, da / Math.max(dt, .004), Math.min(1, 6 * dt)); this.pf = q.f;
    this.root.position.set(q.x, q.y || 0, q.z); this.root.rotation.y = PI / 2 - q.f; this.root.visible = !q.off;
  }
}
