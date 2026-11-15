#!/usr/bin/env python3
"""Import a Dwarf Fortress legends XML export into world.db (SQLite).

Usage: python3 importer.py [legends.xml] [world.db]

Zero dependencies: xml.etree + sqlite3 + the CP437 codec ship with Python.
The XML is regular DF output (no attributes, no CDATA), so a plain DOM parse
of the ~2 MB file is fine.
"""
import json
import re
import sqlite3
import sys
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def to_int(text, default=None):
    try:
        v = int(text)
    except (TypeError, ValueError):
        return default
    return v if v >= 0 else default


def elem_to_obj(el):
    """Convert an element to a plain dict; repeated children become lists."""
    obj = {}
    for child in el:
        val = elem_to_obj(child) if len(child) else (child.text or "").strip()
        if child.tag in obj:
            if not isinstance(obj[child.tag], list):
                obj[child.tag] = [obj[child.tag]]
            obj[child.tag].append(val)
        else:
            obj[child.tag] = val
    return obj


def prettify(raw):
    """NIGHT_CREATURE_10 -> Night Creature 10."""
    if not raw:
        return None
    return raw.title().replace("_", " ") if raw == raw.upper() else raw


RACE_DISPLAY = {}  # filled during import


def race_name(race):
    if not race:
        return None
    if race in RACE_DISPLAY:
        return RACE_DISPLAY[race]
    name = race.replace("_", " ").title()
    name = re.sub(r"\b(\d+)\b", r"\1", name)
    return name


CIVILIZED = {"DWARF", "HUMAN", "ELF", "GOBLIN"}
CIVILIZED_LC = {r.lower() for r in CIVILIZED}

# hfid-bearing fields on events, mapped to a human role label
HFID_ROLES = {
    "hfid": "subject",
    "slayer_hfid": "slayer",
    "defending_hfid": "defender",
    "attacking_hfid": "attacker",
    "noncom_hfid": "bystander",
    "target_hfid": "target",
    "hfid_target": "target",
    "woundee_hfid": "wounded",
    "wounder_hfid": "wounder",
    "group_1_hfid": "party a",
    "group_2_hfid": "party b",
    "group_hfid": "traveler",
    "corruptor_hfid": "corruptor",
    "trickster_hfid": "trickster",
    "winner_hfid": "winner",
    "competitor_hfid": "competitor",
    "snatcher_hfid": "snatcher",
    "attacker_general_hfid": "attacker general",
    "defender_general_hfid": "defender general",
    "attacker_hfid": "attacker",
    "changee_hfid": "changed",
    "changer_hfid": "changer",
    "convicted_hfid": "convicted",
    "persecutor_hfid": "persecutor",
    "builder_hfid": "builder",
    "acquirer_hfid": "acquirer",
    "hist_figure_id": "author",
    "author_hfid": "author",
    "actor_id": "actor",
    "plot_actor": "plot actor",
    "owner_hfid": "owner",
    "hf_id": "participant",
    "attacker_merc_enid": None,  # civ fields below
    "war_buddy": "war buddy",
    "artistic_buddy": "artistic buddy",
    "childhood_friend": "childhood friend",
    "jealous_obsession": "obsession",
    "deity": "deity",
    "love": "love",
    "respect": "respected",
    "trust": "trusted",
    "loyalty": "loyal to",
    "fear": "feared",
    "traveling_unit": "companion",
    "journey_pet": None,
    "hfid_1": "party a",
    "hfid_2": "party b",
}

ENID_ROLES = {
    "entity_id": "entity",
    "civ_id": "civ",
    "site_civ_id": "site owner",
    "attacking_enid": "attacker civ",
    "defending_enid": "defender civ",
    "attacker_civ_id": "attacker civ",
    "defender_civ_id": "defender civ",
    "initiating_enid": "initiator",
    "joining_enid": "joiner",
    "aggressor_ent_id": "aggressor",
    "defender_ent_id": "defender",
    "convicter_enid": "convicter civ",
    "persecutor_enid": "persecutor civ",
    "target_enid": "target civ",
    "target_entity_id": "target civ",
    "entity_id_1": "party a",
    "entity_id_2": "party b",
    "aggressor_ent_id ": "aggressor",
    "site_id": None,
}


# ---------------------------------------------------------------------------
# schema
# ---------------------------------------------------------------------------

