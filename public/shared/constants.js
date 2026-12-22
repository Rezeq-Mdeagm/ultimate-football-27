// Pitch frame: x runs goal to goal, z runs touchline to touchline, y is up. Metres and seconds.
export const HL = 52.5, HW = 34;                 // half length, half width
export const GOAL_HW = 3.66, GOAL_H = 2.44, GOAL_D = 2.1, POST_R = 0.06;
export const BOX_D = 16.5, BOX_HW = 20.16, SIX_D = 5.5, SIX_HW = 9.16, SPOT = 11, CIRCLE_R = 9.15;
export const BALL_R = 0.11, DT = 1 / 60, G = 9.81;

// Player action codes. They travel in snapshots, so numbers must stay stable.
export const ACT = { NONE: 0, KICK: 1, PASS: 2, SLIDE: 3, TACKLE: 4, FALL: 5, HEADER: 6, DIVE: 7, HOLD: 8, THROW: 9, CELEBRATE: 10, SKILL: 11, STUMBLE: 12, SAD: 13, READY: 14, CATCH: 15 };
export const ACT_DUR = [0, .5, .38, 1.15, .5, 1.9, .75, 1.35, 99, .6, 99, .5, .7, 99, 99, .5];

export const PHASE = { INTRO: 0, SETUP: 1, PLAY: 2, DEAD: 3, GOAL: 4, HALF: 5, FULL: 6 };
export const PHASE_NAMES = ['intro', 'setup', 'play', 'dead', 'goal', 'half', 'full'];

export const DIFFICULTY = [
  { name: 'Beginner',     react: .72, err: 2.3,  tackle: .20, vision: .18, press: .25, speed: .88, gk: .55, adapt: 0 },
  { name: 'Amateur',      react: .5, err: 1.65,  tackle: .42, vision: .42, press: .45,  speed: .94, gk: .68, adapt: .3 },
  { name: 'Professional', react: .32, err: 1.15, tackle: .68, vision: .68, press: .68, speed: .98, gk: .82, adapt: .6 },
  { name: 'World Class',  react: .22, err: .92,  tackle: .86, vision: .86, press: .85, speed: 1.0, gk: .93, adapt: .85 },
  { name: 'Legendary',    react: .15, err: .75,  tackle: 1.0, vision: 1.0, press: 1.0, speed: 1.02, gk: 1.0, adapt: 1 },
];

export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const hyp = Math.hypot;
export const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export class Rng {                               // mulberry32: repeatable matches from a seed
  constructor(s) { this.s = s >>> 0; }
  next() { let t = this.s += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  range(a, b) { return a + (b - a) * this.next(); }
  gauss() { return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(6.283185 * this.next()); }
  pick(a) { return a[Math.floor(this.next() * a.length)]; }
  chance(p) { return this.next() < p; }
}
