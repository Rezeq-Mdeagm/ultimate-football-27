// Original clubs and generic national sides. Every player is invented; no licensed names, crests or kits.
import { Rng, clamp } from './constants.js';

export const FORMATIONS = {                       // [role, depth 0..1 (back to front), width -1..1 (left to right)]
  '4-3-3':   [['GK',0,0],['LB',.1,-.86],['CB',0,-.3],['CB',0,.3],['RB',.1,.86],['CM',.45,-.45],['DM',.3,0],['CM',.45,.45],['LW',.92,-.85],['ST',1,0],['RW',.92,.85]],
  '4-4-2':   [['GK',0,0],['LB',.08,-.85],['CB',0,-.3],['CB',0,.3],['RB',.08,.85],['LM',.55,-.88],['CM',.4,-.26],['CM',.4,.26],['RM',.55,.88],['ST',1,-.22],['ST',.96,.22]],
  '4-2-3-1': [['GK',0,0],['LB',.08,-.86],['CB',0,-.3],['CB',0,.3],['RB',.08,.86],['DM',.32,-.26],['DM',.32,.26],['LW',.76,-.82],['AM',.72,0],['RW',.76,.82],['ST',1,0]],
  '3-5-2':   [['GK',0,0],['CB',.02,-.5],['CB',0,0],['CB',.02,.5],['LM',.48,-.95],['CM',.42,-.34],['DM',.28,0],['CM',.42,.34],['RM',.48,.95],['ST',1,-.22],['ST',.95,.22]],
  '5-3-2':   [['GK',0,0],['LB',.14,-.95],['CB',0,-.42],['CB',0,0],['CB',0,.42],['RB',.14,.95],['CM',.46,-.42],['DM',.34,0],['CM',.46,.42],['ST',1,-.22],['ST',.95,.22]],
};
export const LINE = { GK: 0, LB: 1, CB: 1, RB: 1, DM: 2, CM: 2, AM: 2, LM: 2, RM: 2, LW: 3, RW: 3, ST: 3 };

