# Progress — Legends Explorer

Last updated: 2026-12-08

## What this is

A zero-dependency browser for Dwarf Fortress legends exports. Python 3 stdlib
importer → SQLite; Node 22 (`node:sqlite`) API + static host; vanilla JS dark
SPA. No npm, no build step, no framework.

- Repo: https://github.com/derpskillington/nuevo-legends (private, branch `main`)
- Run: `node --experimental-sqlite server.js 8788` → http://localhost:8788
- Worlds live in `worlds/<id>.db` (gitignored); test exports in `samples/` (gitignored)

## Current state: working, verified in browser

`worlds/region11-00100-01-01.db` — region11 imported from the standard
`legends.xml` (base format, CP437) and enriched with all four DFHack
companions. 11,977 figures / 56,694 events / 5,541 collections /
16,641 biome tiles / 129×129 map / chronicle / populations.

## Recent work (newest first)

1. **Game-tiles river layer: named polylines replace noisy river_dirs** (2026-12-08)
   - `tools/worldmap.py` stamped directional RIVER_ sprites on every tile with
     a nonzero `world_tiles.river` bit; that legacy CSV column is per-tile
     noise (30-45% bit reciprocity, set on ~100% of wetland and 97% of
     mountain tiles) — a maze of phantom channels over the game-tiles map
   - Tiles mode now draws the legends `rivers` polylines (12+ tiles, same pale
     blue as the data modes) with Pillow; all three sample worlds recomposed
     (region1: river=18, region2: 14, region3: 6)
   - `world_tiles.river` stays in the schema but is unused by the renderer
2. **World map biome view: relief shading, rivers, sites** (2026-12-08)
   - `drawBiomeMap` hillshades land from raw elevation (NW light,
     finite-difference normals) in Biomes/Evilness/Savagery modes; water
     keeps its depth shading
   - Elevation tab: hypsometric ramp (green lowlands → yellow → brown →
     tan/white peaks) normalized to each world's land elevation range and
     relief-shaded like Biomes; water deepens to navy with depth
   - Rivers drawn as light polylines in every non-tiles mode, limited to
     waterways of 12+ recorded tiles (the 2-6 tile snippets read as maze clutter)
   - Civilization sites and lairs marked (△/●), listed in the tile tooltip,
     and clickable through to the site page
   - ISOWORLD (RosaryMala) evaluated as an isometric reference: native
     C++/Allegro desktop app, no license, unmaintained since 2022 —
     inspiration only, nothing reusable
