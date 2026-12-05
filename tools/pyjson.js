// pyjson.js — JSON serializer matching CPython's json.dumps defaults:
//   separators=(", ", ": "), ensure_ascii=True, sort_keys=False.
// Non-ASCII and control chars are \uXXXX-escaped (lowercase hex); lone
// surrogates use \uDXXX. Everything else matches JSON.stringify.
'use strict';

const HEX = '0123456789abcdef';

function hex4(n) {
  return n.toString(16).padStart(4, "0");
}

function escChar(c) {
  if (c === 0x22) return '\\"';
  if (c === 0x5C) return '\\\\';
  if (c === 0x0A) return '\\n';
  if (c === 0x0D) return '\\r';
  if (c === 0x09) return '\\t';
  if (c < 0x20 || c > 0x7E) return '\\u' + hex4(c);
  return String.fromCharCode(c);
}

/** Escape a JS string with CPython ensure_ascii semantics (code-point aware). */
function escStr(s) {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xDC00 && lo <= 0xDFFF) {
        const cp = 0x10000 + ((c - 0xD800) << 10) + (lo - 0xDC00);
        // surrogate pair -> high/low \uXXXX escapes
        out += '\\u' + hex4(0xD800 + ((cp - 0x10000) >> 10)) +
               '\\u' + hex4(0xDC00 + ((cp - 0x10000) & 0x3FF));
        i++;
        continue;
      }
    }
    out += escChar(c);
  }
  return out + '"';
}

/**
 * CPython float repr (json.dumps of a float): shortest round-trip decimal;
 * exponent notation when exp < -4 or exp >= 16, with at least two exponent
 * digits and an explicit sign (e.g. -1e-06, 1.5e+21). Integral floats keep
 * a trailing .0 (1.0, 1000000000000000.0).
 */
function pyNum(v) {
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  const neg = v < 0;
  const a = Math.abs(v);
  // CPython float.__repr__ switches to exponent form iff decimal exponent
  // e < -4 || e >= 16 (repr_eq formatting in pystrtod.c).
  const useExp = a < 1e-4 || a >= 1e16;
  for (let prec = 0; prec <= 17; prec++) {
    const s = a.toExponential(prec);
    if (Number(s) === a) {
      let [mant, exp] = s.split('e');
      if (mant.includes('.')) {
        mant = mant.replace(/0+$/, '').replace(/\.$/, '');
      }
      const e = +exp;
      if (useExp) {
        const sign = e < 0 ? '-' : '+';
        const abs = String(Math.abs(e)).padStart(2, '0');
        return (neg ? '-' : '') + mant + 'e' + sign + abs;
      }
      const fixed = toFixedNotation(mant, e);
      // integer-valued floats keep a trailing .0 (1e15 -> 1000000000000000.0)
      return (neg ? '-' : '') + (fixed.includes('.') ? fixed : fixed + '.0');
    }
  }
  return String(v);
}

function toFixedNotation(mant, e) {
  let digits = mant;
  let ip = digits, fp = '';
  const dot = digits.indexOf('.');
  if (dot >= 0) { ip = digits.slice(0, dot); fp = digits.slice(dot + 1); }
  let out;
  if (e >= 0) {
    if (e < fp.length) {
      // shift the decimal point e places right: first e fraction digits join
      // the integer part, the rest stay fractional
      ip += fp.slice(0, e);
      fp = fp.slice(e);
    } else {
      ip += fp + '0'.repeat(e - fp.length);
      fp = '';
    }
    out = ip + (fp ? '.' + fp : '.0');
  } else {
    out = '0.' + '0'.repeat(-e - 1) + ip + fp;
  }
  return out;
}

function dumps(v) {
  if (v === null) return 'null';
  if (v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!isFinite(v)) throw new TypeError('Infinity/NaN not JSON serializable');
    return pyNum(v);
  }
  if (typeof v === 'string') return escStr(v);
  if (Array.isArray(v)) {
    let out = '[';
    for (let i = 0; i < v.length; i++) {
      if (i) out += ', ';
      out += dumps(v[i]);
    }
    return out + ']';
  }
  // plain object: insertion order (matches Python dict)
  let out = '{';
  let first = true;
  for (const k of Object.keys(v)) {
    if (!first) out += ', ';
    first = false;
    out += escStr(k) + ': ' + dumps(v[k]);
  }
  return out + '}';
}

/**
 * Like dumps(), but integral numbers print as JS ints (no ".0").
 * Use for data that originated as Python ints (coordinates, ids) where
 * CPython's json.dumps would print `4`, not `4.0`. Genuine fractions still
 * take the float-repr path.
 */
function dumpsPyInts(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!isFinite(v)) throw new TypeError('Infinity/NaN not JSON serializable');
    return Number.isInteger(v) ? String(v) : pyNum(v);
  }
  if (typeof v === 'string') return escStr(v);
  if (Array.isArray(v)) {
    let out = '[';
    for (let i = 0; i < v.length; i++) {
      if (i) out += ', ';
      out += dumpsPyInts(v[i]);
    }
    return out + ']';
  }
  let out = '{';
  let first = true;
  for (const k of Object.keys(v)) {
    if (!first) out += ', ';
    first = false;
    out += escStr(k) + ': ' + dumpsPyInts(v[k]);
  }
  return out + '}';
}

module.exports = { dumps, dumpsPyInts };