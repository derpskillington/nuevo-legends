#!/usr/bin/env python3
"""worldmap.py — composite a world map PNG from DF's own world-map tileset.

Mirrors tools/portraits.py: needs a Dwarf Fortress install (tile sheets under
data/vanilla/vanilla_world_map/graphics/) plus a world database. The DF path
is never assumed — pass --df (or set LEGENDS_DF_PATH); the app prompts for it
and stores the choice server-side.

Renders, per world tile: terrain tiles (biome -> token family, with the
  evil/savage suffix the game uses), forest and mountain 32px overlays,
  named river polylines from the legends export (12+ tiles; the legacy
  CSV river bitmask is noise), and site markers. Output goes to
  worlds/<id>-map/map.png; the app shows it as the map's base layer.

Usage:
  python3 tools/worldmap.py <world.db> --df <DF install dir> [--out DIR]

Requires Python 3.9+ and Pillow.
"""
import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path

from PIL import Image, ImageDraw

GRAPHICS_SUBDIR = Path("data/vanilla/vanilla_world_map/graphics")
TILE = 16          # terrain / details tile size
OVER = 32          # forest / mountain overlay tile size
OVER_OFFSET = (OVER - TILE) // 2

# biome index -> (base token, forest token or None, mountain overlay?)
# indices follow DFHack's biome_type order (same list as public/app.js).
BIOMES = {
    0: ("HILLS", None, True),
    1: ("GLACIER", None, False),
    2: ("TUNDRA", None, False),
    3: ("SWAMP", None, False), 4: ("SWAMP", None, False),
    5: ("MARSH", None, False), 6: ("MARSH", None, False),
    7: ("SWAMP", None, False), 8: ("SWAMP", None, False), 9: ("SWAMP", None, False),
    10: ("MARSH", None, False), 11: ("MARSH", None, False),
    12: ("GRASSLAND_TEMP", "FOREST_TAIGA", False),
    13: ("GRASSLAND_TEMP", "FOREST_CONIFER_TEMP", False),
    14: ("GRASSLAND_TEMP", "FOREST_BROADLEAF_TEMP", False),
    15: ("GRASSLAND_TROP", "FOREST_CONIFER_TROP", False),
    16: ("GRASSLAND_TROP", "FOREST_BROADLEAF_TROP_DRY", False),
    17: ("GRASSLAND_TROP", "FOREST_BROADLEAF_TROP_MOIST", False),
    18: ("GRASSLAND_TEMP", None, False), 19: ("SAVANNA_TEMP", None, False),
    20: ("SHRUBLAND", None, False), 21: ("GRASSLAND_TROP", None, False),
    22: ("SAVANNA_TROP", None, False), 23: ("SHRUBLAND", None, False),
    24: ("BADLANDS", None, False), 25: ("ROCKY_PLAINS", None, False),
    26: ("SAND_DESERT", None, False),
    27: ("OCEAN", None, False), 28: ("OCEAN", None, False), 29: ("FROZEN_OCEAN", None, False),
    30: ("LAKE", None, False), 31: ("LAKE", None, False), 32: ("LAKE", None, False),
    33: ("LAKE", None, False), 34: ("LAKE", None, False), 35: ("LAKE", None, False),
    36: ("LAKE", None, False), 37: ("LAKE", None, False), 38: ("LAKE", None, False),
    39: ("LAKE", None, False), 40: ("LAKE", None, False), 41: ("LAKE", None, False),
    42: ("LAKE", None, False), 43: ("LAKE", None, False), 44: ("OCEAN", None, False),
    45: ("LAKE", None, False), 46: ("LAKE", None, False), 47: ("OCEAN", None, False),
    48: ("LAKE", None, False), 49: ("ROCKY_HILLS", None, False),
    50: ("BADLANDS", None, False),
}


