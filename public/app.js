// Legends Tome — SPA frontend. No build step, no deps.
'use strict';

const API = '';
const content = document.getElementById('content');

// ---------------------------------------------------------------- helpers

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = sel => document.querySelector(sel);

// selected world (persisted); every /api call except /api/worlds & /api/upload is scoped to it
let WORLD = localStorage.getItem('legends.world') || null;
function apiUrl(u) {
  if (u.startsWith('/api/') && !/^\/api\/(worlds|upload)/.test(u) && WORLD)
    u += (u.includes('?') ? '&' : '?') + 'world=' + encodeURIComponent(WORLD);
  return u;
}

async function getJSON(url, opts = {}) {
  const r = await fetch(API + apiUrl(url), opts);
  if (!r.ok) {
    const err = (await r.json().catch(() => ({}))).error || String(r.status);
    // world vanished (deleted since selection) → fall back to the picker
    if (r.status === 404 && /world not found/i.test(err) && WORLD) {
      WORLD = null;
      localStorage.removeItem('legends.world');
      try { renderPicker((await getJSON('/api/worlds')).worlds); } catch { /* nothing left */ }
    }
    throw new Error(err);
  }
  return r.json();
}

// name caches (loaded once)
const NAMES = { figures: new Map(), entities: new Map(), sites: new Map(), regions: new Map() };
async function loadNames() {
  const d = await getJSON('/api/names');
  for (const kind of Object.keys(NAMES))
    for (const row of d[kind]) NAMES[kind].set(Number(row.id), row.name);
}
const figName = id => NAMES.figures.get(Number(id)) ?? `figure #${id}`;
const civName = id => NAMES.entities.get(Number(id)) ?? `civ #${id}`;
const siteName = id => NAMES.sites.get(Number(id)) ?? `site #${id}`;
const regionName = id => NAMES.regions.get(Number(id)) ?? `region #${id}`;

const YEAR0 = 1;
const yearStr = y => (y == null ? '?' : `${y}`);

function raceChip(race, label) {
  return `<span class="chip race-${esc(race)}">${esc(label ?? race)}</span>`;
}
function lifeChip(f) {
  return f.deathYear == null
    ? '<span class="chip alive">alive</span>'
    : `<span class="chip dead">d.${esc(f.deathYear)}</span>`;
}
function figLink(id, extra = '') {
  return `<a href="#/figures/${id}">${esc(figName(id))}</a>${extra}`;
}
function civLink(id) { return `<a href="#/civs/${id}">${esc(civName(id))}</a>`; }
function siteLink(id) { return `<a href="#/sites/${id}">${esc(siteName(id))}</a>`; }
function regionLink(id) { return `<a href="#/regions/${id}">${esc(regionName(id))}</a>`; }

// ---------------------------------------------------------------- event prose

function evNameOf(ev, role) {
  const a = (ev.actors || []).find(x => x.role === role);
  // Link (not bold): the timeline's raw-type footer was removed, and these
  // names are the timeline's main figure navigation. Legends_plus exports
  // leave most figure names NULL (they reference the base world by id), so
  // fall back to the /api/names cache, which carries "Unnamed <race> #id".
  if (!a) return null;
  return `<a href="#/figures/${a.figureId}">${esc(a.name || figName(a.figureId))}</a>`;
}
function civOf(ev, role) {
  const c = (ev.civLinks || []).find(x => x.role === role);
  // Same NULL-name fallback as evNameOf; every entity in a pure
  // legends_plus world is unnamed.
  return c ? `<b>${esc(c.name || civName(c.entityId))}</b>` : null;
}
function rawArr(raw, key) {
  const v = raw[key];
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}
function num(v) { const n = parseInt(v, 10); return Number.isNaN(n) ? null : n; }
// raw-id → link helpers. DF writes -1 for "no value"; figLink/civLink/siteLink
// would render those as "figure #-1" etc., so guard and fall back to prose.
const figOr = (v, fb) => { const n = num(v); return n != null && n >= 0 ? figLink(n) : fb; };
const civOr = (v, fb) => { const n = num(v); return n != null && n >= 0 ? civLink(n) : fb; };
const siteOr = (v, fb) => { const n = num(v); return n != null && n >= 0 ? siteLink(n) : fb; };
const artLink = v => { const n = num(v); return n != null && n >= 0 ? `<a href="#/artifacts/${n}">artifact #${n}</a>` : null; };

function evDesc(ev) {
  const raw = typeof ev.raw === 'string' ? JSON.parse(ev.raw) : (ev.raw || {});
  const t = ev.type;
  const subj = evNameOf(ev, 'subject');
  const site = ev.site ? `<b>${esc(ev.site.name)}</b>` : null;
  const region = ev.region ? regionLink(ev.subregionId) : null;
  const P = parts => parts.filter(Boolean).join(' ');
  const where = P([site ? `at ${site}` : null, region ? `in ${region}` : null]);

  switch (t) {
    case 'hf simple battle event': {
      const a = evNameOf(ev, 'party a'), b = evNameOf(ev, 'party b');
      const verb = ev.subtype === 'attacked' ? 'attacks' : (ev.subtype || 'fights');
      return P([`${a} ${verb} ${b}`, where]);
    }
    case 'hf died': {
      const slayer = evNameOf(ev, 'slayer');
      const race = raw.slayer_race && num(raw.slayer_hfid) == null ? ` by a <b>${esc(String(raw.slayer_race).toLowerCase().replace(/_/g, ' '))}</b>` : '';
      const cause = raw.cause ? ` of ${esc(String(raw.cause).toLowerCase())}` : '';
      return P([`${subj} dies${cause}${slayer ? ` at the hands of ${slayer}` : race}`, where]);
    }
    case 'hf wounded': return P([`${evNameOf(ev, 'wounded')} is wounded by ${evNameOf(ev, 'wounder')}`, where]);
    case 'add hf entity link':
      return `${subj ?? figName(num(raw.hfid))} joins ${civOf(ev, 'civ') ?? civLink(num(raw.civ_id))}${raw.link === 'position' ? ` (position ${esc(raw.position_id)})` : ''}`;
    case 'remove hf entity link': return `${subj} leaves ${civOf(ev, 'civ') ?? civLink(num(raw.entity_id))}`;
    case 'add hf site link': return `${figLink(ev.siteId)} link: ${subj ?? figName(num(raw.hfid))}${raw.link_type ? ` (${esc(raw.link_type)})` : ''}`;
    case 'change hf state': return `${subj} becomes ${esc((raw.state || '').toLowerCase())}`;
    case 'change hf job': return `${subj} takes up a new post${site ? ` at ${site}` : ''}`;
    case 'item stolen': return `an item is stolen${site ? ` from ${site}` : ''}`;
    case 'creature devoured': return P([`a creature is devoured`, where]);
    case 'add hf hf link': return `${subj} forms a bond with ${evNameOf(ev, 'party b') ?? figName(num(raw.group_2_hfid))}`;
    case 'hf abducted': return P([`${evNameOf(ev, 'target')} is abducted by ${evNameOf(ev, 'snatcher')}`, where]);
    case 'hf travel': return P([`${evNameOf(ev, 'traveler') ?? figLink(num(raw.group_hfid))} travels`, region ? `to ${region}` : null]);
    case 'created site': return `${civOf(ev, 'civ') ?? civLink(num(raw.civ_id))} founds ${site ?? siteLink(num(raw.site_id))}`;
    case 'ceremony': return P([`ceremony held by ${civOf(ev, 'civ') ?? civLink(num(raw.civ_id))}`, where]);
    case 'procession': return P([`procession of ${civOf(ev, 'civ') ?? civLink(num(raw.civ_id))}`, where]);
    case 'competition': {
      const win = evNameOf(ev, 'winner');
      const comps = rawArr(raw, 'competitor_hfid').map(n => figLink(num(n))).join(', ');
      return P([`competition held${site ? ` at ${site}` : ''}${win ? `, won by ${win}` : ''}`, comps ? `(${comps})` : '']);
    }
    case 'performance': return P([`performance by ${civOf(ev, 'civ') ?? civLink(num(raw.civ_id))}`, where]);
    case 'agreement formed': return `agreement formed${civOf(ev, 'civ') ? ` in ${civOf(ev, 'civ')}` : ''}`;
    case 'attacked site': return P([`${civOf(ev, 'attacker civ') ?? civLink(num(raw.attacker_civ_id))} attacks ${site ?? siteLink(num(raw.site_id))}${defGen(ev) ? `, opposed by ${defGen(ev)}` : ''}`]);
    case 'plundered site': return P([`${civOf(ev, 'attacker civ') ?? civLink(num(raw.attacker_civ_id))} plunders ${site}`, where]);
    case 'destroyed site': return P([`${site ?? siteLink(num(raw.site_id))} is destroyed by ${civOf(ev, 'attacker civ') ?? civLink(num(raw.attacker_civ_id))}`]);
    case 'razed structure': return P([`a structure at ${site} is razed by ${civOf(ev, 'civ') ?? civLink(num(raw.civ_id))}`]);
    case 'field battle': return P([`field battle: ${civOf(ev, 'attacker civ') ?? civLink(num(raw.attacker_civ_id))} vs ${civOf(ev, 'defender civ') ?? civLink(num(raw.defender_civ_id))}`, region ? `in ${region}` : null,
      (evNameOf(ev, 'attacker general') || evNameOf(ev, 'defender general')) ? `led by ${evNameOf(ev, 'attacker general') ?? '?'} and ${evNameOf(ev, 'defender general') ?? '?'}` : '']);
    case 'entity created': return `${civLink(num(raw.entity_id))} is founded${site ? ` at ${site}` : ''}`;
    case 'entity relocate': return `${civLink(num(raw.entity_id))} relocates to ${site}`;
    case 'entity alliance formed': return `${civLink(num(raw.initiating_enid))} forms alliance with ${civLink(num(raw.joining_enid))}`;
    case 'peace accepted': return `peace is accepted${site ? ` at ${site}` : ''}`;
    case 'peace rejected': return `peace is rejected${site ? ` at ${site}` : ''}`;
    case 'written content composed': {
      const title = raw.title ?? '';
      return P([`${subj ?? figLink(num(raw.hist_figure_id))} composes <b>“${esc(title)}”</b>`, where]);
    }
    case 'artifact created': return `an artifact is crafted${site ? ` at ${site}` : ''}`;
    case 'artifact stored': return `an artifact is stored${site ? ` in ${site}` : ''}`;
    case 'assume identity': return P([`${evNameOf(ev, 'trickster') ?? figLink(num(raw.trickster_hfid))} assumes a false identity${civOf(ev, 'target civ') ? ` among ${civOf(ev, 'target civ')}` : ''}`]);
    case 'hf reunion': {
      const g1 = evNameOf(ev, 'party a') ?? figLink(num(raw.group_1_hfid));
      const g2 = rawArr(raw, 'group_2_hfid').map(n => figLink(num(n))).join(', ');
      return P([`${g1} reunites with ${g2}`, where]);
    }
    case 'failed intrigue corruption': return P([`${evNameOf(ev, 'corruptor') ?? figLink(num(raw.corruptor_hfid))} fails to corrupt ${evNameOf(ev, 'target')}`,
      raw.method ? `(${esc(raw.method)}, ${esc((raw.action || '').toLowerCase())})` : '', where]);
    case 'hf convicted': return P([`${evNameOf(ev, 'convicted')} is convicted of <b>${esc((raw.crime || '').toLowerCase())}</b>${raw.prison_months ? ` — ${esc(raw.prison_months)} months imprisonment` : ''}`]);
    case 'entity persecuted': return `${civOf(ev, 'target civ') ?? civLink(num(raw.target_entity_id))} is persecuted`;
    case 'hf new pet': return P([`${figLink(num(raw.group_hfid))} acquires a pet`, where]);
    case 'body abused': return P([`a body is abused`, where]);
    case 'hf equipment purchase': return P([`${evNameOf(ev, 'traveler')} purchases equipment`, where]);
    case 'hf recruited unit type for entity': return `${subj} recruits ${esc((raw.unit_type || '').toLowerCase())} for ${civLink(num(raw.entity_id))}`;
    case 'hf gains secret goal': return `${subj} gains a secret goal`;
    case 'hf attacked site': return P([`${evNameOf(ev, 'attacker') ?? subj} attacks ${site}`, region ? `in ${region}` : null]);
    case 'hf destroyed site': return P([`${evNameOf(ev, 'attacker') ?? subj} destroys ${site}`, region ? `in ${region}` : null]);
    case 'building profile acquired': return `${civLink(num(raw.entity_id)) ?? ''} acquires a building plan`;
    case 'site dispute': return P([`${civOf(ev, 'party a') ?? civOr(raw.entity_id_1, 'Two powers')} and ${civOf(ev, 'party b') ?? civOr(raw.entity_id_2, 'another')} dispute ${esc(String(raw.dispute || 'the site').replace(/_/g, ' '))}`]);
    case 'entity primary criminals': return `${civLink(num(raw.entity_id))} designates criminals`;
    case 'change hf body state': return `${subj}'s body is changed: ${esc((raw.new_race || '').toLowerCase())}`;
    case 'changed creature type': return `${evNameOf(ev, 'changed')} is changed into ${esc(String(raw.new_race ?? '').toLowerCase().replace(/_/g, ' '))}`;
    // ---- expanded (legends_plus) snake_case types ----
    case 'hist_figure_died': {
      const slayer = evNameOf(ev, 'slayer');
      const slayerId = num(raw.slayer_hf);
      const race = raw.slayer_race && !(slayerId > 0) ? ` by a <b>${esc(String(raw.slayer_race).toLowerCase().replace(/_/g, ' '))}</b>` : '';
      return P([`${evNameOf(ev, 'victim') ?? subj} dies${raw.death_cause ? ` of ${esc(String(raw.death_cause).toLowerCase().replace(/_/g, ' '))}` : ''}${slayer ? ` at the hands of ${slayer}` : race}`, where]);
    }
    case 'hist_figure_wounded': return P([`${evNameOf(ev, 'wounded') ?? subj} is wounded`,
      evNameOf(ev, 'wounder') ? `by ${evNameOf(ev, 'wounder')}` : null,
      raw.injury_type ? `(${esc(String(raw.injury_type).replace(/_/g, ' '))})` : null, where]);
    case 'add_hf_entity_link': return P([`${subj} joins ${civOf(ev, 'civ') ?? civLink(num(raw.civ))}`,
      raw.link_type ? `<span class="chip">${esc(raw.link_type)}</span>` : null]);
    case 'remove_hf_entity_link': return `${subj} leaves ${civOf(ev, 'civ') ?? civLink(num(raw.civ))}`;
    case 'add_hf_site_link': return P([`${subj} settles at ${site ?? siteLink(num(raw.site))}`,
      raw.link_type ? `<span class="chip">${esc(raw.link_type)}</span>` : null]);
    case 'remove_hf_site_link': return `${subj} departs ${site ?? siteLink(num(raw.site))}`;
    case 'add_hf_hf_link': return P([`${subj} forms a ${esc((raw.link_type || 'bond').replace(/_/g, ' '))}`,
      evNameOf(ev, 'target') ? `with ${evNameOf(ev, 'target')}` : null]);
    case 'remove_hf_hf_link': return P([`${subj} severs a ${esc((raw.link_type || 'bond').replace(/_/g, ' '))}`,
      evNameOf(ev, 'target') ? `with ${evNameOf(ev, 'target')}` : null]);
    case 'artifact_created': return P([`an artifact is crafted${raw.artifact_id != null ? `: <b>#${esc(raw.artifact_id)}</b>` : ''}`,
      evNameOf(ev, 'creator') ? `by ${evNameOf(ev, 'creator')}` : null, where]);
    case 'item_stolen': return P([`a ${esc((raw.item_type || 'item').replace(/_/g, ' '))}${raw.mat ? ` of ${esc(raw.mat)}` : ''} is stolen`,
      subj ? `by ${subj}` : null, where,
      num(raw.stash_site) >= 0 ? `→ stashed at ${siteLink(num(raw.stash_site))}` : null]);
    case 'assume_identity': return P([`${evNameOf(ev, 'trickster') ?? subj} assumes the identity <b>${esc(raw.identity_name || '')}</b>`,
      num(raw.target) >= 0 ? `targeting ${figLink(num(raw.target))}` : null, where]);
    case 'creature_devoured': {
      const victim = evNameOf(ev, 'victim') ?? (raw.race ? `a <b>${esc(String(raw.race).toLowerCase())}</b>` : 'a creature');
      return P([`${evNameOf(ev, 'eater') ?? 'A creature'} devours ${victim}`, where]);
    }
    case 'hist_figure_new_pet': return P([`${num(raw.group) >= 0 ? figLink(num(raw.group)) : 'A figure'} acquires ${esc(raw.pets || 'a pet')}`, where]);
    case 'change_hf_state': return `${subj} becomes ${esc((raw.state || '').toLowerCase().replace(/_/g, ' '))}`;
    case 'change_hf_job': return `${subj} takes up the post of ${esc((raw.job || '').toLowerCase().replace(/_/g, ' '))}`;
    case 'change_creature_type': return `${num(raw.changee) >= 0 ? figLink(num(raw.changee)) : 'A creature'} is transformed into ${esc(String(raw.new_type ?? raw.new_race ?? '?').replace(/_/g, ' '))}`;
    case 'hf_learns_secret': return P([`${num(raw.student) >= 0 ? figLink(num(raw.student)) : 'A figure'} learns a secret${raw.secret_text ? `: <b>${esc(raw.secret_text)}</b>` : ''}`, where]);
    case 'hf_act_on_building': return P([`${subj ?? 'A figure'} ${({ prayedinside: 'prays inside', profane: 'profanes', disturb: 'disturbs' })[raw.action] ?? 'acts upon'} a structure`, where]);
    case 'hf_does_interaction': return P([`${num(raw.doer) >= 0 ? figLink(num(raw.doer)) : 'A figure'} ${esc(raw.interaction_action || 'interacts')}`, where]);
    case 'created_building': {
      const cid = num(raw.civ);
      const who = civOf(ev, 'civ') ?? (cid != null && cid >= 0 ? civLink(cid) : null)
        ?? (num(raw.builder_hf) >= 0 ? figLink(num(raw.builder_hf)) : null) ?? subj ?? 'A power';
      return P([`${who} raises a ${esc(String(raw.structure_type || 'building').replace(/_/g, ' '))}`, where]);
    }
    case 'replace_building': return P([`a ${esc((raw.structure_type || 'building').replace(/_/g, ' '))} is rebuilt`, where]);
    case 'entity_action': {
      const eid = num(raw.entity) ?? num(raw.civ);
      const who = civOf(ev, 'entity') ?? civOf(ev, 'civ') ?? (eid != null && eid >= 0 ? civLink(eid) : null) ?? 'A power';
      const act = { entity_relocate: 'relocates', entity_primary_criminals: 'designates its criminals' }[raw.action]
        ?? esc(String(raw.action || 'acts').replace(/_/g, ' '));
      return P([`${who} ${act}`, where]);
    }
    case 'sitegovernment': return `${civOf(ev, 'civ') ?? civLink(num(raw.civ)) ?? 'a power'} establishes rule${site ? ` at ${site}` : ''}`;
    case 'war_peace_accepted': return `peace is accepted${where ? ' ' + where : ''}`;
    case 'war_peace_rejected': return `peace is rejected${where ? ' ' + where : ''}`;
    case 'outcast': return P([`${subj} is cast out`, where]);
    case 'defeated': return P([`${subj} is defeated`, where]);
    case 'body_abused': return P([`a body is abused`, where]);
    case 'musical_performance': return P([`a musical performance`, evNameOf(ev, 'entertainment') ? `by ${evNameOf(ev, 'entertainment')}` : null, where]);
    case 'poetry_recital': return P([`a poetry recital`, where]);
    case 'dance_performance': return P([`a dance performance`, where]);
    case 'storytelling': return P([`storytelling`, where]);
    case 'procession': return P([`a procession`, civOf(ev, 'civ') ? `of ${civOf(ev, 'civ')}` : null, where]);
    case 'foot_race': return P([`a foot race`, where]);
    case 'wrestling_competition': return P([`a wrestling match`, where]);
    case 'throwing_competition': return P([`a throwing competition`, where]);
    case 'ceremony': return P([`a ceremony`, civOf(ev, 'civ') ? `of ${civOf(ev, 'civ')}` : null, where]);
    case 'incense_burning': return P([`incense burns`, where]);
    case 'candles': return P([`candles are lit`, where]);
    case 'costumes': return P([`costumes are worn`, where]);
    case 'acrobats': return P([`acrobats perform`, where]);
    case 'criers_in_front': return P([`criers proclaim`, where]);
    case 'mead_hall': return P([`a mead hall is built`, where]);
    case 'market': return P([`a market opens`, where]);
    case 'temple': return P([`a temple is raised`, where]);
    case 'tomb': return P([`a tomb is constructed`, where]);
    case 'keep': return P([`a keep is raised`, where]);
    case 'bridge': return P([`a bridge is built`, where]);
    case 'road': return P([`a road is laid`, where]);
    case 'tunnel': return P([`a tunnel is dug`, where]);
    case 'dungeon': return P([`a dungeon is carved`, where]);
    case 'underworld_spire': return P([`an underworld spire rises`, where]);
    case 'library': return P([`a library is founded`, where]);
    case 'counting_house': return P([`a counting house opens`, where]);
    case 'guildhall': return P([`a guildhall opens`, where]);
    case 'guild': return P([`a guild is chartered`, where]);
    case 'merchantcompany': return P([`a merchant company is formed`, where]);
    case 'banners': return P([`banners are raised`, where]);
    case 'images': return P([`images are crafted`, where]);
    case 'nomadicgroup': return P([`${civOf(ev, 'civ') ?? civLink(num(raw.civ)) ?? 'a nomadic group'} wanders`, where]);
    case 'migratinggroup': return P([`a migrating group moves`, where]);
    case 'performancetroupe': return P([`a performance troupe forms`, where]);
    case 'militaryunit': return P([`a military unit musters`, where]);
    case 'histeventcollection': return P([`a chronicle is gathered`, where]);
    case 'order_of_precedence': return P([`the order of precedence shifts`, where]);
    case 'create_entity_position': {
      const pos = esc(String(raw.position ?? raw.position_id ?? 'a position'));
      const civ = civOf(ev, 'civ') ?? (num(raw.civ) >= 0 ? civLink(num(raw.civ)) : null) ?? 'A power';
      return subj ? P([`${subj} is appointed to <b>${pos}</b> by ${civ}`, where])
        : P([`${civ} creates the position of <b>${pos}</b>`, where]);
    }
    // ---- remaining base-format types that reach timelines ----
    case 'remove hf hf link': return P([`${subj} severs ties with ${evNameOf(ev, 'target') ?? figOr(raw.hfid_target, 'another figure')}`]);
    case 'remove hf site link': return P([`${subj ?? 'A figure'} departs ${site ?? siteOr(raw.site_id, 'a site')}`]);
    case 'hfs formed reputation relationship': {
      const a = figOr(raw.hfid1, 'Two figures'), b = figOr(raw.hfid2, 'each other');
      const r1 = String(raw.hf_rep_1_of_2 || '').replace(/_/g, ' '), r2 = String(raw.hf_rep_2_of_1 || '').replace(/_/g, ' ');
      return P([`${a} sees ${b} as ${esc(r1)}${r2 ? `; ${esc(r2)} in return` : ''}`, where]);
    }
    case 'hfs formed intrigue relationship': {
      const a = evNameOf(ev, 'corruptor') ?? figOr(raw.corruptor_hfid, 'Someone');
      const b = evNameOf(ev, 'target') ?? figOr(raw.target_hfid, 'someone');
      return P([`${a} plots against ${b}${raw.method ? ` (${esc(String(raw.method).replace(/_/g, ' '))})` : ''}`, where]);
    }
    case 'hf relationship denied': {
      const target = evNameOf(ev, 'target') ?? figOr(raw.target_hfid, 'another figure');
      return P([`${figOr(raw.seeker_hfid, 'Someone')} is denied as ${target}'s ${esc(String(raw.relationship || 'bond').replace(/_/g, ' '))}${raw.reason ? ` — ${esc(String(raw.reason).replace(/_/g, ' '))}` : ''}`, where]);
    }
    case 'failed frame attempt': return P([
      `${figOr(raw.framer_hfid, 'Someone')} fails to frame ${evNameOf(ev, 'target') ?? figOr(raw.target_hfid, 'a figure')}${raw.crime ? ` (${esc(String(raw.crime).toLowerCase())})` : ''}`, where]);
    case 'gamble': {
      const oldA = num(raw.old_account), newA = num(raw.new_account);
      const res = oldA != null && newA != null && newA !== oldA ? (newA > oldA ? ' — and wins' : ' — and loses') : '';
      return P([`${figOr(raw.gambler_hfid, 'A figure')} gambles${res}`, where]);
    }
    case 'hf confronted': return P([`${subj ?? 'A figure'} is confronted${raw.situation ? ` — ${esc(String(raw.situation).replace(/_/g, ' '))}` : ''}`, where]);
    case 'hf learns secret': return P([`${figOr(raw.student_hfid, 'A figure')} learns a secret${artLink(raw.artifact_id) ? ` through ${artLink(raw.artifact_id)}` : ''}`, where]);
    case 'hf performed horrible experiments': return P([`${evNameOf(ev, 'traveler') ?? figOr(raw.group_hfid, 'A figure')} performs horrible experiments`, where]);
    case 'hf prayed inside structure': return P([`${subj ?? 'A figure'} prays inside a structure`, where]);
    case 'hf preach': return P([`${figOr(raw.speaker_hfid, 'A figure')} preaches${raw.topic ? ` — ${esc(String(raw.topic).replace(/_/g, ' '))}` : ''}`, where]);
    case 'knowledge discovered': return P([`${subj ?? 'A figure'} gains knowledge${raw.knowledge ? ` (${esc(String(raw.knowledge).replace(/_/g, ' ').replace(/:/g, ' / '))})` : ''}`, where]);
    case 'new site leader': return P([`${figOr(raw.new_leader_hfid, 'A figure')} becomes leader of ${site ?? siteOr(raw.site_id, 'the site')}`]);
    case 'reclaim site': return P([`${civOr(raw.civ_id, 'A power')} reclaims ${site ?? siteOr(raw.site_id, 'a ruined site')}`]);
    case 'site taken over': return P([`${site ?? siteOr(raw.site_id, 'a site')} is taken over by ${civOr(raw.new_site_civ_id, 'a power')}`]);
    case 'site tribute forced': return P([`${civOr(raw.attacker_civ_id, 'A power')} forces tribute from ${civOr(raw.site_civ_id, 'the site')}${site ? ` at ${site}` : ''}`]);
    case 'entity dissolved': return P([`${civOr(raw.entity_id, 'A civilization')} dissolves${raw.reason ? ` — ${esc(String(raw.reason).replace(/_/g, ' '))}` : ''}`, where]);
    case 'entity incorporated': return P([`${civOr(raw.joiner_entity_id, 'A civilization')} is incorporated into ${civOr(raw.joined_entity_id, 'another civilization')}`, where]);
    case 'entity breach feature layer': return P([`${civOr(raw.civ_entity_id, 'A power')} breaches the lands at ${site ?? siteOr(raw.site_id, 'a frontier site')}`]);
    case 'created structure': return P([`${evNameOf(ev, 'builder') ?? figOr(raw.builder_hfid, 'A power')} raises a structure`, where]);
    case 'created world construction': return P([`${civOr(raw.civ_id, 'A power')} completes a great construction`]);
    case 'trade': return P([`${figOr(raw.trader_hfid, 'A trader')} trades between ${siteOr(raw.source_site_id, 'one site')} and ${siteOr(raw.dest_site_id, 'another')}`]);
    case 'artifact given': return P([`${figOr(raw.giver_hist_figure_id, 'Someone')} gives ${artLink(raw.artifact_id) ?? 'an artifact'} to ${figOr(raw.receiver_hist_figure_id, 'someone')}`, where]);
    case 'artifact lost': return P([`${artLink(raw.artifact_id) ?? 'An artifact'} is lost`, where]);
    case 'artifact found': return P([`${figOr(raw.hist_figure_id, 'A figure')} finds ${artLink(raw.artifact_id) ?? 'an artifact'}`, where]);
    case 'artifact possessed': return P([`${figOr(raw.hist_figure_id, 'A figure')} takes possession of ${artLink(raw.artifact_id) ?? 'an artifact'}`, where]);
    case 'artifact recovered': return P([`${figOr(raw.hist_figure_id, 'A figure')} recovers ${artLink(raw.artifact_id) ?? 'an artifact'}`, where]);
    case 'artifact claim formed': return P([`${figOr(raw.hist_figure_id, 'A figure')} lays claim to ${artLink(raw.artifact_id) ?? 'an artifact'}${raw.claim ? ` (${esc(String(raw.claim).toLowerCase())})` : ''}`, where]);
    case 'poetic form created': return P([`${figOr(raw.hist_figure_id, 'A figure')} creates a new poetic form`, where]);
    // ---- types from longer-history exports (region2/3) ----
    case 'add hf entity honor': return P([`${evNameOf(ev, 'subject') ?? figOr(raw.hfid, 'A figure')} is honored by ${civOf(ev, 'entity') ?? civOr(raw.entity_id, 'a power')}`, where]);
    case 'artifact copied': return P([`${artLink(raw.artifact_id) ?? 'An artifact'} is copied${num(raw.dest_site_id) >= 0 ? ` to ${siteOr(raw.dest_site_id, 'another site')}` : ''}`]);
    case 'artifact destroyed': return P([`${artLink(raw.artifact_id) ?? 'An artifact'} is destroyed`, where]);
    case 'dance form created': return P([`${evNameOf(ev, 'author') ?? figOr(raw.hist_figure_id, 'A figure')} creates a new dance form`, where]);
    case 'entity equipment purchase': return P([`${civOf(ev, 'entity') ?? civOr(raw.entity_id, 'A power')} purchases equipment${raw.new_equipment_level ? ` (level ${esc(raw.new_equipment_level)})` : ''}`, where]);
    case 'entity overthrown': return P([`${figOr(raw.overthrown_hfid, 'A ruler')} is overthrown${num(raw.pos_taker_hfid) >= 0 ? ` — ${figOr(raw.pos_taker_hfid)} takes the position` : ''}`, where]);
    case 'hf disturbed structure': return P([`${evNameOf(ev, 'subject') ?? figOr(raw.hist_fig_id, 'A figure')} disturbs a structure`, where]);
    case 'hf does interaction': return P([`${figOr(raw.doer_hfid, 'A figure')} interacts with ${evNameOf(ev, 'target') ?? figOr(raw.target_hfid, 'another figure')}`, where]);
    case 'hf enslaved': return P([`${figOr(raw.enslaved_hfid, 'A figure')} is enslaved${num(raw.seller_hfid) >= 0 ? ` — sold by ${figOr(raw.seller_hfid)}` : ''}${num(raw.moved_to_site_id) >= 0 ? ` and moved to ${siteOr(raw.moved_to_site_id)}` : ''}`]);
    case 'hf interrogated': return P([`${figOr(raw.interrogator_hfid, 'Someone')} interrogates ${evNameOf(ev, 'target') ?? figOr(raw.target_hfid, 'a prisoner')}`, where]);
    case 'hf profaned structure': return P([`${evNameOf(ev, 'subject') ?? figOr(raw.hist_fig_id, 'A figure')} profanes a structure`, where]);
    case 'hf revived': return P([`${evNameOf(ev, 'subject') ?? figOr(raw.hfid, 'A figure')} is revived${num(raw.actor_hfid) >= 0 ? ` by ${figOr(raw.actor_hfid)}` : ''}`, where]);
    case 'hf viewed artifact': return P([`${figOr(raw.hist_fig_id, 'A figure')} views ${artLink(raw.artifact_id) ?? 'an artifact'}`, where]);
    case 'holy city declaration': return P([`${site ?? siteOr(raw.site_id, 'A site')} is declared a holy city`]);
    case 'musical form created': return P([`${evNameOf(ev, 'author') ?? figOr(raw.hist_figure_id, 'A figure')} creates a new musical form`, where]);
    case 'regionpop incorporated into entity': return P([`${civOr(raw.join_entity_id, 'A power')} incorporates the local population`, where]);
    case 'replaced structure': return P([`${civOf(ev, 'civ') ?? civOf(ev, 'site owner') ?? civOr(raw.civ_id, 'A power')} replaces a structure`, where]);
    case 'site retired': return P([`${site ?? siteOr(raw.site_id, 'A site')} is retired`]);
    default: {
      const actors = (ev.actors || []).slice(0, 3).map(a => figLink(a.figureId)).join(', ');
      return P([esc(t), actors ? `(${actors})` : '', where]);
    }
  }
}

