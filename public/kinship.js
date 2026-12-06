// Legends Tome — family tree kinship labels.
// computeKinship(t) maps every figure id in a /api/figures/:id/tree payload
// to its relationship term relative to the focused figure ("mother",
// "first cousin", "wife", …). Pure function of the payload — no DOM — so
// tests/kinship.test.js can exercise it directly under node.

'use strict';

function computeKinship(t) {
  const nodes = new Map(t.nodes.map(n => [n.id, n]));
  const parentOf = new Map(); // child id -> Set of parent ids
  for (const e of t.edges) {
    if (!parentOf.has(e.to)) parentOf.set(e.to, new Set());
    parentOf.get(e.to).add(e.from);
  }

  // Shortest step path from the focus over parent/child and spouse links:
  // U = one generation up, D = one generation down, S = spouse/partner.
  const adj = new Map();
  const link = (a, b, step) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push([b, step]);
  };
  for (const e of t.edges) { link(e.from, e.to, 'D'); link(e.to, e.from, 'U'); }
  for (const s of t.spouseEdges) { link(s.a, s.b, 'S'); link(s.b, s.a, 'S'); }

  const prev = new Map([[t.focus, null]]);
  let frontier = [t.focus];
  while (frontier.length) {
    const next = [];
    for (const cur of frontier) {
      for (const [to, step] of adj.get(cur) || []) {
        if (!prev.has(to)) { prev.set(to, [cur, step]); next.push(to); }
      }
    }
    frontier = next;
  }

  const labels = new Map();
  for (const id of nodes.keys()) {
    if (id === t.focus || !prev.has(id)) continue;
    const steps = [];
    const path = [id];
    for (let cur = id; prev.get(cur); cur = prev.get(cur)[0]) {
      steps.unshift(prev.get(cur)[1]);
      path.unshift(prev.get(cur)[0]);
    }
    labels.set(id, kinshipTerm(steps.join(''), path, id, nodes, parentOf));
  }
  return labels;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth',
  'seventh', 'eighth', 'ninth', 'tenth'];
const great = n => 'great-'.repeat(Math.max(0, n));

function kinshipTerm(s, path, id, nodes, parentOf) {
  return s.includes('S')
    ? marriageTerm(s, nodes.get(id).sex)
    : bloodTerm(s, path, id, nodes, parentOf);
}

// Common parents of two figures — distinguishes full from half relations.
function sharedParentCount(a, b, parentOf) {
  const pa = parentOf.get(a);
  if (!pa) return 0;
  let n = 0;
  for (const p of parentOf.get(b) || []) if (pa.has(p)) n++;
  return n;
}

// s is the focus-relative step string ('U'/'D' only). a U-steps and b D-steps
// mean the nearest common ancestor sits a generations above the focus and b
// above the target; gen = a - b is the target's generation offset.
function bloodTerm(s, path, id, nodes, parentOf) {
  const fem = nodes.get(id).sex === 'F';
  let a = 0, b = 0;
  for (const c of s) { if (c === 'U') a++; else b++; }
  const gen = a - b;
  if (b === 0) {
    if (a === 1) return fem ? 'mother' : 'father';
    return great(a - 2) + (fem ? 'grandmother' : 'grandfather');
  }
  if (a === 0) {
    if (b === 1) return fem ? 'daughter' : 'son';
    return great(b - 2) + (fem ? 'granddaughter' : 'grandson');
  }
  if (gen === 0) {
    if (a === 1) {
      // sibling: full when both parents are shared, half when one
      const shared = sharedParentCount(path[0], id, parentOf);
      if (shared >= 2) return fem ? 'sister' : 'brother';
      if (shared === 1) return fem ? 'half-sister' : 'half-brother';
      return 'sibling';
    }
    return cousinTerm(a - 1, 0);
  }
  if (gen > 0) {
    if (b === 1) {
      // aunt/uncle line: the target is a child of the ancestor at path[a];
      // half when path[a-1] (the focus's own line through that ancestor)
      // shares only one parent with the target.
      const half = sharedParentCount(path[a - 1], id, parentOf) === 1;
      return (half ? 'half-' : '') + great(a - 2) + (fem ? 'aunt' : 'uncle');
    }
    return cousinTerm(b - 1, gen);
  }
  if (a === 1) {
    // nephew/niece line: descendant of the focus's sibling (path[1])
    const k = b - 2;
    const pre = k <= 0 ? '' : k === 1 ? 'grand-' : great(k - 1) + 'grand-';
    return pre + (fem ? 'niece' : 'nephew');
  }
  return cousinTerm(a - 1, -gen);
}

function cousinTerm(deg, removed) {
  const ord = ORDINALS[deg - 1] || `${deg}th`;
  if (!removed) return `${ord} cousin`;
  const rem = removed === 1 ? 'once' : removed === 2 ? 'twice'
    : removed === 3 ? 'thrice' : `${removed} times`;
  return `${ord} cousin ${rem} removed`;
}

// s is the focus-relative step string containing exactly one S (spouse/partner
// link). pre/post are the blood steps before/after it.
function marriageTerm(s, sex) {
  const fem = sex === 'F', male = sex === 'M';
  const i = s.indexOf('S');
  if (i !== s.lastIndexOf('S')) return 'relative by marriage'; // two marriages on one path
  const pre = s.slice(0, i), post = s.slice(i + 1);
  if (pre === '') {
    // through the focus's own spouse/partner
    if (post === '') return fem ? 'wife' : male ? 'husband' : 'spouse';
    if (/^U+$/.test(post)) {
      const k = post.length;
      return k === 1 ? (fem ? 'mother-in-law' : 'father-in-law')
        : k === 2 ? (fem ? 'grandmother-in-law' : 'grandfather-in-law')
          : 'in-law';
    }
    if (/^D+$/.test(post)) {
      const k = post.length;
      return k === 1 ? (fem ? 'stepdaughter' : 'stepson')
        : k === 2 ? (fem ? 'step-granddaughter' : 'step-grandson')
          : 'relative by marriage';
    }
    if (post === 'UD') return fem ? 'sister-in-law' : 'brother-in-law';
    return 'relative by marriage';
  }
  if (post === '') {
    // married into the focus's own blood line
    if (pre === 'U') return fem ? 'stepmother' : 'stepfather';
    if (pre === 'D') return fem ? 'daughter-in-law' : 'son-in-law';
    if (pre === 'UD') return fem ? 'sister-in-law' : 'brother-in-law'; // sibling's spouse
    if (pre === 'UUD') return (fem ? 'aunt' : 'uncle') + ' by marriage'; // aunt/uncle's spouse
    return 'relative by marriage';
  }
  if (pre === 'U' && post === 'D') return fem ? 'stepsister' : 'stepbrother';
  return 'relative by marriage';
}