SCHEMA = """
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;

CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS regions(
  id INTEGER PRIMARY KEY, name TEXT, type TEXT, evilness INTEGER);

CREATE TABLE IF NOT EXISTS world_tiles(
  x INTEGER, y INTEGER, biome INTEGER, elev INTEGER, evil INTEGER,
  savage INTEGER, flags INTEGER, volc INTEGER, peak INTEGER, river INTEGER,
  region_id INTEGER, PRIMARY KEY (x, y));

CREATE TABLE IF NOT EXISTS region_tiles(region_id INTEGER, x INTEGER, y INTEGER);
CREATE INDEX IF NOT EXISTS idx_rt_reg ON region_tiles(region_id);

CREATE TABLE IF NOT EXISTS landmasses(
  id INTEGER PRIMARY KEY, name TEXT, x1 INTEGER, y1 INTEGER, x2 INTEGER, y2 INTEGER);

CREATE TABLE IF NOT EXISTS peaks(
  id INTEGER PRIMARY KEY, name TEXT, x INTEGER, y INTEGER, height INTEGER);

CREATE TABLE IF NOT EXISTS rivers(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, path TEXT,
  end_x INTEGER, end_y INTEGER);

CREATE TABLE IF NOT EXISTS constructions(
  id INTEGER PRIMARY KEY, name TEXT, type TEXT, x INTEGER, y INTEGER);

CREATE TABLE IF NOT EXISTS identities(
  id INTEGER PRIMARY KEY, name TEXT, hfid INTEGER, entity_id INTEGER, birth_year INTEGER);
CREATE INDEX IF NOT EXISTS idx_ident_hf ON identities(hfid);

CREATE TABLE IF NOT EXISTS creature_names(idx INTEGER PRIMARY KEY, creature_id TEXT, name TEXT);

CREATE TABLE IF NOT EXISTS event_relationships(
  event_id INTEGER, relationship TEXT, source_hf INTEGER, target_hf INTEGER, year INTEGER);
CREATE INDEX IF NOT EXISTS idx_er_src ON event_relationships(source_hf);
CREATE INDEX IF NOT EXISTS idx_er_tgt ON event_relationships(target_hf);

CREATE TABLE IF NOT EXISTS site_populations(site_id INTEGER, race TEXT, n INTEGER);
CREATE INDEX IF NOT EXISTS idx_sp_site ON site_populations(site_id);

CREATE TABLE IF NOT EXISTS world_populations(race TEXT PRIMARY KEY, n INTEGER);

CREATE TABLE IF NOT EXISTS entity_occasions(id INTEGER PRIMARY KEY, entity_id INTEGER, name TEXT, events TEXT);

CREATE TABLE IF NOT EXISTS chronicle(key TEXT PRIMARY KEY, text TEXT);

CREATE TABLE IF NOT EXISTS entity_children(parent_id INTEGER, child_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_ec_parent ON entity_children(parent_id);

CREATE TABLE IF NOT EXISTS entity_worship(entity_id INTEGER, hfid INTEGER);
CREATE INDEX IF NOT EXISTS idx_ew_ent ON entity_worship(entity_id);

CREATE TABLE IF NOT EXISTS underground_regions(
  id INTEGER PRIMARY KEY, type TEXT, depth INTEGER);

CREATE TABLE IF NOT EXISTS sites(
  id INTEGER PRIMARY KEY, type TEXT, name TEXT,
  x INTEGER, y INTEGER, rect TEXT,
  civ_id INTEGER, owner_id INTEGER, subname TEXT, owner_name TEXT,
  parent_civ_name TEXT, structures TEXT);

CREATE TABLE IF NOT EXISTS artifacts(
  id INTEGER PRIMARY KEY, name TEXT, site_id INTEGER,
  item_type TEXT, item_subtype TEXT, mat TEXT);

CREATE TABLE IF NOT EXISTS site_properties(
  id INTEGER PRIMARY KEY AUTOINCREMENT, site_id INTEGER,
  property_id INTEGER, owner_hfid INTEGER, raw TEXT);

CREATE TABLE IF NOT EXISTS figures(
  id INTEGER PRIMARY KEY, name TEXT, race TEXT, race_display TEXT,
  caste TEXT, sex TEXT, associated_type TEXT,
  birth_year INTEGER, birth_seconds72 INTEGER,
  death_year INTEGER, death_seconds72 INTEGER, appeared INTEGER,
  civilized INTEGER DEFAULT 0, raw TEXT);

CREATE TABLE IF NOT EXISTS figure_entity_links(
  figure_id INTEGER, entity_id INTEGER, link_type TEXT);
CREATE INDEX IF NOT EXISTS idx_fel_fig ON figure_entity_links(figure_id);
CREATE INDEX IF NOT EXISTS idx_fel_ent ON figure_entity_links(entity_id);

CREATE TABLE IF NOT EXISTS figure_site_links(
  figure_id INTEGER, site_id INTEGER, link_type TEXT);
CREATE INDEX IF NOT EXISTS idx_fsl_fig ON figure_site_links(figure_id);

CREATE TABLE IF NOT EXISTS figure_links(
  figure_id INTEGER, target_id INTEGER, link_type TEXT);
CREATE INDEX IF NOT EXISTS idx_fl_fig ON figure_links(figure_id);
CREATE INDEX IF NOT EXISTS idx_fl_target ON figure_links(target_id);

CREATE TABLE IF NOT EXISTS figure_skills(
  figure_id INTEGER, skill TEXT, total_ip INTEGER);
CREATE INDEX IF NOT EXISTS idx_fs_fig ON figure_skills(figure_id);

CREATE TABLE IF NOT EXISTS figure_positions(
  figure_id INTEGER, entity_id INTEGER, position_profile_id INTEGER,
  start_year INTEGER, end_year INTEGER, former INTEGER);
CREATE INDEX IF NOT EXISTS idx_fp_fig ON figure_positions(figure_id);
CREATE INDEX IF NOT EXISTS idx_fp_ent ON figure_positions(entity_id);

CREATE TABLE IF NOT EXISTS entities(
  id INTEGER PRIMARY KEY, name TEXT, race TEXT, race_display TEXT,
  form TEXT, population INTEGER, type TEXT);

CREATE TABLE IF NOT EXISTS entity_positions(
  entity_id INTEGER, position_id INTEGER, name TEXT,
  name_male TEXT, name_female TEXT);
CREATE INDEX IF NOT EXISTS idx_epos_ent ON entity_positions(entity_id);

CREATE TABLE IF NOT EXISTS entity_position_assignments(
  entity_id INTEGER, position_id INTEGER, histfig INTEGER);
CREATE INDEX IF NOT EXISTS idx_epa_ent ON entity_position_assignments(entity_id);
CREATE INDEX IF NOT EXISTS idx_epa_hf ON entity_position_assignments(histfig);

CREATE TABLE IF NOT EXISTS entity_populations(
  id INTEGER PRIMARY KEY, entity_id INTEGER, race TEXT, raw TEXT,
  population INTEGER);

CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, year INTEGER, seconds72 INTEGER, type TEXT,
  subtype TEXT, site_id INTEGER, subregion_id INTEGER,
  feature_layer_id INTEGER, x INTEGER, y INTEGER, raw TEXT);
CREATE INDEX IF NOT EXISTS idx_ev_year ON events(year);
CREATE INDEX IF NOT EXISTS idx_ev_type ON events(type);
CREATE INDEX IF NOT EXISTS idx_ev_sub ON events(subregion_id);
CREATE INDEX IF NOT EXISTS idx_ev_site ON events(site_id);

CREATE TABLE IF NOT EXISTS event_links(
  event_id INTEGER, figure_id INTEGER, role TEXT);
CREATE INDEX IF NOT EXISTS idx_el_ev ON event_links(event_id);
CREATE INDEX IF NOT EXISTS idx_el_fig ON event_links(figure_id);

CREATE TABLE IF NOT EXISTS event_civ_links(
  event_id INTEGER, entity_id INTEGER, role TEXT);
CREATE INDEX IF NOT EXISTS idx_ecl_ev ON event_civ_links(event_id);
CREATE INDEX IF NOT EXISTS idx_ecl_ent ON event_civ_links(entity_id);

CREATE TABLE IF NOT EXISTS event_collections(
  id INTEGER PRIMARY KEY, name TEXT, type TEXT,
  start_year INTEGER, end_year INTEGER,
  site_id INTEGER, subregion_id INTEGER, parent_id INTEGER,
  x INTEGER, y INTEGER, raw TEXT);
CREATE INDEX IF NOT EXISTS idx_ec_type ON event_collections(type);

CREATE TABLE IF NOT EXISTS collection_events(
  collection_id INTEGER, event_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_ce_col ON collection_events(collection_id);
CREATE INDEX IF NOT EXISTS idx_ce_ev ON collection_events(event_id);

CREATE TABLE IF NOT EXISTS collection_collections(
  collection_id INTEGER, child_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_cc_col ON collection_collections(collection_id);

CREATE TABLE IF NOT EXISTS collection_civs(
  collection_id INTEGER, entity_id INTEGER, role TEXT);
CREATE INDEX IF NOT EXISTS idx_ccc_col ON collection_civs(collection_id);

CREATE TABLE IF NOT EXISTS collection_figures(
  collection_id INTEGER, figure_id INTEGER, role TEXT);
CREATE INDEX IF NOT EXISTS idx_ccf_col ON collection_figures(collection_id);

CREATE TABLE IF NOT EXISTS eras(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, start_year INTEGER);

CREATE TABLE IF NOT EXISTS written_contents(
  id INTEGER PRIMARY KEY, title TEXT, author_hfid INTEGER, author_roll TEXT,
  form TEXT, form_id INTEGER, style TEXT,
  author_name TEXT, refs TEXT, page_start INTEGER, page_end INTEGER);

CREATE TABLE IF NOT EXISTS forms(
  kind TEXT, id INTEGER, name TEXT, PRIMARY KEY (kind, id));

CREATE TABLE IF NOT EXISTS map_tiles(
  x INTEGER, y INTEGER, region_id INTEGER, votes INTEGER,
  PRIMARY KEY (x, y));

CREATE TABLE IF NOT EXISTS region_stats(
  region_id INTEGER PRIMARY KEY, cx REAL, cy REAL, events INTEGER);
"""


def parse_xy(text):
    if not text:
        return None, None
    # world_construction coords are pipe-separated point lists; anchor on the first point
    text = text.split("|")[0]
    parts = text.split(",")
    try:
        x, y = int(parts[0]), int(parts[1])
    except (ValueError, IndexError):
        return None, None
    if x < 0 or y < 0:
        return None, None
    return x, y


# ---------------------------------------------------------------------------
# import
# ---------------------------------------------------------------------------