const W = {                                       // role weights: pace shooting passing dribbling defending physical
  GK: [-14,-40,-8,-22,-20,2], CB: [-8,-28,-8,-14,9,9], LB: [6,-16,0,0,4,0], RB: [6,-16,0,0,4,0], DM: [-5,-9,3,-2,6,6],
  CM: [-2,-3,6,3,-4,0], AM: [0,3,6,6,-22,-7], LM: [6,-2,3,5,-10,-4], RM: [6,-2,3,5,-10,-4], LW: [9,3,1,8,-28,-7], RW: [9,3,1,8,-28,-7], ST: [4,9,-6,2,-34,5],
};
const N = {
  en: ['Harlow,Whitcombe,Ashby,Tranter,Kellow,Merrick,Stanhope,Pryce,Oakden,Redfern,Lytton,Garrick,Holloway,Dunmore,Thackray,Wexley,Colby,Renshaw', 'J,T,O,M,L,R,C,D'],
  es: ['Arrieta,Belmonte,Cardosa,Montiel,Salvatierra,Quirós,Olmedo,Zubieta,Lizarra,Peñalba,Ferrán,Escobedo,Ibarra,Valcárcel,Ordaz,Rentería,Galarza,Taboada', 'A,J,P,D,I,M,S,R'],
  pt: ['Tavarinho,Belarmo,Caldeira,Monteiro,Amaral,Figueira,Lourenço,Saraiva,Vilaça,Barreto,Quintela,Azevedo,Rezende,Coutada,Mourão,Sampaio,Peixoto,Varela', 'B,G,R,T,V,L,D,E'],
  de: ['Aschbach,Brenner,Dornfeld,Eichholz,Falkner,Greifswald,Hartung,Kessling,Lindauer,Marquardt,Nebel,Ostermann,Rademacher,Steinhoff,Tiedemann,Vogt,Wendland,Zeller', 'L,J,F,N,T,K,M,S'],
  fr: ['Aubrac,Belleroche,Carrière,Delmas,Estève,Fontanel,Garnault,Joubert,Lacombe,Marchal,Noiret,Perrault,Rivoire,Sabatier,Tessier,Valmont,Diakhaté,Konéba', 'A,K,O,T,M,Y,L,C'],
  it: ['Albrizzi,Bellandi,Corvaia,Dolfin,Fabbriani,Gherardi,Lucarelli,Marangon,Nardelli,Orsatti,Pellizzari,Rinaldini,Santoro,Tedesco,Ugolini,Venturi,Zanardi,Moretto', 'F,G,L,M,N,A,S,D'],
  ar: ['Benhaddou,Chafiq,El Amrani,Fassi,Ghazali,Haddioui,Idrissi,Jaouhari,Kettani,Lahlou,Mansour,Naciri,Ouazzani,Rahmouni,Sabri,Tazi,Yacoubi,Ziani', 'A,Y,S,H,N,I,B,O'],
  ja: ['Aoyagi,Fukazawa,Hoshino,Iwasaki,Kanda,Kurosawa,Mizuhara,Morikawa,Nagase,Okabe,Sakamaki,Shirogane,Tachibana,Uemura,Wakatsuki,Yanagida,Hayami,Tsukino', 'R,K,T,H,D,S,Y,J'],
  nl: ['Van Aldert,Brouwink,De Haaf,Dijkema,Eversen,Geerling,Hoekman,Jonkers,Kuipers,Lammert,Oosterhof,Postma,Ruiter,Schouten,Terpstra,Verhulst,Wijnen,Zandstra', 'D,J,S,L,T,B,R,M'],
};
const K = (shirt, trim, shorts, socks, style = 'plain') => ({ shirt, trim, shorts, socks, style });
// id, name, short, language pool, rating, home kit, away kit, keeper colour, style of play, formation, skin tone range 0..1, stadium
const T = [
  ['ngc','Northgate City','NGC','en',85,K('#6db7ea','#ffffff','#ffffff','#6db7ea'),K('#1c2230','#d7f24b','#1c2230','#1c2230','sash'),'#f2a33a','possession','4-3-3',[0,.8],'Northgate Park','club'],
  ['cas','Castellan CF','CAS','es',86,K('#f7f7f4','#c9a24a','#f7f7f4','#f7f7f4'),K('#4a2a7a','#c9a24a','#4a2a7a','#4a2a7a'),'#33c27a','counter','4-3-3',[.1,.7],'Estadio Castellan','club'],
  ['hbu','Harbour United','HBU','en',83,K('#c8202f','#ffffff','#ffffff','#15161a'),K('#f0efe8','#c8202f','#15161a','#f0efe8'),'#46d3c4','press','4-2-3-1',[0,.8],'The Docks','club'],
  ['rhf','Rhein Falken','RHF','de',85,K('#d8172c','#ffffff','#d8172c','#d8172c','hoops'),K('#20242c','#d8172c','#20242c','#20242c'),'#e6e04a','press','4-2-3-1',[0,.6],'Falkenhorst','club'],
  ['mer','AC Meridiana','MER','it',83,K('#1b4fb5','#0d0e12','#0d0e12','#0d0e12','stripes'),K('#f4f4f0','#1b4fb5','#f4f4f0','#f4f4f0'),'#7ee06a','counter','3-5-2',[.05,.55],'Stadio Meridiana','club'],
  ['lum','Olympique Lumière','OLU','fr',84,K('#17224d','#e2273d','#17224d','#17224d','band'),K('#f6f3ec','#17224d','#f6f3ec','#e2273d'),'#f0c63c','possession','4-3-3',[.2,1],'Parc Lumière','club'],
  ['sol','Atlético Solano','SOL','es',82,K('#e63b2e','#ffffff','#1e3a8f','#e63b2e','stripes'),K('#123a3f','#f2c14e','#123a3f','#123a3f'),'#c5c9d1','counter','5-3-2',[.1,.7],'Campo Solano','club'],
  ['kes','Kestrel Rovers','KES','en',79,K('#f2b51d','#141518','#141518','#f2b51d','halves'),K('#2d6a4f','#ffffff','#2d6a4f','#ffffff'),'#e65aa0','direct','4-4-2',[0,.8],'Kestrel Lane','club'],
  ['mar','Sporting Maré','MAR','pt',81,K('#0f8a5f','#ffffff','#ffffff','#0f8a5f','hoops'),K('#111318','#0f8a5f','#111318','#111318'),'#f08c2e','possession','4-3-3',[.1,.9],'Estádio da Maré','club'],
  ['anv','Oranje Noord','ORN','nl',80,K('#ffffff','#d6283b','#ffffff','#ffffff','band'),K('#1b2f6b','#ffffff','#1b2f6b','#1b2f6b'),'#5fd0f0','press','4-3-3',[0,.8],'Noorderhaven','club'],
  ['bra','Brazil','BRA','pt',87,K('#f7d417','#12843f','#2156b8','#ffffff'),K('#2156b8','#f7d417','#ffffff','#2156b8'),'#9aa2ad','possession','4-2-3-1',[.2,1],'National Arena','nation'],
  ['arg','Argentina','ARG','es',87,K('#f5f8fa','#7cc0ea','#15181f','#f5f8fa','stripes'),K('#2c2f6e','#7cc0ea','#2c2f6e','#2c2f6e'),'#59c36a','possession','4-4-2',[.05,.5],'National Arena','nation'],
  ['fra','France','FRA','fr',88,K('#1c2f6e','#e8e8e8','#f3f3f3','#c8202f'),K('#f5f5f2','#1c2f6e','#1c2f6e','#f5f5f2'),'#f2cf3a','counter','4-2-3-1',[.2,1],'National Arena','nation'],
  ['eng','England','ENG','en',86,K('#f8f8f8','#1d2b57','#1d2b57','#f8f8f8'),K('#b81f2e','#f8f8f8','#b81f2e','#b81f2e'),'#4fc77a','possession','4-2-3-1',[0,.8],'National Arena','nation'],
  ['esp','Spain','ESP','es',87,K('#c21a26','#f4c22b','#1b2a55','#c21a26'),K('#f3efdf','#c21a26','#f3efdf','#f3efdf'),'#7fd6e8','possession','4-3-3',[.05,.7],'National Arena','nation'],
  ['ger','Germany','GER','de',85,K('#f7f7f7','#15161a','#15161a','#f7f7f7','band'),K('#1f3d36','#ffffff','#1f3d36','#1f3d36'),'#e5703a','press','4-2-3-1',[0,.7],'National Arena','nation'],
  ['por','Portugal','POR','pt',86,K('#a51226','#0f7a4a','#0f7a4a','#a51226'),K('#f4f4ee','#0f7a4a','#f4f4ee','#f4f4ee'),'#f1c531','counter','4-3-3',[.05,.8],'National Arena','nation'],
  ['mor','Morocco','MOR','ar',83,K('#b3202c','#12633f','#12633f','#b3202c'),K('#f4f4f1','#12633f','#f4f4f1','#f4f4f1'),'#e6d95a','counter','4-3-3',[.3,.8],'National Arena','nation'],
  ['jpn','Japan','JPN','ja',81,K('#1a3c9c','#ffffff','#1a3c9c','#1a3c9c'),K('#f7f7f7','#d5283c','#f7f7f7','#f7f7f7'),'#6fd36a','press','4-2-3-1',[.08,.3],'National Arena','nation'],
  ['usa','United States','USA','en',79,K('#f8f8f8','#c0263a','#1c2b58','#f8f8f8','hoops'),K('#1c2b58','#c0263a','#1c2b58','#1c2b58'),'#f3a63a','direct','4-3-3',[0,1],'National Arena','nation'],
];
const BENCH = ['GK','CB','RB','CM','AM','LW','ST'];

