// nodemethods.js — ElementTree-like navigation shared by both parsers
// (tools/xmlparse.js and tools/xmlstream.js produce the same node shape).
'use strict';

function findall(el, tag) {
  if (!el._byTag) {
    el._byTag = new Map();
    for (const c of el.children) {
      const list = el._byTag.get(c.tag);
      if (list) list.push(c); else el._byTag.set(c.tag, [c]);
    }
  }
  return el._byTag.get(tag) || [];
}

/** ElementTree findtext("./tag") — first direct child's text, or null.
 * Python returns '' for an empty element (<title></title>), null only when
 * the child is missing; the exporter marks empty elements text=null, so
 * callers that need Python's ''-for-empty must coalesce themselves. */
function findtext(el, tag) {
  const list = findall(el, tag);
  if (!list.length) return null;
  const t = list[0].text;
  return t === undefined ? null : t;
}

/** ElementTree find("./tag") — first direct child or null. */
function find(el, tag) {
  const list = findall(el, tag);
  return list.length ? list[0] : null;
}

/** ElementTree iter(tag) — all descendants with this tag, document order. */
function* iter(el, tag) {
  for (const c of el.children) {
    if (c.tag === tag) yield c;
    yield* iter(c, tag);
  }
}

/** Release child DOM (call once a section has been fully imported). */
function release(el) {
  el.children.length = 0;
  el._byTag = null;
}

module.exports = { findall, findtext, find, iter, release };