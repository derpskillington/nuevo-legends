# Legends Explorer

Explore a Dwarf Fortress legends export: biome world map, family trees,
civilizations, regions, sites, monsters, artifacts and the full event record —
in a clean, modern browser UI.

Runs entirely on your own machine. It has **no third-party packages** — just
two free runtimes (Node.js and Python) that you install once.

---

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
legends explorer → http://localhost:8788  (worlds: /your/path/worlds)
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

## Stopping

Press **Ctrl + C** in the terminal window to stop the server.

---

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
