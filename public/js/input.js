// Keyboard, mouse, gamepad and touch, all reduced to one input packet per player.
// Actions carry a sequence number and are resent until acknowledged by newer ones, so a lost network packet never eats a shot.
export const KEYMAP = {
  kb1: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], sprint: ['ShiftLeft'], pass: ['KeyJ'], shoot: ['KeyK'], lob: ['KeyL'], through: ['KeyI'], fin: ['KeyU'], skill: ['Space'], switch: ['KeyQ'] },
  kb2: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], sprint: ['ShiftRight', 'Numpad0'], pass: ['Comma', 'Numpad1'], shoot: ['Period', 'Numpad2'], lob: ['Slash', 'Numpad3'], through: ['Semicolon', 'Numpad5'], fin: ['KeyM', 'Numpad4'], skill: ['Quote', 'Numpad6'], switch: ['BracketRight', 'Numpad9'] },
};
const ACTS = { pass: 'p', shoot: 's', lob: 'l', through: 't' }, RATE = { pass: 1.25, shoot: 1.15, lob: 1.1, through: 1.25 }, PAD = { pass: 0, shoot: 1, lob: 2, through: 3, switch: 4, fin: 5, press: 6, sprint: 7 };
const down = new Set(), tap = new Set(), mdown = new Set(), mtap = new Set();
const keys = { has: k => down.has(k) || tap.has(k) }, mouse = { has: k => mdown.has(k) || mtap.has(k) };        // a quick tap between two frames still counts
export const endFrame = () => { tap.clear(); mtap.clear(); }; export const touch = { x: 0, z: 0, b: new Set() };
let live = false; export const setLive = v => { live = v; if (!v) { down.clear(); mdown.clear(); endFrame(); touch.b.clear(); } };
const typing = e => /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '');
addEventListener('keydown', e => { if (typing(e)) return; if (live && /^(Arrow|Space|Quote|Slash|Tab)/.test(e.code)) e.preventDefault(); if (!e.repeat) tap.add(e.code); down.add(e.code); }); addEventListener('keyup', e => down.delete(e.code)); addEventListener('blur', () => { down.clear(); mdown.clear(); });
addEventListener('mousedown', e => { if (live && e.target.id === 'gl') { mdown.add(e.button); mtap.add(e.button); } }); addEventListener('mouseup', e => mdown.delete(e.button)); addEventListener('contextmenu', e => { if (live) e.preventDefault(); });
export const pads = () => [...(navigator.getGamepads?.() || [])].filter(Boolean);

export class Controller {
  constructor(devices) { this.dev = devices; this.acts = []; this.seq = Math.floor((Date.now() - 1.7e12) / 50); this.ch = null; this.held = {}; this.out = { mx: 0, mz: 0, sprint: 0, press: 0, acts: this.acts }; this.used = {}; }
  read() {
    const h = {}; let x = 0, z = 0; const K = n => { const m = KEYMAP[n]; x += m.right.some(k => keys.has(k)) - m.left.some(k => keys.has(k)); z += m.down.some(k => keys.has(k)) - m.up.some(k => keys.has(k)); for (const a of ['sprint', 'pass', 'shoot', 'lob', 'through', 'fin', 'skill', 'switch']) if (m[a].some(k => keys.has(k))) h[a] = 1; };
    for (const d of this.dev) {
      if (KEYMAP[d]) K(d); else if (d === 'mouse') { if (mouse.has(0)) h.pass = 1; if (mouse.has(2)) h.shoot = 1; if (mouse.has(1)) h.through = 1; }
      else if (d === 'touch') { x += touch.x; z += touch.z; for (const b of touch.b) h[b] = 1; if (Math.hypot(touch.x, touch.z) > .92) h.sprint = 1; }
      else if (d.startsWith('pad')) { const p = pads()[+d[3]]; if (!p) continue; const dz = v => Math.abs(v) < .18 ? 0 : v; x += dz(p.axes[0] || 0); z += dz(p.axes[1] || 0); if (p.buttons[14]?.pressed) x--; if (p.buttons[15]?.pressed) x++; if (p.buttons[12]?.pressed) z--; if (p.buttons[13]?.pressed) z++; for (const a in PAD) if (p.buttons[PAD[a]]?.pressed || p.buttons[PAD[a]]?.value > .4) h[a] = 1; if (Math.hypot(p.axes[2] || 0, p.axes[3] || 0) > .7) { h.skill = 1; this.rs = [p.axes[2], p.axes[3]]; } if (p.buttons[9]?.pressed) h.start = 1; }
    }
    const l = Math.hypot(x, z); if (l > 1) { x /= l; z /= l; } return { x, z, h };
  }
  // yaw: camera heading, so "up" is always away from the viewer. defending: opponents have the ball.
  poll(dt, yaw, defending) {
    const { x, z, h } = this.read(), c = Math.cos(yaw), s = Math.sin(yaw), mx = -z * c - x * s, mz = -z * s + x * c, was = this.held, o = this.out, down = k => h[k] && !was[k]; o.mx = +mx.toFixed(2); o.mz = +mz.toFixed(2); o.sprint = h.sprint ? 1 : 0; o.press = (h.press || (defending && h.pass)) ? 1 : 0; if (o.sprint && (x || z)) this.used.sprint = 1;
    const emit = (type, pw = 0, fin = 0, ax = o.mx, az = o.mz) => { this.acts.push([++this.seq, type, +pw.toFixed(2), fin, +ax.toFixed(2), +az.toFixed(2)]); if (this.acts.length > 5) this.acts.shift(); };
    if (down('switch')) emit('w'); if (down('skill')) { if (defending) emit('w'); else if (this.rs) { const [a, b] = this.rs; emit('x', 0, 0, -b * c - a * s, -b * s + a * c); this.rs = null; } else emit('x'); }
    if (defending && !this.ch) { if (down('shoot')) emit('k'); if (down('lob')) emit('d'); if (down('through')) emit('w'); }
    else for (const k in ACTS) if (down(k) && !this.ch) this.ch = { k, v: .08, fin: 0 };
    if (this.ch) { const q = this.ch; q.v = Math.min(1, q.v + dt * RATE[q.k]); if (h.fin) q.fin = 1; if (!h[q.k] || (q.v >= 1 && q.k === 'shoot')) { emit(ACTS[q.k], q.v, q.fin); this.ch = null; if (h[q.k]) h[q.k] = 1; } }
    this.held = h; this.start = down('start'); return o;
  }
  get charge() { return this.ch ? this.ch.v : 0; }
}