function defGen(ev) {
  const d = (ev.actors || []).find(a => a.role === 'defender general');
  return d ? `<b>${esc(d.name || figName(d.figureId))}</b>` : null;
}

function eventTimeline(events, majorTypes = ['hf died', 'created site', 'destroyed site', 'field battle', 'entity created', 'attacked site', 'hf convicted',
    'hist_figure_died', 'hist_figure_wounded', 'artifact_created', 'add_hf_site_link', 'created_building', 'defeated']) {
  if (!events.length) return '<p class="muted">No recorded events.</p>';
  return `<div class="timeline">` + events.map(ev =>
    `<div class="tl-item ${majorTypes.includes(ev.type) ? 'major' : ''}">
       <span class="tl-year">${ev.year != null ? 'Y' + ev.year : '#' + ev.id}</span>
       <span class="tl-desc">${evDesc(ev)}</span>
     </div>`).join('') + `</div>`;
}

// ---------------------------------------------------------------- colors

const REGION_COLORS = {
  Ocean: '#1c3a5e', Wetland: '#2a4a3c', Mountains: '#4c4639', Grassland: '#3d5c2e',
  Forest: '#1f422c', Hills: '#57503a', 'Glacial Mountain': '#3a4a5c', Tundra: '#495a48',
  Desert: '#6b5b34', 'Rain Forest': '#1d5038', Savanna: '#5b5b2e', Shrubland: '#4a5038',
  'empty ocean': '#15283e',
};
const RACE_COLORS = {
  DWARF: '#e0a050', HUMAN: '#7ab8e0', ELF: '#7fd08a', GOBLIN: '#e0705f',
  KOBOLD: '#d6c46a', TROGLODYTE: '#b09a8a',
};
const CIV_SITE = new Set(['fortress', 'town', 'hamlet', 'camp', 'fort', 'cave', 'vault', 'labyrinth', 'hillocks', 'tomb']);
function regionColor(type) { return REGION_COLORS[type] || '#3a3f4a'; }
function siteColor(s) {
  if (!CIV_SITE.has(s.type)) return '#c05a4a'; // monster/unknown lairs
  const race = s.race || '';
  return RACE_COLORS[race] || '#b8c4d8';
}

// ---------------------------------------------------------------- views

const routes = [];
function route(pattern, fn) {
  const rx = new RegExp('^' + pattern.replace(/:[^/]+/g, '(\\d+)') + '$');
  routes.push({ rx, fn });
}

// ---- overview
route('/overview', async () => {
  const w = await getJSON('/api/world');
  const races = w.races.slice(0, 10);
  const maxRace = races[0]?.count || 1;
  content.innerHTML = `
    <h2>World Overview</h2>
    <div class="sub">${esc(w.meta.source_file)} · imported ${esc(w.meta.imported_at)}</div>
    <div class="cards">
      <div class="card"><div class="num">${w.counts.figures}</div><div class="lbl">Historical figures</div></div>
      <div class="card"><div class="num">${w.living}</div><div class="lbl">Still living</div></div>
      <div class="card"><div class="num">${w.counts.events}</div><div class="lbl">Events</div></div>
      <div class="card"><div class="num">${w.counts.sites}</div><div class="lbl">Sites</div></div>
      <div class="card"><div class="num">${w.counts.entities}</div><div class="lbl">Peoples &amp; groups</div></div>
      <div class="card"><div class="num">${w.counts.regions}</div><div class="lbl">Regions</div></div>
      <div class="card"><div class="num">${w.counts.artifacts}</div><div class="lbl">Artifacts</div></div>
      <div class="card"><div class="num">${w.counts.event_collections}</div><div class="lbl">Stories &amp; wars</div></div>
    </div>
    <div class="panel"><h3>Ages</h3>
      <div class="timeline">${w.eras.map(e => `<div class="tl-item major"><span class="tl-year">Y${e.startYear}</span><span class="tl-desc"><b>${esc(e.name)}</b> begins</span></div>`).join('')}</div>
      <div class="small muted">Recorded history spans years ${w.yearMin}–${w.yearMax}.</div>
    </div>
    <div class="cols2">
      <div class="panel"><h3>Deadliest beings</h3>
        <table class="list">${w.topKills.map(k => `<tr class="click" onclick="location.hash='#/figures/${k.id}'"><td>${figLink(k.id)}</td><td class="right">${raceChip('', '')}${esc(k.raceDisplay)}</td><td class="right mono" style="color:var(--danger)">${k.kills} kills</td></tr>`).join('')}</table>
      </div>
      <div class="panel"><h3>Peoples of the world</h3>
        <div class="skills">${races.map(r => `<div class="skill-row"><span>${raceChip(r.race, r.raceDisplay)}</span><div class="skill-bar"><i style="width:${(r.count / maxRace * 100).toFixed(0)}%;background:${RACE_COLORS[r.race] || 'var(--accent2)'}"></i></div><span class="mono muted">${r.count}</span></div>`).join('')}</div>
      </div>
    </div>`;
});

// ---- map
route('/map', async (params, url) => {
  const m = await getJSON('/api/map');
  if (m.compact) {
    const tileImg = await loadWorldMapImage();
    return drawBiomeMap(m, url.searchParams.get('focus'), url.searchParams.get('n'), tileImg);
  }
  const regions = (await getJSON('/api/regions')).regions;
  const byId = Object.fromEntries(regions.map(r => [r.id, r]));
  content.innerHTML = `
    <h2>World Map</h2>
    <div class="sub">Region tiles are placed by the recorded coordinates of events that happened in them; sites sit at their true map coordinates.</div>
    <div id="mapwrap">
      <canvas id="map"></canvas>
      <div id="maptip"></div>
    </div>
    <div id="legend"></div>`;
  drawMap(m, byId);
});

// biome palette derived from biome names (index = DFHack biome_type)
const BIOME_LIST = [
  'Mountain', 'Glacier', 'Tundra',
  'Temperate Freshwater Swamp', 'Temperate Saltwater Swamp',
  'Temperate Freshwater Marsh', 'Temperate Saltwater Marsh',
  'Tropical Freshwater Swamp', 'Tropical Saltwater Swamp', 'Mangrove Swamp',
  'Tropical Freshwater Marsh', 'Tropical Saltwater Marsh',
  'Taiga', 'Temperate Coniferous Forest', 'Temperate Broadleaf Forest',
  'Tropical Coniferous Forest', 'Tropical Dry Broadleaf Forest',
  'Tropical Moist Broadleaf Forest',
  'Temperate Grassland', 'Temperate Savanna', 'Temperate Shrubland',
  'Tropical Grassland', 'Tropical Savanna', 'Tropical Shrubland',
  'Badlands', 'Rocky Wasteland', 'Sand Desert',
  'Tropical Ocean', 'Temperate Ocean', 'Arctic Ocean',
  'Temperate Freshwater Pool', 'Temperate Brackish Pool', 'Temperate Saltwater Pool',
  'Tropical Freshwater Pool', 'Tropical Brackish Pool', 'Tropical Saltwater Pool',
  'Temperate Freshwater Lake', 'Temperate Brackish Lake', 'Temperate Saltwater Lake',
  'Tropical Freshwater Lake', 'Tropical Brackish Lake', 'Tropical Saltwater Lake',
  'Temperate Freshwater River', 'Temperate Brackish River', 'Temperate Saltwater River',
  'Tropical Freshwater River', 'Tropical Brackish River', 'Tropical Saltwater River',
  'Underground Water', 'Underground Chasm', 'Magma Sea',
];
const BIOME_NAMES = BIOME_LIST;
function biomeColor(b) {
  const n = BIOME_NAMES[b] || '';
  if (/^Mountain$/.test(n)) return '#5a6b7a';
  if (/Glacier/.test(n)) return '#dfe9ef';
  if (/Tundra/.test(n)) return '#9fbcc2';
  if (/Swamp/.test(n)) return /Tropical/.test(n) ? '#4c7048' : '#5a7a50';
  if (/Marsh/.test(n)) return /Tropical/.test(n) ? '#6d8f5e' : '#7a9370';
  if (/Taiga/.test(n)) return '#3f6b52';
  if (/Conifer/.test(n)) return /Tropical/.test(n) ? '#2f7a4a' : '#2f6b45';
  if (/Dry Broadleaf/.test(n)) return '#7a8a45';
  if (/Moist Broadleaf/.test(n)) return '#1f7a3f';
  if (/Broadleaf/.test(n)) return '#4a8a4f';
  if (/Grassland/.test(n)) return /Tropical/.test(n) ? '#7ab858' : '#8fae5a';
  if (/Savanna/.test(n)) return /Tropical/.test(n) ? '#95b05a' : '#a8a860';
  if (/Shrubland/.test(n)) return /Tropical/.test(n) ? '#8aa05e' : '#9a9a6a';
  if (/Badlands/.test(n)) return '#a05a3a';
  if (/Rocky/.test(n)) return '#8a8a8a';
  if (/Sand/.test(n)) return '#d9c07a';
  if (/Ocean/.test(n)) return /Arctic/.test(n) ? '#7fa8c8' : /Tropical/.test(n) ? '#1f6f95' : '#2a5f7f';
  if (/Pool/.test(n)) return /Tropical/.test(n) ? '#4fb8c8' : '#6fa8b8';
  if (/Lake/.test(n)) return /Tropical/.test(n) ? '#2fa8c0' : '#3f8fa8';
  if (/River/.test(n)) return /Tropical/.test(n) ? '#42c0d8' : '#5ab0c8';
  if (/Magma/.test(n)) return '#c85a1a';
  if (/Chasm/.test(n)) return '#0a0f18';
  if (/Underground/.test(n)) return '#1a2a3a';
  return '#3a3f4a';
}
const ELEV_STOPS = [[0, [56, 102, 74]], [25, [122, 158, 84]], [45, [214, 190, 106]], [62, [176, 128, 78]], [80, [208, 196, 176]], [100, [242, 244, 242]]];
function elevRGB(e) {
  e = Math.max(0, Math.min(100, e));
  for (let i = 1; i < ELEV_STOPS.length; i++) {
    const [p1, c1] = ELEV_STOPS[i - 1], [p2, c2] = ELEV_STOPS[i];
    if (e <= p2) {
      const t = (e - p1) / (p2 - p1);
      return [Math.round(c1[0] + (c2[0] - c1[0]) * t), Math.round(c1[1] + (c2[1] - c1[1]) * t), Math.round(c1[2] + (c2[2] - c1[2]) * t)];
    }
  }
  return [242, 244, 242];
}
function elevColor(e) { const c = elevRGB(e); return `rgb(${c[0]},${c[1]},${c[2]})`; }
// Scale an [r,g,b] triple by a light factor.
function shadeRGB(c, f) {
  return `rgb(${Math.min(255, c[0] * f | 0)},${Math.min(255, c[1] * f | 0)},${Math.min(255, c[2] * f | 0)})`;
}

