#!/usr/bin/env node
// Legends Tome API + static host. Zero dependencies: node:http + node:sqlite.
// Worlds live in ./worlds/<id>.db; every /api/* call takes ?world=<id>.
// Run: node --experimental-sqlite server.js [port] [worlds-dir]
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

// Python runs the importer as a subprocess (fallback path). macOS/Linux use
// `python3`; Windows installs as `python`, so the launcher sets PYTHON_BIN=python.
// Set IMPORTER=python to force the Python path even when the JS importer works.
const PYTHON_BIN = process.env.PYTHON_BIN || 'python3';
const FORCE_PYTHON = process.env.IMPORTER === 'python';

// Native JS importer (tools/importer.js) — tried first; on any failure the
// server falls back to the Python subprocess below.
let jsImporter = null;
if (!FORCE_PYTHON) {
  try { jsImporter = require('./tools/importer'); }
  catch { /* fall back to Python */ }
}

/**
 * Run the importer for an uploaded XML. Tries the native JS path first;
 * any error (or IMPORTER=python) drops back to the Python subprocess.
 * Resolves on success; rejects with an HttpError on total failure.
 */
async function runImport(xmlPath, dbPath, displayName) {
  if (jsImporter) {
    try {
      jsImporter.importXmlFile(xmlPath, dbPath, displayName);
      // verify the DB is usable before declaring success
      const v = new DatabaseSync(dbPath, { readOnly: true });
      v.prepare('SELECT COUNT(*) AS c FROM figures').get();
      v.close();
      return;
    } catch (e) {
      console.error('JS importer failed (%s); falling back to Python: %s',
        xmlPath, e.message);
      try { fs.unlinkSync(dbPath); } catch { /* may not exist */ }
    }
  }
  await new Promise((resolve, reject) => {
    const p = spawn(PYTHON_BIN, [path.join(__dirname, 'importer.py'), xmlPath, dbPath, displayName]);
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => reject(new HttpError(500, `${PYTHON_BIN} unavailable: ` + e.message)));
    p.on('close', code => code === 0 ? resolve() :
      reject(new HttpError(500, 'import failed: ' + (err.split('\n').filter(Boolean).slice(-2).join(' | ') || 'exit ' + code))));
  });
}

/** Run a companion import (plus|map|pops|history) with the same fallback. */
async function runCompanion(kind, dbPath, tmpPath) {
  if (jsImporter) {
    try {
      jsImporter.importCompanion(kind, dbPath, tmpPath);
      return;
    } catch (e) {
      console.error('JS companion import failed (%s); falling back to Python: %s',
        kind, e.message);
    }
  }
  await new Promise((resolve, reject) => {
    const p = spawn(PYTHON_BIN, [path.join(__dirname, 'importer.py'),
                                 '--companion', kind, dbPath, tmpPath]);
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => reject(new HttpError(500, `${PYTHON_BIN} unavailable: ` + e.message)));
    p.on('close', code => code === 0 ? resolve() :
      reject(new HttpError(500, 'companion import failed: ' + (err.split('\n').filter(Boolean).slice(-2).join(' | ') || 'exit ' + code))));
  });
}

const PORT = parseInt(process.argv[2] || '8788', 10);
// Runtime data root: next to server.js in dev; next to the executable in a
// SEA binary, where __dirname is a virtual path (tools/bundle.mjs sets the
// __LEGENDS_SEA__ flag). argv[3] still overrides.
const APP_DIR = globalThis.__LEGENDS_SEA__ ? path.dirname(process.execPath) : __dirname;
const WORLD_DIR = process.argv[3] || path.join(APP_DIR, 'worlds');
fs.mkdirSync(WORLD_DIR, { recursive: true });

class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

// All route handlers are fully synchronous, so one request-scoped active
// handle is safe even with concurrent keep-alive connections.
const handles = new Map();
let db = null;

function openWorld(id) {
  if (!id || !/^[\w.-]+$/.test(id) || id.includes('..'))
    throw new HttpError(400, 'bad world id');
  let d = handles.get(id);
  if (!d) {
    const fp = path.join(WORLD_DIR, id + '.db');
    if (!fs.existsSync(fp)) throw new HttpError(404, 'world not found: ' + id);
    d = new DatabaseSync(fp, { readOnly: true });
    handles.set(id, d);
  }
  return d;
}

function worldInfo(id) {
  const d = new DatabaseSync(path.join(WORLD_DIR, id + '.db'), { readOnly: true });
  try {
    const meta = Object.fromEntries(d.prepare('SELECT key,value FROM meta').all().map(r => [r.key, r.value]));
    const count = t => d.prepare('SELECT COUNT(*) AS c FROM ' + t).get().c;
    const y = d.prepare('SELECT MIN(year) AS a, MAX(year) AS b FROM events').get();
    return {
      id,
      name: meta.world_name || id,
      altname: meta.altname || null,
      format: meta.format || 'base',
      enriched: meta.enriched === '1' || (meta.format || '') === 'legends_plus',
      mapSize: meta.map_size || null,
      file: meta.source_file || '',
      importedAt: meta.imported_at || '',
      yearMin: y.a, yearMax: y.b,
      figures: count('figures'), events: count('events'), sites: count('sites'),
      civs: count('entities'), regions: count('regions'),
      artifacts: count('artifacts'), collections: count('event_collections'),
    };
  } finally { d.close(); }
}

function listWorlds() {
  return fs.readdirSync(WORLD_DIR)
    .filter(f => f.endsWith('.db'))
    .map(f => f.slice(0, -3))
    .sort()
    .map(id => {
      try { return worldInfo(id); }
      catch (e) { return { id, name: id, error: String(e.message) }; }
    });
}

