#!/usr/bin/env python3
"""portraits.py — compose Legends Tome portraits for historical figures.

Reads a world database plus an optional portrait-dump.json (produced by
tools/portrait-dump.lua, run inside DFHack) and composes a portrait PNG per
figure with df-portrait-compositor from the game's own sprite sheets.

What feeds the compositor today:
  * race / sex / age (birth & death years) from the world DB
  * syndrome flags (vampire / zombie / necromancer / ghost / werebeast)
    from the dump
  * dwarf hair & beard length / shaping from the dump's tissue slots, using
    the tissue index layout documented by the compositor (male: 0,1 sideburns,
    2 beard, 3 moustache, 4,5 eyebrows, 6,7 scalp hair; female: 0,1 eyebrows,
    2,3 scalp hair)
  * everything else (skin/hair/beard colors, face modifiers, equipment) falls
    back to the compositor's defaults — semantic tissue colors are not in the
    dump yet; see the v2 notes at the top of tools/portrait-dump.lua

Usage:
  python3 tools/portraits.py <world.db> [portrait-dump.json]
      [--df PATH] [--out DIR] [--only 1,2,3] [--limit N]

Requires Python 3.11+, Pillow and df-portrait-compositor:
  pip install df-portrait-compositor

Portraits are cached next to the world as <world-stem>-portraits/<id>.png
with a hash sidecar; figures whose appearance did not change are not
recomposed. The server serves them at /api/portraits/<id>?world=<world>.
"""
import argparse
import hashlib
import json
import random
import sqlite3
import sys
from pathlib import Path

DF_DEFAULT = (
    "/Users/duckstab/Library/Application Support/CrossOver/Bottles/Steam/"
    "drive_c/Program Files (x86)/Steam/steamapps/common/Dwarf Fortress"
)
PORTRAIT_RACES = ("DWARF", "ELF", "HUMAN", "GOBLIN", "KOBOLD")
STYLE_NAMES = {0: "NEATLY_COMBED", 1: "BRAIDED", 2: "DOUBLE_BRAIDS",
               3: "PONY_TAIL", 4: "CLEAN_SHAVEN"}
MALE_SLOTS = {"hair": 6, "beard": 2}
FEMALE_SLOTS = {"hair": 2}

# Color / shaping vocabularies the compositor's own CLI demos use; the
# pseudo-appearance below draws from these so names always resolve.
SKIN_COLORS = [
    "DARK_BROWN", "BURNT_UMBER", "BROWN", "CINNAMON", "COPPER", "DARK_TAN",
    "PALE_BROWN", "RAW_UMBER", "SEPIA", "DARK_PEACH", "ECRU",
    "PALE_CHESTNUT", "PEACH", "TAN", "TAUPE_SANDY", "PALE_PINK", "PINK",
    "TAUPE_PALE",
]
HAIR_COLORS = [
    "BLACK", "CHARCOAL", "CHESTNUT", "CINNAMON", "COPPER", "MAHOGANY",
    "PUMPKIN", "RAW_UMBER", "RUSSET", "AMBER", "AUBURN", "BURNT_SIENNA",
    "DARK_CHESTNUT", "LIGHT_BROWN", "OCHRE", "PALE_BROWN", "SEPIA",
    "TAUPE_DARK", "TAUPE_GRAY", "TAUPE_MEDIUM", "BROWN", "BURNT_UMBER",
    "CHOCOLATE", "DARK_BROWN", "BUFF", "DARK_TAN", "ECRU", "FLAX", "GOLD",
    "GOLDEN_YELLOW", "GOLDENROD", "PALE_CHESTNUT", "SAFFRON", "TAN",
    "TAUPE_PALE", "TAUPE_SANDY", "GRAY", "WHITE",
]
SHAPINGS = ["", "NEATLY_COMBED", "BRAIDED", "DOUBLE_BRAIDS", "PONY_TAILS"]
# Skintones per race, biased toward what the game's own portraits show for
# each people; anything off-list falls back to the full set.
SKIN_BY_RACE = {
    "DWARF": ["PEACH", "DARK_PEACH", "PALE_PINK", "PINK", "TAUPE_PALE",
              "ECRU", "TAN", "DARK_TAN"],
    "ELF": ["PINK", "PALE_PINK", "PEACH", "DARK_PEACH", "ECRU", "TAN",
            "TAUPE_SANDY", "PALE_BROWN"],
}
FACE_MODIFIERS = ("head_broadness", "eye_round_vs_narrow", "eye_deep_set",
                  "eyebrow_density", "nose_upturned", "nose_length",
                  "nose_broadness")


def pseudo_appearance(fig):
    """Deterministic per-figure stand-in appearance.

    The real tissue colors / lengths / face modifiers live in the save and
    reach us only through a DFHack dump that matches this world; without it
    every figure of the same sex and age class would compose identically.
    Seeding by figure id keeps each portrait stable across runs while giving
    neighbors visibly different faces, hair and beards.
    """
    rng = random.Random(f"{fig['race']}:{fig['id']}")
    hair = rng.choice(HAIR_COLORS)
    app = {
        "skin_color": rng.choice(SKIN_BY_RACE.get(fig["race"], SKIN_COLORS)),
        "hair_color": hair,
        "eyebrow_color": hair,
        "beard_color": hair,
        "hair_length": rng.randint(60, 300),
        "beard_length": rng.randint(0, 350) if fig["sex"] == "M" else 0,
    }
    app["hair_shaping"] = rng.choice(SHAPINGS)
    app["beard_shaping"] = rng.choice(SHAPINGS) if app["beard_length"] > 60 else ""
    for field in FACE_MODIFIERS:
        app[field] = rng.randint(80, 140)
    return app


