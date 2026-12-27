// schema.js — SQLite schema, verbatim from importer.py SCHEMA.
'use strict';

const SCHEMA = `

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
  id INTEGER PRIMARY KEY, name TEXT, site_id INTEGER, holder_id INTEGER,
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
`;

module.exports = { SCHEMA };
