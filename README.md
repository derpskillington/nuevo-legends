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
   tile for its region, a site for its detail page.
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
the legends export does not contain the appearance data behind it. Legends
Tome can recompose those portraits from the game's own sprite sheets:

1. **Dump appearances from the game** (optional, but better): copy
   `tools/portrait-dump.lua` into your DF install's `dfhack-config/scripts/`
   folder, load the world with DFHack, and type `portrait-dump` in the DFHack
   console. It writes `portrait-dump.json` into the game folder. Without a
   dump, basic portraits still compose — they just lose syndrome and
   hair/beard detail.
2. **Install the compositor** (Python 3.11+) — the portrait rendering is by
   Been012's [df-portrait-compositor](https://github.com/Been012/df-portrait-compositor):
   `pip install df-portrait-compositor`
3. **Compose**:

   ```sh
   python3 tools/portraits.py worlds/<world>.db /path/to/portrait-dump.json
   ```

   Portraits are written next to the world DB (`worlds/<id>-portraits/`),
   cached, and appear on figure pages and in family trees. Re-run any time —
   only changed figures recompose. Omit the dump argument for metadata-only
   portraits.
4. **Known limits**: composition works for dwarves, elves, humans and (in
   part) kobolds. Goblin and most kobold sprite sheets have a geometry bug
   upstream in the compositor, so those figures show no portrait rather than
   a broken one. Without a matching dump, colors and faces are deterministic
   per figure id — varied and stable, but not the game's stored values.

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