def tissue(dump_unit, slot):
    t = dump_unit.get("tissues") or []
    return t[slot] if slot is not None and slot < len(t) else None


def appearance_for(fig, dump_unit):
    birth, death = fig["birthYear"], fig["deathYear"]
    # Pseudo-appearance first: a deterministic per-figure RNG so portraits
    # actually vary between figures; real dump values below override it.
    app = pseudo_appearance(fig)
    app.update({
        "sex": "female" if fig["sex"] == "F" else "male",
        "age": (death - birth) if death is not None and birth is not None else 30,
        "random_seed": fig["id"],
    })
    syn = " ".join((dump_unit or {}).get("syndromes") or []).upper()
    for key, token in (("is_vampire", "VAMPIRE"), ("is_zombie", "ZOMBIE"),
                       ("is_necromancer", "NECROMANCER"), ("is_ghost", "GHOST"),
                       ("is_werebeast", "WEREBEAST")):
        if token in syn:
            app[key] = True
    if fig["race"] == "DWARF" and dump_unit:
        slots = MALE_SLOTS if app["sex"] == "male" else FEMALE_SLOTS
        for field, slot in (("hair", slots.get("hair")), ("beard", slots.get("beard"))):
            t = tissue(dump_unit, slot)
            if t and (t.get("length") or 0) > 0:
                app[field + "_length"] = t["length"]
                st = STYLE_NAMES.get(t.get("style"))
                if st and st != "CLEAN_SHAVEN":
                    app[field + "_shaping"] = st
    return app


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("db", help="world database (.db)")
    ap.add_argument("dump", nargs="?", help="portrait-dump.json from DFHack")
    ap.add_argument("--df", default=DF_DEFAULT, help="Dwarf Fortress install dir")
    ap.add_argument("--out", help="portrait output dir (default <db>-portraits/)")
    ap.add_argument("--only", help="comma-separated figure ids")
    ap.add_argument("--limit", type=int, default=0, help="cap on figures composed")
    args = ap.parse_args()

    try:
        from df_portrait_compositor import DwarfAppearanceData, compose_portrait
    except ImportError:
        sys.exit("df-portrait-compositor missing — install it with Python 3.11+:\n"
                 "  pip install df-portrait-compositor")
    if not Path(args.df).is_dir():
        sys.exit(f"DF install not found: {args.df} (pass --df)")

    db = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    figures = [dict(r) for r in db.execute(
        "SELECT id,name,race,sex,birth_year AS birthYear,death_year AS deathYear "
        "FROM figures ORDER BY id")]

    dump = {}
    if args.dump:
        p = Path(args.dump)
        if not p.exists():
            sys.exit(f"dump not found: {p}")
        for u in json.load(open(p, encoding="utf-8")).get("units", []):
            if not u.get("error"):
                dump[u["hfid"]] = u

    by_id = {f["id"]: f for f in figures}
    if args.only:
        targets = [by_id[int(x)] for x in args.only.split(",") if int(x) in by_id]
    elif dump:
        targets = [by_id[h] for h in dump if h in by_id]
        if not targets:
            print(f"warning: dump holds {len(dump)} units but none match figures in "
                  f"{args.db} — it is from a different world/save; drop the dump "
                  "argument for metadata-only portraits")
    else:
        targets = [f for f in figures if f["race"] in PORTRAIT_RACES]
        print("no dump given — targeting every portrait-supported figure; "
              "use --only/--limit to cap the run")
    if args.limit:
        targets = targets[:args.limit]

    out = Path(args.out) if args.out else Path(args.db).with_suffix("").parent / \
        (Path(args.db).stem + "-portraits")
    out.mkdir(parents=True, exist_ok=True)

    composed = cached = skipped = degenerate = 0
    for fig in targets:
        if fig["race"] not in PORTRAIT_RACES:
            skipped += 1
            continue
        app = appearance_for(fig, dump.get(fig["id"]))
        png = out / f"{fig['id']}.png"
        hash_file = out / f"{fig['id']}.hash"
        want = hashlib.md5(json.dumps([app, fig["race"]], sort_keys=True).encode()).hexdigest()
        if png.exists() and hash_file.exists() and hash_file.read_text().strip() == want:
            cached += 1
            continue
        try:
            img = compose_portrait(args.df, DwarfAppearanceData(**app), scale=2, race=fig["race"])
        except Exception as e:  # noqa: BLE001 — one bad figure must not stop the run
            print(f"  skip #{fig['id']} {fig['name']}: {e}")
            skipped += 1
            continue
        # The compositor returns near-empty canvases for races whose sprite
        # sheet geometry it misparses upstream (GOBLIN/KOBOLD today: the
        # matched tiles land on empty cells). Refuse to cache degenerate
        # portraits; figures of those races show no portrait until fixed.
        hist = img.getchannel("A").histogram()
        total = img.width * img.height
        if total - hist[0] < 0.10 * total:
            degenerate += 1
            continue
        img.save(png)
        hash_file.write_text(want)
        composed += 1

    print(f"portraits: {composed} composed, {cached} cached, {skipped} skipped, "
          f"{degenerate} degenerate (upstream sheet bug) -> {out}")


if __name__ == "__main__":
    main()