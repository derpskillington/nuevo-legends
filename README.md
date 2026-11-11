# Legends Explorer

Explore a Dwarf Fortress legends export: biome world map, family trees,
civilizations, regions, sites, monsters, artifacts and the full event record —
in a clean, modern browser UI.

## Quick start

```sh
node --experimental-sqlite server.js 8788        # start server
open http://localhost:8788
```

The first launch shows a **world launcher**: pick an imported world or upload
a new one (drag-and-drop or file picker, with import progress). Each upload is
imported into its own SQLite database under `worlds/<id>.db`; the choice is
remembered, and "⇄ Worlds" in the top bar returns to the launcher at any time.

### Supported inputs

The **primary** file is the classic `*-legends.xml` export. Everything else is
DFHack **enrichment** that layers onto it:

| File | Role | What it unlocks |
|---|---|---|
| `*-legends.xml` | primary (classic CP437 export) | full explorer, event-vote map |
| `*-legends_plus.xml` | enrichment (expanded UTF-8) | identities, offices, event relationships, rivers, peaks, landmasses, constructions |
| `*-world_map.csv` | enrichment (DFHack `exportmap`) | the real 129×129 biome/elevation/evil/savagery tile grid |
| `*-world_sites_and_pops.txt` | enrichment (DFHack) | site names, subnames, owners, populations |
| `*-world_history.txt` | enrichment (DFHack) | the Chronicle view |

Upload the legends XML on its own and, once it imports, the launcher shows an
**"✦ Enrich"** panel prompting you to attach the four DFHack files — pick any
of them (or skip and explore the base export). The `legends_plus.xml` merge is
*additive*: it fills gaps and adds the expanded-only tables without overwriting
any base data, and it is idempotent (re-running changes nothing).

Drop everything together and it is classified automatically: the plain
`legends.xml` builds the world, then `legends_plus.xml`, `world_map.csv`,
`world_sites_and_pops.txt` and `world_history.txt` are applied to the same
database. A world that has been enriched shows a **✦ enriched** chip on its
card. Enrichment can also be attached to an existing world at any time via
`POST /api/world/<id>/companion?kind=plus|map|pops|history`.

To seed worlds from the command line instead:

```sh
python3 importer.py samples/region11-00100-01-01-legends.xml worlds/region11.db region11
# companion files are auto-discovered as siblings of the XML; or explicitly:
python3 importer.py legends.xml world.db name legends_plus.xml world_map.csv world_sites_and_pops.txt world_history.txt
# or attach one companion to an existing world:
python3 importer.py --companion plus worlds/region11.db legends_plus.xml
```

No npm install, no build step, no MongoDB server to run. The importer uses
only the Python standard library (`xml.etree`, `sqlite3`, CP437 codec). The
server uses only Node 22 built-ins (`node:http`, `node:sqlite`). SQLite is
the local database — same role MongoDB was suggested for, but zero-install and
fast enough for legends-scale data (tens of thousands of rows, 16k map tiles).

## What you can explore

| View | Route | Highlights |
|---|---|---|
| Overview | `#/overview` | world stats, ages, deadliest beings, peoples |
| World map | `#/map` | expanded worlds: biome tiles + elevation/evilness/savagery overlays, rivers, peaks ▲, constructions ◆, region outlines, hover tooltips, click-through to regions; base worlds: event-vote tiles + site markers |
| Figures | `#/figures`, `#/figures/:id` | filter/search; bio, skills, offices, identities, bonds, lifeline |
| Family tree | `#/figures/:id/tree` | SVG pedigree; click any node to re-root |
| Civilizations | `#/civs`, `#/civs/:id` | members, offices + named holders, parent/daughter civs, worship, occasions, population, conflicts |
| Regions | `#/regions`, `#/regions/:id` | biome breakdown, elevation/evil stats, peaks, constructions, timeline |
| Sites | `#/sites`, `#/sites/:id` | owners, peoples, populations, structures, occupants, events |
| Creatures | `#/creatures` | night creatures, forgotten beasts, dragons, wild folk |
| Wars & events | `#/wars`, `#/wars/:id` | chronicle collections (wars, battles, beast attacks…) |
| Chronicle | `#/chronicle` | the DFHack `world_history.txt` rendered — civs and their lines of rulers |
| Artifacts | `#/artifacts`, `#/artifacts/:id` | named objects, holders, creation |
| Library | `#/library` | poems, songs, dances and their authors |

Global search spans figures (including named identities), sites, regions,
civilizations, artifacts, peaks, constructions, chronicles and written works.

## How the data is modelled

`importer.py` auto-detects the format: a top-level `<name>` element means the
expanded legends_plus layout (UTF-8); otherwise the classic base export is
decoded as CP437. Both share one schema; older databases self-migrate
(`ALTER TABLE` adds any missing columns).

- `figures`, `figure_links` — family (mother/father/child/spouse/lover) and
  enemy bonds; expanded exports have no parentage, so `add_hf_hf_link` bonds
  (master/apprentice, deity, prisoner, childhood friend…) are materialized in
  both directions with reversed labels, and `event_relationships` keeps the
  17k pairwise `historical_event_relationships` rows.
- `events` + `event_links`/`event_civ_links` — every `*_hfid`/`*_enid` field
  (both naming conventions) normalized into actor tables so any figure/civ
  gets a complete lifeline; the untouched XML lives on as JSON in `events.raw`.
  Expanded events carry no year — they stay chronological by id, and timelines
  show `#id` instead of `Y-year`.
- `sites` — base worlds carry true map coordinates; expanded sites carry
  `civ_id`/`cur_owner_id`/structures, and names, subnames, owners and
  populations are filled in from the `world_sites_and_pops.txt` companion.
- `world_tiles` + `region_tiles` — the DFHack CSV supplies the real biome
  grid (biome, elevation, evilness, savagery, volcanism, peak, river dirs);
  the XML's region polygons assign every tile to its region, and each region
  is named after its dominant biome. Base worlds keep the legacy `map_tiles`
  event-vote fallback. The map never invents geography.
- `identities` + `assume_identity` events give names to otherwise anonymous
  historical figures; unnamed ones render as `Unnamed {race} #{id}`, unnamed
  civilizations as `{race} civilization #{id}`.
- `entity_positions(_assignments)`, `entity_children`, `entity_worship`,
  `entity_occasions`, `peaks`, `rivers`, `constructions`, `landmasses`,
  `chronicle` — the expanded record, kept whole.

## Files

```
importer.py     XML + DFHack companion → SQLite import (stdlib only)
server.js       multi-world API + upload/companion endpoints + static host
public/         index.html, app.js, styles.css (no framework)
worlds/         one SQLite database per imported world
samples/        region11 expanded export set (legends_plus + companions)
```
