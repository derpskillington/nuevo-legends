// Unit test: tools/cp437.js must match CPython's cp437 codec exactly.
// Run: node tests/cp437.test.js   (compares against tests/cp437_expected.json)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { cp437ToString, cp437Decode } = require('../tools/cp437');

const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'cp437_expected.json'), 'utf8'));

let fail = 0;
const bytes = Buffer.from(expected.bytes, 'hex');

// 1. every single byte decodes to the expected codepoint
for (let b = 0; b < 256; b++) {
  const got = cp437Decode(Buffer.from([b]));
  if (got.codePointAt(0) !== expected.codepoints[b]) {
    console.error('MISMATCH byte 0x%02X: got U+%04X want U+%04X',
      b, got.codePointAt(0), expected.codepoints[b]);
    fail++;
  }
}

// 2. whole-string decode (with control strip) matches expected string
const got = cp437ToString(bytes);
if (got !== expected.stripped) {
  console.error('STRING MISMATCH: lengths got=%d want=%d', got.length, expected.stripped.length);
  for (let i = 0; i < Math.min(got.length, expected.stripped.length); i++) {
    if (got[i] !== expected.stripped[i]) {
      console.error('first diff at %d: got U+%04X want U+%04X',
        i, got.charCodeAt(i), expected.stripped.charCodeAt(i));
      break;
    }
  }
  fail++;
}

// 3. unstripped decode matches raw expected string
const raw = cp437Decode(bytes);
if (raw !== expected.raw) { console.error('RAW MISMATCH'); fail++; }

if (fail) { console.error('cp437 tests: %d FAILURES', fail); process.exit(1); }
console.log('cp437 tests: OK (256 single bytes + 2 full-string decodes)');