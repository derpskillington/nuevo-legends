// xmlparse.js — minimal streaming XML parser for DF legends exports.
//
// DF output is machine-generated and extremely regular (verified against the
// samples): no entity references, no comments, no CDATA, no processing
// instructions inside the document, attributes never contain quotes that
// matter. This parser handles exactly that shape:
//   - elements <tag>, </tag>, <tag/>
//   - attributes with " or ' quoted values (entity-decoded: &amp; &lt; &gt;
//     &quot; &apos; and numeric &#dd; / &#xhh;)
//   - text nodes with the same entity decoding
//
// Performance: the parser is incremental — it consumes the document in
// chunks (default 8 MB) and builds nodes without ever scanning the whole
// string from position 0 (the naive O(n²) scan was unusable on 270 MB
// exports). Element text is accumulated with an array + join.
//
// Not supported (and never present in DF exports): comments, CDATA, DOCTYPE,
// namespaces, mixed-encoding inputs. Anything unexpected throws, so the
// server's Python fallback can take over instead of silently misparsing.
'use strict';

const { findall, findtext, find, iter, release } = require('./nodemethods');

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, ent) => {
    if (ent[0] === '#') {
      const cp = ent[1] === 'x' || ent[1] === 'X'
        ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return NAMED[ent] !== undefined ? NAMED[ent] : m;
  });
}

const CHUNK = 8 << 20; // 8 MB

/**
 * Parse an XML document given as a string or array of string chunks into a
 * node tree ({tag,index,text,attrs,children} — same shape as
 * tools/xmlstream.js so the importer is parser-agnostic).
 * @param {string|string[]} input document text (already decoded + ctrl-stripped)
 * @returns Node root element
 */