def import_xml(root, con):
    """Parse the classic base legends XML layout."""

    # ---- regions -----------------------------------------------------------
    for r in root.findall("regions/region"):
        con.execute("INSERT INTO regions(id,name,type) VALUES(?,?,?)",
                    (to_int(r.findtext("id")), r.findtext("name"),
                     r.findtext("type")))
    for r in root.findall("underground_regions/underground_region"):
        con.execute("INSERT INTO underground_regions VALUES(?,?,?)",
                    (to_int(r.findtext("id")), r.findtext("type"),
                     to_int(r.findtext("depth"))))

    # ---- sites -----------------------------------------------------------
    for s in root.findall("sites/site"):
        x, y = parse_xy(s.findtext("coords"))
        con.execute("INSERT INTO sites(id,type,name,x,y,rect) VALUES(?,?,?,?,?,?)",
                    (to_int(s.findtext("id")), s.findtext("type"),
                     s.findtext("name"), x, y, s.findtext("rectangle")))
    for sp in root.iter("site_property"):
        o = elem_to_obj(sp)
        con.execute(
            "INSERT INTO site_properties(site_id,property_id,owner_hfid,raw) VALUES(?,?,?,?)",
            (to_int(str(o.get("site_id", -1))),
             to_int(str(o.get("property_id", -1))),
             to_int(str(o.get("owner_hfid", -1))),
             json.dumps(o)))

    # ---- artifacts -------------------------------------------------------
    for a in root.findall("artifacts/artifact"):
        item = a.find("item")
        name = item.findtext("name_string") if item is not None else None
        con.execute("INSERT INTO artifacts(id,name,site_id) VALUES(?,?,?)",
                    (to_int(a.findtext("id")), name,
                     to_int(a.findtext("site_id"))))

    # ---- figures ---------------------------------------------------------
    for h in root.findall("historical_figures/historical_figure"):
        fid = to_int(h.findtext("id"))
        race = h.findtext("race")
        caste = h.findtext("caste")
        sex = {"FEMALE": "F", "MALE": "M"}.get(caste, "?")
        con.execute(
            "INSERT INTO figures VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (fid, h.findtext("name"), race, race_name(race), caste, sex,
             h.findtext("associated_type"),
             to_int(h.findtext("birth_year"), to_int(h.findtext("appeared"))),
             to_int(h.findtext("birth_seconds72")),
             to_int(h.findtext("death_year")),
             to_int(h.findtext("death_seconds72")),
             to_int(h.findtext("appeared")),
             1 if race in CIVILIZED else 0,
             json.dumps(elem_to_obj(h))))
        for l in h.findall("hf_link"):
            con.execute("INSERT INTO figure_links VALUES(?,?,?)",
                        (fid, to_int(l.findtext("hfid")),
                         l.findtext("link_type")))
        for l in h.findall("entity_link"):
            con.execute("INSERT INTO figure_entity_links VALUES(?,?,?)",
                        (fid, to_int(l.findtext("entity_id")),
                         l.findtext("link_type")))
        for l in h.findall("site_link"):
            con.execute("INSERT INTO figure_site_links VALUES(?,?,?)",
                        (fid, to_int(l.findtext("site_id")),
                         l.findtext("link_type")))
        for sk in h.findall("hf_skill"):
            con.execute("INSERT INTO figure_skills VALUES(?,?,?)",
                        (fid, sk.findtext("skill"),
                         to_int(sk.findtext("total_ip"), 0)))
        for pl in h.findall("entity_position_link"):
            con.execute(
                "INSERT INTO figure_positions VALUES(?,?,?,?,?,0)",
                (fid, to_int(pl.findtext("entity_id")),
                 to_int(pl.findtext("position_profile_id")),
                 to_int(pl.findtext("start_year")), None))
        for pl in h.findall("entity_former_position_link"):
            con.execute(
                "INSERT INTO figure_positions VALUES(?,?,?,?,?,1)",
                (fid, to_int(pl.findtext("entity_id")),
                 to_int(pl.findtext("position_profile_id")),
                 to_int(pl.findtext("start_year")),
                 to_int(pl.findtext("end_year"))))

    # journey_pet / honor / squad data preserved in figures.raw


    # ---- entities --------------------------------------------------------
    for e in root.findall("entities/entity"):
        con.execute("INSERT INTO entities(id,name) VALUES(?,?)",
                    (to_int(e.findtext("id")), e.findtext("name")))
    for ep in root.findall("entity_populations/entity_population"):
        con.execute("INSERT INTO entity_populations(id,entity_id,race,raw) VALUES(?,?,?,?)",
                    (to_int(ep.findtext("id")), None, None,
                     json.dumps(elem_to_obj(ep))))

    # ---- events ----------------------------------------------------------
    tile_votes = defaultdict(Counter)
    reg_pts = defaultdict(list)
    for ev in root.findall("historical_events/historical_event"):
        eid = to_int(ev.findtext("id"))
        x, y = parse_xy(ev.findtext("coords"))
        sub = to_int(ev.findtext("subregion_id"))
        con.execute(
            "INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (eid, to_int(ev.findtext("year")), to_int(ev.findtext("seconds72")),
             ev.findtext("type"), ev.findtext("subtype"),
             to_int(ev.findtext("site_id")), sub,
             to_int(ev.findtext("feature_layer_id")), x, y,
             json.dumps(elem_to_obj(ev))))
        for child in ev:
            if child.tag in HFID_ROLES and HFID_ROLES[child.tag]:
                vals = child.text if child.text else None
                if vals:
                    con.execute("INSERT INTO event_links VALUES(?,?,?)",
                                (eid, to_int(vals), HFID_ROLES[child.tag]))
            if child.tag in ENID_ROLES and ENID_ROLES[child.tag]:
                if child.text:
                    con.execute("INSERT INTO event_civ_links VALUES(?,?,?)",
                                (eid, to_int(child.text), ENID_ROLES[child.tag]))
        if sub is not None and x is not None:
            tile_votes[(x, y)][sub] += 1
            reg_pts[sub].append((x, y))

    # ---- event collections ----------------------------------------------
    for c in root.findall("historical_event_collections/historical_event_collection"):
        cid = to_int(c.findtext("id"))
        x, y = parse_xy(c.findtext("coords"))
        con.execute(
            "INSERT INTO event_collections VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (cid, c.findtext("name"), c.findtext("type"),
             to_int(c.findtext("start_year")), to_int(c.findtext("end_year")),
             to_int(c.findtext("site_id")), to_int(c.findtext("subregion_id")),
             to_int(c.findtext("parent_eventcol")), x, y,
             json.dumps(elem_to_obj(c))))
        for child in c:
            if child.tag == "event":
                con.execute("INSERT INTO collection_events VALUES(?,?)",
                            (cid, to_int(child.text)))
            elif child.tag == "eventcol":
                con.execute("INSERT INTO collection_collections VALUES(?,?)",
                            (cid, to_int(child.text)))
            elif child.tag in ("aggressor_ent_id", "defender_ent_id",
                               "attacker_civ_id", "defender_civ_id",
                               "defending_enid", "attacking_enid"):
                con.execute("INSERT INTO collection_civs VALUES(?,?,?)",
                            (cid, to_int(child.text),
                             child.tag.replace("_ent_id", "").replace("_civ_id", " civ").replace("_enid", " civ")))
            elif child.tag in ("attacker_general_hfid", "defender_general_hfid",
                               "hfid"):
                con.execute("INSERT INTO collection_figures VALUES(?,?,?)",
                            (cid, to_int(child.text),
                             child.tag.replace("_hfid", "").replace("_", " ")))

    # ---- eras / forms / written ----------------------------------------
    for e in root.findall("historical_eras/historical_era"):
        con.execute("INSERT INTO eras(name,start_year) VALUES(?,?)",
                    (e.findtext("name"), to_int(e.findtext("start_year"), 1)))
    for kind, tag in (("poetic", "poetic_forms/poetic_form"),
                      ("musical", "musical_forms/musical_form"),
                      ("dance", "dance_forms/dance_form")):
        for f in root.findall(tag):
            con.execute("INSERT INTO forms VALUES(?,?,?)",
                        (kind, to_int(f.findtext("id")), f.findtext("name")))
    for w in root.findall("written_contents/written_content"):
        con.execute(
            "INSERT INTO written_contents(id,title,author_hfid,author_roll,form,form_id,style) VALUES(?,?,?,?,?,?,?)",
            (to_int(w.findtext("id")), w.findtext("title"),
             to_int(w.findtext("author_hfid")), w.findtext("author_roll"),
             w.findtext("form"), to_int(w.findtext("form_id")),
             w.findtext("style")))

    # ---- derived: map tiles, civ races, populations -------------------
    for (x, y), votes in tile_votes.items():
        rid, n = votes.most_common(1)[0]
        con.execute("INSERT INTO map_tiles VALUES(?,?,?,?)", (x, y, rid, n))
    for rid, pts in reg_pts.items():
        con.execute("INSERT INTO region_stats VALUES(?,?,?,?)",
                    (rid, sum(p[0] for p in pts) / len(pts),
                     sum(p[1] for p in pts) / len(pts), len(pts)))

    # civ race = most common member race
    for eid, in con.execute("SELECT id FROM entities"):
        row = con.execute(
            """SELECT f.race, COUNT(*) c FROM figure_entity_links l
               JOIN figures f ON f.id=l.figure_id
               WHERE l.entity_id=? AND l.link_type IN ('member','former member')
               GROUP BY f.race ORDER BY c DESC LIMIT 1""", (eid,)).fetchone()
        race = row[0] if row else None
        pop = con.execute(
            """SELECT COUNT(*) FROM figure_entity_links l
               JOIN figures f ON f.id=l.figure_id
               WHERE l.entity_id=? AND l.link_type='member'""", (eid,)).fetchone()[0]
        con.execute("UPDATE entities SET race=?, race_display=?, population=? WHERE id=?",
                    (race, race_name(race) if race else None, pop, eid))

    # entity_populations: link to civ via ent_pop_id mentions in events
    for epid, in con.execute("SELECT id FROM entity_populations"):
        row = con.execute(
            """SELECT cl.entity_id, COUNT(*) c FROM events e
               JOIN event_civ_links cl ON cl.event_id=e.id
               WHERE e.raw LIKE '%"ent_pop_id":"' || ? || '"%'
               GROUP BY cl.entity_id ORDER BY c DESC LIMIT 1""",
            (str(epid),)).fetchone()
        if row:
            con.execute("UPDATE entity_populations SET entity_id=? WHERE id=?",
                        (row[0], epid))
            r = con.execute("SELECT race FROM entities WHERE id=?",
                            (row[0],)).fetchone()
            if r:
                con.execute("UPDATE entity_populations SET race=? WHERE id=?",
                            (r[0], epid))

    years = con.execute("SELECT MIN(year), MAX(year) FROM events").fetchone()
    con.execute("INSERT OR REPLACE INTO meta VALUES('year_min',?)", (str(years[0]),))
    con.execute("INSERT OR REPLACE INTO meta VALUES('year_max',?)", (str(years[1]),))

    con.commit()
    return con


