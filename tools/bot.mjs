// A crude scripted "human": runs at goal, passes when crowded, shoots inside 20 m. Checks the human control path and difficulty curve.
import { Match } from '../public/shared/match.js';
const N = +process.argv[2] || 8;
for (const idle of [false, true]) for (const diff of [0, 2, 4]) {
  let g = [0, 0], s = [0, 0], w = 0;
  for (let i = 0; i < N; i++) { const m = new Match({ teams: ['hbu', 'lum'], humans: [true, false], difficulty: diff, halfMin: 3, seed: 40 + i, fast: true, skipIntro: true }); let q = 0, acts = [], n = 0, next = 0; const act = (t, p, x, z) => { acts.push([++q, t, p, 0, x, z]); if (acts.length > 5) acts.shift(); };
    while (m.phase !== 6 && n++ < 90000) { if (!idle && n % 6 === 0) { const p = m.P[m.T[0].active], d = m.dir[0], b = m.ball, near = m.nearOpp(p).d, D = Math.hypot(52.5 * d - p.x, p.z); let mx = 0, mz = 0, sprint = 1, press = 0; if (m.phase === 1) { if (n > next) { act(m.sp.direct || m.sp.type === 'penalty' ? 's' : 'p', .5, d, .4); next = n + 90; } } else if (m.owner === p.i) { mx = (52.5 * d - p.x) / D; mz = -p.z / D; if (n > next) { if (D < 20) { act('s', .55, d * .6, i % 2 ? .8 : -.8); next = n + 40; } else if (near < 2.5) { act(n % 3 ? 'p' : 't', .4, d * .8, p.z > 0 ? -.5 : .5); next = n + 40; } } } else { const l = Math.hypot(b.x - p.x, b.z - p.z) || 1; mx = (b.x - p.x) / l; mz = (b.z - p.z) / l; if (l < 1.6 && m.owner > 10 && n > next) { act('k', 0, 0, 0); next = n + 50; } } m.setInput(0, { mx, mz, sprint, press, acts }); } m.step(1 / 60); }
    g[0] += m.score[0]; g[1] += m.score[1]; s[0] += m.T[0].st.shots; s[1] += m.T[1].st.shots; w += m.score[0] > m.score[1]; }
  console.log(idle ? 'idle' : 'bot ', 'level', diff, 'goals/match', g.map(x => (x / N).toFixed(2)).join(' v '), 'shots', s.map(x => (x / N).toFixed(1)).join(' v '), 'bot wins', w);
}