// Blend two #rrggbb colors; t=0 → a, t=1 → b.
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = s => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
// Lighten/darken a #rrggbb base by a hillshade factor (cached parse).
const _shadeCache = new Map();
function shadeHex(hex, f) {
  if (f === 1) return hex;
  let c = _shadeCache.get(hex);
  if (!c) { const p = parseInt(hex.slice(1), 16); c = [(p >> 16) & 255, (p >> 8) & 255, p & 255]; _shadeCache.set(hex, c); }
  return shadeRGB(c, f);
}
const isWater = b => /Ocean|Sea|Lake|Pool|River|Magma/.test(BIOME_NAMES[b] || '');

// Composed DF-tileset world map, if the user has built one (see /api/worldmap).
function loadWorldMapImage() {
  if (!WORLD) return Promise.resolve(null);
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = API + apiUrl('/api/worldmap/' + encodeURIComponent(WORLD));
  });
}


// Smooth coastline: marching squares over a blurred water mask, bilinearly
// sampled at 4x. The mask is a region field rather than a ring, so the
// contour lands exactly on water/land edges and tile-aligned jogs round off.
function strokeCoast(ctx, w, h, grid, s) {
  const f = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) f[i] = isWater(grid[i]) ? 1 : 0;
  const R = 2, t = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let ky = -R; ky <= R; ky++) {
      const yy = y + ky; if (yy < 0 || yy >= h) continue;
      for (let kx = -R; kx <= R; kx++) {
        const xx = x + kx; if (xx < 0 || xx >= w) continue;
        sum += f[yy * w + xx]; n++;
      }
    }
    t[y * w + x] = sum / n;
  }
  const F = 4, W2 = w * F, H2 = h * F;
  const sample = (fx, fy) => {
    const u = Math.min(w - 1, Math.max(0, (fx + 0.5) / F - 0.5));
    const v = Math.min(h - 1, Math.max(0, (fy + 0.5) / F - 0.5));
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const fu = u - x0, fv = v - y0;
    return t[y0 * w + x0] * (1 - fu) * (1 - fv) + t[y0 * w + x1] * fu * (1 - fv)
      + t[y1 * w + x1] * fu * fv + t[y1 * w + x0] * (1 - fu) * fv;
  };
  ctx.beginPath();
  for (let fy = 0; fy < H2; fy++) for (let fx = 0; fx < W2; fx++) {
    const a = sample(fx, fy), b = sample(fx + 1, fy), c = sample(fx + 1, fy + 1), d = sample(fx, fy + 1);
    const idx = (a > .5 ? 8 : 0) | (b > .5 ? 4 : 0) | (c > .5 ? 2 : 0) | (d > .5 ? 1 : 0);
    if (!idx || idx === 15) continue;
    const lerp = (p, q) => (q === p ? 0.5 : (0.5 - p) / (q - p));
    const top = [fx + lerp(a, b), fy], right = [fx + 1, fy + lerp(b, c)];
    const bottom = [fx + lerp(d, c), fy + 1], left = [fx, fy + lerp(a, d)];
    const seg = (p, q) => { ctx.moveTo(p[0] * s, p[1] * s); ctx.lineTo(q[0] * s, q[1] * s); };
    switch (idx) {
      case 1: case 14: seg(left, bottom); break;
      case 2: case 13: seg(bottom, right); break;
      case 3: case 12: seg(left, right); break;
      case 4: case 11: seg(top, right); break;
      case 6: case 9: seg(top, bottom); break;
      case 7: case 8: seg(top, left); break;
      case 5: seg(top, left); seg(bottom, right); break;
      case 10: seg(top, right); seg(left, bottom); break;
    }
  }
  ctx.stroke();
}

function drawBiomeMap(m, focus, fname, tileImg = null) {
  const { w, h } = m.size;
  const regionById = Object.fromEntries(m.regions.map(r => [r.id, r]));
  const grid = new Int32Array(w * h).fill(-1);
  const regionGrid = new Int32Array(w * h).fill(-1);
  const elevGrid = new Int16Array(w * h), evilGrid = new Int16Array(w * h), savageGrid = new Int16Array(w * h);
  for (const [x, y, b, elev, evil, savage, rid, peak, volc] of m.worldTiles) {
    const i = y * w + x;
    grid[i] = b; elevGrid[i] = elev; evilGrid[i] = evil; savageGrid[i] = savage; regionGrid[i] = rid;
  }
  // majority filter: isolated flicker tiles adopt the dominant neighbour
  // biome, so zones read as coherent regions instead of noise
  const dispGrid = Int32Array.from(grid);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, g = grid[i];
    if (g < 0) continue;
    const cnt = new Map();
    for (let ky = -1; ky <= 1; ky++) for (let kx = -1; kx <= 1; kx++) {
      const xx = x + kx, yy = y + ky;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const v = grid[yy * w + xx];
      if (v >= 0) cnt.set(v, (cnt.get(v) || 0) + 1);
    }
    if ((cnt.get(g) || 0) < 5) {
      let best = g, bn = 0;
      for (const [v, n] of cnt) if (n > bn) { bn = n; best = v; }
      dispGrid[i] = best;
    }
  }
  // Relief shading: finite-difference normals from raw elevation, lit from
  // the NW. Land only — water keeps its depth shading.
  const shadeGrid = new Float32Array(w * h).fill(1);
  {
    const K = 6, LZ = 1.6, INV = 1 / Math.sqrt(2 + LZ * LZ);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (isWater(grid[i])) continue;
      const eL = x > 0 ? elevGrid[i - 1] : elevGrid[i];
      const eR = x < w - 1 ? elevGrid[i + 1] : elevGrid[i];
      const eU = y > 0 ? elevGrid[i - w] : elevGrid[i];
      const eD = y < h - 1 ? elevGrid[i + w] : elevGrid[i];
      const dx = eR - eL, dy = eD - eU;
      const lum = (dx + dy + K * LZ) * INV / Math.sqrt(dx * dx + dy * dy + K * K);
      shadeGrid[i] = Math.max(.5, Math.min(1.25, .6 + .55 * lum));
    }
  }
  const peakAt = new Map(), constrAt = new Map(), riverAt = new Map(), siteAt = new Map();
  for (const p of m.peaks) peakAt.set(`${p.x},${p.y}`, p);
  for (const c of m.constructions) {
    const k = `${c.x},${c.y}`;
    if (!constrAt.has(k)) constrAt.set(k, []);
    constrAt.get(k).push(c);
  }
  for (const r of m.rivers) for (const [x, y] of r.pts) if (!riverAt.has(`${x},${y}`)) riverAt.set(`${x},${y}`, r);
  for (const s of m.sites) if (s.x != null && s.y != null) siteAt.set(`${s.x},${s.y}`, s);

  let mode = tileImg ? 'tiles' : 'biome', showRegions = false;
  content.innerHTML = `
    <h2>World Map</h2>
    <div class="sub">Biome terrain from the DFHack map export — ${w}×${h} tiles, relief-shaded from elevation. Rivers, peaks, sites and world constructions marked; click a tile for its region or site.</div>
    <div class="toolbar" id="mapmodes">
      ${tileImg ? '<button data-mode="tiles" class="primary">Game tiles</button>' : ''}
      <button data-mode="biome"${tileImg ? '' : ' class="primary"'}>Biomes</button>
      <button data-mode="elev">Elevation</button>
      <button data-mode="evil">Evilness</button>
      <button data-mode="savage">Savagery</button>
      <button id="toggleRegions">▦ Regions</button>
    </div>
    ${tileImg ? '' : `<div class="panel">
      <h3>DF world-map tiles</h3>
      <p class="muted small">Rebuild the map with Dwarf Fortress's own tileset: save your DF install path once, then compose the map PNG. Needs Python + Pillow and a source checkout.</p>
      <div class="toolbar"><input id="dfpath" type="text" placeholder="Path to your Dwarf Fortress install folder" style="flex:1;min-width:260px">
        <button id="composeBtn" class="primary">Save &amp; compose</button></div>
      <div id="composeStatus" class="small muted"></div>
    </div>`}
    <div id="mapwrap">
      <canvas id="map"></canvas>
      <div id="maptip"></div>
    </div>
    <div id="legend"></div>`;

  const canvas = $('#map'), tip = $('#maptip');
  const dpr = window.devicePixelRatio || 1;
  const size = canvas.clientWidth || 800;
  canvas.width = size * dpr; canvas.height = size * dpr;
  const ctx = canvas.getContext('2d');
  const off = document.createElement('canvas');
  off.width = w * 8; off.height = h * 8;
  const octx = off.getContext('2d');
  const tile = size / w;

  // Ocean depth shading: water-tile elevation rises with depth, so blend each
  // water biome toward deep-navy by its relative depth.
  let wMin = Infinity, wMax = -Infinity, lMin = Infinity, lMax = -Infinity;
  for (let i = 0; i < w * h; i++) {
    const e = elevGrid[i];
    if (isWater(grid[i])) { if (e < wMin) wMin = e; if (e > wMax) wMax = e; }
    else { if (e < lMin) lMin = e; if (e > lMax) lMax = e; }
  }
  const waterShade = (b, t) => {
    const base = biomeColor(b);
    if (!isWater(b)) return base;
    return mixHex(base, '#050e1a', 0.3 + (t == null ? 0.5 : t) * 0.6);
  };
  // Elevation-mode water: blue shelf deepening to navy with depth.
  const waterElev = t => mixHex('#2f6f96', '#0a1622', 0.1 + (t == null ? 0.5 : t) * 0.65);
  function paint() {
    octx.clearRect(0, 0, w * 8, h * 8);
    if (mode !== 'tiles') {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, b = dispGrid[i];
        if (mode === 'biome') octx.fillStyle = isWater(b) ? waterShade(b, wMax > wMin ? (elevGrid[i] - wMin) / (wMax - wMin) : 0.5) : shadeHex(biomeColor(b), shadeGrid[i]);
        else if (mode === 'elev') octx.fillStyle = isWater(b) ? waterElev(wMax > wMin ? (elevGrid[i] - wMin) / (wMax - wMin) : 0.5) : shadeRGB(elevRGB(lMax > lMin ? (elevGrid[i] - lMin) / (lMax - lMin) * 100 : 50), shadeGrid[i]);
        else if (mode === 'evil') {
          octx.fillStyle = shadeHex(biomeColor(b), shadeGrid[i]); octx.fillRect(x * 8, y * 8, 8, 8);
          const e = evilGrid[i];
          octx.fillStyle = e > 50 ? `rgba(150,20,45,${(e - 50) / 50 * .65})`
                                   : `rgba(240,215,120,${(50 - e) / 50 * .28})`;
        } else {
          octx.fillStyle = shadeHex(biomeColor(b), shadeGrid[i]); octx.fillRect(x * 8, y * 8, 8, 8);
          octx.fillStyle = `rgba(70,40,15,${savageGrid[i] / 100 * .5})`;
        }
        octx.fillRect(x * 8, y * 8, 8, 8);
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = mode !== 'tiles';
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, size, size);
    if (mode === 'tiles' && tileImg) ctx.drawImage(tileImg, 0, 0, w * 16, h * 16, 0, 0, size, size);
    else ctx.drawImage(off, 0, 0, w * 8, h * 8, 0, 0, size, size);
    if (mode !== 'tiles') {
      // smooth coastline keeps the crisp fill readable as a map
      ctx.strokeStyle = 'rgba(12,18,26,.45)';
      ctx.lineWidth = 1;
      strokeCoast(ctx, w, h, dispGrid, tile / 4);
      // rivers: only substantial waterways, drawn light — the recorded
      // paths are mostly 2-6 tile snippets that read as maze clutter
      const RIVER_MIN_PTS = 12;
      if (m.rivers && m.rivers.length) {
        ctx.strokeStyle = 'rgba(126,190,214,.55)';
        ctx.lineWidth = Math.max(.75, tile * .18);
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.beginPath();
        for (const r of m.rivers) {
          const pts = r.pts;
          if (!pts || pts.length < RIVER_MIN_PTS) continue;
          ctx.moveTo((pts[0][0] + .5) * tile, (pts[0][1] + .5) * tile);
          for (let k = 1; k < pts.length; k++) ctx.lineTo((pts[k][0] + .5) * tile, (pts[k][1] + .5) * tile);
        }
        ctx.stroke();
      }
    }
    if (showRegions) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, r = regionGrid[i];
        if (r < 0) continue;
        if (x + 1 >= w || regionGrid[i + 1] !== r) { ctx.moveTo((x + 1) * tile, y * tile); ctx.lineTo((x + 1) * tile, (y + 1) * tile); }
        if (y + 1 >= h || regionGrid[i + w] !== r) { ctx.moveTo(x * tile, (y + 1) * tile); ctx.lineTo((x + 1) * tile, (y + 1) * tile); }
      }
      ctx.stroke();
    }
    // markers
    ctx.textAlign = 'center';
    for (const p of m.peaks) {
      const cx = (p.x + .5) * tile, cy = (p.y + .5) * tile;
      ctx.font = `${Math.max(8, tile * 1.1)}px sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.fillText('▲', cx, cy + tile * 0.4);
    }
    for (const [k, cs] of constrAt) {
      const [x, y] = k.split(',').map(Number);
      const cx = (x + .5) * tile, cy = (y + .5) * tile;
      ctx.fillStyle = '#e0b04f';
      ctx.strokeStyle = '#6a5020';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const r = Math.max(2.5, tile * .38);
      ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    if (mode !== 'tiles') for (const [k, s] of siteAt) {
      const [x, y] = k.split(',').map(Number);
      const cx = (x + .5) * tile, cy = (y + .5) * tile;
      const r = Math.max(2.5, tile * .4);
      if (CIV_SITE.has(s.type)) {
        ctx.fillStyle = '#e0d3b0'; ctx.strokeStyle = '#8a7a50';
        ctx.beginPath();
        ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy + r * .8); ctx.lineTo(cx - r, cy + r * .8);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      } else {
        ctx.fillStyle = '#e0705f'; ctx.strokeStyle = '#7a2a1f';
        ctx.beginPath(); ctx.arc(cx, cy, r * .8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    legend();
  }

  function legend() {
    const L = [];
    if (mode === 'tiles') {
      L.push(`<span class="muted">DF world-map tileset — composed from your install</span>`);
    } else if (mode === 'biome') {
      const counts = new Map();
      for (const t of m.worldTiles) counts.set(t[2], (counts.get(t[2]) || 0) + 1);
      L.push(`<span class="muted">key:</span>`);
      for (const [b, n] of [...counts.entries()].sort((a, c) => c[1] - a[1]))
        L.push(`<span title="${n} tiles"><span class="sw" style="background:${waterShade(b, 0.5)}"></span>${esc(BIOME_NAMES[b] || b)} <span class="muted">${n}</span></span>`);
    } else if (mode === 'elev') {
      L.push(`<span><span class="sw" style="background:${elevColor(10)}"></span>lowlands</span>
              <span><span class="sw" style="background:${elevColor(50)}"></span>uplands</span>
              <span><span class="sw" style="background:${elevColor(70)}"></span>highlands</span>
              <span><span class="sw" style="background:${elevColor(95)}"></span>peaks</span>
              <span><span class="sw" style="background:${waterElev(0.4)}"></span>water, darker = deeper</span>`);
    } else if (mode === 'evil') {
      L.push(`<span><span class="sw" style="background:#7a1430"></span>sinister</span>
              <span><span class="sw" style="background:#efe0a0"></span>holy</span>
              <span class="muted">darker red = more evil tiles</span>`);
    } else {
      L.push(`<span><span class="sw" style="background:#46280f"></span>savage</span>
              <span class="muted">darker = more untamed wilderness</span>`);
    }
    L.push(`<span style="color:#fff">▲ mountain peak</span>
            <span style="color:#e0b04f">◆ world construction</span>
            <span style="color:#78d2f0">— river</span>`);
    if (mode !== 'tiles') L.push(`<span style="color:#e0d3b0">△ civilized site</span>
            <span style="color:#e0705f">● lair</span>`);
    $('#legend').innerHTML = L.join('');
  }

  paint();
  if (focus) {
    const [fx, fy] = String(focus).split(',').map(Number);
    if (Number.isFinite(fx) && Number.isFinite(fy) && fx >= 0 && fy >= 0 && fx < w && fy < h) {
      const cx = (fx + .5) * tile, cy = (fy + .5) * tile, r = Math.max(9, tile * 1.6);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#e0b04f';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      if (fname) {
        ctx.font = '600 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        const tw = ctx.measureText(fname).width, ty = cy - r - 5;
        ctx.fillStyle = 'rgba(0,0,0,.6)';
        ctx.fillRect(cx - tw / 2 - 5, ty - 12, tw + 10, 17);
        ctx.fillStyle = '#e0b04f';
        ctx.fillText(fname, cx, ty + 1);
      }
    }
  }
  $('#mapmodes').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'toggleRegions') {
      showRegions = !showRegions;
      b.classList.toggle('primary', showRegions);
      paint(); return;
    }
    if (!b.dataset.mode) return;
    mode = b.dataset.mode;
    for (const x of $('#mapmodes').querySelectorAll('[data-mode]')) x.classList.toggle('primary', x === b);
    paint();
  });

  const composeBtn = $('#composeBtn');
  if (composeBtn) composeBtn.addEventListener('click', async () => {
    const st = $('#composeStatus'), dfp = $('#dfpath').value.trim();
    if (!dfp) { st.textContent = 'Enter your Dwarf Fortress install path first.'; return; }
    composeBtn.disabled = true;
    try {
      st.textContent = 'Saving DF path…';
      await getJSON('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dfPath: dfp }) });
      st.textContent = 'Composing map from DF tiles — a few seconds…';
      const j = await getJSON('/api/world/' + encodeURIComponent(WORLD) + '/compose-map', { method: 'POST' });
      st.textContent = 'Done. ' + (j.log || '');
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      st.textContent = 'Error: ' + e.message;
      composeBtn.disabled = false;
    }
  });

  function hit(ev) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((ev.clientX - rect.left) / tile);
    const y = Math.floor((ev.clientY - rect.top) / tile);
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    return { x, y, i: y * w + x };
  }
  canvas.addEventListener('mousemove', ev => {
    const hP = hit(ev); if (!hP) return;
    const { x, y, i } = hP;
    const lines = [`<b>${esc(BIOME_NAMES[grid[i]] || 'unknown')}</b> · tile ${x},${y}`,
      `elev ${elevGrid[i]} · evil ${evilGrid[i]} · savage ${savageGrid[i]}`];
    const p = peakAt.get(`${x},${y}`);
    if (p) lines.push(`▲ <b>${esc(p.name)}</b> · ${p.height} units high`);
    const rv = riverAt.get(`${x},${y}`);
    if (rv && rv.name) lines.push(`river ${esc(rv.name)}`);
    const cs = constrAt.get(`${x},${y}`);
    for (const c of (cs || [])) lines.push(`◆ <b>${esc(c.name)}</b> <span class="muted">${esc(c.type)}</span>`);
    const st = siteAt.get(`${x},${y}`);
    if (st) lines.push(`${CIV_SITE.has(st.type) ? '△' : '●'} <b>${esc(st.name)}</b> <span class="muted">${esc(st.type)}</span>`);
    const reg = regionById[regionGrid[i]];
    if (reg) lines.push(`<span style="color:var(--accent2)">${esc(reg.name)}</span>${reg.evilness ? ` · <span class="chip">${esc(reg.evilness)}</span>` : ''}`);
    tip.innerHTML = lines.join('<br>');
    tip.style.display = 'block';
    const wrap = $('#mapwrap').getBoundingClientRect();
    tip.style.left = Math.min(ev.clientX - wrap.left + 14, wrap.width - 300) + 'px';
    tip.style.top = (ev.clientY - wrap.top + 14) + 'px';
  });
  canvas.addEventListener('mouseleave', () => tip.style.display = 'none');
  canvas.addEventListener('click', ev => {
    const hP = hit(ev); if (!hP) return;
    const st = siteAt.get(`${hP.x},${hP.y}`);
    if (st) { location.hash = `#/sites/${st.id}`; return; }
    const rid = regionGrid[hP.i];
    if (rid >= 0) location.hash = `#/regions/${rid}`;
  });
}

