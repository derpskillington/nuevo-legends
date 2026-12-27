// importer.js — pure-JS port of importer.py: build the world SQLite database
// from a DF legends XML export, with zero external dependencies.
//
// Two execution modes:
//   1. In-process: importXmlFile(xmlPath, dbPath, worldName) — decodes the
//      XML with the built-in CP437 table and parses it with a small
//      expat-compatible streaming parser (tools/xmlparse.js).
//   2. Stream-backed: importStreamFile(streamPath, dbPath, worldName) —
//      consumes the flat record stream produced by tools/export_dom.py
//      (used for parity testing against the Python importer).
//
// CLI (matches importer.py):
//   node importer.js <legends.xml> <world.db> [world-name] [companions...]
//   node importer.js --companion <map|pops|history|plus> <db> <file>
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { SCHEMA } = require('./schema');
const { elemToObj } = require('./xmlstream');
const { dumps, dumpsPyInts } = require('./pyjson');
const { parseXml } = require('./xmlparse');
const { findtext } = require('./nodemethods');

// element accessor helpers — ElementTree semantics over the Node shape

// ElementTree findtext: undefined when no match (Python None).
// JS: return null for missing so SQL params bind as NULL like Python None.
function ft(el, tag) {
  const list = el.findall(tag);
  if (!list.length) return null;
  const t = list[0].text;
  return t === undefined ? null : t;
}

// find() -> first child or null
function f(el, tag) {
  const list = el.findall(tag);
  return list.length ? list[0] : null;
}

// toInt on a possibly-null findtext result
function ti(text, def = null) {
  return toInt(text, def);
}

// ---------------------------------------------------------------------------
// helpers (mirrors of importer.py)
// ---------------------------------------------------------------------------

// Python: int(text) with default fallback; negative values -> default.
function toInt(text, def = null) {
  if (text === null || text === undefined) return def;
  const s = String(text).trim();
  if (!/^[-+]?\d+$/.test(s)) return def;
  const v = parseInt(s, 10);
  return v >= 0 ? v : def;
}

// Python: race.replace("_"," ").title() then re.sub(r"\b(\d+)\b", r"\1", name)
// .title() capitalizes the first letter of each alpha run; digits and
// underscores are word separators. The digit-substitution is a no-op
// (replaces digits with themselves), kept for fidelity.
function raceName(race) {
  if (!race) return null;
  let name = race.replace(/_/g, ' ');
  name = name.replace(/[a-z]+/gi, run => run[0].toUpperCase() + run.slice(1).toLowerCase());
  name = name.replace(/\b(\d+)\b/g, '$1');
  return name;
}

const CIVILIZED = new Set(['DWARF', 'HUMAN', 'ELF', 'GOBLIN']);
const CIVILIZED_LC = new Set(['dwarf', 'human', 'elf', 'goblin']);

// hfid-bearing fields on events, mapped to a human role label
const HFID_ROLES = {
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
  "attacker_merc_enid": null,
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
  "journey_pet": null,
  "hfid_1": "party a",
  "hfid_2": "party b",
};

const ENID_ROLES = {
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
  "site_id": null,
};

// (Python dict literal preserved verbatim above; JS object key order matches.)

const EXP_HF_ROLES = {
  "hf": "subject", "hfid": "subject", "histfig": "subject",
  "hf_target": "target", "victim_hf": "victim", "slayer_hf": "slayer",
  "eater": "eater", "woundee": "wounded", "wounder": "wounder",
  "trickster": "trickster", "creator_hfid": "creator",
  "appointer_hfid": "appointer", "promise_to_hfid": "promised to",
  "defeated": "defeated", "identity_histfig_id": "identity",
  "pet_owner": "owner", "master_hfid": "master", "pet": "pet",
  "slayer": "slayer", "victim": "victim", "attacker": "attacker",
};

const EXP_EN_ROLES = {
  "civ": "civ", "entity": "entity", "site_civ": "site owner",
  "target": "target civ", "aggressor": "aggressor", "defender": "defender",
};

const BIOME_NAMES = [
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
];

// Python regexes are line-based (splitlines strips \r\n) and `.`/`$` never
// see \r as line content; JS splits on \n only, so trailing \r must be
// tolerated — both regexes get the `s` flag (dot matches \r, $ anchors at
// end-of-string only).
const SITE_RE = /^(\d+):\s*([^,\n]+?)\s*(?:,\s*(.*))?$/s;
const POP_RE = /^\s+(\d+)\s+(.+)$/s;
const CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;

// DF color control codes stripped at decode time (cp437.js / utf8 path below);
// retained here for text files that bypass decoding.
function ctrlStrip(s) { return s.replace(CTRL_RE, ''); }

// Python text-mode read: lossy UTF-8 decode + universal newlines (\r\n, \r -> \n)
function readTextFile(p) {
  return fs.readFileSync(p).toString('utf8').replace(/\r\n?/g, '\n');
}

// utf8 decode + control strip for legends_plus (UTF-8) exports
function utf8Strip(raw) {
  return ctrlStrip(raw.toString('utf8'));
}

function parseXy(text) {
  if (!text) return [null, null];
  // world_construction coords are pipe-separated point lists; anchor first point
  text = text.split('|')[0];
  const parts = text.split(',');
  const x = parseInt(parts[0], 10), y = parseInt(parts[1], 10);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [null, null];
  if (x < 0 || y < 0) return [null, null];
  return [x, y];
}

function parseCoordList(text) {
  const out = [];
  for (const t of (text || '').split('|')) {
    if (t.includes(',')) {
      const [a, b] = t.split(',');
      const ia = parseInt(a, 10), ib = parseInt(b, 10);
      if (Number.isFinite(ia) && Number.isFinite(ib)) out.push([ia, ib]);
    }
  }
  return out;
}


// ---------------------------------------------------------------------------
// database wrapper: prepared-statement cache + Python-ish fetch shapes
// ---------------------------------------------------------------------------

class Db {
  constructor(dbPath) {
    this.db = new DatabaseSync(dbPath);
    this._stmts = new Map();
  }

  exec(sql) { this.db.exec(sql); }

  prep(sql) {
    let s = this._stmts.get(sql);
    if (!s) { s = this.db.prepare(sql); this._stmts.set(sql, s); }
    return s;
  }