3. **Realtime search rebuilt** (2026-11-15)
   - Top-bar type-ahead over names: 140 ms debounce, `AbortController` +
     generation counter kill stale in-flight responses (old one could
     re-open the dropdown after you clicked a result, or overwrite newer
     results while typing fast)
   - Results grouped by kind with sticky headers, `<mark>` substring
     highlight, "No matches" empty state, keyboard nav (↑/↓/Enter/Esc,
     `/` focuses+selects), aria combobox/listbox
   - Peaks & constructions have no detail page → click deep-links
     `#/map?focus=x,y&n=<name>`; `drawBiomeMap` paints a gold ring + label
     at the tile (verified by pixel probe)
   - Server: LIKE metachars (`% _ \`) now literal (`ESCAPE '\\'` — note the
     double backslash, JS template eats one); search returns `x,y` for
     peak/construction hits
   - `parse_xy` fixed: world_construction coords are pipe-separated point
     lists (`"48,7|"`) → was NULL, now anchors first point; existing DBs
     backfilled via idempotent `--companion plus` re-merge
     (`importer.py --companion plus <db> <file>` — db before file!)
   - Cache-busters at **`?v=13`**

4. **Family tree: reachable ancestors + scrollable viewport** (2026-11-15)
   - Rooting at a young figure drew every ancestor at negative y (above the SVG
     `viewBox` top) → unreachable, looked like "just a line up". `drawTree`
     normalized x by `minX` but not y; now offsets y by `minY` so all
     generations sit inside the canvas
   - `#treewrap` was the full tree height, so only a horizontal scrollbar
     showed and the wheel over it panned left/right only. Now capped at
     `calc(100vh - 220px)` → self-contained viewport with BOTH scrollbars,
     and the focused figure auto-centres on render (scrollIntoView of focus)
   - Verified: `canY`/`canX` both true, focus centred, ancestors scroll into view

5. **Sortable column headers on Sites, Regions, Creatures, Civilizations** (`ae8c4b1`, civs 2026-11-15)
   - Shared `srtTh` / `bindSort` / `readSort` helpers in `public/app.js`
   - `/api/sites` + `/api/regions` + `/api/entities` gained whitelisted
     `sort` + `dir` params (NULL values sink to the bottom; `id` / `x,y` tiebreaks)
   - Creatures tab reuses the figures sort
   - Sort state lives in the URL hash → survives reload and composes with filters
   - Columns: Sites (Site/Type/Owner/People/Tile/Events), Regions
     (Region/Type/Events/Sites), Creatures (Name/Race/Role/Born/Died),
     Civilizations (Name/People/Known members/Conflicts — default pop desc)

6. **Figures tab sorting** (`68e27e8`, `1a10388`)
   - Same click-to-sort mechanism, server-side over the whole filtered set
   - "People" column label renamed to **Race**

7. **Enrichment prompt on upload** (pushed earlier)
   - `legends.xml` is the primary import; after it finishes the launcher shows
     a "✦ Enrich" panel with four file slots (`legends_plus.xml`,
     `world_map.csv`, `world_sites_and_pops.txt`, `world_history.txt`)
   - New importer mode `merge_plus()` / `--companion plus`: **additive** merge
     of legends_plus onto a base world — fills gaps, adds expanded-only tables
     (identities, event_relationships, peaks, rivers, entity_children…), never
     clobbers base names/coords/raws, idempotent. Merges in ~1.5 s
   - Auto-classification on multi-file drop; companion-only drop enriches the
     current world; enriched worlds get a ✦ chip on the launcher card
   - Endpoint: `POST /api/world/<id>/companion?kind=plus|map|pops|history`

8. **Standard-format import fixed**
   - Root cause of the `ParseError`: DF's CP437 standard export embeds **raw
     color control bytes** (`0x10`–`0x1A`) inside strings — illegal XML.
     Fix: strip XML-illegal control chars after decode, before parsing
     (`importer.py` main, `CTRL_RE` for the .txt companions)
   - `race_name(None)` hardened (4 raceless figures in region11)
   - Positional `INSERT`s converted to explicit column lists
   - `CIVILIZED_LC`: civilized flag comparison was case-broken for expanded
     (lowercase) races — always false; fixed

9. **Delete world** — `DELETE /api/world/<id>` (id-validated, closes cached
   handle, unlinks `.db` + WAL/SHM) + ✕ button with two-step inline confirm
   ("Sure?", 3 s revert); deleting the current world clears `legends.world`

## Architecture notes (don't relearn these the hard way)

- Two tile tables: `map_tiles` (legacy event-vote map) vs `world_tiles`
  (CSV biome map). `/api/map` returns `compact:true` + `worldTiles` when
  biome tiles exist; frontend picks `drawBiomeMap` vs legacy `drawMap`.
  The map never invents geography — data-derived only.
- Biome naming from CSV only fills **unnamed** regions; base XML region
  names are always preserved.
- Companion re-imports are idempotent (wipe expanded-only tables first,
  `NOT EXISTS` dedupe on link inserts).
- Upload flow: `POST /api/upload?name=` → `{world:{…}}`; id collision gets
  `-2`, `-3`… suffixes. Importer runs as a fresh `python3` subprocess, so
  importer-only edits need no server restart; `server.js` edits do
  (`node --experimental-sqlite server.js 8788`).
- Cache-busters in `public/index.html` are at **`?v=13`** — bump on every
  frontend change.
- GitHub web-UI edits happen: the README was trimmed remotely once
  (`c04ae83`, 104 lines removed). Rebase onto remote changes and keep the
  remote's README.
- Git identity for commits: `derpskillington <derpskillington@users.noreply.github.com>`
  (repo-local config; the machine-global config is a placeholder).
- No SSH keys; push via `gh` (installed, authenticated to keyring).

## Verification checklist (all green)

- Standard XML upload → import → enrichment prompt → all 4 slots → enter world
- Enriched figure page shows IDENTITIES / OFFICES / POSITIONS; biome map
  paints 16,641 tiles, rivers, peaks; chronicle decodes CP437 accents
- Sort clicks on Figures / Creatures / Regions / Sites / Civilizations (asc →
  desc, arrows, active highlight, URL state, filters preserved)
- Realtime search: live results as typed, grouped by kind + substring
  highlight, ↑/↓/Enter/Esc, `/` focuses+selects, "No matches" state; click
  closes and STAYS closed (stale-fetch guard); peak/construction hit →
  `#/map?focus=x,y` gold ring (pixel-verified)
- Delete world incl. currently-selected edge case; traversal guard
- Idempotency: re-running `merge_plus` changes no counts

## Open / possible next steps

- Nothing broken or outstanding. Natural candidates if wanted:
  - Sortable headers on remaining list tabs (Wars, Artifacts, Library)
  - Pagination controls on Figures (currently first 300/500 of a filtered set)
  - CI or a smoke-test script that imports `samples/` and hits the API
  - A `LICENSE` file if the repo ever goes public