function drawMap(m, regionById) {
  const canvas = $('#map');
  const tip = $('#maptip');
  const maxC = Math.max(15, ...m.sites.map(s => s.x ?? 0), ...m.sites.map(s => s.y ?? 0),
    ...m.tiles.map(t => t.x), ...m.tiles.map(t => t.y));
  const N = maxC + 1; // world tile grid
  const dpr = window.devicePixelRatio || 1;
  const size = canvas.clientWidth || 800;
  canvas.width = size * dpr; canvas.height = size * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const tile = size / N;

  const tiles = new Map();
  for (const t of m.tiles) tiles.set(`${t.x},${t.y}`, t);

  // base ocean-ish grid
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const t = tiles.get(`${x},${y}`);
    const reg = t && regionById[t.regionId];
    ctx.fillStyle = reg ? regionColor(reg.type) : '#101822';
    ctx.fillRect(x * tile, y * tile, tile - 1, tile - 1);
    if (!reg) {
      ctx.fillStyle = 'rgba(132,147,171,.25)';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('·', x * tile + tile / 2, y * tile + tile / 2);
    }
  }

  // region labels at centroids
  ctx.textAlign = 'center';
  for (const r of m.regions) {
    if (r.cx == null) continue;
    const cx = (r.cx + 0.5) * tile, cy = (r.cy + 0.5) * tile;
    ctx.font = '600 11px sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    const wpx = ctx.measureText(r.name).width;
    ctx.fillRect(cx - wpx / 2 - 4, cy - 8, wpx + 8, 15);
    ctx.fillStyle = '#e6ddc2';
    ctx.fillText(r.name, cx, cy + 3);
  }

  // sites
  for (const s of m.sites) {
    if (s.x == null) continue;
    const cx = (s.x + 0.5) * tile, cy = (s.y + 0.5) * tile;
    const civilized = CIV_SITE.has(s.type);
    ctx.beginPath();
    const col = civilized ? '#e0d3b0' : '#e0705f';
    ctx.fillStyle = col;
    ctx.strokeStyle = civilized ? '#8a7a50' : '#7a2a1f';
    if (civilized) {
      ctx.moveTo(cx, cy - 6); ctx.lineTo(cx + 5, cy + 4); ctx.lineTo(cx - 5, cy + 4); ctx.closePath();
    } else {
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    }
    ctx.fill(); ctx.lineWidth = 1.2; ctx.stroke();
  }

  // legend
  const types = [...new Set(m.regions.map(r => r.type))];
  $('#legend').innerHTML =
    types.map(t => `<span><span class="sw" style="background:${regionColor(t)}"></span>${esc(t)}</span>`).join('') +
    `<span><span class="sw" style="background:#e0d3b0;border-radius:0;clip-path:polygon(50% 0,100% 100%,0 100%)"></span>Civilized site</span>
     <span><span class="sw" style="background:#e0705f;border-radius:50%"></span>Lair</span>
     <span class="muted">dark tiles: no recorded history</span>`;

  // hover + click
  function hit(ev) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((ev.clientX - rect.left) / tile);
    const y = Math.floor((ev.clientY - rect.top) / tile);
    const site = m.sites.find(s => s.x === x && s.y === y);
    const t = tiles.get(`${x},${y}`);
    return { x, y, site, tile: t && regionById[t.regionId] };
  }
  canvas.addEventListener('mousemove', ev => {
    const h = hit(ev);
    const lines = [];
    if (h.site) lines.push(`<b>${esc(h.site.name)}</b><br>${esc(h.site.type)} · tile ${h.x},${h.y}`);
    if (h.tile) lines.push(`<span style="color:var(--accent2)">${esc(h.tile.name)}</span> · ${esc(h.tile.type)} · ${h.tile.events ?? 0} events`);
    if (!lines.length) lines.push(`tile ${h.x},${h.y} · unexplored`);
    tip.innerHTML = lines.join('<br>');
    tip.style.display = 'block';
    const wrap = $('#mapwrap').getBoundingClientRect();
    tip.style.left = Math.min(ev.clientX - wrap.left + 14, wrap.width - 280) + 'px';
    tip.style.top = (ev.clientY - wrap.top + 14) + 'px';
  });
  canvas.addEventListener('mouseleave', () => tip.style.display = 'none');
  canvas.addEventListener('click', ev => {
    const h = hit(ev);
    if (h.site) location.hash = `#/sites/${h.site.id}`;
    else if (h.tile) location.hash = `#/regions/${h.tile.id}`;
  });
}

// ---- back-navigation memory ----
// Detail pages' back arrow returns to the exact list URL the user came from
// (filters and sort included) instead of a reset one. Each list route
// registers itself as the return target for the detail pages it links to;
// sessionStorage keeps it per tab and survives reloads.
function rememberBack(key) {
  try { sessionStorage.setItem('legends.back.' + key, location.hash); } catch { /* storage off */ }
}
function backHref(key, fallback) {
  try { const v = sessionStorage.getItem('legends.back.' + key); if (v) return v; } catch { /* ignore */ }
  return fallback;
}
// ---- figures list
route('/figures', async (params, url) => {
  rememberBack('figure');
  const { sort, dir } = readSort(url);
  const p = qsFrom(url, FIG_KEYS);
  p.set('civilized', '1'); p.set('sort', sort); p.set('dir', dir);
  const base = `/api/figures?${p}`;
  const d = await getJSON(`${base}&limit=300`);
  const races = (await getJSON('/api/world')).races.filter(r => ['DWARF', 'HUMAN', 'ELF', 'GOBLIN'].includes(r.race));
  content.innerHTML = `
    <h2>Historical Figures</h2>
    <div class="sub">Every being the legends remember by name.</div>
    ${fBar(figFilters(races, d.options), url)}
    <div class="toolbar"><span class="count">${d.total} figures</span></div>
    ${figTable(d.figures, { sort, dir })}`;
  bindFBar('#/figures', { civilized: '1', sort, dir });
  bindSort(sort, dir, '#/figures', Object.fromEntries(qsFrom(url, FIG_KEYS)));
  attachFigPager(base, 300, d.figures.length, d.total);
});

const FIG_COLS = [
  { key: 'name', label: 'Name' },
  { key: 'people', label: 'Race' },
  { key: 'role', label: 'Role' },
  { key: 'born', label: 'Born' },
  { key: 'died', label: 'Died' },
];

function srtTh(label, key, sortable) {
  if (!sortable) return `<th>${label}</th>`;
  const active = sortable.sort === key;
  const arr = active ? (sortable.dir === 'asc' ? '▲' : '▼') : '⇅';
  return `<th class="sortable${active ? ' active' : ''}" data-sort="${key}" title="Sort by ${label.toLowerCase()}"><span>${label}</span><span class="arr">${arr}</span></th>`;
}

function bindSort(sort, dir, path, params) {
  for (const th of content.querySelectorAll('th.sortable')) {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      const nd = sort === col && dir === 'asc' ? 'desc' : 'asc';
      const p = new URLSearchParams(params);
      p.set('sort', col); p.set('dir', nd);
      location.hash = `${path}?${p}`;
    });
  }
}

function readSort(url) {
  return {
    sort: url.searchParams.get('sort') || '',
    dir: url.searchParams.get('dir') === 'desc' ? 'desc' : 'asc',
  };
}

// ---- list filter bar ----
// Per-column filter controls shared by the list routes. One entry per
// filterable column: { k, label, type: 'text'|'select'|'range', options?, ph? }.
// Values live in URL search params (shareable, back-button safe); editing a
// control re-renders the route. `keep` carries params that must survive
// (sort, dir, civilized, type…).
function fBar(filters, url) {
  const val = k => url.searchParams.get(k) || '';
  const opt = o => (typeof o === 'string' ? { v: o, l: o } : o);
  const ctl = f => {
    if (f.type === 'select') {
      const cur = val(f.k);
      return `<select data-fk="${f.k}" aria-label="${esc(f.label)} filter"><option value="">All</option>${
        (f.options || []).map(o => { const { v, l } = opt(o); return `<option ${v === cur ? 'selected' : ''} value="${esc(v)}">${esc(l)}</option>`; }).join('')}</select>`;
    }
    if (f.type === 'range')
      return `<span class="frange"><input type="number" data-fk="${f.k}_min" value="${esc(val(f.k + '_min'))}" placeholder="min" aria-label="${esc(f.label)} minimum"><span>–</span><input type="number" data-fk="${f.k}_max" value="${esc(val(f.k + '_max'))}" placeholder="max" aria-label="${esc(f.label)} maximum"></span>`;
    return `<input type="text" data-fk="${f.k}" value="${esc(val(f.k))}" placeholder="${esc(f.ph || f.label)}" aria-label="${esc(f.label)} filter">`;
  };
  const dirty = filters.some(f => (f.type === 'range' ? val(f.k + '_min') || val(f.k + '_max') : val(f.k)));
  return `<div class="toolbar fbar">${
    filters.map(f => `<label class="f"><span>${esc(f.label)}</span>${ctl(f)}</label>`).join('')
  }${dirty ? '<button data-fclear>Clear filters</button>' : ''}</div>`;
}

// Wire a rendered .fbar: any change (or Enter in a text box) re-renders the
// route with the filter params; Clear drops them, keeping `keep`.
function bindFBar(path, keep) {
  const bar = content.querySelector('.fbar');
  if (!bar) return;
  const go = clear => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(keep || {})) if (v !== '' && v != null) p.set(k, v);
    if (!clear) for (const el of bar.querySelectorAll('[data-fk]')) {
      const v = el.value.trim();
      if (v) p.set(el.dataset.fk, v);
    }
    const qs = p.toString();
    location.hash = qs ? `${path}?${qs}` : path;
  };
  bar.addEventListener('change', () => go(false));
  bar.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); go(false); }
  });
  bar.querySelector('[data-fclear]')?.addEventListener('click', () => go(true));
}

// Query string carrying only the listed keys that are present in `url`.
function qsFrom(url, keys) {
  const p = new URLSearchParams();
  for (const k of keys) { const v = url.searchParams.get(k); if (v) p.set(k, v); }
  return p;
}
const emptyRow = n => `<tr><td colspan="${n}" class="muted">Nothing found.</td></tr>`;

// Filter spec + URL keys for the figure-backed lists (figures, creatures).
const FIG_KEYS = ['race', 'q', 'alive', 'role', 'born_min', 'born_max', 'died_min', 'died_max'];
function figFilters(races, options) {
  return [
    { k: 'q', label: 'Name', type: 'text', ph: 'name contains…' },
    { k: 'race', label: 'Race', type: 'select', options: races.map(r => ({ v: r.race, l: `${r.raceDisplay} (${r.count})` })) },
    { k: 'role', label: 'Role', type: 'select', options: (options && options.role) || [] },
    { k: 'born', label: 'Born', type: 'range' },
    { k: 'died', label: 'Died', type: 'range' },
    { k: 'alive', label: 'Status', type: 'select', options: [{ v: '1', l: 'Living only' }, { v: 'dead', l: 'Dead only' }] },
  ];
}

// ---- Dwarven surname gloss (public/langdict.js — generated from the game's
// language files by tools/gen_lang_dict.js) ----
// Legends exports store surnames as the ENGLISH translation of a two-word
// compound in the figure's language; first names stay in-language. Split the
// surname against the game's own surface-form vocabulary and show the
// in-language compound in brackets beside it. The bracket is a word-by-word
// reconstruction — the export never contains the original string.
const LD_LANG = { DWARF: 'd', HUMAN: 'h', ELF: 'e', GOBLIN: 'g' };
let ldIndex = null;   // surface form -> [{i, cls, front, rear}]
function ldInit() {
  if (ldIndex || typeof LANGDICT === 'undefined') return;
  ldIndex = new Map();
  LANGDICT.words.forEach((w, i) => {
    for (const [f, cls, front, rear] of w.f) {
      const e = ldIndex.get(f);
      if (e) e.push({ i, cls, front, rear }); else ldIndex.set(f, [{ i, cls, front, rear }]);
    }
  });
}
// Split a surname token into two vocabulary surface forms, ranked by
// compound-role fit (front modifier / rear head). Measured 100% coverage
// over ~50k surnames in the region9/region11 sample worlds.
function ldSplit(tok) {
  ldInit();
  if (!ldIndex) return null;
  const s = tok.toLowerCase(), n = s.length;
  let best = null;
  for (let i = 1; i < n; i++) {
    const a = ldIndex.get(s.slice(0, i)), b = ldIndex.get(s.slice(i));
    if (!a || !b) continue;
    const score = (a.some(e => e.front) ? 2 : 0) + (b.some(e => e.rear) ? 1 : 0);
    if (!best || score > best.score) best = { a, b, score };
    if (score === 3) break;
  }
  return best;
}
// English surname -> "(in-language compound)", or '' when unavailable
// (no langdict, non-compound name; creatures default to Dwarven — the
// naming civilization isn't always their race).
function ldGloss(name, race) {
  if (typeof LANGDICT === 'undefined') return '';
  const toks = String(name || '').split(/\s+/);
  if (toks.length < 2 || toks[1].toLowerCase() === 'the') return '';
  const seg = ldSplit(toks[1]);
  if (!seg) return '';
  const code = LD_LANG[race] || 'd';
  const tr = list => {
    for (const e of list) { const t = LANGDICT.words[e.i].t[code]; if (t) return t; }
    return null;
  };
  const w1 = tr(seg.a), w2 = tr(seg.b);
  return w1 && w2 ? `(${w1}${w2})` : '';
}
function nameGloss(f) {
  const g = ldGloss(f.name, f.race);
  return g ? ` <span class="muted small">${esc(g)}</span>` : '';
}
function figRows(rows) {
  return rows.map(f => `<tr class="click" onclick="location.hash='#/figures/${f.id}'">
    <td>${f.sex === 'F' ? '♀' : f.sex === 'M' ? '♂' : '∗'} <b>${esc(f.name)}</b>${nameGloss(f)}</td>
    <td>${raceChip(f.race, f.raceDisplay)}</td>
    <td class="muted">${esc(f.associatedType || '')}</td>
    <td class="mono">${yearStr(f.birthYear)}</td>
    <td class="mono">${f.deathYear == null ? '<span style="color:var(--success)">alive</span>' : f.deathYear}</td>
  </tr>`).join('');
}

function figTable(rows, sortable) {
  if (!rows.length) return '<p class="muted">Nothing found.</p>';
  return `<table class="list"><thead><tr>${FIG_COLS.map(c => srtTh(c.label, c.key, sortable)).join('')}</tr></thead><tbody>
    ${figRows(rows)}</tbody></table>`;
}

// Scrollable list boxes capped at N visible names: wrap a figTable in
// <div class="list-scroll" data-cap-rows="14"> and call applyScrollCaps
// after render. Row height varies with wrapping, so cap at the measured
// height of the first N rows rather than a guessed px value; the sticky
// table head keeps column labels visible while the box scrolls.
function applyScrollCaps(scope = document) {
  for (const el of scope.querySelectorAll('.list-scroll[data-cap-rows]')) {
    const table = el.querySelector('table');
    const rows = table?.tBodies[0] ? [...table.tBodies[0].rows] : [];
    if (!rows.length) { el.style.maxHeight = ''; continue; }
    const n = +el.dataset.capRows || 14;
    const theadH = table.tHead ? table.tHead.getBoundingClientRect().height : 0;
    const bodyH = rows.slice(0, n).reduce((s, r) => s + r.getBoundingClientRect().height, 0);
    el.style.maxHeight = Math.ceil(theadH + bodyH) + 'px';
  }
}
window.addEventListener('resize', () => { applyScrollCaps(); balanceCols(); });

// Even out the two columns of a .cols2[data-balance] grid: repeatedly move
// the best-fit panel from the taller column to the shorter one (the
// Members+Sites .colunit counts as a single piece) until no move can reduce
// the height gap, so neither column leaves a big empty stretch. Runs after
// applyScrollCaps so the Members box is already at its capped height.
function balanceCols(scope = document) {
  if (matchMedia('(max-width: 1100px)').matches) return; // one column: nothing to even out
  for (const cols of scope.querySelectorAll('.cols2[data-balance]')) {
    const [a, b] = cols.children;
    if (!a || !b) continue;
    const M = 18; // .panel margin-bottom
    const h = el => el.getBoundingClientRect().height + M;
    let hA = [...a.children].reduce((s, el) => s + h(el), 0);
    let hB = [...b.children].reduce((s, el) => s + h(el), 0);
    for (;;) {
      const fromIsA = hA >= hB;
      const from = fromIsA ? a : b;
      const to = fromIsA ? b : a;
      const gap = Math.abs(hA - hB);
      let best = null, bestGap = gap;
      for (const el of [...from.children]) {
        const he = h(el);
        if (he >= gap) continue; // would overshoot to the other side
        const ng = Math.abs(gap - 2 * he);
        if (ng < bestGap) { bestGap = ng; best = el; }
      }
      if (!best) break;
      from.removeChild(best);
      to.appendChild(best);
      const he = h(best);
      if (fromIsA) { hA -= he; hB += he; } else { hB -= he; hA += he; }
    }
  }
}

// Infinite "load more" for /api/figures-backed lists: a sentinel below the
// table pulls the next page (limit/offset) whenever it scrolls into view,
// so long lists never dead-end. `base` carries every filter/sort param;
// `shown`/`total` come from the route's first page.
let figPagerIO = null;
function attachFigPager(base, pageSize, shown, total) {
  if (figPagerIO) { figPagerIO.disconnect(); figPagerIO = null; }
  if (total == null || shown >= total) return;
  const tbody = content.querySelector('table.list tbody');
  if (!tbody) return;
  const foot = document.createElement('div');
  foot.className = 'muted small';
  foot.style.cssText = 'padding:14px 4px 22px;text-align:center';
  foot.textContent = `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} — keep scrolling for more`;
  content.appendChild(foot);
  let loading = false, done = false;
  async function more() {
    if (loading || done) return;
    loading = true;
    try {
      for (;;) {
        const d = await getJSON(`${base}&limit=${pageSize}&offset=${shown}`);
        tbody.insertAdjacentHTML('beforeend', figRows(d.figures));
        shown += d.figures.length;
        if (!d.figures.length || shown >= d.total) {
          done = true;
          foot.textContent = `All ${d.total.toLocaleString()} shown`;
          return;
        }
        foot.textContent = `Showing ${shown.toLocaleString()} of ${d.total.toLocaleString()} — keep scrolling for more`;
        // sentinel still in view (tall viewport / fast load): pull again
        if (foot.getBoundingClientRect().top >= window.innerHeight) return;
      }
    } catch (e) {
      done = true;
      foot.textContent = 'Could not load more: ' + (e && e.message || e);
    } finally { loading = false; }
  }
  figPagerIO = new IntersectionObserver(
    es => { if (es.some(e => e.isIntersecting)) more(); },
    { root: document.getElementById('content'), rootMargin: '400px' });
  figPagerIO.observe(foot);
}