# ---------------------------------------------------------------------------
# expanded "legends_plus" + DFHack companion formats
# ---------------------------------------------------------------------------

BIOME_NAMES = [
    "Mountain", "Glacier", "Tundra",
    "Temperate Freshwater Swamp", "Temperate Saltwater Swamp",
    "Temperate Freshwater Marsh", "Temperate Saltwater Marsh",
    "Tropical Freshwater Swamp", "Tropical Saltwater Swamp", "Mangrove Swamp",
    "Tropical Freshwater Marsh", "Tropical Saltwater Marsh",
    "Taiga", "Temperate Coniferous Forest", "Temperate Broadleaf Forest",
    "Tropical Coniferous Forest", "Tropical Dry Broadleaf Forest",
    "Tropical Moist Broadleaf Forest",
    "Temperate Grassland", "Temperate Savanna", "Temperate Shrubland",
    "Tropical Grassland", "Tropical Savanna", "Tropical Shrubland",
    "Badlands", "Rocky Wasteland", "Sand Desert",
    "Tropical Ocean", "Temperate Ocean", "Arctic Ocean",
    "Temperate Freshwater Pool", "Temperate Brackish Pool", "Temperate Saltwater Pool",
    "Tropical Freshwater Pool", "Tropical Brackish Pool", "Tropical Saltwater Pool",
    "Temperate Freshwater Lake", "Temperate Brackish Lake", "Temperate Saltwater Lake",
    "Tropical Freshwater Lake", "Tropical Brackish Lake", "Tropical Saltwater Lake",
    "Temperate Freshwater River", "Temperate Brackish River", "Temperate Saltwater River",
    "Tropical Freshwater River", "Tropical Brackish River", "Tropical Saltwater River",
    "Underground Water", "Underground Chasm", "Magma Sea",
]

EXP_HF_ROLES = {
    "hf": "subject", "hfid": "subject", "histfig": "subject",
    "hf_target": "target", "victim_hf": "victim", "slayer_hf": "slayer",
    "eater": "eater", "woundee": "wounded", "wounder": "wounder",
    "trickster": "trickster", "creator_hfid": "creator",
    "appointer_hfid": "appointer", "promise_to_hfid": "promised to",
    "defeated": "defeated", "identity_histfig_id": "identity",
    "pet_owner": "owner", "master_hfid": "master", "pet": "pet",
    "slayer": "slayer", "victim": "victim", "attacker": "attacker",
}
EXP_EN_ROLES = {
    "civ": "civ", "entity": "entity", "site_civ": "site owner",
    "target": "target civ", "aggressor": "aggressor", "defender": "defender",
}


def parse_coord_list(text):
    out = []
    for t in (text or "").split("|"):
        if "," in t:
            try:
                a, b = t.split(",")[:2]
                out.append((int(a), int(b)))
            except ValueError:
                pass
    return out


