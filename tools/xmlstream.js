// xmlstream.js — consume the flat record stream produced by tools/export_dom.py
// and build a lightweight DOM with ElementTree-like navigation.
//
// Stream records (one per line, UTF-8):
//   H <depth> <index> <tag> <json attrs>   element start
//   T <json text>                          concatenated element text
//   F                                      element end
//   D                                      document end
//
// The exporter strips XML-illegal control chars before parsing, so the stream
// never contains literal newlines inside fields.
'use strict';

const { findall, findtext, find, iter, release } = require('./nodemethods');

/** A DOM node: { tag, index, text, attrs, children: [] } */
class Node {
  constructor(tag, index, attrs) {
    this.tag = tag;
    this.index = index;      // position among same-tag siblings at this depth
    this.text = null;        // concatenated text, or null if no text nodes
    this.attrs = attrs;      // object or null
    this.children = [];
    this._byTag = null;      // lazily built Map tag -> [children]
  }

  /** ElementTree findall("./tag") on direct children. */
  findall(tag) { return findall(this, tag); }

  /** ElementTree findtext("./tag") — first direct child's text, or null. */
  findtext(tag) { return findtext(this, tag); }

  /** ElementTree find("./tag") — first direct child or null. */
  find(tag) { return find(this, tag); }

  /** ElementTree iter(tag) — all descendants with this tag, document order. */
  *iter(tag) { yield* iter(this, tag); }

  /** Release child DOM (call once a section has been fully imported). */
  release() { release(this); }
}

/**
 * Parse a stream Buffer into a root Node tree.
 * @param {Buffer} buf UTF-8 stream contents
 * @returns {Node} root document element
 */
function parseStream(buf) {
  const root = new Node('#document', 0, null);
  const stack = [root];
  let pos = 0;
  const len = buf.length;

  while (pos < len) {
    // find end of line
    let e = buf.indexOf(0x0A, pos); // \n
    if (e === -1) e = len;
    const line = buf.toString('utf8', pos, e);
    pos = e + 1;

    const c = line.charCodeAt(0);
    if (c === 72 /* H */) {
      // H <depth> <index> <tag> <json attrs>
      const s1 = line.indexOf(' ', 2);
      const s2 = line.indexOf(' ', s1 + 1);
      const s3 = line.indexOf(' ', s2 + 1);
      const depth = +line.slice(2, s1);
      const index = +line.slice(s1 + 1, s2);
      const tag = line.slice(s2 + 1, s3);
      const attrsStr = line.slice(s3 + 1);
      const attrs = attrsStr === '{}' ? null : JSON.parse(attrsStr);
      const node = new Node(tag, index, attrs);
      stack[depth].children.push(node);
      stack[depth + 1] = node;
      stack.length = depth + 2;
    } else if (c === 84 /* T */) {
      const t = JSON.parse(line.slice(2));
      const node = stack[stack.length - 1];
      node.text = node.text === null ? t : node.text + t;
    } else if (c === 70 /* F */) {
      stack.pop();
    } else if (c === 68 /* D */) {
      break;
    }
  }

  return root.children[0]; // the df_world element
}

/**
 * Mirror of importer.py elem_to_obj(): repeated child tags become lists in
 * first-seen order. Key insertion order matches Python dict insertion order.
 *
 * Text semantics: mirrors Python's elem_to_obj `(el.text or "").strip()` —
 * no-text elements yield '' and leaf text is trimmed. (An earlier null
 * choice diverged on empty repeated children like <individual_merc/>;
 * verified against fixture and full-world parity dumps.)
 */
function elemToObj(el) {
  const obj = {};
  const add = (tag, val) => {
    if (tag in obj) {
      if (Array.isArray(obj[tag])) obj[tag].push(val);
      else obj[tag] = [obj[tag], val]; // promote scalar -> list
    } else {
      obj[tag] = val;
    }
  };
  for (const c of el.children) {
    if (c.children.length) add(c.tag, elemToObj(c));
    else add(c.tag, c.text !== null && c.text !== undefined ? c.text.trim() : '');
  }
  return obj;
}

module.exports = { Node, parseStream, elemToObj };