SITE_TOKENS = {
    "hamlet": "SITE_VILLAGE", "village": "SITE_VILLAGE", "camp": "SITE_CAMP",
    "castle": "SITE_CASTLE", "fort": "SITE_FORT", "fortress": "SITE_FORTRESS",
    "monastery": "SITE_MONASTERY", "monastary": "SITE_MONASTERY",
    "hillocks": "SITE_HILLOCKS", "tomb": "SITE_TOMB",
    "dark fortress": "SITE_DARK_FORTRESS_1", "dark pits": "SITE_DARK_FORTRESS_2",
    "lair": "SITE_LAIR_BURROW", "mysterious lair": "SITE_LABYRINTH",
    "forest retreat": "SITE_FOREST_RETREAT_1", "ruin": "SITE_RUIN",
}


def load_tile_pages(graphics_dir: Path):
    """[TILE_PAGE:NAME] blocks -> {name: (image, tile_w, tile_h)}."""
    pages = {}
    cur = None
    for line in (graphics_dir / "tile_page_world_map.txt").read_text(errors="replace").splitlines():
        line = line.strip()
        if line.startswith("[TILE_PAGE:"):
            cur = line.split(":", 2)[1].rstrip("]")
            pages[cur] = {}
        elif cur and line.startswith("[FILE:"):
            pages[cur]["file"] = line.split(":", 1)[1].rstrip("]")
        elif cur and line.startswith("[TILE_DIM:"):
            a, b = line.split(":", 1)[1].rstrip("]").split(":")
            pages[cur]["w"], pages[cur]["h"] = int(a), int(b)
    for name, meta in pages.items():
        img = Image.open(graphics_dir / meta["file"]).convert("RGBA")
        pages[name] = (img, meta.get("w", TILE), meta.get("h", TILE))
    return pages


def load_token_cells(graphics_dir: Path):
    """[TILE_GRAPHICS:PAGE:col:row:TOKEN:variant] -> {token: [(col, row, page)]}."""
    cells = {}
    for line in (graphics_dir / "graphics_world_map.txt").read_text(errors="replace").splitlines():
        line = line.strip()
        if not line.startswith("[TILE_GRAPHICS:"):
            continue
        parts = line[1:].rstrip("]").split(":")
        if len(parts) < 5:
            continue
        _, page, col, row, token = parts[:5]
        cells.setdefault(token, []).append((int(col), int(row), page))
    return cells