// ---- figure detail
route('/figures/:id', async ([id]) => {
  const d = await getJSON(`/api/figures/${id}`);
  const f = d.figure;
  const fam = d.family.filter(l => !['enemy'].includes(l.linkType));
  const enemies = d.family.filter(l => l.linkType === 'enemy');
  const kids = d.children.length ? d.children : fam.filter(l => l.linkType === 'child');
  const parents = fam.filter(l => ['mother', 'father'].includes(l.linkType));
  const partners = fam.filter(l => /spouse|lover/.test(l.linkType));
  const bonds = fam.filter(l => /master|apprentice|deity|prisoner|captor|companion|pet|familiar|childhood|war_buddy|friend/.test(l.linkType));
  const skills = d.skills.slice(0, 15);
  const maxIp = skills[0]?.totalIp || 1;
  const noFamily = !parents.length && !partners.length && !kids.length;

  content.innerHTML = `
    <a class="back" href="${backHref('figure', '#/figures')}">← Figures</a>
    <div class="figure-head">
      ${d.portrait ? `<img class="portrait" src="${apiUrl('/api/portraits/' + f.id)}" alt="Composed portrait of ${esc(f.name)}">` : ''}
      <h2>${f.sex === 'F' ? '♀' : f.sex === 'M' ? '♂' : '∗'} ${esc(f.name)}${nameGloss(f)}</h2>
      ${raceChip(f.race, f.raceDisplay)}
      ${f.associatedType ? `<span class="chip">${esc(f.associatedType.toLowerCase())}</span>` : ''}
      ${lifeChip(f)}
      ${noFamily ? '' : `<button class="primary" onclick="location.hash='#/figures/${f.id}/tree'">⌬ View family tree</button>`}
    </div>
    <div class="sub dates">${esc(f.raceDisplay)} · born Y${yearStr(f.birthYear)}${f.deathYear != null ? ` · died Y${f.deathYear}${f.birthYear != null ? ` (age ${f.deathYear - f.birthYear})` : ''}` : ' · still living'}</div>

    <div class="cols2">
      <div>
        ${parents.length || partners.length || kids.length ? `<div class="panel"><h3>Family</h3>
          <dl class="kv">
            ${parents.map(p => `<dt>${esc(p.linkType)}</dt><dd><a href="#/figures/${p.figureId}">${esc(p.figure)}</a> ${lifeChip(p)}</dd>`).join('')}
            ${partners.map(p => `<dt>${esc(p.linkType)}</dt><dd><a href="#/figures/${p.figureId}">${esc(p.figure)}</a> ${lifeChip(p)}</dd>`).join('')}
            ${kids.map(k => `<dt>${k.sex === 'F' ? 'daughter' : k.sex === 'M' ? 'son' : 'child'}</dt><dd><a href="#/figures/${k.figureId}">${esc(k.figure)}</a> ${lifeChip(k)}</dd>`).join('')}
          </dl></div>` : `<div class="panel"><h3>Family</h3><p class="muted">No parentage recorded for this figure${(d.relations || []).length ? ' — see bonds below.' : '.'}</p></div>`}

        ${(d.identities || []).length ? `<div class="panel"><h3>Identities</h3>${d.identities.map(i => `<div class="small" style="padding:2px 0"><b>${esc(i.name)}</b>${i.entityId >= 0 ? ` · ${civLink(i.entityId)}` : ''}${i.birthYear > 0 ? ` · b.${i.birthYear}` : ''}</div>`).join('')}</div>` : ''}

        ${(d.relations || []).length ? `<div class="panel"><h3>Bonds &amp; relationships (${d.relations.length})</h3>
          ${d.relations.slice(0, 40).map(r => {
            const other = r.sourceId === f.id ? r.targetId : r.sourceId;
            const otherName = r.sourceId === f.id ? r.targetName : r.sourceName;
            return `<div class="small" style="padding:2px 0"><span class="chip">${esc(String(r.relationship).replace(/_/g, ' '))}</span> <a href="#/figures/${other}">${esc(otherName || figName(other))}</a>${r.year ? ` <span class="mono muted">Y${r.year}</span>` : ''}</div>`;
          }).join('')}
          ${d.relations.length > 40 ? `<div class="muted small">…and ${d.relations.length - 40} more</div>` : ''}</div>` : ''}

        ${bonds.length ? `<div class="panel"><h3>Links</h3>${bonds.map(b => `<div class="small" style="padding:2px 0"><span class="chip">${esc(b.linkType)}</span> <a href="#/figures/${b.figureId}">${esc(b.figure)}</a></div>`).join('')}</div>` : ''}

        ${(d.offices || []).length ? `<div class="panel"><h3>Offices held</h3>${d.offices.map(o => `<div class="small" style="padding:3px 0"><b>${esc(o.title || 'position')}</b> of ${civLink(o.entityId)}</div>`).join('')}</div>` : ''}
        ${d.positions.length ? `<div class="panel"><h3>Positions</h3>${d.positions.map(p => `<div class="small" style="padding:3px 0">${civLink(p.entityId)} · position #${p.positionId} · Y${p.startYear}${p.endYear ? `–${p.endYear}` : ''}${p.former ? ' <span class="chip">former</span>' : ''}</div>`).join('')}</div>` : ''}
        ${d.civs.length ? `<div class="panel"><h3>Peoples &amp; allegiances</h3>${d.civs.map(c => `<div class="small" style="padding:3px 0">${civLink(c.entityId)} <span class="chip">${esc(c.linkType)}</span></div>`).join('')}</div>` : ''}
        ${d.sites.length ? `<div class="panel"><h3>Sites</h3>${d.sites.map(s => `<div class="small" style="padding:3px 0">${siteLink(s.siteId)} <span class="chip">${esc(s.linkType)}</span></div>`).join('')}</div>` : ''}
        ${d.made.length ? `<div class="panel"><h3>Crafted artifacts</h3>${d.made.map(a => `<div class="small"><a href="#/artifacts/${a.id}">${esc(a.name)}</a></div>`).join('')}</div>` : ''}
        ${d.works.length ? `<div class="panel"><h3>Works</h3>${d.works.map(w => `<div class="small"><a href="#/library">${esc(w.title)}</a> <span class="chip">${esc(w.form)}</span></div>`).join('')}</div>` : ''}
        ${enemies.length ? `<div class="panel"><h3>Sworn enemies</h3>${enemies.map(e => `<div class="small" style="padding:2px 0"><a href="#/figures/${e.figureId}">${esc(e.figure)}</a></div>`).join('')}</div>` : ''}
      </div>

      <div>
        ${skills.length ? `<div class="panel"><h3>Skills</h3><div class="skills">${skills.map(s => `
          <div class="skill-row"><span>${esc(String(s.skill).toLowerCase())}</span>
          <div class="skill-bar"><i style="width:${Math.max(4, s.totalIp / maxIp * 100)}%"></i></div>
          <span class="mono muted">${s.totalIp}</span></div>`).join('')}</div></div>` : ''}
        ${d.kills.length ? `<div class="panel"><h3>Kills (${d.kills.length})</h3>${d.kills.slice(0, 12).map(k => `<div class="small" style="padding:2px 0">${k.year != null ? 'Y' + k.year : '#' + k.id} — ${figLink(k.victimId)}${k.cause ? ` <span class="muted">(${esc(String(k.cause).toLowerCase().replace(/_/g, ' '))})</span>` : ''}</div>`).join('')}${d.kills.length > 12 ? `<div class="muted small">…and ${d.kills.length - 12} more</div>` : ''}</div>` : ''}
        ${(d.wounds || []).length ? `<div class="panel"><h3>Wounds inflicted (${d.wounds.length})</h3>${d.wounds.slice(0, 12).map(k => `<div class="small" style="padding:2px 0">${k.year != null ? 'Y' + k.year : '#' + k.id} — wounded ${figLink(k.targetId)}${k.injury ? ` <span class="muted">(${esc(String(k.injury).replace(/_/g, ' '))})</span>` : ''}</div>`).join('')}</div>` : ''}
        <div class="panel"><h3>Lifeline (${d.lifeline.length} events)</h3>${eventTimeline(d.lifeline)}</div>
      </div>
    </div>`;
});

// ---- family tree
route('/figures/:id/tree', async ([id], url) => {
  const gens = url && url.searchParams.get('gens');
  const t = await getJSON(`/api/figures/${id}/tree${gens ? '?gens=' + encodeURIComponent(gens) : ''}`);
  content.innerHTML = `
    <a class="back" href="#/figures/${id}">← ${esc(figName(id))}</a>
    <h2>Family tree of ${esc(figName(id))}</h2>
    <div class="sub">Solid arrows: parent → child. Dashed red: marriage/partnership. Click a node, or use <span class="kbd">←</span><span class="kbd">↑</span><span class="kbd">→</span><span class="kbd">↓</span> to travel the tree — at its edges the arrows pan the view — and <span class="kbd">Enter</span> to re-root on the selected figure.</div>
    ${t.family && t.family.total > t.nodes.length ? `<div class="sub" style="margin-top:6px">Showing ${t.nodes.length.toLocaleString()} of ${t.family.total.toLocaleString()} people in this family (depth ${t.family.gens} generations). <a href="#/figures/${id}/tree?gens=99">Show the entire family</a></div>` : ''}
    <div id="treewrap"></div>`;
  drawTree(t);
});

function drawTree(t) {
  const nodes = new Map(t.nodes.map(n => [n.id, n]));
  const parentOf = new Map(), childrenOf = new Map(), spouseOf = new Map();
  for (const e of t.edges) {
    if (!childrenOf.has(e.from)) childrenOf.set(e.from, new Set());
    childrenOf.get(e.from).add(e.to);
    if (!parentOf.has(e.to)) parentOf.set(e.to, new Set());
    parentOf.get(e.to).add(e.from);
  }
  for (const s of t.spouseEdges) {
    if (!spouseOf.has(s.a)) spouseOf.set(s.a, new Set());
    if (!spouseOf.has(s.b)) spouseOf.set(s.b, new Set());
    spouseOf.get(s.a).add(s.b); spouseOf.get(s.b).add(s.a);
  }

  // Relationship of each node to the focused figure (third line of the box)
  const kin = computeKinship(t);
  const pics = new Set(t.portraitIds || []);

  // generation levels: BFS from focus over parent/child edges; spouses share level
  const level = new Map([[t.focus, 0]]);
  let frontier = [t.focus];
  while (frontier.length) {
    const next = [];
    for (const id of frontier) {
      const L = level.get(id);
      for (const p of parentOf.get(id) || []) if (!level.has(p)) { level.set(p, L - 1); next.push(p); }
      for (const c of childrenOf.get(id) || []) if (!level.has(c)) { level.set(c, L + 1); next.push(c); }
      for (const sp of spouseOf.get(id) || []) if (!level.has(sp)) { level.set(sp, L); next.push(sp); }
    }
    frontier = next;
  }
  for (const n of nodes.keys()) if (!level.has(n)) level.set(n, 0);

  // order within levels: group by connected nodes at previous level, then birth year
  const levels = [...new Set([...level.values()])].sort((a, b) => a - b);
  const orderByLevel = new Map();
  // anchor focus level
  const focusLv = 0;
  const order = new Map([[t.focus, 0]]);
  // upward levels: order parents adjacent
  for (let L = focusLv - 1; L >= Math.min(...levels); L--) {
    const inLv = [...nodes.keys()].filter(id => level.get(id) === L)
      .sort((a, b) => {
        const ka = [...(childrenOf.get(a) || [])].map(c => order.get(c) ?? 999);
        const kb = [...(childrenOf.get(b) || [])].map(c => order.get(c) ?? 999);
        const va = ka.length ? Math.min(...ka) : 999, vb = kb.length ? Math.min(...kb) : 999;
        if (va !== vb) return va - vb;
        return (nodes.get(a).birthYear ?? 0) - (nodes.get(b).birthYear ?? 0);
      });
    inLv.forEach((id, i) => order.set(id, i));
  }
  // downward levels
  for (let L = focusLv + 1; L <= Math.max(...levels); L++) {
    const inLv = [...nodes.keys()].filter(id => level.get(id) === L)
      .sort((a, b) => {
        const pa = [...(parentOf.get(a) || [])].map(p => order.get(p) ?? 999);
        const pb = [...(parentOf.get(b) || [])].map(p => order.get(p) ?? 999);
        const va = pa.length ? Math.min(...pa) : 999, vb = pb.length ? Math.min(...pb) : 999;
        if (va !== vb) return va - vb;
        return (nodes.get(a).birthYear ?? 0) - (nodes.get(b).birthYear ?? 0);
      });
    inLv.forEach((id, i) => order.set(id, i));
  }

  // Horizontal generations, like a paper family chart: focus in the middle
  // column, ancestors to the right, descendants to the left; spouses stacked
  // adjacently in their column. Generous column/row gaps leave room for the
  // elbow connectors.
  const NW = 240, NH = 72, STEP = 340, ROWH = 102;
  const byLevel = new Map();
  for (const id of nodes.keys()) {
    const L = level.get(id);
    if (!byLevel.has(L)) byLevel.set(L, []);
    byLevel.get(L).push(id);
  }
  for (const arr of byLevel.values()) arr.sort((a, b) => order.get(a) - order.get(b));
  const cols = new Map();
  for (const [L, arr] of byLevel) {
    const col = -L;
    if (!cols.has(col)) cols.set(col, []);
    const out = cols.get(col), used = new Set();
    for (const id of arr) {
      if (used.has(id)) continue;
      out.push(id); used.add(id);
      const sp = [...(spouseOf.get(id) || [])].find(s => level.get(s) === L && !used.has(s));
      if (sp) { out.push(sp); used.add(sp); }
    }
  }
  const pos = new Map();
  for (const [col, arr] of cols) arr.forEach((id, i) => pos.set(id, { x: col * STEP, y: i * ROWH }));
  const xs = [...pos.values()].map(p => p.x), ys = [...pos.values()].map(p => p.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  let svgW = Math.max(...xs) - minX + NW + 80, svgH = Math.max(...ys) - minY + NH + 80;
  const wrap = $('#treewrap');
  // Clamp the layout shift so the focus node can actually be centered on
  // first paint even when the canvas is narrower or shorter than the viewport
  const cw = wrap.clientWidth || 800, ch = wrap.clientHeight || 400;
  const fx = pos.get(t.focus).x - minX, fy = pos.get(t.focus).y - minY;
  const clampS = (v, lo, hi) => (hi < lo ? 40 : Math.min(Math.max(v, lo), hi));
  const SX = clampS(40, cw / 2 - NW / 2 - fx, svgW - cw / 2 - NW / 2 - fx);
  const SY = clampS(40, ch / 2 - NH / 2 - fy, svgH - ch / 2 - NH / 2 - fy);
  const el = id => { const p = pos.get(id); return { x: p.x - minX + SX, y: p.y - minY + SY }; };
  // The centering offsets (SX/SY) push node boxes past the pos extents the
  // svg box was sized from; grow the box so the root svg's overflow:hidden
  // never clips the tree — otherwise scrolling stops short of the bottom and
  // right edges and the last rows/columns are unreachable.
  let ex = 0, ey = 0;
  for (const id of nodes.keys()) {
    const p = el(id);
    if (p.x + NW > ex) ex = p.x + NW;
    if (p.y + NH > ey) ey = p.y + NH;
  }
  if (ex + 40 > svgW) svgW = ex + 40;
  if (ey + 40 > svgH) svgH = ey + 40;

  const nodeSvg = [...nodes.values()].map(n => {
    const { x, y } = el(n.id);
    const focus = n.id === t.focus;
    const fill = focus ? '#fbf3da' : (n.civilized ? '#e9edfb' : '#f5e7f0');
    const dash = n.civilized ? '' : ' stroke-dasharray="5 3"';
    const life = n.deathYear == null ? '' : `†${n.deathYear}`;
    const nm = n.name.length > 22 ? n.name.slice(0, 21) + '…' : n.name;
    const rel = kin.get(n.id) || '';
    const relTrunc = rel.length > 28 ? rel.slice(0, 27) + '…' : rel;
    const glyph = n.sex === 'F' ? '♀' : n.sex === 'M' ? '♂' : '∗';
    const tx = x + 80;
    // Circular portrait slot on the left of every node: the composed PNG
    // when the figure has one, a flat sex-glyph disc when it does not.
    const pic = pics.has(n.id)
      ? `<clipPath id="tclip-${n.id}"><circle cx="${x + 40}" cy="${y + 36}" r="28"></circle></clipPath>` +
        `<image href="${apiUrl('/api/portraits/' + n.id)}" x="${x + 12}" y="${y + 8}" width="56" height="56"` +
        ` clip-path="url(#tclip-${n.id})" preserveAspectRatio="xMidYMid slice"></image>`
      : `<circle cx="${x + 40}" cy="${y + 36}" r="28" fill="#cdd3e6"></circle>` +
        `<text class="glyph" x="${x + 40}" y="${y + 43}" text-anchor="middle">${glyph}</text>`;
    return `<g class="tnode ${focus ? 'focus' : ''}" data-id="${n.id}" onclick="location.hash='#/figures/${n.id}/tree'">
      <rect x="${x}" y="${y}" width="${NW}" height="${NH}" rx="10" fill="${fill}"${dash}></rect>
      ${pic}
      <text class="name" x="${tx}" y="${y + 22}" text-anchor="start">${esc(nm)}</text>
      <text class="meta" x="${tx}" y="${y + 39}" text-anchor="start">${glyph} b.${n.birthYear ?? '?'}${life ? ' ' + life : ''}${n.civilized ? '' : ' · wild'}</text>
      <text class="rel" x="${tx}" y="${y + 56}" text-anchor="start">${esc(relTrunc)}</text>
    </g>`;
  }).join('');

  // Orthogonal parent→child elbows with arrowheads; entry points staggered so
  // a child with two parents receives two distinct arrows.
  const parentsByChild = new Map();
  for (const e of t.edges) {
    if (!parentsByChild.has(e.to)) parentsByChild.set(e.to, []);
    parentsByChild.get(e.to).push(e.from);
  }
  const edgeSvg = t.edges.map(e => {
    if (!pos.has(e.from) || !pos.has(e.to)) return '';
    const a = el(e.from), b = el(e.to);            // a = parent, b = child
    const toRight = b.x > a.x;
    const sx = toRight ? a.x + NW : a.x;
    const ex = toRight ? b.x : b.x + NW;
    const sib = parentsByChild.get(e.to), k = sib.indexOf(e.from);
    const ey = b.y + NH / 2 + (k - (sib.length - 1) / 2) * 12;
    const midX = (sx + ex) / 2;
    return `<path class="tedge child" marker-end="url(#tarrow)" d="M ${sx} ${a.y + NH / 2} H ${midX} V ${ey} H ${ex}"></path>`;
  }).join('');
  const spouseSvg = t.spouseEdges.map(s => {
    if (!pos.has(s.a) || !pos.has(s.b)) return '';
    const a = el(s.a), b = el(s.b);
    if (a.x !== b.x) return `<path class="tedge spouse" d="M ${a.x + NW / 2} ${a.y + NH / 2} L ${b.x + NW / 2} ${b.y + NH / 2}"></path>`;
    const top = a.y < b.y ? a : b, bot = a.y < b.y ? b : a;
    return `<line class="tedge spouse" x1="${top.x + NW / 2}" y1="${top.y + NH}" x2="${bot.x + NW / 2}" y2="${bot.y}"></line>`;
  }).join('');

  wrap.innerHTML = `<svg id="tree" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">
    <defs><marker id="tarrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8a8fd9"></path></marker></defs>
    ${edgeSvg}${spouseSvg}${nodeSvg}</svg>`;
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'application');
  wrap.setAttribute('aria-label', 'Family tree. Use arrow keys to move between figures; at the tree edges they pan the view. Enter re-roots on the selected figure.');

  // keyboard cursor: starts on the focused figure, traverses the tree in all
  // four directions; at the tree's edges the arrows pan the viewport instead
  let selId = nodes.has(t.focus) ? t.focus : [...nodes.keys()][0];
  const paintSel = () => {
    for (const g of wrap.querySelectorAll('.tnode.sel')) g.classList.remove('sel');
    wrap.querySelector(`.tnode[data-id="${selId}"]`)?.classList.add('sel');
  };
  const reveal = id => {
    const { x, y } = el(id), pad = 24;
    if (x < wrap.scrollLeft + pad) wrap.scrollLeft = x - pad;
    else if (x + NW > wrap.scrollLeft + wrap.clientWidth - pad) wrap.scrollLeft = x + NW - wrap.clientWidth + pad;
    if (y < wrap.scrollTop + pad) wrap.scrollTop = y - pad;
    else if (y + NH > wrap.scrollTop + wrap.clientHeight - pad) wrap.scrollTop = y + NH - wrap.clientHeight + pad;
  };
  // ←/→ step a generation column (right = ancestors, preferring a real parent;
  // left = descendants, preferring a real child), landing on the nearest node
  // vertically; ↑/↓ walk the current column top to bottom.
  const move = (id, dx, dy) => {
    const L = level.get(id);
    if (dy === 0) {
      const target = L - dx;
      const arr = byLevel.get(target);
      if (!arr || !arr.length) return id;
      const kin = [...(dx > 0 ? parentOf.get(id) || [] : childrenOf.get(id) || [])]
        .filter(k => level.get(k) === target);
      const pick = kin.length ? kin : arr;
      const y0 = pos.get(id).y;
      return pick.reduce((best, k) => Math.abs(pos.get(k).y - y0) < Math.abs(pos.get(best).y - y0) ? k : best, pick[0]);
    }
    const arr = byLevel.get(L) || [];
    const i = arr.indexOf(id), ni = i + dy;
    return i >= 0 && ni >= 0 && ni < arr.length ? arr[ni] : id;
  };
  wrap.addEventListener('keydown', e => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (dir) {
      e.preventDefault();
      const nid = move(selId, dir[0], dir[1]);
      if (nid !== selId) { selId = nid; paintSel(); reveal(nid); }
      else { wrap.scrollLeft += dir[0] * 96; wrap.scrollTop += dir[1] * 96; }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      location.hash = `#/figures/${selId}/tree`;
    } else if (e.key === 'Home') {
      e.preventDefault();
      selId = nodes.has(t.focus) ? t.focus : selId; paintSel(); reveal(selId);
    }
  });

  // centre the focused figure so ancestors right and descendants left are reachable
  const fc = el(t.focus);
  wrap.scrollLeft = Math.max(0, fc.x + NW / 2 - wrap.clientWidth / 2);
  wrap.scrollTop = Math.max(0, fc.y + NH / 2 - wrap.clientHeight / 2);
  paintSel();
  wrap.focus({ preventScroll: true });
  // re-centre once with settled layout dimensions (first paint can measure
  // the wrap before flexbox/scrollbars finalise its size)
  requestAnimationFrame(() => {
    wrap.scrollLeft = Math.max(0, fc.x + NW / 2 - wrap.clientWidth / 2);
    wrap.scrollTop = Math.max(0, fc.y + NH / 2 - wrap.clientHeight / 2);
  });
}