  execute(sql, params = []) {
    this.prep(sql).run(...this.#bind(params));
    return this;
  }

  executemany(sql, rows) {
    const s = this.prep(sql);
    this.db.exec('BEGIN');
    try {
      for (const row of rows) s.run(...this.#bind(row));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return this;
  }

  /** All rows as arrays (Python fetchall shape). */
  all(sql, params = []) {
    return this.prep(sql).all(...this.#bind(params));
  }

  /** First row as array, or undefined (Python fetchone -> None). */
  one(sql, params = []) {
    return this.prep(sql).get(...this.#bind(params));
  }

  /** Single scalar (Python fetchone()[0]). */
  scalar(sql, params = []) {
    const r = this.one(sql, params);
    return r ? Object.values(r)[0] : undefined;
  }

  // node:sqlite binds only null/number/bigint/string/Uint8Array. Python
  // passes None for missing values; map undefined -> null and everything
  // else through String() only when it is actually a string-like.
  #bind(params) {
    return params.map(v => {
      if (v === undefined || v === null) return null;
      if (typeof v === 'number' || typeof v === 'bigint') return v;
      if (typeof v === 'string') return v;
      if (v instanceof Uint8Array) return v;
      return String(v);
    });
  }

  commit() { return this; }

  close() { this.db.close(); }
}

// ---------------------------------------------------------------------------
// import_xml — classic base legends layout
// ---------------------------------------------------------------------------

function importXml(root, con) {
  // ---- regions ----
  for (const r of root.findall('regions')[0] ? root.findall('regions')[0].findall('region') : []) {
    con.execute('INSERT INTO regions(id,name,type) VALUES(?,?,?)',
      [toInt(r.findtext('id')), r.findtext('name'), r.findtext('type')]);
  }
  for (const u of root.findall('underground_regions')[0] ? root.findall('underground_regions')[0].findall('underground_region') : []) {
    con.execute('INSERT INTO underground_regions VALUES(?,?,?)',
      [toInt(u.findtext('id')), u.findtext('type'), toInt(u.findtext('depth'))]);
  }

  // ---- sites ----
  const sitesEl = root.find('sites');
  if (sitesEl) for (const s of sitesEl.findall('site')) {
    const [x, y] = parseXy(s.findtext('coords'));
    con.execute('INSERT INTO sites(id,type,name,x,y,rect) VALUES(?,?,?,?,?,?)',
      [toInt(s.findtext('id')), s.findtext('type'), s.findtext('name'), x, y, s.findtext('rectangle')]);
  }
  for (const sp of root.iter('site_property')) {
    const o = elemToObj(sp);
    con.execute('INSERT INTO site_properties(site_id,property_id,owner_hfid,raw) VALUES(?,?,?,?)',
      [toInt(strOrUndef(o, 'site_id')), toInt(strOrUndef(o, 'property_id')),
       toInt(strOrUndef(o, 'owner_hfid')), dumps(o)]);
  }

  // ---- artifacts ----
  const artsEl = root.find('artifacts');
  if (artsEl) for (const a of artsEl.findall('artifact')) {
    const item = a.find('item');
    const name = item ? item.findtext('name_string') : undefined;
    // holder_hfid: the figure carrying/wielding the artifact (mutually
    // exclusive with site_id in the base export). Enrichment (mergePlus) only
    // UPDATEs item_type/subtype/mat, so this survives plus-merging.
    con.execute('INSERT INTO artifacts(id,name,site_id,holder_id) VALUES(?,?,?,?)',
      [toInt(a.findtext('id')), name === undefined ? null : name, toInt(a.findtext('site_id')),
       toInt(a.findtext('holder_hfid'))]);
  }

  // ---- figures ----
  const hfsEl = root.find('historical_figures');
  if (hfsEl) for (const h of hfsEl.findall('historical_figure')) {
    const fid = toInt(h.findtext('id'));
    const race = h.findtext('race');
    const caste = h.findtext('caste');
    const sex = caste === 'FEMALE' ? 'F' : caste === 'MALE' ? 'M' : '?';
    con.execute('INSERT INTO figures VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [fid, h.findtext('name'), race, raceName(race), caste, sex,
       h.findtext('associated_type'),
       toInt(h.findtext('birth_year'), toInt(h.findtext('appeared'))),
       toInt(h.findtext('birth_seconds72')),
       toInt(h.findtext('death_year')),
       toInt(h.findtext('death_seconds72')),
       toInt(h.findtext('appeared')),
       race !== undefined && CIVILIZED.has(race) ? 1 : 0,
       dumps(elemToObj(h))]);
    for (const l of h.findall('hf_link'))
      con.execute('INSERT INTO figure_links VALUES(?,?,?)',
        [fid, toInt(l.findtext('hfid')), l.findtext('link_type')]);
    for (const l of h.findall('entity_link'))
      con.execute('INSERT INTO figure_entity_links VALUES(?,?,?)',
        [fid, toInt(l.findtext('entity_id')), l.findtext('link_type')]);
    for (const l of h.findall('site_link'))
      con.execute('INSERT INTO figure_site_links VALUES(?,?,?)',
        [fid, toInt(l.findtext('site_id')), l.findtext('link_type')]);
    for (const sk of h.findall('hf_skill'))
      con.execute('INSERT INTO figure_skills VALUES(?,?,?)',
        [fid, sk.findtext('skill'), toInt(sk.findtext('total_ip'), 0)]);
    for (const pl of h.findall('entity_position_link'))
      con.execute('INSERT INTO figure_positions VALUES(?,?,?,?,?,0)',
        [fid, toInt(pl.findtext('entity_id')), toInt(pl.findtext('position_profile_id')),
         toInt(pl.findtext('start_year')), null]);
    for (const pl of h.findall('entity_former_position_link'))
      con.execute('INSERT INTO figure_positions VALUES(?,?,?,?,?,1)',
        [fid, toInt(pl.findtext('entity_id')), toInt(pl.findtext('position_profile_id')),
         toInt(pl.findtext('start_year')), toInt(pl.findtext('end_year'))]);
  }

  // ---- entities ----
  const entsEl = root.find('entities');
  if (entsEl) for (const e of entsEl.findall('entity'))
    con.execute('INSERT INTO entities(id,name) VALUES(?,?)',
      [toInt(e.findtext('id')), e.findtext('name')]);
  const epsEl = root.find('entity_populations');
  if (epsEl) for (const ep of epsEl.findall('entity_population'))
    con.execute('INSERT INTO entity_populations(id,entity_id,race,raw) VALUES(?,?,?,?)',
      [toInt(ep.findtext('id')), null, null, dumps(elemToObj(ep))]);

  // ---- events ----
  const tileVotes = new Map(); // "x,y" -> Map(subregion -> count)
  const regPts = new Map();    // subregion -> [[x,y],...]
  const evsEl = root.find('historical_events');
  if (evsEl) for (const ev of evsEl.findall('historical_event')) {
    const eid = toInt(ev.findtext('id'));
    const [x, y] = parseXy(ev.findtext('coords'));
    const sub = toInt(ev.findtext('subregion_id'));
    con.execute('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [eid, toInt(ev.findtext('year')), toInt(ev.findtext('seconds72')),
       ev.findtext('type'), ev.findtext('subtype'),
       toInt(ev.findtext('site_id')), sub,
       toInt(ev.findtext('feature_layer_id')), x, y,
       dumps(elemToObj(ev))]);
    for (const child of ev.children) {
      if (child.tag in HFID_ROLES && HFID_ROLES[child.tag] !== null) {
        const vals = child.text !== null && child.text !== undefined ? child.text : null;
        if (vals)
          con.execute('INSERT INTO event_links VALUES(?,?,?)',
            [eid, toInt(vals), HFID_ROLES[child.tag]]);
      }
      if (child.tag in ENID_ROLES && ENID_ROLES[child.tag] !== null) {
        if (child.text)
          con.execute('INSERT INTO event_civ_links VALUES(?,?,?)',
            [eid, toInt(child.text), ENID_ROLES[child.tag]]);
      }
    }
    if (sub !== null && x !== null) {
      const key = x + ',' + y;
      let votes = tileVotes.get(key);
      if (!votes) { votes = new Map(); tileVotes.set(key, votes); }
      votes.set(sub, (votes.get(sub) || 0) + 1);
      let pts = regPts.get(sub);
      if (!pts) { pts = []; regPts.set(sub, pts); }
      pts.push([x, y]);
    }
  }

  // ---- event collections ----
  const colsEl = root.find('historical_event_collections');
  if (colsEl) for (const c of colsEl.findall('historical_event_collection')) {
    const cid = toInt(c.findtext('id'));
    const [x, y] = parseXy(c.findtext('coords'));
    con.execute('INSERT INTO event_collections VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [cid, c.findtext('name'), c.findtext('type'),
       toInt(c.findtext('start_year')), toInt(c.findtext('end_year')),
       toInt(c.findtext('site_id')), toInt(c.findtext('subregion_id')),
       toInt(c.findtext('parent_eventcol')), x, y,
       dumps(elemToObj(c))]);
    for (const child of c.children) {
      if (child.tag === 'event') {
        con.execute('INSERT INTO collection_events VALUES(?,?)', [cid, toInt(child.text)]);
      } else if (child.tag === 'eventcol') {
        con.execute('INSERT INTO collection_collections VALUES(?,?)', [cid, toInt(child.text)]);
      } else if (['aggressor_ent_id', 'defender_ent_id', 'attacker_civ_id',
                  'defender_civ_id', 'defending_enid', 'attacking_enid'].includes(child.tag)) {
        con.execute('INSERT INTO collection_civs VALUES(?,?,?)',
          [cid, toInt(child.text),
           child.tag.replace('_ent_id', '').replace('_civ_id', ' civ').replace('_enid', ' civ')]);
      } else if (['attacker_general_hfid', 'defender_general_hfid', 'hfid'].includes(child.tag)) {
        con.execute('INSERT INTO collection_figures VALUES(?,?,?)',
          [cid, toInt(child.text),
           child.tag.replace('_hfid', '').replace(/_/g, ' ')]);
      }
    }
  }

  // ---- eras / forms / written ----
  const erasEl = root.find('historical_eras');
  if (erasEl) for (const e of erasEl.findall('historical_era'))
    con.execute('INSERT INTO eras(name,start_year) VALUES(?,?)',
      [e.findtext('name'), toInt(e.findtext('start_year'), 1)]);
  for (const [kind, tag] of [['poetic', 'poetic_form'], ['musical', 'musical_form'], ['dance', 'dance_form']]) {
    const formsEl = root.find(kind + '_forms');
    if (formsEl) for (const f of formsEl.findall(tag))
      con.execute('INSERT INTO forms VALUES(?,?,?)', [kind, toInt(f.findtext('id')), f.findtext('name')]);
  }
  const wcEl = root.find('written_contents');
  if (wcEl) for (const w of wcEl.findall('written_content'))
    con.execute('INSERT INTO written_contents(id,title,author_hfid,author_roll,form,form_id,style) VALUES(?,?,?,?,?,?,?)',
      [toInt(w.findtext('id')), w.findtext('title'), toInt(w.findtext('author_hfid')),
       w.findtext('author_roll'), w.findtext('form'), toInt(w.findtext('form_id')),
       w.findtext('style')]);

  // ---- derived: map tiles, civ races, populations ----
  for (const [key, votes] of tileVotes) {
    // Python: votes.most_common(1) — Counter.most_common sorts by count desc,
    // then insertion order; replicate by stable sort on count desc.
    let best = null;
    for (const [sub, n] of votes) {
      if (best === null || n > best[1]) best = [sub, n];
    }
    const [x, y] = key.split(',').map(Number);
    con.execute('INSERT INTO map_tiles VALUES(?,?,?,?)', [x, y, best[0], best[1]]);
  }
  for (const [rid, pts] of regPts) {
    con.execute('INSERT INTO region_stats VALUES(?,?,?,?)',
      [rid, pts.reduce((s, p) => s + p[0], 0) / pts.length,
       pts.reduce((s, p) => s + p[1], 0) / pts.length, pts.length]);
  }

  // civ race = most common member race
  for (const row of con.all('SELECT id FROM entities')) {
    const eid = row.id;
    const r = con.one(
      `SELECT f.race, COUNT(*) c FROM figure_entity_links l
       JOIN figures f ON f.id=l.figure_id
       WHERE l.entity_id=? AND l.link_type IN ('member','former member')
       GROUP BY f.race ORDER BY c DESC LIMIT 1`, [eid]);
    const race = r ? r.race : null;
    const pop = con.scalar(
      `SELECT COUNT(*) FROM figure_entity_links l
       JOIN figures f ON f.id=l.figure_id
       WHERE l.entity_id=? AND l.link_type='member'`, [eid]);
    con.execute('UPDATE entities SET race=?, race_display=?, population=? WHERE id=?',
      [race, race ? raceName(race) : null, pop, eid]);
  }

  // entity_populations: link to civ via ent_pop_id mentions in events
  for (const row of con.all('SELECT id FROM entity_populations')) {
    const epid = row.id;
    const r = con.one(
      `SELECT cl.entity_id, COUNT(*) c FROM events e
       JOIN event_civ_links cl ON cl.event_id=e.id
       WHERE e.raw LIKE '%"ent_pop_id":"' || ? || '"%'
       GROUP BY cl.entity_id ORDER BY c DESC LIMIT 1`, [String(epid)]);
    if (r) {
      con.execute('UPDATE entity_populations SET entity_id=? WHERE id=?', [r.entity_id, epid]);
      const rr = con.one('SELECT race FROM entities WHERE id=?', [r.entity_id]);
      if (rr) con.execute('UPDATE entity_populations SET race=? WHERE id=?', [rr.race, epid]);
    }
  }

  const years = con.one('SELECT MIN(year), MAX(year) FROM events');
  const yv = Object.values(years);
  con.execute("INSERT OR REPLACE INTO meta VALUES('year_min',?)", [String(yv[0])]);
  con.execute("INSERT OR REPLACE INTO meta VALUES('year_max',?)", [String(yv[1])]);

  con.commit();
  return con;
}

// elem_to_obj values are strings/objects/arrays; Python's str(o.get(k, -1))
// on a missing key yields "None" -> toInt -> None. On present keys the value
// is already a string. Mirror that: missing -> undefined -> toInt default.
function strOrUndef(o, key) {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v === 'string') return v;
  return String(v);
}