def import_expanded(root, con):
    """Parse the expanded legends_plus XML layout."""
    for t in ("event_relationships", "site_populations", "entity_children",
              "entity_worship", "entity_position_assignments", "event_links",
              "event_civ_links", "figure_links"):
        con.execute("DELETE FROM " + t)
    if root.findtext("name"):
        con.execute("INSERT OR REPLACE INTO meta VALUES('world_name',?)",
                    (root.findtext("name"),))
    if root.findtext("altname"):
        con.execute("INSERT OR REPLACE INTO meta VALUES('altname',?)",
                    (root.findtext("altname"),))

    for lm in root.findall("landmasses/landmass"):
        c1 = (lm.findtext("coord_1") or "-1,-1").split(",")
        c2 = (lm.findtext("coord_2") or "-1,-1").split(",")
        con.execute("INSERT OR REPLACE INTO landmasses VALUES(?,?,?,?,?,?)",
                    (to_int(lm.findtext("id")), lm.findtext("name"),
                     int(c1[0]), int(c1[1]), int(c2[0]), int(c2[1])))

    for p in root.findall("mountain_peaks/mountain_peak"):
        x, y = parse_xy(p.findtext("coords"))
        con.execute("INSERT OR REPLACE INTO peaks VALUES(?,?,?,?,?)",
                    (to_int(p.findtext("id")), p.findtext("name"), x, y,
                     to_int(p.findtext("height"))))

    for rv in root.findall("rivers/river"):
        pts = parse_coord_list(rv.findtext("path"))
        ex, ey = parse_xy(rv.findtext("end_pos"))
        con.execute("INSERT INTO rivers(name,path,end_x,end_y) VALUES(?,?,?,?)",
                    (rv.findtext("name"), json.dumps(pts), ex, ey))

    for i, c in enumerate(root.findall("creature_raw/creature")):
        con.execute("INSERT OR REPLACE INTO creature_names VALUES(?,?,?)",
                    (i, c.findtext("creature_id"), c.findtext("name_singular")))

    for wc in root.findall("world_constructions/world_construction"):
        x, y = parse_xy(wc.findtext("coords"))
        con.execute("INSERT OR REPLACE INTO constructions VALUES(?,?,?,?,?)",
                    (to_int(wc.findtext("id")), wc.findtext("name"),
                     wc.findtext("type"), x, y))

    for r in root.findall("regions/region"):
        rid = to_int(r.findtext("id"))
        con.execute("DELETE FROM region_tiles WHERE region_id=?", (rid,))
        con.execute("INSERT OR REPLACE INTO regions(id,evilness) VALUES(?,?)",
                    (rid, r.findtext("evilness")))
        rows = [(rid, x, y) for x, y in parse_coord_list(r.findtext("coords"))]
        con.executemany("INSERT INTO region_tiles VALUES(?,?,?)", rows)

    for s in root.findall("sites/site"):
        structs = [elem_to_obj(st) for st in s.findall("structures/structure")]
        con.execute(
            "INSERT OR REPLACE INTO sites(id,civ_id,owner_id,structures) VALUES(?,?,?,?)",
            (to_int(s.findtext("id")), to_int(s.findtext("civ_id")),
             to_int(s.findtext("cur_owner_id")),
             json.dumps(structs) if structs else None))

    for e in root.findall("entities/entity"):
        eid = to_int(e.findtext("id"))
        race = e.findtext("race")
        etype = e.findtext("type")
        con.execute("INSERT OR REPLACE INTO entities(id,race,race_display,type) VALUES(?,?,?,?)",
                    (eid, race, race_name(race) if race else None, etype))
        for l in e.findall("entity_link"):
            if (l.findtext("type") or "").upper() == "CHILD":
                con.execute("INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)",
                            (eid, to_int(l.findtext("target"))))
            elif (l.findtext("type") or "").upper() == "PARENT":
                con.execute("INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)",
                            (to_int(l.findtext("target")), eid))
        for p in e.findall("entity_position"):
            con.execute(
                "INSERT OR REPLACE INTO entity_positions VALUES(?,?,?,?,?)",
                (eid, to_int(p.findtext("id")), p.findtext("name"),
                 p.findtext("name_male"), p.findtext("name_female")))
        for a in e.findall("entity_position_assignment"):
            con.execute("INSERT INTO entity_position_assignments VALUES(?,?,?)",
                        (eid, to_int(a.findtext("position_id")),
                         to_int(a.findtext("histfig"))))
        w = to_int(e.findtext("worship_id"))
        if w is not None:
            con.execute("INSERT INTO entity_worship VALUES(?,?)", (eid, w))
        for o in e.findall("occasion"):
            evs = [to_int(x.text) for x in o.findall("event") if x.text]
            con.execute("INSERT OR REPLACE INTO entity_occasions VALUES(?,?,?,?)",
                        (to_int(o.findtext("id")), eid, o.findtext("name"),
                         json.dumps(evs)))

    for f in root.findall("historical_figures/historical_figure"):
        fid = to_int(f.findtext("id"))
        race = f.findtext("race")
        sex = {"0": "M", "1": "F"}.get((f.findtext("sex") or "").strip(), "?")
        con.execute(
            "INSERT OR REPLACE INTO figures(id,race,race_display,sex,civilized) VALUES(?,?,?,?,?)",
            (fid, race, race_name(race) if race else None, sex,
             1 if (race or "").lower() in CIVILIZED_LC else 0))

    for ev in root.findall("historical_events/historical_event"):
        eid = to_int(ev.findtext("id"))
        etype = ev.findtext("type")
        site = to_int(ev.findtext("site"))
        con.execute(
            "INSERT OR REPLACE INTO events(id,year,seconds72,type,subtype,site_id) VALUES(?,?,?,?,?,?)",
            (eid, to_int(ev.findtext("year")), to_int(ev.findtext("seconds72")),
             etype, ev.findtext("subtype"), site))
        obj = elem_to_obj(ev)
        con.execute("UPDATE events SET raw=? WHERE id=?", (json.dumps(obj), eid))
        for child in ev:
            tag = child.tag
            if tag in EXP_HF_ROLES and child.text:
                hid = to_int(child.text)
                if hid is not None:
                    con.execute("INSERT INTO event_links VALUES(?,?,?)",
                                (eid, hid, EXP_HF_ROLES[tag]))
                    if tag == "trickster":
                        iname = ev.findtext("identity_name")
                        if iname:
                            con.execute(
                                "UPDATE figures SET name=? WHERE id=? AND name IS NULL",
                                (iname, hid))
            if tag in EXP_EN_ROLES and child.text:
                en = to_int(child.text)
                if en is not None:
                    con.execute("INSERT INTO event_civ_links VALUES(?,?,?)",
                                (eid, en, EXP_EN_ROLES[tag]))
        if etype == "add_hf_hf_link":
            a = to_int(ev.findtext("hf"))
            b = to_int(ev.findtext("hf_target"))
            lt = (ev.findtext("link_type") or "bond").lower()
            if a is not None and b is not None:
                con.execute("INSERT INTO figure_links VALUES(?,?,?)", (a, b, lt))
                rev = {"master": "apprentice", "apprentice": "master",
                       "prisoner": "captor", "deity": "worships"}.get(lt, lt)
                con.execute("INSERT INTO figure_links VALUES(?,?,?)", (b, a, rev))

    for rel in root.findall("historical_event_relationships/historical_event_relationship"):
        con.execute("INSERT INTO event_relationships VALUES(?,?,?,?,?)",
                    (to_int(rel.findtext("event")), rel.findtext("relationship"),
                     to_int(rel.findtext("source_hf")), to_int(rel.findtext("target_hf")),
                     to_int(rel.findtext("year"))))

    for a in root.findall("artifacts/artifact"):
        st = a.findtext("item_subtype") or a.findtext("item_type") or "artifact"
        mat = a.findtext("mat")
        con.execute(
            "INSERT OR REPLACE INTO artifacts(id,name,item_type,item_subtype,mat) VALUES(?,?,?,?,?)",
            (to_int(a.findtext("id")),
             "%s of %s" % (st.capitalize(), mat) if mat else st.capitalize(),
             a.findtext("item_type"), st, mat))

    for wc in root.findall("written_contents/written_content"):
        refs = []
        ref = wc.find("reference")
        if ref is not None:
            refs.append({"type": ref.findtext("type"), "id": to_int(ref.findtext("id"))})
        styles = [s.text for s in wc.findall("style") if s.text]
        con.execute(
            """INSERT OR REPLACE INTO written_contents
               (id,title,author_hfid,form,style,refs,page_start,page_end) VALUES(?,?,?,?,?,?,?,?)""",
            (to_int(wc.findtext("id")), wc.findtext("title"),
             to_int(wc.findtext("author")), wc.findtext("type"),
             json.dumps(styles), json.dumps(refs),
             to_int(wc.findtext("page_start")), to_int(wc.findtext("page_end"))))

    for section, kind in (("poetic_forms", "poetic"),
                          ("musical_forms", "musical"),
                          ("dance_forms", "dance")):
        for fm in root.findall(section + "/" + kind + "_form"):
            con.execute("INSERT OR REPLACE INTO forms(kind,id,name) VALUES(?,?,?)",
                        (kind, to_int(fm.findtext("id")), fm.findtext("name")))

    for ep in root.findall("entity_populations/entity_population"):
        race = (ep.findtext("race") or "").split(":")[0]
        con.execute("INSERT OR REPLACE INTO entity_populations(id,entity_id,race,raw) VALUES(?,?,?,?)",
                    (to_int(ep.findtext("id")), to_int(ep.findtext("civ_id")), race,
                     json.dumps(elem_to_obj(ep))))

    for ident in root.findall("identities/identity"):
        con.execute("INSERT OR REPLACE INTO identities VALUES(?,?,?,?,?)",
                    (to_int(ident.findtext("id")), ident.findtext("name"),
                     to_int(ident.findtext("histfig_id")),
                     to_int(ident.findtext("entity_id")),
                     to_int(ident.findtext("birth_year"))))
    con.execute("""UPDATE figures SET name =
        (SELECT i.name FROM identities i WHERE i.hfid = figures.id AND i.name IS NOT NULL
         ORDER BY i.id DESC LIMIT 1) WHERE name IS NULL""")

    # resolve numeric creature references in death/wound raws
    for eid, raw in con.execute(
            "SELECT id, raw FROM events WHERE type IN ('hist_figure_died','hist_figure_wounded')").fetchall():
        try:
            obj = json.loads(raw)
        except (TypeError, json.JSONDecodeError):
            continue
        changed = False
        for key in ("slayer_race", "woundee_race", "attacker_race"):
            v = obj.get(key)
            if v is not None and str(v).lstrip("-").isdigit():
                nm = con.execute("SELECT name FROM creature_names WHERE idx=?",
                                 (int(v),)).fetchone()
                if nm:
                    obj[key] = nm[0]
                    changed = True
        if changed:
            con.execute("UPDATE events SET raw=? WHERE id=?", (json.dumps(obj), eid))

    con.execute("""UPDATE written_contents SET author_name =
        (SELECT f.name FROM figures f WHERE f.id = written_contents.author_hfid)""")

    # civ member counts from civilization-membership events
    for eid, in con.execute("SELECT id FROM entities"):
        row = con.execute(
            """SELECT COUNT(DISTINCT el.figure_id) FROM events e
               JOIN event_links el ON el.event_id=e.id
               JOIN event_civ_links cl ON cl.event_id=e.id
               WHERE e.type='add_hf_entity_link' AND cl.entity_id=?""",
            (eid,)).fetchone()
        if row and row[0]:
            con.execute("UPDATE entities SET population=? WHERE id=?", (row[0], eid))
    con.execute("""UPDATE entity_populations SET population =
        (SELECT e.population FROM entities e WHERE e.id = entity_populations.entity_id)""")

    con.commit()


