#!/usr/bin/env python3
"""Generate JSON-serialization parity vectors for tools/pyjson.js.

Usage: python3 tools/gen_pyjson_vectors.py > tests/pyjson_vectors.json

Covers floats across magnitudes (exponent-form boundary at 1e-4/1e16,
shortest round-trip, trailing .0) and strings with non-ASCII, escapes,
control chars, and surrogate pairs.
"""
import json

cases = []
for e in range(-10, 22):
    for lit in ("1", "1.5", "9.99", "123456.789"):
        cases.append(float(lit) * 10.0 ** e)
        cases.append(-float(lit) * 10.0 ** e)
cases += [0.0, -0.0, 0.1, 1 / 3, 2 / 3, 1e15, 1e16, 1e17, 1234567890123456.0,
          12.345678900000001, 1234.56789, 123456789012345.6, 123.456, 999999.99999]
cases += ["h\u00e9llo", "\u2603\U0001F600", 'a"b\\c', "\t\n\r",
          "\u00f1\u00e7\u00f6\u00e0", "\u65e5\u672c", "\x00\x1f\x7f", "",
          "\u00fcnicode \u00e7\u00e0 \u00f6"]

out = [{"input": c, "py": json.dumps(c)} for c in cases]
print(json.dumps(out))