module.exports = {
  toInt, raceName, parseXy, parseCoordList, ctrlStrip, utf8Strip,
  Db, importXml,
  HFID_ROLES, ENID_ROLES, EXP_HF_ROLES, EXP_EN_ROLES, BIOME_NAMES,
  SITE_RE, POP_RE, CTRL_RE,
};
// ---------------------------------------------------------------------------
// file-level entry points
// ---------------------------------------------------------------------------

const { cp437ToString, decodeSmart } = require('./cp437');
const { SCHEMA: SCHEMA_SQL } = require('./schema');

/**
 * Open (creating if needed) a world DB with schema + migrations applied.
 * Mirrors importer.py: sqlite3.connect + executescript(SCHEMA) + migrate().
 */
function openDb(dbPath) {
  const con = new Db(dbPath);
  con.exec(SCHEMA_SQL);
  migrate(con);
  return con;
}

const MIGRATIONS = [
  ['regions', 'evilness', 'TEXT'],
  ['sites', 'civ_id', 'INTEGER'], ['sites', 'owner_id', 'INTEGER'],
  ['sites', 'subname', 'TEXT'], ['sites', 'owner_name', 'TEXT'],
  ['sites', 'parent_civ_name', 'TEXT'], ['sites', 'structures', 'TEXT'],
  ['artifacts', 'item_type', 'TEXT'], ['artifacts', 'item_subtype', 'TEXT'], ['artifacts', 'mat', 'TEXT'],
  ['artifacts', 'holder_id', 'INTEGER'],
  ['entities', 'type', 'TEXT'],
  ['entity_populations', 'population', 'INTEGER'],
  ['written_contents', 'author_name', 'TEXT'], ['written_contents', 'refs', 'TEXT'],
  ['written_contents', 'page_start', 'INTEGER'], ['written_contents', 'page_end', 'INTEGER'],
];

/** Add columns introduced after the original schema to pre-existing DBs. */
function migrate(con) {
  for (const [t, col, typ] of MIGRATIONS) {
    const cols = con.all('PRAGMA table_info(' + t + ')').map(r => r.name);
    if (cols.length && !cols.includes(col))
      con.execute('ALTER TABLE ' + t + ' ADD COLUMN ' + col + ' ' + typ);
  }
}

/**
 * Import a legends XML file (base or legends_plus) into a new world DB.
 * Mirrors importer.py main(): decode -> parse -> import_xml/import_expanded
 * -> companions -> meta. Returns { expanded }.
 *
 * @param {string} xmlPath  path to *-legends.xml (or *_plus.xml)
 * @param {string} dbPath   output database path
 * @param {string} [worldName]  display name override
 * @param {string[]} [explicitCompanions]  extra companion file paths
 */