def import_map_csv(con, path):
    """DFHack exportmap CSV: x,y,biome_type,evilness,savagery,elevation,..."""
    region_of = {}
    for rid, x, y in con.execute("SELECT region_id,x,y FROM region_tiles"):
        region_of[(x, y)] = rid
    n = 0
    with open(path, newline="") as f:
        first = f.readline()
        if first.startswith("DFHACK_WORLD_MAP"):
            parts = first.strip().split(",")
            con.execute("INSERT OR REPLACE INTO meta VALUES('map_size',?)",
                        [parts[2] + "x" + parts[3]])
            f.readline()  # column header
        for line in f:
            p = line.strip().split(",")
            if len(p) < 10 or not p[0]:
                continue
            x, y = int(p[0]), int(p[1])
            con.execute(
                "INSERT OR REPLACE INTO world_tiles VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (x, y, int(p[2]), int(p[5]), int(p[3]), int(p[4]),
                 int(p[6]), int(p[7]), int(p[8]), int(p[9]),
                 region_of.get((x, y))))
            n += 1
    # name regions by dominant biome
    for rid, in con.execute("SELECT DISTINCT region_id FROM region_tiles"):
        row = con.execute(
            """SELECT b.biome, COUNT(*) c FROM region_tiles t
               JOIN world_tiles b ON b.x=t.x AND b.y=t.y
               WHERE t.region_id=? GROUP BY b.biome ORDER BY c DESC LIMIT 1""",
            (rid,)).fetchone()
        if row:
            name = BIOME_NAMES[row[0]] if row[0] < len(BIOME_NAMES) else "Biome %d" % row[0]
            con.execute("UPDATE regions SET name=?, type=? WHERE id=? AND (name IS NULL OR name='')",
                        (name, name, rid))
    return n


SITE_RE = re.compile(r"^(\d+):\s*([^,\n]+?)\s*(?:,\s*(.*))?$")
POP_RE = re.compile(r"^\s+(\d+)\s+(.+)$")
CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def import_pops_txt(con, path):
    """world_sites_and_pops.txt: site names, owners, populations."""
    con.execute("DELETE FROM site_populations")
    txt = CTRL_RE.sub("", open(path, encoding="utf-8", errors="replace").read())
    section = None
    cur_site = None
    for line in txt.splitlines():
        if line.startswith("Civilized World Population"):
            section = "world"
            continue
        if line.startswith("Sites"):
            section = "sites"
            continue
        if not line.strip():
            continue
        if section == "world":
            m = POP_RE.match(line)
            if m:
                con.execute("INSERT OR REPLACE INTO world_populations VALUES(?,?)",
                            (m.group(2).strip(), int(m.group(1))))
            continue
        if section == "sites":
            m = SITE_RE.match(line)
            if m and m.group(2):
                cur_site = int(m.group(1))
                con.execute(
                    """UPDATE sites SET name=COALESCE(name,?), subname=COALESCE(subname,?)
                       WHERE id=?""", (m.group(2).strip(),
                                        (m.group(3) or "").strip() or None, cur_site))
                continue
            if line.lower().startswith("owner:") and cur_site is not None:
                name = line.split(":", 1)[1].split(",")[0].strip()
                con.execute("UPDATE sites SET owner_name=? WHERE id=?", (name, cur_site))
                continue
            if line.lower().startswith("parent civ:") and cur_site is not None:
                name = line.split(":", 1)[1].split(",")[0].strip()
                con.execute("UPDATE sites SET parent_civ_name=? WHERE id=?", (name, cur_site))
                continue
            m = POP_RE.match(line)
            if m and cur_site is not None:
                con.execute("INSERT INTO site_populations VALUES(?,?,?)",
                            (cur_site, m.group(2).strip(), int(m.group(1))))
    return True


def import_history_txt(con, path):
    con.execute("INSERT OR REPLACE INTO chronicle VALUES('world_history',?)",
                (CTRL_RE.sub("", open(path, encoding="utf-8", errors="replace").read()),))
    return True


MIGRATIONS = [
    ("regions", "evilness", "TEXT"),
    ("sites", "civ_id", "INTEGER"), ("sites", "owner_id", "INTEGER"),
    ("sites", "subname", "TEXT"), ("sites", "owner_name", "TEXT"),
    ("sites", "parent_civ_name", "TEXT"), ("sites", "structures", "TEXT"),
    ("artifacts", "item_type", "TEXT"), ("artifacts", "item_subtype", "TEXT"), ("artifacts", "mat", "TEXT"),
    ("entities", "type", "TEXT"),
    ("entity_populations", "population", "INTEGER"),
    ("written_contents", "author_name", "TEXT"), ("written_contents", "refs", "TEXT"),
    ("written_contents", "page_start", "INTEGER"), ("written_contents", "page_end", "INTEGER"),
]


def migrate(con):
    """Add columns introduced after the original schema to pre-existing DBs."""
    for t, col, typ in MIGRATIONS:
        cols = [r[1] for r in con.execute("PRAGMA table_info(%s)" % t)]
        if cols and col not in cols:
            con.execute("ALTER TABLE %s ADD COLUMN %s %s" % (t, col, typ))