def pick(token_cells, token, x, y):
    """Deterministic variant cell for a token, so terrain gets texture variety."""
    opts = token_cells.get(token)
    if not opts:
        return None
    col, row, page = opts[(x * 31 + y * 17) % len(opts)]
    return col, row, page


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("db", help="world database (.db)")
    ap.add_argument("--df", default=os.environ.get("LEGENDS_DF_PATH"),
                    help="Dwarf Fortress install dir (or set LEGENDS_DF_PATH)")
    ap.add_argument("--out", help="output dir (default <db>-map/)")
    args = ap.parse_args()

    if not args.df:
        sys.exit("no DF install path — pass --df <dir> or set LEGENDS_DF_PATH "
                 "(the app prompts for it and stores the choice)")
    graphics = Path(args.df) / GRAPHICS_SUBDIR
    if not graphics.is_dir():
        sys.exit(f"not a Dwarf Fortress install (no {GRAPHICS_SUBDIR}): {args.df}")

    pages = load_tile_pages(graphics)
    cells = load_token_cells(graphics)

    db = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    meta = dict(db.execute("SELECT key, value FROM meta"))
    mw, mh = (int(v) for v in meta.get("map_size", "0x0").split("x"))
    tiles = db.execute(
        "SELECT x, y, biome, elev, evil, savage, peak, volc FROM world_tiles").fetchall()
    if not tiles or not mw:
        sys.exit("world has no map tiles (import a legends export with map data)")

    # elevation bands for mountain overlays, from this world's own mountain tiles
    elevs = sorted(t[3] for t in tiles if t[2] == 0)
    lo = elevs[len(elevs) // 3] if elevs else 0
    hi = elevs[2 * len(elevs) // 3] if elevs else 0

    W, H = mw * TILE, mh * TILE
    layers = [Image.new("RGBA", (W, H), (0, 0, 0, 0)) for _ in range(5)]
    base, forest, mountain, river, site = layers

    def sprite(layer_idx, page_name, col, row, xy):
        img, tw, th = pages[page_name]
        crop = img.crop((col * tw, row * th, col * tw + tw, row * th + th))
        layers[layer_idx].paste(crop, xy, crop)

    counts = {"terrain": 0, "forest": 0, "mountain": 0, "river": 0, "site": 0}
    fallback = None
    for x, y, biome, elev, evil, savage, peak, volc in tiles:
        base_tok, forest_tok, is_mtn = BIOMES.get(biome, ("GRASSLAND_TEMP", None, False))
        if evil and savage:
            base_tok += "_EVILSAV"
        elif evil:
            base_tok += "_EVIL"
        cell = pick(cells, base_tok, x, y)
        if cell is None:
            cell = fallback or pick(cells, "OCEAN", x, y)
        if cell is None:
            continue
        fallback = fallback or cell
        sprite(0, cell[2], cell[0], cell[1], (x * TILE, y * TILE))
        counts["terrain"] += 1
        px, py = x * TILE - OVER_OFFSET, y * TILE - OVER_OFFSET
        if forest_tok:
            fc = pick(cells, forest_tok, x, y)
            if fc:
                sprite(1, fc[2], fc[0], fc[1], (px, py))
                counts["forest"] += 1
        if is_mtn:
            if peak:
                mt = "MOUNTAIN_PEAK"
            elif volc > 90:  # exportmap volcanism is a 0-100 percentage
                mt = "VOLCANO"
            else:
                mt = "MOUNTAIN_LOW" if elev < lo else "MOUNTAIN_MID" if elev < hi else "MOUNTAIN_HIGH"
            mc = pick(cells, mt, x, y)
            if mc:
                sprite(2, mc[2], mc[0], mc[1], (px, py))
                counts["mountain"] += 1

    for sx, sy, stype in db.execute("SELECT x, y, type FROM sites"):
        tok = SITE_TOKENS.get((stype or "").strip().lower())
        if not tok:
            continue
        sc = pick(cells, tok, sx, sy)
        if sc:
            sprite(4, sc[2], sc[0], sc[1], (sx * TILE, sy * TILE))
            counts["site"] += 1

    # Rivers: named polylines from the legends export. The legacy CSV's
    # river_dirs column is per-tile noise, not a connection mask, so tiles
    # mode draws the same waterways as the data modes (12+ tile threshold,
    # same pale blue — see public/app.js drawBiomeMap).
    RIVER_MIN_PTS = 12
    river_w = max(1, round(TILE * 0.18))
    rd = ImageDraw.Draw(river)
    for (path_json,) in db.execute("SELECT path FROM rivers"):
        pts = json.loads(path_json)
        if len(pts) < RIVER_MIN_PTS:
            continue
        xy = [((px + 0.5) * TILE, (py + 0.5) * TILE) for px, py in pts]
        rd.line(xy, fill=(126, 190, 214, 140), width=river_w, joint="curve")
        rr = river_w / 2
        for ex, ey in (xy[0], xy[-1]):
            rd.ellipse([ex - rr, ey - rr, ex + rr, ey + rr], fill=(126, 190, 214, 140))
        counts["river"] += 1

    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for layer in layers:
        out = Image.alpha_composite(out, layer)
    dest = Path(args.out) if args.out else \
        Path(args.db).with_suffix("").parent / (Path(args.db).stem + "-map")
    dest.mkdir(parents=True, exist_ok=True)
    out.save(dest / "map.png")
    print("worldmap: " + ", ".join(f"{k}={v}" for k, v in counts.items())
          + f" -> {dest / 'map.png'}")


if __name__ == "__main__":
    main()