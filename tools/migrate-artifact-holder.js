#!/usr/bin/env node
// One-off migration: populate artifacts.holder_id (the figure carrying each
// artifact) in world DBs imported before the importer captured it.
//
// The base legends export gives every artifact either a <site_id> (stored) or
// a <holder_hfid> (held by a figure); the old importer only kept site_id, so
// held artifacts showed as "unstored". This adds the column and backfills it
// by re-reading each world's recorded meta.source_file.
//
// Usage: node --experimental-sqlite tools/migrate-artifact-holder.js [db ...]
//   with no args, migrates every *.db in the worlds dir next to this script's
//   parent. Pass --xml=<path> to override source-XML discovery for a single db.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

const ROOTS = [
  path.join(os.homedir(), 'Desktop', 'legends'), // known export layout
  process.cwd(),
  path.join(__dirname, '..', 'worlds'),
];

function findSource(basename, explicit) {
  if (explicit) return fs.existsSync(explicit) ? explicit : null;
  const stack = [...ROOTS];
  const seen = new Set();
  while (stack.length) {
    const dir = stack.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name === basename) return p;
    }
  }
  return null;
}

// Pull <id> + <holder_hfid> out of the base export's <artifacts> section.
// Read as latin1 so CP437 bytes pass through untouched; id/holder are ASCII.
function parseHolders(xmlPath) {
  const txt = fs.readFileSync(xmlPath).toString('latin1');
  const a = txt.indexOf('<artifacts');
  const b = txt.indexOf('</artifacts>', a);
  if (a < 0 || b < 0) return new Map();
  const seg = txt.slice(a, b);
  const out = new Map();
  const re = /<artifact>([\s\S]*?)<\/artifact>/g;
  let m;
  while ((m = re.exec(seg))) {
    const blk = m[1];
    const id = /<id>(\d+)<\/id>/.exec(blk);
    const h = /<holder_hfid>(\d+)<\/holder_hfid>/.exec(blk);
    if (id && h) out.set(Number(id[1]), Number(h[1]));
  }
  return out;
}

function migrateDb(dbPath, xmlOverride) {
  const db = new DatabaseSync(dbPath);
  try {
    const cols = db.prepare('PRAGMA table_info(artifacts)').all().map(r => r.name);
    if (!cols.length) { console.log(`  ${path.basename(dbPath)}: no artifacts table, skip`); return; }
    if (!cols.includes('holder_id'))
      db.exec('ALTER TABLE artifacts ADD COLUMN holder_id INTEGER');

    const meta = db.prepare("SELECT value FROM meta WHERE key='source_file'").get();
    const basename = meta && meta.value;
    if (!basename) { console.log(`  ${path.basename(dbPath)}: no meta.source_file, skip`); return; }
    const xmlPath = findSource(path.basename(basename), xmlOverride);
    if (!xmlPath) { console.log(`  ${path.basename(dbPath)}: source XML for "${basename}" not found, skip`); return; }

    const holders = parseHolders(xmlPath);
    const upd = db.prepare('UPDATE artifacts SET holder_id=? WHERE id=?');
    let n = 0;
    for (const [id, hfid] of holders) {
      const r = upd.run(hfid, id);
      n += r.changes;
    }
    const total = db.prepare('SELECT COUNT(*) c FROM artifacts WHERE holder_id IS NOT NULL').get().c;
    console.log(`  ${path.basename(dbPath)}: backfilled ${n} holder links (${total} artifacts now held by a figure) from ${path.basename(xmlPath)}`);
  } finally {
    db.close();
  }
}

function main() {
  const argv = process.argv.slice(2);
  const xmlArg = argv.find(a => a.startsWith('--xml='));
  const xmlOverride = xmlArg ? xmlArg.slice(6) : null;
  const dbs = argv.filter(a => !a.startsWith('--'));
  const targets = dbs.length
    ? dbs
    : fs.readdirSync(path.join(__dirname, '..', 'worlds')).filter(f => f.endsWith('.db')).map(f => path.join(__dirname, '..', 'worlds', f));
  console.log(`migrating ${targets.length} world DB(s):`);
  for (const db of targets) migrateDb(db, xmlOverride);
}

if (require.main === module) main();
module.exports = { parseHolders, migrateDb };
