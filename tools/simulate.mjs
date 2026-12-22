import { Match } from '../public/shared/match.js';
import { TEAMS } from '../public/shared/teams.js';
const N = +process.argv[2] || 10, diff = +(process.argv[3] ?? 2), half = +(process.argv[4] || 3);
const agg = {}; let g = [0, 0], cards = 0, worst = 0; const ph = {}, kinds = {};
for (let i = 0; i < N; i++) {
  const m = new Match({ teams: [TEAMS[i % 20].id, TEAMS[(i * 7 + 3) % 20].id], halfMin: half, difficulty: diff, seed: 100 + i, fast: true, skipIntro: true }); let q = 0, t0 = performance.now(), n = 0, stuck = 0;
  while (m.phase !== 6 && n < 60 * 60 * half * 6) { m.step(1 / 60); n++; ph[m.phase] = (ph[m.phase] || 0) + 1; for (const e of m.events) if (e.q > q) { q = e.q; kinds[e.type + (e.k ? ':' + e.k : '')] = (kinds[e.type + (e.k ? ':' + e.k : '')] || 0) + 1; }
    for (const p of m.P) if (!Number.isFinite(p.x + p.z + p.f)) throw Error('NaN player ' + p.i + ' tick ' + n); if (!Number.isFinite(m.ball.x + m.ball.y + m.ball.z)) throw Error('NaN ball'); }
  if (m.phase !== 6) console.log('DID NOT FINISH', m.phase, m.clock, m.sp); g[0] += m.score[0]; g[1] += m.score[1];
  for (const T of m.T) for (const k in T.st) agg[k] = (agg[k] || 0) + T.st[k] / (2 * N); worst = Math.max(worst, (performance.now() - t0) / n);
  console.log(m.T[0].data.short, m.score.join('-'), m.T[1].data.short, m.goals.map(x => x.n + (x.og ? '(og)' : '') + ' ' + x.m).join(', '));
}
console.log('per team:', Object.fromEntries(Object.entries(agg).map(([k, v]) => [k, +v.toFixed(2)])), 'goals/match', (g[0] + g[1]) / N, 'ms/step', worst.toFixed(3)); console.log('phases', ph); console.log(kinds);