// ---- civilizations
// Pie-chart widget: civilizations bucketed into Dwarven / Goblin / Human /
// Elf / Other (Other = kobolds and the unnamed cave races, etc.).
const CIV_PIE_CATS = [['Dwarven', /dwarf/i], ['Goblin', /goblin/i], ['Human', /human/i], ['Elf', /elf/i]];
const CIV_PIE_COLORS = { Dwarven: 'var(--accent)', Goblin: 'var(--danger)', Human: 'var(--accent2)', Elf: 'var(--success)', Other: 'var(--purple)' };
function civRacePie(rows) {
  const counts = { Dwarven: 0, Goblin: 0, Human: 0, Elf: 0, Other: 0 };
  for (const r of rows || []) {
    const s = String(r.race || '');
    counts[CIV_PIE_CATS.find(([, re]) => re.test(s))?.[0] || 'Other'] += r.n || 0;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) return '';
  const keys = Object.keys(counts).filter(k => counts[k] > 0);
  // SVG pie: slices run clockwise from 12 o'clock.
  const cx = 60, cy = 60, r = 56;
  let ang = -Math.PI / 2;
  const slices = keys.map(k => {
    const frac = counts[k] / total;
    const a0 = ang, a1 = ang + frac * 2 * Math.PI;
    ang = a1;
    const d = frac > 0.9995
      ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.02} ${cy - r} Z`
      : `M ${cx} ${cy} L ${(cx + r * Math.cos(a0)).toFixed(2)} ${(cy + r * Math.sin(a0)).toFixed(2)} A ${r} ${r} 0 ${frac > 0.5 ? 1 : 0} 1 ${(cx + r * Math.cos(a1)).toFixed(2)} ${(cy + r * Math.sin(a1)).toFixed(2)} Z`;
    return `<path d="${d}" fill="${CIV_PIE_COLORS[k]}" stroke="var(--surface)" stroke-width="1.5"><title>${k}: ${counts[k]} of ${total} (${Math.round(frac * 100)}%)</title></path>`;
  }).join('');
  const legend = keys.map(k =>
    `<div class="pie-row"><span class="pie-dot" style="background:${CIV_PIE_COLORS[k]}"></span><span>${k}</span><span class="mono muted">${counts[k]} · ${Math.round(counts[k] / total * 100)}%</span></div>`).join('');
  return `<div class="panel">
    <h3>Peoples by race</h3>
    <div class="pie-flex">
      <svg viewBox="0 0 120 120" width="132" height="132" aria-label="Pie chart of groups by race: ${keys.map(k => `${k} ${counts[k]}`).join(', ')}">${slices}</svg>
      <div class="pie-legend">${legend}</div>
    </div>
  </div>`;
}

route('/civs', async (params, url) => {
  rememberBack('civ');
  const { sort, dir } = readSort(url);
  const KEYS = ['name', 'people', 'pop_min', 'pop_max', 'inv_min', 'inv_max'];
  const p = qsFrom(url, KEYS); p.set('sort', sort); p.set('dir', dir);
  const [d, pie] = await Promise.all([
    getJSON(`/api/entities?${p}`),
    getJSON('/api/civ-races'),
  ]);
  const civs = d.entities;
  const CIV_COLS = [['name', 'Name'], ['people', 'People'], ['population', 'Known members'], ['involvements', 'Conflicts']];
  content.innerHTML = `
    <h2>Civilizations &amp; Peoples</h2>
    <div class="sub">Named groups — from great civic powers to kobold bands and necromancer realms. Click a column header to sort.</div>
    ${civRacePie(pie.rows)}
    ${fBar([
      { k: 'name', label: 'Name', type: 'text', ph: 'name contains…' },
      { k: 'people', label: 'People', type: 'select', options: (d.options && d.options.people) || [] },
      { k: 'pop', label: 'Population', type: 'range' },
      { k: 'inv', label: 'Conflicts', type: 'range' },
    ], url)}
    <div class="toolbar"><span class="count">${civs.length} groups</span></div>
    <table class="list"><thead><tr>${CIV_COLS.map(([k, l]) => srtTh(l, k, { sort, dir })).join('')}</tr></thead><tbody>
    ${civs.length ? civs.map(c => `<tr class="click" onclick="location.hash='#/civs/${c.id}'">
      <td><b>${esc(c.name || `unnamed group #${c.id}`)}</b></td>
      <td>${c.race ? raceChip(c.race, c.raceDisplay) : '<span class="muted">unknown</span>'}</td>
      <td class="mono">${c.population || 0}</td>
      <td class="mono">${c.involvements || 0}</td></tr>`).join('') : emptyRow(4)}</tbody></table>`;
  bindFBar('#/civs', { sort, dir });
  bindSort(sort, dir, '#/civs', Object.fromEntries(qsFrom(url, KEYS)));
});

route('/civs/:id', async ([id]) => {
  const d = await getJSON(`/api/entities/${id}`);
  const e = d.entity;
  const popTotal = e.population || 0;
  const popBreak = (d.popBreak || []).filter(p => p.population != null).sort((a, b) => b.population - a.population).slice(0, 10);
  content.innerHTML = `
    <a class="back" href="${backHref('civ', '#/civs')}">← Civilizations</a>
    <div class="figure-head"><h2>${esc(e.name || civName(e.id))}</h2>${e.race ? raceChip(e.race, e.raceDisplay) : ''}<span class="chip">${d.members.length} known members</span>${popTotal ? `<span class="chip mono">pop ${popTotal}</span>` : ''}${e.type ? `<span class="chip">${esc(e.type)}</span>` : ''}</div>
    <div class="sub">Allegiances, leaders, sites and the events that shaped this people.</div>
    <div class="cols2" data-balance><div>
      ${d.holders && d.holders.length ? `<div class="panel"><h3>Positions of power</h3><table class="list"><thead><tr><th>Office</th><th>Holder</th></tr></thead><tbody>
        ${d.holders.map(l => `<tr class="click" onclick="location.hash='#/figures/${l.figureId}'"><td><b>${esc(l.title || 'position #' + l.positionId)}</b></td><td>${esc(l.figure || figName(l.figureId))}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${!d.holders?.length && d.leaders.length ? `<div class="panel"><h3>Positions of power</h3><table class="list"><thead><tr><th>Holder</th><th>Office</th><th>From</th></tr></thead><tbody>
        ${d.leaders.map(l => `<tr class="click" onclick="location.hash='#/figures/${l.figureId}'"><td>${esc(l.name)}</td><td class="muted">position #${l.positionId}</td><td class="mono">Y${l.startYear}${l.endYear ? `–${l.endYear}` : ''}${l.former ? ' <span class="chip">former</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${d.worship && d.worship.length ? `<div class="panel"><h3>Worshipped powers</h3>${d.worship.map(g => `<div class="small" style="padding:2px 0">${figLink(g.figureId)} <span class="chip">deity</span></div>`).join('')}</div>` : ''}
      ${!d.worship?.length && d.deities.length ? `<div class="panel"><h3>Worshipped powers</h3>${d.deities.map(g => `<div class="small" style="padding:2px 0">${figLink(g.figureId)} <span class="chip">deity</span></div>`).join('')}</div>` : ''}
      ${d.parent ? `<div class="panel"><h3>Parent civilization</h3>${civLink(d.parent.id)}</div>` : ''}
      ${d.children && d.children.length ? `<div class="panel"><h3>Daughter settlements (${d.children.length})</h3>${d.children.map(c => `<div class="small" style="padding:2px 0">${civLink(c.id)} ${c.raceDisplay ? raceChip('', c.raceDisplay) : ''}${c.population ? `<span class="mono muted"> pop ${c.population}</span>` : ''}</div>`).join('')}</div>` : ''}
      ${d.occasions && d.occasions.length ? `<div class="panel"><h3>Occasions</h3>${d.occasions.map(o => `<div class="small" style="padding:2px 0"><b>${esc(o.name || 'occasion')}</b>${o.events ? ` <span class="muted">· ${JSON.parse(o.events).length} events</span>` : ''}</div>`).join('')}</div>` : ''}
      ${popBreak.length ? `<div class="panel"><h3>Population</h3><div class="skills">${popBreak.map(p => `<div class="skill-row"><span>${esc(p.race)}</span><div class="skill-bar"><i style="width:${Math.max(3, p.population / popBreak[0].population * 100)}%"></i></div><span class="mono muted">${p.population}</span></div>`).join('')}</div></div>` : ''}
      ${d.wars.length ? `<div class="panel"><h3>Conflicts</h3>${d.wars.map(w => `<div class="small" style="padding:3px 0"><a href="#/wars/${w.id}">${esc(w.name || w.type)}</a> <span class="chip">${esc(w.type)}</span> <span class="mono muted">Y${w.startYear}–${w.endYear}</span>${w.parties ? `<div class="muted">${esc(w.parties)}</div>` : ''}</div>`).join('')}</div>` : ''}
    </div><div>
      <div class="colunit">
      <div class="panel"><h3>Members</h3><div class="list-scroll" data-cap-rows="14">${figTable(d.members)}</div></div>
      ${d.sites.length ? `<div class="panel"><h3>Sites</h3>${d.sites.map(s => `<div class="small" style="padding:2px 0">${siteLink(s.id)} <span class="chip">${esc(s.type)}</span></div>`).join('')}</div>` : ''}
      </div>
    </div></div>
    <div class="panel"><h3>History (${d.events.length} events)</h3>${eventTimeline(d.events.slice(0, 120))}</div>`;
  applyScrollCaps(content);
  balanceCols(content);
});

// ---- regions
route('/regions', async (params, url) => {
  rememberBack('region');
  const { sort, dir } = readSort(url);
  const KEYS = ['name', 'type', 'ev_min', 'ev_max', 'si_min', 'si_max'];
  const p = qsFrom(url, KEYS); p.set('sort', sort); p.set('dir', dir);
  const d = await getJSON(`/api/regions?${p}`);
  const rs = d.regions;
  const REG_COLS = [['name', 'Region'], ['type', 'Type'], ['events', 'Events'], ['sites', 'Sites']];
  content.innerHTML = `
    <h2>Regions</h2>
    <div class="sub">The lands of the world, ordered by how loudly history happened in them. Click a column header to sort.</div>
    ${fBar([
      { k: 'name', label: 'Region', type: 'text', ph: 'name contains…' },
      { k: 'type', label: 'Type', type: 'select', options: (d.options && d.options.type) || [] },
      { k: 'ev', label: 'Events', type: 'range' },
      { k: 'si', label: 'Sites', type: 'range' },
    ], url)}
    <div class="toolbar"><span class="count">${rs.length} regions</span></div>
    <table class="list"><thead><tr>${REG_COLS.map(([k, l]) => srtTh(l, k, { sort, dir })).join('')}</tr></thead><tbody>
    ${rs.length ? rs.map(r => `<tr class="click" onclick="location.hash='#/regions/${r.id}'">
      <td><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${regionColor(r.type)};margin-right:8px"></span><b>${esc(r.name)}</b></td>
      <td class="muted">${esc(r.type)}</td><td class="mono">${r.events}</td><td class="mono">${r.sites}</td></tr>`).join('') : emptyRow(4)}</tbody></table>`;
  bindFBar('#/regions', { sort, dir });
  bindSort(sort, dir, '#/regions', Object.fromEntries(qsFrom(url, KEYS)));
});

route('/regions/:id', async ([id]) => {
  const d = await getJSON(`/api/regions/${id}`);
  const bio = d.biome || [];
  const maxBio = bio[0]?.n || 1;
  content.innerHTML = `
    <a class="back" href="${backHref('region', '#/regions')}">← Regions</a>
    <div class="figure-head"><h2>${esc(d.region.name)}</h2>${d.region.type ? `<span class="chip">${esc(d.region.type)}</span>` : ''}${d.region.evilness ? `<span class="chip ${d.region.evilness === 'evil' ? 'evil' : d.region.evilness === 'good' ? 'good' : ''}">${esc(d.region.evilness)}</span>` : ''}<span class="chip">${d.events.length} events</span>${d.tiles ? `<span class="chip mono">${d.tiles} tiles</span>` : ''}</div>
    <div class="sub">${d.stats ? `Event centroid: tile ${d.stats.cx.toFixed(1)}, ${d.stats.cy.toFixed(1)}.` : 'Biome region — terrain and features from the world map.'}</div>
    <div class="cols2"><div>
      ${bio.length ? `<div class="panel"><h3>Terrain</h3><div class="skills">${bio.map(b => `<div class="skill-row"><span>${esc(BIOME_NAMES[b.biome] || 'biome ' + b.biome)}</span><div class="skill-bar"><i style="width:${Math.max(4, b.n / maxBio * 100)}%;background:${biomeColor(b.biome)}"></i></div><span class="mono muted">${b.n}</span></div>`).join('')}</div>
        ${d.elev && d.elev.mn != null ? `<div class="small muted" style="margin-top:6px">elevation ${d.elev.mn}–${d.elev.mx} (avg ${d.elev.av.toFixed(0)}) · evil ${d.elev.evil?.toFixed(0) ?? '—'} · savage ${d.elev.savage?.toFixed(0) ?? '—'}</div>` : ''}</div>` : ''}
      ${d.peaks && d.peaks.length ? `<div class="panel"><h3>Peaks</h3>${d.peaks.map(p => `<div class="small" style="padding:2px 0">▲ <b>${esc(p.name)}</b> <span class="mono muted">${p.height}</span></div>`).join('')}</div>` : ''}
      ${d.constructions && d.constructions.length ? `<div class="panel"><h3>World constructions</h3>${d.constructions.map(c => `<div class="small" style="padding:2px 0">◆ <b>${esc(c.name)}</b> <span class="chip">${esc(c.type)}</span></div>`).join('')}</div>` : ''}
      ${d.sites.length ? `<div class="panel"><h3>Sites</h3>${d.sites.map(s => `<div class="small" style="padding:2px 0">${siteLink(s.id)} <span class="chip">${esc(s.type)}</span></div>`).join('')}</div>` : ''}
      ${d.collections.length ? `<div class="panel"><h3>Stories &amp; conflicts</h3>${d.collections.map(c => `<div class="small" style="padding:2px 0"><a href="#/wars/${c.id}">${esc(c.name || c.type)}</a> <span class="chip">${esc(c.type)}</span> <span class="mono muted">Y${c.startYear}</span></div>`).join('')}</div>` : ''}
      ${d.figures.length ? `<div class="panel"><h3>Figures who walked here</h3>${d.figures.slice(0, 40).map(g => `<span class="chip"><a href="#/figures/${g.figure_id}">${esc(g.name)}</a></span>`).join(' ')}</div>` : ''}
    </div><div>
      ${d.events.length ? `<div class="panel"><h3>Timeline</h3>${eventTimeline(d.events.slice(0, 100))}</div>` : '<div class="panel"><h3>Timeline</h3><p class="muted">No events recorded for this region.</p></div>'}
    </div></div>`;
});

// ---- sites
route('/sites', async (params, url) => {
  rememberBack('site');
  const { sort, dir } = readSort(url);
  const KEYS = ['name', 'type', 'owner', 'people', 'tile', 'ev_min', 'ev_max'];
  const p = qsFrom(url, KEYS); p.set('sort', sort); p.set('dir', dir);
  const d = await getJSON(`/api/sites?${p}`);
  const ss = d.sites;
  const SITE_COLS = [['name', 'Site'], ['type', 'Type'], ['owner', 'Owner'], ['people', 'People'], ['tile', 'Tile'], ['events', 'Events']];
  content.innerHTML = `
    <h2>Sites</h2>
    <div class="sub">Fortresses, towns, caves and lairs — with owners and peoples where recorded. Click a column header to sort.</div>
    ${fBar([
      { k: 'name', label: 'Site', type: 'text', ph: 'name contains…' },
      { k: 'type', label: 'Type', type: 'select', options: (d.options && d.options.type) || [] },
      { k: 'owner', label: 'Owner', type: 'text', ph: 'owner contains…' },
      { k: 'people', label: 'People', type: 'text', ph: 'civ contains…' },
      { k: 'tile', label: 'Tile', type: 'text', ph: 'x or x,y' },
      { k: 'ev', label: 'Events', type: 'range' },
    ], url)}
    <div class="toolbar"><span class="count">${ss.length} sites</span></div>
    <table class="list"><thead><tr>${SITE_COLS.map(([k, l]) => srtTh(l, k, { sort, dir })).join('')}</tr></thead><tbody>
    ${ss.length ? ss.map(s => `<tr class="click" onclick="location.hash='#/sites/${s.id}'">
      <td><b>${esc(s.name)}</b>${s.subname ? `<div class="small muted">${esc(s.subname)}</div>` : ''}</td>
      <td class="muted">${esc(s.type)}</td>
      <td>${esc(s.ownerName || '—')}</td>
      <td class="muted">${esc(s.civName || '—')}</td>
      <td class="mono">${s.x != null ? `${s.x},${s.y}` : '—'}</td>
      <td class="mono">${s.events}</td></tr>`).join('') : emptyRow(6)}</tbody></table>`;
  bindFBar('#/sites', { sort, dir });
  bindSort(sort, dir, '#/sites', Object.fromEntries(qsFrom(url, KEYS)));
});

route('/sites/:id', async ([id]) => {
  const d = await getJSON(`/api/sites/${id}`);
  const s = d.site;
  const pops = (s.populations || []).slice().sort((a, b) => b.n - a.n);
  const popMax = pops[0]?.n || 1;
  const structs = s.structures || [];
  content.innerHTML = `
    <a class="back" href="${backHref('site', '#/sites')}">← Sites</a>
    <div class="figure-head"><h2>${esc(s.name)}</h2>${s.subname ? `<span class="chip">${esc(s.subname)}</span>` : ''}${s.type ? `<span class="chip">${esc(s.type)}</span>` : ''}${s.x != null ? `<span class="chip mono">tile ${s.x},${s.y}</span>` : ''}${d.region ? `<span class="chip">${esc(d.region.name)}</span>` : ''}</div>
    ${s.ownerName || s.civLabel || s.parentCivName ? `<div class="sub dates">${s.ownerName ? `Ruler: <b>${esc(s.ownerName)}</b>` : ''}${s.civLabel ? ` · ${esc(s.civLabel)}` : ''}${s.parentCivName ? ` · parent: ${esc(s.parentCivName)}` : ''}</div>` : ''}
    <div class="cols2"><div>
      ${pops.length ? `<div class="panel"><h3>Population</h3><div class="skills">${pops.map(p => `<div class="skill-row"><span>${esc(p.race)}</span><div class="skill-bar"><i style="width:${Math.max(3, p.n / popMax * 100)}%"></i></div><span class="mono muted">${p.n}</span></div>`).join('')}</div></div>` : ''}
      ${structs.length ? `<div class="panel"><h3>Structures (${structs.length})</h3>${structs.slice(0, 40).map(st => `<div class="small" style="padding:2px 0"><b>${esc(st.name || st.name2 || 'structure')}</b> <span class="chip">${esc(st.type || '')}</span></div>`).join('')}${structs.length > 40 ? `<div class="muted small">…and ${structs.length - 40} more</div>` : ''}</div>` : ''}
      ${d.members && d.members.length ? `<div class="panel"><h3>Founders &amp; settlers</h3>${d.members.map(o => `<div class="small" style="padding:2px 0">${figLink(o.figureId)}</div>`).join('')}</div>` : ''}
      ${d.occupants.length ? `<div class="panel"><h3>Linked figures</h3>${d.occupants.map(o => `<div class="small" style="padding:2px 0"><a href="#/figures/${o.figure_id}">${esc(o.name)}</a> <span class="chip">${esc(o.link_type)}</span></div>`).join('')}</div>` : ''}
      ${d.artifacts.length ? `<div class="panel"><h3>Artifacts held</h3>${d.artifacts.map(a => `<div class="small"><a href="#/artifacts/${a.id}">${esc(a.name)}</a></div>`).join('')}</div>` : ''}
      ${d.collections.length ? `<div class="panel"><h3>Stories here</h3>${d.collections.map(c => `<div class="small" style="padding:2px 0"><a href="#/wars/${c.id}">${esc(c.name || c.type)}</a> <span class="chip">${esc(c.type)}</span></div>`).join('')}</div>` : ''}
    </div><div>
      <div class="panel"><h3>History (${d.events.length})</h3>${eventTimeline(d.events)}</div>
    </div></div>`;
});

// ---- creatures
route('/creatures', async (params, url) => {
  rememberBack('figure');
  const { sort, dir } = readSort(url);
  const p = qsFrom(url, FIG_KEYS);
  p.set('civilized', '0'); p.set('sort', sort); p.set('dir', dir);
  const base = `/api/figures?${p}`;
  const d = await getJSON(`${base}&limit=500`);
  const races = (await getJSON('/api/world')).races;
  content.innerHTML = `
    <h2>Monsters, Beasts &amp; Dragons</h2>
    <div class="sub">Named creatures — night creatures, forgotten beasts, titans, werebeasts and the wild folk. Click a column header to sort.</div>
    ${fBar(figFilters(races, d.options), url)}
    <div class="toolbar"><span class="count">${d.total} creatures</span></div>
    ${figTable(d.figures, { sort, dir })}`;
  bindFBar('#/creatures', { civilized: '0', sort, dir });
  bindSort(sort, dir, '#/creatures', Object.fromEntries(qsFrom(url, FIG_KEYS)));
  attachFigPager(base, 500, d.figures.length, d.total);
});

// ---- wars / collections
route('/wars', async (params, url) => {
  rememberBack('war');
  const type = url.searchParams.get('type') || 'war';
  const types = ['war', 'battle', 'site conquered', 'beast attack', 'abduction', 'theft', 'persecution', 'duel', 'journey', 'ceremony', 'performance', 'competition', 'procession', 'occasion'];
  const KEYS = ['name', 'year_min', 'year_max', 'ev_min', 'ev_max', 'site'];
  const fqs = qsFrom(url, KEYS).toString();
  const [d, s] = await Promise.all([
    getJSON(`/api/collections?type=${encodeURIComponent(type)}${fqs ? '&' + fqs : ''}`),
    getJSON('/api/war-stats'),
  ]);
  const c = s.counts || {};
  // Headline stats dashboard (global — the type filter below only scopes the list).
  const warSpan = w => (w.endYear ?? w.startYear) - w.startYear + 1; // inclusive
  const warCard = (w, num, lbl) => w
    ? `<div class="card"><div class="num">${num}</div><div class="lbl">${lbl}</div><div class="sub"><a href="#/wars/${w.id}">${esc(w.name || w.type)}</a> <span class="muted">Y${w.startYear}${w.endYear !== w.startYear ? '–' + w.endYear : ''}</span></div></div>`
    : '';
  const countCard = (n, lbl, t) => `<div class="card"><div class="num">${n || 0}</div><div class="lbl">${lbl}</div><div class="sub"><a href="#/wars?type=${encodeURIComponent(t)}">browse the list →</a></div></div>`;
  const cards = [
    warCard(s.biggest, s.biggest ? s.biggest.eventCount : 0, 'Biggest war · events'),
    warCard(s.longest, s.longest ? warSpan(s.longest) : 0, 'Longest war · years'),
    s.mostStarted ? `<div class="card"><div class="num">${s.mostStarted.n}</div><div class="lbl">Most wars started</div><div class="sub">${civLink(s.mostStarted.entityId)}</div></div>` : '',
    countCard(c.beastAttacks, 'Beast attacks', 'beast attack'),
    countCard(c.wars, 'Wars recorded', 'war'),
    countCard(c.battles, 'Battles', 'battle'),
  ].filter(Boolean).join('');
  content.innerHTML = `
    <h2>Wars &amp; Events</h2>
    <div class="sub">Event collections — the chronicles DF groups into stories.</div>
    <div class="cards">${cards}</div>
    <div class="toolbar">${types.map(t => `<button class="${t === type ? 'primary' : ''}" onclick="location.hash='#/wars?type=${encodeURIComponent(t)}${fqs ? '&' + fqs : ''}'">${esc(t)}</button>`).join('')}</div>
    ${fBar([
      { k: 'name', label: 'Name', type: 'text', ph: 'name contains…' },
      { k: 'year', label: 'Years', type: 'range' },
      { k: 'ev', label: 'Events', type: 'range' },
      { k: 'site', label: 'Site', type: 'text', ph: 'site contains…' },
    ], url)}
    <div class="list-scroll" data-cap-rows="14">
    <table class="list"><thead><tr><th>Name</th><th>Years</th><th>Events</th><th>Site</th></tr></thead><tbody>
    ${d.collections.length ? d.collections.map(c => `<tr class="click" onclick="location.hash='#/wars/${c.id}'">
      <td><b>${esc(c.name || c.type)}</b></td>
      <td class="mono">${c.startYear}${c.endYear && c.endYear !== c.startYear ? `–${c.endYear}` : ''}</td>
      <td class="mono">${c.eventCount}</td>
      <td>${c.siteId != null ? siteLink(c.siteId) : '<span class="muted">—</span>'}</td></tr>`).join('') : emptyRow(4)}</tbody></table>
    </div>`;
  bindFBar('#/wars', { type });
  applyScrollCaps(content);
});

route('/wars/:id', async ([id]) => {
  const d = await getJSON(`/api/collections/${id}`);
  const c = d.collection;
  content.innerHTML = `
    <a class="back" href="${backHref('war', '#/wars')}">← Wars &amp; Events</a>
    <div class="figure-head"><h2>${esc(c.name || c.type)}</h2><span class="chip">${esc(c.type)}</span><span class="chip mono">Y${c.startYear}–${c.endYear}</span></div>
    ${d.civs.length ? `<div class="panel"><h3>Parties</h3>${d.civs.map(x => `<div class="small" style="padding:2px 0">${civLink(x.entityId)} <span class="chip">${esc(x.role)}</span> ${x.raceDisplay ? raceChip(x.race || '', x.raceDisplay) : ''}</div>`).join('')}</div>` : ''}
    ${d.figures.length ? `<div class="panel"><h3>Key figures</h3>${d.figures.map(x => `<div class="small" style="padding:2px 0">${figLink(x.figure_id)} <span class="chip">${esc(x.role)}</span></div>`).join('')}</div>` : ''}
    ${d.children.length ? `<div class="panel"><h3>Sub-collections</h3>${d.children.map(x => `<div class="small" style="padding:2px 0"><a href="#/wars/${x.id}">${esc(x.name || x.type)}</a> <span class="chip">${esc(x.type)}</span> <span class="mono muted">${x.eventCount} events</span></div>`).join('')}</div>` : ''}
    <div class="panel"><h3>Events (${d.events.length})</h3>${eventTimeline(d.events)}</div>`;
});

// ---- chronicle (world_history.txt)
// The server (/api/chronicle) parses the export structurally: preamble prose,
// civ entries {i, name, race, entityId, lines[{kind,text,name,figId}]}, tail
// prose, and unnamed-civ counts per race.
const chrNormRace = s => String(s || '').toLowerCase().replace(/men$/, ' man').replace(/[_\s]+/g, ' ').trim();

function chrLine(l) {
  if (l.kind === 'sub') return `<div class="chr-sub">${esc(l.text)}</div>`;
  if (l.kind === 'ruler') {
    const m = l.text.match(/^\[\*\]\s*.+?\s*(\([\s\S]*)?$/);
    const who = l.figId != null ? figLink(l.figId) : esc(l.name || l.text);
    return `<div class="chr-leader">★ ${who}${m && m[1] ? ' ' + esc(m[1]) : ''}</div>`;
  }
  if (l.kind === 'deity') {
    const who = l.figId != null ? figLink(l.figId) : esc(l.name || l.text);
    return `<div class="chr-leader">${who} <span class="chip">deity</span></div>`;
  }
  return `<div class="chr-text">${esc(l.text)}</div>`;
}

route('/chronicle', async () => {
  const [d, w] = await Promise.all([
    getJSON('/api/chronicle'),
    getJSON('/api/world'),
  ]);
  const civList = d.civs || [];
  const namedCivs = civList.filter(c => c.name).length;
  // "World at a glance" — orients the reader and supplies the context the raw
  // world_history export lacks. (Replaces the old civ-size dashboard, which
  // duplicated the Civilizations tab.)
  const meta = w.meta || {};
  const era = (w.eras || []).filter(e => e.startYear <= (w.yearMax ?? Infinity)).pop();
  const span = (w.yearMin != null && w.yearMax != null) ? `years ${w.yearMin}–${w.yearMax}` : '';
  const eraLabel = [era ? era.name : null, span].filter(Boolean).join(' · ');
  const races = (w.races || []).slice(0, 5);
  const glance = `
    <div class="chr-glance">
      <div class="chr-glance-head">
        <span class="chr-glance-world">${esc(meta.world_name || 'Unknown world')}</span>
        ${meta.altname ? `<span class="chr-glance-alt">${esc(meta.altname)}</span>` : ''}
        ${eraLabel ? `<span class="chr-glance-era">${esc(eraLabel)}</span>` : ''}
      </div>
      <div class="chr-glance-stats">
        <span><b>${namedCivs}</b> of <b>${civList.length}</b> civilizations have recorded history</span>
        <span><b>${(w.counts?.figures || 0).toLocaleString()}</b> historical figures</span>
        <span><b>${(w.living || 0).toLocaleString()}</b> still living</span>
        <span><b>${(w.counts?.sites || 0).toLocaleString()}</b> sites</span>
      </div>
      ${races.length ? `<div class="chr-glance-peoples"><span class="muted">Dominant peoples</span> ${races.map(r => raceChip(r.race, r.raceDisplay)).join(' ')}</div>` : ''}
    </div>
    <p class="chr-intro muted">This is the world's generated chronicle — DFHack's <span class="mono">world_history.txt</span> export: a snapshot of every civilization's leadership and faith at the end of world generation. Each entry lists the deities a civilization worships and its current rulers (★), with the year each reign began. Names link to their individual records where this region's data includes them.</p>`;
  // The world_history.txt chronicle itself, when uploaded.
  let chronicle;
  if (d.text) {
    const prose = t => /^[A-Z]/.test(t) && t.length < 60 && !/[.]$/.test(t)
      ? `<h3 class="chr-section">${esc(t)}</h3>` : `<div class="chr-text">${esc(t)}</div>`;
    const html = [];
    for (const t of d.preamble || []) html.push(prose(t));
    // Named civilizations carry the real record. Nameless ones are empty
    // placeholders (no population, no members, no history) — collapse them
    // into one summary line instead of listing dozens of blank entries.
    for (const c of civList) {
      if (!c.name) continue;
      html.push(`<div class="chr-civ"><a href="#/chronicle/civ/${c.i}"><b>${esc(c.name)}</b></a>${c.race ? ` <span class="chip">${esc(c.race.toLowerCase())}</span>` : ''}${c.entityId != null ? ' <span class="chip" title="recorded in this world\'s database">recorded</span>' : ''}</div>`);
      for (const l of c.lines) html.push(chrLine(l));
    }
    const emptyCivs = civList.filter(c => !c.name);
    if (emptyCivs.length) html.push(chrEmptySummary(emptyCivs));
    for (const t of d.tail || []) html.push(prose(t));
    chronicle = `<div class="chronicle">${html.join('')}</div>`;
  } else {
    chronicle = `<p class="muted">No chronicle uploaded. Drop the DFHack <span class="mono">world_history.txt</span> companion file on the upload screen to add one.</p>`;
  }
  content.innerHTML = `
    <h2>Chronicle</h2>
    <div class="sub">The world's historical record — a chronicle of its civilizations, their rulers, and their faith.</div>
    ${glance}
    <h3 class="chr-section">World history</h3>
    ${chronicle}`;
  bindChronicleEmpty();
});

// Summary line for the chronicle's nameless "empty" civilization entries.
// Click (or Enter/Space) expands the per-race breakdown; hover shows it too.
function chrEmptySummary(civs) {
  const counts = {};
  for (const c of civs) {
    const r = c.race || 'unknown';
    counts[r] = (counts[r] || 0) + 1;
  }
  const races = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const breakdown = races.map(([r, n]) => `${esc(r)} ×${n}`).join(' · ');
  return `<div class="chr-empty" role="button" tabindex="0" title="${esc(breakdown)}">
    <span class="chr-empty-arrow">▸</span>
    <b>${civs.length} empty civilization records</b>
    <span class="muted"> — ${races.length} minor races, no recorded history</span>
    <div class="chr-empty-detail" hidden>${breakdown}</div>
  </div>`;
}

function bindChronicleEmpty() {
  for (const el of document.querySelectorAll('.chr-empty')) {
    const toggle = () => {
      const detail = el.querySelector('.chr-empty-detail');
      const arrow = el.querySelector('.chr-empty-arrow');
      if (!detail) return;
      const show = detail.hasAttribute('hidden');
      if (show) detail.removeAttribute('hidden'); else detail.setAttribute('hidden', '');
      if (arrow) arrow.textContent = show ? '▾' : '▸';
    };
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
  }
}

route('/chronicle/civ/:i', async ([i]) => {
  const d = await getJSON('/api/chronicle');
  const c = (d.civs || []).find(x => x.i === +i);
  if (!c) { content.innerHTML = `<h2>Chronicle</h2><p class="muted">No such civilization entry.</p>`; return; }
  let ent = null;
  if (c.entityId != null) {
    try { ent = await getJSON(`/api/entities/${c.entityId}`); } catch { ent = null; }
  }
  const e = ent && ent.entity;
  const lines = c.lines.map(chrLine).join('');
  const un = !c.name ? (d.unnamed || {})[chrNormRace(c.race)] : null;
  const records = e ? `<div class="panel"><h3>World records</h3>
      <div class="skills">
        ${e.type ? `<span class="chip">${esc(e.type)}</span>` : ''}
        ${e.race ? raceChip(e.race, e.raceDisplay) : ''}
        ${e.population ? `<span class="chip mono">pop ${e.population}</span>` : ''}
        <span class="chip mono">${(ent.members || []).length} known members</span>
        ${(ent.sites || []).length ? `<span class="chip mono">${ent.sites.length} sites</span>` : ''}
        ${(ent.wars || []).length ? `<span class="chip mono">${ent.wars.length} conflicts</span>` : ''}
      </div>
      <p style="margin-top:10px"><a href="#/civs/${e.id}">Open the full civilization page →</a></p>
    </div>`
    : un ? `<div class="panel"><h3>World records</h3>
      <p class="muted">This entry is unnamed in the chronicle. The world's database holds <b>${un.count}</b> unnamed ${esc(c.race)} civilizations.</p>
      <p><a href="#/civs?people=${encodeURIComponent(un.token)}">Browse the recorded ${esc(c.race)} civilizations →</a></p>
    </div>`
    : c.name ? `<div class="panel"><h3>World records</h3>
      <p class="muted">Not among the powers recorded in this region's export — the chronicle covers the whole world, this page only its local slice.</p>
    </div>` : '';
  content.innerHTML = `
    <a class="back" href="#/chronicle">← Chronicle</a>
    <div class="figure-head"><h2>${c.name ? esc(c.name) : 'Unnamed civilization'}</h2>${c.race ? raceChip('', c.race) : ''}</div>
    <div class="chronicle">${lines || '<p class="muted">No further detail recorded for this civilization.</p>'}</div>
    ${records}`;
});

// ---- artifacts
route('/artifacts', async (params, url) => {
  rememberBack('artifact');
  const KEYS = ['name', 'site', 'category'];
  const d = await getJSON(`/api/artifacts?${qsFrom(url, KEYS)}`);
  const arts = d.artifacts;
  // Dashboard: one widget per artifact type category (global counts). Clicking
  // toggles the ?category= filter; the table below reflects it.
  const activeCat = url.searchParams.get('category') || '';
  const catUrl = name => {
    const sp = new URLSearchParams(url.searchParams);
    if (name && name !== activeCat) sp.set('category', name); else sp.delete('category');
    return `#/artifacts?${sp.toString()}`;
  };
  const cats = d.categories || [];
  const total = cats.reduce((s, c) => s + c.count, 0);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const card = (catName, label, count, active) => `
    <div class="card click ${active ? 'active' : ''}" onclick="location.hash='${catUrl(catName)}'">
      <div class="num">${count.toLocaleString()}</div>
      <div class="lbl">${esc(label)}</div>
    </div>`;
  const dash = `
    <div class="cards">
      ${card('', 'All artifacts', total, !activeCat)}
      ${cats.map(c => card(c.name, c.name, c.count, c.name === activeCat)).join('')}
    </div>`;
  content.innerHTML = `
    <h2>Artifacts</h2>
    <div class="sub">Named objects of legend, grouped by type. Click a category widget to filter; click an artifact for its creation history.</div>
    ${dash}
    ${fBar([
      { k: 'name', label: 'Artifact', type: 'text', ph: 'name contains…' },
      { k: 'site', label: 'Held at', type: 'select', options: [{ v: 'unstored', l: '— unstored —' }, ...((d.options && d.options.site) || [])] },
    ], url)}
    <div class="toolbar"><span class="count">${arts.length} artifacts${activeCat ? ` — ${esc(activeCat)}` : ''}</span></div>
    <table class="list"><thead><tr><th>Artifact</th><th>Type</th><th>Material</th><th>Location</th></tr></thead><tbody>
    ${arts.length ? arts.map(a => `<tr class="click" onclick="location.hash='#/artifacts/${a.id}'">
      <td><b>${esc(a.name)}</b></td>
      <td class="muted">${a.itemType ? esc(cap(a.itemType)) : '—'}</td>
      <td class="muted">${a.mat ? esc(a.mat) : '—'}</td>
      <td>${a.holderId != null ? `carried by ${figLink(a.holderId)}` : a.siteId != null ? siteLink(a.siteId) : '<span class="muted">unstored</span>'}</td></tr>`).join('') : emptyRow(4)}</tbody></table>`;
  bindFBar('#/artifacts', {});
});

route('/artifacts/:id', async ([id]) => {
  const arts = (await getJSON('/api/artifacts')).artifacts;
  const a = arts.find(x => String(x.id) === String(id));
  const created = await getJSON('/api/events?type=artifact+created&limit=50');
  const mine = created.events.filter(e => {
    const raw = typeof e.raw === 'string' ? JSON.parse(e.raw) : e.raw;
    return String(raw.artifact_id) === String(id);
  });
  content.innerHTML = `
    <a class="back" href="${backHref('artifact', '#/artifacts')}">← Artifacts</a>
    <div class="figure-head"><h2>${esc(a?.name || `artifact #${id}`)}</h2>${
      a && a.holderId != null ? `<span class="chip">carried by ${figLink(a.holderId)}</span>`
      : a && a.siteId != null ? `<span class="chip">stored at ${siteLink(a.siteId)}</span>`
      : '<span class="chip">unstored</span>'}${a && a.itemType ? ` <span class="chip">${esc(a.itemType)}</span>` : ''}${a && a.mat ? ` <span class="chip">${esc(a.mat)}</span>` : ''}</div>
    <div class="panel"><h3>Creation</h3>${eventTimeline(mine.length ? mine : created.events.slice(0, 3))}</div>`;
});

// ---- library
route('/library', async (params, url) => {
  const { sort, dir } = readSort(url);
  const KEYS = ['title', 'author', 'style', 'category'];
  const p = qsFrom(url, KEYS); p.set('sort', sort); p.set('dir', dir);
  const d = await getJSON(`/api/writings?${p}`);
  const LIB_COLS = [['title', 'Title'], ['author', 'Author'], ['form', 'Form'], ['style', 'Style']];
  const activeCat = url.searchParams.get('category') || '';
  // Dashboard: one widget per form category (global counts). Clicking a widget
  // toggles the ?category= filter; the Works table below reflects it. The
  // category widgets supersede the old single-form dropdown.
  const catUrl = name => {
    const sp = new URLSearchParams(url.searchParams);
    if (name && name !== activeCat) sp.set('category', name); else sp.delete('category');
    sp.set('sort', sort); sp.set('dir', dir);
    return `#/library?${sp.toString()}`;
  };
  const cats = d.categories || [];
  const total = cats.reduce((s, c) => s + c.count, 0);
  const card = (catName, label, count, active) => `
    <div class="card click ${active ? 'active' : ''}" onclick="location.hash='${catUrl(catName)}'">
      <div class="num">${count.toLocaleString()}</div>
      <div class="lbl">${esc(label)}</div>
    </div>`;
  const dash = `
    <div class="cards">
      ${card('', 'All works', total, !activeCat)}
      ${cats.map(c => card(c.name, c.name, c.count, c.name === activeCat)).join('')}
    </div>`;
  content.innerHTML = `
    <h2>Library</h2>
    <div class="sub">Written works of the world, grouped by form. Click a category widget to filter the shelf; click a column header to sort.</div>
    ${dash}
    ${fBar([
      { k: 'title', label: 'Title', type: 'text', ph: 'title contains…' },
      { k: 'author', label: 'Author', type: 'text', ph: 'author contains…' },
      { k: 'style', label: 'Style', type: 'select', options: (d.options && d.options.style) || [] },
    ], url)}
    <div class="panel"><h3>Works${activeCat ? ` <span class="muted">— ${esc(activeCat)}</span>` : ''} <span class="muted">(${d.works.length.toLocaleString()})</span></h3><table class="list"><thead><tr>${LIB_COLS.map(([k, l]) => srtTh(l, k, { sort, dir })).join('')}</tr></thead><tbody>
    ${d.works.length ? d.works.map(w => `<tr class="click" onclick="${w.authorId != null ? `location.hash='#/figures/${w.authorId}'` : ''}">
      <td><b>“${esc(w.title)}”</b></td>
      <td>${w.authorId != null ? figLink(w.authorId) : '<span class="muted">unknown</span>'}</td>
      <td class="muted">${esc(w.form)}${w.formName ? ` (${esc(w.formName)})` : ''}</td>
      <td class="muted">${esc(w.style || '')}</td></tr>`).join('') : emptyRow(4)}</tbody></table></div>
    <div class="panel"><h3>Forms</h3>${['poetic', 'musical', 'dance'].map(k =>
    `<div style="margin:6px 0"><span class="chip era">${k}</span> ${d.forms.filter(f => f.kind === k).map(f => `<span class="chip">${esc(f.name)}</span>`).join('')}</div>`).join('')}</div>`;
  bindFBar('#/library', { sort, dir });
  bindSort(sort, dir, '#/library', Object.fromEntries(qsFrom(url, KEYS)));
});

// ---------------------------------------------------------------- router

async function render() {
  const hash = location.hash || '#/overview';
  const [path, query] = hash.slice(1).split('?');
  if (!WORLD || path === '/worlds') {
    try { renderPicker((await getJSON('/api/worlds')).worlds); }
    catch (e) { content.innerHTML = `<h2>No worlds available</h2><p class="muted">${esc(e.message)}</p>`; }
    return;
  }
  const url = new URL('http://x' + (query ? '?' + query : ''));
  const nav = $('#nav');
  const key = '/' + (path.split('/')[1] || 'overview');
  for (const a of nav.querySelectorAll('a')) a.classList.toggle('active', a.getAttribute('href') === '#' + key);

  for (const { rx, fn } of routes) {
    const m = path.match(rx);
    if (!m) continue;
    try {
      await fn(m.slice(1), url);
    } catch (err) {
      console.error(err);
      if (!WORLD) { renderPicker((await getJSON('/api/worlds')).worlds); return; }
      content.innerHTML = `<h2>Error</h2><p class="muted">${esc(err.message)}</p>`;
    }
    return;
  }
  content.innerHTML = `<h2>Not found</h2><p class="muted">Unknown view <span class="mono">${esc(path)}</span>. <a href="#/overview">Go home</a>.</p>`;
}

window.addEventListener('hashchange', render);

// search bar — realtime type-ahead over names (figures, sites, regions, civs, …)
const searchInput = $('#search'), resultsBox = $('#results');
const KIND_FRAG = { figure: 'figures', site: 'sites', region: 'regions', civ: 'civs', artifact: 'artifacts', collection: 'wars', work: 'library' };
const KIND_ORDER = ['figure', 'site', 'region', 'civ', 'artifact', 'peak', 'construction', 'collection', 'work'];
const KIND_NAME = { figure: 'Figures', site: 'Sites', region: 'Regions', civ: 'Civilizations', artifact: 'Artifacts', peak: 'Peaks', construction: 'Constructions', collection: 'Wars & Stories', work: 'Works' };
let searchTimer, searchGen = 0, searchAbort = null, searchOpts = [], searchSel = -1;

// highlight the matched substring (case-insensitive literal) in the label
function hl(text, q) {
  const t = String(text ?? '');
  const i = t.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
}

function searchHref(r) {
  if (r.kind === 'peak' || r.kind === 'construction')
    return `#/map?focus=${r.x},${r.y}&n=${encodeURIComponent(r.label)}`;
  return `#/${KIND_FRAG[r.kind]}/${r.id}`;
}

function closeSearch() {
  searchGen++;                       // invalidate any in-flight request
  if (searchAbort) { searchAbort.abort(); searchAbort = null; }
  clearTimeout(searchTimer);
  searchOpts = []; searchSel = -1;
  resultsBox.classList.remove('open');
  resultsBox.innerHTML = '';
  searchInput.setAttribute('aria-expanded', 'false');
}

function renderResults(q, results) {
  searchOpts = []; searchSel = -1;
  if (!results.length) {
    resultsBox.innerHTML = `<div class="row sr-empty">No matches for “${esc(q)}”</div>`;
    resultsBox.classList.add('open');
    searchInput.setAttribute('aria-expanded', 'true');
    return;
  }
  const groups = new Map();
  for (const r of results) {
    if (!groups.has(r.kind)) groups.set(r.kind, []);
    groups.get(r.kind).push(r);
  }
  let html = '';
  for (const kind of [...KIND_ORDER, ...groups.keys()].filter((k, i, a) => groups.has(k) && a.indexOf(k) === i)) {
    html += `<div class="sr-group">${esc(KIND_NAME[kind] || kind)}</div>`;
    for (const r of groups.get(kind)) {
      const idx = searchOpts.length;
      searchOpts.push(r);
      html += `<div class="row" role="option" id="sr-opt-${idx}" data-idx="${idx}" aria-selected="false">
        <span>${hl(r.label, q)}</span><span class="kind">${esc(r.kind)}</span></div>`;
    }
  }
  resultsBox.innerHTML = html;
  resultsBox.classList.add('open');
  searchInput.setAttribute('aria-expanded', 'true');
}

function searchMove(d) {
  if (!searchOpts.length) return;
  searchSel = (searchSel + d + searchOpts.length) % searchOpts.length;
  for (const el of resultsBox.querySelectorAll('[data-idx]')) {
    const on = +el.dataset.idx === searchSel;
    el.classList.toggle('active', on);
    el.setAttribute('aria-selected', String(on));
  }
  resultsBox.querySelectorAll('[data-idx]')[searchSel]?.scrollIntoView({ block: 'nearest' });
}

function searchGo(r) {
  closeSearch();
  searchInput.blur();
  location.hash = searchHref(r);
}

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (!q) { closeSearch(); return; }
  searchTimer = setTimeout(() => {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    const gen = ++searchGen;
    getJSON('/api/search?q=' + encodeURIComponent(q), { signal: searchAbort.signal })
      .then(d => { if (gen === searchGen && searchInput.value.trim() === q) renderResults(q, d.results); })
      .catch(() => { /* aborted or network blip — next keystroke retries */ });
  }, 140);
});

searchInput.addEventListener('keydown', e => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && resultsBox.classList.contains('open')) {
    e.preventDefault();
    searchMove(e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter' && resultsBox.classList.contains('open') && searchOpts.length) {
    e.preventDefault();
    searchGo(searchOpts[Math.max(searchSel, 0)]);
  } else if (e.key === 'Escape') {
    closeSearch();
  }
});

resultsBox.addEventListener('mousedown', e => {
  const row = e.target.closest('[data-idx]');
  if (row) { e.preventDefault(); searchGo(searchOpts[+row.dataset.idx]); }
});
document.addEventListener('click', e => { if (!e.target.closest('#searchwrap')) closeSearch(); });
document.addEventListener('keydown', e => {
  const tag = document.activeElement?.tagName || '';
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) { e.preventDefault(); searchInput.focus(); searchInput.select(); }
});

// ---------------------------------------------------------------- world picker

function renderPicker(worlds) {
  document.body.classList.add('picking');
  content.innerHTML = `
    <div class="picker">
      <h1>⛰ Legends Tome</h1>
      <div class="sub">Choose an imported world to explore, or upload a new Dwarf Fortress legends XML export.</div>
      ${worlds.length ? `<div class="world-grid">${worlds.map(w => `
        <div class="world-card${w.id === WORLD ? ' active' : ''}" tabindex="0" data-id="${esc(w.id)}">
          <button class="del" title="Delete this world" aria-label="Delete ${esc(w.name)}" data-id="${esc(w.id)}">✕</button>
          <h3>${esc(w.name)}</h3>
          ${w.altname ? `<div class="altname">“${esc(w.altname)}”</div>` : ''}
          <div class="file">${esc(w.file)}${w.format === 'legends_plus' ? ' <span class="chip era">expanded</span>' : ''}${w.enriched && w.format !== 'legends_plus' ? ' <span class="chip era">✦ enriched</span>' : ''}${w.mapSize ? ` <span class="chip mono">${esc(w.mapSize)}</span>` : ''}</div>
          ${w.error
            ? `<div style="color:var(--danger)" class="small">${esc(w.error)}</div>`
            : `<div class="stats">
                <span><b>${w.figures}</b> figures</span>
                <span><b>${w.events}</b> events</span>
                <span><b>${w.sites}</b> sites</span>
                <span><b>${w.civs}</b> civilizations</span>
                <span><b>${w.regions}</b> regions</span>
                <span>Y<b>${w.yearMin}</b>–<b>${w.yearMax}</b></span>
              </div>
              ${w.portraits && w.portraits.expected ? `<div class="small ${w.portraits.have ? 'muted' : ''}" style="margin-top:6px" title="Expected counts figures of races the portrait compositor supports; goblin/kobold sheets are broken upstream, so the gap can be permanent.">${w.portraits.have ? `portraits ${w.portraits.have.toLocaleString()} / ${w.portraits.expected.toLocaleString()}` : 'portraits: not composed — run tools/portraits.py (README → Portraits)'}</div>` : ''}
              <div class="open-hint">${w.id === WORLD ? '● current world — click to re-open' : 'Open world →'}</div>`}
        </div>`).join('')}</div>`
        : '<p class="muted">No worlds imported yet — upload a <span class="mono">legends.xml</span> below.</p>'}
      <div class="dropzone" id="dropzone" tabindex="0">
        ⬆ Drop the Dwarf Fortress <b>legends XML</b> here — <span class="mono">region-NN-legends.xml</span> is the primary export.
        Or select all of it at once: DFHack enrichment files
        (<span class="mono">legends_plus.xml</span>, <span class="mono">world_map.csv</span>,
        <span class="mono">world_sites_and_pops.txt</span>, <span class="mono">world_history.txt</span>)
        are detected automatically.<br>
        <span class="small">Upload just the legends XML first? We'll prompt you to add the enrichment files after import.</span>
      </div>
      <input type="file" id="fileinput" accept=".xml,.csv,.txt,text/xml,application/xml" multiple hidden>
      <div class="upload-progress" id="uprog" hidden>
        <div class="bar"><i></i></div>
        <div class="msg"></div>
      </div>
    </div>`;
  for (const card of content.querySelectorAll('.world-card')) {
    const open = () => { if (!card.querySelector('[style*="danger"]')) setWorld(card.dataset.id); };
    card.addEventListener('click', open);
    card.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  }
  for (const btn of content.querySelectorAll('.world-card .del')) {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      deleteWorld(btn.dataset.id);
    });
  }
  const dz = $('#dropzone'), fi = $('#fileinput');
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('keydown', e => { if (e.key === 'Enter') fi.click(); });
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', e => {
    e.preventDefault(); dz.classList.remove('drag');
    if (e.dataTransfer.files.length) uploadFiles([...e.dataTransfer.files]);
  });
  fi.addEventListener('change', () => { if (fi.files.length) uploadFiles([...fi.files]); });
}