function importXmlFile(xmlPath, dbPath, worldName, explicitCompanions = []) {
  // One read, one decode, one parse per file (importer.py: read bytes ->
  // decode utf-8/cp437 -> strip control chars -> ET.fromstring).
  const raw = fs.readFileSync(xmlPath);
  const { text } = decodeSmart(raw);
  const root = parseXml(text);

  const con = openDb(dbPath);
  // Python: expanded = root.findtext("name") is not None — <name> must be a
  // DIRECT child of <df_world>. Base files nest <name> under
  // <regions><region> and the first region name lands ~100 bytes in, so any
  // "does <name> appear early" regex probe misroutes every base file.
  const expanded = findtext(root, 'name') !== null;
  if (expanded) importExpanded(root, con);
  else importXml(root, con);
  root.release();

  finishImport(con, xmlPath, dbPath, worldName, explicitCompanions, expanded);
  con.close();
  return { expanded };
}

function finishImport(con, xmlPath, dbPath, worldName, explicitCompanions, expanded) {

  // companions: explicit args or auto-discovered siblings
  const companions = {};
  const companionLog = [];
  for (const p of explicitCompanions) {
    const low = p.toLowerCase();
    const kind = low.endsWith('.csv') ? 'map'
      : low.includes('legends_plus') ? 'plus'
      : low.includes('sites_and_pops') ? 'pops'
      : low.includes('history') ? 'history' : null;
    if (kind) companions[kind] = p;
  }
  for (const [k, v] of Object.entries(autoCompanions(xmlPath)))
    if (!(k in companions)) companions[k] = v;
  if (expanded) delete companions.plus; // never merge an expanded file into itself

  for (const [kind, p] of Object.entries(companions)) {
    if (kind === 'map') {
      const n = importMapCsv(con, p);
      companionLog.push('  companion map: ' + n + ' tiles');
    } else if (kind === 'pops') {
      importPopsTxt(con, p);
      companionLog.push('  companion populations');
    } else if (kind === 'history') {
      importHistoryTxt(con, p);
      companionLog.push('  companion chronicle');
    } else if (kind === 'plus') {
      const counts = mergePlus(con, p);
      companionLog.push('  companion legends_plus: ' +
        Object.entries(counts).map(([k, v]) => k + ' ' + v).join(', '));
    }
  }

  if (worldName)
    con.execute("INSERT OR REPLACE INTO meta VALUES('world_name',?)", [worldName]);
  con.execute("INSERT OR REPLACE INTO meta VALUES('format',?)",
    [expanded ? 'legends_plus' : 'base']);
  con.execute("INSERT OR REPLACE INTO meta VALUES('source_file',?)",
    [xmlPath.split('/').pop()]);
  con.execute("INSERT OR REPLACE INTO meta VALUES('imported_at',?)",
    [nowStamp()]);
  con.commit();

  // Python prints companion lines before the final summary
  for (const line of companionLog) console.log(line);

  return { companions };
}

/** Python: str(time.strftime("%Y-%m-%d %H:%M")) in local time. */
function nowStamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** Find DFHack companion files sharing the xml's prefix (importer.py). */
function autoCompanions(xmlPath) {
  let base = xmlPath;
  for (const suffix of ['-legends_plus.xml', '-legends.xml', '.xml']) {
    if (base.endsWith(suffix)) { base = base.slice(0, -suffix.length); break; }
  }
  const out = {};
  for (const [kind, suffix] of [['map', '-world_map.csv'],
      ['pops', '-world_sites_and_pops.txt'],
      ['history', '-world_history.txt'],
      ['plus', '-legends_plus.xml']]) {
    const cand = base + suffix;
    if (fs.existsSync(cand)) out[kind] = cand;
  }
  return out;
}

// ---------------------------------------------------------------------------
// expanded "legends_plus" layout — import_expanded (importer.py)
// ---------------------------------------------------------------------------

