// Turns match events into captions, optional speech, crowd reactions and sound.
const pick = a => a[Math.floor(Math.random() * a.length)];
const L = {
  shot: (e, T) => e.head ? pick([`${e.n} gets his head to it!`, `Header from ${e.n}!`]) : e.D > 24 ? pick([`${e.n} tries his luck from ${e.D} metres!`, `${e.n} lets fly from distance!`]) : pick([`${e.n} shoots!`, `Chance for ${e.n}!`, `${e.n} goes for goal!`]),
  save: e => e.dive ? pick([`What a save from ${e.n}!`, `${e.n} flies across to keep it out!`, `Superb stop by ${e.n}!`]) : pick([`Straight at ${e.n}.`, `${e.n} gathers it.`]),
  miss: e => e.near ? pick([`Inches wide from ${e.n}!`, `So close! ${e.n} can't believe it.`]) : pick([`${e.n} sends it off target.`, `Well wide from ${e.n}.`]),
  post: () => pick(['Off the woodwork!', 'It hits the frame of the goal!']), tackle: e => e.slide ? pick([`Perfectly timed slide by ${e.n}.`, `${e.n} slides in and wins it!`]) : pick([`${e.n} wins it back.`, `Strong challenge from ${e.n}.`]),
  foul: e => e.pen ? `Penalty! ${e.n} brings down ${e.v}!` : pick([`${e.n} catches ${e.v}. Free kick.`, `Foul by ${e.n} on ${e.v}.`]), yellow: e => `${e.n} goes into the book.`, red: e => e.second ? `A second yellow! ${e.n} is off!` : `Straight red! ${e.n} is sent off!`,
  offside: e => pick([`${e.n} strayed offside.`, `The flag is up against ${e.n}.`]), corner: (e, T) => `Corner to ${T[e.t].name}.`, block: e => `Blocked by ${e.n}!`, skill: e => pick([`Lovely footwork from ${e.n}.`, `${e.n} dances past his man.`]),
  goal: (e, T) => e.og ? `Own goal! It's gone in off ${e.n}! ${T[e.t].name} benefit.` : pick([`GOAL! ${e.n} scores for ${T[e.t].name}!`, `GOAL! ${e.n} finds the net!`, `It's in! ${e.n}! ${T[e.t].name} are celebrating!`]) + (e.as ? ` Set up by ${e.as}.` : ''),
  sub: (e, T) => `${T[e.t].short} change: ${e.in} replaces ${e.out}.`, added: e => `${e.n} minute${e.n > 1 ? 's' : ''} of added time.`, half: (e, T) => `Half-time: ${T[0].name} ${e.sc[0]}, ${T[1].name} ${e.sc[1]}.`, full: (e, T) => `Full-time! ${T[0].name} ${e.sc[0]}, ${T[1].name} ${e.sc[1]}.`,
  adapt: (e, T) => ({ drop: `${T[e.t].name} are dropping deeper to protect the space behind.`, flank: `${T[e.t].name} are shifting across to close that flank.`, press: `${T[e.t].name} are pressing higher now.`, shape: `${T[e.t].name} go back to their usual shape.` })[e.why], restart: (e, T) => e.k === 'penalty' ? `${e.n} steps up to take it…` : e.k === 'kickoff' ? '' : '',
};
const PRI = { goal: 9, red: 8, full: 8, half: 7, foul: 5, yellow: 6, save: 5, shot: 4, post: 6, miss: 4, added: 5, sub: 4, offside: 5, corner: 3, tackle: 1, block: 3, skill: 1, adapt: 2, restart: 4 };
export class Commentary {
  constructor(snd, set) { this.snd = snd; this.set = set; this.pr = 0; this.until = 0; this.boost = 0; this.side = 0; }
  handle(e, teams, now, caption) {
    const s = this.snd; switch (e.type) {
      case 'kick': s.kick(e.s); break; case 'whistle': s.whistle(e.long); break; case 'post': s.post(e.s); s.ooh(1); break; case 'goal': s.net(); setTimeout(() => s.roar(e.t === 0 ? 1 : .55), 120); this.boost = 1; this.side = e.t ? -1 : 1; break; case 'shot': this.boost = Math.max(this.boost, .7); this.side = e.t ? -.5 : .5; break;
      case 'save': e.dive ? s.ooh(1) : s.clap(); break; case 'miss': e.near ? s.ooh(1) : s.groan(); break; case 'foul': s.groan(); this.boost = Math.max(this.boost, .5); break; case 'red': case 'yellow': s.ooh(.6); break; case 'corner': s.clap(); this.boost = Math.max(this.boost, .45); break; case 'tackle': s.touch(); if (e.slide) s.clap(); break; case 'restart': if (e.k === 'kickoff') s.whistle(); break; }
    const f = L[e.type]; if (!f) return; const p = PRI[e.type] || 1; if (now < this.until && p < this.pr) return; if (p < 2 && Math.random() < .55) return; const t = f(e, teams); if (!t) return; this.pr = p; this.until = now + 1700 + p * 230; caption(t, p);
    if (this.set.voice && 'speechSynthesis' in window && p > 2) { if (p > 5) speechSynthesis.cancel(); if (!speechSynthesis.speaking || p > 5) { const u = new SpeechSynthesisUtterance(t.replace('GOAL!', 'Goooal!')); u.rate = 1.12 + p * .01; u.pitch = 1 + p * .02; u.lang = 'en-GB'; u.volume = this.set.volume; speechSynthesis.speak(u); } }
  }
  excite(v, dt) { this.boost = Math.max(0, this.boost - dt * (v.phase === 4 ? .05 : .22)); const near = Math.max(0, (Math.abs(v.b.x) - 25) / 27); const x = Math.min(1, .14 + near * .3 + this.boost); this.side *= Math.exp(-dt * (v.phase === 4 ? 0 : .5)); this.snd.level(x); return x; }
}
