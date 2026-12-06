// kinship.test.js — unit tests for public/kinship.js (family tree
// relationship labels). Run: node tests/kinship.test.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// load the browser script as-is and pull computeKinship out of it
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'kinship.js'), 'utf8');
const computeKinship = new Function(`${src}\nreturn computeKinship;`)();

let fail = 0;
function check(name, got, want) {
  if (got !== want) { fail++; console.error(`FAIL ${name}\n  got:  ${got}\n  want: ${want}`); }
}

// payload shaped like /api/figures/:id/tree: parent→child edges plus spouse
// edges; nodes carry id/name/sex like the API.
function payload(nodes, edges, spouseEdges, focus) {
  return {
    focus,
    nodes: nodes.map(([id, name, sex]) => ({ id, name, sex, birthYear: 100, deathYear: null, civilized: 1 })),
    edges: edges.map(([from, to]) => ({ from, to, rel: 'child' })),
    spouseEdges: spouseEdges.map(([a, b]) => ({ key: `${Math.min(a, b)}-${Math.max(a, b)}`, a: Math.min(a, b), b: Math.max(a, b) })),
  };
}

// Family 1 — rooted at Focus (7), five generations deep:
//   Greatgran(1)+Greatgram(2) → Grandpa(3)+Grandma(4) → Father(5)+Mother(6) → Focus(7)+Wife(8)
//   Mgramp(30)+Mgram(31) → Mother(6), UncleM(13)
//   Father's siblings: UncleP(11), AuntP(12)+AuntH(32) → CousA(14)+CousAH(36) → CousA2(24)
//   UncleP+UncleW(33) → CousU(15)
//   Greatgran's children: Gaunt(25, full sib of Grandpa), Haunt(26, half via 1 only)
//   Father+Stepmom(16) → Halfsis(17)+Halfbro(49); Halfsis+NephF(50) → Nephew(18)+GgnW(51) → Ggneph(19)
//   Father+Mother → Fullsis(27); Focus+Wife → Sonny(9)+SonW(37) → Gdau(29), Daughterny(10)
//   Wife's parents: WifesDa(20)+WifesMa(21) → Wife(8), WifesBro(22); Wife+other → Stepson(23)
//   Focus+Lover(28, sex '?'); Loner(38) unreachable.
const F1_NODES = [
  [1, 'Greatgran', 'M'], [2, 'Greatgram', 'F'],
  [3, 'Grandpa', 'M'], [4, 'Grandma', 'F'],
  [5, 'Father', 'M'], [6, 'Mother', 'F'],
  [7, 'Focus', 'M'], [8, 'Wife', 'F'],
  [9, 'Sonny', 'M'], [10, 'Daughterny', 'F'],
  [11, 'UncleP', 'M'], [12, 'AuntP', 'F'],
  [13, 'UncleM', 'M'], [14, 'CousA', 'F'], [15, 'CousU', 'M'],
  [16, 'Stepmom', 'F'], [17, 'Halfsis', 'F'], [49, 'Halfbro', 'M'],
  [18, 'Nephew', 'M'], [19, 'Ggneph', 'M'],
  [20, 'WifesDa', 'M'], [21, 'WifesMa', 'F'], [22, 'WifesBro', 'M'],
  [23, 'Stepson', 'M'], [24, 'CousA2', 'F'],
  [25, 'Gaunt', 'F'], [26, 'Haunt', 'F'],
  [27, 'Fullsis', 'F'], [28, 'Lover', '?'],
  [29, 'Gdau', 'F'],
  [30, 'Mgramp', 'M'], [31, 'Mgram', 'F'],
  [32, 'AuntH', 'M'], [33, 'UncleW', 'F'],
  [36, 'CousAH', 'M'], [50, 'NephF', 'M'], [51, 'GgnW', 'F'],
  [37, 'SonW', 'F'], [38, 'Loner', '?'],
];
const F1_EDGES = [
  [1, 3], [2, 3],                 // Grandpa
  [1, 25], [2, 25],               // Gaunt — Grandpa's full sister
  [1, 26],                        // Haunt — Grandpa's half-sibling (1 only)
  [3, 5], [4, 5],                 // Father
  [3, 11], [4, 11],               // UncleP
  [3, 12], [4, 12],               // AuntP
  [30, 6], [31, 6],               // Mother
  [30, 13], [31, 13],             // UncleM
  [5, 7], [6, 7],                 // Focus
  [5, 27], [6, 27],               // Fullsis
  [5, 17], [16, 17],              // Halfsis — Father + Stepmom
  [5, 49],                        // Halfbro — Father only
  [17, 18], [18, 19],             // Nephew, Ggneph
  [50, 18], [51, 19],             // NephF, GgnW — Nephew's and Ggneph's fathers
  [7, 9], [8, 9], [7, 10], [8, 10],
  [8, 23],                        // Stepson — Wife's child by another father
  [9, 29],                        // Gdau
  [12, 14], [32, 14],             // CousA
  [11, 15], [33, 15],             // CousU
  [14, 24], [36, 24],             // CousA2
  [20, 8], [21, 8],               // Wife's parents
  [20, 22], [21, 22],             // WifesBro
];
const F1_SPOUSES = [
  [1, 2], [3, 4], [5, 6], [5, 16], [7, 8], [7, 28],
  [11, 33], [12, 32], [14, 36], [17, 50], [18, 51],
  [9, 37], [20, 21], [30, 31],
];