function importExpanded(root, con) {
  for (const t of ['event_relationships', 'site_populations', 'entity_children',
      'entity_worship', 'entity_position_assignments', 'event_links',
      'event_civ_links', 'figure_links'])
    con.execute('DELETE FROM ' + t);
  if (root.findtext('name'))
    con.execute("INSERT OR REPLACE INTO meta VALUES('world_name',?)", [root.findtext('name')]);
  if (root.findtext('altname'))
    con.execute("INSERT OR REPLACE INTO meta VALUES('altname',?)", [root.findtext('altname')]);

  const lms = root.find('landmasses');
  if (lms) for (const lm of lms.findall('landmass')) {
    const c1 = (lm.findtext('coord_1') || '-1,-1').split(',');
    const c2 = (lm.findtext('coord_2') || '-1,-1').split(',');
    con.execute('INSERT OR REPLACE INTO landmasses VALUES(?,?,?,?,?,?)',
      [toInt(lm.findtext('id')), lm.findtext('name'),
       parseInt(c1[0], 10), parseInt(c1[1], 10), parseInt(c2[0], 10), parseInt(c2[1], 10)]);
  }

  const mps = root.find('mountain_peaks');
  if (mps) for (const p of mps.findall('mountain_peak')) {
    const [x, y] = parseXy(p.findtext('coords'));
    con.execute('INSERT OR REPLACE INTO peaks VALUES(?,?,?,?,?)',
      [toInt(p.findtext('id')), p.findtext('name'), x, y, toInt(p.findtext('height'))]);
  }

  const rvs = root.find('rivers');
  if (rvs) for (const rv of rvs.findall('river')) {
    const pts = parseCoordList(rv.findtext('path'));
    const [ex, ey] = parseXy(rv.findtext('end_pos'));
    con.execute('INSERT INTO rivers(name,path,end_x,end_y) VALUES(?,?,?,?)',
      [rv.findtext('name'), dumpsPyInts(pts), ex, ey]);
  }

  const crs = root.find('creature_raw');
  if (crs) {
    const creatures = crs.findall('creature');
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      con.execute('INSERT OR REPLACE INTO creature_names VALUES(?,?,?)',
        [i, c.findtext('creature_id'), c.findtext('name_singular')]);
    }
  }

  const wcs = root.find('world_constructions');
  if (wcs) for (const wc of wcs.findall('world_construction')) {
    const [x, y] = parseXy(wc.findtext('coords'));
    con.execute('INSERT OR REPLACE INTO constructions VALUES(?,?,?,?,?)',
      [toInt(wc.findtext('id')), wc.findtext('name'), wc.findtext('type'), x, y]);
  }

  const regs = root.find('regions');
  if (regs) for (const r of regs.findall('region')) {
    const rid = toInt(r.findtext('id'));
    con.execute('DELETE FROM region_tiles WHERE region_id=?', [rid]);
    con.execute('INSERT OR REPLACE INTO regions(id,evilness) VALUES(?,?)',
      [rid, r.findtext('evilness')]);
    const rows = parseCoordList(r.findtext('coords')).map(([x, y]) => [rid, x, y]);
    con.executemany('INSERT INTO region_tiles VALUES(?,?,?)', rows);
  }

  const sites = root.find('sites');
  if (sites) for (const s of sites.findall('site')) {
    const structs = s.find('structures')
      ? s.find('structures').findall('structure').map(elemToObj) : [];
    con.execute('INSERT OR REPLACE INTO sites(id,civ_id,owner_id,structures) VALUES(?,?,?,?)',
      [toInt(s.findtext('id')), toInt(s.findtext('civ_id')),
       toInt(s.findtext('cur_owner_id')),
       structs.length ? dumps(structs) : null]);
  }

  const ents = root.find('entities');
  if (ents) for (const e of ents.findall('entity')) {
    const eid = toInt(e.findtext('id'));
    const race = e.findtext('race');
    const etype = e.findtext('type');
    con.execute('INSERT OR REPLACE INTO entities(id,race,race_display,type) VALUES(?,?,?,?)',
      [eid, race, race ? raceName(race) : null, etype]);
    for (const l of e.findall('entity_link')) {
      const lt = (l.findtext('type') || '').toUpperCase();
      if (lt === 'CHILD')
        con.execute('INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)',
          [eid, toInt(l.findtext('target'))]);
      else if (lt === 'PARENT')
        con.execute('INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)',
          [toInt(l.findtext('target')), eid]);
    }
    for (const p of e.findall('entity_position'))
      con.execute('INSERT OR REPLACE INTO entity_positions VALUES(?,?,?,?,?)',
        [eid, toInt(p.findtext('id')), p.findtext('name'),
         p.findtext('name_male'), p.findtext('name_female')]);
    for (const a of e.findall('entity_position_assignment'))
      con.execute('INSERT INTO entity_position_assignments VALUES(?,?,?)',
        [eid, toInt(a.findtext('position_id')), toInt(a.findtext('histfig'))]);
    const w = toInt(e.findtext('worship_id'));
    if (w !== null)
      con.execute('INSERT INTO entity_worship VALUES(?,?)', [eid, w]);
    for (const o of e.findall('occasion')) {
      // Python: [to_int(x.text) for x in o.findall("event") if x.text] —
      // whitespace-only text is truthy in Python, so to_int yields None and
      // the None is KEPT; empty text is skipped. Replicate exactly.
      const evs = o.findall('event')
        .filter(x => x.text)                    // python truthiness: '' skipped, ' ' kept
        .map(x => toInt(x.text));               // may be null (non-numeric)
      con.execute('INSERT OR REPLACE INTO entity_occasions VALUES(?,?,?,?)',
        [toInt(o.findtext('id')), eid, o.findtext('name'), dumpsPyInts(evs)]);
    }
  }

  const hfs = root.find('historical_figures');
  if (hfs) for (const f of hfs.findall('historical_figure')) {
    const fid = toInt(f.findtext('id'));
    const race = f.findtext('race');
    const sexRaw = (f.findtext('sex') || '').trim();
    const sex = sexRaw === '0' ? 'M' : sexRaw === '1' ? 'F' : '?';
    con.execute('INSERT OR REPLACE INTO figures(id,race,race_display,sex,civilized) VALUES(?,?,?,?,?)',
      [fid, race, race ? raceName(race) : null, sex,
       race && CIVILIZED_LC.has(race.toLowerCase()) ? 1 : 0]);
  }

  const evs = root.find('historical_events');
  if (evs) for (const ev of evs.findall('historical_event')) {
    const eid = toInt(ev.findtext('id'));
    const etype = ev.findtext('type');
    const site = toInt(ev.findtext('site'));
    con.execute('INSERT OR REPLACE INTO events(id,year,seconds72,type,subtype,site_id) VALUES(?,?,?,?,?,?)',
      [eid, toInt(ev.findtext('year')), toInt(ev.findtext('seconds72')),
       etype, ev.findtext('subtype'), site]);
    const obj = elemToObj(ev);
    con.execute('UPDATE events SET raw=? WHERE id=?', [dumps(obj), eid]);
    for (const child of ev.children) {
      const tag = child.tag;
      if (tag in EXP_HF_ROLES && child.text) {
        const hid = toInt(child.text);
        if (hid !== null) {
          con.execute('INSERT INTO event_links VALUES(?,?,?)', [eid, hid, EXP_HF_ROLES[tag]]);
          if (tag === 'trickster') {
            const iname = ev.findtext('identity_name');
            if (iname)
              con.execute('UPDATE figures SET name=? WHERE id=? AND name IS NULL', [iname, hid]);
          }
        }
      }
      if (tag in EXP_EN_ROLES && child.text) {
        const en = toInt(child.text);
        if (en !== null)
          con.execute('INSERT INTO event_civ_links VALUES(?,?,?)', [eid, en, EXP_EN_ROLES[tag]]);
      }
    }
    if (etype === 'add_hf_hf_link') {
      const a = toInt(ev.findtext('hf'));
      const b = toInt(ev.findtext('hf_target'));
      const lt = (ev.findtext('link_type') || 'bond').toLowerCase();
      if (a !== null && b !== null) {
        con.execute('INSERT INTO figure_links VALUES(?,?,?)', [a, b, lt]);
        const rev = { master: 'apprentice', apprentice: 'master',
          prisoner: 'captor', deity: 'worships' }[lt] || lt;
        con.execute('INSERT INTO figure_links VALUES(?,?,?)', [b, a, rev]);
      }
    }
  }

  const rels = root.find('historical_event_relationships');
  if (rels) for (const rel of rels.findall('historical_event_relationship'))
    con.execute('INSERT INTO event_relationships VALUES(?,?,?,?,?)',
      [toInt(rel.findtext('event')), rel.findtext('relationship'),
       toInt(rel.findtext('source_hf')), toInt(rel.findtext('target_hf')),
       toInt(rel.findtext('year'))]);

  const arts = root.find('artifacts');
  if (arts) for (const a of arts.findall('artifact')) {
    const st = a.findtext('item_subtype') || a.findtext('item_type') || 'artifact';
    const mat = a.findtext('mat');
    con.execute('INSERT OR REPLACE INTO artifacts(id,name,item_type,item_subtype,mat) VALUES(?,?,?,?,?)',
      [toInt(a.findtext('id')),
       mat ? capitalize(st) + ' of ' + mat : capitalize(st),
       a.findtext('item_type'), st, mat]);
  }

  const wcs2 = root.find('written_contents');
  if (wcs2) for (const wc of wcs2.findall('written_content')) {
    const refs = [];
    const ref = wc.find('reference');
    if (ref) refs.push({ type: ref.findtext('type'), id: toInt(ref.findtext('id')) });
    const styles = wc.findall('style').map(s => s.text).filter(t => t);
    con.execute(
      `INSERT OR REPLACE INTO written_contents
       (id,title,author_hfid,form,style,refs,page_start,page_end) VALUES(?,?,?,?,?,?,?,?)`,
      [toInt(wc.findtext('id')), wc.findtext('title') !== null ? wc.findtext('title') : '',
       toInt(wc.findtext('author')), wc.findtext('type'),
       dumpsPyInts(styles), dumpsPyInts(refs),
       toInt(wc.findtext('page_start')), toInt(wc.findtext('page_end'))]);
  }

  for (const [section, kind] of [['poetic_forms', 'poetic'],
      ['musical_forms', 'musical'], ['dance_forms', 'dance']]) {
    const el = root.find(section);
    if (el) for (const fm of el.findall(kind + '_form'))
      con.execute('INSERT OR REPLACE INTO forms(kind,id,name) VALUES(?,?,?)',
        [kind, toInt(fm.findtext('id')), fm.findtext('name')]);
  }

  const eps = root.find('entity_populations');
  if (eps) for (const ep of eps.findall('entity_population')) {
    const race = (ep.findtext('race') || '').split(':')[0];
    con.execute('INSERT OR REPLACE INTO entity_populations(id,entity_id,race,raw) VALUES(?,?,?,?)',
      [toInt(ep.findtext('id')), toInt(ep.findtext('civ_id')), race, dumps(elemToObj(ep))]);
  }

  const idents = root.find('identities');
  if (idents) for (const ident of idents.findall('identity'))
    con.execute('INSERT OR REPLACE INTO identities VALUES(?,?,?,?,?)',
      [toInt(ident.findtext('id')), ident.findtext('name'),
       toInt(ident.findtext('histfig_id')), toInt(ident.findtext('entity_id')),
       toInt(ident.findtext('birth_year'))]);
  con.execute(`UPDATE figures SET name =
    (SELECT i.name FROM identities i WHERE i.hfid = figures.id AND i.name IS NOT NULL
     ORDER BY i.id DESC LIMIT 1) WHERE name IS NULL`);

  // resolve numeric creature references in death/wound raws
  for (const row of con.all(
      "SELECT id, raw FROM events WHERE type IN ('hist_figure_died','hist_figure_wounded')")) {
    const eid = row.id, raw = row.raw;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    let changed = false;
    for (const key of ['slayer_race', 'woundee_race', 'attacker_race']) {
      const v = obj[key];
      if (v !== undefined && v !== null && /^-?\d+$/.test(String(v).replace(/^\s+/, ''))) {
        const nm = con.one('SELECT name FROM creature_names WHERE idx=?', [parseInt(v, 10)]);
        if (nm) { obj[key] = nm.name; changed = true; }
      }
    }
    if (changed)
      con.execute('UPDATE events SET raw=? WHERE id=?', [dumps(obj), eid]);
  }

  con.execute(`UPDATE written_contents SET author_name =
    (SELECT f.name FROM figures f WHERE f.id = written_contents.author_hfid)`);

  // civ member counts from civilization-membership events
  for (const row of con.all('SELECT id FROM entities')) {
    const eid = row.id;
    const r = con.one(
      `SELECT COUNT(DISTINCT el.figure_id) FROM events e
       JOIN event_links el ON el.event_id=e.id
       JOIN event_civ_links cl ON cl.event_id=e.id
       WHERE e.type='add_hf_entity_link' AND cl.entity_id=?`, [eid]);
    if (r && r['COUNT(DISTINCT el.figure_id)'])
      con.execute('UPDATE entities SET population=? WHERE id=?',
        [r['COUNT(DISTINCT el.figure_id)'], eid]);
  }
  con.execute(`UPDATE entity_populations SET population =
    (SELECT e.population FROM entities e WHERE e.id = entity_populations.entity_id)`);

  con.commit();
}