const q = (sql, ...args) => db.prepare(sql).all(...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

// ---- in-language surname search expansion ----
// Figure surnames are stored as the ENGLISH translation of two-word compounds
// in the figure's civilization language (dwarven/elven/goblin/human), so the
// top-bar search can also accept the in-language words: reverse-map
// translations (accent-folded, all four languages) to English word keys, then
// to surface forms used as extra LIKE patterns on the figures query.
// Dictionary: tools/langdict-data.js (generated by tools/gen_lang_dict.js).
let sdIndex = null;
function sdInit() {
  if (sdIndex) return sdIndex;
  const { words } = require('./tools/langdict-data');
  const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const rev = new Map();
  words.forEach((w, i) => {
    for (const code of ['d', 'h', 'e', 'g']) {
      const t = w.t[code];
      if (!t) continue;
      const k = fold(t);
      const e = rev.get(k);
      if (e) e.push(i); else rev.set(k, [i]);
    }
  });
  sdIndex = { words, rev, fold };
  return sdIndex;
}

function formsOf(words, idxs) {
  const out = [];
  for (const i of idxs) for (const [f] of words[i].f) if (!out.includes(f)) out.push(f);
  return out.slice(0, 4);
}

// Query -> expansion components: an array of surface-form lists. One
// component becomes OR'd LIKE patterns; several are AND'd across components
// (fused or space-separated compounds). null when any token isn't an
// in-language word.
function sdPatterns(raw) {
  const { words, rev, fold } = sdInit();
  const comps = [];
  for (const tk of raw.split(/\s+/).filter(Boolean)) {
    const qf = fold(tk);
    if (qf.length < 2) return null;
    if (rev.has(qf)) { comps.push(formsOf(words, rev.get(qf))); continue; }
    // fused compound: two in-language words back to back
    let hit = null;
    for (let i = 1; i < qf.length; i++) {
      const a = rev.get(qf.slice(0, i)), b = rev.get(qf.slice(i));
      if (a && b) { hit = [formsOf(words, a), formsOf(words, b)]; break; }
    }
    if (!hit) return null;
    comps.push(...hit);
  }
  return comps.length && comps.every(c => c.length) ? comps : null;
}

// Extra figure rows matching the in-language expansion, deduped against the
// rows the plain English LIKE already returned.
function sdFigureQuery(raw, exclude) {
  const comps = sdPatterns(raw);
  if (!comps) return [];
  const conds = comps.map(forms =>
    '(' + forms.map(() => `name LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
  const args = comps.flat().map(f => '%' + f.replace(/[\\%_]/g, '\\$&') + '%');
  const seen = new Set(exclude.map(r => r.id));
  return q(`SELECT id,name FROM figures WHERE ${conds.join(' AND ')} LIMIT 24`, ...args)
    .filter(r => !seen.has(r.id)).slice(0, 12);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

// --------------------------------------------------------------------------
// shared projections
// --------------------------------------------------------------------------

const figBrief = `SELECT id,name,race,race_display AS raceDisplay,sex,
  birth_year AS birthYear,death_year AS deathYear,associated_type AS associatedType,
  civilized FROM figures`;

function figName(id) {
  const r = one('SELECT name,race_display AS raceDisplay FROM figures WHERE id=?', id);
  if (!r) return null;
  return r.name || `Unnamed ${r.raceDisplay || 'figure'} #${id}`;
}

function resolveLinks(rows) {
  for (const r of rows) {
    const id = r.figureId ?? r.targetId ?? r.figure_id ?? r.target_id;
    r.figure = figName(id);
  }
  return rows;
}

function entityName(id) {
  const r = one('SELECT name,race_display AS raceDisplay FROM entities WHERE id=?', id);
  if (!r) return null;
  return r.name || `${(r.raceDisplay || 'civilization').toLowerCase()} civilization #${id}`;
}

function siteBrief(id) {
  return one(`SELECT id,type,name,x,y FROM sites WHERE id=?`, id);
}

// event actor map for a list of events
function withActors(events) {
  if (!events.length) return events;
  const ids = events.map(e => e.id);
  const marks = ids.map(() => '?').join(',');
  const links = q(`SELECT el.event_id AS eventId, el.figure_id AS figureId, el.role,
      f.name AS name FROM event_links el JOIN figures f ON f.id=el.figure_id
      WHERE el.event_id IN (${marks})`, ...ids);
  const civs = q(`SELECT ecl.event_id AS eventId, ecl.entity_id AS entityId, ecl.role,
      e.name AS name FROM event_civ_links ecl JOIN entities e ON e.id=ecl.entity_id
      WHERE ecl.event_id IN (${marks})`, ...ids);
  const byEv = new Map(), byCiv = new Map();
  for (const l of links) {
    if (!byEv.has(l.eventId)) byEv.set(l.eventId, []);
    byEv.get(l.eventId).push(l);
  }
  for (const l of civs) {
    if (!byCiv.has(l.eventId)) byCiv.set(l.eventId, []);
    byCiv.get(l.eventId).push(l);
  }
  for (const e of events) {
    e.actors = byEv.get(e.id) || [];
    e.civLinks = byCiv.get(e.id) || [];
    if (e.siteId != null) e.site = siteBrief(e.siteId);
    if (e.subregionId != null) {
      const rg = one('SELECT id,name,type FROM regions WHERE id=?', e.subregionId);
      if (rg) e.region = rg;
    }
  }
  return events;
}

const evCols = `SELECT id,year,seconds72 AS seconds72,type,subtype,
  site_id AS siteId,subregion_id AS subregionId,x,y,raw FROM events`;

const evColsE = `ev.id,ev.year,ev.seconds72,ev.type,ev.subtype,
  ev.site_id AS siteId,ev.subregion_id AS subregionId,ev.x,ev.y,ev.raw`;

// --------------------------------------------------------------------------
// endpoints
// --------------------------------------------------------------------------

const routes = {

  'GET /api/worlds': () => ({ worlds: listWorlds() }),

  'GET /api/world': () => {
    const meta = Object.fromEntries(q('SELECT key,value FROM meta').map(r => [r.key, r.value]));
    const counts = {};
    for (const t of ['figures','sites','regions','entities','events','event_collections',
                     'artifacts','written_contents','forms','underground_regions',
                     'world_tiles','peaks','rivers','constructions','identities',
                     'event_relationships','site_populations'])
      counts[t] = one(`SELECT COUNT(*) AS c FROM ${t}`).c;
    const topKills = q(`SELECT sid AS id, f.name AS name, f.race_display AS raceDisplay,
        COUNT(*) AS kills
      FROM (SELECT COALESCE(CAST(json_extract(raw,'$.slayer_hfid') AS INTEGER),
                            CAST(json_extract(raw,'$.slayer_hf') AS INTEGER)) AS sid
            FROM events WHERE type IN ('hf died','hist_figure_died')) k
      JOIN figures f ON f.id=k.sid WHERE k.sid>=0
      GROUP BY k.sid ORDER BY kills DESC LIMIT 8`);
    return {
      meta, counts, topKills,
      expanded: counts.world_tiles > 0,
      eras: q('SELECT name,startYear FROM (SELECT name,start_year AS startYear FROM eras) ORDER BY startYear'),
      races: q(`SELECT race, race_display AS raceDisplay, COUNT(*) AS count
                FROM figures GROUP BY race ORDER BY count DESC`),
      yearMin: one('SELECT MIN(year) AS m FROM events').m,
      yearMax: one('SELECT MAX(year) AS m FROM events').m,
      living: one('SELECT COUNT(*) AS c FROM figures WHERE death_year IS NULL').c,
      dead: one('SELECT COUNT(*) AS c FROM figures WHERE death_year IS NOT NULL').c,
    };
  },

  'GET /api/map': () => {
    const legacy = q('SELECT x,y,region_id AS regionId,votes FROM map_tiles');
    const wt = q(`SELECT x,y,biome,elev,evil,savage,peak,volc,river,region_id AS regionId
                  FROM world_tiles`);
    const out = {
      tiles: legacy,
      regions: q(`SELECT r.id,r.name,r.type,rs.cx,rs.cy,rs.events
                  FROM regions r LEFT JOIN region_stats rs ON rs.region_id=r.id`),
      sites: q('SELECT id,type,name,x,y FROM sites'),
      underground: q('SELECT id,type,depth FROM underground_regions'),
    };
    if (wt.length) {
      out.compact = true;
      out.worldTiles = wt.map(t => [t.x, t.y, t.biome, t.elev, t.evil,
                                      t.savage, t.regionId, t.peak, t.volc, t.river]);
      const ms = one(`SELECT value FROM meta WHERE key='map_size'`);
      if (ms) { const [w, h] = ms.value.split('x'); out.size = { w: +w, h: +h }; }
      else {
        const b = one(`SELECT MAX(x)+1 AS w, MAX(y)+1 AS h FROM world_tiles`);
        out.size = { w: b.w, h: b.h };
      }
      out.rivers = q('SELECT id,name,path,end_x AS endX,end_y AS endY FROM rivers')
        .map(r => ({ ...r, pts: JSON.parse(r.path) }));
      out.peaks = q('SELECT id,name,x,y,height FROM peaks');
      out.constructions = q('SELECT id,name,type,x,y FROM constructions');
      out.landmasses = q('SELECT * FROM landmasses');
    }
    return out;
  },

  'GET /api/regions': (p, url) => {
    const SORTS = {
      name: 'r.name COLLATE NOCASE',
      type: 'r.type COLLATE NOCASE',
      events: 'events',
      sites: 'sites',
    };
    const sortKey = SORTS[url.searchParams.get('sort')] || null;
    const dir = url.searchParams.get('dir') === 'desc' ? 'DESC' : 'ASC';
    const order = sortKey
      ? `ORDER BY ${sortKey} IS NULL, ${sortKey} ${dir}, r.id ${dir}`
      : 'ORDER BY events DESC, r.evilness DESC';
    return q(`
    SELECT r.id,r.name,r.type,r.evilness,rs.cx,rs.cy,COALESCE(rs.events,0) AS events,
      (SELECT COUNT(*) FROM sites s JOIN map_tiles t ON t.x=s.x AND t.y=s.y
        WHERE t.region_id=r.id) AS sites,
      (SELECT COUNT(*) FROM region_tiles rt WHERE rt.region_id=r.id) AS tiles
    FROM regions r LEFT JOIN region_stats rs ON rs.region_id=r.id
    ${order}`);
  },

  'GET /api/regions/:id': (p) => {
    const region = one('SELECT id,name,type,evilness FROM regions WHERE id=?', p.id);
    if (!region) return [404, { error: 'region not found' }];
    const stats = one('SELECT cx,cy,events FROM region_stats WHERE region_id=?', p.id);
    // sites whose tile votes to this region
    const sites = q(`SELECT s.id,s.type,s.name,s.x,s.y FROM sites s
      JOIN map_tiles t ON t.x=s.x AND t.y=s.y WHERE t.region_id=?`, p.id);
    // fallback: sites mentioned in this region's events
    const evSites = q(`SELECT DISTINCT s.id,s.type,s.name,s.x,s.y FROM events e
      JOIN sites s ON s.id=e.site_id WHERE e.subregion_id=?`, p.id);
    const seen = new Set(sites.map(s => s.id));
    for (const s of evSites) if (!seen.has(s.id)) sites.push(s);
    const events = withActors(q(`${evCols} WHERE subregion_id=? ORDER BY COALESCE(year,id),seconds72,id`, p.id));
    const collections = q(`SELECT id,name,type,start_year AS startYear,end_year AS endYear
      FROM event_collections WHERE subregion_id=? ORDER BY start_year`, p.id);
    const figures = resolveLinks(q(`
      SELECT l.figure_id, l.link_type, f.name, f.race_display AS raceDisplay,
             f.birth_year AS birthYear, f.death_year AS deathYear
      FROM (SELECT DISTINCT el.figure_id,'actor' AS link_type FROM events e
            JOIN event_links el ON el.event_id=e.id WHERE e.subregion_id=?) l
      JOIN figures f ON f.id=l.figure_id
      ORDER BY f.name LIMIT 200`));
    // expanded biome data
    const biome = q(`SELECT b.biome, COUNT(*) AS n FROM region_tiles t
      JOIN world_tiles b ON b.x=t.x AND b.y=t.y
      WHERE t.region_id=? GROUP BY b.biome ORDER BY n DESC LIMIT 8`, p.id);
    const inPoly = (table) => q(
      `SELECT pk.* FROM ${table} pk JOIN region_tiles t ON t.x=pk.x AND t.y=pk.y
       WHERE t.region_id=?`, p.id);
    const elev = one(`SELECT MIN(b.elev) AS mn, MAX(b.elev) AS mx, AVG(b.elev) AS av,
        AVG(b.evil) AS evil, AVG(b.savage) AS savage
      FROM region_tiles t JOIN world_tiles b ON b.x=t.x AND b.y=t.y
      WHERE t.region_id=?`, p.id);
    return { region, stats, sites, events, collections, figures,
             biome, peaks: inPoly('peaks'), constructions: inPoly('constructions'),
             elev, tiles: one('SELECT COUNT(*) AS c FROM region_tiles WHERE region_id=?', p.id).c };
  },

  'GET /api/entities': (p, url) => {
    const SORTS = {
      name: 'e.name COLLATE NOCASE',
      people: 'COALESCE(e.race_display, e.race) COLLATE NOCASE',
      population: 'e.population',
      involvements: 'involvements',
    };
    const sortKey = SORTS[url.searchParams.get('sort')] || null;
    const dir = url.searchParams.get('dir') === 'desc' ? 'DESC' : 'ASC';
    const order = sortKey
      ? `ORDER BY ${sortKey} IS NULL, ${sortKey} ${dir}, e.id ${dir}`
      : 'ORDER BY population DESC, e.id';
    return q(`
    SELECT e.id,e.name,e.race,e.race_display AS raceDisplay,e.population,
      (SELECT COUNT(*) FROM event_collections c
        JOIN collection_civs cc ON cc.collection_id=c.id WHERE cc.entity_id=e.id) AS involvements
    FROM entities e ${order}`);
  },

  'GET /api/entities/:id': (p) => {
    const ent = one('SELECT id,name,race,race_display AS raceDisplay,population FROM entities WHERE id=?', p.id);
    if (!ent) return [404, { error: 'entity not found' }];
    const members = q(`
      SELECT f.id,f.name,f.race_display AS raceDisplay,f.sex,f.birth_year AS birthYear,
             f.death_year AS deathYear,l.link_type AS linkType
      FROM figure_entity_links l JOIN figures f ON f.id=l.figure_id
      WHERE l.entity_id=? ORDER BY f.death_year IS NOT NULL, f.birth_year LIMIT 400`, p.id);
    const leaders = q(`
      SELECT fp.figure_id AS figureId,f.name,fp.position_profile_id AS positionId,
             fp.start_year AS startYear,fp.end_year AS endYear,fp.former
      FROM figure_positions fp JOIN figures f ON f.id=fp.figure_id
      WHERE fp.entity_id=? ORDER BY fp.start_year`, p.id);
    const sites = q(`SELECT DISTINCT s.id,s.type,s.name,s.x,s.y FROM events ev
      JOIN sites s ON s.id=ev.site_id
      JOIN event_civ_links cl ON cl.event_id=ev.id AND cl.entity_id=?`, p.id);
    const wars = q(`SELECT c.id,c.name,c.type,c.start_year AS startYear,c.end_year AS endYear,
        (SELECT GROUP_CONCAT(cc.role||': '||e2.name, ' | ') FROM collection_civs cc
           JOIN entities e2 ON e2.id=cc.entity_id WHERE cc.collection_id=c.id) AS parties
      FROM event_collections c JOIN collection_civs cc ON cc.collection_id=c.id
      WHERE cc.entity_id=? AND c.type IN ('war','battle','site conquered','persecution','beast attack')
      ORDER BY c.start_year LIMIT 100`, p.id);
    const events = withActors(q(`SELECT DISTINCT ${evColsE} FROM events ev
      JOIN event_civ_links cl ON cl.event_id=ev.id WHERE cl.entity_id=?
      ORDER BY COALESCE(ev.year,ev.id),ev.seconds72,ev.id LIMIT 400`, p.id));
    const deities = resolveLinks(q(`
      SELECT l.figure_id, l.link_type, f.name, f.race_display AS raceDisplay
      FROM figure_entity_links l JOIN figures f ON f.id=l.figure_id
      WHERE l.entity_id=? AND l.link_type='deity'`, p.id));
    // expanded: positions, holders, hierarchy, worship, occasions
    const positions = q(`SELECT position_id AS positionId,name,name_male AS nameMale,
        name_female AS nameFemale FROM entity_positions WHERE entity_id=?`, p.id);
    const holders = resolveLinks(q(`
      SELECT a.histfig AS figureId, a.position_id AS positionId,
        COALESCE(p.name, CASE WHEN f.sex='F' THEN p.name_female ELSE p.name_male END) AS title,
        f.race_display AS raceDisplay
      FROM entity_position_assignments a JOIN figures f ON f.id=a.histfig
      LEFT JOIN entity_positions p ON p.entity_id=a.entity_id AND p.position_id=a.position_id
      WHERE a.entity_id=? ORDER BY a.position_id LIMIT 400`, p.id));
    const children = q(`SELECT c.id,c.race_display AS raceDisplay,c.population
      FROM entity_children ec JOIN entities c ON c.id=ec.child_id WHERE ec.parent_id=?`, p.id);
    const parent = one(`SELECT c.id,c.race_display AS raceDisplay
      FROM entity_children ec JOIN entities c ON c.id=ec.parent_id WHERE ec.child_id=?`, p.id);
    const worship = resolveLinks(q(`
      SELECT hfid AS figureId FROM entity_worship WHERE entity_id=?`, p.id));
    const occasions = q(`SELECT id,name,events FROM entity_occasions WHERE entity_id=?`, p.id);
    const popBreak = q(`SELECT race,population FROM entity_populations WHERE entity_id=?`, p.id);
    let memberRows = members;
    if (!memberRows.length) {
      memberRows = q(`SELECT DISTINCT f.id,f.name,f.race_display AS raceDisplay,f.sex,
          f.birth_year AS birthYear,f.death_year AS deathYear,'member' AS linkType
        FROM events ev JOIN event_civ_links cl ON cl.event_id=ev.id
        JOIN event_links el ON el.event_id=ev.id JOIN figures f ON f.id=el.figure_id
        WHERE cl.entity_id=? AND ev.type='add_hf_entity_link'
        ORDER BY f.birth_year LIMIT 400`, p.id);
    }
    return { entity: ent, members: memberRows, leaders, sites, wars, events, deities,
             positions, holders, children, parent, worship, occasions, popBreak };
  },

  'GET /api/figures': (p, url) => {
    const where = [];
    const args = [];
    if (url.searchParams.get('race')) { where.push('f.race=?'); args.push(url.searchParams.get('race')); }
    if (url.searchParams.get('civilized') === '1') where.push('f.civilized=1');
    if (url.searchParams.get('civilized') === '0') where.push('f.civilized=0');
    if (url.searchParams.get('alive') === '1') where.push('f.death_year IS NULL');
    if (url.searchParams.get('dead') === '1') where.push('f.death_year IS NOT NULL');
    const s = url.searchParams.get('q');
    if (s) { where.push(`f.name LIKE ? ESCAPE '\\'`); args.push('%' + s.replace(/[\\%_]/g, '\\$&') + '%'); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '200', 10), 1000);
    const offset = parseInt(url.searchParams.get('offset') || '0', 10);
    // whitelisted sort columns: unknown/null values sink to the bottom, id breaks ties
    const SORTS = {
      name: 'f.name COLLATE NOCASE',
      people: 'f.race_display COLLATE NOCASE',
      role: 'f.associated_type COLLATE NOCASE',
      born: 'f.birth_year',
      died: 'f.death_year',
    };
    const sortKey = SORTS[url.searchParams.get('sort')] || null;
    const dir = url.searchParams.get('dir') === 'desc' ? 'DESC' : 'ASC';
    const order = sortKey
      ? `ORDER BY ${sortKey} IS NULL, ${sortKey} ${dir}, f.id ${dir}`
      : 'ORDER BY f.birth_year, f.id';
    const total = one(`SELECT COUNT(*) AS c FROM figures f ${w}`, ...args).c;
    const rows = q(`${figBrief} f ${w} ${order} LIMIT ? OFFSET ?`, ...args, limit, offset);
    return { total, figures: rows };
  },

  'GET /api/figures/:id': (p) => {
    const f = one(`SELECT id,name,race,race_display AS raceDisplay,caste,sex,
      associated_type AS associatedType,birth_year AS birthYear,birth_seconds72 AS birthSeconds72,
      death_year AS deathYear,death_seconds72 AS deathSeconds72,appeared,civilized,raw
      FROM figures WHERE id=?`, p.id);
    if (!f) return [404, { error: 'figure not found' }];
    if (!f.name) f.name = `Unnamed ${f.raceDisplay || 'figure'} #${f.id}`;
    const family = resolveLinks(q(`
      SELECT fl.target_id AS figureId, fl.link_type AS linkType,
             f.name, f.race_display AS raceDisplay, f.sex,
             f.birth_year AS birthYear, f.death_year AS deathYear, f.civilized
      FROM figure_links fl JOIN figures f ON f.id=fl.target_id
      WHERE fl.figure_id=? ORDER BY fl.link_type`, p.id));
    const children = resolveLinks(q(`
      SELECT cid AS figureId, 'child' AS linkType,
             f.name, f.race_display AS raceDisplay, f.sex,
             f.birth_year AS birthYear, f.death_year AS deathYear, f.civilized
      FROM (
        SELECT target_id AS cid FROM figure_links
          WHERE figure_id=? AND link_type='child'
        UNION
        SELECT figure_id AS cid FROM figure_links
          WHERE target_id=? AND link_type IN ('mother','father')
      ) JOIN figures f ON f.id=cid`, p.id, p.id));
    const civs = q(`SELECT l.entity_id AS entityId, e.name, l.link_type AS linkType,
        e.race_display AS raceDisplay FROM figure_entity_links l
      JOIN entities e ON e.id=l.entity_id WHERE l.figure_id=?`, p.id);
    const sites = q(`SELECT l.site_id AS siteId, s.name, s.type, s.x, s.y, l.link_type AS linkType
      FROM figure_site_links l JOIN sites s ON s.id=l.site_id WHERE l.figure_id=?`, p.id);
    const skills = q(`SELECT skill,total_ip AS totalIp FROM figure_skills
      WHERE figure_id=? ORDER BY total_ip DESC`, p.id);
    const positions = q(`SELECT fp.entity_id AS entityId, e.name, position_profile_id AS positionId,
        start_year AS startYear, end_year AS endYear, former
      FROM figure_positions fp JOIN entities e ON e.id=fp.entity_id WHERE fp.figure_id=?`, p.id);
    const lifeline = withActors(q(`
      SELECT DISTINCT ${evColsE}
      FROM events ev JOIN event_links el ON el.event_id=ev.id
      WHERE el.figure_id=? ORDER BY ev.year, ev.seconds72`, p.id));
    const works = q(`SELECT id,title,form,style FROM written_contents WHERE author_hfid=?`, p.id);
    // artifacts: creator lives in raw json of artifact-created events
    const made = q(`SELECT DISTINCT a.id,a.name FROM events ev
      JOIN artifacts a ON a.id = CAST(COALESCE(json_extract(ev.raw,'$.artifact_id'),
                                                json_extract(ev.raw,'$.item_id')) AS INTEGER)
      WHERE ev.type IN ('artifact created','artifact_created')
        AND (CAST(json_extract(ev.raw,'$.hfid') AS INTEGER)=CAST(? AS INTEGER)
          OR CAST(json_extract(ev.raw,'$.creator_hfid') AS INTEGER)=CAST(? AS INTEGER))`,
      p.id, p.id);
    const owned = q(`SELECT DISTINCT a.id,a.name FROM events ev
      JOIN artifacts a ON a.id = CAST(COALESCE(json_extract(ev.raw,'$.item'),
                                                json_extract(ev.raw,'$.item_id')) AS INTEGER)
      WHERE ev.type='item stolen'
        AND (CAST(json_extract(ev.raw,'$.histfig') AS INTEGER)=CAST(? AS INTEGER)
          OR ev.raw LIKE '%"hfid":"' || ? || '"%')`,
      p.id, p.id);
    const kills = q(`SELECT id,year,type,
        COALESCE(json_extract(raw,'$.hfid'), json_extract(raw,'$.victim_hf')) AS victimId,
        COALESCE(json_extract(raw,'$.cause'), json_extract(raw,'$.death_cause')) AS cause
      FROM events WHERE type IN ('hf died','hist_figure_died')
        AND CAST(COALESCE(json_extract(raw,'$.slayer_hfid'),
                          json_extract(raw,'$.slayer_hf')) AS INTEGER)=CAST(? AS INTEGER)`, p.id);
    for (const k of kills) k.victim = figName(Number(k.victimId));
    const death = q(`SELECT id,year,raw FROM events WHERE type IN ('hf died','hist_figure_died')
      AND CAST(COALESCE(json_extract(raw,'$.hfid'), json_extract(raw,'$.victim_hf')) AS INTEGER)=CAST(? AS INTEGER)`, p.id);
    const wounds = q(`SELECT id,year,type,
        json_extract(raw,'$.woundee') AS targetId,
        json_extract(raw,'$.injury_type') AS injury
      FROM events WHERE type='hist_figure_wounded'
        AND CAST(json_extract(raw,'$.wounder') AS INTEGER)=CAST(? AS INTEGER)`, p.id);
    for (const w of wounds) w.target = figName(Number(w.targetId));
    // expanded: identities, named-person relationships, held offices
    const identities = q(`SELECT id,name,entity_id AS entityId,birth_year AS birthYear
      FROM identities WHERE hfid=? ORDER BY id`, p.id);
    if (!f.name && identities.length) f.name = identities[identities.length - 1].name;
    const relations = q(`SELECT er.relationship AS relationship,
        er.source_hf AS sourceId, er.target_hf AS targetId,
        s.name AS sourceName, t.name AS targetName, er.year
      FROM event_relationships er
      LEFT JOIN figures s ON s.id=er.source_hf LEFT JOIN figures t ON t.id=er.target_hf
      WHERE er.source_hf=? OR er.target_hf=? ORDER BY er.year LIMIT 300`, p.id, p.id);
    for (const r of relations) {
      if (!r.sourceName) r.sourceName = figName(r.sourceId);
      if (!r.targetName) r.targetName = figName(r.targetId);
    }
    const offices = q(`SELECT pa.entity_id AS entityId, pa.position_id AS positionId,
        COALESCE(p.name, CASE WHEN f.sex='F' THEN p.name_female ELSE p.name_male END) AS title,
        e.race_display AS raceDisplay
      FROM entity_position_assignments pa JOIN entities e ON e.id=pa.entity_id
      LEFT JOIN entity_positions p ON p.entity_id=pa.entity_id AND p.position_id=pa.position_id
      LEFT JOIN figures f ON f.id=pa.histfig WHERE pa.histfig=?`, p.id);
    let identity = null;
    try { identity = JSON.parse(f.raw); } catch { /* keep raw */ }
    delete f.raw;
    return { figure: f, family, children, civs, sites, skills, positions,
             lifeline, works, made, kills, deathEvents: death, parsed: !!identity,
             identities, relations, wounds, offices };
  },

  'GET /api/figures/:id/tree': (p, url) => {
    const focus = Number(p.id);
    const nodes = new Map();
    const edges = [];
    // generation depth is client-requestable; 99 = the whole connected
    // family. A node budget keeps pathological families from freezing the
    // browser; the response reports the true family size so truncation is
    // never silent.
    const maxGen = Math.min(Math.max(parseInt(url.searchParams.get('gens') || '99', 10) || 99, 1), 40);
    const NODE_BUDGET = 30000;
    function addNode(id) {
      if (nodes.has(id)) return nodes.get(id);
      const f = one(`SELECT id,name,race_display AS raceDisplay,sex,birth_year AS birthYear,
        death_year AS deathYear,civilized,associated_type AS associatedType FROM figures WHERE id=?`, id);
      if (!f) return null;
      nodes.set(id, f);
      return f;
    }
    function spouses(id) {
      return q(`SELECT DISTINCT figure_id AS a, target_id AS b FROM figure_links
        WHERE (figure_id=? OR target_id=?) AND
              (link_type LIKE '%spouse%' OR link_type='lover')`, id, id);
    }
    addNode(focus);
    // parents of X: X's mother/father links, plus X recorded as child on a parent
    const parentsOf = id => q(`SELECT target_id AS pid, link_type AS lt FROM figure_links
        WHERE figure_id=? AND link_type IN ('mother','father')
        UNION SELECT figure_id AS pid, 'child' AS lt FROM figure_links
        WHERE target_id=? AND link_type='child'`, id, id);
    const childrenOf = id => q(`SELECT target_id AS cid FROM figure_links
        WHERE figure_id=? AND link_type='child'
        UNION SELECT figure_id AS cid FROM figure_links
        WHERE target_id=? AND link_type IN ('mother','father')`, id, id);
    // ancestors upward
    let frontier = [focus];
    const genOf = new Map([[focus, 0]]);
    for (let gen = 0; gen < maxGen && frontier.length && nodes.size <= NODE_BUDGET; gen++) {
      const next = [];
      for (const id of frontier) {
        for (const r of parentsOf(id)) {
          if (addNode(r.pid)) {
            edges.push({ from: r.pid, to: id, rel: r.lt === 'child' ? 'child' : r.lt });
            if (!genOf.has(r.pid)) { genOf.set(r.pid, gen + 1); next.push(r.pid); }
          }
        }
      }
      frontier = next;
    }
    // descendants downward
    frontier = [focus];
    const downGen = new Map([[focus, 0]]);
    for (let gen = 0; gen < maxGen && frontier.length && nodes.size <= NODE_BUDGET; gen++) {
      const next = [];
      for (const id of frontier) {
        for (const r of childrenOf(id)) {
          if (addNode(r.cid)) {
            edges.push({ from: id, to: r.cid, rel: 'child' });
            if (!downGen.has(r.cid)) { downGen.set(r.cid, gen + 1); next.push(r.cid); }
          }
        }
      }
      frontier = next;
    }
    // spouses/partners of every included node
    const partners = new Set();
    for (const id of [...nodes.keys()]) {
      for (const r of spouses(id)) {
        const other = r.a === id ? r.b : r.a;
        if (addNode(other)) {
          partners.add(other);
          if (!genOf.has(other)) {
            genOf.set(other, genOf.get(id));
            downGen.set(other, downGen.get(id));
          }
        }
      }
    }
    // include parents of included descendants so sibling trees connect
    for (const id of [...nodes.keys()]) {
      if (id === focus) continue;
      for (const r of parentsOf(id)) {
        if (addNode(r.pid)) edges.push({ from: r.pid, to: id, rel: r.lt === 'child' ? 'child' : r.lt });
      }
    }
    const seenEdge = new Set();
    const uniqEdges = [];
    for (const e of edges) {
      const k = `${e.from}-${e.to}-${e.rel}`;
      if (!seenEdge.has(k)) { seenEdge.add(k); uniqEdges.push(e); }
    }
    // spouse edges between included nodes
    const spouseEdges = [];
    for (const id of nodes.keys()) {
      for (const r of spouses(id)) {
        if (nodes.has(r.a) && nodes.has(r.b)) {
          const k = Math.min(r.a, r.b) + '-' + Math.max(r.a, r.b);
          if (!spouseEdges.some(s => s.key === k)) spouseEdges.push({ key: k, a: Math.min(r.a, r.b), b: Math.max(r.a, r.b) });
        }
      }
    }
    // unrestricted connected-family size so the UI can surface truncation
    let familyTotal = nodes.size;
    {
      const par = new Map(), chi = new Map(), spo = new Map();
      const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
      for (const r of q('SELECT figure_id, target_id, link_type FROM figure_links')) {
        if (r.link_type === 'mother' || r.link_type === 'father') add(par, r.figure_id, r.target_id);
        if (r.link_type === 'child') { add(chi, r.figure_id, r.target_id); add(par, r.target_id, r.figure_id); }
        if (r.link_type.includes('spouse') || r.link_type === 'lover') { add(spo, r.figure_id, r.target_id); add(spo, r.target_id, r.figure_id); }
      }
      const seen = new Set([focus]);
      let up = [focus], down = [focus];
      for (let g = 0; g < 40 && (up.length || down.length); g++) {
        const nu = [], nd = [];
        for (const x of up) for (const pid of par.get(x) || []) if (!seen.has(pid)) { seen.add(pid); nu.push(pid); }
        for (const x of down) for (const cid of chi.get(x) || []) if (!seen.has(cid)) { seen.add(cid); nd.push(cid); }
        up = nu; down = nd;
      }
      for (const x of [...seen]) for (const s of spo.get(x) || []) if (!seen.has(s)) seen.add(s);
      familyTotal = seen.size;
    }
    return { focus, nodes: [...nodes.values()], edges: uniqEdges, spouseEdges, partners: [...partners],
             family: { total: familyTotal, gens: maxGen, shown: nodes.size } };
  },
  'GET /api/sites': (p, url) => {
    const SORTS = {
      name: ['s.name COLLATE NOCASE'],
      type: ['s.type COLLATE NOCASE'],
      owner: ['s.owner_name COLLATE NOCASE'],
      people: ['civName COLLATE NOCASE'],
      tile: ['s.x', 's.y'],
      events: ['events'],
    };
    const cols = SORTS[url.searchParams.get('sort')] || null;
    const dir = url.searchParams.get('dir') === 'desc' ? 'DESC' : 'ASC';
    const order = cols
      ? 'ORDER BY ' + cols.map(c => `${c} IS NULL, ${c} ${dir}`).join(', ') + `, s.id ${dir}`
      : 'ORDER BY events DESC, s.id';
    return q(`
    SELECT s.id,s.type,s.name,s.x,s.y,s.subname,s.owner_name AS ownerName,
      s.civ_id AS civId,
      (SELECT COALESCE(e.name, LOWER(COALESCE(e.race_display,e.race))||' civilization #'||e.id)
        FROM entities e WHERE e.id=s.civ_id) AS civName,
      (SELECT COUNT(*) FROM events e WHERE e.site_id=s.id) AS events,
      (SELECT t.region_id FROM map_tiles t WHERE t.x=s.x AND t.y=s.y) AS regionId,
      (SELECT t.region_id FROM world_tiles t WHERE t.x=s.x AND t.y=s.y) AS worldRegionId
    FROM sites s ${order}`);
  },

  'GET /api/sites/:id': (p) => {
    const site = one(`SELECT id,type,name,x,y,rect,civ_id AS civId,owner_id AS ownerId,
      subname,owner_name AS ownerName,parent_civ_name AS parentCivName,structures
      FROM sites WHERE id=?`, p.id);
    if (!site) return [404, { error: 'site not found' }];
    if (site.structures) { try { site.structures = JSON.parse(site.structures); } catch { site.structures = []; } }
    if (site.civId != null) site.civLabel = entityName(site.civId);
    site.populations = q('SELECT race,n FROM site_populations WHERE site_id=?', p.id);
    site.members = resolveLinks(q(`
      SELECT DISTINCT el.figure_id AS figureId FROM events ev
      JOIN event_links el ON el.event_id=ev.id
      WHERE ev.site_id=? AND ev.type='add_hf_site_link' LIMIT 300`, p.id));
    const occupants = resolveLinks(q(`
      SELECT l.figure_id, l.link_type, f.name, f.race_display AS raceDisplay,
             f.birth_year AS birthYear, f.death_year AS deathYear
      FROM figure_site_links l JOIN figures f ON f.id=l.figure_id WHERE l.site_id=?`, p.id));
    const events = withActors(q(`${evCols} WHERE site_id=? ORDER BY COALESCE(year,id),seconds72,id`, p.id));
    const region = one(`SELECT t.region_id AS regionId, r.name, r.type FROM map_tiles t
      JOIN regions r ON r.id=t.region_id WHERE t.x=? AND t.y=?`, site.x, site.y);
    const wr = one(`SELECT region_id AS regionId, r.name, r.type FROM world_tiles t
      JOIN regions r ON r.id=t.region_id WHERE t.x=? AND t.y=?`, site.x, site.y);
    if (!region && wr) site.region = wr;
    const collections = q(`SELECT id,name,type,start_year AS startYear,end_year AS endYear
      FROM event_collections WHERE site_id=? ORDER BY start_year`, p.id);
    const artifacts = q('SELECT id,name FROM artifacts WHERE site_id=?', p.id);
    return { site, occupants, events, region, collections, artifacts };
  },

  'GET /api/events': (p, url) => {
    const where = ['1=1'];
    const args = [];
    if (url.searchParams.get('year')) { where.push('e.year=?'); args.push(+url.searchParams.get('year')); }
    if (url.searchParams.get('type')) { where.push('e.type=?'); args.push(url.searchParams.get('type')); }
    if (url.searchParams.get('figure')) {
      where.push('e.id IN (SELECT event_id FROM event_links WHERE figure_id=?)');
      args.push(+url.searchParams.get('figure'));
    }
    if (url.searchParams.get('entity')) {
      where.push('e.id IN (SELECT event_id FROM event_civ_links WHERE entity_id=?)');
      args.push(+url.searchParams.get('entity'));
    }
    if (url.searchParams.get('site')) { where.push('e.site_id=?'); args.push(+url.searchParams.get('site')); }
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '150', 10), 500);
    const offset = parseInt(url.searchParams.get('offset') || '0', 10);
    const total = one(`SELECT COUNT(*) AS c FROM events e WHERE ${where.join(' AND ')}`, ...args).c;
    const rows = withActors(q(
      `SELECT DISTINCT e.id,e.year,e.seconds72,e.type,e.subtype,e.site_id AS siteId,
              e.subregion_id AS subregionId,e.x,e.y,e.raw FROM events e
       WHERE ${where.join(' AND ')} ORDER BY COALESCE(e.year,e.id),e.seconds72,e.id LIMIT ? OFFSET ?`,
      ...args, limit, offset));
    return { total, events: rows };
  },

  'GET /api/collections': (p, url) => {
    const where = ['1=1'];
    const args = [];
    if (url.searchParams.get('type')) { where.push('type=?'); args.push(url.searchParams.get('type')); }
    const rows = q(`SELECT id,name,type,start_year AS startYear,end_year AS endYear,
        site_id AS siteId,subregion_id AS subregionId,
        (SELECT COUNT(*) FROM collection_events ce WHERE ce.collection_id=c.id) AS eventCount
      FROM event_collections c WHERE ${where.join(' AND ')}
      ORDER BY start_year LIMIT 500`, ...args);
    return { collections: rows };
  },

  'GET /api/collections/:id': (p) => {
    const col = one(`SELECT id,name,type,start_year AS startYear,end_year AS endYear,
      site_id AS siteId,subregion_id AS subregionId,parent_id AS parentId,raw
      FROM event_collections WHERE id=?`, p.id);
    if (!col) return [404, { error: 'collection not found' }];
    const events = withActors(q(`${evCols} WHERE id IN (SELECT event_id FROM collection_events WHERE collection_id=?)
      ORDER BY COALESCE(year,id),seconds72,id`, p.id));
    const children = q(`SELECT c.id,c.name,c.type,c.start_year AS startYear,c.end_year AS endYear,
        (SELECT COUNT(*) FROM collection_events ce WHERE ce.collection_id=c.id) AS eventCount
      FROM collection_collections cc JOIN event_collections c ON c.id=cc.child_id
      WHERE cc.collection_id=?`, p.id);
    const civs = q(`SELECT cc.entity_id AS entityId, e.name, cc.role, e.race_display AS raceDisplay
      FROM collection_civs cc JOIN entities e ON e.id=cc.entity_id WHERE cc.collection_id=?`, p.id);
    const figures = resolveLinks(q(`SELECT cf.figure_id, cf.role, f.name, f.race_display AS raceDisplay
      FROM collection_figures cf JOIN figures f ON f.id=cf.figure_id WHERE cf.collection_id=?`, p.id));
    return { collection: col, events, children, civs, figures };
  },

  'GET /api/writings': () => ({
    works: q(`SELECT w.id,w.title,w.author_hfid AS authorId,f.name AS author,
        w.form,w.style,fo.name AS formName FROM written_contents w
      LEFT JOIN figures f ON f.id=w.author_hfid
      LEFT JOIN forms fo ON fo.id=w.form_id AND
        ((w.form='poem' AND fo.kind='poetic') OR (w.form='musical composition' AND fo.kind='musical') OR (w.form='dance' AND fo.kind='dance'))
      ORDER BY w.id`),
    forms: q('SELECT kind,id,name FROM forms ORDER BY kind,id'),
  }),

  'GET /api/artifacts': () => q('SELECT id,name,site_id AS siteId FROM artifacts ORDER BY id'),

  'GET /api/names': () => ({
    figures: q(`SELECT id, COALESCE(name, 'Unnamed '||COALESCE(race_display,race)||' #'||id) AS name
      FROM figures`),
    entities: q(`SELECT id, COALESCE(name, LOWER(COALESCE(race_display,race))||' civilization #'||id) AS name
      FROM entities`),
    sites: q('SELECT id,name FROM sites'),
    regions: q('SELECT id,name FROM regions'),
  }),

  'GET /api/chronicle': () => {
    const row = one(`SELECT text FROM chronicle WHERE key='world_history'`);
    return { text: row ? row.text : null };
  },

  'GET /api/search': (p, url) => {
    const raw = (url.searchParams.get('q') || '').trim();
    if (!raw) return { results: [] };
    // literal substring match — escape LIKE metacharacters (% _ \)
    const s = '%' + raw.replace(/[\\%_]/g, '\\$&') + '%';
    const out = [];
    const push = (kind, rows, label, idk = 'id') => {
      for (const r of rows)
        out.push(r.x == null || r.y == null
          ? { kind, id: r[idk], label: r[label] }
          : { kind, id: r[idk], label: r[label], x: r.x, y: r.y });
    };
    const figRows = q(`SELECT id,name FROM figures WHERE name LIKE ? ESCAPE '\\' LIMIT 12`, s);
    push('figure', figRows, 'name');
    // in-language (dwarven etc.) surname words: append matches the English
    // LIKE missed
    const sdRows = sdFigureQuery(raw, figRows);
    if (sdRows.length) push('figure', sdRows, 'name');
    push('figure', q(`SELECT f.id, 'Unnamed '||COALESCE(f.race_display,'figure')||' #'||f.id AS name
      FROM identities i JOIN figures f ON f.id=i.hfid
      WHERE i.name LIKE ? ESCAPE '\\' AND f.name IS NULL LIMIT 12`, s), 'name');
    push('site', q(`SELECT id,name,type FROM sites WHERE name LIKE ? ESCAPE '\\' LIMIT 8`, s), 'name');
    push('region', q(`SELECT id,name,type FROM regions WHERE name LIKE ? ESCAPE '\\' LIMIT 8`, s), 'name');
    push('civ', q(`SELECT id, COALESCE(name, LOWER(COALESCE(race_display,race))||' civilization #'||id) AS name
      FROM entities WHERE name LIKE ? ESCAPE '\\' OR LOWER(COALESCE(race_display,race)) LIKE ? ESCAPE '\\' LIMIT 8`, s, s), 'name');
    push('artifact', q(`SELECT id,name FROM artifacts WHERE name LIKE ? ESCAPE '\\' LIMIT 8`, s), 'name');
    push('peak', q(`SELECT id,name,x,y FROM peaks WHERE name LIKE ? ESCAPE '\\' LIMIT 6`, s), 'name');
    push('construction', q(`SELECT id,name,type,x,y FROM constructions WHERE name LIKE ? ESCAPE '\\' LIMIT 6`, s), 'name');
    push('collection', q(`SELECT id,name,type FROM event_collections WHERE name LIKE ? ESCAPE '\\' OR type LIKE ? ESCAPE '\\' LIMIT 12`, s, s), 'name');
    push('work', q(`SELECT id,title FROM written_contents WHERE title LIKE ? ESCAPE '\\' LIMIT 8`, s), 'title');
    return { results: out };
  },
};