def merge_plus(con, path):
    """Merge legends_plus.xml enrichment into an existing base-format world.
    Fills gaps and adds expanded-only tables; never clobbers base data."""
    raw = open(path, "rb").read()
    text = raw.decode("utf-8") if b"UTF-8" in raw[:200] else raw.decode("cp437")
    text = CTRL_RE.sub("", text)
    root = ET.fromstring(text)

    # expanded-only tables: wipe first so re-runs stay idempotent
    for t in ("landmasses", "peaks", "rivers", "constructions", "creature_names",
              "region_tiles", "entity_children", "entity_worship",
              "entity_position_assignments", "entity_occasions", "identities",
              "event_relationships"):
        con.execute("DELETE FROM " + t)
    if root.findtext("name"):
        con.execute("INSERT OR REPLACE INTO meta VALUES('world_name',?)", (root.findtext("name"),))
    if root.findtext("altname"):
        con.execute("INSERT OR REPLACE INTO meta VALUES('altname',?)", (root.findtext("altname"),))

    for lm in root.findall("landmasses/landmass"):
        c1 = (lm.findtext("coord_1") or "-1,-1").split(",")
        c2 = (lm.findtext("coord_2") or "-1,-1").split(",")
        con.execute("INSERT OR REPLACE INTO landmasses VALUES(?,?,?,?,?,?)",
                    (to_int(lm.findtext("id")), lm.findtext("name"),
                     int(c1[0]), int(c1[1]), int(c2[0]), int(c2[1])))
    for p in root.findall("mountain_peaks/mountain_peak"):
        x, y = parse_xy(p.findtext("coords"))
        con.execute("INSERT OR REPLACE INTO peaks VALUES(?,?,?,?,?)",
                    (to_int(p.findtext("id")), p.findtext("name"), x, y,
                     to_int(p.findtext("height"))))
    for rv in root.findall("rivers/river"):
        pts = parse_coord_list(rv.findtext("path"))
        ex, ey = parse_xy(rv.findtext("end_pos"))
        con.execute("INSERT INTO rivers(name,path,end_x,end_y) VALUES(?,?,?,?)",
                    (rv.findtext("name"), json.dumps(pts), ex, ey))
    for i, c in enumerate(root.findall("creature_raw/creature")):
        con.execute("INSERT OR REPLACE INTO creature_names VALUES(?,?,?)",
                    (i, c.findtext("creature_id"), c.findtext("name_singular")))
    for wc in root.findall("world_constructions/world_construction"):
        x, y = parse_xy(wc.findtext("coords"))
        con.execute("INSERT OR REPLACE INTO constructions VALUES(?,?,?,?,?)",
                    (to_int(wc.findtext("id")), wc.findtext("name"),
                     wc.findtext("type"), x, y))

    for r in root.findall("regions/region"):
        rid = to_int(r.findtext("id"))
        con.execute("UPDATE regions SET evilness=COALESCE(evilness,?), type=COALESCE(type,?) WHERE id=?",
                    (r.findtext("evilness"), r.findtext("type"), rid))
        rows = [(rid, x, y) for x, y in parse_coord_list(r.findtext("coords"))]
        con.executemany("INSERT INTO region_tiles VALUES(?,?,?)", rows)

    for s in root.findall("sites/site"):
        structs = [elem_to_obj(st) for st in s.findall("structures/structure")]
        con.execute("""UPDATE sites SET civ_id=COALESCE(civ_id,?), owner_id=COALESCE(owner_id,?),
                       structures=COALESCE(structures,?), x=COALESCE(x,?), y=COALESCE(y,?) WHERE id=?""",
                    (to_int(s.findtext("civ_id")), to_int(s.findtext("cur_owner_id")),
                     json.dumps(structs) if structs else None,
                     to_int(parse_xy(s.findtext("coords"))[0]),
                     to_int(parse_xy(s.findtext("coords"))[1]),
                     to_int(s.findtext("id"))))

    for e in root.findall("entities/entity"):
        eid = to_int(e.findtext("id"))
        race = e.findtext("race")
        con.execute("""UPDATE entities SET race=COALESCE(race,?), race_display=COALESCE(race_display,?),
                       type=COALESCE(type,?) WHERE id=?""",
                    (race, race_name(race) if race else None, e.findtext("type"), eid))
        for l in e.findall("entity_link"):
            if (l.findtext("type") or "").upper() == "CHILD":
                con.execute("INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)",
                            (eid, to_int(l.findtext("target"))))
            elif (l.findtext("type") or "").upper() == "PARENT":
                con.execute("INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)",
                            (to_int(l.findtext("target")), eid))
        for p in e.findall("entity_position"):
            con.execute("INSERT OR REPLACE INTO entity_positions VALUES(?,?,?,?,?)",
                        (eid, to_int(p.findtext("id")), p.findtext("name"),
                         p.findtext("name_male"), p.findtext("name_female")))
        for a in e.findall("entity_position_assignment"):
            con.execute("INSERT INTO entity_position_assignments VALUES(?,?,?)",
                        (eid, to_int(a.findtext("position_id")), to_int(a.findtext("histfig"))))
        w = to_int(e.findtext("worship_id"))
        if w is not None:
            con.execute("INSERT INTO entity_worship VALUES(?,?)", (eid, w))
        for o in e.findall("occasion"):
            evs = [to_int(x.text) for x in o.findall("event") if x.text]
            con.execute("INSERT OR REPLACE INTO entity_occasions VALUES(?,?,?,?)",
                        (to_int(o.findtext("id")), eid, o.findtext("name"), json.dumps(evs)))

    for f in root.findall("historical_figures/historical_figure"):
        fid = to_int(f.findtext("id"))
        race = f.findtext("race")
        sex = {"0": "M", "1": "F"}.get((f.findtext("sex") or "").strip(), None)
        con.execute("""UPDATE figures SET race=COALESCE(race,?), race_display=COALESCE(race_display,?),
                       sex=COALESCE(sex,?), civilized=COALESCE(civilized,0) | ? WHERE id=?""",
                    (race, race_name(race) if race else None, sex,
                     1 if (race or "").lower() in CIVILIZED_LC else 0, fid))

    for ev in root.findall("historical_events/historical_event"):
        eid = to_int(ev.findtext("id"))
        etype = ev.findtext("type")
        con.execute("""UPDATE events SET year=COALESCE(year,?), seconds72=COALESCE(seconds72,?),
                       type=COALESCE(type,?), subtype=COALESCE(subtype,?), site_id=COALESCE(site_id,?)
                       WHERE id=?""",
                    (to_int(ev.findtext("year")), to_int(ev.findtext("seconds72")),
                     etype, ev.findtext("subtype"), to_int(ev.findtext("site")), eid))
        for child in ev:
            tag = child.tag
            if tag in EXP_HF_ROLES and child.text:
                hid = to_int(child.text)
                if hid is not None:
                    con.execute("""INSERT INTO event_links SELECT ?,?,? WHERE NOT EXISTS
                        (SELECT 1 FROM event_links WHERE event_id=? AND figure_id=?)""",
                                (eid, hid, EXP_HF_ROLES[tag], eid, hid))
            if tag in EXP_EN_ROLES and child.text:
                en = to_int(child.text)
                if en is not None:
                    con.execute("""INSERT INTO event_civ_links SELECT ?,?,? WHERE NOT EXISTS
                        (SELECT 1 FROM event_civ_links WHERE event_id=? AND entity_id=?)""",
                                (eid, en, EXP_EN_ROLES[tag], eid, en))
        if etype == "add_hf_hf_link":
            a = to_int(ev.findtext("hf"))
            b = to_int(ev.findtext("hf_target"))
            lt = (ev.findtext("link_type") or "bond").lower()
            if a is not None and b is not None:
                con.execute("""INSERT INTO figure_links SELECT ?,?,? WHERE NOT EXISTS
                    (SELECT 1 FROM figure_links WHERE figure_id=? AND target_id=?)""",
                            (a, b, lt, a, b))
                rev = {"master": "apprentice", "apprentice": "master",
                      "prisoner": "captor", "deity": "worships"}.get(lt, lt)
                con.execute("""INSERT INTO figure_links SELECT ?,?,? WHERE NOT EXISTS
                    (SELECT 1 FROM figure_links WHERE figure_id=? AND target_id=?)""",
                            (b, a, rev, b, a))

    for rel in root.findall("historical_event_relationships/historical_event_relationship"):
        con.execute("INSERT INTO event_relationships VALUES(?,?,?,?,?)",
                    (to_int(rel.findtext("event")), rel.findtext("relationship"),
                     to_int(rel.findtext("source_hf")), to_int(rel.findtext("target_hf")),
                     to_int(rel.findtext("year"))))

    for a in root.findall("artifacts/artifact"):
        st = a.findtext("item_subtype") or a.findtext("item_type") or "artifact"
        mat = a.findtext("mat")
        con.execute("""UPDATE artifacts SET item_type=COALESCE(item_type,?),
                       item_subtype=COALESCE(item_subtype,?), mat=COALESCE(mat,?) WHERE id=?""",
                    (a.findtext("item_type"), st, mat, to_int(a.findtext("id"))))

    for wc in root.findall("written_contents/written_content"):
        refs = []
        ref = wc.find("reference")
        if ref is not None:
            refs.append({"type": ref.findtext("type"), "id": to_int(ref.findtext("id"))})
        styles = [s.text for s in wc.findall("style") if s.text]
        con.execute("""UPDATE written_contents SET refs=COALESCE(refs,?), style=COALESCE(style,?),
                       page_start=COALESCE(page_start,?), page_end=COALESCE(page_end,?) WHERE id=?""",
                    (json.dumps(refs) if refs else None,
                     json.dumps(styles) if styles else None,
                     to_int(wc.findtext("page_start")), to_int(wc.findtext("page_end")),
                     to_int(wc.findtext("id"))))

    for section, kind in (("poetic_forms", "poetic"),
                          ("musical_forms", "musical"),
                          ("dance_forms", "dance")):
        for fm in root.findall(section + "/" + kind + "_form"):
            con.execute("INSERT OR REPLACE INTO forms(kind,id,name) VALUES(?,?,?)",
                        (kind, to_int(fm.findtext("id")), fm.findtext("name")))

    for ep in root.findall("entity_populations/entity_population"):
        race = (ep.findtext("race") or "").split(":")[0]
        con.execute("""UPDATE entity_populations SET entity_id=COALESCE(entity_id,?),
                       race=COALESCE(race,?) WHERE id=?""",
                    (to_int(ep.findtext("civ_id")), race, to_int(ep.findtext("id"))))

    for ident in root.findall("identities/identity"):
        con.execute("INSERT OR REPLACE INTO identities VALUES(?,?,?,?,?)",
                    (to_int(ident.findtext("id")), ident.findtext("name"),
                     to_int(ident.findtext("histfig_id")),
                     to_int(ident.findtext("entity_id")),
                     to_int(ident.findtext("birth_year"))))

    # backfills (all fill-if-missing; base names/nicks survive)
    con.execute("""UPDATE figures SET name =
        (SELECT i.name FROM identities i WHERE i.hfid = figures.id AND i.name IS NOT NULL
         ORDER BY i.id DESC LIMIT 1) WHERE name IS NULL""")
    for eid, raw in con.execute(
            "SELECT id, raw FROM events WHERE raw IS NOT NULL").fetchall():
        try:
            obj = json.loads(raw)
        except (TypeError, json.JSONDecodeError):
            continue
        changed = False
        for key in ("slayer_race", "woundee_race", "attacker_race"):
            v = obj.get(key)
            if v is not None and str(v).lstrip("-").isdigit():
                nm = con.execute("SELECT name FROM creature_names WHERE idx=?",
                                 (int(v),)).fetchone()
                if nm:
                    obj[key] = nm[0]
                    changed = True
        if changed:
            con.execute("UPDATE events SET raw=? WHERE id=?", (json.dumps(obj), eid))
    con.execute("""UPDATE written_contents SET author_name =
        (SELECT f.name FROM figures f WHERE f.id = written_contents.author_hfid)
        WHERE author_name IS NULL""")
    for eid, in con.execute("SELECT id FROM entities WHERE population IS NULL"):
        row = con.execute(
            """SELECT COUNT(DISTINCT el.figure_id) FROM events e
               JOIN event_links el ON el.event_id=e.id
               JOIN event_civ_links cl ON cl.event_id=e.id
               WHERE e.type='add_hf_entity_link' AND cl.entity_id=?""",
            (eid,)).fetchone()
        if row and row[0]:
            con.execute("UPDATE entities SET population=? WHERE id=?", (row[0], eid))
    con.execute("""UPDATE entity_populations SET population =
        (SELECT e.population FROM entities e WHERE e.id = entity_populations.entity_id)
        WHERE population IS NULL""")
    con.execute("INSERT OR REPLACE INTO meta VALUES('enriched','1')")

    counts = {t: con.execute("SELECT COUNT(*) FROM " + t).fetchone()[0]
              for t in ("identities", "event_relationships", "peaks", "rivers",
                       "entity_children", "entity_position_assignments")}
    con.commit()
    return counts