// Python str.capitalize(): first char upper, REST LOWERCASE.
function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

// ---------------------------------------------------------------------------
// DFHack companion formats
// ---------------------------------------------------------------------------

/** DFHack exportmap CSV: x,y,biome_type,evilness,savagery,elevation,... */
function importMapCsv(con, csvPath) {
  const regionOf = new Map();
  for (const row of con.all('SELECT region_id,x,y FROM region_tiles'))
    regionOf.set(row.x + ',' + row.y, row.region_id);
  let n = 0;
  const txt = fs.readFileSync(csvPath, 'utf8');
  const lines = txt.split('\n');
  let start = 0;
  if (lines[0] && lines[0].startsWith('DFHACK_WORLD_MAP')) {
    const parts = lines[0].trim().split(',');
    con.execute("INSERT OR REPLACE INTO meta VALUES('map_size',?)",
      [parts[2] + 'x' + parts[3]]);
    start = 2; // skip header line too
  }
  for (let i = start; i < lines.length; i++) {
    const p = lines[i].trim().split(',');
    if (p.length < 10 || !p[0]) continue;
    const x = parseInt(p[0], 10), y = parseInt(p[1], 10);
    con.execute('INSERT OR REPLACE INTO world_tiles VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [x, y, parseInt(p[2], 10), parseInt(p[5], 10), parseInt(p[3], 10),
       parseInt(p[4], 10), parseInt(p[6], 10), parseInt(p[7], 10),
       parseInt(p[8], 10), parseInt(p[9], 10),
       regionOf.has(x + ',' + y) ? regionOf.get(x + ',' + y) : null]);
    n++;
  }
  // name regions by dominant biome
  for (const row of con.all('SELECT DISTINCT region_id FROM region_tiles')) {
    const rid = row.region_id;
    const r = con.one(
      `SELECT b.biome, COUNT(*) c FROM region_tiles t
       JOIN world_tiles b ON b.x=t.x AND b.y=t.y
       WHERE t.region_id=? GROUP BY b.biome ORDER BY c DESC LIMIT 1`, [rid]);
    if (r) {
      const b = r.biome;
      const name = b < BIOME_NAMES.length ? BIOME_NAMES[b] : 'Biome ' + b;
      con.execute("UPDATE regions SET name=?, type=? WHERE id=? AND (name IS NULL OR name='')",
        [name, name, rid]);
    }
  }
  return n;
}

/** world_sites_and_pops.txt: site names, owners, populations. */
function importPopsTxt(con, txtPath) {
  con.execute('DELETE FROM site_populations');
  // Python: open(..., encoding="utf-8", errors="replace") — lossy UTF-8 decode
  // in TEXT mode, which also applies universal newlines (\r\n and \r -> \n).
  // Buffer.toString('utf8') replaces invalid sequences with U+FFFD likewise.
  const txt = ctrlStrip(readTextFile(txtPath));
  let section = null;
  let curSite = null;
  for (const line of txt.split('\n')) {
    if (line.startsWith('Civilized World Population')) { section = 'world'; continue; }
    if (line.startsWith('Sites')) { section = 'sites'; continue; }
    if (!line.trim()) continue;
    if (section === 'world') {
      const m = POP_RE.exec(line);
      if (m)
        con.execute('INSERT OR REPLACE INTO world_populations VALUES(?,?)',
          [m[2].trim(), parseInt(m[1], 10)]);
      continue;
    }
    if (section === 'sites') {
      const m = SITE_RE.exec(line);
      if (m && m[2]) {
        curSite = parseInt(m[1], 10);
        con.execute(
          `UPDATE sites SET name=COALESCE(name,?), subname=COALESCE(subname,?)
           WHERE id=?`, [m[2].trim(), (m[3] || '').trim() || null, curSite]);
        continue;
      }
      if (line.toLowerCase().startsWith('owner:') && curSite !== null) {
        const name = line.split(':').slice(1).join(':').split(',')[0].trim();
        con.execute('UPDATE sites SET owner_name=? WHERE id=?', [name, curSite]);
        continue;
      }
      if (line.toLowerCase().startsWith('parent civ:') && curSite !== null) {
        const name = line.split(':').slice(1).join(':').split(',')[0].trim();
        con.execute('UPDATE sites SET parent_civ_name=? WHERE id=?', [name, curSite]);
        continue;
      }
      const m2 = POP_RE.exec(line);
      if (m2 && curSite !== null)
        con.execute('INSERT INTO site_populations VALUES(?,?,?)',
          [curSite, m2[2].trim(), parseInt(m2[1], 10)]);
    }
  }
}

/** world_history.txt -> chronicle. */
function importHistoryTxt(con, txtPath) {
  const txt = ctrlStrip(readTextFile(txtPath));
  con.execute("INSERT OR REPLACE INTO chronicle VALUES('world_history',?)", [txt]);
}

// ---------------------------------------------------------------------------
// merge_plus — merge legends_plus.xml enrichment into an existing base world
// (importer.py merge_plus). Fills gaps; never clobbers base data.
// ---------------------------------------------------------------------------