// --------------------------------------------------------------------------
// dispatch
// --------------------------------------------------------------------------

function matchRoute(method, pathname) {
  for (const key of Object.keys(routes)) {
    const [m, pattern] = key.split(' ');
    if (m !== method) continue;
    const pp = pattern.split('/'), sp = pathname.split('/');
    if (pp.length !== sp.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) params[pp[i].slice(1)] = decodeURIComponent(sp[i]);
      else if (pp[i] !== sp[i]) { ok = false; break; }
    }
    if (ok) return { fn: routes[key], params };
  }
  return null;
}

function jsonOut(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
  res.end(JSON.stringify(obj));
}

function safeName(n) {
  return String(n || '').normalize('NFKD')
    .replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

async function handleUpload(req, res, url) {
  const original = url.searchParams.get('name') || 'world.xml';
  const name = safeName(original);
  if (!/\.xml$/i.test(name)) return jsonOut(res, 400, { error: 'only .xml legends files are accepted' });
  const base = safeName(name.replace(/\.xml$/i, '').replace(/-legends$/i, '')) || 'world';
  let id = base, n = 2;
  while (fs.existsSync(path.join(WORLD_DIR, id + '.db'))) id = `${base}-${n++}`;

  const tmpDir = path.join(WORLD_DIR, '.tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, id + '.xml');
  const MAX = 400 * 1024 * 1024;
  try {
    let size = 0;
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(tmp);
      req.on('data', c => { size += c.length; if (size > MAX) { req.destroy(); reject(new HttpError(413, 'file too large')); } });
      req.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      req.pipe(ws);
    });
    if (size < 100) throw new HttpError(400, 'file looks empty');
    const displayName = name.replace(/\.xml$/i, '').replace(/-legends$/i, '') || base;
    const dbPath = path.join(WORLD_DIR, id + '.db');
    await runImport(tmp, dbPath, displayName);
    // record the user's original filename, not the temp path
    const rw = new DatabaseSync(dbPath);
    rw.prepare('INSERT OR REPLACE INTO meta VALUES(\'source_file\', ?)').run(name);
    rw.close();
    jsonOut(res, 200, { world: worldInfo(id) });
  } catch (e) {
    jsonOut(res, e.status || 500, { error: String(e.message || e) });
  } finally {
    fs.promises.unlink(tmp).catch(() => {});
  }
}