def import_companion(kind, db_path, file_path):
    con = sqlite3.connect(db_path)
    con.executescript(SCHEMA)  # ensure new tables exist on older dbs
    migrate(con)
    if kind == "map":
        n = import_map_csv(con, file_path)
        msg = "%d map tiles" % n
    elif kind == "pops":
        import_pops_txt(con, file_path)
        msg = "site & world populations"
    elif kind == "history":
        import_history_txt(con, file_path)
        msg = "chronicle"
    elif kind == "plus":
        counts = merge_plus(con, file_path)
        msg = ", ".join("%s %d" % (k, v) for k, v in counts.items())
    else:
        raise SystemExit("unknown companion kind: " + kind)
    con.commit()
    print("companion %s imported (%s)" % (kind, msg))


def auto_companions(xml_path):
    """Find DFHack companion files sharing the xml's prefix."""
    import os
    base = xml_path
    for suffix in ("-legends_plus.xml", "-legends.xml", ".xml"):
        if base.endswith(suffix):
            base = base[:-len(suffix)]
            break
    out = {}
    for kind, suffix in (("map", "-world_map.csv"),
                         ("pops", "-world_sites_and_pops.txt"),
                         ("history", "-world_history.txt"),
                         ("plus", "-legends_plus.xml")):
        cand = base + suffix
        if os.path.exists(cand):
            out[kind] = cand
    return out


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--companion":
        # importer.py --companion <map|pops|history> <db> <file>
        import_companion(sys.argv[2], sys.argv[3], sys.argv[4])
        return

    xml_path = sys.argv[1] if len(sys.argv) > 1 else "region10-00050-01-01-legends.xml"
    db_path = sys.argv[2] if len(sys.argv) > 2 else "world.db"
    world_name = sys.argv[3] if len(sys.argv) > 3 else None

    raw = open(xml_path, "rb").read()
    text = raw.decode("cp437")
    if b"UTF-8" in raw[:200]:
        text = raw.decode("utf-8")
    # DF CP437 exports embed raw color control codes (0x01-0x1A) in strings;
    # XML forbids every control char except tab/newline/CR — strip them.
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    root = ET.fromstring(text)

    con = sqlite3.connect(db_path)
    con.executescript(SCHEMA)
    migrate(con)
    expanded = root.findtext("name") is not None
    if expanded:
        import_expanded(root, con)
    else:
        import_xml(root, con)

    # companions: explicit args or auto-discovered siblings
    companions = {}
    explicit = [a for a in sys.argv[4:] if a]
    for i, path in enumerate(explicit):
        low = path.lower()
        kind = ("map" if low.endswith(".csv") else
                "plus" if "legends_plus" in low else
                "pops" if "sites_and_pops" in low else
                "history" if "history" in low else None)
        if kind:
            companions[kind] = path
    companions.update({k: v for k, v in auto_companions(xml_path).items()
                       if k not in companions})
    if expanded:
        companions.pop("plus", None)  # never merge an expanded file into itself
    for kind, path in companions.items():
        if kind == "map":
            n = import_map_csv(con, path)
            print("  companion map: %d tiles" % n)
        elif kind == "pops":
            import_pops_txt(con, path)
            print("  companion populations")
        elif kind == "history":
            import_history_txt(con, path)
            print("  companion chronicle")
        elif kind == "plus":
            counts = merge_plus(con, path)
            print("  companion legends_plus: %s" % ", ".join(
                "%s %d" % (k, v) for k, v in counts.items()))

    if world_name:
        con.execute("INSERT OR REPLACE INTO meta VALUES('world_name',?)", (world_name,))
    con.execute("INSERT OR REPLACE INTO meta VALUES('format',?)",
                ["legends_plus" if expanded else "base"])
    con.execute("INSERT OR REPLACE INTO meta VALUES('source_file',?)",
                (xml_path.split("/")[-1],))
    con.execute("INSERT OR REPLACE INTO meta VALUES('imported_at',?)",
                (str(__import__("time").strftime("%Y-%m-%d %H:%M")),))
    con.commit()
    print("imported %s -> %s (%s)" % (xml_path, db_path,
                                        "expanded" if expanded else "base"))
    for t in ("regions", "sites", "figures", "entities", "events",
              "event_collections", "figure_links", "event_links",
              "figure_skills", "map_tiles", "world_tiles", "artifacts",
              "written_contents", "identities", "event_relationships",
              "site_populations", "chronicle"):
        print("  %-18s %s" % (t, con.execute("SELECT COUNT(*) FROM " + t).fetchone()[0]))


if __name__ == "__main__":
    main()