function mergePlus(con, plusPath) {
  const raw = fs.readFileSync(plusPath);
  const isUtf8 = raw.includes('UTF-8', 'latin1', 0, Math.min(200, raw.length));
  const text = isUtf8 ? ctrlStrip(raw.toString('utf8')) : cp437ToString(raw);
  const root = parseXml(text);

  // expanded-only tables: wipe first so re-runs stay idempotent
  for (const t of ['landmasses', 'peaks', 'rivers', 'constructions', 'creature_names',
      'region_tiles', 'entity_children', 'entity_worship',
      'entity_position_assignments', 'entity_occasions', 'identities',
      'event_relationships'])
    con.execute('DELETE FROM ' + t);
  if (root.findtext('name'))
    con.execute("INSERT OR REPLACE INTO meta VALUES('world_name',?)", [root.findtext('name')]);
  if (root.findtext('altname'))
    con.execute("INSERT OR REPLACE INTO meta VALUES('altname',?)", [root.findtext('altname')]);

  const lms = root.find('landmasses');
  if (lms) for (const lm of lms.findall('landmass')) {
    const c1 = (lm.findtext('coord_1') || '-1,-1').split(',');
    const c2 = (lm.findtext('coord_2') || '-1,-1').split(',');
    con.execute('INSERT OR REPLACE INTO landmasses VALUES(?,?,?,?,?,?)',
      [toInt(lm.findtext('id')), lm.findtext('name'),
       parseInt(c1[0], 10), parseInt(c1[1], 10), parseInt(c2[0], 10), parseInt(c2[1], 10)]);
  }
  const mps = root.find('mountain_peaks');
  if (mps) for (const p of mps.findall('mountain_peak')) {
    const [x, y] = parseXy(p.findtext('coords'));
    con.execute('INSERT OR REPLACE INTO peaks VALUES(?,?,?,?,?)',
      [toInt(p.findtext('id')), p.findtext('name'), x, y, toInt(p.findtext('height'))]);
  }
  const rvs = root.find('rivers');
  if (rvs) for (const rv of rvs.findall('river')) {
    const pts = parseCoordList(rv.findtext('path'));
    const [ex, ey] = parseXy(rv.findtext('end_pos'));
    con.execute('INSERT INTO rivers(name,path,end_x,end_y) VALUES(?,?,?,?)',
      [rv.findtext('name'), dumpsPyInts(pts), ex, ey]);
  }
  const crs = root.find('creature_raw');
  if (crs) {
    const creatures = crs.findall('creature');
    for (let i = 0; i < creatures.length; i++)
      con.execute('INSERT OR REPLACE INTO creature_names VALUES(?,?,?)',
        [i, creatures[i].findtext('creature_id'), creatures[i].findtext('name_singular')]);
  }
  const wcs = root.find('world_constructions');
  if (wcs) for (const wc of wcs.findall('world_construction')) {
    const [x, y] = parseXy(wc.findtext('coords'));
    con.execute('INSERT OR REPLACE INTO constructions VALUES(?,?,?,?,?)',
      [toInt(wc.findtext('id')), wc.findtext('name'), wc.findtext('type'), x, y]);
  }

  const regs = root.find('regions');
  if (regs) for (const r of regs.findall('region')) {
    const rid = toInt(r.findtext('id'));
    con.execute('UPDATE regions SET evilness=COALESCE(evilness,?), type=COALESCE(type,?) WHERE id=?',
      [r.findtext('evilness'), r.findtext('type'), rid]);
    const rows = parseCoordList(r.findtext('coords')).map(([x, y]) => [rid, x, y]);
    con.executemany('INSERT INTO region_tiles VALUES(?,?,?)', rows);
  }

  const sites = root.find('sites');
  if (sites) for (const s of sites.findall('site')) {
    const structsEl = s.find('structures');
    const structs = structsEl ? structsEl.findall('structure').map(elemToObj) : [];
    const [sx, sy] = parseXy(s.findtext('coords'));
    con.execute(`UPDATE sites SET civ_id=COALESCE(civ_id,?), owner_id=COALESCE(owner_id,?),
       structures=COALESCE(structures,?), x=COALESCE(x,?), y=COALESCE(y,?) WHERE id=?`,
      [toInt(s.findtext('civ_id')), toInt(s.findtext('cur_owner_id')),
       structs.length ? dumps(structs) : null,
       toInt(String(sx)), toInt(String(sy)),
       toInt(s.findtext('id'))]);
  }

  const ents = root.find('entities');
  if (ents) for (const e of ents.findall('entity')) {
    const eid = toInt(e.findtext('id'));
    const race = e.findtext('race');
    con.execute(`UPDATE entities SET race=COALESCE(race,?), race_display=COALESCE(race_display,?),
       type=COALESCE(type,?) WHERE id=?`,
      [race, race ? raceName(race) : null, e.findtext('type'), eid]);
    for (const l of e.findall('entity_link')) {
      const lt = (l.findtext('type') || '').toUpperCase();
      if (lt === 'CHILD')
        con.execute('INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)',
          [eid, toInt(l.findtext('target'))]);
      else if (lt === 'PARENT')
        con.execute('INSERT INTO entity_children(parent_id,child_id) VALUES(?,?)',
          [toInt(l.findtext('target')), eid]);
    }
    for (const p of e.findall('entity_position'))
      con.execute('INSERT OR REPLACE INTO entity_positions VALUES(?,?,?,?,?)',
        [eid, toInt(p.findtext('id')), p.findtext('name'),
         p.findtext('name_male'), p.findtext('name_female')]);
    for (const a of e.findall('entity_position_assignment'))
      con.execute('INSERT INTO entity_position_assignments VALUES(?,?,?)',
        [eid, toInt(a.findtext('position_id')), toInt(a.findtext('histfig'))]);
    const w = toInt(e.findtext('worship_id'));
    if (w !== null)
      con.execute('INSERT INTO entity_worship VALUES(?,?)', [eid, w]);
    for (const o of e.findall('occasion')) {
      // Python: [to_int(x.text) for x in o.findall("event") if x.text] —
      // whitespace-only text is truthy in Python, so to_int yields None and
      // the None is KEPT; empty text is skipped. Replicate exactly.
      const evs = o.findall('event')
        .filter(x => x.text)                    // python truthiness: '' skipped, ' ' kept
        .map(x => toInt(x.text));               // may be null (non-numeric)
      con.execute('INSERT OR REPLACE INTO entity_occasions VALUES(?,?,?,?)',
        [toInt(o.findtext('id')), eid, o.findtext('name'), dumpsPyInts(evs)]);
    }
  }

  const hfs = root.find('historical_figures');
  if (hfs) for (const f of hfs.findall('historical_figure')) {
    const fid = toInt(f.findtext('id'));
    const race = f.findtext('race');
    const sexRaw = (f.findtext('sex') || '').trim();
    const sex = sexRaw === '0' ? 'M' : sexRaw === '1' ? 'F' : null;
    con.execute(`UPDATE figures SET race=COALESCE(race,?), race_display=COALESCE(race_display,?),
       sex=COALESCE(sex,?), civilized=COALESCE(civilized,0) | ? WHERE id=?`,
      [race, race ? raceName(race) : null, sex,
       race && CIVILIZED_LC.has(race.toLowerCase()) ? 1 : 0, fid]);
  }

  const evs = root.find('historical_events');
  if (evs) for (const ev of evs.findall('historical_event')) {
    const eid = toInt(ev.findtext('id'));
    const etype = ev.findtext('type');
    con.execute(`UPDATE events SET year=COALESCE(year,?), seconds72=COALESCE(seconds72,?),
       type=COALESCE(type,?), subtype=COALESCE(subtype,?), site_id=COALESCE(site_id,?)
       WHERE id=?`,
      [toInt(ev.findtext('year')), toInt(ev.findtext('seconds72')),
       etype, ev.findtext('subtype'), toInt(ev.findtext('site')), eid]);
    for (const child of ev.children) {
      const tag = child.tag;
      if (tag in EXP_HF_ROLES && child.text) {
        const hid = toInt(child.text);
        if (hid !== null)
          con.execute(`INSERT INTO event_links SELECT ?,?,? WHERE NOT EXISTS
            (SELECT 1 FROM event_links WHERE event_id=? AND figure_id=?)`,
            [eid, hid, EXP_HF_ROLES[tag], eid, hid]);
      }
      if (tag in EXP_EN_ROLES && child.text) {
        const en = toInt(child.text);
        if (en !== null)
          con.execute(`INSERT INTO event_civ_links SELECT ?,?,? WHERE NOT EXISTS
            (SELECT 1 FROM event_civ_links WHERE event_id=? AND entity_id=?)`,
            [eid, en, EXP_EN_ROLES[tag], eid, en]);
      }
    }
    if (etype === 'add_hf_hf_link') {
      const a = toInt(ev.findtext('hf'));
      const b = toInt(ev.findtext('hf_target'));
      const lt = (ev.findtext('link_type') || 'bond').toLowerCase();
      if (a !== null && b !== null) {
        con.execute(`INSERT INTO figure_links SELECT ?,?,? WHERE NOT EXISTS
          (SELECT 1 FROM figure_links WHERE figure_id=? AND target_id=?)`, [a, b, lt, a, b]);
        const rev = { master: 'apprentice', apprentice: 'master',
          prisoner: 'captor', deity: 'worships' }[lt] || lt;
        con.execute(`INSERT INTO figure_links SELECT ?,?,? WHERE NOT EXISTS
          (SELECT 1 FROM figure_links WHERE figure_id=? AND target_id=?)`, [b, a, rev, b, a]);
      }
    }
  }

  const rels = root.find('historical_event_relationships');
  if (rels) for (const rel of rels.findall('historical_event_relationship'))
    con.execute('INSERT INTO event_relationships VALUES(?,?,?,?,?)',
      [toInt(rel.findtext('event')), rel.findtext('relationship'),
       toInt(rel.findtext('source_hf')), toInt(rel.findtext('target_hf')),
       toInt(rel.findtext('year'))]);

  const arts = root.find('artifacts');
  if (arts) for (const a of arts.findall('artifact')) {
    const st = a.findtext('item_subtype') || a.findtext('item_type') || 'artifact';
    const mat = a.findtext('mat');
    con.execute(`UPDATE artifacts SET item_type=COALESCE(item_type,?),
       item_subtype=COALESCE(item_subtype,?), mat=COALESCE(mat,?) WHERE id=?`,
      [a.findtext('item_type'), st, mat, toInt(a.findtext('id'))]);
  }

  const wcs2 = root.find('written_contents');
  if (wcs2) for (const wc of wcs2.findall('written_content')) {
    const refs = [];
    const ref = wc.find('reference');
    // Python: refs.append({"type": ..., "id": to_int(...)}) — the dict is
    // ALWAYS appended when a <reference> exists, even with id None; and an
    // empty refs list serializes to "[]", never NULL (COALESCE keeps "[]").
    if (ref) refs.push({ type: ref.findtext('type'), id: toInt(ref.findtext('id')) });
    const styles = wc.findall('style').map(s => s.text).filter(t => t);
    con.execute(`UPDATE written_contents SET refs=COALESCE(refs,?), style=COALESCE(style,?),
       page_start=COALESCE(page_start,?), page_end=COALESCE(page_end,?) WHERE id=?`,
      [refs.length ? dumpsPyInts(refs) : null,
       styles.length ? dumps(styles) : null,
       toInt(wc.findtext('page_start')), toInt(wc.findtext('page_end')),
       toInt(wc.findtext('id'))]);
  }

  for (const [section, kind] of [['poetic_forms', 'poetic'],
      ['musical_forms', 'musical'], ['dance_forms', 'dance']]) {
    const el = root.find(section);
    if (el) for (const fm of el.findall(kind + '_form'))
      con.execute('INSERT OR REPLACE INTO forms(kind,id,name) VALUES(?,?,?)',
        [kind, toInt(fm.findtext('id')), fm.findtext('name')]);
  }

  const eps = root.find('entity_populations');
  if (eps) for (const ep of eps.findall('entity_population')) {
    const race = (ep.findtext('race') || '').split(':')[0];
    con.execute(`UPDATE entity_populations SET entity_id=COALESCE(entity_id,?),
       race=COALESCE(race,?) WHERE id=?`,
      [toInt(ep.findtext('civ_id')), race, toInt(ep.findtext('id'))]);
  }

  const idents = root.find('identities');
  if (idents) for (const ident of idents.findall('identity'))
    con.execute('INSERT OR REPLACE INTO identities VALUES(?,?,?,?,?)',
      [toInt(ident.findtext('id')), ident.findtext('name'),
       toInt(ident.findtext('histfig_id')), toInt(ident.findtext('entity_id')),
       toInt(ident.findtext('birth_year'))]);

  // backfills (all fill-if-missing; base names/nicks survive)
  con.execute(`UPDATE figures SET name =
    (SELECT i.name FROM identities i WHERE i.hfid = figures.id AND i.name IS NOT NULL
     ORDER BY i.id DESC LIMIT 1) WHERE name IS NULL`);
  for (const row of con.all('SELECT id, raw FROM events WHERE raw IS NOT NULL')) {
    const eid = row.id, raw = row.raw;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    let changed = false;
    for (const key of ['slayer_race', 'woundee_race', 'attacker_race']) {
      const v = obj[key];
      if (v !== undefined && v !== null && /^-?\d+$/.test(String(v).trim())) {
        const nm = con.one('SELECT name FROM creature_names WHERE idx=?', [parseInt(v, 10)]);
        if (nm) { obj[key] = nm.name; changed = true; }
      }
    }
    if (changed)
      con.execute('UPDATE events SET raw=? WHERE id=?', [dumps(obj), eid]);
  }
  con.execute(`UPDATE written_contents SET author_name =
    (SELECT f.name FROM figures f WHERE f.id = written_contents.author_hfid)
    WHERE author_name IS NULL`);
  for (const row of con.all('SELECT id FROM entities WHERE population IS NULL')) {
    const eid = row.id;
    const r = con.one(
      `SELECT COUNT(DISTINCT el.figure_id) FROM events e
       JOIN event_links el ON el.event_id=e.id
       JOIN event_civ_links cl ON cl.event_id=e.id
       WHERE e.type='add_hf_entity_link' AND cl.entity_id=?`, [eid]);
    const c = r ? Object.values(r)[0] : null;
    if (c) con.execute('UPDATE entities SET population=? WHERE id=?', [c, eid]);
  }
  con.execute(`UPDATE entity_populations SET population =
    (SELECT e.population FROM entities e WHERE e.id = entity_populations.entity_id)
    WHERE population IS NULL`);
  con.execute("INSERT OR REPLACE INTO meta VALUES('enriched','1')");

  const counts = {};
  for (const t of ['identities', 'event_relationships', 'peaks', 'rivers',
      'entity_children', 'entity_position_assignments'])
    counts[t] = con.scalar('SELECT COUNT(*) FROM ' + t);
  con.commit();
  return counts;
}

