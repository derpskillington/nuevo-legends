#!/usr/bin/env bash
# run-all.sh — unit tests + parity suite for the JS importer.
#
# Usage:
#   bash tests/run-all.sh          # unit + fixture parity + region11 full world
#   bash tests/run-all.sh --big    # also region9 (270 MB) base & plus worlds
#
# Requirements: node >= 22.5 (node:sqlite; the --experimental-sqlite flag is
# added automatically when needed). python3 is required for the parity dumps
# (tests/dump_db.py); without it, parity checks SKIP and unit tests still run.
# Exit code: 0 if every check passed, 1 otherwise.
set -u

cd "$(dirname "$0")/.." || exit 1

BIG=0
[ "${1:-}" = "--big" ] && BIG=1

# node:sqlite needs --experimental-sqlite on Node 22.x; newer Node has it
# flag-free. Probe instead of parsing versions.
NODE_FLAGS=""
node -e "require('node:sqlite')" >/dev/null 2>&1 || NODE_FLAGS="--experimental-sqlite"

PY=""
for cand in python3 python; do
  command -v "$cand" >/dev/null 2>&1 && { PY="$cand"; break; }
done

WORK=$(mktemp -d "${TMPDIR:-/tmp}/legends-parity.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

PASS=0; FAIL=0; SKIP=0
ok()   { PASS=$((PASS+1)); echo "PASS  $*"; }
bad()  { FAIL=$((FAIL+1)); echo "FAIL  $*"; }
skip() { SKIP=$((SKIP+1)); echo "SKIP  $*"; }
indent() { sed 's/^/      /'; }

# run_import <xml> <db> <world-name> — CLI import, log tail on failure.
run_import() {
  local t0=$SECONDS log="$WORK/import-$(basename "$2" .db).log"
  if node $NODE_FLAGS tools/importer.js "$1" "$2" "$3" >"$log" 2>&1; then
    echo "      imported in $((SECONDS - t0))s"
    return 0
  fi
  echo "      import failed after $((SECONDS - t0))s:"
  tail -5 "$log" | indent
  return 1
}

# parity <label> <xml> <world-name> <baseline-dump>
parity() {
  local label=$1 xml=$2 name=$3 base=$4
  local db="$WORK/$name.db" dump="$WORK/$name.dump.txt"
  if [ ! -f "$xml" ];  then skip "$label (missing $xml)";  return; fi
  if [ ! -f "$base" ]; then skip "$label (missing baseline $base)"; return; fi
  if [ -z "$PY" ];     then skip "$label (needs python3 for dump_db.py)"; return; fi
  run_import "$xml" "$db" "$name" || { bad "$label: import"; return; }
  if ! "$PY" tests/dump_db.py "$db" "$dump" >"$WORK/dump-$name.log" 2>&1; then
    bad "$label: dump_db.py failed"; tail -3 "$WORK/dump-$name.log" | indent; return
  fi
  if diff -q "$base" "$dump" >/dev/null; then
    ok "$label (byte-identical to baseline)"
  else
    bad "$label: dump differs from baseline"
    diff "$base" "$dump" | head -10 | indent
    echo "      differing lines: $(diff "$base" "$dump" | grep -c '^[<>]')"
  fi
}

echo "== unit tests =="
for t in cp437 kinship pyjson xmlparse; do
  if node "tests/$t.test.js" >"$WORK/unit-$t.log" 2>&1; then
    ok "$t"
  else
    bad "$t"; tail -5 "$WORK/unit-$t.log" | indent
  fi
done

echo "== parity: fixtures =="
parity "fixture base (CP437)" tests/fixtures/fragment-base-legends.xml fragbase tests/baseline/fragbase.dump.txt
parity "fixture plus (UTF-8)" tests/fixtures/fragment-plus-legends.xml fragplus tests/baseline/fragplus.dump.txt

echo "== parity: full worlds =="
parity "region11 base + companions" samples/region11-00100-01-01-legends.xml region11 tests/baseline/region11-base.dump.txt
if [ "$BIG" = 1 ]; then
  parity "region9 base + companions" samples/region9-00250-01-01-legends.xml      region9      tests/baseline/region9-base.dump.txt
  parity "region9 plus (expanded)"   samples/region9-00250-01-01-legends_plus.xml region9-plus tests/baseline/region9-plus.dump.txt
else
  echo "      (pass --big to also run the region9 270 MB worlds)"
fi

echo
echo "run-all: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" != 0 ]; then exit 1; fi
echo "UI smoke test (manual): node ${NODE_FLAGS:+$NODE_FLAGS }server.js  ->  drag a *-legends.xml onto http://localhost:8788"