function classifyFiles(files) {
  const xmls = files.filter(f => /\.xml$/i.test(f.name));
  const plus = xmls.find(f => /legends_plus/i.test(f.name)) || null;
  const xml = xmls.find(f => f !== plus && /legends/i.test(f.name)) || plus || xmls[0] || null;
  const companions = [];
  for (const f of files) {
    if (f === xml) continue;
    const n = f.name.toLowerCase();
    if (f === plus) companions.push(['plus', f]);
    else if (n.endsWith('.csv') || n.includes('world_map')) companions.push(['map', f]);
    else if (n.includes('sites_and_pops')) companions.push(['pops', f]);
    else if (n.includes('history')) companions.push(['history', f]);
  }
  return { xml, companions };
}

async function uploadFiles(files) {
  const { xml, companions } = classifyFiles(files);
  if (!xml && companions.length && WORLD) {
    // companion files dropped onto the picker → enrich the current world
    for (const [kind, f] of companions)
      await uploadXHR(`/api/world/${encodeURIComponent(WORLD)}/companion?kind=${kind}`, f);
    showUploadMsg(`Enriched the current world with ${companions.length} file(s).`);
    return;
  }
  if (!xml) return showUploadMsg('No .xml legends file found among the uploaded files.', true);
  const prog = $('#uprog');
  prog.innerHTML = '<div class="bar"><i></i></div><div class="msg"></div>';
  const bar = prog.querySelector('i'), msg = prog.querySelector('.msg');
  prog.hidden = false; msg.classList.remove('err'); bar.style.width = '0';
  const total = 1 + companions.length;
  const step = i => bar.style.width = (i / total * 100).toFixed(1) + '%';
  step(0);
  msg.textContent = `Importing ${xml.name} (1/${total})…`;
  const resp = await uploadXHR('/api/upload?name=' + encodeURIComponent(xml.name), xml,
    f => { if (f.lengthComputable) bar.style.width = (f.loaded / f.total * (1 / total) * 100).toFixed(1) + '%'; });
  const world = resp && resp.world;
  if (!world || !world.id) {
    msg.classList.add('err');
    msg.textContent = (resp && resp.error) || (world && world.error) || 'Upload failed';
    return;
  }
  step(1);
  for (let i = 0; i < companions.length; i++) {
    const [kind, file] = companions[i];
    msg.textContent = `Adding ${kind} companion (${1 + i}/${total})…`;
    const r = await uploadXHR(`/api/world/${encodeURIComponent(world.id)}/companion?kind=${kind}`, file);
    if (!r || r.error) {
      msg.classList.add('err');
      msg.textContent = `Companion ${file.name} failed: ${(r && r.error) || 'error'}`;
      return;
    }
    step(2 + i);
  }
  bar.style.width = '100%';
  if (world.format !== 'base') {
    msg.textContent = `Imported “${world.name}”. Entering world…`;
    setTimeout(() => setWorld(world.id), 500);
    return;
  }
  renderEnrichPrompt(world);
}

