# TODO

## Goal
Rewrite `importer.py` in pure JavaScript so `server.js` has no Python dependency
(fallback: keep Python if the rewrite fails), keeping the output SQLite DB
byte-compatible in schema and semantics with the current importer.

## Tasks

### 1. Baseline & fixtures
- [ ] Create `tests/` fixture: extract small representative fragments
      (regions, historical_figure, historical_event + relationships,
      artifacts, identities, written_contents, creature_raw, landmasses,
      mountain_peaks, rivers, world_constructions, entity_populations) from
      `samples/region11-*.xml` (base CP437) and `region9-*.xml` (legends_plus),
      preserving raw CP437 bytes and control codes
- [ ] Baseline DBs: run current `importer.py` on each sample world
      (base region11, plus region9) into `tests/baseline/*.db` with a fixed
      `imported_at`, and dump each table ordered by PK to sorted text
      (`.sql` dumps) for comparison
- [ ] Record baseline import timing for later perf comparison

### 2. JSCoreCP437 native addon
- [ ] Write `tools/iconv.js` (dlopen via `node:bindings`/FFI or a tiny C
      addon compiled with `node-gyp`): CP437→UTF-8 with `//IGNORE`,
      `Buffer.from`-zero-copy input; validate against Python's cp437 codec
      on all 256 bytes + bulk
- [ ] Graceful failure: if the addon can't load, exporter reports a clear
      error (Python fallback stays available)
- [ ] Unit test: every CP437 byte decodes identically to Python's `cp437`
      codec; mixed control-code string matches

### 3. Python→JS XML export
- [ ] Write `tools/export_dom.c`: CPython C API — load `xml.etree`,
      serialize DOM to a flat custom format: tags, text, one `elem_to_obj`
      JSON per element, control-chars stripped; stream to stdout
- [ ] Build/test on this machine (macOS, system Python 3.9)
- [ ] `tests/export_dom.py`: mirror of `main()` decode+strip logic; verify
      output equals in-process `importer.py` behavior on fixtures

### 4. importer.js — core module
- [ ] Port schema DDL, `to_int`, `parse_xy`, `parse_coord_list`,
      `race_name`, role maps (HFID/ENID/EXP_*), `BIOME_NAMES`, CTRL_RE,
      MIGRATIONS to `importer.js` (CommonJS module, zero npm deps,
      `node:sqlite` `DatabaseSync` with transactions)
- [ ] Element accessor helpers replicating ElementTree semantics
      (`findtext`/`findall`/`iter` on the flat stream)
- [ ] Port `import_xml` (base format) + `import_expanded` (legends_plus) +
      `migrate` verbatim in logic; keep SQL strings identical

### 5. importer.js — companions & merge
- [ ] Port `import_map_csv`, `import_pops_txt`, `import_history_txt`
      (same regexes; UTF-8 lossy decode with control strip)
- [ ] Port `merge_plus` (re-decodes its own XML via export tool),
      `import_companion`, `auto_companions`, and `main()` CLI
      (`importer.js [xml] [db] [name] [companions...]` and
      `--companion <kind> <db> <file>`) with matching stdout/exit codes

### 6. server.js integration (fallback-preserving)
- [ ] Server: try native import first; on any failure fall back to the
      existing `PYTHON_BIN` subprocess path; keep `PYTHON_BIN=python3`
      escape hatch env var to force Python
- [ ] Keep `importer.py` untouched in repo; update README troubleshooting
      table only after parity is proven

### 7. Parity & stress verification
- [ ] Fixture parity: JS import == baseline dump (table-by-table diff)
- [ ] Full-file parity: JS import of `region11` (base, 55 MB) and
      `region9` (270 MB) + all companions == Python baseline dumps
- [ ] Perf note: record JS import times vs Python baseline
- [ ] Browser smoke test: upload region11 via the UI, sanity-check
      figures/events/map views

## Notes
- `samples/` and `worlds/` are gitignored; fixtures must be small (KBs),
  extracted verbatim (raw CP437 bytes + control codes preserved).
- Known Python baseline quirks to replicate exactly (not fix):
  - `civilized` flag: base import uses case-SENSITIVE match (`DWARF` etc.),
    legends_plus uses lowercase match; merge uses OR-bit.
  - `rivers` table uses AUTOINCREMENT ids.
  - `entity_id_2`/`defender_ent_id ` (trailing space) keys exist in ENID_ROLES.
  - Python's cp437: 0x8A→U+00E8, 0x98→U+0098, 0x9A→U+2019 (must match
    the JSCoreCP437 table exactly, or add post-control-strip mapping).
- macOS has NO libiconv (iconv symbols absent) → Python export path relies
  on CPython's own codecs, not system iconv. The FFI CP437 approach works
  (verified) but a static 256-entry table generated from Python's codec is
  preferred for determinism.
- Big-world parsing is streamed (SAX-like) to keep memory flat for the
  270 MB sample; full-DOM was never needed.
- Rollback: `importer.py` stays in the repo; server falls back to Python
  automatically; user-visible behavior unchanged until parity is proven.