#!/usr/bin/env bash
# build-binary.sh — produce a single-file legends-explorer executable.
#
# Usage: bash tools/build-binary.sh [output-dir]    (default: dist/)
#
# Uses node's native SEA builder (`node --build-sea`, node >= 25) — no
# postject, no manual injection. The binary embeds that node build, so it
# can only be built FOR its own OS/arch: build macOS / Linux / Windows
# binaries on each platform (or in CI — .github/workflows/build-binaries.yml).
#
# NODE_BIN picks the build host (default: build/node26-dist/bin/node on unix
# or build/node26-dist/node.exe on Windows, else `node` on PATH). It must be
# an OFFICIAL nodejs.org build: homebrew disables SEA, and some managed
# distributions (hermes) produce binaries that segfault at boot. A
# hello-world probe catches all of that up front.
#
# One-time setup on a fresh machine (unix):
#   mkdir -p build/node26-dist
#   curl -sL https://nodejs.org/dist/latest-v26.x/node-v26.14.0-darwin-arm64.tar.xz \
#     | tar -xJ -C build/node26-dist --strip-components=1
# Windows (Git Bash): unzip node-v26.14.0-win-x64.zip into build/node26-dist/
# (node.exe lands at its root; the script finds it there automatically).
# The result is standalone: no node, no Python, no files next to it (public/
# is embedded; worlds/ is created next to the executable or at argv[3]).
set -eu

cd "$(dirname "$0")/.."
OUT=${1:-dist}
NAME=legends-explorer
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) NAME=legends-explorer.exe ;; esac

# ---- pick the build host -----------------------------------------------------
if [ -z "${NODE_BIN:-}" ]; then
  for cand in build/node26-dist/bin/node build/node26-dist/node.exe; do
    if [ -x "$cand" ]; then NODE_BIN="$cand"; break; fi
  done
  if [ -z "${NODE_BIN:-}" ]; then NODE_BIN=$(command -v node); fi
fi
command -v "$NODE_BIN" >/dev/null 2>&1 || { echo "build: node not found: $NODE_BIN" >&2; exit 1; }

# ---- probe: can this node build AND run a SEA binary? ------------------------
PROBE=$(mktemp -d)
trap 'rm -rf "$PROBE"' EXIT
# Git Bash auto-converts MSYS-style argv for native exes, but paths INSIDE
# the JSON config are read by node itself — give it C:/... form on Windows.
PROBE_JSON=$PROBE
if command -v cygpath >/dev/null 2>&1; then PROBE_JSON=$(cygpath -m "$PROBE"); fi
echo "console.log('sea-probe-ok')" > "$PROBE/main.js"
cat > "$PROBE/config.json" <<EOF
{ "main": "$PROBE_JSON/main.js", "output": "$PROBE_JSON/probe", "disableExperimentalSEAWarning": true }
EOF
if ! "$NODE_BIN" --build-sea="$PROBE/config.json" >"$PROBE/build.log" 2>&1; then
  echo "build: $NODE_BIN cannot build SEA binaries:" >&2
  tail -2 "$PROBE/build.log" | sed 's/^/       /' >&2
  echo "       Use an official nodejs.org build (>= 25); see this script's header." >&2
  exit 1
fi
if [ "$(uname -s)" = "Darwin" ]; then codesign --sign - --force "$PROBE/probe"; fi
if ! "$PROBE/probe" >/dev/null 2>&1; then
  echo "build: $NODE_BIN produced a SEA binary that won't run (probe failed)." >&2
  echo "       Use an official nodejs.org build; see this script's header." >&2
  exit 1
fi

# ---- build --------------------------------------------------------------------
mkdir -p "$OUT"
OUT_ABS=$(cd "$OUT" && pwd)
if command -v cygpath >/dev/null 2>&1; then OUT_ABS=$(cygpath -m "$OUT_ABS"); fi
"$NODE_BIN" tools/bundle.mjs "$OUT/sea-entry.js"

cat > "$OUT/sea-config.json" <<EOF
{
  "main": "$OUT_ABS/sea-entry.js",
  "output": "$OUT_ABS/$NAME",
  "disableExperimentalSEAWarning": true
}
EOF
"$NODE_BIN" --build-sea="$OUT/sea-config.json"
[ -x "$OUT/$NAME" ] || { echo "build: --build-sea produced no executable" >&2; exit 1; }

if [ "$(uname -s)" = "Darwin" ]; then
  # macOS kills an unsigned executable with SIGKILL; ad-hoc sign it.
  codesign --sign - --force "$OUT/$NAME"
fi

rm -f "$OUT/sea-config.json" "$OUT/sea-entry.js"
echo "built $OUT/$NAME ($(du -h "$OUT/$NAME" | cut -f1 | tr -d ' ')) — run: ./$OUT/$NAME [port] [worlds-dir]"