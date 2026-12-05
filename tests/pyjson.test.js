// pyjson.test.js — verify tools/pyjson.js against CPython json.dumps vectors.
// Regenerate vectors: python3 tools/gen_pyjson_vectors.py > tests/pyjson_vectors.json
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { dumps } = require('../tools/pyjson');

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'pyjson_vectors.json'), 'utf8'));
let fail = 0;
for (const v of vectors) {
  const got = dumps(v.input);
  if (got !== v.py) {
    if (fail < 10) console.error('MISMATCH got: %s | want: %s', got, v.py);
    fail++;
  }
}
if (fail) { console.error('pyjson tests: %d FAILURES of %d', fail, vectors.length); process.exit(1); }
console.log('pyjson tests: OK (%d vectors)', vectors.length);