# Legends Tome 

Explore a Dwarf Fortress legends export: biome world map, family trees,
civilizations, regions, sites, monsters, artifacts and the full event record —
in a clean, modern browser UI.

Runs entirely on your own machine. It has **no third-party packages** — either
download a standalone binary (nothing to install) or use two free runtimes
(Node.js and Python) that you install once.

---

## Quick start: download a binary

Every [release](https://github.com/derpskillington/nuevo-legends/releases)
ships a standalone executable with the server and UI embedded — no Node, no
Python, no build step:

1. Download the build for your machine:
   - **macOS (Apple Silicon):** `legends-tome-macos-arm64`
   - **Linux (x86-64):** `legends-tome-linux-x64`
   - **Windows (x86-64):** `legends-tome-windows-x64.exe`
2. First run may be blocked by the OS — macOS: right-click → **Open** (or
   `xattr -d com.apple.quarantine ./legends-tome-macos-arm64`); Windows:
   SmartScreen → **More info** → **Run anyway**; Linux: `chmod +x` first.
3. Run it and open <http://localhost:8788>:

   ```sh
   ./legends-tome-macos-arm64                      # worlds stored next to the binary
   ./legends-tome-macos-arm64 9000 /path/worlds    # custom port + worlds dir
   ```

Then jump to **[3. Open it and import your world](#3-open-it-and-import-your-world)**.
Prefer running from source (or hacking on it)? Continue below.

## Requirements

| You need | Version | Why |
|---|---|---|
| **Node.js** | **22.5 or newer** | Runs the server (uses its built-in SQLite) |
| **Python 3** | any recent 3.x | Runs the importer (standard library only) |
| **A legends export** | `*-legends.xml` | Your world's data, exported from Dwarf Fortress |

**Check what you already have** — open a terminal (macOS: *Terminal*,
Windows: *PowerShell*) and run:

```sh
node --version        # want v22.5.0 or higher
python3 --version     # Windows: try `python --version`
```

If both print a fine version, skip down to **[Get the code](#1-get-the-code)**.

**Install what's missing** (pick your OS):

<details>
<summary><b>macOS</b></summary>

With [Homebrew](https://brew.sh):

```sh
brew install node python
```

No Homebrew? Download the installers from
[nodejs.org](https://nodejs.org/en/download) and
[python.org](https://www.python.org/downloads/) and run them.

</details>

<details>
<summary><b>Windows</b></summary>

In PowerShell:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Python.Python.3.12
```

**Close and reopen PowerShell** afterwards so the new versions are found.
(No `winget`? Use the installers from [nodejs.org](https://nodejs.org/en/download)
and [python.org](https://www.python.org/downloads/).)

</details>

<details>
<summary><b>Linux</b></summary>

Debian/Ubuntu ship an old Node, so install a current one with
[`nvm`](https://github.com/nvm-sh/nvm):

```sh
nvm install 22
sudo apt install python3
```

</details>

> **Where do I get the `*-legends.xml`?**
> In Dwarf Fortress, enter **Legends mode** and export the world. The file
> lands in your game folder under `data/region*/` (named like
> `region1-00100-01-01-legends.xml`). A Legends Plus export
> (`*-legends_plus.xml`) works too.

---

## 1. Get the code

If you have Git:

```sh
git clone https://github.com/derpskillington/nuevo-legends.git
cd nuevo-legends
```

No Git? Hit the green **<> Code → Download ZIP** button on this page, unzip
it, then `cd` into the unzipped folder.

## 2. Start the server

```sh
node --experimental-sqlite server.js
```

You should see:

```
legends tome → http://localhost:8788  (worlds: /your/path/worlds)
```

**Windows:** if the next step's import fails to find Python, start with
`set PYTHON_BIN=python` first:

```cmd
set PYTHON_BIN=python && node --experimental-sqlite server.js
```

*(An `ExperimentalWarning: SQLite …` line is normal — ignore it.)*

## 3. Open it and import your world

Go to **<http://localhost:8788>** in your browser (or run `open http://localhost:8788`
on macOS / `start http://localhost:8788` on Windows).

The first launch shows a **world launcher**. Drag your `*-legends.xml` onto the
page (or use the file picker) and watch the import progress — large worlds can
take a minute. When it finishes, your world opens.

Each upload is saved to its own database under `worlds/`. Pick a different
world any time with **"⇄ Worlds"** in the top bar.

Companion exports ride along with the drop when their filenames match:
`*-legends_plus.xml` (expanded export), a DFHack world-map CSV, a
`*_sites_and_pops*` list, or `world_history.txt` (the chronicle).

## Stopping

Press **Ctrl + C** in the terminal window to stop the server.

---

## A tour of the app

Once a world is imported, the top bar shows its name; **⇄ Worlds** switches
or deletes worlds, and the search box finds figures, sites, regions,
artifacts and civilizations by name — it also speaks the game's languages (a
dwarven surname word like `taran` finds the matching surnames).

The left nav is the whole world:

1. **Overview** — population counts, ages, deadliest beings.
2. **World Map** — biome map with regions, sites, peaks and rivers; click a
   tile for its region, a site for its detail page. Once you have composed it,
   the map can also draw with Dwarf Fortress's own tileset (**Game tiles**
   mode, see below).
3. **Figures** — every named being. The filter bar above the table filters on
   any column: name, race, role, born/died year ranges, living/dead. Click a
   column header to sort; the list loads more as you scroll. Rows open a
   figure page: skills, kills, wounds, family links, lifeline of events — and
   the **⌬ View family tree** button.
4. **The family tree** — the focused figure sits in the middle, ancestors to
   the right, descendants to the left, spouses stacked in their column. Every
   box shows the figure's *relationship to the focused figure* (mother,
   grandfather, first cousin once removed, stepmother, …) under its name and
   birth/death years, plus a circular portrait where one exists. Arrow keys
   walk the tree (panning at its edges), **Enter** re-roots on the selected
   figure, clicking a node re-roots too. `?gens=N` in the URL (or the "Show
   the entire family" link) controls tree depth.
5. **Civilizations / Regions / Sites / Creatures / Wars & Events / Artifacts /
   Library** — same pattern: a filter bar with one control per column,
   sortable headers, rows that open detail pages. Creatures is the
   non-civilized list (night creatures, forgotten beasts, titans, werebeasts,
   wild folk).
6. **Chronicle** — the DFHack `world_history.txt` chronicle, if uploaded.

Filters, sorts and page positions live in the URL, so any view is shareable;
the back arrow on detail pages returns to the exact filtered list you came
from.

## Portraits (optional)

Dwarf Fortress draws a procedural portrait for every historical figure, but
the legends export does not contain the appearance data behind it — and
**importing a world never creates portraits**. Composing them is a separate,
one-off step per world, run outside the app. Once done, portraits appear on
figure pages and in family-tree nodes. Right after importing, the upload
screen shows the exact command for the new world, and each world card in the
picker reports its portrait status.

### One-time setup

1. Install Python 3.11+ and the compositor — the portrait rendering is by
   Been012's [df-portrait-compositor](https://github.com/Been012/df-portrait-compositor):
   `pip install df-portrait-compositor`
2. Recommended: install the DFHack dump script — copy `tools/portrait-dump.lua`
   into your DF install's `dfhack-config/scripts/` folder (DFHack finds it
   there, and it survives upgrades).

### Per world

3. **Dump appearances from the game** (optional, but better). Load a
   **fortress map** in DF — the dump reads live units, so legends mode, the
   launcher and figures who died in history hold no appearance data. Open the
   DFHack console and type `portrait-dump`. It writes `portrait-dump.json`
   into the game folder; the console line should read
   `mode=fortress, units.active=N, …` with N > 0 (0 means the wrong screen).
4. **Compose portraits for that world:**

   ```sh
   python3 tools/portraits.py worlds/<world-id>.db [path/to/portrait-dump.json]
   ```

   Without the dump argument you get metadata-only portraits (deterministic
   per figure: race, sex, age, seeded colors and faces). With a dump whose
   figure ids match this world, those figures additionally get real syndromes
   and dwarf hair/beard lengths and shapings.
5. **Check:** the command prints `N composed, M cached, K skipped, D
   degenerate`. Portraits land in `worlds/<world-id>-portraits/` and appear
   immediately (server v1.2.0+; no restart needed). The world picker card
   shows `portraits X / Y`.

### What won't compose

- **Goblins and most kobolds**: an upstream geometry bug in the compositor's
  sprite-sheet handling; those figures intentionally show no portrait rather
  than a broken one. Dwarves, elves and humans compose cleanly.
- Races without portrait sheets (dragons, hydras, …): nothing to draw.

Re-run step 4 any time — unchanged figures are cached and skipped. Play more
of the fortress, dump again, re-run to pick up new living figures. Without a
matching dump, colors and faces are deterministic per figure id — varied and
stable, but not the game's stored values.

## World map tiles (optional)

The World Map page can draw the map with Dwarf Fortress's own world-map
tileset instead of flat biome colors. The game's tile images are not part of
the legends export, so the app composes them locally from your DF install.

1. Open **World Map**. If tiles have not been composed for that world yet, a
   **DF world-map tiles** panel is shown.
2. Paste the path to your Dwarf Fortress install folder (the one containing
   `data/vanilla/vanilla_world_map/`) and click **Save & compose**. The path
   is remembered for every world.
3. **Game tiles** mode becomes the default: terrain, forests, mountains,
   site markers come from the game's own sprites; named rivers are drawn as
   light polylines. The Biomes, Elevation, Evilness and Savagery views keep
   working — switch between them at any time.

Composing takes a few seconds per world; repeat it after importing a new
world. Requirements: running from a source checkout, plus Python and Pillow
(`pip install pillow`) — the prebuilt binaries do not bundle the compositor.
From a terminal it is:

```sh
python3 tools/worldmap.py worlds/<world-id>.db --df <path/to/Dwarf Fortress>
```

## Map data: what each export unlocks

The v1.3.0 world map pulls its detail from exports that ride along with the
drop (matched by filename). What each one feeds:

- `*-legends.xml` — the required base export: regions, sites, figures. The
  △/● site markers on the map come from here.
- `*-legends_plus.xml` — the expanded export (DFHack's `exportlegends`
  script): supplies the `rivers` and `peaks` tables. Named river polylines
  (every mode, Game tiles included) and ▲ peak markers need it.
- `world_map.csv` — the DFHack world-map CSV (`DFHACK_WORLD_MAP` header):
  one row per world tile (biome, elevation, evilness, savagery, volcanism).
  Feeds the Biomes / Elevation / Evilness / Savagery modes and the relief
  shading.
- Your DF install folder — only for **Game tiles** mode: the compositor
  stamps terrain, forest, mountain and site sprites from the game's tileset.

Upgrade notes for worlds imported before v1.3.0:

- Re-run **Save & compose** (World Map page) or the CLI line above once per
  world: PNGs composed before v1.3.0 still bake in the old phantom-river
  layer from the CSV's river bitmask.
- That bitmask column is now ignored — it is per-tile noise in exports, not
  a connection mask. Rivers come from the legends export's `rivers` table
  instead; worlds without a legends_plus companion simply show no rivers.

## Options

```sh
node --experimental-sqlite server.js [port] [worlds-dir]
```

- `node --experimental-sqlite server.js 9000` — use port 9000.
- `node --experimental-sqlite server.js 8788 /path/to/my/worlds` — store the
  imported databases somewhere else.

## Troubleshooting

| Problem | Fix |
|---|---|
| `python3 unavailable` | Python isn't installed, or is named `python` (Windows). Install Python, or run with `PYTHON_BIN=python`. |
| `node:sqlite` / `ERR_UNKNOWN_BUILTIN_MODULE` | Your Node is older than 22.5 — update it. |
| `ExperimentalWarning: SQLite` | Normal. Safe to ignore. |
| Port already in use | Start on another port: `… server.js 9000`. |

## How it works

<details>
<summary>Architecture</summary>

- **`server.js`** — a zero-dependency Node server (`node:http` +
  `node:sqlite`) that serves the UI and a JSON API.
- **`importer.py`** — parses the legends XML into a SQLite database, using
  only the Python standard library. The server runs it as a subprocess.
- **`public/`** — a vanilla JavaScript single-page app (no framework, no build
  step).

Nothing leaves your machine; every world lives in a local `worlds/<id>.db`.

</details>