async function handleCompanion(req, res, url, id) {
  const kind = url.searchParams.get('kind');
  if (!['plus', 'map', 'pops', 'history'].includes(kind))
    return jsonOut(res, 400, { error: 'kind must be plus|map|pops|history' });
  const dbPath = path.join(WORLD_DIR, id + '.db');
  if (!fs.existsSync(dbPath)) return jsonOut(res, 404, { error: 'world not found' });
  const ext = kind === 'map' ? '.csv' : kind === 'plus' ? '.xml' : '.txt';
  const tmp = path.join(WORLD_DIR, '.tmp', id + '.companion' + ext);
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  const MAX = 200 * 1024 * 1024;
  try {
    let size = 0;
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(tmp);
      req.on('data', c => { size += c.length; if (size > MAX) { req.destroy(); reject(new HttpError(413, 'file too large')); } });
      req.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      req.pipe(ws);
    });
    if (size < 10) throw new HttpError(400, 'file looks empty');
    handles.delete(id);
    await runCompanion(kind, dbPath, tmp);
    jsonOut(res, 200, { ok: true, kind });
  } catch (e) {
    jsonOut(res, e.status || 500, { error: String(e.message || e) });
  } finally {
    fs.promises.unlink(tmp).catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'POST' && url.pathname === '/api/upload') {
    await handleUpload(req, res, url);
    return;
  }
  const mComp = req.method === 'POST' && url.pathname.match(/^\/api\/world\/([^/]+)\/companion$/);
  if (mComp) {
    await handleCompanion(req, res, url, decodeURIComponent(mComp[1]));
    return;
  }
  const mDel = req.method === 'DELETE' && url.pathname.match(/^\/api\/world\/([^/]+)$/);
  if (mDel) {
    const id = decodeURIComponent(mDel[1]);
    try {
      if (!/^[\w.-]+$/.test(id) || id.includes('..')) throw new HttpError(400, 'bad world id');
      const fp = path.join(WORLD_DIR, id + '.db');
      if (!fs.existsSync(fp)) throw new HttpError(404, 'world not found: ' + id);
      const cached = handles.get(id);
      if (cached) { try { cached.close(); } catch { /* already gone */ } handles.delete(id); }
      fs.unlinkSync(fp);
      for (const ext of ['-wal', '-shm', '-journal'])
        fs.rmSync(fp + ext, { force: true });
      jsonOut(res, 200, { ok: true, deleted: id });
    } catch (err) {
      const st = err instanceof HttpError ? err.status : 500;
      if (st === 500) console.error(err);
      jsonOut(res, st, { error: String(err && err.message || err) });
    }
    return;
  }

  const hit = matchRoute(req.method, url.pathname);
  if (hit) {
    try {
      if (!url.pathname.startsWith('/api/worlds'))
        db = openWorld(url.searchParams.get('world'));
      const out = await hit.fn(hit.params, url);
      if (Array.isArray(out) && typeof out[0] === 'number') jsonOut(res, out[0], out[1]);
      else jsonOut(res, 200, out);
    } catch (err) {
      const st = err instanceof HttpError ? err.status : 500;
      if (st === 500) console.error(err);
      jsonOut(res, st, { error: String(err && err.message || err) });
    }
    return;
  }
  // static — SEA binaries embed public/ (globalThis.__LEGENDS_PUBLIC__,
  // injected by tools/bundle.mjs); dev mode reads from disk.
  let rel = path.posix.normalize(url.pathname === '/' ? '/index.html' : url.pathname)
    .replace(/^(\.\.[/\\])+/, '');
  const embedded = globalThis.__LEGENDS_PUBLIC__;
  if (embedded && embedded[rel]) {
    res.writeHead(200, { 'content-type': MIME[path.extname(rel)] || 'application/octet-stream' });
    res.end(embedded[rel]);
    return;
  }
  const fp = path.join(__dirname, 'public', rel);
  fs.readFile(fp, (err, buf) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
    res.end(buf);
  });
});

server.listen(PORT, () => console.log(`legends tome → http://localhost:${PORT}  (worlds: ${WORLD_DIR})`));
