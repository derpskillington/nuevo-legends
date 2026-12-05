// xmlparse.test.js — unit tests for tools/xmlparse.js (the DF-legends XML
// subset parser). Run: node tests/xmlparse.test.js
'use strict';
const { parseXml } = require('../tools/xmlparse');

let fail = 0;
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fail++; console.error(`FAIL ${name}\n  got:  ${g}\n  want: ${w}`); }
}
function throws(name, fn) {
  try { fn(); fail++; console.error(`FAIL ${name}: expected a throw`); }
  catch { /* expected */ }
}
const snap = el => ({ tag: el.tag, text: el.text, attrs: el.attrs, children: el.children.map(snap) });

// A DF-shaped document: declaration, CRLF, inline leaf text, entities,
// self-closing elements — everything the parser claims to handle.
const DOC = "<?xml version=\"1.0\" encoding='CP437'?>\r\n"
  + "<df_world>\r\n<regions>\r\n\t<region>\r\n\t\t<id>0</id>\r\n"
  + "\t\t<name>the copper seas</name>\r\n\t</region>\r\n</regions>\r\n"
  + "<misc>\r\n\t<empty/><ws> </ws><ent>a &amp; b &#65;&#x42; &foo;</ent>\r\n"
  + "</misc>\r\n</df_world>\r\n";

// 1. shape, text, navigation
{
  const root = parseXml(DOC);
  check('root tag', root.tag, 'df_world');
  const region = root.find('regions').find('region');
  check('findtext id', region.findtext('id'), '0');
  check('findtext name', region.findtext('name'), 'the copper seas');
  check('findtext missing child', region.findtext('nope'), null);
  check('self-closing text', root.find('misc').findtext('empty'), null);
  check('whitespace-only text kept', root.find('misc').findtext('ws'), ' ');
  check('iter document order', [...root.iter('region')].map(r => r.findtext('id')), ['0']);
}

// 2. entities in text: named + numeric; unknown entities pass through verbatim
{
  const root = parseXml(DOC);
  check('text entities', root.find('misc').findtext('ent'), 'a & b AB &foo;');
}

// 3. attribute entities; '>' inside quoted values does not end the tag
{
  // parseXml returns the document's root element itself — no wrapper to
  // find through.
  const a = parseXml('<a x="a &amp; b &#65;&#x42; &quot;q&quot; &apos;s&apos; &lt;t&gt; 1 > 0" y=\'2 < 3\'>text</a>');
  check('attr entities + gt in quotes', a.attrs.x, "a & b AB \"q\" 's' <t> 1 > 0");
  check('single-quoted attr', a.attrs.y, '2 < 3');
  check('text after attrs', a.text, 'text');
}

// 4. chunk boundaries: EVERY two-way split point must yield the exact tree
//    of the single-string parse (tags, entities and text all straddle chunk
//    edges; a split entity like `&am`|`p;` must still decode).
{
  const want = JSON.stringify(snap(parseXml(DOC)));
  let bad = -1; // -1 = every split matched
  for (let cut = 1; cut < DOC.length; cut++) {
    const got = JSON.stringify(snap(parseXml([DOC.slice(0, cut), DOC.slice(cut)])));
    if (got !== want) { bad = cut; break; }
  }
  check('all two-way chunk splits', bad === -1 ? 'equal' : `diverges at ${bad}`, 'equal');
  const m1 = Math.floor(DOC.length / 3), m2 = Math.floor((2 * DOC.length) / 3);
  check('three-way chunk split',
    JSON.stringify(snap(parseXml([DOC.slice(0, m1), DOC.slice(m1, m2), DOC.slice(m2)]))), want);
}

// 5. malformed input throws loudly (server falls back to Python instead of
//    silently misparsing)
throws('mismatched close tag', () => parseXml('<a><b></a></b>'));
throws('unclosed element at EOF', () => parseXml('<a><b>'));
throws('empty tag name', () => parseXml('<a><></a>'));
throws('unterminated tag', () => parseXml('<a><b attr="x"'));
throws('CDATA refused', () => parseXml('<a><b><![CDATA[x]]></b></a>'));
throws('comment refused', () => parseXml('<a><!-- x --></a>'));

// 6. trailing content after the root close is ignored (DF ends with \r\n)
{
  const a = parseXml('<a>1</a>\r\ntrailing <!-- unterminated');
  check('trailing junk ignored', a.text, '1');
}

// 7. release() frees the subtree
{
  const root = parseXml(DOC);
  root.release();
  check('release clears children', root.children.length, 0);
  check('release empties findall', root.findall('regions').length, 0);
}

if (fail) { console.error(`xmlparse tests: ${fail} FAILED`); process.exit(1); }
console.log('xmlparse tests: OK');