const ENRICH_SLOTS = [
  { kind: 'plus',    ico: '✦', accept: '.xml', label: 'legends_plus.xml',
    desc: 'Expanded detail — identities, event relationships, peaks, rivers, world constructions' },
  { kind: 'map',     ico: '▦', accept: '.csv', label: 'world_map.csv',
    desc: 'Biome terrain map with elevation, evilness and savagery per tile' },
  { kind: 'pops',    ico: '⚒', accept: '.txt', label: 'world_sites_and_pops.txt',
    desc: 'Site names, owners and populations' },
  { kind: 'history', ico: '✍', accept: '.txt', label: 'world_history.txt',
    desc: 'The full written chronicle of the world' },
];

function renderEnrichPrompt(world) {
  const prog = $('#uprog');
  prog.hidden = false;
  prog.innerHTML = `
    <div class="enrich">
      <h3>✦ Enrich “${esc(world.name)}”</h3>
      <p class="muted">DFHack exports enrichment files next to <span class="mono">legends.xml</span>.
        Add any of them to unlock the biome map, chronicle, populations and deeper event detail.
        You can add more later from this screen.</p>
      ${ENRICH_SLOTS.map(s => `
        <label class="enrich-slot" data-kind="${s.kind}">
          <input type="file" accept="${s.accept}" hidden>
          <span class="ico">${s.ico}</span>
          <span class="col"><b>${s.label}</b><em>${s.desc}</em></span>
          <span class="st">Choose file…</span>
        </label>`).join('')}
      ${world.portraits && !world.portraits.have && world.portraits.expected ? `
      <div class="enrich-portraits">
        <b>◐ Portraits are not composed for “${esc(world.name)}” yet.</b>
        <p class="muted">Importing a world never creates portraits — run the compositor once
          per world (Python 3.11+ and <span class="mono">pip install df-portrait-compositor</span>):</p>
        <pre class="mono">python3 tools/portraits.py worlds/${esc(world.id)}.db</pre>
        <p class="muted">For syndrome and hair/beard detail from the game, first run
          <span class="mono">portrait-dump</span> in the DFHack console from a loaded <b>fortress map</b>,
          then pass its <span class="mono">portrait-dump.json</span> as a second argument. Portraits then
          appear on figure pages and in family trees — full steps in README → Portraits.</p>
      </div>` : ''}
      <div class="enrich-actions">
        <button class="btn primary enter">Explore “${esc(world.name)}” →</button>
      </div>
    </div>`;
  let added = 0;
  for (const slot of prog.querySelectorAll('.enrich-slot')) {
    const kind = slot.dataset.kind;
    const input = slot.querySelector('input');
    const st = slot.querySelector('.st');
    input.addEventListener('change', async () => {
      const f = input.files[0];
      if (!f) return;
      st.textContent = 'Adding…';
      slot.classList.add('busy');
      const r = await uploadXHR(`/api/world/${encodeURIComponent(world.id)}/companion?kind=${kind}`, f);
      slot.classList.remove('busy');
      if (r && !r.error) {
        added++;
        slot.classList.add('done');
        st.textContent = '✓ ' + f.name;
      } else {
        slot.classList.add('fail');
        st.textContent = '✕ ' + ((r && r.error) || 'failed');
      }
    });
  }
  prog.querySelector('.enter').addEventListener('click', () => setWorld(world.id));
}

function uploadXHR(url, file, prog) {
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    if (prog) xhr.upload.onprogress = prog;
    xhr.onload = () => {
      let j = {};
      try { j = JSON.parse(xhr.responseText); } catch { /* keep empty */ }
      resolve(xhr.status === 200 ? j : { error: j.error || `HTTP ${xhr.status}` });
    };
    xhr.onerror = () => resolve({ error: 'network error' });
    xhr.send(file);
  });
}

async function deleteWorld(id) {
  const btn = content.querySelector(`.world-card .del[data-id="${CSS.escape(id)}"]`);
  if (btn && !btn.dataset.confirm) {
    // two-step confirm inline so the name is visible before committing
    btn.dataset.confirm = '1';
    btn.textContent = 'Sure?';
    btn.classList.add('confirm');
    setTimeout(() => {
      if (btn.isConnected && btn.dataset.confirm) {
        delete btn.dataset.confirm;
        btn.textContent = '✕';
        btn.classList.remove('confirm');
      }
    }, 3000);
    return;
  }
  try {
    const r = await fetch('/api/world/' + encodeURIComponent(id), { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    if (WORLD === id) {
      WORLD = null;
      localStorage.removeItem('legends.world');
    }
    const worlds = (await getJSON('/api/worlds')).worlds;
    renderPicker(worlds);
    showUploadMsg(`Deleted “${id}”.`, false);
  } catch (e) {
    showUploadMsg(`Delete failed: ${e.message}`, true);
    if (btn) { delete btn.dataset.confirm; btn.textContent = '✕'; btn.classList.remove('confirm'); }
  }
}

function showUploadMsg(text, isErr) {
  const prog = $('#uprog'); prog.hidden = false;
  let msg = prog.querySelector('.msg');
  if (!msg) { msg = document.createElement('div'); msg.className = 'msg'; prog.appendChild(msg); }
  msg.textContent = text; msg.classList.toggle('err', !!isErr);
}

async function loadChrome() {
  const w = await getJSON('/api/world');
  $('#curworld').textContent = w.meta.world_name || WORLD;
  $('#eras').innerHTML = w.eras.map(e => `<span class="chip era">${esc(e.name)} · Y${e.startYear}</span>`).join(' ') +
    `<div class="small">years ${w.yearMin}–${w.yearMax}</div>`;
}

async function setWorld(id) {
  WORLD = id;
  localStorage.setItem('legends.world', id);
  document.body.classList.remove('picking');
  await loadNames();
  await loadChrome();
  if (location.hash === '#/worlds' || location.hash === '' || location.hash === '#/')
    location.hash = '#/overview';
  render();
}

$('#switchworld').addEventListener('click', () => { location.hash = '#/worlds'; });

// ---------------------------------------------------------------- boot

(async () => {
  let worlds = [], worldsOk = false;
  try { worlds = (await getJSON('/api/worlds')).worlds; worldsOk = true; }
  catch (e) { console.error('worlds list failed:', e); }
  // Only drop the selection when the list genuinely loaded and the world is
  // gone — a failed fetch (e.g. an aborted boot navigation) must not erase it.
  if (worldsOk && WORLD && !worlds.some(w => w.id === WORLD && !w.error)) {
    WORLD = null;
    localStorage.removeItem('legends.world');
  }
  if (!WORLD || location.hash === '#/worlds') return renderPicker(worlds);
  await loadNames();
  await loadChrome();
  render();
})();