function parseXml(input) {
  const chunks = typeof input === 'string' ? [input] : input;
  const root = newNode('#document', null);
  const stack = [root];
  let consumedRootOpen = false;
  let ci = 0;          // chunk index
  let i = 0;           // offset within chunks[ci]
  let cur = chunks[0]; // current chunk string

  const nextChunk = () => {
    // returns false at end of input
    ci++;
    if (ci >= chunks.length) return false;
    cur = chunks[ci];
    i = 0;
    return true;
  };

  outer: for (;;) {
    // find next '<' starting at i in the current chunk; cross chunk
    // boundaries when a chunk holds no tag start
    let lt = cur.indexOf('<', i);
    while (lt === -1) {
      // whole rest of this chunk is text
      if (i < cur.length) attachText(stack[stack.length - 1], cur.slice(i));
      if (!nextChunk()) break outer;
      lt = cur.indexOf('<', 0);
      i = 0;
      if (lt !== -1) break;
      // no '<' anywhere in this chunk: consume it as text, advance
      attachText(stack[stack.length - 1], cur);
      if (!nextChunk()) break outer;
      lt = cur.indexOf('<', 0);
    }

    // after the root element closed, trailing text is ignored (DF exports
    // end with '\r\n' after </df_world>). Only check once we've consumed
    // at least the root's opening tag.
    if (stack.length === 1 && consumedRootOpen) break outer;

    if (lt > i) attachText(stack[stack.length - 1], cur.slice(i, lt));

    // find tag end '>' respecting quoted attribute values; tags may span
    // chunks in theory (never in DF output, but handle it). When the input
    // is a single string wrapped as [text], trailing junk after the root
    // element (e.g. '\n') must not throw — stop at the root's close instead.
    let j = lt + 1;
    let quote = 0;
    const startChunk = ci;
    const tagStart = lt;
    let tagEnd;
    for (;;) {
      let found = -1;
      for (; j < cur.length; j++) {
        const c = cur[j];
        if (quote) { if (c === quote) quote = 0; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') { found = j; break; }
      }
      if (found !== -1) { j = found; tagEnd = ci; break; }
      if (!nextChunk()) {
        // no '>' remains: if we're outside the root element already (stack
        // back at the document wrapper), trailing text is fine — stop.
        if (stack.length === 1) break outer;
        throw new Error('unterminated tag at offset ' + tagStart);
      }
      // continue scanning in the new chunk; j restarts at 0
      j = 0;
    }

    const inner = startChunk === tagEnd
      ? cur.slice(lt + 1, j)
      : chunks[startChunk].slice(lt + 1) +
        (tagEnd > startChunk + 1 ? chunks.slice(startChunk + 1, tagEnd).join('') : '') +
        chunks[tagEnd].slice(0, j);
    i = j + 1;
    // `inner` may span chunk boundaries; everything downstream (tag name,
    // attributes, self-close detection) works on this single string, so no
    // further cross-chunk splicing is needed.

    if (inner[0] === '/') {
      // closing tag: pop, verifying the tag matches
      const closeTag = inner.slice(1).trim();
      const top = stack[stack.length - 1];
      if (top.tag !== closeTag) {
        throw new Error('mismatched close tag </' + closeTag + '> vs <' + top.tag + '>');
      }
      syncText(top);
      stack.pop();
      continue;
    }
    if (inner[0] === '?') continue;               // <?xml ...?>
    if (inner[0] === '!') {
      // Comments, CDATA and DOCTYPE are unsupported (and never present in DF
      // exports — verified: zero `<!` in all samples): the generic tag scan
      // can't delimit them correctly — a comment's first '>' may sit inside
      // its content, CDATA content would become markup — so refuse loudly;
      // the server's Python fallback (expat) handles all of them.
      const kind = inner.startsWith('!--') ? 'comment'
        : inner.startsWith('![CDATA[') ? 'CDATA' : 'doctype/other';
      throw new Error(`unsupported ${kind} near offset ${tagStart}`);
    }

    const selfClose = inner[inner.length - 1] === '/';
    const body = selfClose ? inner.slice(0, -1) : inner;

    // tag name
    let k = 0;
    while (k < body.length && !/[\s/>]/.test(body[k])) k++;
    const tag = body.slice(0, k);
    if (!tag) throw new Error('empty tag name near offset ' + tagStart);

    // attributes
    const attrs = {};
    let hasAttrs = false;
    const attrRe = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let am;
    while ((am = attrRe.exec(body.slice(k)))) {
      attrs[am[1]] = decodeEntities(am[3] !== undefined ? am[3] : am[4]);
      hasAttrs = true;
    }

    const parent = stack[stack.length - 1];
    const node = newNode(tag, hasAttrs ? attrs : null);
    parent.children.push(node);
    if (!selfClose) {
      stack.push(node);
      // root element opened: stack is [#document, root]
      if (stack.length === 2) consumedRootOpen = true;
    }
  }

  // malformed-input guard: every opened element must be closed by EOF
  if (stack.length > 1 && consumedRootOpen)
    throw new Error('unclosed element <' + stack[stack.length - 1].tag + '>');

  return root.children[0];
}

// Node shape is kept flat and cheap: ~8M nodes on a 270 MB export, so all
// methods live on ONE shared prototype — per-node closures (the previous
// shape: 5 function objects + contexts per node) dominated heap usage and
// pushed a 270 MB import past V8's default ~4 GB old-space limit. Text
// fragments accumulate in an ARRAY (string += on a hot parent like df_world
// would be O(n²)); .text is materialized when the element closes (syncText),
// entity-decoded after join.
const NodeProto = {
  findall(t) { return findall(this, t); },
  findtext(t) { return findtext(this, t); },
  find(t) { return find(this, t); },
  *iter(t) { yield* iter(this, t); },
  release() { release(this); },
};

function newNode(tag, attrs) {
  const node = Object.create(NodeProto);
  node.tag = tag;
  node.text = null;
  node.attrs = attrs;
  node.children = [];
  node._byTag = null;
  node._frags = null;
  return node;
}

/** Materialize accumulated fragments into .text (idempotent). Entity-decode
 * AFTER joining: an entity split across a chunk boundary (`&am` | `p;`) only
 * decodes as a whole — per-fragment decoding would miss it. */
function syncText(el) {
  if (el._frags !== null) {
    const joined = el._frags.join('');
    el.text = joined.includes('&') ? decodeEntities(joined) : joined;
    el._frags = null;
  }
}

// Text accumulation: raw fragments; decoded once at materialization so
// chunk-split entities survive (see syncText).
function attachText(el, frag) {
  if (!frag) return;
  if (el._frags === null) el._frags = [frag];
  else el._frags.push(frag);
}

module.exports = { parseXml, decodeEntities };