{
  const labels = computeKinship(payload(F1_NODES, F1_EDGES, F1_SPOUSES, 7));
  check('focus carries no label', labels.has(7), false);
  check('unreachable node carries no label', labels.has(38), false);
  const want = {
    1: 'great-grandfather', 2: 'great-grandmother',
    3: 'grandfather', 4: 'grandmother',
    5: 'father', 6: 'mother',
    8: 'wife', 28: 'spouse',
    9: 'son', 10: 'daughter',
    11: 'uncle', 12: 'aunt', 13: 'uncle',
    14: 'first cousin', 15: 'first cousin',
    16: 'stepmother', 17: 'half-sister', 49: 'half-brother', 27: 'sister',
    18: 'nephew', 19: 'grand-nephew',
    20: 'father-in-law', 21: 'mother-in-law', 22: 'brother-in-law',
    32: 'uncle by marriage', 33: 'aunt by marriage',
    50: 'brother-in-law', 51: 'relative by marriage',
    23: 'stepson', 24: 'first cousin once removed',
    25: 'great-aunt', 26: 'half-great-aunt',
    29: 'granddaughter',
  };
  for (const [id, term] of Object.entries(want)) check(`label ${id}`, labels.get(Number(id)), term);
}

// Family 2 — cousin degrees and removals: Focus2(46) ← Par(45) ← GG(47) ←
// GreatGramp(40); GreatGramp also → Z(41) → W(42) → Y(43) → YC(44) → YCC(48).
// Y is Focus2's second cousin (UUUDDD), YC once removed, YCC twice removed.
{
  const nodes = [
    [40, 'GreatGramp', 'M'], [41, 'Z', 'M'], [42, 'W', 'F'],
    [43, 'Y', 'M'], [44, 'YC', 'F'], [45, 'Par', 'M'],
    [46, 'Focus2', 'M'], [47, 'GG', 'M'], [48, 'YCC', 'M'],
  ];
  const edges = [[40, 47], [40, 41], [47, 45], [45, 46], [41, 42], [42, 43], [43, 44], [44, 48]];
  const labels = computeKinship(payload(nodes, edges, [], 46));
  check('second cousin', labels.get(43), 'second cousin');
  check('second cousin once removed', labels.get(44), 'second cousin once removed');
  check('second cousin twice removed', labels.get(48), 'second cousin twice removed');
}

if (fail) { console.error(`kinship: ${fail} check(s) failed`); process.exit(1); }
console.log('kinship: all checks passed');