function build(t, ti) {
  const [id, name, short, pool, rating, home, away, gk, style, formation, skin, stadium, kind] = t;
  const r = new Rng(977 * (ti + 3)), sur = N[pool][0].split(','), ini = N[pool][1].split(',');
  for (let i = sur.length - 1; i > 0; i--) { const j = Math.floor(r.next() * (i + 1)); [sur[i], sur[j]] = [sur[j], sur[i]]; }
  const nums = { GK: [1, 13], CB: [4, 5, 15, 23], LB: [3, 21], RB: [2, 22], DM: [6, 16], CM: [8, 14, 18], AM: [10, 20], LM: [11, 17], RM: [7, 19], LW: [11, 17], RW: [7, 19], ST: [9, 24, 29] }, used = new Set();
  const roles = FORMATIONS[formation].map(f => f[0]).concat(BENCH);
  const star = 5 + Math.floor(r.next() * 6);
  const players = roles.map((role, i) => {
    const q = rating + (i === star ? 6 : 0) - (i > 10 ? 5 : 0) + r.gauss() * 2, w = W[role];
    const a = w.map(k => Math.round(clamp(q + k + r.gauss() * 3.4, 22, 97)));
    let num = nums[role].find(n => !used.has(n)); if (!num) { num = 25; while (used.has(num)) num++; } used.add(num);
    const gkq = role === 'GK' ? Math.round(clamp(q + r.gauss() * 2, 60, 95)) : 12;
    const ov = role === 'GK' ? gkq : Math.round(clamp(q, 55, 96));
    return { id: i, role, num, name: `${ini[Math.floor(r.next() * ini.length)]}. ${sur[i]}`, last: sur[i], ov, gk: gkq,
      pac: a[0], sho: a[1], pas: a[2], dri: a[3], def: a[4], phy: a[5],
      look: { skin: skin[0] + (skin[1] - skin[0]) * r.next(), hair: Math.floor(r.next() * 7), hairC: Math.floor(r.next() * 5), beard: r.next() < .35, h: 1.74 + (role === 'GK' || role === 'CB' ? .1 : 0) + r.next() * .12, boots: Math.floor(r.next() * 6), sleeve: r.next() < .25 } };
  });
  const avg = f => Math.round(f.reduce((s, x) => s + x, 0) / f.length), by = l => players.slice(0, 11).filter(p => LINE[p.role] === l).map(p => p.ov);
  return { id, name, short, rating, home, away, gkKit: K(gk, '#111418', gk, gk), style, formation, stadium, kind, players, att: avg(by(3)), mid: avg(by(2)), def: avg(by(1).concat(by(0))) };
}
export const TEAMS = T.map(build);
export const teamById = id => TEAMS.find(t => t.id === id) || TEAMS[0];

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export function kitClash(a, b) { const x = rgb(a.shirt), y = rgb(b.shirt); return Math.hypot((x[0] - y[0]) * .8, (x[1] - y[1]) * 1.2, (x[2] - y[2]) * .7) < 130; }
export const pickKits = (h, a) => [h.home, kitClash(h.home, a.home) ? a.away : a.home];
export const STYLE_TACTICS = {                    // mentality -2..2, line, width, press 0..1
  possession: { ment: 0, line: .6, width: .65, press: .6 }, counter: { ment: 0, line: .35, width: .55, press: .4 },
  press: { ment: 1, line: .75, width: .5, press: .9 }, direct: { ment: 0, line: .45, width: .7, press: .5 },
};