// ---------------------------------------------------------------------------
// companion CLI entry (importer.py --companion)
// ---------------------------------------------------------------------------

function importCompanion(kind, dbPath, filePath) {
  const con = openDb(dbPath);
  let msg;
  if (kind === 'map') {
    const n = importMapCsv(con, filePath);
    msg = n + ' map tiles';
  } else if (kind === 'pops') {
    importPopsTxt(con, filePath);
    msg = 'site & world populations';
  } else if (kind === 'history') {
    importHistoryTxt(con, filePath);
    msg = 'chronicle';
  } else if (kind === 'plus') {
    const counts = mergePlus(con, filePath);
    msg = Object.entries(counts).map(([k, v]) => k + ' ' + v).join(', ');
  } else {
    throw new Error('unknown companion kind: ' + kind);
  }
  con.commit();
  con.close();
  console.log('companion ' + kind + ' imported (' + msg + ')');
}

// ---------------------------------------------------------------------------
// CLI (mirrors importer.py main)
// ---------------------------------------------------------------------------

function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--companion') {
    importCompanion(argv[1], argv[2], argv[3]);
    return;
  }
  const xmlPath = argv[0] || 'region10-00050-01-01-legends.xml';
  const dbPath = argv[1] || 'world.db';
  const worldName = argv[2] || undefined;
  const { expanded } = importXmlFile(xmlPath, dbPath, worldName, argv.slice(3));

  const con = new Db(dbPath);
  console.log('imported ' + xmlPath + ' -> ' + dbPath + ' (' + (expanded ? 'expanded' : 'base') + ')');
  for (const t of ['regions', 'sites', 'figures', 'entities', 'events',
      'event_collections', 'figure_links', 'event_links',
      'figure_skills', 'map_tiles', 'world_tiles', 'artifacts',
      'written_contents', 'identities', 'event_relationships',
      'site_populations', 'chronicle'])
    console.log('  ' + t.padEnd(18) + ' ' + con.scalar('SELECT COUNT(*) FROM ' + t));
  con.close();
}

if (require.main === module) main();

module.exports.importXmlFile = importXmlFile;
module.exports.mergePlus = mergePlus;
module.exports.importCompanion = importCompanion;
module.exports.openDb = openDb;
module.exports.migrate = migrate;
module.exports.importMapCsv = importMapCsv;
module.exports.importPopsTxt = importPopsTxt;
module.exports.importHistoryTxt = importHistoryTxt;
module.exports.importExpanded = importExpanded;
module.exports.autoCompanions = autoCompanions;
module.exports.nowStamp = nowStamp;
