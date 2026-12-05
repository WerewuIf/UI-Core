/* automator.js — Automator addon for Core (one file, swappable parts)
 *
 * Plain script, no ==UserScript== header. `Core` is in scope (>= 3.16.0: Core.auth, Core.potions, Core.tab, Core.me, and Core.caps/call for presets;
 * on an older Core everything works except the per-boss preset dropdowns).
 *
 *   PART 0  KERNEL     config, log, diagnostics, action queue, player state, auth guard, part registry, scheduler
 *   PART 1  BOSSES     wave bosses: roster, authoritative page scans, attack engine, side-mob (toggle), potions,
 *                      auto-farm coordination, preset bridge (gear / crystal / pet, found through Core capabilities)
 *   PART 1b BUILD KIT  crystals + sigils that follow the Build Engine's gear / pets, and the way back (swappable: without it Auto still
 *                      picks gear + pets, it just leaves crystals and sigils alone)
 *   PART 2  DUNGEONS   Castle bosses (+ Khaal phases), Shadowbridge Gribble swarm. NOT the cube: Cube Suite owns it
 *                      (the Bosses > Dungeons tab has a Cube fold next to Castle / Shadowbridge: PvP + SA as one line of info pills each (they run by
 *                      themselves), the PvE rooms as bubbles with an on / off switch and an editor (mobs, caps, timed caps), the PvE settings in one fold
 *                      (Cube Suite 3.6.1+: cube.pve.get / cube.pve.set). Node states are live only while Cube Suite runs).
 *                      Swappable: turn the part off (or delete it) and the wave bosses keep working.
 *   PART 3  DUELS      Phase duels, shared by wave and dungeon bosses
 *   PART 4  LOOT       graveyard scan + persisted ledger (corpses remembered by id, checked on their battle page before looting) + EXP-aware auto-loot,
 *                      levelUpFirst (Graveyard: the next potion is looted instead when corpses of a CLOSED dungeon wait, or above the level limit; closed-dungeon corpses first, then the rest oldest first, until the level rises; nothing is looted in bulk)
 *   PART 4b LOOT SCAN  reads every boss's loot / level / EXP cap into the cap choices; Export .txt (swappable)
 *   PART 5a FARM       the one auto-farm service (basic wave mobs only): level-400 tolerant, 10% batching, safe restore of your own set-up
 *   PART 5b TASKS      task master: Monsters, Adventure Guild, Battle Pass, Merchant (weekly), Extraction (shadows), PvP placeholders; Automator.tasks.define({...}) adds more
 *   PART 5c CUBE RUN   scheduled Cube fast run: pauses the rest, watches for the new Cube every few seconds, jumps in (drives Cube Suite; swappable)
 *   PART 5  [slots]    other parts: Kernel.register({ id, name, icon, every, tick, panel })
 *   PART 5  PANEL      Core.float panel: Tasks, Overview, Bosses (Waves | Dungeons, waves grouped by area), Loot, Settings, Activity
 *
 * LOOT DATA: the Loot scan (PART 4b, the Scan button at the top of the Bosses tab) reads every boss's battle page and saves its loot DMG
 * requirements, Level Req and EXP Cap into one store ('automator-loot'). Here they become the cap choices of each boss, the
 * default cap of a boss is its highest loot requirement, and bosses the roster did not know yet are added. Export .txt writes it all out.
 */
Core.module({
  id: 'automator', name: 'Automator', icon: '🤖', version: '1.19.8',
  // Offered to other addons through Core capabilities (guides/REFERENCE.md §9, "Capabilities"):
  //   automator.status() -> the status string     automator.start() / automator.stop()     automator.scan() -> scan the bosses now
  provides: (api) => api && api.start ? {
    'automator.status': { fn: api.status, doc: 'what the automator is doing right now', returns: 'string' },
    'automator.start':  { fn: api.start,  doc: 'start auto-attacking the ticked bosses' },
    'automator.stop':   { fn: api.stop,   doc: 'stop attacking' },
    'automator.scan':   { fn: api.scanNow, doc: 'rescan the bosses now' },
  } : {},
  init(Core) {
'use strict';
const ID = 'automator', VERSION = '1.19.8';
const FARM_MARK = '\u2063farm\u2063';          // a task line is written when the task looks; this marks where the farm's state goes, filled in live when the line is drawn (a line saying "queued" while the farm is already checking the graveyard was stale)
if (window.__automatorLoaded) { console.warn('[automator] already loaded', window.__automatorLoaded); return null; }
window.__automatorLoaded = VERSION;

/* ===================================================================================================================
 * PART 0 — KERNEL
 * ================================================================================================================ */

const BASE = location.origin;
const sleep = Core.sleep;
const ts = () => new Date().toLocaleTimeString('en-GB', { hour12: false });
const esc = Core.esc;
const cookie = (n) => { const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; };
function parseNum(v, fb = 0) { const n = parseInt(String(v == null ? '' : v).replace(/[,\s_]/g, ''), 10); return Number.isFinite(n) ? n : fb; }
function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}
function fmtDur(ms) {
  let s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + 's';
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60);
  const out = [];
  if (d) out.push(d + 'd'); if (h) out.push(h + 'h'); if (m && !d) out.push(m + 'm');
  return out.join(' ') || '0m';
}
// "5B", "750m", "1.5b", "2,000,000,000" -> number (null if unreadable)
function parseCap(str) {
  const m = String(str == null ? '' : str).trim().replace(/[,_\s]/g, '').match(/^(\d+(?:\.\d+)?)([kmbt])?$/i);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] || '').toLowerCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}
const parseHtml = (html) => new DOMParser().parseFromString(html, 'text/html');

/* ---- config (one Core.store, per player, shared across tabs) ---------------------------------------------------- */
const OPT_MODE = 'dps';                                               // what the Build Engine maximises:  'noncrit' = the best plain (non-crit) hit  |  'dps' = the best average hit (non-crit and crit, weighted by crit rate)
const DEFAULT_CFG = {
  v: 2,                                // 2 = the old-default migrations in mergeCfg() have run (they must not rerun: they used to overwrite a value you typed)
  targets: [],                         // nameLow list = enabled bosses, in priority order (first alive + uncapped wins)
  bosses: {},                          // nameLow -> { cap, targeting:'auto|normal|shielded', <kind>:'' | '__keep' | presetId (one per preset kind offered: gear, crystal, pet, …; '' = use the default loadout), schedule:[{ at:'HH:MM', cap }] (server time) }
  loadout: {},                         // preset kind -> preset id applied on every boss without a pick of its own ('' = keep what is equipped)
  autoBuild: { enabled: false, order: true, crystals: true, sigils: true, restore: true },   // enabled: every boss (wave, Generals, dungeon bosses and mobs) gets the Build Engine's best gear + pets. crystals: Auto-assign Best on the gear that is on. sigils: move with the pets. order: fewest build changes between bosses. restore: put your own build back when the run stops
  defaultBossCap: 3_000_000_000,
  maxTier: 'WORLD_BREAKER',            // always the strongest; pickTier steps down only when less is left under the cap
  classOverride: 'auto', useClassSkill: true,
  attackDelayMs: 0,                    // extra pause between swings, WAVE bosses (0: swings are only spaced by the request gap)
  dungeonAttackDelayMs: 0,             // dungeon bosses chain swings back-to-back
  minActionGapMs: 450, skillToAttackGapMs: 1250,
  fightScanMs: 300000,                 // THE scan interval: wave pages and dungeon maps follow this (Settings → Timing, in minutes). The graveyard task has its own interval in days (Tasks → Graveyard); Scan graveyard / Loot now / out of stamina work any time
  spawnLeadMs: 5000,
  mana: { enabled: true, type: 'S', threshold: 20 },     // drink a mana potion when MP <= threshold (or below the class skill's cost)
  stam: { enabled: false, item: 'Large Stamina Potion', queue: 10, save: { thresholdPct: 100 } },     // item: 'Large Stamina Potion' | 'Full Stamina Potion'; queue: how many the server Auto-Farm may drink per run. LOCKED at 10: there is no setting for it in the panel and a saved value is ignored on load (cfg.stam.queue is only there for the code; 0 = no limit)
  hp: { enabled: false, thresholdPct: 0 },                // drinks when the server says you are dead (HP 0)
  autoFarmControl: true,
  autoDuel: true,
  sideMob: { enabled: false },                         // shield pierce on a side mob: automatic once switched on (off: it shouldn't be needed)
  autoLoot: { enabled: false, mode: 'toLevel', claimGapMs: 250 },
  parts: { bosses: true, dungeons: true, duels: true, loot: true },
  tasks: {                             // the Tasks tab: one switch per task (Monsters is the boss run itself)
    guild:    { enabled: false, everyMin: 60, collect: true, collectFarm: true, skill: true },   // everyMin = the longest wait only: a task wakes itself when something is due
    bp:       { enabled: false, everyMin: 60 },
    merchant: { enabled: false, everyMin: 60 },
    graveyard: { enabled: false, keepLevels: 5, everyDays: 1 },   // keepLevels = while the corpses are worth up to this many level-ups they are saved and potions are used as usual; above it, the next potion is looted instead (oldest corpses, one level-up at a time); everyDays = how often it rescans the graveyard
    extract:  { enabled: false, everyMin: 5, mob: '' },   // shadow extraction (PART 5b): mob = the ONE Grakthar gate mob type to extract, by lower-case name ('' = none)
    pvp:      { solo: { enabled: false }, team: { enabled: false } },   // placeholders until the PvP module registers itself
    cube:     { enabled: false, tyrant: true },    // Cube Suite is handed to the Automator: Start turns its automation on, Stop leaves it paused. tyrant: while it drives, Tyrant Conclave (node 9) is switched on for every Cube (the Cube page still works by hand while stopped)
    monsters: { enabled: true },       // the boss engine's own switch (Start / Stop is the master switch for everything)
    farm:     { auto: true },        // auto: use Auto-Farm when the game allows it (level 400+); the normal attack path otherwise
  },
  cubeFast: { enabled: false, day: 'sun', time: '23:00', leadMin: 5, pollSec: 5 },   // scheduled Cube fast run (PART 5c). day + time are SERVER time (IST)
  logFilter: 'all',
};
const cfgStore = Core.store(ID, { def: DEFAULT_CFG });
const stateStore = Core.store(ID + '-state', { def: { run: false, afPaused: 0, board: {}, status: 'STOPPED', statusAt: 0, mainTab: '' } });
const logStore = Core.store(ID + '-log', { def: [] });

function mergeCfg(saved) {
  const d = JSON.parse(JSON.stringify(DEFAULT_CFG)), s = saved && typeof saved === 'object' ? saved : {};
  const out = Object.assign(d, s);
  for (const k of ['mana', 'hp', 'sideMob', 'autoLoot', 'autoBuild']) out[k] = Object.assign({}, DEFAULT_CFG[k], s[k] || {});
  { const ab = out.autoBuild; ab.enabled = !!ab.enabled; ab.order = ab.crystals = ab.sigils = ab.restore = true; }   // only Auto is a choice: fewest changes, best crystals, sigils following the pets and putting your build back are always on (old saves with them off are overridden)
  delete out.sideMob.locked; delete out.sideMob.lockedKey; delete out.sideMob.source;      // (old picks: the pierce is automatic now)
  out.autoLoot.mode = 'toLevel';                                     // claims only what levels you up: not a setting any more
  out.parts = Object.assign({}, DEFAULT_CFG.parts); Object.keys(out.parts).forEach((k) => { out.parts[k] = true; });   // modules are always on
  out.tasks = (() => { const d = JSON.parse(JSON.stringify(DEFAULT_CFG.tasks)), t = s.tasks && typeof s.tasks === 'object' ? s.tasks : {};
    for (const k of Object.keys(d)) { const v = t[k]; if (!v || typeof v !== 'object') continue; if (k === 'pvp') { for (const j of Object.keys(d.pvp)) d.pvp[j] = Object.assign({}, d.pvp[j], v[j] && typeof v[j] === 'object' ? v[j] : {}); } else d[k] = Object.assign({}, d[k], v); }
    return d; })();
  { const g = out.tasks.graveyard, d = DEFAULT_CFG.tasks.graveyard, k = Number(g.keepLevels), e = Number(g.everyDays);
    g.enabled = !!g.enabled; g.keepLevels = Number.isFinite(k) && k >= 0 && k <= 50 ? Math.round(k) : d.keepLevels;
    g.everyDays = Number.isFinite(e) && e >= 0.25 && e <= 30 ? Math.round(e * 100) / 100 : d.everyDays;
    for (const x of ['everyMin', 'checkMin', 'pile', 'expiryH', 'levelUp', 'maxDays']) delete g[x]; }      // (older versions had minutes, triggers and a stash size: retired; the days are the whole schedule now)
  { const x = out.tasks.extract; if (typeof x.mob !== 'string') x.mob = ''; if (!x.mob && x.mobs && typeof x.mobs === 'object') x.mob = Object.keys(x.mobs).find((k) => x.mobs[k]) || '';
    x.mob = x.mob.trim().toLowerCase(); delete x.mobs; }      // (1.14.x ticked any number of mobs: the first ticked one carries over)
  out.cubeFast = (() => { const d = DEFAULT_CFG.cubeFast, v = Object.assign({}, d, s.cubeFast && typeof s.cubeFast === 'object' ? s.cubeFast : {}), n = (x, lo, hi, dflt) => (Number.isFinite(+x) && +x >= lo && +x <= hi ? +x : dflt);
    v.enabled = !!v.enabled; v.leadMin = n(v.leadMin, 1, 60, d.leadMin); v.pollSec = n(v.pollSec, 2, 60, d.pollSec); delete v.holdMin;   // (an older save may still carry the removed 'give up after' setting)
    v.time = parseClock(v.time) || d.time; if (!/^(sun|mon|tue|wed|thu|fri|sat)$/.test(v.day)) v.day = d.day; return v; })();
  out.maxTier = 'WORLD_BREAKER';
  // stamina: one potion (Large or Full). Older saves had two slots (A, then B): keep whichever was switched on.
  const os = s.stam || {}, A = os.A || {}, B = os.B || {};
  const on = os.enabled != null ? !!os.enabled : !!(A.enabled || B.enabled);
  const item = os.item || (A.enabled ? A.item : B.enabled ? B.item : '') || DEFAULT_CFG.stam.item;
  out.stam = { enabled: on, item: /full/i.test(item) ? 'Full Stamina Potion' : 'Large Stamina Potion', queue: DEFAULT_CFG.stam.queue, save: (() => { const sv = Object.assign({}, DEFAULT_CFG.stam.save, os.save); if (sv.enabled === false) sv.thresholdPct = 100; delete sv.enabled; return sv; })() };   // the switch is gone: it was off -> 100 (never save)
  out.hp.thresholdPct = 0;
  if (!(s.v >= 2)) {                                                  // old defaults move to the new ones, ONCE (matching on the value alone also rewrote a 30 s scan or 500 ms claim gap you chose yourself, on every reload / tab sync)
    if (out.fightScanMs === 30000) out.fightScanMs = 300000;
    if (out.attackDelayMs === 350) out.attackDelayMs = 0;
    if (out.autoLoot.claimGapMs === 500) out.autoLoot.claimGapMs = 250;
  }
  out.v = 2;
  delete out.autoLoot.scanMs; delete out.maxIdleRecheckMs;            // retired: the graveyard no longer scans on a timer
  delete out.mana.fullMaxAt0; delete out.mana.fillTo; delete out.mana.name;
  out.loadout = s.loadout && typeof s.loadout === 'object' ? Object.assign({}, s.loadout) : {};
  if (out.loadout.best && out.loadout.best !== '__keep') out.autoBuild.enabled = true;
  delete out.loadout.best;
  out.targets = Array.isArray(s.targets) ? s.targets.slice() : [];
  out.bosses = s.bosses && typeof s.bosses === 'object' ? s.bosses : {};
  out.shadowAll = !!s.shadowAll;                                   // show every Shadowbridge mob type (off: only the Gribbles and the boss are loaded)
  out.ignored = Array.isArray(s.ignored) ? s.ignored.filter((x) => typeof x === 'string') : [];      // monsters you removed: the loot scan never adds them back
  for (const o of Object.values(out.bosses)) {                               // one "switch cap at" pair -> the first cap change
    if (!o) continue;
    if (o.switchAt && o.capAfterSwitch != null && !Array.isArray(o.schedule)) o.schedule = [{ at: o.switchAt, cap: o.capAfterSwitch }];
    delete o.switchAt; delete o.capAfterSwitch;
    if (o.best === '__keep') { if (!o.gear) o.gear = '__keep'; if (!o.pet) o.pet = '__keep'; }              // the old "Best" dropdown: keep equipped = keep gear + pets
    delete o.best; delete o.build;                                                                         // (a boss follows the Loadout card unless it has a gear / pet pick of its own)
  }
  return out;
}
let cfg = mergeCfg(cfgStore.get());
function saveCfg() { cfgStore.set(cfg); }
const lootOn = () => !!cfg.autoLoot.enabled;   // Auto-loot: out of stamina and no potion left -> loot what levels you up
const graveyardOn = () => !!(cfg.tasks && cfg.tasks.graveyard && cfg.tasks.graveyard.enabled);   // Graveyard: while the corpses are worth more than its level limit, the next potion is looted instead
const levelText = (P) => !P || !P.ok ? null : !P.all ? `📈 Next level-up: ${fmtNum(P.need)} EXP · no EXP corpses known yet` : P.picks.length ? `📈 Next level-up: ${fmtNum(P.need)} EXP · the ${P.picks.length} ${P.closed && P.closed.n ? '' : 'oldest '}corpse${P.picks.length === 1 ? '' : 's'} cover it${P.closed && P.closed.n ? ' · closed dungeons first' : ''}` : `📈 Next level-up: ${fmtNum(P.need)} EXP · corpses cover only ${fmtNum(P.total)}`;
const gyText = (P) => { if (!P || !P.ok) return null; const lv = P.levels > 0 ? `${P.levels} level-up${P.levels === 1 ? '' : 's'}` : '';
  return !P.all ? '📦 No EXP corpses known yet' : P.armed && P.closed && P.closed.n ? `📈 ${P.closed.n} closed-dungeon corpse${P.closed.n === 1 ? '' : 's'} (${fmtNum(P.closed.exp)} EXP) · the next potion is looted for the level-up instead, closed ones first` : P.armed ? `📈 Corpses cover ${lv ? 'over ' + lv : 'the next level-up'} · the next potion is looted instead` : `📦 ${fmtNum(P.total)} of ${fmtNum(P.allowance)} EXP saved · potions as usual until over ${lv || 'the next level-up'}`; };
const monstersOn = () => !(cfg.tasks && cfg.tasks.monsters && cfg.tasks.monsters.enabled === false);   // (a saved config from before this switch has none: on)
cfgStore.watch((v) => { if (v && JSON.stringify(v) !== JSON.stringify(cfg)) { cfg = mergeCfg(v); UI.dirty(); } });

/* ---- log (batched writes, newest last) -------------------------------------------------------------------------- */
const Log = (() => {
  let rows = []; let timer = 0, dirty = false;
  try { const r = logStore.get(); if (Array.isArray(r)) rows = r; } catch (_) { /* */ }
  const kindOf = (m, k) => {
    if (k) return k;
    if (/^[^a-z]*(❌|⛔)/i.test(m)) return 'err';
    if (/^[^a-z]*(⚠️|⏳|🔒)/i.test(m)) return 'warn';
    if (/^[^a-z]*⚔️/.test(m)) return 'dmg';
    if (/^[^a-z]*🔮/.test(m)) return 'skill';
    if (/^[^a-z]*(✅|🔓)/.test(m)) return 'ok';
    return 'info';
  };
  function flush() { timer = 0; if (!dirty) return; dirty = false; try { logStore.set(rows); } catch (_) { /* */ } }
  const RANK = { info: 0, ok: 1, dmg: 1, skill: 1, warn: 2, err: 3 };
  /* typed retention: hit and skill lines are constant noise, so they only keep the last 300; everything else keeps 2,000 and a warning survives a night of attacks.
   * shortcut: the whole array is one store value (~250 KB at the cap), rewritten every 8 s; chunked writes if that ever shows up in a profile. */
  const KEEP = 2000, HITS = 300, HIT = { dmg: 1, skill: 1 };
  const cap = (hit, max) => { const n = rows.reduce((a, r) => a + (!!HIT[r.k] === hit), 0); if (n > max) { let d = n - max; rows = rows.filter((r) => !!HIT[r.k] !== hit || d-- <= 0); } };
  function add(msg, kind, grp, meta) {
    const k = kindOf(msg, kind), last = rows[rows.length - 1], now = Date.now();
    if (!grp && !HIT[k]) {                                                                 // the same line again (an outage repeats a warning every few minutes, and the tasks alternate): look back over the last rows, bump a counter, move it to the end
      for (let i = rows.length - 1, lo = Math.max(0, rows.length - 12); i >= lo; i--) {
        const r = rows[i];
        if (r.k !== k || (r.b || r.m) !== String(msg) || now - (r.at || 0) >= 30 * 60000) continue;
        const n = (r.n || 1) + 1; rows.splice(i, 1); rows.push(Object.assign({}, r, { t: ts(), b: String(msg), n, at: now, m: String(msg) + ' (×' + n + ')' }));
        dirty = true; if (!timer) timer = setTimeout(flush, 8000); UI.dirty('log'); return;
      }
    }
    if (grp && last && last.g === grp && now - (last.at || 0) < 45000) {                    // a follow-up of the line above: one row, "first · then · then" (the icon and "auto-farm:" are not repeated)
      const more = String(msg).replace(/^[^\p{L}\p{N}<]+/u, '').replace(/^auto-farm:\s*/i, '');
      rows[rows.length - 1] = Object.assign({}, last, { m: last.m + ' · ' + more, k: (RANK[k] || 0) > (RANK[last.k] || 0) ? k : last.k });   // a new object: the open panel redraws instead of appending
      dirty = true; if (!timer) timer = setTimeout(flush, 8000); UI.dirty('log'); return;
    }
    rows.push(Object.assign({ t: ts(), at: now, g: grp || '', k, m: String(msg) }, meta && meta.bn ? { bn: String(meta.bn), bp: Number(meta.bp) } : null));   // bn / bp: the boss and how much of its cap is left, kept as fields so the Activity fold never reads them back out of the text
    cap(true, HITS); cap(false, KEEP);
    dirty = true; if (!timer) timer = setTimeout(flush, 8000);
    UI.dirty('log');
    if (!HIT[k]) { try { Pub.soon(); } catch (_) { /* not defined yet */ } }
  }
  const clear = () => { rows = []; dirty = true; flush(); UI.dirty('log'); };
  const all = () => rows;
  logStore.watch((v) => { if (Array.isArray(v) && !Tab.isMain()) { rows = v; UI.dirty('log'); } });
  window.addEventListener('beforeunload', flush);
  return { add, clear, all, flush };
})();
const log = (m, k, g, meta) => Log.add(m, k, g, meta);   // g = a group name: lines of one group that follow each other within 45 s become ONE row

/* ---- status for the user's OTHER tabs (Core.runners carries status only: is this account's tab open, is Auto on, what state, the last line).
 * The Overview card of another account reads this; its settings and log are read straight from this account's stores through Core.store.at. ---- */
/* the boss this tab is attacking right now and how far it is towards its damage cap (the Overview hero uses the same numbers) */
function bossNow() {
  try {
    const cur = Engine.current(); if (!cur) return null;
    const ev = Board.get(cur.low) || {}, cap = bossCap(cur.low), dmg = Math.max(0, Math.max(ev.userDmg || 0, Board.dealt(cur)) - Board.base(cur.low));
    return { name: String(cur.name), pct: cap > 0 ? Math.round(Math.min(100, dmg / cap * 100)) : 0 };
  } catch (_) { return null; }
}
const Pub = (() => {
  let t = 0;
  function now() {
    t = 0;
    try {
      if (!Core.runners || !Core.runners.publish) return;
      const rows = Log.all(), last = rows[rows.length - 1];
      const b = bossNow();
      Core.runners.publish({ automator: { auto: !!(stateStore.get() || {}).run, state: Status.get(), main: Tab.isMain(), line: last ? String(last.m).slice(0, 140) : '', lineAt: last ? last.at || 0 : 0, boss: b ? b.name : '', pct: b ? b.pct : 0, sess: String(Guard.info().faulted || '') } });
    } catch (_) { /* status is a courtesy: never let it touch the run */ }
  }
  setTimeout(now, 2500);          // a tab that has not changed state yet is still announced (the first publish also starts Core.runners' heartbeat: without it a fresh runner looked closed)
  return { soon() { if (!t) t = setTimeout(now, 1500); }, now };
})();

/* ---- the user's OTHER accounts, for the Overview card. The list is Account Switcher's saved accounts (read only: name + player id, never the
 * login); what each one is doing comes from Core.runners (status) and its own stores through Core.store.at. Auto for another account flips ITS
 * run flag (its runner tab watches that store and starts or stops by itself); nothing here ever drives another account's requests. ---- */
const Accts = (() => {
  const saved = Core.store('accounts-ro', { key: 'core:accountSwitcher', def: { accounts: [] } });
  const mine = () => { const p = Core.player.id(); return p && p !== 'default' ? String(p) : ''; };
  function known() {                                                            // every account we know of, saved ones first: [{ pid, name }]
    let a = []; try { a = (saved.get() || {}).accounts || []; } catch (_) { /* */ }
    const runners = (Core.runners && Core.runners.list && Core.runners.list()) || [];
    const seen = new Set(), out = [];
    for (const x of a) {
      if (!x || !x.pid) continue;
      const pid = String(x.pid); if (seen.has(pid)) continue; seen.add(pid);
      out.push({ pid, name: x.alias || x.username || ('#' + pid) });
    }
    for (const r of runners) {                                                   // a runner of an account that is not saved (yet) still shows
      const pid = String(r.pid || ''); if (!pid || seen.has(pid)) continue; seen.add(pid);
      out.push({ pid, name: '#' + pid });
    }
    return out;
  }
  function list() { const me = mine(); return known().map((x) => row(x.pid, x.name, x.pid === me)); }
  // the light version: no account's log or status is read (list() reads a log for the last line). Enough to name, colour and place an account.
  function brief() { const me = mine(); return known().map((x) => ({ pid: x.pid, name: x.name, self: x.pid === me, open: x.pid === me || !!(Core.runners && Core.runners.get && Core.runners.get(x.pid)) })); }
  function row(pid, name, self) {
    const e = self ? null : (Core.runners && Core.runners.get ? Core.runners.get(pid) : null);
    const d = (e && e.data && e.data.automator) || null;
    // The per-account run flag is authoritative. The runner's BroadcastChannel heartbeat can be a few seconds old.
    let auto = self ? !!Run.wanted() : !!(d && d.auto);
    if (!self) { try { auto = !!((Core.store.at(pid, ID + '-state', { def: {} }).get() || {}).run); } catch (_) { /* keep the last published value */ } }
    let framePending = false, frameAge = 0, viewError = '';
    // Runner iframes are hosted by the original page, even when this panel is inside a viewed account.
    // Inspect that host document so every account view sees the same pending-frame age.
    if (!self) { try { const hostDoc = window.top && window.top.document ? window.top.document : document; const f = hostDoc.getElementById('core-runner-' + pid); framePending = !!f; frameAge = f ? Math.max(0, Date.now() - (Number(f.dataset.coreRunnerStartedAt) || Date.now())) : 0; viewError = f && f.dataset.coreViewError || ''; } catch (_) { /* */ } }
    let line = d && d.line || '';
    if (!self && !line) { try { const rows = Core.store.at(pid, ID + '-log', { def: [] }).get() || []; const l = rows[rows.length - 1]; if (l) line = String(l.m).slice(0, 140); } catch (_) { /* */ } }
    const b = self ? bossNow() : d && d.boss ? { name: d.boss, pct: Number(d.pct) || 0 } : null;
    let sess = d ? String(d.sess || '') : ''; if (self) { try { sess = String(Guard.info().faulted || ''); } catch (_) { sess = ''; } }
    const coreReady = !!(e && e.data && e.data.core && e.data.core.ready);
    const failed = !self && e && e.data && e.data.failed ? String(e.data.failed) : '';       // the runner's own page said it could not start (loader failure page)
    return { pid, name, self, open: !!e, coreReady, failed, runner: !!(e && e.realm), frame: !!(e && e.frame) || framePending, framePending, frameAge, viewError, state: self ? Status.get() : d ? d.state : '', auto, line, boss: b ? b.name : '', pct: b ? b.pct : 0, sess };
  }
  function setAuto(pid, on) {
    Core.store.at(pid, ID + '-state', { def: {} }).update((st) => { st.run = !!on; });
    if (on && Core.runners && Core.runners.open && !(Core.runners.get && Core.runners.get(pid))) {
      try {
        const r = Core.runners.open(pid, { path: '/stats.php' });
        // A synchronous frame creation failure must not leave a ghost Auto-on flag behind.
        if (r && r.ok === false && r.reason === 'frame-failed') Core.store.at(pid, ID + '-state', { def: {} }).update((st) => { st.run = false; });
        return r;
      } catch (_) {
        Core.store.at(pid, ID + '-state', { def: {} }).update((st) => { st.run = false; });
        return { ok: false, reason: 'error' };
      }
    }
    return { ok: true };
  }
  const nameOf = (pid) => { const r = list().find((x) => x.pid === String(pid)); return r ? r.name : '#' + pid; };
  // the account the user's own (non-runner) tab is signed in as: from here when this IS that tab, else from the first normal tab that announced itself
  const nativePid = () => { if (!(Core.realm && Core.realm.active)) return mine(); const e = ((Core.runners && Core.runners.list && Core.runners.list()) || []).find((r) => !r.realm); return e ? String(e.pid) : ''; };
  const openRunner = (pid) => (Core.runners && Core.runners.open ? Core.runners.open(pid, { path: '/stats.php' }) : null);
  // the hidden frames end with the tab: when this tab starts, the accounts whose Auto is on get theirs back (one every 3 s, so they do not all scan at once)
  setTimeout(() => {
    try {
      if (Core.realm && Core.realm.active) return;
      const me = mine(); let i = 0;
      for (const x of known()) {
        if (x.pid === me) continue;
        let on = false; try { on = !!((Core.store.at(x.pid, ID + '-state', { def: {} }).get() || {}).run); } catch (_) { /* */ }
        if (on && !(Core.runners && Core.runners.get && Core.runners.get(x.pid))) setTimeout(() => { try { if (!(Core.runners.get && Core.runners.get(x.pid))) Core.runners.open(x.pid, { path: '/stats.php' }); } catch (_) { /* */ } }, 3000 * i++);
      }
    } catch (_) { /* */ }
  }, 7000);
  const closeRunner = (pid) => { if (Core.runners && Core.runners.close) Core.runners.close(pid); };
  return { list, brief, setAuto, openRunner, closeRunner, mine, nameOf, nativePid };
})();

/* ---- Copy / send settings between accounts. A group is a slice of the config; copying moves ONE slice at a time and remembers what the
 * receiving account had, so Undo puts it back. Never copied: sign-in details, player id, gear / pet / crystal preset picks and loadouts (they are ids
 * of ONE account's items), nothing from the log. The receiver is written through Core.store.at: a runner tab (or any open tab of that account)
 * takes the change up by itself through the browser's `storage` event. ---- */
const Copy = (() => {
  const J = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const put1 = (o, k, v) => { if (v === undefined) delete o[k]; else o[k] = J(v); };
  const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  const bossCaps = (c) => { const out = {}; for (const [n, o] of Object.entries(c.bosses || {})) { if (!o) continue; const v = { cap: o.cap, targeting: o.targeting, schedule: o.schedule }; if (v.cap !== undefined || v.targeting !== undefined || v.schedule !== undefined) out[n] = v; } return out; };
  const onList = (c) => ['guild', 'bp', 'merchant', 'graveyard', 'extract'].filter((k) => c.tasks[k] && c.tasks[k].enabled);
  const GROUPS = [
    { k: 'targets', label: '🎯 Bosses to farm', tab: 'Bosses', get: (c) => c.targets, put: (c, v) => { c.targets = J(v) || []; },
      sum: (c) => (c.targets.length ? c.targets.length + (c.targets.length === 1 ? ' boss' : ' bosses') : 'none') },
    { k: 'caps', label: '💥 Damage caps', tab: 'Bosses', get: (c) => ({ def: c.defaultBossCap, bosses: bossCaps(c) }),
      put: (c, v) => { c.defaultBossCap = v.def; const want = v.bosses || {};
        for (const o of Object.values(c.bosses || {})) if (o) { delete o.cap; delete o.targeting; delete o.schedule; }
        for (const [n, o] of Object.entries(want)) { const b = c.bosses[n] = c.bosses[n] || {}; put1(b, 'cap', o.cap); put1(b, 'targeting', o.targeting); put1(b, 'schedule', o.schedule); } },
      sum: (c) => { const n = Object.keys(bossCaps(c)).length; return 'Default ' + fmtNum(c.defaultBossCap) + (n ? ' · ' + n + ' own' : ''); } },
    { k: 'build', label: '🎒 Auto best build', tab: 'Bosses', get: (c) => !!c.autoBuild.enabled, put: (c, v) => { c.autoBuild.enabled = !!v; }, sum: (c) => (c.autoBuild.enabled ? 'on' : 'off') },
    { k: 'pot', label: '⚡ Potions & loot', tab: 'Settings',
      get: (c) => ({ mana: c.mana, stam: { enabled: c.stam.enabled, item: c.stam.item, save: c.stam.save }, hp: c.hp, autoLoot: { enabled: c.autoLoot.enabled, claimGapMs: c.autoLoot.claimGapMs } }),
      put: (c, v) => { c.mana = Object.assign({}, c.mana, J(v.mana)); c.stam = Object.assign({}, c.stam, J(v.stam)); c.hp = Object.assign({}, c.hp, J(v.hp)); c.autoLoot = Object.assign({}, c.autoLoot, J(v.autoLoot)); },
      sum: (c) => (c.stam.enabled ? c.stam.item.split(' ')[0] + ' stamina' : 'stamina off') + ' · mana ' + (c.mana.enabled ? c.mana.type + ' ≤ ' + c.mana.threshold : 'off') + ' · loot ' + (c.autoLoot.enabled ? 'on' : 'off') },
    { k: 'fight', label: '✨ Fighting', tab: 'Settings',
      get: (c) => ({ useClassSkill: c.useClassSkill, classOverride: c.classOverride, autoDuel: c.autoDuel, autoFarmControl: c.autoFarmControl, sideMob: c.sideMob }),
      put: (c, v) => { for (const k of ['useClassSkill', 'classOverride', 'autoDuel', 'autoFarmControl']) put1(c, k, v[k]); c.sideMob = Object.assign({}, c.sideMob, J(v.sideMob)); },
      sum: (c) => (c.useClassSkill ? 'class skill' : 'no class skill') + ' · duels ' + (c.autoDuel ? 'on' : 'off') + ' · pierce ' + (c.sideMob.enabled ? 'on' : 'off') },
    { k: 'tasks', label: '✅ Task switches', tab: 'Tasks',
      get: (c) => { const o = {}; for (const [k, v] of Object.entries(c.tasks)) if (k !== 'cube') o[k] = v; return o; },
      put: (c, v) => { for (const [k, x] of Object.entries(v || {})) c.tasks[k] = Object.assign({}, c.tasks[k], J(x)); },
      sum: (c) => (onList(c).length ? onList(c).join(', ') + ' on' : 'all off') },
    { k: 'cube', label: '🧊 Cube', tab: 'Settings', get: (c) => ({ task: c.tasks.cube, fast: c.cubeFast }),
      put: (c, v) => { c.tasks.cube = Object.assign({}, c.tasks.cube, J(v.task)); c.cubeFast = Object.assign({}, c.cubeFast, J(v.fast)); },
      sum: (c) => (c.tasks.cube.enabled ? 'driven by Automator' : 'hands off') + ' · fast run ' + (c.cubeFast.enabled ? c.cubeFast.day + ' ' + c.cubeFast.time : 'off') },
    { k: 'timing', label: '⏱ Timing', tab: 'Settings',
      get: (c) => ({ fightScanMs: c.fightScanMs, attackDelayMs: c.attackDelayMs, dungeonAttackDelayMs: c.dungeonAttackDelayMs, minActionGapMs: c.minActionGapMs, skillToAttackGapMs: c.skillToAttackGapMs, spawnLeadMs: c.spawnLeadMs }),
      put: (c, v) => { for (const k of Object.keys(v)) put1(c, k, v[k]); },
      sum: (c) => 'scan ' + +(c.fightScanMs / 60000).toFixed(1) + ' min · waves ' + c.attackDelayMs + ' ms' },
  ];
  const BY = Object.fromEntries(GROUPS.map((g) => [g.k, g]));
  const undoStore = Core.store(ID + '-undo', { def: null });
  const read = (pid) => (pid === Accts.mine() ? cfg : mergeCfg(Core.store.at(pid, ID, { def: DEFAULT_CFG }).get()));
  function write(pid, c) { if (pid === Accts.mine()) { saveCfg(); UI.dirty(); } else Core.store.at(pid, ID, { def: DEFAULT_CFG }).set(c); }
  // for each group: how many of the receivers differ from the sender
  function diff(srcPid, dstPids) {
    const src = read(srcPid), dst = dstPids.filter((p) => p !== srcPid).map((p) => ({ pid: p, c: read(p) }));
    return GROUPS.map((g) => ({ k: g.k, label: g.label, tab: g.tab, n: dst.filter((d) => !same(g.get(d.c), g.get(src))).length, of: dst.length, src: g.sum(src), dst: dst.length === 1 ? g.sum(dst[0].c) : '' }));
  }
  function apply(srcPid, dstPids, keys) {
    const src = read(srcPid), items = [], hit = new Set(); let n = 0;
    for (const pid of dstPids) {
      if (pid === srcPid) continue;
      const dst = read(pid), before = {};
      for (const k of keys) { const g = BY[k]; if (!g || same(g.get(dst), g.get(src))) continue; before[k] = J(g.get(dst)); g.put(dst, J(g.get(src))); n++; hit.add(k); }
      if (Object.keys(before).length) { write(pid, dst); items.push({ pid, before }); }
    }
    if (n) undoStore.set({ at: Date.now(), src: srcPid, items, n });
    return { n, groups: hit.size, accounts: items.length };
  }
  function undo() {
    const r = undoStore.get(); if (!r || !Array.isArray(r.items)) return 0; let n = 0;
    for (const it of r.items) { const dst = read(it.pid); for (const [k, v] of Object.entries(it.before)) { if (BY[k]) { BY[k].put(dst, J(v)); n++; } } write(it.pid, dst); }
    undoStore.set(null); return n;
  }
  return { groups: GROUPS, diff, apply, undo, last: () => { const r = undoStore.get(); return r && Array.isArray(r.items) && r.items.length ? r : null; } };
})();

/* ---- diagnostics: every skipped tick says why ------------------------------------------------------------------- */
const Diag = (() => {
  const counts = {}, events = []; let last = { reason: '', at: 0, detail: '' };
  function skip(reason, detail) {
    counts[reason] = (counts[reason] || 0) + 1;
    if (last.reason !== reason || last.detail !== (detail || '')) {
      events.push({ t: ts(), at: Date.now(), reason, detail: detail || '' }); if (events.length > 80) events.shift();
      UI.dirty('diag');
    }
    last = { reason, at: Date.now(), detail: detail || '' };
  }
  const clear = () => { for (const k of Object.keys(counts)) delete counts[k]; events.length = 0; last = { reason: '', at: 0, detail: '' }; UI.dirty('diag'); };
  return { skip, counts, events, last: () => last, clear };
})();

/* ---- one request at a time for everything that changes state (attack, join, potion, loot, auto-farm) ------------- */
const Act = (() => {
  let chain = Promise.resolve(), lastDone = 0;
  // gap = minimum quiet time since the previous action finished
  function run(fn, gap = 0) {
    const p = chain.then(async () => {
      const wait = gap - (Date.now() - lastDone); if (wait > 0) await sleep(wait);
      try { return await fn(); } finally { lastDone = Date.now(); }
    });
    chain = p.catch(() => {});
    return p;
  }
  return { run, mark: () => { lastDone = Date.now(); } };
})();
// boss scan (alive pages) and graveyard scan (dead pages) swap the site's cookie mode: they take turns, never overlap
const Lane = (() => { let tail = Promise.resolve(), n = 0; return { busy: () => n > 0, run(fn) { n++; const p = tail.then(fn).finally(() => n--); tail = p.catch(() => {}); return p; } }; })();

const withTimeout = (p, ms, dflt) => Promise.race([p, new Promise((res) => setTimeout(() => res(dflt), ms))]);
// Core.net.fetchText is a bare fetch: a request that never answers parks whoever awaits it, and inside Core.cookies.withMode it also holds
// the browser-wide cookie lock, so NO tab can scan until it dies (that was the half-finished scan / ~2 min "next check"). This goes through
// Core.net (cache + the stamina/HP hooks still fire) but the request itself is aborted after FETCH_MS, which releases the lock.
const FETCH_MS = 20000;
function netText(url, o, mode) {
  const href = new URL(url, location.origin).href;
  const run = () => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), FETCH_MS);
    return fetch(href, { credentials: 'include', cache: 'no-store', signal: ctl.signal })
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .catch((e) => { throw ctl.signal.aborted ? new Error('timeout after ' + FETCH_MS / 1000 + 's') : e; })
      .finally(() => clearTimeout(timer));
  };
  return Core.net.fetchText(url, Object.assign({}, o, { via: () => (mode ? Core.cookies.withMode(mode, run) : run()) }));
}
// syncMe() single-flights one bare fetch, so one hung reply made every later sync hang too. Same page, abortable; Core still reads
// the numbers off it (net.onText hook), so Core.me.get() is current afterwards.
let syncJob = null;
const syncMe = () => syncJob || (syncJob = netText('/game_dash.php', { force: true, ttl: 0 }).catch(() => null).finally(() => { syncJob = null; }));
// POST through Core.net (keeps the page caches honest). Never throws.
async function post(url, params) {
  try {
    const r = await withTimeout(Core.net.post(url, params), 20000, { ok: false, status: 0, text: '', json: null, timeout: true });
    if (r && !r.json && r.text && Core.auth && /<\s*html|login-container/i.test(r.text.slice(0, 4000))) {
      const st = Core.auth.pageState(r.text); if (st && st !== 'ok') Guard.fault(st, url);
    }
    return r || { ok: false, status: 0, text: '', json: null };
  } catch (e) { return { ok: false, status: 0, text: String((e && e.message) || e), json: null, error: true }; }
}
// POST as multipart FormData, the exact shape 3.0.0 used for join / damage (known to work against the live site). Never throws.
async function postForm(url, fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields || {})) if (v !== undefined && v !== null) fd.append(k, v);
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), 20000) : 0;
  try {
    const res = await window.fetch(url, { method: 'POST', credentials: 'include', body: fd, signal: ac ? ac.signal : undefined });
    const text = await res.text();
    const json = Core.parseJson(text);
    if (!json && text && /<\s*html|login-container/i.test(text.slice(0, 4000))) { const st = Guard.pageState(text); if (st !== 'ok') Guard.fault(st, url); }
    return { ok: res.ok, status: res.status, text, json };
  } catch (e) { return { ok: false, status: 0, text: String((e && e.message) || e), json: null, error: true }; }
  finally { if (timer) clearTimeout(timer); }
}
const uid = () => { const c = cookie('demon'); if (c && /^\d+$/.test(c)) return c; const p = Core.player.id(); return p && p !== 'default' ? String(p) : ''; };

/* ---- player state ---------------------------------------------------------------------------------------------- */
const Me = {
  hp: 0, maxHp: 1, mp: 0, maxMp: 1, statsAt: 0, syncAt: 0, mpKnown: false, hpKnown: false,
  stam() { const m = Core.me.get(); return m && m.stamina && m.stamina.cur != null ? m.stamina.cur : 0; },
  stamKnown() { const m = Core.me.get(); return !!(m && m.stamina && m.stamina.cur != null); },
  maxStam() { const m = Core.me.get(); return m && m.stamina && m.stamina.max ? m.stamina.max : 1; },
  expPct() { const m = Core.me.get(); const e = m && m.exp; return e && e.max > 0 ? (e.cur / e.max) * 100 : null; },
  level() { const m = Core.me.get(); return (m && m.level) || 0; },
  // HP / MP are not tracked by Core.me. The wave pages carry them as `.player-resources .res-row` (label + "cur / max"; game_dash.php does not):
  // the scan already fetches those pages, so Scan.page feeds this for free; refresh() reads a wave page when it needs them now.
  readRes(doc) {
    let h = null, hMax = null, m = null, mMax = null;
    doc.querySelectorAll('.player-resources .res-row').forEach((row) => {
      const lbl = (row.querySelector('.res-label') || {}).textContent || '';
      const meta = ((row.querySelector('.res-meta') || {}).textContent || '').trim(); if (!meta) return;
      const [a, b] = meta.split('/');
      if (/\bhp\b/i.test(lbl)) { h = parseNum(a, h); if (b) hMax = parseNum(b, hMax); }
      else if (/\b(mp|mana)\b/i.test(lbl)) { m = parseNum(a, m); if (b) mMax = parseNum(b, mMax); }
    });
    if (h === null) { const el = doc.querySelector('.playerhp .muted'); if (el) { const [a, b] = el.textContent.trim().split('/'); h = parseNum(a, h); if (b) hMax = parseNum(b, hMax); } }
    if (m === null) {
      const el = doc.getElementById('mp_span') || doc.querySelector('[id*="mana"]');
      if (el) { m = parseNum(el.textContent, m); const mm = (el.parentElement ? el.parentElement.textContent : '').match(/([\d,]+)\s*\/\s*([\d,]+)/); if (mm) { m = parseNum(mm[1]); mMax = parseNum(mm[2]); } }
    }
    if (hMax) Me.maxHp = hMax; if (mMax) Me.maxMp = mMax;
    if (h !== null && h >= 0) { Me.hp = h; Me.hpKnown = true; }
    if (m !== null) { Me.mp = m; if (Me.maxMp > 1) Me.mpKnown = true; }
    if (h !== null || m !== null) { Me.statsAt = Date.now(); UI.dirty('status'); }
    return h !== null;
  },
  async refresh(maxAgeMs = 15000) {
    if (Date.now() - Me.statsAt < maxAgeMs) return true;
    const read = async (url) => {
      let html;
      try { html = await netText(url, { force: true, ttl: 0 }); } catch (e) { Diag.skip('stats-fetch-failed', e.message); return null; }
      const doc = parseHtml(html), st = Guard.pageState(doc); if (st !== 'ok') { Guard.fault(st, url); return null; }
      return Me.readRes(doc);
    };
    const low = [...cfg.targets, ...Roster.list.map((d) => d.low)].find((l) => bossLoc(l)), loc = low && bossLoc(low);
    const got = (loc && (await read(`/active_wave.php?gate=${loc.gate}&wave=${loc.wave}`))) || (await read('/game_dash.php'));      // game_dash.php has no resource block: only a fallback
    if (got === null) return false;
    if (Date.now() - Me.syncAt > 60000) { Me.syncAt = Date.now(); try { Promise.resolve(syncMe()).catch(() => {}); } catch (_) { /* */ } }   // stamina / EXP / level came with the dashboard fetch
    Me.statsAt = Date.now();
    return true;
  },
  fromAttack(j) {
    try { Core.me.fromAttack(j); } catch (_) { /* Core older than 3.14 */ }
    const mana = j && (j.mana !== undefined ? j.mana : j.mp); if (mana !== undefined && mana !== null) Me.mp = parseNum(mana, Me.mp);   // damage.php answers `mana`; `hp` in it is the BOSS's, ours is retaliation.user_hp_after
    const hpAfter = j && j.retaliation && j.retaliation.user_hp_after; if (hpAfter !== undefined) Me.hp = parseNum(hpAfter, Me.hp);
  },
};

/* ---- server clock (Core.me.serverNow is the server's own clock in ms) ------------------------------------------ */
// Server wall-clock minutes since midnight. Core.clock is on the SERVER's zone (India, UTC+5:30); the raw UTC getters used
// before were 5h30 off, so a scheduled cap switch fired at the wrong time. null until a page with the top bar was seen.
function serverMinutes() {
  try { const p = Core.clock.parts(); return p && p.known ? p.hour * 60 + p.minute : null; } catch (_) { return null; }
}
// Server clock in ms (falls back to the device clock until a page with the top bar was seen). Shared: Guild and Panel both count cooldowns from it.
const nowMs = () => { try { const n = Core.me.serverNow(); if (n > 1e12) return n; } catch (_) { /* no server clock yet */ } return Date.now(); };
function parseClock(str) {   // "HH:MM" or "H:MM AM/PM" -> 'HH:MM' | null
  const m = String(str || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i); if (!m) return null;
  let h = parseInt(m[1], 10); const mi = m[2] != null ? parseInt(m[2], 10) : 0; const ap = m[3] && m[3].toLowerCase();
  if (mi < 0 || mi > 59) return null;
  if (ap) { if (h < 1 || h > 12) return null; h = ap === 'am' ? (h === 12 ? 0 : h) : (h === 12 ? 12 : h + 12); } else if (h < 0 || h > 23) return null;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
}

/* ---- tab leadership: Core.tab (Web Locks). Only the MAIN tab works; the others just show the panel -------------- */
const Tab = (() => {
  let role = null;
  const isMain = () => role === 'main' || (role === null && !(navigator.locks && navigator.locks.request));
  async function join() {
    if (isDuelPage()) { role = 'idle'; return; }      // the duel page is driven by Duels.bootPage(); another tab does the farming
    try {
      role = await Core.tab.join(ID, {
        queue: true,                                     // idle tabs are promoted the moment the main tab closes/crashes
        onMain: () => { role = 'main'; Kernel.becameMain(); UI.dirty(); },
        onIdle: () => { role = 'idle'; Kernel.becameIdle(); UI.dirty(); },
      });
    } catch (e) { role = 'main'; log('⚠️ Core.tab unavailable — this tab acts as main (' + e.message + ')', 'warn'); Kernel.becameMain(); }
    // NB: Core.tab.join() already fires onMain/onIdle for the role it settles on; calling becameMain() again here ran the
    // main-tab setup twice.
  }
  return { join, isMain, role: () => role, takeOver: () => Core.tab.takeOver(ID) };
})();

/* ---- auth guard: a login / maintenance page is a STOP signal, never "the boss is dead" --------------------------- */
const Guard = (() => {
  let faulted = '', busy = false, lastInfo = '';
  const BLOCK_RE = /just a moment|challenges\.cloudflare\.com|checking your browser|under maintenance|be right back/i;
  const CHROME_RE = /gtb-inner|id\s*=\s*["']stamina_span["']/i;
  // 'blocked' when the page looks like a challenge / maintenance page AND has none of the game's own top bar
  function detectBlocked(x) {
    if (x == null) return '';
    if (typeof x === 'string') return BLOCK_RE.test(x.slice(0, 4000)) && !CHROME_RE.test(x) ? 'blocked' : '';
    if (!x.querySelector) return '';
    const text = (x.title || '') + ' ' + ((x.body && x.body.textContent) || '').slice(0, 600);
    return BLOCK_RE.test(text) && !x.querySelector('.gtb-inner') && !x.getElementById('stamina_span') ? 'blocked' : '';
  }
  try { if (Core.auth && Core.auth.addDetector) Core.auth.addDetector(detectBlocked); } catch (_) { /* older Core */ }
  // 'ok' | 'signedout' | <blocked state>
  function pageState(docOrText) {
    try {
      if (Core.auth && Core.auth.pageState) { const s = Core.auth.pageState(docOrText); if (s && s !== 'ok') return s; }
    } catch (_) { /* fall through to local checks */ }
    const b = detectBlocked(docOrText); if (b) return b;
    const doc = typeof docOrText === 'string' ? null : docOrText;
    if (doc && doc.querySelector && doc.querySelector('#login-container')) return 'signedout';
    if (typeof docOrText === 'string' && /id\s*=\s*["']login-container["']/i.test(docOrText)) return 'signedout';
    return 'ok';
  }
  const chromeOk = (doc) => !!(doc && doc.querySelector && (doc.querySelector('.gtb-inner') || doc.getElementById('stamina_span')));
  function fault(kind, where) {
    if (faulted === kind) return;
    faulted = kind; lastInfo = kind + (where ? ' @ ' + where : '');
    log(`🔒 ${kind === 'signedout' ? 'signed out' : 'site unavailable (' + kind + ')'} (${where || 'page'}) — stopping`, 'warn');
    Diag.skip('auth-' + kind, where || '');
    handle(kind).catch((e) => log('❌ auth handling: ' + e.message, 'err'));
  }
  async function handle(kind) {
    if (busy) return; busy = true;
    try {
      Run.pause('auth');
      if (kind === 'signedout' && Core.auth) {
        const st = Core.auth.status ? Core.auth.status() : {};
        if (!st.configured) { log('⚠️ re-login is UNCONFIGURED — add a login source (Account Switcher) or sign in by hand; the Automator stays stopped', 'warn'); lastInfo = 'unconfigured'; return; }
        const ok = await Core.auth.ensure();
        if (ok) { clear(); log('🔓 signed back in — resuming', 'ok'); Run.resume('auth'); }
        else log('❌ automatic re-login failed (' + ((Core.auth.status() || {}).lastError || 'unknown') + ') — staying stopped', 'err');
        return;
      }
      // maintenance / challenge page: wait for the site, never sign in against it
      for (let i = 0; i < 120 && faulted; i++) {
        await sleep(30000);
        let up = false; try { up = Core.auth ? await Core.auth.check({ force: true }) : true; } catch (_) { up = false; }
        if (up) { clear(); log('🔓 site is back — resuming', 'ok'); Run.resume('auth'); return; }
      }
    } finally { busy = false; }
  }
  function clear() { faulted = ''; lastInfo = ''; }
  // a validated, signed-in page: lets a manual login (or another tab's) lift the fault
  function ok() { if (faulted) { clear(); Run.resume('auth'); } }
  const info = () => ({ faulted, lastInfo, status: Core.auth && Core.auth.status ? Core.auth.status() : null });
  if (Core.on) {
    Core.on('auth:signedin', () => { if (faulted) { clear(); log('🔓 signed in — resuming', 'ok'); Run.resume('auth'); } });
    Core.on('auth:signedout', () => { if (!faulted && Run.wanted()) fault('signedout', 'another tab'); });
    Core.on('auth:blocked', (d) => { if (!faulted && Run.wanted()) fault((d && d.state) || 'blocked', 'auth'); });
  }
  return { pageState, chromeOk, fault, ok, info, isFaulted: () => !!faulted };
})();

/* ---- UI hook (the real panel is PART 6 and installs itself with UI.hook; until then dirty() is a no-op) ------------ */
const UI = (() => { let fn = null; return { dirty(what) { if (fn) fn(what); }, hook(f) { fn = f; } }; })();
// What is being worked on right now, by key ('scan' = boss scan / graveyard / start-up): { label, done, total }. Shown in the Overview and Graveyard.
const Work = (() => {
  const m = new Map(), ping = () => UI.dirty('status');
  return { set(k, label, done, total, step, ph) { m.set(k, { label, done: done || 0, total: total || 0, step: step || '', phase: ph ? ph.phase : 0, phases: ph ? ph.phases : 0 }); ping(k); }, clear(k) { if (m.delete(k)) ping(k); }, get: (k) => m.get(k) || null };
})();
const pctOf = (w) => (w && w.total > 0 ? Math.min(100, w.done / w.total * 100) : 0);

/* ---- run control: the user's intent (persisted, shared) + reasons the engine is paused ---------------------------- */
const Status = (() => {
  let local = 'STOPPED';
  function set(s) {
    if (s === local) return; local = s; UI.dirty('status');
    if (Tab.isMain()) stateStore.update((st) => { st.status = s; st.statusAt = Date.now(); });
    try { Core.emit('automator:state', { state: s, run: Run.wanted() }); } catch (_) { /* */ }
    Pub.soon();
  }
  const get = () => (Tab.isMain() ? local : (stateStore.get() || {}).status || 'FOLLOWER');
  return { set, get };
})();

/* What the build switch is doing right now: Status SWITCHING + Work 'build' = { title, step label, done of total }, so the footer and the Overview
 * show "Switching build for X · Crystals · step 3 of 3" with a bar. start() with no steps shows nothing (everything was already on). */
const Prog = (() => {
  let steps = [], title = '', prev = '', mine = 'SWITCHING', nextG = 0;       // steps = [{ t: text, g: phase id }]
  const WAIT = 'Gear · working out the swaps';                      // between the engine's pet steps and its gear steps: the gear plan is not known yet
  const show = (i) => {
    const st = steps[i]; if (!st) return;
    const mine = steps.filter((x) => x.g === st.g), order = [...new Set(steps.map((x) => x.g))];
    Work.set('build', title, mine.indexOf(st), mine.length, st.t, order.length > 1 ? { phase: order.indexOf(st.g) + 1, phases: order.length } : null);
  };
  // a step is found by its exact text, else by its text up to \" · \" (\"Crystals\" finds \"Crystals · picking the best\")
  const find = (label) => { const i = steps.findIndex((x) => x.t === label); return i >= 0 ? i : steps.findIndex((x) => x.t.startsWith(label + ' · ')); };
  return {
    // grouped: every item of the list is a phase of its own (pets, gear, crystals, sigils); otherwise the list is one run of steps
    start(t, list, status, grouped) { if (!list || !list.length) { steps = []; return; } nextG = 0; steps = list.map((x) => ({ t: x, g: grouped ? nextG++ : 0 })); if (!grouped) nextG = 1; title = t; mine = status || 'SWITCHING'; prev = Status.get(); Status.set(mine); show(0); },
    at(label) { if (!steps.length) return; const i = find(label); if (i >= 0) show(i); },
    // swaps one step for the finer steps it is made of (each crystal / sigil move), inside the same phase; newTail: the last of them opens a phase of its own.
    // go(i) shows one of them. sub() returns the index of the first, or -1
    sub(label, list, newTail) {
      if (!steps.length || !list || !list.length) return -1; const i = find(label); if (i < 0) return -1; const g = steps[i].g, tail = newTail ? nextG++ : g;
      steps.splice(i, 1, ...list.map((x, k) => ({ t: x, g: k === list.length - 1 ? tail : g }))); show(i); return i;
    },
    go(i) { if (steps.length && i >= 0 && i < steps.length) show(i); },
    text(i, t) { if (steps.length && t && i >= 0 && i < steps.length) { steps[i].t = t; show(i); } },   // the step at i says more about what it is doing now
    note(label, text) { const i = find(label); if (i < 0) return; steps[i].t = text; show(i); },        // a step keeps its place but says more about what it is doing
    drop(label) { const i = find(label); if (i < 0 || steps.length < 2) return; steps.splice(i, 1); show(Math.min(i, steps.length - 1)); },
    // the callback for the engine's onStep: the step called `label` becomes the engine's exact pet actions, then (its own phase) its exact gear actions
    exact(label) {
      let sb = -1; const f = (e) => {
        f.ran = true;
        if (e.plan) {
          const list = e.plan.map((x) => (e.stage === 'pets' ? 'Pets · ' : 'Gear · ') + x.charAt(0).toUpperCase() + x.slice(1));
          if (e.stage === 'pets') sb = Prog.sub(label, [...list, WAIT], true); else { sb = Prog.sub(WAIT, list); if (!list.length) Prog.drop(WAIT); }
        } else if (sb >= 0) Prog.go(sb + e.i);
      };
      return f;
    },
    end() { if (!steps.length) return; steps = []; Work.clear('build'); if (Status.get() === mine) Status.set(prev && prev !== mine ? prev : (Run.wanted() ? 'RUNNING' : 'STOPPED')); },
  };
})();

/* Cube Suite hand-over. ONE place decides whether Cube Suite should be running because of the Automator.
 * The Automator drives it while it is started AND (the Cube task is on OR a scheduled Fast Run is going). Cube Suite never works in the background without that: whenever the Automator is
 * not driving it, the background switch is forced OFF (also a leftover one, checked every Fast Run beat), and when the Automator lets go of something it had switched on, Cube Suite is left
 * PAUSED (automation off), not as it was before. While it drives (and the Tyrant setting is on) Cube Suite's Tyrant Conclave is on for every Cube too (cube.tyrant.auto), and goes off with the hand-back. cubePrev is only the "the Automator switched it" marker (one copy, shared across tabs); it is forgotten once Cube Suite has taken the hand-back
 * (a refused hand-back is retried by the Fast Run beat). Every command goes through one queue: Start / Stop / the toggle / a Fast Run hopping can never cross each other. */
let cubeQ = Promise.resolve();
const cubeSeq = (fn) => { const p = cubeQ.then(fn); cubeQ = p.catch(() => {}); return p; };
const cubeWants = () => Run.wanted() && !!((cfg.tasks.cube && cfg.tasks.cube.enabled) || (typeof CubeFast !== 'undefined' && CubeFast.driving()));
const cubeStatusNow = () => { try { const f = Core.has('cube.status') ? Core.cap('cube.status') : null; return f ? f() : null; } catch (_) { return null; } };   // (sync, safe to poll)
const cubeLeftOn = () => { const c = cubeStatusNow(); return !!(c && (c.background || c.tyrantAuto)); };   // Cube Suite is set to run on any page, or still carries a Tyrant request from the Automator

/* ---- CUBE MEMO: the last read of the rooms, kept for when there is no live one ------------------------------------------------------------------
 * Cube Suite publishes the room states (status().nodes) only while its engine runs, and drops them when it stops or the Cube ends. The Automator remembers
 * the last read, the way the Roster remembers a boss. The rooms, their mobs and caps never needed a live Cube (cube.pve.get); the states are what this adds:
 *   engine live, Cube open                    -> the live states (remembered as they change)
 *   engine not running, Cube open when last seen -> the remembered states, marked with their age (that Cube may still be open)
 *   the Cube ended (the engine saw none), or the memory is older than CUBE_MEMO_FRESH -> NO states: a new Cube starts with rooms locked, so an old "clear"
 *       would be wrong. The rooms and their mob settings still show, with how long ago the last Cube was
 *   nothing seen yet                          -> the rooms only                                                                                            */
const CUBE_MEMO_FRESH = 3 * 3600000;
// One observation of Cube Suite's status. Returns the SAME object when nothing changed (so the caller only saves on a change).
const cubeMemoStep = (memo, c, now) => {
  if (!c || !c.running) return memo;                                  // no engine heartbeat: it says nothing new (and its nodes are gone), keep what was remembered
  const at = Number(c.seenAt) || now;
  if (c.instanceId) {
    if (!memo || memo.instanceId !== c.instanceId) return { instanceId: String(c.instanceId), at, ended: 0, nodes: c.nodes || null };   // a different Cube: the old one is forgotten
    if (!c.nodes) return memo;
    if (memo.ended || !memo.nodes || JSON.stringify(memo.nodes) !== JSON.stringify(c.nodes) || at - memo.at >= 60000) return Object.assign({}, memo, { at, ended: 0, nodes: c.nodes });
    return memo;
  }
  return memo && !memo.ended ? Object.assign({}, memo, { ended: now }) : memo;   // the engine runs and sees no Cube: the remembered one is over
};
// The dungeon list as a second source (guild_dungeon.php: Active Dungeon Templates + "Previous Instances (Clears)"). `last` = the newest finished Cube id on the list,
// read while NO Cube is open. It tells us which Cube was the last one and that it is over, never WHEN it ended (that is why `fromList` is set: no age is shown).
// The engine's own heartbeat stays the better source and wins whenever it knows a newer Cube; this only fills the gap when it has not looped (or never ran).
const cubeMemoFromList = (memo, last, now) => {
  if (!last) return memo;
  if (memo && memo.instanceId && Number(memo.instanceId) > Number(last)) return memo;                     // remembers a NEWER Cube than any finished one: keep it, the engine marks it over
  if (memo && String(memo.instanceId) === String(last)) return memo.ended ? memo : Object.assign({}, memo, { ended: now, fromList: true });   // the list says that Cube is over
  return { instanceId: String(last), at: now, ended: now, nodes: null, fromList: true };                  // nothing remembered, or an older Cube: the last finished one
};
// What the Cube fold shows. kind: live | wait (engine reads this Cube, no states yet) | last (remembered states, with their age) | ended | none. `ago(ts)` words an age.
const cubeMemoView = (memo, c, now, ago) => {
  if (c && c.nodes) return { kind: 'live', nodes: c.nodes, at: 0, id: String(c.instanceId || ''), note: '' };
  const m = memo && memo.at ? memo : null, say = typeof ago === 'function' ? ago : () => '';
  if (c && c.running && c.instanceId) {
    if (m && m.instanceId === String(c.instanceId) && m.nodes) return { kind: 'last', nodes: m.nodes, at: m.at, id: m.instanceId, note: 'Cube Suite has not reported room states since ' + say(m.at).replace(/ ago$/, '') + ' ago (it does on its next loop); these are the last ones.' };
    return { kind: 'wait', nodes: null, at: 0, id: String(c.instanceId), note: 'Cube Suite has not reported room states yet (it does on its next loop).' };
  }
  if (!m) return { kind: 'none', nodes: null, at: 0, id: '', note: 'No Cube read yet. Room states show once Cube Suite has seen one: open the Cube page, or switch the Cube on in Tasks. The rooms and mob caps below are saved settings and work without one.' };
  if (m.ended || !m.nodes || now - m.at > CUBE_MEMO_FRESH) { const known = !m.fromList; return { kind: 'ended', nodes: null, at: known ? m.ended || m.at : 0, id: m.instanceId, note: 'No Cube open (the last one was #' + m.instanceId + (known ? ', ' + say(m.ended || m.at) : ', from the dungeon list') + '). A new Cube starts with some rooms locked, so states show once it has been read. The rooms and mob caps below are saved settings.' }; }
  return { kind: 'last', nodes: m.nodes, at: m.at, id: m.instanceId, note: 'Cube Suite is not running, so these room states are from ' + say(m.at) + ' (Cube #' + m.instanceId + '; it may be over by now). Open the Cube page, or switch the Cube on in Tasks, for a live read.' };
};
const cubeMemoStore = Core.store(ID + '-cubememo', { def: null });
const CubeMemo = (() => {
  let memo = null; try { memo = cubeMemoStore.get() || null; } catch (_) { /* none */ }
  const observe = () => { try { const next = cubeMemoStep(memo, cubeStatusNow(), Date.now()); if (next !== memo) { memo = next; if (Tab.isMain()) cubeMemoStore.set(memo); } } catch (_) { /* a memo is a bonus */ } };
  cubeMemoStore.watch((v) => { if (!Tab.isMain()) memo = v || null; });   // the main tab writes it; the others follow
  setInterval(observe, 20000); observe();
  // Fed by every read of the dungeon list (Dungeons.instances calls this), and read on its own at most every 5 min while Cube Suite is not live with a Cube,
  // so "the last Cube" shows even when the engine has never looped. The read is the usual cached one (30 s) and only runs in the main tab with the Dungeons part on.
  const topId = (a) => (a || []).map(String).filter((x) => /^\d+$/.test(x)).reduce((m, x) => (m === '' || Number(x) > Number(m) ? x : m), '');
  const fromList = (ins) => {
    try {
      if (!ins || !ins.grid || ((ins.v || {}).crucible || []).length) return;                  // not a real read, or a Cube is open: the engine's status owns the memo
      const next = cubeMemoFromList(memo, topId((ins.ended || {}).crucible), Date.now());
      if (next !== memo) { memo = next; if (Tab.isMain()) cubeMemoStore.set(memo); UI.dirty(); }
    } catch (_) { /* a memo is a bonus */ }
  };
  let listAt = 0;
  const pollList = async () => {
    try {
      if (!Tab.isMain() || Guard.isFaulted() || !Kernel.isOn('dungeons') || Date.now() - listAt < 300000) return;
      if (Core.realm && Core.realm.active && !Run.wanted()) return;                              // a runner whose Automator is stopped is only a signed-in tab: it polls nothing for a cosmetic memo
      const c = cubeStatusNow(); if (c && c.running && c.instanceId) return;                    // Cube Suite is live on an open Cube
      if (typeof Dungeons.instances !== 'function') return;
      listAt = Date.now(); await Dungeons.instances(false);                                      // the read calls fromList
    } catch (_) { /* a memo is a bonus */ }
  };
  setInterval(pollList, 60000); setTimeout(pollList, 8000);
  return { observe, fromList, get: () => memo, view: (c, ago) => cubeMemoView(memo, c, Date.now(), ago) };
})();
/* ---- end CUBE MEMO ---- */
const cubeTyrantOn = () => !(cfg.tasks.cube && cfg.tasks.cube.tyrant === false);   // Tyrant Conclave switched on for every Cube while the Automator drives (Tasks → Cube): on by default
const cubeKeep = async () => {                                       // mark the takeover once (and check that Cube Suite answers): with no marker the Automator has not switched anything
  if ((stateStore.get() || {}).cubePrev) return true;
  if (!Core.has('cube.status')) return false;
  const c = await Core.call('cube.status'); if (!c || c.ok === false) return false;
  stateStore.update((x) => { if (!x.cubePrev) x.cubePrev = { bg: !!c.background, mst: !!c.master }; }); return true;
};
let cubeFail = false, cubeMissWarned = false;                          // (memory only) the last hand-over did not reach Cube Suite: the Fast Run beat tries again; warned once that it is not loaded
const cubeSync = () => cubeSeq(async () => {
  try {
    const wants = cubeWants();
    if (!Core.has('cube.master.set')) {                                 // Cube Suite is not loaded on this page (yet): nothing can be switched from here
      cubeFail = wants || !!(stateStore.get() || {}).cubePrev;
      if (wants && !cubeMissWarned) { cubeMissWarned = true; log('⚠️ Cube Suite is not loaded on this page: the Automator cannot switch it on from here', 'warn'); }
      return;
    }
    cubeMissWarned = false;
    const call = (n, v) => (Core.has(n) ? Promise.resolve(Core.call(n, v)) : Promise.resolve({ ok: true })), good = (r) => !!r && r.ok !== false;   // (a Cube Suite without the capability has nothing to hand back)
    if (wants) {
      if (!(await cubeKeep())) { cubeFail = true; return; }
      const a = await call('cube.background.set', true), b = await call('cube.master.set', true);
      const t = await call('cube.tyrant.auto', cubeTyrantOn());          // Tyrant Conclave on for this Cube and every new one (Cube Suite resets it on a new Cube), or the request withdrawn when the setting is off
      cubeFail = !(good(a) && good(b) && good(t));
    } else {
      const had = !!(stateStore.get() || {}).cubePrev;                  // the Automator had switched Cube Suite on
      const a = await call('cube.background.set', false);               // never in the background without the Automator driving it (also a leftover switch)
      const b = had ? await call('cube.master.set', false) : { ok: true };   // letting go of what it had on: left PAUSED, whatever Cube Suite was set to before
      const cs = cubeStatusNow(), t = (had || (cs && cs.tyrantAuto)) ? await call('cube.tyrant.auto', false) : { ok: true };   // the Tyrant request ends too: what it switched on goes off again
      cubeFail = !(good(a) && good(b) && good(t));
      if (!cubeFail && had) stateStore.update((x) => { delete x.cubePrev; });
    }
  } catch (_) { cubeFail = true; /* Cube Suite not answering: the copy stays, the next beat tries again */ }
});
const Run = (() => {
  let wanted = !!(stateStore.get() || {}).run;
  const pausedBy = new Set();
  const persist = (v) => { wanted = v; stateStore.update((s) => { s.run = v; }); Pub.soon(); };
  function start() {
    if (wanted && !Run.halted()) return;
    if (!(monstersOn() && cfg.targets.length) && !cfg.tasks.cube.enabled && !Tasks.list().some((d) => d.tick && d.enabled())) { log('⚠️ nothing to run — tick a boss in Bosses or switch a task on in Tasks', 'warn'); return; }
    for (const w of [...pausedBy]) if (w !== 'farm') pausedBy.delete(w);
    persist(true); if (!pausedBy.size) Kernel.engineStart(true); cubeSync(); log('🚀 started', 'ok'); UI.dirty();
  }
  function stop(reason) {
    persist(false); pausedBy.clear(); Engine.halt(); Kernel.engineStop(); try { CubeFast.suspend('stop'); } catch (_) { /* no fast run part */ } cubeSync();
    log('🛑 ' + (reason || 'stopped'), 'info'); Status.set('STOPPED'); UI.dirty();
    if (Tab.isMain()) AF.resumeIfWePaused('stopped').catch(() => {});
    if (Tab.isMain() && Presets.origin.get()) Presets.restore('the run stopped').catch(() => {});
    try { Farm.stop(); } catch (_) { /* farm not up yet */ }                 // an auto-farm / hunt in flight ends too
  }
  function pause(why) { pausedBy.add(why); Engine.halt(); if (wanted) Status.set(why === 'farm' ? 'FARMING' : 'PAUSED'); UI.dirty(); }     // (a stopped run has nothing to pause: it must not show "Paused")
  function resume(why) {
    pausedBy.delete(why);
    if (wanted && !pausedBy.size) Kernel.engineStart(true);
    else if (!wanted && !pausedBy.size && Status.get() === 'PAUSED') Status.set('STOPPED');
    UI.dirty();
  }
  // other tabs start / stop the run through the shared state
  stateStore.watch((s) => {
    if (!s) return;
    const w = !!s.run;
    if (w === wanted) return;
    wanted = w; Pub.soon();
    if (w) Kernel.engineStart(true); else {
      pausedBy.clear(); Engine.halt(); Kernel.engineStop(); try { Farm.stop(); } catch (_) { /* */ }
      // A stop from another tab follows the same restore path as the local Stop button.
      if (Tab.isMain()) Promise.resolve().then(() => {
        try { if (typeof Presets !== 'undefined' && Presets.origin.get()) Presets.restore('stopped from another tab').catch(() => {}); } catch (_) { /* */ }
      });
    }
    UI.dirty();
  });
  return {
    wanted: () => wanted,
    paused: () => pausedBy.size > 0, pausedBy: () => [...pausedBy],
    halted: () => [...pausedBy].some((w) => w !== 'farm'),
    tasksOn: () => wanted && ![...pausedBy].some((w) => w !== 'farm'),   // Start / Stop is the master switch for the tasks too; only a real halt (signed out / site down) holds them, the farm borrowing the boss engine's stamina does not             // a real stop (signed out / site down): tasks stand down. The farm borrowing the boss engine's stamina is NOT one: tasks are independent

    active: () => wanted && pausedBy.size === 0 && Tab.isMain() && monstersOn(),     // the BOSS engine: Start pressed, nothing holding it, and Monsters switched on
    start, stop, pause, resume,
  };
})();

/* ---- part registry + scheduler ---------------------------------------------------------------------------------- */
// A part is { id, name, icon, every?: ms | () => ms, tick?: async (ctx) => {}, panel?: (el) => {}, onMain?, onIdle? }.
// Parts that declare `every` + `tick` are run by the kernel in the MAIN tab only, one at a time, when cfg.parts[id] is on.
// The boss engine itself is a long loop owned by PART 1 (Kernel.engineStart); a new automation part only needs register().
const Kernel = (() => {
  const parts = new Map(), lastRun = new Map(); let hb = 0, busy = new Set();
  const enabled = (p) => cfg.parts[p.id] !== false;
  function register(p) { parts.set(p.id, p); if (cfg.parts[p.id] === undefined) cfg.parts[p.id] = true; UI.dirty(); return p; }
  const isOn = (id) => cfg.parts[id] !== false;
  async function beat() {
    if (!Tab.isMain()) return;
    const now = Date.now();
    for (const p of parts.values()) {
      if (!p.tick || !p.every || !enabled(p) || busy.has(p.id)) continue;
      if (Guard.isFaulted()) continue;
      const ev = typeof p.every === 'function' ? p.every() : p.every; if (!(ev > 0)) continue;
      if (now - (lastRun.get(p.id) || 0) < ev) continue;                 // measured from the last run, read live: a changed interval takes effect at once (a stored "next time" kept the old one)
      busy.add(p.id); lastRun.set(p.id, now);
      Promise.resolve().then(() => p.tick({ cfg })).catch((e) => log(`⚠️ ${p.name || p.id}: ${e.message}`, 'warn')).finally(() => busy.delete(p.id));
    }
  }
  function startBeat() { if (!hb) hb = setInterval(() => beat().catch(() => {}), 1000); }
  function stopBeat() { if (hb) { clearInterval(hb); hb = 0; } }
  function keepAlive(on) {
    try { if (on) Core.keepAlive.start(); else Core.keepAlive.stop(); } catch (_) { /* older Core */ }
  }
  function engineStart(force) { if (!Tab.isMain()) return; keepAlive(true); if (!monstersOn()) { Engine.halt(); Status.set('RUNNING'); return; } Engine.start(force); }    // bosses switched off: the run is still on for the tasks
  function engineStop() { keepAlive(false); }
  // Several runner tabs that start together (a browser restore) would all scan the site in the same second: a runner waits 0-4.9 s (its pid
  // decides, 700 ms steps) before its first scan. The user's own tab never waits.
  function lead() { try { if (!(Core.realm && Core.realm.active)) return 0; return (parseInt(String(Core.realm.pid).replace(/\D/g, '').slice(-3) || '0', 10) % 8) * 700; } catch (_) { return 0; } }
  function becameMain() {
    Board.load();                      // shared state is reloaded whenever leadership changes (3.0.0 never did)
    startBeat(); AF.recover();
    setTimeout(() => { try { if (Tab.isMain()) Farm.recover(); } catch (_) { /* */ } }, 9000);   // a run cut short by a reload: put your auto-farm set-up back
    // a restore that was cut short (page reload / crash) leaves the saved build behind with the run stopped: finish it once the engine's own recovery has settled
    setTimeout(() => { try { if (Tab.isMain() && !Run.wanted() && typeof Presets !== 'undefined' && Presets.origin.get()) Presets.restore('recovered after reload').catch(() => {}); } catch (_) { /* */ } }, 12000);
    for (const p of parts.values()) { try { p.onMain && p.onMain(); } catch (_) { /* */ } }
    if (Run.wanted()) { const d = lead(); if (d) setTimeout(() => { try { if (Tab.isMain() && Run.wanted()) engineStart(true); } catch (_) { /* */ } }, d); else engineStart(true); }
    Status.set(Run.wanted() ? 'RUNNING' : 'STOPPED');
  }
  function becameIdle() {
    Engine.halt(); stopBeat(); keepAlive(false);
    for (const p of parts.values()) { try { p.onIdle && p.onIdle(); } catch (_) { /* */ } }
  }
  return { register, parts, engineStart, engineStop, becameMain, becameIdle, enabled, isOn };
})();

/* ===================================================================================================================
 * PART 1 — BOSSES (wave bosses + the engine every part plugs targets into)
 * ================================================================================================================ */

/* ---- roster: boss table (3.0.0's, minus the cube's Polyhedral Apex), domain pairs, phase groups ------------------ */
const Roster = (() => {
  const list = [], byLow = new Map(), groups = new Map();
  const NAME_STOP = new Set(['the', 'of', 'a', 'an', 'and', '&']);
  const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !NAME_STOP.has(w));
  function namesMatch(a, b) {
    const wa = words(a), wb = words(b); if (!wa.length || !wb.length) return false;
    const sb = new Set(wb), overlap = wa.filter((w) => sb.has(w)).length;
    return overlap >= Math.max(1, Math.ceil(Math.min(wa.length, wb.length) * 0.6));
  }
  const shortName = (s) => String(s || '').split(/[,:\-–—]/)[0].trim().toLowerCase();
  // Who a boss IS: its personal name, whatever title or epithet is around it ("General Skarn the Radiant Bastion", "Skarn, the Molten General" and
  // "Skarn" are all 'skarn'). A later phase is renamed freely by the game ("... Duelist", "... the Molten General", "... Half Dragon King"),
  // but it is always the same someone, so this is what the roster matches on instead of a fixed list of epithets.
  const TITLE_WORDS = new Set(['general', 'lord', 'lady', 'sir', 'dame', 'king', 'queen', 'emperor', 'empress', 'prince', 'princess', 'master', 'captain', 'commander', 'saint']);
  const identity = (s) => words(s).find((w) => !TITLE_WORDS.has(w)) || '';
  const isFirstForm = (name) => /\b(herald|sovereign)\b/i.test(name || '');   // Heralds and Sovereigns are the first forms of the domain waves, never a later phase
  function looksLikePhase2Of(def, scraped) {
    const a = shortName(def && def.name), b = shortName(scraped); if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;
    const ia = identity(def && def.name);
    return !!ia && ia === identity(scraped) && !isFirstForm(scraped);
  }
  function add(def) {
    const low = def.name.toLowerCase(); if (byLow.has(low)) return byLow.get(low);
    def.low = low; def.kind = def.kind || 'wave'; list.push(def); byLow.set(low, def); return def;
  }
  const get = (low) => byLow.get(String(low || '').toLowerCase());
  const members = (def) => (def && def.group ? groups.get(def.group) || [def] : [def]);
  const canon = (def) => (def && def.group ? (groups.get(def.group) || [def])[0] : def);
  const groupOf = (def) => members(def).map((b) => b.name);
  // phase 2 of a boss: same group, same place, new name
  function addPhase(parent, name, capOverride) {
    const low = name.toLowerCase(); if (byLow.has(low)) return byLow.get(low);
    const gid = parent.group || ('auto-' + parent.low);
    if (!parent.group) { parent.group = gid; groups.set(gid, [parent]); }
    const p2 = Object.assign({}, canon(parent), { name, low, group: gid }); if (capOverride != null) p2.defaultCap = capOverride;
    list.push(p2); byLow.set(low, p2); groups.get(gid).push(p2);
    // a phase inherits its sibling's "enabled" tick, or the loop would never pick it up
    if (members(parent).some((m) => cfg.targets.includes(m.low)) && !cfg.targets.includes(low)) { cfg.targets.push(low); saveCfg(); }
    return p2;
  }
  function remove(low) {                                             // only for entries the loot scan added (the built-in list is never edited)
    const d = byLow.get(String(low || '').toLowerCase()); if (!d) return false;
    const g = d.group && groups.get(d.group); if (g) { const k = g.indexOf(d); if (k >= 0) g.splice(k, 1); }
    const k = list.indexOf(d); if (k >= 0) list.splice(k, 1);
    byLow.delete(d.low); return true;
  }
  return { list, add, get, remove, members, canon, groupOf, addPhase, namesMatch, looksLikePhase2Of, identity, isFirstForm };
})();

(function seedWaveRoster() {
  const W = [
    { name: 'General Skarn the Radiant Bastion', defaultCap: 3e9, gate: 3, wave: 8 },
    { name: 'General Vessir the Sunfang Duelist', defaultCap: 3e9, gate: 3, wave: 8 },
    { name: 'General Hrazz the Dawnflame Oathkeeper', defaultCap: 3e9, gate: 3, wave: 8 },
    { name: 'Drakzareth The Tyrant Lizard King', defaultCap: 3e9, gate: 3, wave: 8 },
    { name: 'Oceanus The Water Titan', defaultCap: 3e9, gate: 5, wave: 9 },
    { name: 'Poseidon, The Sea Emperor', defaultCap: 0, gate: 5, wave: 9 },
  ];
  W.forEach((d) => Roster.add(d));
  // Each domain wave hosts a Herald (frequent, weaker) and a Sovereign (rare) on the SAME page.
  const PAIRS = [
    [10, ['Pan, Wild Herald of Hermes', 1e8], ['Hermes, Divine Herald of the Endless Road', 1e8]],
    [11, ['Orion, Eternal Hunter of Artemis', 1e9], ['Artemis, Divine Huntress of the Moonlit Wilds', 1e9]],
    [12, ['Triton, Herald of the Deep Crown', 1e9], ['Poseidon, Sovereign of the Drowned Steps', 3e9]],
    [13, ['Deimos, Herald of Panic', 1e9], ['Ares, Sovereign of the Red Bastion', 3e9]],
    [14, ['Asclepius, Herald of Golden Mercy', 1e9], ['Apollo, Sovereign of the Sun Basilica', 3e9]],
    [15, ['Nike, Herald of Unbroken Victory', 1e9], ['Athena, Sovereign of the Ivory War Library', 3e9]],
    [16, ['Nemesis, Herald of Reckoning', 1e9], ['Hera, Sovereign of the Crown Court', 3e9]],
    [17, ['Aeolus, Herald of Bound Winds', 1e9], ['Zeus, Sovereign of the Storm Throne', 3e9]],
  ];
  PAIRS.forEach(([wave, h, s]) => { Roster.add({ name: h[0], defaultCap: h[1], gate: 5, wave }); Roster.add({ name: s[0], defaultCap: s[1], gate: 5, wave }); });
  // Known evolved (phase 2) names. Anything not listed is still grouped on its own: a boss the scan meets on the same gate/wave page under a new name
  // but with the same personal name (Roster.identity) becomes the next phase of that boss. This table only pins the ones whose NEW name shares nothing
  // else with the old one.
  const P2 = {
    'artemis, divine huntress of the moonlit wilds': 'artemis, lunar duelist of the sacred hunt',
    'hermes, divine herald of the endless road': 'hermes, fleet duelist of the crossroads',
    'apollo, sovereign of the sun basilica': 'apollo, duelist of the sun court',
    'ares, sovereign of the red bastion': 'ares, duelist of the blood oath',
    'poseidon, sovereign of the drowned steps': 'poseidon, duelist of the crushing tide',
    'zeus, sovereign of the storm throne': 'zeus, duelist of the storm throne',
    'hera, sovereign of the crown court': 'hera, duelist of the crown court',
    'athena, sovereign of the ivory war library': 'athena, duelist of the ivory war library',
    // Gate 3 wave 8, the Generals: the game gave each one a phase 2 (until then the scan met these names as bosses of their own and listed them next to the first forms)
    'general skarn the radiant bastion': 'skarn, the molten general',
    'general vessir the sunfang duelist': 'vessir, the solar inferna empress',
    'general hrazz the dawnflame oathkeeper': 'Hrazz The Dawnflame Seraph',
    'drakzareth the tyrant lizard king': 'Drakzareth The Cataclysmic Half Dragon King',
  };
  Object.entries(P2).forEach(([p1, p2]) => { const parent = Roster.get(p1); if (parent) Roster.addPhase(parent, p2); });
})();

const bossName = (low) => { const d = Roster.get(low); return (d && d.name) || low; };
/* The cap a boss starts from: your own number, else (skip stays skip) its highest loot DMG req from the loot scan, else the roster default. */
function baseCapOf(low) {
  const def = Roster.get(low), o = cfg.bosses[low] || {};
  if (o.cap != null) return o.cap;
  if (def && def.defaultCap === 0) return 0;                         // a boss the roster skips on purpose stays skipped
  const top = LootData.top(low); if (top != null) return top;
  return def && def.defaultCap != null ? def.defaultCap : cfg.defaultBossCap;
}
// Which timed-cap row is in force for this boss right now, read the way a person would read the list: the latest change whose time has already come today
// (server time); before the day's first change it is the default. One exception, for a dungeon that carries on past midnight: with no change yet today, the
// cap it was last on (Board.capHeld) stays until a NEW dungeon (a different dungeon id) clears it (see refreshBoss). Nothing here remembers when anything opened.
function capNow(low) {
  const def = Roster.get(low), o = cfg.bosses[low] || {}, base = baseCapOf(low);
  if (def && def.kind !== 'wave' && Array.isArray(o.schedule) && o.schedule.length) {   // dungeon bosses only
    const mins = serverMinutes();
    if (mins != null) {
      const e = Board.get(low); let best = null;
      for (const b of o.schedule) { const [hr, mi] = String(b.at).split(':').map(Number), t = hr * 60 + (mi || 0); if (mins >= t && (!best || t >= best.t) && Number.isFinite(b.cap)) best = { t, cap: b.cap, row: b }; }
      if (best) {
        if (e && (!e.capHeld || e.capHeld.at !== best.row.at)) Board.patch(low, { capHeld: { at: best.row.at } });   // remember which row we are on (only changes a few times a day)
        return { cap: best.cap, row: best.row };
      }
      const held = e && e.capHeld && o.schedule.find((b) => b.at === e.capHeld.at && Number.isFinite(b.cap));
      if (held) return { cap: held.cap, row: held };
    }
  }
  return { cap: base, row: null };
}
function bossCap(low) { return capNow(low).cap; }
function bossLoc(low) {
  const def = Roster.get(low), o = cfg.bosses[low] || {};
  const gate = o.gate != null ? o.gate : def && def.gate, wave = o.wave != null ? o.wave : def && def.wave;
  return gate && wave ? { gate, wave } : null;
}

/* ---- where a wave sits in the world. The Bosses tab groups by this, and the loot export uses the same names.
 *      Gate 5 wave 9 is the Ocean wave (Oceanus + the Sea Emperor); the Olympus waves 10-17 are named by their god, so the
 *      Poseidon of wave 12 (Olympus) is not the Poseidon of wave 9 (Ocean). A wave nobody named yet lands in "More waves". ---- */
const WaveMap = (() => {
  const GROUPS = {
    generals: { id: 'generals', title: 'Generals', sub: 'Gate 3', ico: '⚔️', order: 1 },
    ocean:    { id: 'ocean',    title: 'Ocean',    sub: 'Gate 5', ico: '🌊', order: 2 },
    olympus:  { id: 'olympus',  title: 'Olympus',  sub: 'Gate 5', ico: '🏛️', order: 3 },
    other:    { id: 'other',    title: 'More waves', sub: 'found by the boss scan', ico: '🗺️', order: 4 },
  };
  const WAVES = {
    '3/8': ['generals', 'Generals'], '5/9': ['ocean', 'Oceanus'],
    '5/10': ['olympus', 'Hermes'], '5/11': ['olympus', 'Artemis'], '5/12': ['olympus', 'Poseidon'], '5/13': ['olympus', 'Ares'],
    '5/14': ['olympus', 'Apollo'], '5/15': ['olympus', 'Athena'], '5/16': ['olympus', 'Hera'], '5/17': ['olympus', 'Zeus'],
  };
  function of(gate, wave) {
    const k = `${gate}/${wave}`, hit = WAVES[k];
    if (hit) return { key: k, group: GROUPS[hit[0]], label: hit[1] };
    return { key: k, group: GROUPS.other, label: gate ? `Gate ${gate}` : '' };
  }
  return { of, groups: GROUPS };
})();

/* ---- loot data: written by the loot scan (PART 4b) into one store. Every loot DMG req is a cap choice, the highest is the default cap ---- */
/* Divine shield: the Olympus gods (+ Poseidon the Sea Emperor) cut your damage to 50%; each of THEIR relics you hold adds 5% (10 = full). Counts: Materials list of /inventory.php, refreshed every 30 min. Informational only. */
const Relics = (() => {
  const TTL = 30 * 60 * 1000, warned = new Map(), store = Core.store(ID + '-relics', { def: { at: 0, n: {} } }), load = () => Object.assign({ at: 0, n: {} }, store.get());
  const MAP = { 'hermes, divine herald of the endless road': 'Swiftbreaker', 'artemis, divine huntress of the moonlit wilds': 'Moonbreaker', 'poseidon, sovereign of the drowned steps': 'Deepbreaker', 'ares, sovereign of the red bastion': 'Warbreaker',
    'apollo, sovereign of the sun basilica': 'Sunbreaker', 'athena, sovereign of the ivory war library': 'Aegisbreaker', 'hera, sovereign of the crown court': 'Crownbreaker', 'zeus, sovereign of the storm throne': 'Stormbreaker', 'poseidon, the sea emperor': 'Tidebreaker' };
  let data = load(), busy = false;
  function info(low) {                                               // null = no divine shield
    const d = Roster.get(low), c = d && Roster.canon(d), relic = MAP[c ? c.low : String(low).toLowerCase()]; if (!relic) return null;
    const have = data.at ? data.n[relic.toLowerCase() + ' relic'] || 0 : null;
    return { relic: relic + ' Relic', have, pct: have == null ? null : 50 + 5 * Math.min(10, have), short: have != null && have < 10 };
  }
  async function refresh() {
    const s = load(); if (s.at > data.at) data = s; if (busy || Date.now() - data.at < TTL) return; busy = true;
    try {
      const doc = parseHtml(await netText('/inventory.php', { ttl: 30000, key: 'ma:inv-relics' })), n = {};
      if (Guard.pageState(doc) !== 'ok' || !doc.querySelector('.slot-box')) return;   // not the inventory: keep the last counts
      Object.values(MAP).forEach((r) => { n[r.toLowerCase() + ' relic'] = 0; }); doc.querySelectorAll('.slot-box').forEach((b) => { const k = String(((b.querySelector('.info-btn') || { dataset: {} }).dataset.name) || '').trim().toLowerCase(), m = /\bx\s*(\d[\d,]*)/i.exec(b.textContent || ''); if (k in n && m) n[k] = parseInt(m[1].replace(/,/g, ''), 10) || 0; });
      data = { at: Date.now(), n }; store.set(data); UI.dirty('relics');
    } catch (_) { /* keep the last counts */ } finally { busy = false; }
  }
  function warn(t) { const i = info(t.low); if (!i || !i.short || Date.now() - (warned.get(i.relic) || 0) < TTL) return;
    warned.set(i.relic, Date.now()); log(`✨ ${esc(t.name)}: ${i.have}/10 ${esc(i.relic)} — only ${i.pct}% of your damage gets through`, 'warn');
  }
  return { info, refresh, warn };
})();

const lootStore = Core.store(ID + '-loot', { def: { v: 1, at: 0, bosses: {} } });
const LootData = (() => {
  const norm = (v) => (v && typeof v === 'object' && v.bosses && typeof v.bosses === 'object' ? v : { v: 1, at: 0, bosses: {} });
  let d = norm(lootStore.get());
  const get = (low) => d.bosses[String(low || '').toLowerCase()] || null;
  // The Gribbles are ONE roster entry ("gribbles") but every Gribble is saved under its own name ("gribble junk-magus"), so a lookup by the roster key found nothing:
  // no loot ladder, no EXP cap, and the cap fell back to the roster default. The entry now reads every saved record its swarmMatch fits; the same item + requirement
  // + tier is one row, and the newest read supplies the EXP cap / rate / level requirement.
  function swarmRec(low) {
    const f = Roster.get(low); if (!f || f.kind !== 'dungeon-swarm' || !f.swarmMatch) return null;
    const recs = Object.keys(d.bosses).map((k) => d.bosses[k]).filter((e) => e && e.name && f.swarmMatch.test(e.name) && ((Array.isArray(e.loot) && e.loot.length) || e.expCapDmg > 0));
    if (!recs.length) return null;
    const seen = new Set(), loot = [];
    recs.forEach((e) => (e.loot || []).forEach((it) => { const k = it ? [it.name, it.dmgReq, it.tier].join('|') : ''; if (it && !seen.has(k)) { seen.add(k); loot.push(it); } }));
    const newest = recs.slice().sort((a, b) => (b.scannedAt || 0) - (a.scannedAt || 0))[0];
    return Object.assign({}, newest, { name: f.name, loot });
  }
  const of = (low) => get(low) || swarmRec(low);                    // a saved record by key, else (the Gribbles) the merged records of every Gribble
  // a dungeon boss's later phases drop the same loot as its first phase: they read the first phase's record
  // a wave boss's later phase has loot of its own only once its own battle page was read (only while it is live): until then it shows the first phase's list,
  // which already carries phase 1's loot (the same in every phase) and the later-phase items its page listed
  const src = (low) => {
    const f = Roster.get(low), first = f && Roster.canon(f) !== f ? get(Roster.canon(f).low) : null, mine = of(low);
    if (!first) {                                                  // the first phase never read (the boss was already in phase 2): a later phase's page carries the same loot list
      const sib = f && f.kind === 'wave' && !(mine && mine.loot && mine.loot.length) ? Roster.members(f).map((m) => get(m.low)).find((r) => r && r.loot && r.loot.length) : null;
      return wave2(f, sib ? Object.assign({}, mine || {}, { name: (mine && mine.name) || sib.name, loot: sib.loot }) : mine);
    }
    if (f.kind !== 'wave') return first || mine;
    return wave2(f, mine && Array.isArray(mine.loot) && mine.loot.length ? mine : mine ? Object.assign({}, mine, { loot: first.loot || [] }) : first);
  };
  // both ways: loot of a LATER phase that another phase's record knows (phase 1 saw it locked, or phase 2 was read live) shows locked here too
  function wave2(f, rec) {
    if (!rec || !f || f.kind !== 'wave') return rec;
    const own = ownPhase(f.low), have = new Set((rec.loot || []).map((it) => it && it.name)), extra = []; let exp = null;
    for (const m of Roster.members(f)) {
      const o = m.low === f.low ? null : get(m.low); if (!o || o === rec) continue;
      for (const it of o.loot || []) if (it && it.name && it.gp > own && !have.has(it.name)) { have.add(it.name); extra.push(it); }
      if (!exp && o.expCapDmg > 0) exp = o;
    }
    const out = extra.length ? Object.assign({}, rec, { loot: (rec.loot || []).concat(extra) }) : rec;
    // this phase's own page was not read (or showed no EXP cap): the boss's EXP cap row comes from the phase that was
    return exp && !(out.expCapDmg > 0) ? Object.assign({}, out, { expCapDmg: exp.expCapDmg, expCapPct: out.expCapPct != null ? out.expCapPct : exp.expCapPct, expPerDmg: out.expPerDmg != null ? out.expPerDmg : exp.expPerDmg, levelReq: out.levelReq || exp.levelReq }) : out;
  }
  // the game's phase number of a boss form: wave bosses have a PvP duel that counts as a phase (our phase 2 = game phase 3). Dungeon bosses have no phase-only loot: old behaviour
  const ownPhase = (low) => { const d = Roster.get(low), i = d ? Roster.members(d).indexOf(d) : 0; return i < 1 || !d || d.kind !== 'wave' ? 1 : i + 2; };
  // [{ req, items:[names], ph:[phase-only names], gp }], lowest requirement first. locked=true: loot of a LATER phase (shown on this form, but only that phase's own damage unlocks it)
  function tiers(low, locked) {
    const e = src(low), m = new Map(), own = ownPhase(low), wave = (Roster.get(low) || {}).kind === 'wave';
    ((e && e.loot) || []).forEach((it) => {
      if (!(Number.isFinite(it.dmgReq) && it.dmgReq > 0) || !it.name || (wave && it.gp > own) !== !!locked) return;
      const t = m.get(it.dmgReq) || { req: it.dmgReq, items: [], ph: [], gp: it.gp }; if (!t.items.includes(it.name)) t.items.push(it.name); if (wave && it.gp && !t.ph.includes(it.name)) t.ph.push(it.name); m.set(it.dmgReq, t);
    });
    return [...m.values()].sort((x, y) => x.req - y.req);
  }
  const top = (low) => { const t = tiers(low); return t.length ? t[t.length - 1].req : null; };
  // forget every saved loot record (a boss is read again when it is next scanned / next spawns); your caps, targets and the ignore list stay
  function clear() { d = { v: 1, at: 0, bosses: {} }; lootStore.set(d); iconFor = null; UI.dirty(); }
  let iconMap = null, iconFor = null;                                // item name -> picture, from whichever boss's scan had one (the same item looks the same everywhere)
  const icon = (name) => {
    if (iconFor !== d) { iconFor = d; iconMap = new Map(); Object.values(d.bosses).forEach((b) => ((b && b.loot) || []).forEach((it) => { if (it && it.icon && it.name && !iconMap.has(it.name)) iconMap.set(it.name, it.icon); })); }
    return iconMap.get(name) || null;
  };
  // bosses the roster does not know yet: a wave boss joins its wave (a second phase of a known boss there becomes that boss's next phase);
  // a Castle boss is only added when the scan saw where it stands
  function apply() {
    let added = 0;
    for (const [low, e] of Object.entries(d.bosses)) {
      if (!e || !e.name || Roster.get(low) || cfg.ignored.includes(low)) continue;
      const cap = top(low);
      if (e.kind === 'wave' && e.isBoss && e.gate > 0 && e.wave > 0) {                                  // (a wave monster the scan did not mark as a boss is never added)
        // a later phase of a boss that stands on the same page: the old "... Duelist ..." naming, or (any epithet) the same personal name. Exactly one
        // candidate or it stays a boss of its own (two bosses that merely share a first name must not be merged by a guess).
        const duel = /duelist/i.test(e.name) && !Roster.isFirstForm(e.name), who = Roster.identity(e.name);
        const cands = Roster.list.filter((x) => x.kind === 'wave' && x.gate === e.gate && x.wave === e.wave && Roster.canon(x) === x && !Roster.isFirstForm(e.name)
          && ((duel && Roster.looksLikePhase2Of(x, e.name)) || (who && Roster.identity(x.name) === who)));
        const sib = cands.length === 1 ? cands[0] : null;
        if (sib) Roster.addPhase(sib, e.name); else Roster.add({ name: e.name, defaultCap: cap != null ? cap : cfg.defaultBossCap, gate: e.gate, wave: e.wave, fromScan: true });
        added++;
      } else if (e.kind === 'dungeon' && e.boss && e.locationId > 0 && e.dtype === 'hard') {
        Roster.add({ name: e.name, defaultCap: cap != null ? cap : 2e9, kind: 'dungeon', locationId: e.locationId, dtype: 'hard', fromScan: true }); added++;
      }
    }
    return added;
  }
  // a saved record is a boss when the roster knows it (or the Gribble swarm), the scan marked it (isBoss / a dungeon boss pin)
  const isBossRecord = (low, e) => !!(e && (e.isBoss || e.boss || Roster.get(low) || Roster.list.some((r) => r.swarmMatch && r.swarmMatch.test(e.name || low))));
  // older scans saved every monster on the page: take the regular mobs back out (returns their names)
  function purge() {
    const keepB = {}, gone = [];
    Object.entries(d.bosses).forEach(([low, e]) => { if (isBossRecord(low, e)) keepB[low] = e; else gone.push(low); });
    if (gone.length) { d = Object.assign({}, d, { bosses: keepB }); lootStore.set(d); }
    return gone;
  }
  // remove a monster for good: out of the saved scan data, and onto the list the scan skips
  function dismiss(low) {
    low = String(low || '').toLowerCase();
    if (!cfg.ignored.includes(low)) cfg.ignored.push(low);
    if (d.bosses[low]) { const b = Object.assign({}, d.bosses); delete b[low]; d = Object.assign({}, d, { bosses: b }); lootStore.set(d); }
    saveCfg();
  }
  lootStore.watch((v) => { d = norm(v); const n = apply(); if (n) log(`🆕 boss loot read added ${n} boss${n === 1 ? '' : 'es'} to the Bosses tab`, 'info'); UI.dirty(); });
  return { get, of, src, tiers, top, clear, ownPhase, icon, apply, purge, dismiss, isBossRecord, all: () => d.bosses, at: () => d.at || 0 };
})();

/* ---- board: what we KNOW about each boss right now. Only a validated page / confirmed reply may change it. -------- */
const boardStore = Core.store(ID + '-board', { def: {} });
const Board = (() => {
  let b = {}, saveT = 0, dirty = false;
  const get = (low) => b[low];
  function load() { const s = boardStore.get(); b = s && typeof s === 'object' ? s : {}; }
  function save() { saveT = 0; if (!dirty) return; dirty = false; if (Tab.isMain()) boardStore.set(b); }
  function touch() { dirty = true; if (!saveT) saveT = setTimeout(save, 2000); UI.dirty('status'); }
  // a boss's picture is only on its card while it is up: whatever puts a record without one (dead, not on this scan, a card without an <img>) keeps the last one it had
  function put(low, obj) { const old = b[low]; if (obj && !obj.icon && old && old.icon) obj = Object.assign({}, obj, { icon: old.icon }); b[low] = obj; touch(); return obj; }
  function patch(low, p) { b[low] = Object.assign({}, b[low] || {}, p); touch(); return b[low]; }
  // damage we have confirmed on this exact monster life (monster ids are unique per life: no carry-over)
  const dealt = (t) => { const e = b[t.low]; if (!e) return t.userDmg || 0; if (t.kind === 'dungeon-swarm' || (e.swarm && t.monsterId)) { const s = (e.swarm || []).find((x) => String(x.monsterId) === String(t.monsterId) && String(x.instanceId) === String(t.instanceId)); return Math.max(t.userDmg || 0, s ? s.userDmg || 0 : 0); } return String(e.monsterId) === String(t.monsterId) ? Math.max(t.userDmg || 0, e.userDmg || 0) : (t.userDmg || 0); };
  function confirm(t, total) {
    if (!(total > 0)) return;
    const e = b[t.low]; if (!e) return;
    if (e.swarm) { const s = e.swarm.find((x) => String(x.monsterId) === String(t.monsterId) && String(x.instanceId) === String(t.instanceId)); if (s && total > (s.userDmg || 0)) { s.userDmg = total; touch(); } return; }
    if (String(e.monsterId) === String(t.monsterId) && total > (e.userDmg || 0)) { e.userDmg = total; touch(); }
  }
  // a later phase's loot counts only damage dealt IN that phase: base = damage dealt before it (read once per monster life, see phaseBase)
  const base = (low) => { const e = b[low]; return e && e.phBaseFor != null && e.phBaseFor === String(e.monsterId) ? e.phBase || 0 : 0; };
  const baseKnown = (low) => { const d = Roster.get(low), e = b[low]; return !d || d.kind !== 'wave' || Roster.members(d).indexOf(d) < 1 || !!(e && e.phBaseFor != null && e.phBaseFor === String(e.monsterId)); };
  load();
  window.addEventListener('beforeunload', () => { dirty = true; save(); });
  boardStore.watch((v) => { if (v && !Tab.isMain()) { b = v; UI.dirty('status'); } });
  // a gribble (swarm mob) died or was capped by the server: forget just that one
  function dropSwarm(t) { const e = b[t.low]; if (!e || !e.swarm) return; e.swarm = e.swarm.filter((x) => !(String(x.monsterId) === String(t.monsterId) && String(x.instanceId) === String(t.instanceId))); if (!e.swarm.length) e.alive = false; touch(); }
  return { get, load, put, patch, dealt, base, baseKnown, confirm, dropSwarm, all: () => b, save };
})();

/* ---- targets: everything the engine may attack right now, in priority order (first tick = first priority) --------- */
function candidates() {
  const out = [], now = Date.now();
  for (const low of cfg.targets) {
    const def = Roster.get(low), e = Board.get(low); if (!def || !e || e.alive !== true) continue;
    if (def.kind !== 'wave' && !Kernel.isOn('dungeons')) continue;      // the Dungeons part is switched off: wave bosses only
    if (def.kind === 'wave' && !Kernel.isOn('bosses')) continue;         // the Wave bosses part is switched off
    const cap = bossCap(low); if (cap <= 0) continue;
    const capT = cap + Board.base(low);
    if (e.pausedUntil && e.pausedUntil > now) continue;
    if (def.kind === 'dungeon-swarm') {
      for (const s of e.swarm || []) { if ((s.userDmg || 0) < cap) out.push({ low, name: def.name, kind: 'dungeon', monsterId: s.monsterId, instanceId: s.instanceId, locationId: s.locationId, userDmg: s.userDmg || 0, cap, swarm: true }); }
      continue;
    }
    if (!e.monsterId) continue;
    if (Board.baseKnown(low) && (e.userDmg || 0) >= capT) continue;
    if (e.needsDuel && e.duelRetryAt && e.duelRetryAt > now) continue;
    out.push({ low, name: e.name || def.name, kind: def.kind === 'wave' ? 'wave' : 'dungeon', monsterId: e.monsterId, instanceId: e.instanceId, locationId: e.locationId, userDmg: e.userDmg || 0, cap: capT });
  }
  return out;
}
const targetKey = (t) => `${t.kind}:${t.instanceId || ''}:${t.monsterId}`;

/* ---- slots the other parts fill in. Each has a harmless stub, so deleting PART 2 / 3 / 4 never breaks the wave bosses ---- */
const Dungeons = { nextCheck: () => Infinity, refresh: async () => {}, sideMobs: null, corpses: null };   // PART 2 fills this
const Duels = { fight: null, bootPage: () => {} };                                                         // PART 3 fills this
const Loot = { onStamStall: async () => {}, levelUpFirst: async () => false, nextPlan: () => ({ ok: false, need: 0, picks: [], pickSum: 0, total: 0, all: 0, allowance: 0, levels: 0, armed: false, closed: { n: 0, exp: 0 } }), closedWaiting: () => ({ n: 0, exp: 0 }) };                                                              // PART 4 fills this
const Farm = { busy: () => false, hold: () => {}, manual: () => false, locked: () => '', mode: () => ({ kind: 'auto', why: '' }), nudge: () => {}, wantAuto: () => true, recover: () => {}, info: () => ({}) };                                   // PART 5a fills this (the shared auto-farm service)
const Tasks = {};                                                                                          // PART 5b fills this (task registry)
const LootScan = { available: false, state: { running: false, stop: false, label: '', done: 0, total: 0, read: 0, added: 0, notes: [], error: '', startedAt: 0, endedAt: 0 }, run: async () => {}, stop() {}, download() {}, text: () => '', learn() {} };   // PART 4b fills this

/* ---- skills, tiers, damage profile (3.0.0 algorithm kept; profile keyed per boss NAME so it can't grow forever) ---- */
const SKILLS = {
  HEROIC: { id: -2, cost: 50, label: 'Heroic Slash' }, ULTIMATE: { id: -3, cost: 100, label: 'Ultimate Slash' },
  LEGENDARY: { id: -4, cost: 200, label: 'Legendary Slash' }, WORLD_BREAKER: { id: -5, cost: 1000, label: 'World Breaker' },
  POWER: { id: -1, cost: 10, label: 'Power Slash' }, SLASH: { id: 0, cost: 1, label: 'Slash' },
};
const TIER_CHAIN = ['WORLD_BREAKER', 'LEGENDARY', 'ULTIMATE', 'HEROIC', 'POWER', 'SLASH'];
const FALLBACK_DMG = { WORLD_BREAKER: 1_200_000, LEGENDARY: 450_000, ULTIMATE: 180_000, HEROIC: 55_000 };
const CLASS_SKILLS = { cleric: { id: 9, cost: 30, label: 'Judgment Seal' }, hunter: { id: 7, cost: 20, label: 'Killer Instinct' }, warrior: { id: 3, cost: 20, label: "Warrior's Aura" }, mage: { id: 5, cost: 30, label: 'Arcane Sacrifice' } };
const profStore = Core.store(ID + '-profile', { def: {} });
const DmgProfile = (() => {
  const map = profStore.get() || {};
  const median = (a) => { if (!a || !a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const globalMedian = () => { const all = []; Object.values(map).forEach((a) => all.push(...a)); return median(all); };
  function record(low, tier, dmg) {
    const cost = SKILLS[tier] && SKILLS[tier].cost; if (!cost || !(dmg > 0)) return;
    const a = map[low] || (map[low] = []); a.push(dmg / cost); if (a.length > 30) a.shift();
    const keys = Object.keys(map); if (keys.length > 60) delete map[keys[0]];
    profStore.set(map);
  }
  const est = (low, tier) => { const r = median(map[low]) ?? globalMedian(); const c = SKILLS[tier].cost; return r != null ? r * c : (FALLBACK_DMG[tier] || c * 1100); };
  return { record, est, hasData: () => globalMedian() != null };
})();
function pickTier(low, remaining, maxTier, stam) {
  let idx = TIER_CHAIN.indexOf(maxTier); if (idx < 0) idx = 0;
  const floor = TIER_CHAIN.length - 1;
  if (!DmgProfile.hasData()) idx = floor;           // calibrate with the smallest tier first
  while (idx < floor) { const t = TIER_CHAIN[idx]; if (DmgProfile.est(low, t) <= remaining && SKILLS[t].cost <= stam) break; idx++; }
  return TIER_CHAIN[idx];
}
const AF_MSG = /auto.?farm is on|while your auto.?farm/i;   // damage.php: "You can't attack monsters while your auto farm is on."
function classifyReject(msg) {
  const m = String(msg || '').toLowerCase();
  if (AF_MSG.test(m)) return { reason: 'autofarm', backoffMs: 0 };
  if (/you are dead|you have died|you died/.test(m)) return { reason: 'player-dead', backoffMs: 0 };
  if (m.includes('pvp duel phase')) return { reason: 'duel-phase' };
  if (/too quickly|slow down|cooldown/.test(m)) return { reason: 'cooldown', backoffMs: 1200 };
  if (m.includes('not enough stamina')) return { reason: 'stam' };
  if (/not enough mp|mana/.test(m)) return { reason: 'mp', backoffMs: 200 };
  if (/invalid monster|already dead|not found/.test(m)) return { reason: 'dead' };
  return { reason: 'unknown', backoffMs: 800 };
}

const spawnAtMs = (e) => { let sk = 0; try { const k = Core.me.server().skew; if (Number.isFinite(k)) sk = k; } catch (_) { /* */ } return e.nextTs * 1000 - sk; };

/* ---- wave scanning: a page only changes the board when it is VALID (signed in, site chrome present) --------------- */
const Scan = (() => {
  const warned = new Set();
  const cardAlive = (c) => {
    if (c.dataset.dead === '1') return false;
    if (c.dataset.unjoined === '1' || c.dataset.joined === '1' || c.dataset.userJoined === '1' || c.dataset.inbattle === '1') return true;
    return !!c.querySelector('[onclick*="deal_damage"], .attack-btn, a[href*="battle.php"]');
  };
  function cardId(c) {
    if (c.dataset.monsterId) return c.dataset.monsterId;
    const a = c.querySelector('a[href*="battle.php"]');
    if (a) { try { const u = new URL(a.getAttribute('href'), BASE); return u.searchParams.get('id') || u.searchParams.get('monster_id') || ''; } catch (_) { /* */ } }
    return '';
  }
  // returns true when the page was valid and the board was updated
  async function page(gate, wave) {
    let html;
    try { html = await netText(`/active_wave.php?gate=${gate}&wave=${wave}`, { force: true, ttl: 0, key: `ma:wave:${gate}:${wave}` }, 'alive'); }
    catch (e) { Diag.skip('wave-fetch-failed', `${gate}/${wave} ${e.message}`); return /timeout/.test(e.message) ? false : null; }   // null: a quick failure (HTTP error / dropped connection): scanNow tries once more at once. A timeout already cost FETCH_MS: no second wait, the next pass retries
    const doc = parseHtml(html);
    const st = Guard.pageState(doc);
    if (st !== 'ok') { Guard.fault(st, `wave ${gate}/${wave}`); return false; }       // login/maintenance = STOP, never "dead"
    if (!Guard.chromeOk(doc)) { Diag.skip('wave-page-no-chrome', `${gate}/${wave}`); return false; }
    Guard.ok(); Me.readRes(doc);                          // the sidebar on this page has our HP / mana
    const now = Date.now(), seen = new Set(), tracked = new Set();
    for (const d of Roster.list) { const loc = bossLoc(d.low); if (loc && String(loc.gate) === String(gate) && String(loc.wave) === String(wave)) tracked.add(d.low); }   // (compared as text so 5 and "5" match: a boss missed here gets no timestamp and would stay due)
    doc.querySelectorAll('.monster-container .monster-card, .monster-card').forEach((card) => {
      if (!cardAlive(card)) return;
      const id = cardId(card); const raw = (card.dataset.name || (card.querySelector('.monster-name,.name,h2,h3') || {}).textContent || '').trim();
      if (!id || !raw) return;
      let low = raw.toLowerCase(), def = Roster.get(low);
      if (!def) {                                      // unknown name on a boss page: is it a phase of a tracked boss?
        for (const t of tracked) { const d = Roster.get(t); if (d && d.kind === 'wave' && Roster.looksLikePhase2Of(Roster.canon(d), raw)) { def = Roster.addPhase(Roster.canon(d), raw); log(`🆕 auto-detected phase for ${esc(d.name)}: ${esc(raw)}`, 'info'); break; } }
      }
      if (!def && card.dataset.boss === '1') LootScan.learn({ name: ((card.querySelector('.monster-name,.name,h2,h3') || {}).textContent || raw).trim(), kind: 'wave', gate, wave, id, bossish: true });   // a boss the roster does not know yet
      if (!def || seen.has(def.low)) return;
      low = def.low; seen.add(low);
      LootScan.learn({ name: def.name, kind: 'wave', gate, wave, id });
      const prev = Board.get(low), same = prev && String(prev.monsterId) === String(id);
      const img = card.querySelector('img');
      Board.put(low, Object.assign({}, same ? prev : {}, {
        low, name: raw, kind: 'wave', alive: true, monsterId: id, gate, wave, seenAt: now,
        userDmg: Math.max(parseNum(card.dataset.userdmg, 0), same ? prev.userDmg || 0 : 0),   // server total, or ours if it lags
        expire: parseNum(card.dataset.expire, 0), firstAliveAt: same ? prev.firstAliveAt : now,
        needsDuel: same ? prev.needsDuel : false, icon: img ? img.getAttribute('src') : undefined, nextTs: 0,
      }));
    });
    const widget = {}; doc.querySelectorAll('.auto-summon-card').forEach((c) => { const n = ((c.querySelector('.auto-summon-name') || {}).textContent || '').toLowerCase().trim(); if (n) widget[n] = parseNum(c.dataset.nextTs, 0); });
    for (const low of tracked) {
      if (seen.has(low)) continue;
      Board.put(low, { low, name: bossName(low), kind: 'wave', alive: false, seenAt: now, gate, wave, nextTs: widget[low] || 0 });
    }
    return true;
  }
  // a wave page that could not be read waits RETRY_MS before it counts as due again: one unreadable page must not start a full pass on every loop tick
  const retryAt = new Map(), RETRY_MS = 15000, pageKey = (loc) => `${loc.gate}/${loc.wave}`;
  const isWaveLow = (l) => { const d = Roster.get(l); return !!d && d.kind === 'wave'; };
  const inBackoff = (l) => { const loc = bossLoc(l); return !!loc && (retryAt.get(pageKey(loc)) || 0) > Date.now(); };
  const failing = (l) => { const loc = bossLoc(l); return !!loc && retryAt.has(pageKey(loc)); };       // its page failed the last time it was read (cleared by a good read)
  // A boss falls due for two different reasons:
  //   interval  the configured "Scan every" has run out since its page was read. This starts the ONE full pass (scanNow reads every selected
  //             place, in order, like the Refresh button), so all pages get the same timestamp and fall due together again.
  //   respawn   a dead boss with a known respawn time is looked at just before it spawns. Only that boss's own page is read for it.
  function intervalAt(low) {                                           // Infinity = nothing to scan: a skipped boss, or a wave with no gate/wave known (it can never be read)
    const def = Roster.get(low); if (!def || bossCap(low) <= 0) return Infinity;
    if (def.kind !== 'wave') return Dungeons.nextCheck(def);
    if (!bossLoc(low)) return Infinity;
    const e = Board.get(low); if (!e || !e.seenAt) return Date.now();
    return e.seenAt + cfg.fightScanMs;
  }
  function baseCheck(low) {
    const iv = intervalAt(low), def = Roster.get(low);
    if (!Number.isFinite(iv) || !def || def.kind !== 'wave') return iv;
    const e = Board.get(low), now = Date.now();
    if (e && e.seenAt && !e.alive && e.nextTs && spawnAtMs(e) + 120000 > now) return Math.max(e.seenAt + 5000, Math.min(spawnAtMs(e) - cfg.spawnLeadMs, iv));
    return iv;
  }
  function nextCheck(low) {
    const t = baseCheck(low);
    if (!Number.isFinite(t) || !isWaveLow(low)) return t;
    const loc = bossLoc(low), r = loc ? retryAt.get(pageKey(loc)) : 0;
    return r ? Math.max(t, r) : t;
  }
  const dueLows = (force) => cfg.targets.filter((l) => force || nextCheck(l) <= Date.now());
  const anyDue = () => dueLows(false).length > 0;
  const nextDueIn = () => { let m = Infinity; for (const l of cfg.targets) m = Math.min(m, nextCheck(l)); return Math.max(0, m - Date.now()); };
  async function scanNow(force) {
    let due = dueLows(force); const pages = new Map(), dd = [], t0 = Date.now();
    // When the "Scan every" interval runs out for a wave, read EVERYTHING selected in one ordered pass, exactly like the Refresh button. Each page
    // used to keep its own timer from the moment IT was read (the pages are read ~0.5 s apart), so five minutes later they fell due one or two at
    // a time and the loop (it wakes every <= 5 s) scanned whichever few had just come due: a never-ending trickle of 1-page scans instead of one
    // full pass per interval. A respawn-lead check (a boss about to spawn) still reads only that boss's page. A page that just failed is retried
    // on its own after RETRY_MS: it must not start a full pass every time its retry comes round.
    if (!force && due.some((l) => isWaveLow(l) && intervalAt(l) <= t0 && !inBackoff(l) && !failing(l))) due = cfg.targets.filter((l) => Number.isFinite(intervalAt(l)) && !inBackoff(l));
    for (const low of due) {
      const def = Roster.get(low); if (!def) continue;
      if (def.kind !== 'wave') { dd.push(low); continue; }
      const loc = bossLoc(low);
      if (!loc) { if (!warned.has(low)) { warned.add(low); log(`⚠️ ${esc(bossName(low))}: no gate/wave known — set it in Bosses`, 'warn'); } continue; }
      pages.set(`${loc.gate}/${loc.wave}`, loc);
    }
    const total = pages.size + dd.length; let n = 0;
    let failed = 0;
    try {
      for (const loc of pages.values()) {
        if (!Run.active()) return; Work.set('scan', `Scanning Gate ${loc.gate} · Wave ${loc.wave}`, n++, total);
        try { let ok = await page(loc.gate, loc.wave); if (ok === null) ok = await page(loc.gate, loc.wave); if (ok) retryAt.delete(pageKey(loc)); else { failed++; retryAt.set(pageKey(loc), Date.now() + RETRY_MS); } } catch (e) { failed++; retryAt.set(pageKey(loc), Date.now() + RETRY_MS); Diag.skip('wave-scan-error', `${loc.gate}/${loc.wave} ${e.message}`); log(`⚠️ Gate ${loc.gate} · Wave ${loc.wave} could not be read: ${esc(e.message)}`, 'warn'); }
        await sleep(150);
      }
      if (dd.length) { try { await Dungeons.refresh(dd, (label) => Work.set('scan', label, n++, total)); } catch (e) { failed++; Diag.skip('dungeon-scan-error', e.message); log(`⚠️ dungeon scan failed: ${esc(e.message)}`, 'warn'); } }
    } finally { Work.clear('scan'); }
    if (failed && !force) log(`⚠️ scan: ${failed} of ${total} place${total === 1 ? '' : 's'} could not be read — they are tried again on the next pass`, 'warn');
    if (force && total) { const up = due.filter((l) => (Board.get(l) || {}).alive === true).length; log(`🔎 scan done · ${up} of ${due.length} boss${due.length === 1 ? '' : 'es'} up · ${((Date.now() - t0) / 1000).toFixed(1)}s${failed ? ` · ⚠️ ${failed} could not be read (tried again next pass)` : ''}`, failed ? 'warn' : 'info'); }
  }
  const run = (force) => Lane.run(() => scanNow(force));
  // just this boss's own page (its wave page, or its dungeon): after a phase duel only that boss changed, not the other waves
  const one = (low) => Lane.run(async () => {
    const def = Roster.get(low); if (!def) return;
    try {
      if (def.kind !== 'wave') { Work.set('scan', `Checking ${bossName(low)}`, 0, 1); await Dungeons.refresh([low], () => {}); return; }
      const loc = bossLoc(low); if (!loc) return;
      Work.set('scan', `Checking Gate ${loc.gate} · Wave ${loc.wave}`, 0, 1); await page(loc.gate, loc.wave);
    } finally { Work.clear('scan'); }
  });
  return { page, run, one, anyDue, nextDueIn, nextCheck, cardAlive, cardId };
})();

/* ---- auto-farm coordination (crash-safe: the flag is written BEFORE pausing, and recovered on boot) --------------- */
const AF = (() => {
  const raw = (url, body) => { const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000); return fetch(url + (body ? '' : '?_=' + Date.now()), body ? { method: 'POST', credentials: 'include', signal: ctl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }, body } : { credentials: 'include', signal: ctl.signal }).then((r) => r.json()).catch(() => null).finally(() => clearTimeout(timer)); };
  const set = async (en) => { const j = await Act.run(() => raw('/auto_farm_actions.php', `action=toggle&enabled=${en ? 1 : 0}`)); return !!(j && j.ok); };
  const paused = () => !!(stateStore.get() || {}).afPaused;
  let casting = 0;                                                      // > 0 while a skill quest is casting: the boss loop must not switch the player's server Auto-Farm back on between two casts
  const castHold = (on) => { casting = Math.max(0, casting + (on ? 1 : -1)); };
  const clearPaused = () => { if (paused()) stateStore.update((s) => { s.afPaused = 0; }); };
  // Called only when damage.php / the join said "auto farm is on": the site's own reply is the check, so there is no status request per swing
  // (or per fighting stretch). true = it is off now; false = it could not be turned off (or you disabled "Pause server auto-farm").
  async function pauseIfNeeded() {
    if (!cfg.autoFarmControl || (Farm.busy() && !Farm.manual())) return false;              // a task's own auto-farm run is never paused by the boss engine
    const was = paused();
    if (!was) stateStore.update((s) => { s.afPaused = Date.now(); });       // flag first: a crash between the two steps still gets it resumed on reload
    if (await set(false)) { log('🛑 paused server Auto-Farm', 'info'); return true; }
    if (!was) stateStore.update((s) => { s.afPaused = 0; });
    return false;
  }
  async function resumeIfWePaused(why) {
    if (!paused() || Farm.busy() || casting > 0) return;                 // (Farm puts your set-up back itself when its run is over)
    if (await set(true)) { stateStore.update((s) => { s.afPaused = 0; }); log(`▶️ resumed server Auto-Farm${why ? ' (' + why + ')' : ''}`, 'info'); }
  }
  function recover() { if (paused() && !Run.wanted()) resumeIfWePaused('recovered after reload').catch(() => {}); }
  return { pauseIfNeeded, resumeIfWePaused, recover, paused, clearPaused, castHold };
})();

/* ---- potions: Core.potions coordinates stamina / HP / any item across tabs and scripts ---------------------------- */
const Potions = (() => {
  const MP_PER = { S: 20, M: 40, L: 60, XL: 100 };
  const NAMES = { S: ['Mana Potion S', 'Mana Potion', 'Small Mana Potion'], M: ['Mana Potion M', 'Medium Mana Potion'], L: ['Mana Potion L', 'Large Mana Potion', 'Full Mana Potion'], XL: ['Mana Potion XL'] };
  let manaName = '', outUntil = 0, refilling = false, warnedAt = 0;
  const warn = (m) => { if (Date.now() - warnedAt > 30000) { warnedAt = Date.now(); log(m, 'warn'); } };
  async function resolveMana() {
    if (manaName) return manaName;
    for (const n of NAMES[cfg.mana.type] || NAMES.S) { const f = await Core.potions.find(n).catch(() => null); if (f) { manaName = n; return n; } }
    return '';
  }
  async function refillMana(why, minMp) {
    if (!cfg.mana.enabled || refilling || Date.now() < outUntil) return false;
    if (!Me.mpKnown) await Me.refresh(0);
    if (!Me.mpKnown) return false;
    let target = Math.max(cfg.mana.threshold + 1, minMp || 0); if (Me.maxMp > 0) target = Math.min(target, Me.maxMp);
    if (Me.mp >= target) return false;
    refilling = true;
    try {
      const name = await resolveMana();
      if (!name) { outUntil = Date.now() + 60000; warn('⚠️ no Mana Potion found in sidebar/inventory'); return false; }
      const need = Math.max(1, Math.ceil((target - Me.mp) / (MP_PER[cfg.mana.type] || 20))), before = Me.mp; let used = 0;
      for (let i = 0; i < need; i++) {
        const r = await Core.potions.use(name, { force: true });
        if (!r.ok) { if (r.reason === 'none-available') { outUntil = Date.now() + 60000; log(`🛑 out of ${esc(name)} — pausing refills 60s`, 'warn'); } break; }
        used++; await sleep(300);
      }
      Me.statsAt = 0; await Me.refresh(0);
      if (used) { stats.mpRefills += used; log(`💧 ${esc(name)} ×${used} (${why || 'auto'}) · MP ${before} → ${Me.mp}/${Me.maxMp}`, 'info'); }
      return used > 0;
    } finally { refilling = false; }
  }
  let saveWarn = 0;
  // A graveyard clear-out holds the stamina potions (they would be drunk just before the loot levels you up and refills the bar). The hold lives on a
  // heartbeat in the shared state: if the page is reloaded mid-run nothing renews it, and it lapses by itself after HOLD_MS. No startup cleanup needed.
  const HOLD_MS = 120000;
  const held = () => { const t = Number((stateStore.get() || {}).gyHold) || 0; return t > 0 && Date.now() - t < HOLD_MS; };
  const hold = (on) => { stateStore.update((s) => { s.gyHold = on ? Date.now() : 0; }); };
  function canUseStam() {
    if (held()) { if (Date.now() - saveWarn > 30000) { saveWarn = Date.now(); log('⏸️ stamina potions on hold — the graveyard is being cleared', 'info'); } return false; }
    const t = cfg.stam.save.thresholdPct;
    if (!(t > 0 && t < 100)) return true;                                  // 100 (or nothing) = never save
    const pct = Me.expPct(); if (pct == null) return true;
    if (pct >= t) { if (Date.now() - saveWarn > 30000) { saveWarn = Date.now(); log(`⏸️ stamina potions paused — EXP ${pct.toFixed(1)}% ≥ save threshold`, 'info'); } return false; }
    return true;
  }
  async function refillStamina() {
    const c = cfg.stam; if (!c.enabled || !canUseStam()) return false;
    try { if (await Loot.levelUpFirst()) return true; } catch (e) { log('⚠️ level-up loot: ' + esc(e.message), 'warn'); }   // old corpses first: a level-up refills the bar for free, so no potion is spent
    const r = await Core.potions.stamina({ item: c.item });
    if (r.ok) {
      try { await syncMe(); } catch (_) { /* */ }
      stats.stamA++; log(`🧪 ${esc(c.item)} ${r.used ? 'used' : 'covered by another script'} · stamina ${Me.stam()}/${Me.maxStam()}`, 'info'); return true;
    }
    if (r.reason === 'none-available') warn(`⚠️ no ${esc(c.item)} left`);
    return false;
  }
  async function heal(why) {
    if (!cfg.hp.enabled) return false;
    const r = await Core.potions.hp();
    if (!r.ok) { warn('⚠️ HP potion failed: ' + (r.reason || r.message || '')); return false; }
    stats.hpUses++; Me.hp = Me.maxHp; Me.statsAt = 0; log(`💊 HP potion${why ? ' — ' + why : ''}`, 'ok'); return true;
  }
  const hpTrip = () => cfg.hp.enabled && Me.hp > 0 && Me.maxHp > 1 && cfg.hp.thresholdPct > 0 && Me.hp <= Math.ceil(Me.maxHp * cfg.hp.thresholdPct / 100);
  return { refillMana, refillStamina, heal, hpTrip, held, hold };
})();
const stats = { hits: 0, dmg: 0, cycles: 0, stamA: 0, stamB: 0, hpUses: 0, mpRefills: 0, started: Date.now() };

/* ---- class detection ---------------------------------------------------------------------------------------------- */
async function detectClass() {
  try {
    const doc = parseHtml(await netText('/classes.php', { ttl: 600000 }));
    const t = ((doc.querySelector('.section-classes-pill') || {}).textContent || '').toLowerCase();
    const c = ['warrior', 'cleric', 'hunter', 'mage'].find((k) => t.includes(k));
    if (c && cfg.detectedClass !== c) { cfg.detectedClass = c; saveCfg(); log(`🧙 class detected: ${c}`, 'info'); }
  } catch (e) { log('⚠️ class detection failed: ' + e.message, 'warn'); }
}
const effectiveClass = () => { const o = (cfg.classOverride || 'auto').toLowerCase(); if (o !== 'auto' && CLASS_SKILLS[o]) return o; return CLASS_SKILLS[cfg.detectedClass] ? cfg.detectedClass : null; };

/* ---- build kit: crystals and sigils follow the build ----------------------------------------------------------------
 * The Build Engine chooses gear + pets (+ links). Crystals sit on a piece of gear and sigils on a pet, so once the engine has moved to
 * other gear / pets they would be on the wrong piece or the wrong pet. This part does the two follow-up jobs on its own (it reads the
 * pages itself, no other addon is needed):
 *   crystals.best()          Crystal Presets' "Auto-assign Best", ported: every activated crystal is a candidate, the best attack and
 *                            defense crystals go on the gear that is equipped NOW
 *   sigils.carry(teamBefore) the sigils the old pets wore go to the pets that took their place (same main slot / same link level)
 * and the way back, so a restore never puts anything "on any free piece":
 *   crystals.restore(snap)   every crystal goes back on the equipment SLOT it was on (Weapon, Ring 2, ...). Crystals follow the slot, not the item in it, so this does not depend on which gear is on
 *   sigils.undo(moves)       every sigil that was moved goes back to the pet it came from, in reverse order
 * The pure parts (choosing, diffing, planning) sit between KIT-BEGIN and KIT-END: tests/kit.test.js loads them as they are.
 */
/* KIT-BEGIN */
const Kit = (() => {
  const SLOTS = ['attack', 'defense', 'elemental'];
  const numIn = (s) => { const m = /(\d[\d,]*)/.exec(String(s == null ? '' : s)); return m ? parseInt(m[1].replace(/,/g, ''), 10) || 0 : 0; };
  // a crystal's effect from its info panel: Attack / Defense value, anything else is "other"
  function effectOf(infoHtml) {
    const s = String(infoHtml || '');
    const a = /<span>\s*Attack\s*<\/span>\s*<strong>\s*([\d,]+)\s*<\/strong>/i.exec(s); if (a) return { type: 'attack', value: numIn(a[1]) };
    const d = /<span>\s*Defense\s*<\/span>\s*<strong>\s*([\d,]+)\s*<\/strong>/i.exec(s); if (d) return { type: 'defense', value: numIn(d[1]) };
    return { type: 'other', value: 0 };
  }
  // layout: { cardKey: [crystalId] }. cards: [{ key, slotCount, crystalIds }] (page order). catalog: { id: { type, value, level } }.
  // The same algorithm as Crystal Presets' Auto-assign Best with every equipped card selected: card by card the best attack crystal, the
  // best defense crystal, then the best remaining type that is not on that card yet. Equal crystals keep the one already worn (then the
  // lower id), so asking twice gives the same answer and nothing is moved for nothing.
  function bestLayout(cards, catalog) {
    const worn = new Set(); cards.forEach((c) => (c.crystalIds || []).forEach((id) => worn.add(String(id))));
    const all = Object.keys(catalog || {}).map((id) => ({ id: String(id), type: catalog[id].type || 'other', value: Number(catalog[id].value) || 0, level: Number(catalog[id].level) || 0 }));
    const byBest = (a, b) => (b.value - a.value) || (b.level - a.level) || ((worn.has(b.id) ? 1 : 0) - (worn.has(a.id) ? 1 : 0)) || (Number(a.id) - Number(b.id)) || (a.id < b.id ? -1 : 1);
    const pools = { attack: all.filter((c) => c.type === 'attack').sort(byBest), defense: all.filter((c) => c.type === 'defense').sort(byBest), other: all.filter((c) => c.type !== 'attack' && c.type !== 'defense').sort(byBest) };
    const layout = {};
    cards.forEach((card) => {
      const ids = [], used = new Set(), take = (t) => { const c = pools[t].shift(); if (!c) return false; ids.push(c.id); used.add(t); return true; };
      const cap = Math.max(0, card.slotCount | 0);
      if (cap > ids.length) take('attack'); if (cap > ids.length) take('defense');
      while (ids.length < cap) {
        const opts = ['attack', 'defense', 'other'].filter((t) => !used.has(t) && pools[t].length).map((t) => [t, pools[t][0]]).sort((x, y) => byBest(x[1], y[1]));
        if (!opts.length || !take(opts[0][0])) break;
      }
      layout[card.key] = ids;
    });
    return layout;
  }
  const layoutOf = (cards) => { const l = {}; cards.forEach((c) => { l[c.key] = (c.crystalIds || []).map(String); }); return l; };
  // current / wanted layouts -> what to take off and what to put on. A crystal that is in the right place is left alone.
  function layoutDiff(current, wanted) {
    const at = {}, want = {}, order = [];
    Object.keys(current || {}).forEach((k) => current[k].forEach((id) => { at[String(id)] = k; }));
    Object.keys(wanted || {}).forEach((k) => wanted[k].forEach((id) => { want[String(id)] = k; order.push([String(id), k]); }));
    return { unequip: Object.keys(at).filter((id) => want[id] !== at[id]), equip: order.filter(([id, k]) => at[id] !== k).map(([id, key]) => ({ id, key })) };
  }
  // Crystals sit on equipment SLOTS (card.key = 'slot:weapon', 'slot:ring-2', ...), not on the item in them. A layout saved before that is keyed by the gear's art (card.art):
  // it is matched to the slot that shows that art now. { layout (slot keys), unmapped (keys that matched no slot and had crystals), legacy (some key had to be matched by art) }
  function slotLayout(layout, cards) {
    const out = {}, unmapped = []; let legacy = false;
    Object.keys(layout || {}).forEach((k) => {
      const ids = (layout[k] || []).map(String);
      let c = cards.find((x) => x.key === k);
      if (!c) { c = cards.find((x) => x.art && x.art === k); if (c) legacy = true; }
      if (c && !(c.key in out)) out[c.key] = ids; else if (ids.length) unmapped.push(k);
    });
    return { layout: out, unmapped, legacy };
  }
  // restore: every slot gets what the snapshot says it had (nothing if it was not in it); a saved slot the page does not have is skipped
  function restoreWanted(snapLayout, cards) {
    const wanted = {}, skipped = [];
    cards.forEach((c) => { wanted[c.key] = ((snapLayout || {})[c.key] || []).map(String).slice(0, Math.max(0, c.slotCount | 0)); });
    Object.keys(snapLayout || {}).forEach((k) => { if (!cards.some((c) => c.key === k) && snapLayout[k].length) skipped.push(k); });
    return { wanted, skipped };
  }
  // sigils: team = { m: { '1': inv, '2': inv, '3': inv }, l: { '1': { '1': inv, '2': inv }, ... } } (PvE team: mains by slot, links by main slot and level).
  // The positions where a different pet now stands: [{ pos, from, to }]. A pet that stayed where it was is not touched.
  function positionChanges(before, after) {
    const out = [], get = (t, a, b) => { const x = t && t[a] && (b == null ? t[a] : t[a][b]); return x ? String(x) : ''; };
    ['1', '2', '3'].forEach((s) => {
      const f = get(before, 'm', s), t = get(after, 'm', s); if (f && t && f !== t) out.push({ pos: 'main ' + s, from: f, to: t });
      ['1', '2'].forEach((lv) => { const lf = before && before.l && before.l[s] ? String(before.l[s][lv] || '') : '', lt = after && after.l && after.l[s] ? String(after.l[s][lv] || '') : ''; if (lf && lt && lf !== lt) out.push({ pos: 'link ' + lv + ' of main ' + s, from: lf, to: lt }); });
    });
    return out;
  }
  return { SLOTS, effectOf, bestLayout, layoutOf, layoutDiff, slotLayout, restoreWanted, positionChanges };
})();
/* KIT-END */

const BuildKit = (() => {
  const CBUILD = 'pve', CRYSTALS = '/power_crystals.php?build=' + CBUILD, teamUrl = (t) => '/pets.php?team=' + t;
  const GAP = 120;                                                   // ms between two writes: the game answers each with a full page
  const getText = async (url) => {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ac ? setTimeout(() => ac.abort(), 20000) : 0;
    try { const r = await window.fetch(url, { credentials: 'include', cache: 'no-store', signal: ac ? ac.signal : undefined }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
    finally { if (timer) clearTimeout(timer); }
  };
  const getJson = async (url) => { const j = Core.parseJson(await getText(url)); if (!j) throw new Error('not JSON: ' + url); return j; };
  const postUrl = async (url, fields, accept) => {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ac ? setTimeout(() => ac.abort(), 20000) : 0;
    try {
      const r = await window.fetch(url, { method: 'POST', credentials: 'include', headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, accept ? { Accept: accept } : {}), body: new URLSearchParams(fields).toString(), signal: ac ? ac.signal : undefined });
      return { ok: r.ok, status: r.status, text: await r.text() };
    } catch (e) { return { ok: false, status: 0, text: String((e && e.message) || e) }; } finally { if (timer) clearTimeout(timer); }
  };
  const heading = (doc, text) => Array.from(doc.querySelectorAll('.panel')).find((p) => { const h2 = p.querySelector('.panel-head h2'); return h2 && h2.textContent.trim().toLowerCase().startsWith(text.toLowerCase()); }) || null;   // (the panel is \"Equipment slots\" now)

  /* ---------------------------------------------- crystals ---------------------------------------------- */
  function readCrystals(doc) {
    if (Guard.pageState(doc) !== 'ok') throw new Error('crystals page: ' + Guard.pageState(doc));
    const intentEl = doc.querySelector('input[name="crystal_intent"]'), catalog = {}, cards = [], seen = {};
    const cp = heading(doc, 'Activated Crystals');
    if (cp) cp.querySelectorAll('.crystal-card').forEach((card) => {
      const imgBtn = card.querySelector('button.crystal-image'), up = card.querySelector('[onclick^="openUpgradeModal"]'); if (!imgBtn || !up) return;
      const m = /openUpgradeModal\('(?:level|star)'\s*,\s*(\d+)\)/.exec(up.getAttribute('onclick') || ''); if (!m) return;
      const eff = Kit.effectOf(imgBtn.getAttribute('data-info') || ''), lv = card.querySelector('.level-line span:first-child');
      const cimg = card.querySelector('img'), cnm = card.querySelector('.crystal-name, .crystal-title, .name, .title, h3, h4, strong'), onm = /openInfoFromData\(this,\s*'([^']*)'\)/.exec(imgBtn.getAttribute('onclick') || '');   // the page puts the name only in the info button's onclick
      catalog[m[1]] = { type: eff.type, value: eff.value, level: lv ? parseInt(String(lv.textContent).replace(/\D/g, ''), 10) || 0 : 0, name: String((onm && onm[1]) || (cnm && cnm.textContent) || (cimg && (cimg.getAttribute('alt') || cimg.getAttribute('title'))) || '').trim().slice(0, 40) };
    });
    const ep = heading(doc, 'Equipment'), usedKeys = {};
    if (ep) ep.querySelectorAll('.equipment-card').forEach((card) => {
      const img = card.querySelector('.art-frame img'), src = img ? (img.getAttribute('src') || '') : '';
      const slots = Array.from(card.querySelectorAll('.slot-row .slot-btn'));
      // A card is an equipment SLOT: its heading (\"Weapon\", \"Ring 2\", ...) is its identity, the same one Crystal Presets uses. The item in it is not: gear can be swapped
      // and the crystals stay. The art is kept only as `art` (the old key), to read layouts saved before this and as the fallback when a card has no heading.
      const info = Array.from(card.children).find((c) => !c.classList.contains('equip-left'));
      let slotName = ((info && info.querySelector('strong')) || {}).textContent || '';
      if (!slotName.trim()) { const al = slots.map((b) => b.getAttribute('aria-label') || '').find((a) => / position \d/i.test(a)); if (al) slotName = al.replace(/ position \d.*$/i, ''); }
      slotName = slotName.trim();
      const slug = slotName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (!src && !slug) return;
      let art = ''; if (src) { seen[src] = (seen[src] || 0) + 1; art = seen[src] > 1 ? src + '#' + seen[src] : src; }   // two pieces with the same art: told apart by their order on the page
      let key = slug ? 'slot:' + slug : art; usedKeys[key] = (usedKeys[key] || 0) + 1; if (usedKeys[key] > 1) key += '#' + usedKeys[key];
      const ids = [], open = []; let inv = null;
      slots.forEach((btn, i) => {                                    // four positions per slot; the gear powers them from left to right (the others are \"standby\")
        const oc = btn.getAttribute('onclick') || '';
        if (btn.classList.contains('filled')) { const u = /openConfirmUnequip\((\d+)\)/.exec(oc); if (u) ids.push(u[1]); }
        else { const p = /openPickerModal\((\d+)(?:\s*,\s*(\d+))?\)/.exec(oc); if (p) { if (inv == null) inv = p[1]; open.push({ pos: p[2] ? parseInt(p[2], 10) : i + 1, powered: !btn.classList.contains('standby') }); } }
      });
      const powered = slots.filter((b) => !b.classList.contains('standby')).length || slots.length;
      const gnm = card.querySelector('.equipment-name, .item-name, .eq-name, .name, .title, h3, h4, strong'), glabel = slotName || String((img && (img.getAttribute('alt') || img.getAttribute('title'))) || (gnm && gnm.textContent) || '').trim().slice(0, 40);
      cards.push({ key, art, label: /\.(webp|png|jpe?g|gif)$/i.test(glabel) ? '' : glabel, slotCount: powered, crystalIds: ids, equipmentInvId: inv, openSlots: open });   // slotCount: the positions the gear powers (a crystal on a dormant one does nothing)
    });
    return { intent: intentEl ? intentEl.value : '', catalog, cards };
  }
  const loadCrystals = async () => readCrystals(parseHtml(await getText(CRYSTALS)));
  async function crystalAct(st, fields) {
    const r = await postUrl(CRYSTALS, Object.assign({ crystal_intent: st.intent, crystal_build: CBUILD }, fields));
    if (!r.ok) return { ok: false, error: 'HTTP ' + (r.status || '?') };
    const doc = parseHtml(r.text); if (!doc.querySelector('.page-wrap')) return { ok: false, error: 'unexpected reply' };
    const flash = doc.querySelector('.page-wrap .flash');
    if (flash && flash.classList.contains('err')) return { ok: false, error: flash.textContent.trim() || 'rejected' };
    try { return { ok: true, st: readCrystals(doc) }; } catch (e) { return { ok: false, error: e.message }; }
  }
  // takes the unequips first, then the equips (a crystal cannot go on while it is still linked); one retry for a crystal that is still linked
  // to gear that is not on. Never throws.
  async function runDiff(st, diff, tail, verifyWanted) {                  // tail: crystals to take off once the rest is done (the ones the snapshot had free)
    let moves = 0; const notes = [];
    const label = (key) => { const i = st.cards.findIndex((x) => x.key === key), c = st.cards[i]; return (c && c.label) || 'slot ' + (i + 1); };
    const nm = (id) => { const c = st.catalog[String(id)]; return c ? (c.name || (typeof c.type === 'string' && c.type ? c.type.charAt(0).toUpperCase() + c.type.slice(1) + ' crystal' : 'crystal')) + (c.level ? ' Lv' + c.level : '') : 'crystal #' + id; };
    const layout = () => Kit.layoutOf(st.cards || []);
    const worn = (id) => Object.values(layout()).some((ids) => (ids || []).map(String).includes(String(id)));
    const onSlot = (id, key) => ((layout()[key] || []).map(String)).includes(String(id));
    const refresh = async () => { try { st = await loadCrystals(); return true; } catch (_) { return false; } };
    const plan = [...diff.unequip.map((id) => 'Take off ' + nm(id)), ...diff.equip.map((m) => 'Put ' + nm(m.id) + ' on ' + label(m.key)), ...(tail || []).map((id) => 'Take off ' + nm(id))];
    const base = Prog.sub('Crystals', plan); let k = 0; const tick = () => { if (base >= 0) Prog.go(base + k); k++; };
    for (const id of diff.unequip) {
      if (!worn(id)) continue;                                      // an earlier interrupted attempt already took it off
      tick();
      const r = await crystalAct(st, { action: 'unequip_crystal', crystal_id: String(id) });
      if (r.ok) { st = r.st; moves++; await sleep(GAP); continue; }
      if (await refresh() && !worn(id)) continue;                   // the server may have committed the write before a stale/error reply
      return { ok: false, moves, message: `could not take crystal #${id} off: ${r.error}`, notes, st };
    }
    for (const m of diff.equip) {
      if (onSlot(m.id, m.key)) continue;                            // idempotent when a previous attempt already placed it
      tick();
      const put = async () => {
        const c = st.cards.find((x) => x.key === m.key), op = c && c.equipmentInvId ? (c.openSlots || []).find((x) => x.powered) || (c.openSlots || [])[0] : null;
        if (!op) return { ok: false, error: 'no open slot on ' + label(m.key) };
        return crystalAct(st, { action: 'equip_crystal', crystal_id: String(m.id), slot_id: String(c.equipmentInvId), position_no: String(op.pos) });
      };
      let r = await put();
      if (!r.ok) {
        if (await refresh() && onSlot(m.id, m.key)) continue;
        // A crystal can still be linked to an item which is no longer equipped. Free it once, then retry.
        if (worn(m.id)) {
          const u = await crystalAct(st, { action: 'unequip_crystal', crystal_id: String(m.id) });
          if (u.ok) st = u.st; else await refresh();
        }
        if (!onSlot(m.id, m.key)) r = await put();
        if (!r.ok && await refresh() && onSlot(m.id, m.key)) continue;
      }
      if (!r.ok) { notes.push(`crystal #${m.id}: ${r.error}`); continue; }
      st = r.st; moves++; await sleep(GAP);
      if (!onSlot(m.id, m.key) && !(await refresh() && onSlot(m.id, m.key))) notes.push(`crystal #${m.id}: placement could not be verified on ${label(m.key)}`);
    }
    for (const id of (tail || [])) {
      if (!worn(id)) continue;
      tick();
      const u = await crystalAct(st, { action: 'unequip_crystal', crystal_id: String(id) });
      if (u.ok) { st = u.st; moves++; await sleep(GAP); }
      else if (!(await refresh()) || worn(id)) notes.push(`could not free previously unused crystal #${id}: ${u.error}`);
    }
    if (verifyWanted) {
      const actual = layout();
      for (const key of Object.keys(verifyWanted)) {
        const a = (actual[key] || []).map(String).slice().sort(), w = (verifyWanted[key] || []).map(String).slice().sort();
        if (JSON.stringify(a) !== JSON.stringify(w)) notes.push(`${label(key)}: crystal layout did not match the saved build`);
      }
    }
    return { ok: !notes.length, moves, message: notes.length ? notes.join('; ') : '', notes, st };
  }
  const crystals = {
    ready: () => true,
    async snapshot() {
      const st = await loadCrystals(), layout = Kit.layoutOf(st.cards), worn = new Set([].concat(...Object.values(layout)));
      return { at: Date.now(), layout, free: Object.keys(st.catalog).filter((id) => !worn.has(id)), labels: Object.fromEntries(st.cards.map((c) => [c.key, c.label])) };   // free: not worn at that time
    },
    // the crystals on the gear that is on right now ({ gearKey: [crystalId] }), or null when the page could not be read
    async current() { try { return Kit.layoutOf((await loadCrystals()).cards); } catch (_) { return null; } },
    // a layout remembered before crystals were keyed by slot, as slot keys (what is on the page now); one that is already by slot comes back as it is
    async toSlots(layout) { try { return layout ? Kit.slotLayout(layout, (await loadCrystals()).cards).layout : layout; } catch (_) { return null; } },
    async best() {
      try {
        const st = await loadCrystals(), cards = st.cards.filter((c) => c.slotCount > 0);
        if (!cards.length) return { ok: true, changed: false, moves: 0, message: 'no equipped gear has crystal slots' };
        if (!Object.keys(st.catalog).length) return { ok: true, changed: false, moves: 0, message: 'no activated crystals' };
        const best = Kit.bestLayout(cards, st.catalog), diff = Kit.layoutDiff(Kit.layoutOf(st.cards), best);
        if (!diff.unequip.length && !diff.equip.length) return { ok: true, changed: false, moves: 0, message: 'already the best', layout: Kit.layoutOf(st.cards) };
        const r = await runDiff(st, diff, [], best), layout = r.st ? Kit.layoutOf(r.st.cards) : null; delete r.st; return Object.assign({ changed: r.moves > 0, placed: diff.equip.map((m) => m.id), layout }, r);   // placed: so a restore can free the ones that were free before
      } catch (e) { return { ok: false, changed: false, moves: 0, message: (e && e.message) || String(e) }; }
    },
    // snap = snapshot(). placed = what best() put on (ids): those that were free at the time are freed again, also when they sit on gear that
    // is not on any more (the equipment page cannot show those, so they are asked for by id; a refusal is ignored).
    async restore(snap, extra) {
      try {
        if (!snap || !snap.layout) return { ok: false, moves: 0, message: 'nothing to restore' };
        let st = await loadCrystals();
        const m = Kit.slotLayout(snap.layout, st.cards);                                   // a snapshot saved before slots was keyed by the gear's art: matched to the slot that shows it
        const { wanted, skipped } = Kit.restoreWanted(m.layout, st.cards);
        // A legacy snapshot that could not be matched fully says nothing about the slots it did not match: those are left exactly as they are (never emptied).
        if (m.legacy && m.unmapped.length) st.cards.forEach((c) => { if (!(c.key in m.layout)) wanted[c.key] = (c.crystalIds || []).map(String); });
        const overflow = Object.keys(m.layout).filter((k) => { const c = st.cards.find((x) => x.key === k); return c && (m.layout[k] || []).length > Math.max(0, c.slotCount | 0); });
        const diff = Kit.layoutDiff(Kit.layoutOf(st.cards), wanted), gone = skipped.concat(m.unmapped, overflow).map((k) => (snap.labels && snap.labels[k]) || k);
        const free = new Set((snap.free || []).map(String)), keep = new Set([].concat(...Object.values(wanted)).map(String));
        const tail = ((extra && extra.placed) || []).map(String).filter((id) => free.has(id) && !keep.has(id));
        let r = await runDiff(st, diff, tail, wanted);
        if (gone.length) r.message = (r.message ? r.message + '; ' : '') + `${gone.join(', ')}: no matching equipment slot or capacity; saved crystals were left`;
        r.ok = !!r.ok && gone.length === 0;
        r.skipped = gone; r.layout = r.st ? Kit.layoutOf(r.st.cards) : null; delete r.st; return r;
      } catch (e) { return { ok: false, moves: 0, message: (e && e.message) || String(e) }; }
    },
  };

  /* ---------------------------------------------- sigils ---------------------------------------------- */
  let csrf = '';
  const readCsrf = async () => { try { const m = /const\s+PET_SIGIL_CSRF\s*=\s*"([^"]*)"/.exec(await getText('/pets.php')); if (m) csrf = m[1]; } catch (_) { /* the ajax reply carries one too */ } return csrf; };
  async function sigilInfo(inv, slot) {
    const j = await getJson(`/pet_sigils_ajax.php?pet_inv_id=${encodeURIComponent(inv)}&slot_type=${encodeURIComponent(slot)}`);
    if (j.status !== 'success') throw new Error(j.message || 'could not read the sigils');
    if (j.csrf) csrf = j.csrf;
    const mk = (o) => ({ itemId: String(o.item_id), name: o.name || ('Sigil #' + o.item_id), available: Number(o.available || 0) });
    return { current: j.current ? mk(j.current) : null, options: (j.options || []).map(mk) };
  }
  async function sigilAct(inv, slot, itemId, retried) {
    if (!csrf) await readCsrf();
    const f = { action: itemId ? 'equip' : 'remove', pet_inv_id: String(inv), slot_type: slot, csrf_token: csrf || '' }; if (itemId) f.item_id = String(itemId);
    const r = await postUrl('/pet_sigil_action.php', f, 'application/json'), j = Core.parseJson(r.text);
    if (!j || j.status !== 'success') {
      const msg = (j && j.message) || 'sigil update failed';
      if (!retried && /security token expired/i.test(msg) && (await readCsrf())) return sigilAct(inv, slot, itemId, true);
      throw new Error(msg);
    }
    await sleep(GAP); return j;
  }
  // Which sigil every pet wears, read off the pets pages (each of the three teams lists every pet card): wear = { 'invId|slot': 'Sigil name' }, names = { invId: pet name },
  // seen = the pets that were read. A page that does not load is not an empty page: its pets are simply not in `seen`, so nothing is concluded about them.
  async function readWear() {
    const wear = {}, names = {}, seen = new Set(); let pages = 0;
    for (const t of ['attack', 'pvp_attack', 'defense']) {
      let doc; try { doc = parseHtml(await getText(teamUrl(t))); if (Guard.pageState(doc) !== 'ok') continue; } catch (_) { continue; }
      pages++;
      doc.querySelectorAll('.pet-card[data-pet-inv-id]').forEach((card) => {
        const inv = String(card.getAttribute('data-pet-inv-id')), im = card.querySelector('.pet-img-wrap img');
        if (im && im.getAttribute('alt') && !names[inv]) names[inv] = im.getAttribute('alt').trim();
        if (seen.has(inv)) return; seen.add(inv);
        card.querySelectorAll('.pet-sigil-slot.filled').forEach((el) => {
          const slot = Kit.SLOTS.find((x) => el.classList.contains(x)), b = el.querySelector('.pet-sigil-copy b');
          if (slot && b && b.textContent.trim()) wear[inv + '|' + slot] = b.textContent.trim();
        });
      });
    }
    return { wear, names, seen, pages };
  }
  // the PvE team now: mains by slot and, for each main, its Link 1 / Link 2 pets
  async function readTeam() {
    const doc = parseHtml(await getText(teamUrl('attack'))); if (Guard.pageState(doc) !== 'ok') throw new Error('pets page: ' + Guard.pageState(doc));
    const sec = Array.from(doc.querySelectorAll('.section')).find((s) => ((s.querySelector('.section-title') || {}).textContent || '').trim() === 'PvE Attack Team');
    const team = { m: {}, l: {}, n: {} };                             // n: pet name by inventory id (for the step names)
    if (sec) sec.querySelectorAll('.pet-card[data-pet-inv-id]').forEach((card) => {
      const b = Array.from(card.querySelectorAll('button')).find((x) => /unequipPet\s*\(\s*\d+\s*\)/.test(x.getAttribute('onclick') || '')), m = b && /unequipPet\s*\(\s*(\d+)\s*\)/.exec(b.getAttribute('onclick') || '');
      if (m) { const inv = card.getAttribute('data-pet-inv-id'), im = card.querySelector('.pet-img-wrap img'); team.m[m[1]] = inv; if (im && im.getAttribute('alt')) team.n[inv] = im.getAttribute('alt').trim(); }
    });
    for (const s of Object.keys(team.m)) {
      try {
        const j = await getJson('/pet_links_ajax.php?pet_inv_id=' + encodeURIComponent(team.m[s])); team.l[s] = {};
        if (j.status === 'success') (j.links || []).forEach((x) => { const id = x.inv_id != null ? x.inv_id : (x.link_pet_id != null ? x.link_pet_id : x.pet_inv_id); if (id != null && (x.link_level === 1 || x.link_level === 2)) { team.l[s][x.link_level] = String(id); const nx = x.name || x.pet_name || x.pet_title; if (nx) team.n[String(id)] = String(nx).trim(); } });
      } catch (_) { /* this main's links stay unknown: no carry for them */ }
    }
    return team;
  }
  const sigils = {
    ready: () => true,
    team: readTeam,
    wear: readWear,
    // A saved Pet Preset that is applied for a boss moves sigils as well (it forces each sigil it wants onto its pets, off whichever pet wears it), and carry() knows nothing about
    // that. before = await sigils.wear() taken before the apply. Every pet + slot whose sigil is different now becomes one journal entry (all with one batch id), so a restore puts
    // every one of them back where it was, whoever wore it. Never throws.
    async noteChanges(before, onUndo) {
      const notes = [], undo = [];
      try {
        const after = await readWear(); if (!before || !before.seen || !after) return { ok: true, moved: 0, undo, message: '' };
        const changed = [];
        for (const inv of before.seen) {
          if (!after.seen.has(inv)) continue;                                // not read both times: nothing can be said about it
          for (const slot of Kit.SLOTS) { const b = before.wear[inv + '|' + slot] || null, a = after.wear[inv + '|' + slot] || null; if (b !== a) changed.push({ inv, slot, b, a }); }
        }
        if (!changed.length) return { ok: true, moved: 0, undo, message: '' };
        const batch = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        for (const c of changed) {
          const pn = after.names[c.inv] || before.names[c.inv] || '';
          try {
            const info = await sigilInfo(c.inv, c.slot), all = (info.current ? [info.current] : []).concat(info.options), idOf = (nm) => { const x = all.find((o) => o.name === nm); return x ? x.itemId : null; };
            const restore = c.b == null ? null : idOf(c.b), took = c.a == null ? null : idOf(c.a);
            if (c.b != null && restore == null) { notes.push(`${pn || c.inv} ${c.slot}: ${c.b} is not one of your sigils any more`); continue; }
            if (c.a != null && took == null) { notes.push(`${pn || c.inv} ${c.slot}: could not tell which sigil ${c.a} is`); continue; }
            const u = { pet: c.inv, slot: c.slot, restore, took, name: took ? c.a : '', petName: pn, batch };
            undo.push(u); try { if (typeof onUndo === 'function') onUndo(u); } catch (_) { /* journaling must not break the note */ }
          } catch (e) { notes.push(`${pn || c.inv} ${c.slot}: ${(e && e.message) || String(e)}`); }
        }
        return { ok: !notes.length, moved: undo.length, undo, message: notes.join('; ') };
      } catch (e) { return { ok: false, moved: undo.length, undo, message: (e && e.message) || String(e) }; }
    },
    // before = readTeam() taken before the engine changed the pets. Moves the sigils of every position whose pet changed. Never throws.
    async carry(before, onUndo) {
      const undo = [], notes = [];
      try {
        const after = await readTeam(), changes = Kit.positionChanges(before, after), pn = (inv) => (after.n && after.n[String(inv)]) || '';
        const base = Prog.sub('Sigils', changes.map((c) => 'Move sigils · ' + (pn(c.to) ? 'to ' + pn(c.to) + ' (' + c.pos + ')' : c.pos))); let k = 0;
        // What each position's OLD pet wears is read once, before anything moves. Reading it as the moves go would be wrong whenever pets trade places (two pets swapping, or a
        // cycle of three): the first move has already changed what the next position's old pet wears, so the second move would carry the first one's sigil back again.
        const olds = new Map();
        for (const c of changes) for (const slot of Kit.SLOTS) { const key = c.from + '|' + slot; if (olds.has(key)) continue; try { olds.set(key, await sigilInfo(c.from, slot)); } catch (e) { olds.set(key, { error: e }); } }
        // What each NEW pet is to end up wearing. A pet that is wanted to keep a sigil must never be the one that gives it up for another position.
        const need = new Map();
        for (const c of changes) for (const slot of Kit.SLOTS) { const o = olds.get(c.from + '|' + slot); if (o && !o.error && o.current) need.set(c.to + '|' + slot, o.current.itemId); }
        const donors = [...new Set(changes.map((c) => c.from))];
        for (const c of changes) {
          if (base >= 0) Prog.go(base + k); k++;
          for (const slot of Kit.SLOTS) {
            const old = olds.get(c.from + '|' + slot);
            if (!old || old.error) { notes.push(`${c.pos} ${slot}: ${(old && old.error && old.error.message) || 'could not read the sigils'}`); continue; }
            if (!old.current) continue;
            const want = old.current;
            if (base >= 0) Prog.text(base + k - 1, 'Move ' + want.name + ' (' + slot + ') · ' + (pn(c.to) ? 'to ' + pn(c.to) : c.pos));
            try {
              let now = await sigilInfo(c.to, slot);
              if (now.current && now.current.itemId === want.itemId) continue;
              let opt = now.options.find((o) => o.itemId === want.itemId);
              if (!opt) { notes.push(`${c.pos}: ${want.name} is not usable on the new pet`); continue; }
              const prev = now.current ? now.current.itemId : null;
              // Every copy is worn: an old pet gives its one up (this position's old pet first, then any other old pet wearing it), but only a pet that still wears it NOW (an earlier
              // move of this carry may already have taken it off or put another there) and that is not itself meant to keep it.
              let give = null;
              if (opt.available <= 0) {
                for (const d of [c.from].concat(donors.filter((x) => x !== c.from))) {
                  if (need.get(d + '|' + slot) === want.itemId) continue;
                  const src = await sigilInfo(d, slot);
                  if (src.current && src.current.itemId === want.itemId) { give = { pet: d, item: want.itemId }; break; }
                }
              }
              const u = { pet: c.to, slot, restore: prev, took: want.itemId, name: want.name, petName: pn(c.to), giveBack: give };
              // Persist the undo intent before the first mutation. An interruption between removing
              // the old sigil and equipping it on the new pet is therefore recoverable as well.
              undo.push(u); try { if (typeof onUndo === 'function') onUndo(u); } catch (_) { /* journaling must not break the carry */ }
              if (opt.available <= 0) {                              // every copy is worn: the old pet gives it up
                if (give) await sigilAct(give.pet, slot, null);
                now = await sigilInfo(c.to, slot); opt = now.options.find((o) => o.itemId === want.itemId);
                if (!opt || opt.available <= 0) { notes.push(`${c.pos}: no free ${want.name}`); continue; }
              }
              if (prev) await sigilAct(c.to, slot, null);
              await sigilAct(c.to, slot, want.itemId);
            } catch (e) { notes.push(`${c.pos} ${slot}: ${e.message}`); }
          }
        }
        return { ok: !notes.length, moved: undo.filter((u) => u.took).length, undo, message: notes.join('; ') };
      } catch (e) { return { ok: false, moved: undo.filter((u) => u.took).length, undo, message: (e && e.message) || String(e) }; }
    },
    // Undo the carry entries newest first. Repeating an undo is safe: an already restored sigil is treated as done,
    // and a different sigil is a newer user choice that is never replaced.
    async undo(moves) {
      const notes = [], released = [], remaining = []; let n = 0;
      const list = (moves || []).slice().reverse(), base = Prog.sub('Sigils', list.map((u) => (u.name ? 'Move ' + u.name + ' back' + (u.petName ? ' off ' + u.petName : '') + ' (' + u.slot + ')' : 'Put back ' + u.slot + ' sigil'))); let k = 0;
      // who wears a sigil now, for the message (one read of the pets pages, only when a copy is missing)
      let wearNow = null;
      async function whoWears(slot, name) {
        try {
          if (typeof readWear !== 'function' || !name) return '';
          wearNow = wearNow || await readWear();
          const hit = Object.keys(wearNow.wear).find((key) => key.slice(key.indexOf('|') + 1) === slot && wearNow.wear[key] === name);
          return hit ? (wearNow.names[hit.split('|')[0]] || ('pet #' + hit.split('|')[0])) : '';
        } catch (_) { return ''; }
      }
      async function restoreSlot(pet, slot, target, expectedFrom, from, holds) {
        const info = await sigilInfo(pet, slot), current = info.current ? String(info.current.itemId) : null;
        target = target == null ? null : String(target); expectedFrom = expectedFrom == null ? null : String(expectedFrom);
        if (current === target) return { ok: true };                  // already restored
        if (current != null && current !== expectedFrom) return { ok: true, released: true, message: `left ${slot}: a different sigil is now equipped` };
        if (current === expectedFrom && expectedFrom != null) { await sigilAct(pet, slot, null); n++; }
        if (target == null) return { ok: true };
        const fresh = await sigilInfo(pet, slot), opt = fresh.options.find((x) => String(x.itemId) === target);
        if (!opt) return { ok: true, released: true, message: `left ${slot}: the saved sigil is no longer usable on this pet` };
        if (opt.available <= 0) {
          // No free copy. Waiting only helps while the copy is on the pet that THIS entry takes it off first (its giveBack step runs right after its own
          // pet's step). Any other holder is a newer arrangement (a Pet Preset that forced the sigil elsewhere, you by hand): no other entry can free it
          // either (an older entry that holds it waits for this newer one, by the rule below), so retrying every 30 minutes would never end and taking
          // it would undo your choice. That entry is let go instead.
          // holds(target): an entry of the same batch that still wears it (a preset's changes are undone together)
          let own = false;
          if (holds) own = await holds(target);
          else if (from != null) { const c = (await sigilInfo(from, slot)).current; own = !!c && String(c.itemId) === target; }
          if (own) return { ok: false, retry: true, message: `${slot}: the saved sigil is still equipped elsewhere` };
          const who = await whoWears(slot, opt.name);
          return { ok: true, released: true, message: `left ${slot}: ${opt.name || 'the saved sigil'} is now on ${who || 'another pet'}` };
        }
        await sigilAct(pet, slot, target); n++;
        const verify = await sigilInfo(pet, slot);
        return verify.current && String(verify.current.itemId) === target ? { ok: true } : { ok: false, retry: true, message: `${slot}: could not verify the saved sigil` };
      }
      // An entry is judged against what is on the pet NOW, and what should be there is decided by the entries that came after it. So an older entry
      // may only run once every newer entry that touches the same pet + slot is completely undone. When a newer one failed half way, its pets are
      // in an in-between state: an older entry would either put a sigil on the wrong pet or read the in-between sigil as "a newer choice of yours"
      // and give that slot up for good. The same goes for the sigil itself: with few copies, an older entry on ANOTHER pet could take the last free copy
      // that the unfinished newer entry still has to get back, and that entry would then fail for ever ("still equipped elsewhere"). So an older entry
      // waits (kept, in order) while a newer one that shares its pet + slot or its sigil is unfinished, until the next attempt has finished that one.
      const blocked = new Set(), spots = (u) => [u.pet + '|' + u.slot].concat(u.giveBack ? [u.giveBack.pet + '|' + u.slot] : [], [u.restore, u.took, u.giveBack && u.giveBack.item].filter((x) => x != null).map((x) => 'item|' + x));
      const batchDone = new Set();
      for (const u of list) {
        if (base >= 0) Prog.go(base + k); k++;
        if (u.batch) {
          // The changes one Pet Preset apply made are undone TOGETHER: first every pet of the batch lets go of what the preset put on it (those copies are exactly what the other pets are
          // waiting for, and with few copies a pet may need what another one holds), then every pet gets its own sigil back. Taking a sigil off is safe here: the entry that puts it back stays
          // in the journal until it has.
          if (batchDone.has(u.batch)) continue; batchDone.add(u.batch);
          const members = list.filter((x) => x.batch === u.batch);
          if (members.some((m) => spots(m).some((x) => blocked.has(x)))) { members.forEach((m) => { spots(m).forEach((x) => blocked.add(x)); remaining.unshift(m); }); continue; }
          const bad = new Set();
          for (const m of members) {
            if (m.took == null) continue;
            try { const c = (await sigilInfo(m.pet, m.slot)).current; if (c && String(c.itemId) === String(m.took)) { await sigilAct(m.pet, m.slot, null); n++; } }
            catch (e) { bad.add(m); notes.push(`${m.slot}: ${(e && e.message) || String(e)}`); }
          }
          const holds = async (target) => { for (const m of members) { if (m.took == null || String(m.took) !== target) continue; const c = (await sigilInfo(m.pet, m.slot)).current; if (c && String(c.itemId) === target) return true; } return false; };
          for (const m of members) {
            if (bad.has(m)) continue;
            try { const r = await restoreSlot(m.pet, m.slot, m.restore, m.took, null, holds); if (r.retry) { bad.add(m); notes.push(r.message); } if (r.released) released.push(r.message); }
            catch (e) { bad.add(m); notes.push(`${m.slot}: ${(e && e.message) || String(e)}`); }
          }
          members.forEach((m) => { if (bad.has(m)) { spots(m).forEach((x) => blocked.add(x)); remaining.unshift(m); } });
          continue;
        }
        if (spots(u).some((x) => blocked.has(x))) { spots(u).forEach((x) => blocked.add(x)); remaining.unshift(u); continue; }   // a waiting entry is still pending: the older ones on its pets wait too
        let retry = false;
        try {
          if (u.took) {
            const dest = await restoreSlot(u.pet, u.slot, u.restore, u.took);
            if (dest.retry) { retry = true; notes.push(dest.message); }
            if (dest.released) released.push(dest.message);
          } else if (u.restore) {                                  // the old sigil was removed but could not be carried to the new pet
            const dest = await restoreSlot(u.pet, u.slot, u.restore, null);
            if (dest.retry) { retry = true; notes.push(dest.message); }
            if (dest.released) released.push(dest.message);
          }
          if (u.giveBack) {
            const src = await restoreSlot(u.giveBack.pet, u.slot, u.giveBack.item, null, u.took ? u.pet : null);
            if (src.retry) { retry = true; notes.push(src.message); }
            if (src.released) released.push(src.message);
          }
        } catch (e) { retry = true; notes.push(`${u.slot}: ${(e && e.message) || String(e)}`); }
        if (retry) { spots(u).forEach((x) => blocked.add(x)); remaining.unshift(u); }   // the journal is oldest-first and is read back newest-first: keep it oldest-first, or every retry would undo in the opposite order
      }
      return { ok: !remaining.length, moved: n, remaining, released, message: notes.join('; ') };
    },
  };
  return { crystals, sigils };
})();

/* ---- preset bridge (found through Core capabilities) ---------------------------------------------------------------
 * The automator knows no preset addon by name and Core knows nothing about presets. Any addon that offers the pair
 *
 *     preset.<kind>.list    ()                    -> [{ id, name }]            saved presets
 *     preset.<kind>.apply   (id, { silent, target }) -> Promise<{ ok, message }>   equip it, never a confirm() dialog
 *
 * through Core capabilities (guides/REFERENCE.md §9) gets a "<kind> preset" dropdown on every boss, and the chosen preset is applied
 * when the engine moves to that boss. Today that is gear, crystal and pet; an addon that later offers preset.title.* shows up here
 * with no change to either side. A kind that is not offered shows nothing; a late-loading addon redraws the panel (caps:changed).
 */
const Presets = (() => {
  const FIRST = ['gear', 'crystal', 'pet'];                                        // applied in this order; any other kind follows A-Z
  const RESERVED = new Set(['cap', 'gate', 'wave', 'targeting', 'schedule', 'switchAt', 'capAfterSwitch']);   // boss fields a kind must not shadow
  const applied = {}, failedAt = {};
  const haveCaps = () => typeof Core.caps === 'function' && typeof Core.call === 'function';
  const kinds = () => {
    if (!haveCaps()) return [];
    const ks = [];
    for (const c of Core.caps('preset.')) {
      const m = /^preset\.([a-z0-9-]+)\.list$/.exec(c.cap);
      if (m && !RESERVED.has(m[1]) && Core.has('preset.' + m[1] + '.apply')) ks.push(m[1]);
    }
    const rank = (k) => { const i = FIRST.indexOf(k); return i < 0 ? 99 : i; };
    return ks.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
  };
  const available = (kind) => kinds().includes(kind);
  function list(kind) {
    const f = haveCaps() ? Core.cap('preset.' + kind + '.list') : null; if (!f) return [];
    try { return (f() || []).map((p) => ({ id: String(p.id), name: String(p.name == null ? p.id : p.name) })); } catch (_) { return []; }
  }
  const nameOf = (kind, id) => { const p = list(kind).find((x) => x.id === String(id)); return p ? p.name : String(id); };
  // The Build Engine offers the pseudo-kind 'best' (preset.best.*): it needs the boss (any boss: wave, General, dungeon boss or mob).
  const BEST = 'best';
  // where a search spends its time (the engine reports it): pages = reading your stats / gear / pets, boss = the boss page, maths = the search itself
  const secs = (ms) => (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  const timingText = (tm) => (!tm ? '' : tm.cached ? 'search: already known' : `search ${secs(tm.total)} (pages ${secs(tm.pages)}${tm.slowPage ? ' – ' + esc(tm.slowPage) : ''} · boss ${secs(tm.boss)} · maths ${secs(tm.search)})` + (tm.apply != null ? ` · switch ${secs(tm.apply)}` : ''));
  const BEST_MIN_GAIN = 0.1;                                          // %: the engine equips its best unless that is within this of what is on (its own default, 2%, would leave up to 2% damage on the table)
  const bossOf = (t) => ({ monsterId: t.monsterId, name: t.name, kind: t.kind });
  // What the Build Engine is asked to search for. A wave boss (Generals included) is just its id: the engine reads its battle page itself.
  // A dungeon boss / mob has no such page (battle.php?dgmid=..&instance_id=..), so its stats are read here from its own battle page and handed
  // over complete (the engine takes given stats as they are). null = the stats could not be read: the engine is NOT asked, because it would
  // search for some other monster.
  const dgMobs = new Map();
  async function engineMob(t) {
    if (!t || t.kind !== 'dungeon' || t.instanceId == null) return t ? bossOf(t) : null;
    const key = t.monsterId + ':' + t.instanceId, hit = dgMobs.get(key);
    if (hit && Date.now() - hit.at < (hit.mob ? 20 * 60000 : 45000)) return hit.mob ? Object.assign({ name: t.name, kind: t.kind }, hit.mob) : null;
    let mob = null;
    try {
      const html = await netText(`/battle.php?dgmid=${encodeURIComponent(t.monsterId)}&instance_id=${encodeURIComponent(t.instanceId)}`, { ttl: 60000 });
      if (Guard.pageState(html) === 'ok') {
        const m = {}, num = (x) => parseInt(String(x).replace(/[^0-9]/g, ''), 10) || 0, doc = parseHtml(html);
        doc.querySelectorAll('.stat-block').forEach((sb) => {          // the same blocks the engine reads on a wave boss's page
          const l = sb.querySelector('.label'), v = sb.querySelector('strong'); if (!l || !v) return;
          const lab = l.textContent.trim(), txt = v.textContent.trim();
          if (lab === 'ATK') m.atk = num(txt); else if (lab === 'DEF') m.def = num(txt);
          else if (lab === "MONSTER PET'S DEF") m.petDef = num(txt); else if (lab === "MONSTER EQ'S DEF") m.eqDef = num(txt);
          else if (lab === 'Element') { m.element = txt.toUpperCase(); const r = /Element\s*Rate:\s*([0-9.]+)%/i.exec((sb.querySelector('div') || {}).textContent || ''); if (r) m.elemRate = parseFloat(r[1]); }
        });
        doc.querySelectorAll('.monster-stat-cell').forEach((c) => {   // the View Monster Stats popup (it is in the page's own HTML): Attack, Defense, Pet Defense, Equipment Defense, Element, Element Rate + the four resistances
          const l = c.querySelector('.label'), v = c.querySelector('strong'); if (!l || !v) return;
          const lab = l.textContent.trim().toLowerCase(), txt = v.textContent.trim();
          if (lab === 'attack') m.atk = m.atk || num(txt); else if (lab === 'defense') m.def = m.def || num(txt);
          else if (lab === 'pet defense') m.petDef = m.petDef || num(txt); else if (lab === 'equipment defense') m.eqDef = m.eqDef || num(txt);
          else if (lab === 'element') { if (m.element == null && !/^none$/i.test(txt)) m.element = txt.toUpperCase(); }
          else if (lab === 'element rate') { if (m.elemRate == null) { const r = /([0-9.]+)\s*%/.exec(txt); if (r) m.elemRate = parseFloat(r[1]); } }
          else if (lab === 'crit rate resistance') m.critRateRes = parseFloat(txt) || 0;           // the engine uses these in its damage maths, the same names it fills for a wave boss
          else if (lab === 'crit damage resistance') m.critDmgRes = parseFloat(txt) || 0;
          else if (lab === 'final damage resistance') m.finalDmgRes = parseFloat(txt) || 0;
          else if (lab === 'passive damage resistance') m.passiveDmgRes = parseFloat(txt) || 0;
        });
        doc.querySelectorAll('.chip').forEach((c) => { const x = (c.textContent || '').trim(); if (x.includes('Effect:')) m.effect = x.replace(/^\u{1F9E0}\s*/u, '').trim(); });   // "🧠 Effect: …", as the engine reads it on a wave boss
        { const dm = /Damage\s*Multiplier:\s*([0-9.]+)\s*%/i.exec((doc.body && doc.body.textContent) || ''); if (dm) m.divineMult = parseFloat(dm[1]) / 100; }   // Divine Shield, as the engine reads it on a wave boss
        if (m.atk && m.def) mob = Object.assign({ petDef: 0, eqDef: 0, element: 'None' }, m);
      }
    } catch (_) { mob = null; }
    if (dgMobs.size > 300) dgMobs.clear();
    dgMobs.set(key, { at: Date.now(), mob });
    // stats are complete here, so the engine never needs the id: leaving it out lets every mob of the same kind share ONE cached search
    return mob ? Object.assign({ name: t.name, kind: t.kind }, mob) : null;
  }
  const noBest = (t) => !t;                                           // the engine can search for any boss: wave bosses, Generals, dungeon bosses and mobs alike
  const memoOf = (kind, want, t) => (kind === BEST ? 'best@' + (t && t.monsterId != null ? t.monsterId : '') : String(want));   // best is judged per boss
  // Called between swings, when the engine moves to a boss. Applies what the boss gets, one thing after the other, never at the same time: pets, then gear
  // (the Build Engine's 'best' is both, in that order), THEN crystals (they sit on the gear that is on now) and sigils (they sit on the pets that
  // are on now). Every preset apply gets { silent: true, boss }; kind 'best' also gets target = the boss, which is what the engine searches for.
  //
  // What a boss gets: the Loadout card decides, a pick in the boss's own picker (gear / crystal / pet) wins for that kind.
  //   Loadout 🤖 Auto best   every boss: the engine's best gear + pets. Crystals: Auto-assign Best on the gear that is on (unless 💎 is off or the
  //                          boss has a crystal pick). Sigils: move to the pets that took their place. The saved presets are OFF while this is on.
  //   Loadout 📌 Saved       the saved gear / crystal / pet presets are equipped before every boss that has no pick of its own.
  // A boss with its own gear or pet pick is "own": the engine is not asked for it, whatever the Loadout card says.
  const BKIND = ['gear', 'pet'];
  const pickKinds = () => kinds().filter((k) => k !== BEST);       // what the pickers show: 'best' is the Auto switch, not a preset
  const buildOf = (low) => { const o = cfg.bosses[low] || {}; return o.gear || o.pet ? 'own' : ''; };
  const globalAuto = () => available(BEST) && !!(cfg.autoBuild && cfg.autoBuild.enabled);
  const autoFor = (low, t) => globalAuto() && !noBest(t) && buildOf(low) !== 'own';
  // the Loadout card's preset for a kind; '' while Auto is on (crystals: only while 💎 Best crystals is on too)
  const defaultPick = (kind) => (globalAuto() && (kind !== 'crystal' || (cfg.autoBuild || {}).crystals !== false) ? '' : String((cfg.loadout || {})[kind] || ''));
  const crystalAuto = (low, t) => globalAuto() && !!t && (cfg.autoBuild || {}).crystals !== false && !((cfg.bosses[low] || {}).crystal);   // sits on whatever gear is on, so a boss with its own gear pick gets it too
  const sigilAuto = (low, t) => autoFor(low, t) && (cfg.autoBuild || {}).sigils !== false;
  function wanted(low, t) {
    const o = cfg.bosses[low] || {}, auto = autoFor(low, t), out = {};
    for (const kind of kinds()) {
      const mine = o[kind];
      let want = mine === '__keep' ? '' : (mine || defaultPick(kind));
      if (auto && BKIND.includes(kind)) want = '';                    // the engine picks gear + pets
      if (kind === BEST) want = auto ? BEST : '';
      if (want) out[kind] = String(want);
    }
    if (crystalAuto(low, t)) out.crystal = '__best';
    return out;
  }

  /* what was on before the automator first changed anything: gear + pets (the engine's own read), crystals by piece of gear, and the sigils
   * it moved. Kept until you put it back (or forget it), also across a reload. */
  const originStore = Core.store(ID + '-origin', { def: null });
  // Restoration may finish in a different tab (or after the run stops there): keep the
  // Loadout card in sync with the shared journal instead of leaving a stale Saved build row.
  try { originStore.watch(() => UI.dirty('origin')); } catch (_) { /* older Core: the next panel redraw catches up */ }
  let capturing = false, buildEpoch = 0;                              // buildEpoch: counts gear changes, so crystals are placed again after each
  const Origin = {
    get: () => {
      const o = originStore.get() || null;
      return o && (o.sel || o.crystals || (o.moves || []).length) ? o : null;
    },
    // Capture only the components this loadout is about to alter. A failed or incomplete read
    // blocks the apply rather than creating a snapshot that cannot possibly restore the build.
    async ensure(t, needs) {
      needs = needs || { sel: true, crystals: true };
      if (capturing) return { ok: false, message: 'another build snapshot is still being read' };
      const existing = originStore.get() || null;
      if ((!needs.sel || (existing && existing.sel)) && (!needs.crystals || (existing && existing.crystals))) return { ok: true };
      capturing = true;
      try {
        const o = existing || { at: Date.now(), boss: t ? t.name : '', sel: null, crystals: null, moves: [], left: null, probe: null };
        if (needs.sel && !o.sel) {
          if (!t || !available(BEST) || !Core.has || !Core.has('build.predict') || !Core.has('build.apply')) {
            return { ok: false, message: 'the Build Engine cannot read and restore gear + pets; no loadout changes were made' };
          }
          let r = null;
          try { r = await withTimeout(Promise.resolve(Core.call('build.predict', (await engineMob(t)) || bossOf(t))), 60000, null); } catch (_) { /* checked below */ }
          if (!r || r.ok === false || !r.sel || !r.sel.gear || !Array.isArray(r.sel.mains)) {
            return { ok: false, message: 'could not safely read your current gear + pets; no loadout changes were made' };
          }
          o.sel = r.sel;
          o.probe = { low: t.low, name: t.name, kind: t.kind, monsterId: t.monsterId, instanceId: t.instanceId, locationId: t.locationId, cap: t.cap, userDmg: t.userDmg };
        }
        if (needs.crystals && !o.crystals) {
          let snap = null;
          try { snap = await withTimeout(BuildKit.crystals.snapshot(), 30000, null); } catch (_) { /* checked below */ }
          if (!snap || !snap.layout) return { ok: false, message: 'could not safely read your crystal layout; no loadout changes were made' };
          o.crystals = snap;
        }
        originStore.set(o);
        UI.dirty();
        const labels = [o.sel ? 'gear + pets' : '', o.crystals ? 'crystals' : ''].filter(Boolean).join(' + ');
        log(`📌 remembered your build (${labels}) so it can be put back`, 'info');
        return { ok: true };
      } finally { capturing = false; }
    },
    addPlaced(ids) { const o = originStore.get(); if (!o) return; o.crystalsAttempted = true; if (ids && ids.length) o.placed = Array.from(new Set((o.placed || []).concat(ids.map(String)))); originStore.set(o); UI.dirty(); },
    addMoves(list) { if (!list || !list.length) return; const o = originStore.get(); if (!o) return; o.moves = (o.moves || []).concat(list); originStore.set(o); UI.dirty(); },
    setMoves(list) { const o = originStore.get(); if (!o) return; const m = (list || []).slice(); if (m.length) o.moves = m; else delete o.moves; if (!o.sel && !o.crystals && !m.length) originStore.set(null); else originStore.set(o); UI.dirty(); },   // m, not o.moves: once the last sigil is back o.moves is deleted, and reading .length of it threw "Cannot read properties of undefined" after the sigils were already restored
    drop(part) {
      const o = originStore.get(); if (!o) return;
      if (part === 'sel') { o.sel = null; o.left = null; o.probe = null; }
      else if (part === 'crystals') { o.crystals = null; o.crystalsLeft = null; o.placed = []; delete o.crystalsAttempted; }
      else if (part === 'moves') o.moves = [];
      if (!o.sel && !o.crystals && !(o.moves || []).length) originStore.set(null); else originStore.set(o);
      UI.dirty();
    },
    clear() { originStore.set(null); UI.dirty(); },
    // A manual change releases only the affected component. Gear changes also affect crystals;
    // pet changes affect sigils, but neither should erase unrelated recovery work.
    touched(owner) {
      const o = Origin.get(); if (!o || capturing) return;
      const parts = {
        'gear-presets': ['sel', 'crystals'],
        'pet-presets': ['sel', 'moves'],
        'build-engine': ['sel', 'crystals', 'moves'],
        'crystal-presets': ['crystals'],
      }[owner] || ['sel', 'crystals', 'moves'];
      parts.forEach((k) => {
        if (k === 'moves') o.moves = [];
        else if (k === 'sel') { o.sel = null; o.left = null; o.probe = null; }
        else { o.crystals = null; o.crystalsLeft = null; o.placed = []; }
      });
      if (!o.sel && !o.crystals && !(o.moves || []).length) originStore.set(null); else originStore.set(o);
      UI.dirty();
      log(`📌 you changed ${parts.map((k) => ({ sel: 'gear + pets', crystals: 'crystals', moves: 'sigils' }[k])).join(' + ')} yourself, so that part will not be put back`, 'info');
    },
    // Read the build that is on right now (gear + pets) the way the capture did.
    async read(t) { try { const r = await withTimeout(Promise.resolve(Core.call('build.predict', (t && (await engineMob(t))) || (t && bossOf(t)) || {})), 45000, null); return r && r.ok !== false && r.sel && r.sel.gear ? r.sel : null; } catch (_) { return null; } },
    async markCrystals(layout) {
      const o = originStore.get(); if (!o || !o.crystals) return false;
      // Record that a write was attempted before relying on a post-write read. If the page is
      // unavailable, restore must keep the snapshot rather than assume nothing moved.
      o.crystalsAttempted = true; originStore.set(o);
      let l = layout || null; if (!l) { try { l = await BuildKit.crystals.current(); } catch (_) { l = null; } }
      const o2 = originStore.get(); if (l && o2) { o2.crystalsLeft = l; originStore.set(o2); UI.dirty(); return true; }
      UI.dirty(); return false;
    },
    async markLeft(t) { const o = originStore.get(); if (!o || !o.sel || !available(BEST)) return; const sel = await Origin.read(t); const o2 = originStore.get(); if (sel && o2) { o2.left = sel; originStore.set(o2); } },
  };
  let chain = Promise.resolve();                                      // ensure() and restore() take turns, never overlap
  const exclusive = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  /* An interrupted 'loadout' change (page reloaded / tab closed mid-apply, or a failed apply whose own undo failed too) leaves an OPEN journal in
   * Core.tx. While it is there every new build change is refused with error 'orphan' (Core.tx.run, step 3), and nothing clears it mid-session:
   * Core only looks for orphans on load / sign-in. So "putting your build back" failed the same way every 5 minutes, for ever.
   * Before any build change: (1) let Core replay the journal (Core.tx.recover puts its `before` back, needs a recovery handler: the Build Engine
   * registers one for its own journals); (2) if that is not possible, drop the dead journal when this addon has its own record of what to put
   * back (Origin), or when the journal is useless anyway (no `before`), so one stuck journal can no longer block builds for good.
   * Returns { ok, dismissed?, message? }. Never throws. */
  const txOrphan = () => { try { return Core.tx && typeof Core.tx.orphan === 'function' ? Core.tx.orphan('loadout') : null; } catch (_) { return null; } };
  async function healOrphan(why, allowDismiss) {
    let j = txOrphan(); if (!j) return { ok: true };
    const label = j.label || 'loadout';
    // a live change in this or another tab is not an orphan: wait for it instead of touching its journal
    if (buildBusyNow()) return { ok: false, message: 'a build change is running right now' };
    log(`🩹 an interrupted ${esc(label)} change is blocking build changes (${esc(why)}) — recovering it…`, 'info');
    let r = null;
    try { r = await withTimeout(Promise.resolve(Core.tx.recover('loadout')), 240000, { ok: false, error: 'timed out' }); }
    catch (e) { r = { ok: false, error: (e && e.message) || String(e) }; }
    j = txOrphan();
    if (!j) { log('✅ the interrupted change was recovered', 'ok'); try { await syncMe(); } catch (_) { /* */ } Me.statsAt = 0; return { ok: true, recovered: true }; }
    const why2 = (r && (r.error || r.message)) || 'recovery failed';
    if (allowDismiss || !j.before) {
      try { Core.tx.dismiss('loadout'); } catch (_) { /* */ }
      if (!txOrphan()) { log(`⚠️ could not recover the interrupted ${esc(label)} change (${esc(why2)}) — dropped it so builds are not blocked; the state of your gear / pets is checked against what the automator remembered`, 'warn'); return { ok: true, dismissed: true }; }
    }
    return { ok: false, message: 'an interrupted ' + label + ' change is still open (' + why2 + ')' };
  }
  const buildBusyNow = () => { try { return Core.tx && typeof Core.tx.busy === 'function' ? Core.tx.busy('loadout') : null; } catch (_) { return null; } };

  let ensuring = false, ownUntil = 0;                                   // ownUntil: loadout events of this tab right after our own change are ours
  const ensure = (low, t) => exclusive(() => ensureNow(low, t));
  async function ensureNow(low, t) {
    const W = wanted(low, t), auto = autoFor(low, t), sig = sigilAuto(low, t);
    if (Object.keys(W).length && txOrphan()) {                           // a stuck journal refuses every apply with 'orphan': clear it first
      ensuring = true;
      let h; try { h = await healOrphan('before ' + bossName(low), !!Origin.get()); } finally { ensuring = false; ownUntil = Date.now() + 2500; }
      if (!h.ok) { const key = 'orphan:' + low; if (Date.now() - (failedAt[key] || 0) > 60000) { failedAt[key] = Date.now(); log(`⚠️ build for ${esc(bossName(low))} not applied: ${esc(h.message)}`, 'warn'); } return; }
    }
    ensuring = true;
    let changedAny = false;
    try {
      const all = kinds(), first = ['pet', 'gear', BEST].filter((k) => all.includes(k));   // pets, then gear (the engine does the same inside 'best'), then crystals on top of that gear
      const seq = [...first, ...all.filter((k) => !first.includes(k) && k !== 'crystal'), ...(all.includes('crystal') ? ['crystal'] : [])];
      const REM = 'Remembering your gear, pets and crystals', SIG = 'Sigils · moving them to the new pets', CRY = 'Crystals · picking the best';
      const stepOf = (k, want) => (k === BEST ? 'Gear + pets' : k.charAt(0).toUpperCase() + k.slice(1) + ' preset · ' + nameOf(k, want));   // the preset addons report no steps of their own: the preset's name is the exact thing
      const todo = []; if (Object.keys(W).length && !Origin.get()) todo.push(REM);
      for (const kind of seq) { const want = W[kind]; if (!want || (kind === 'crystal' && want === '__best') || applied[kind] === memoOf(kind, want, t)) continue; todo.push(stepOf(kind, want)); if (kind === BEST && sig) todo.push(SIG); }
      if (W.crystal === '__best' && (todo.length || applied.crystal !== '__best@' + buildEpoch)) todo.push(CRY);
      Prog.start('Switching build for ' + bossName(low), todo, undefined, true);
      if (Object.keys(W).length) {
        Prog.at(REM);
        const needsSel = !!(W.gear || W.pet || W[BEST]);
        const needsCrystals = !!(W.crystal || W.gear || W[BEST]);
        const remembered = await Origin.ensure(t, { sel: needsSel, crystals: needsCrystals });
        if (!remembered.ok) { log(`⚠️ build for ${esc(bossName(low))} not applied: ${esc(remembered.message)}`, 'warn'); return; }
      }   // before anything moves: only alter components with a complete saved snapshot
      for (const kind of seq) {
        const want = W[kind];
        if (!want || (kind === 'crystal' && want === '__best')) continue;
        const memo = memoOf(kind, want, t);
        if (applied[kind] === memo) continue;
        const key = kind + ':' + memo;
        if (Date.now() - (failedAt[key] || 0) < 300000) continue;           // a failed apply is not retried for 5 min (best: per boss)
        const label = kind === BEST ? 'best gear + pets' : `${kind} preset "${esc(nameOf(kind, want))}"`;
        Prog.at(stepOf(kind, want));
        const lab = 'Gear + pets · searching the best build', ex = Prog.exact(lab);   // the engine's exact pet / gear actions become the steps (an older engine without onStep keeps this one step)
        if (kind === BEST) Prog.note('Gear + pets', lab);          // reading the boss and searching take a while: say so, instead of a bare "step 1"
        log(`🎒 applying ${label} for ${esc(bossName(low))}…`, 'info');
        const boss = t ? await engineMob(t) : { name: bossName(low) };
        if (!boss) { failedAt[key] = Date.now(); log(`⚠️ ${label}: could not read ${esc(bossName(low))}'s stats, so what is equipped stays`, 'warn'); continue; }
        const opts = kind === BEST ? { silent: true, boss, target: boss, threshold: BEST_MIN_GAIN, mode: OPT_MODE, onStep: ex } : { silent: true, boss };
        let teamBefore = null, wearBefore = null;
        if (kind === BEST && sig) { try { teamBefore = await withTimeout(BuildKit.sigils.team(), 30000, null); } catch (_) { teamBefore = null; } }
        // A saved pet preset forces its own sigils onto its pets (Pet Presets: FORCE_SIGILS), off whichever pet wears them. Read who wears what first, so the change can be put back.
        if (kind === 'pet') { try { wearBefore = await withTimeout(BuildKit.sigils.wear(), 60000, null); } catch (_) { wearBefore = null; } }
        let r;
        try { r = await withTimeout(Core.call('preset.' + kind + '.apply', String(want), opts), 120000, { ok: false, message: 'timed out' }); }
        catch (e) { r = { ok: false, message: (e && e.code === 'NO_CAP') ? 'the addon that offered it is gone' : ((e && e.message) || String(e)) }; }
        if (kind === 'crystal') await Origin.markCrystals();     // a failed preset may still have moved some crystals
        if (kind === 'pet' && wearBefore) {                      // a failed or slow apply may still have moved some sigils too: journal what is different now, whatever r says
          try {
            const c = await withTimeout(BuildKit.sigils.noteChanges(wearBefore, (u) => Origin.addMoves([u])), 120000, null);
            if (c && c.moved) log(`✨ ${c.moved} sigil change${c.moved === 1 ? '' : 's'} made by the pet preset remembered, so they go back with the rest`, 'info', 'build');
            if (c && c.message) log(`⚠️ sigils: ${esc(c.message)}`, 'warn');
          } catch (_) { /* the preset's own result stands; a sigil change that could not be read is not remembered */ }
        }
        if (kind === BEST && !ex.ran) Prog.note(lab, 'Gear + pets · ' + (r && r.ok !== false ? 'already the best' : 'failed'));
        if (kind === BEST && r && r.timing) log(`⏱ ${esc(bossName(low))}: ${timingText(r.timing)}`, 'info', 'build');
        if (kind === BEST && sig && !(r && r.ok !== false && r.changed)) Prog.drop(SIG);          // no new pets, so no sigils to move: not a step that is waited for
        if (r && r.ok !== false) {
          applied[kind] = memo; log(`✅ ${kind === BEST ? 'best gear + pets' : kind + ' preset'} ${r.changed === false ? 'already on' : 'applied'}`, 'ok', 'build'); try { await syncMe(); } catch (_) { /* */ } Me.statsAt = 0;
          if (kind === 'gear' || (kind === BEST && r.changed)) buildEpoch++;
          if (r.changed !== false) changedAny = true;
          if (kind === BEST && r.changed) {
            delete applied.gear; delete applied.pet;                  // the engine moved gear / pets: those memos no longer describe what is on
            if (sig && teamBefore) {                                  // sigils sit on pets: move them to the pets that took their place
              Prog.at(SIG);
              const c = await BuildKit.sigils.carry(teamBefore, (u) => Origin.addMoves([u]));
              if (c.moved) log(`✨ ${c.moved} sigil${c.moved === 1 ? '' : 's'} moved to the new pets`, 'ok', 'build');
              if (!c.ok) log(`⚠️ sigils: ${esc(c.message)}`, 'warn');
            }
          }
        } else { failedAt[key] = Date.now(); log(`⚠️ ${label} failed: ${esc((r && r.message) || 'unknown')}`, 'warn'); }
      }
      if (changedAny) await Origin.markLeft(t);                       // what we leave on: a later restore checks you did not change it yourself
      if (W.crystal === '__best') {                                   // crystals sit on the gear that is on now, so after gear
        const memo = '__best@' + buildEpoch, key = 'crystal:' + memo;
        if (applied.crystal !== memo && Date.now() - (failedAt[key] || 0) >= 300000) {
          Prog.at(CRY);
          const r = await withTimeout(BuildKit.crystals.best(), 180000, { ok: false, message: 'timed out' });
          Origin.addPlaced(r && r.placed);
          await Origin.markCrystals(r && r.layout);           // keep partial writes recoverable even when best() reports a failure
          if (r && r.ok !== false && !r.changed) Prog.note(CRY, 'Crystals · already the best');
          if (r && r.ok !== false) { applied.crystal = memo; log(r.changed ? `✅ crystals placed (${r.moves} step${r.moves === 1 ? '' : 's'})` : '✅ crystals already the best', 'ok', 'build'); }
          else { failedAt[key] = Date.now(); log(`⚠️ best crystals: ${esc((r && r.message) || 'unknown')}`, 'warn'); }
        }
      }
    } finally { ensuring = false; ownUntil = Date.now() + 2500; Prog.end(); }
  }
  // Put back what was there before: gear + pets, then the crystals onto the same pieces of gear, then every moved sigil to its pet.
  const restore = (why) => exclusive(() => restoreNow(why));
  // Mythic awakening RENAMES a pet ("Moon Panda" became "Yuelun, the Moonveil Devourer"), but the remembered build holds names: the build engine then
  // reports "main pet ... was not found among your pets" although you own it. Old name (lower case) -> the name it has now. One line per pet.
  const PET_RENAMES = {
    'moon panda': 'Yuelun, the Moonveil Devourer',
    'orryphos the eternal dragon': 'Orryphos the Eternal Echo Dragon',
  };
  function renamePets(sel) {
    let n = 0; if (!sel || typeof sel !== 'object') return n;
    for (const k of ['mains', 'link1', 'link2']) {
      if (!Array.isArray(sel[k])) continue;
      sel[k] = sel[k].map((x) => { const to = typeof x === 'string' ? PET_RENAMES[x.trim().toLowerCase()] : null; if (to) { n++; return to; } return x; });
    }
    return n;
  }
  function safeRestoreSelection(original, left, live) {
    const a = Plan.sigFromSel(original, null), b = Plan.sigFromSel(left, null), c = Plan.sigFromSel(live, null);
    const canonical = (v) => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { o[k] = canonical(v[k]); return o; }, {}) : v;
    const eq = (x, y) => JSON.stringify(canonical(x == null ? null : x)) === JSON.stringify(canonical(y == null ? null : y));
    const petsOf = (sig) => ({ mains: (sig.mains || []).slice().sort(), links: sig.links || {} });
    const gearChanged = !eq(c.gear || {}, b.gear || {});
    const petsChanged = !eq(petsOf(c), petsOf(b));
    // A component that differs from the Automator's last state but is already the original
    // component is restored, not a new user choice. Only preserve genuinely newer values.
    const manualGear = gearChanged && !eq(c.gear || {}, a.gear || {});
    const manualPets = petsChanged && !eq(petsOf(c), petsOf(a));
    if (manualGear && manualPets) return { selection: null, manualGear, manualPets, release: true };
    return {
      selection: Object.assign({}, original, {
        gear: manualGear ? live.gear : original.gear,
        mains: manualPets ? live.mains : original.mains,
        link1: manualPets ? live.link1 : original.link1,
        link2: manualPets ? live.link2 : original.link2,
      }),
      manualGear, manualPets, release: false,
    };
  }
  async function restoreNow(why) {
    let o = Origin.get(); if (!o) return { ok: false, message: 'nothing remembered to put back' };
    const explicit = why === 'you asked' || /stopped|recovered after reload|cube fast run/i.test(String(why || ''));
    if (!explicit && Number(o.retryAt || 0) > Date.now()) return { ok: false, message: 'restore retry is scheduled' };
    { const k = renamePets(o.sel) + renamePets(o.left); if (k) { o.failN = 0; o.failSig = ''; o.retryAt = 0; originStore.set(o); log(`🐾 ${k} remembered pet name${k === 1 ? '' : 's'} updated to the new names (a Mythic awakening renames a pet)`, 'info'); } }
    ensuring = true;
    const notes = []; let liveSel = null, restoreSel = null, force = why === 'you asked', gearSafe = true, step = 'start';   // step: which part was running when something threw
    try {
      if (txOrphan()) {
        const h = await healOrphan(why || 'restore', true);
        if (!h.ok) { notes.push(h.message || 'an interrupted build change is still open'); gearSafe = false; }
        else if (h.dismissed || h.recovered) force = true;
      }
      if (!gearSafe) throw new Error(notes[0]);

      // Gear/pets: a failed read is not permission to overwrite. If the original build is already
      // back, release that item; if the live build differs from the last one we applied, release
      // only the changed components and continue restoring unrelated crystals/sigils.
      o = Origin.get();
      if (o && o.sel && !force) {
        liveSel = o.probe ? await Origin.read(o.probe) : null;
        if (!liveSel) {
          gearSafe = false;
          notes.push('gear + pets: could not verify the current build safely; keeping the saved build');
        } else {
          const liveSig = Plan.sigFromSel(liveSel, null), originalSig = Plan.sigFromSel(o.sel, null);
          if (Plan.distance(liveSig, originalSig) === 0) {
            Origin.drop('sel');
            log('✅ gear + pets were already back as before', 'ok');
          } else if (o.left) {
            const plan = safeRestoreSelection(o.sel, o.left, liveSel);
            if (plan.manualGear || plan.manualPets) {
              if (plan.manualGear) Origin.drop('crystals');
              if (plan.manualPets) Origin.drop('moves');
              Object.keys(applied).forEach((k) => delete applied[k]); buildEpoch++;
              if (plan.release) {
                Origin.drop('sel');
                log('📌 you changed both gear and pets after the automator equipped them; both choices were left alone', 'info');
              } else {
                // Blend the live manual component with the saved original for the untouched one.
                // Build Engine applies this as one verified transaction, so neither choice is clobbered.
                restoreSel = plan.selection;
                log('📌 your ' + [plan.manualGear ? 'gear' : '', plan.manualPets ? 'pets' : ''].filter(Boolean).join(' + ') + ' changed after the automator equipped them; that part will stay while the untouched part is restored', 'info');
              }
            }
          } else {
            // No verified "last applied" state (e.g. reload in the middle of marking it): avoid
            // replacing a build we cannot prove belongs to this automator.
            const gearChanged = JSON.stringify(liveSig.gear || {}) !== JSON.stringify(originalSig.gear || {});
            const petsChanged = JSON.stringify(liveSig.mains || []) !== JSON.stringify(originalSig.mains || []) || JSON.stringify(liveSig.links || {}) !== JSON.stringify(originalSig.links || {});
            Origin.drop('sel');
            if (gearChanged) Origin.drop('crystals');
            if (petsChanged) Origin.drop('moves');
            log('📌 the last equipped build could not be verified, so gear + pets were left untouched', 'warn');
          }
        }
      }

      // Build recovery is a prerequisite for crystals only when the gear snapshot is still pending.
      // Never lay crystals onto an unknown intermediate gear set.
      o = Origin.get();
      if (o && o.sel) {
        if (!gearSafe) notes.push('crystals: waiting until gear + pets can be verified');
        else if (!Core.has || !Core.has('build.apply')) notes.push('gear + pets: Build Engine is unavailable; the saved build is retained');
        else {
          let backWhat = '';
          try { const live = liveSel || (o.probe && await Origin.read(o.probe)); if (live) backWhat = Plan.describe(Plan.sigFromSel(live, null), Plan.sigFromSel(o.sel, null)); } catch (_) { /* no detail */ }
          const lab = 'Gear + pets' + (backWhat ? ' · ' + backWhat : ''), ex = Prog.exact(lab);
          step = 'gear + pets'; Prog.at('Gear + pets'); if (backWhat) Prog.note('Gear + pets', lab);
          const applyBack = () => withTimeout(Promise.resolve(Core.call('build.apply', { sel: restoreSel || o.sel }, { label: 'Your build', onStep: ex })), 240000, { ok: false, message: 'timed out' });
          let r = await applyBack();
          if (r && r.ok === false && /orphan/i.test(String(r.error || r.message || ''))) {
            const h = await healOrphan('retry', true);
            if (h.ok) r = await applyBack();
          }
          if (!ex.ran) Prog.note(lab, 'Gear + pets · ' + (r && r.ok !== false ? 'already as before' : 'failed'));
          if (r && r.ok !== false) {
            log(`✅ gear + pets ${r.changed === false ? 'were already as before' : 'put back'}`, 'ok');
            Origin.drop('sel');
          } else notes.push('gear + pets: ' + ((r && r.message) || 'failed'));
        }
      }

      // Crystals: verify the state we last left before writing. A missing read or an unmappable
      // legacy layout is a retryable failure, not a reason to guess at slot identity.
      o = Origin.get();
      if (o && o.crystals) {
        if (!o.crystalsLeft && !(o.placed || []).length && !o.crystalsAttempted && !force) {
          Origin.drop('crystals');
        } else if (o.sel) {
          notes.push('crystals: waiting for the saved gear + pets to be restored');
        } else {
          let safe = force;
          if (!force && o.crystalsLeft) {
            const now = await BuildKit.crystals.current();
            const left = Object.keys(o.crystalsLeft).some((k) => k.indexOf('slot:') !== 0) ? await BuildKit.crystals.toSlots(o.crystalsLeft) : o.crystalsLeft;
            const norm = (l) => l && JSON.stringify(Object.keys(l).sort().map((k) => [k, (l[k] || []).map(String).sort()]));
            if (!now || !left) notes.push('crystals: could not verify the current slot layout safely; keeping the saved build');
            else if (norm(now) !== norm(left)) {
              Origin.drop('crystals');
              log('📌 your crystals changed after the automator equipped them, so they were left alone', 'info');
            } else safe = true;
          } else if (!force && !o.crystalsLeft) {
            notes.push('crystals: no verified post-apply layout; keeping the saved build rather than guessing');
          }
          if (safe && Origin.get() && Origin.get().crystals) {
            step = 'crystals'; Prog.at('Crystals · back on their gear');
            const r = await withTimeout(BuildKit.crystals.restore(o.crystals, { placed: o.placed }), 240000, { ok: false, message: 'timed out' });
            if (r && r.ok !== false && !(r.skipped || []).length) {
              log(`✅ crystals ${r.moves ? 'put back on their gear' : 'were already as before'}`, 'ok');
              Origin.drop('crystals');
            } else {
              if (r && r.layout) await Origin.markCrystals(r.layout);
              notes.push('crystals: ' + ((r && r.message) || 'could not verify the saved layout'));
            }
          }
        }
      }

      // Sigils have a per-entry journal. Undo is idempotent and returns only the entries that still
      // need work; write that remainder immediately so a reload never repeats completed moves.
      o = Origin.get();
      if (o && (o.moves || []).length) {
        step = 'sigils'; Prog.at('Sigils · back on their pets');
        const r = await withTimeout(BuildKit.sigils.undo(o.moves), 240000, { ok: false, message: 'timed out', remaining: o.moves });
        Origin.setMoves(r && Array.isArray(r.remaining) ? r.remaining : o.moves);
        if (r && r.released && r.released.length) log(`📌 ${r.released.length} sigil change${r.released.length === 1 ? ' was' : 's were'} left as newer choices (${esc(r.released.join('; '))})`, 'info');
        if (!r || r.ok === false) notes.push('sigils: ' + ((r && r.message) || 'could not restore all saved sigils'));
        else log(`✅ sigils back on their pets (${r.moved || 0} changes)`, 'ok');
      }

      // A partial restore remains durable. Refresh the comparison points to the exact intermediate
      // state we left, then retry with bounded exponential backoff instead of pausing forever.
      o = Origin.get();
      if (o && notes.length) {
        const o2 = originStore.get();
        if (o2) {
          const sig = notes.join('|'), tries = o2.failSig === sig ? (o2.failN || 0) + 1 : 1;
          const delay = Math.min(30 * 60 * 1000, 15000 * Math.pow(2, Math.min(tries - 1, 7)));
          o2.failSig = sig; o2.failN = tries; o2.retryAt = Date.now() + delay; o2.paused = false;
          originStore.set(o2); UI.dirty();
          log(`⚠️ not everything went back: ${esc(notes.join(' · '))} — still saved; will retry in ${fmtDur(delay)}`, 'warn');
        }
        return { ok: false, message: notes.join('; ') };
      }
      if (Origin.get()) {
        // No explicit failure text should be interpreted as success while a component is pending.
        const pending = Origin.get(), parts = [pending.sel ? 'gear + pets' : '', pending.crystals ? 'crystals' : '', (pending.moves || []).length ? 'sigils' : ''].filter(Boolean);
        const message = 'still restoring ' + parts.join(', ');
        const sig = message, tries = pending.failSig === sig ? (pending.failN || 0) + 1 : 1;
        const delay = Math.min(30 * 60 * 1000, 15000 * Math.pow(2, Math.min(tries - 1, 7)));
        pending.failSig = sig; pending.failN = tries; pending.retryAt = Date.now() + delay; originStore.set(pending); UI.dirty();
        log(`⚠️ ${esc(message)} — will retry in ${fmtDur(delay)}`, 'warn');
        return { ok: false, message };
      }
      Object.keys(applied).forEach((k) => delete applied[k]); buildEpoch++;
      try { await syncMe(); } catch (_) { /* */ } Me.statsAt = 0;
      UI.dirty();
      return { ok: true, message: 'your build is back' };
    } catch (e) {
      const message = (e && e.message) || String(e), left = originStore.get();
      if (left) {
        const tries = (left.failN || 0) + 1, delay = Math.min(30 * 60 * 1000, 15000 * Math.pow(2, Math.min(tries - 1, 7)));
        left.failN = tries; left.failSig = message; left.retryAt = Date.now() + delay; left.paused = false;
        originStore.set(left); UI.dirty();
      }
      // A bare TypeError ("Cannot read properties of undefined") says nothing about WHERE: name the step and the first stack line that is not this file's own plumbing.
      const where = String((e && e.stack) || '').split('\n').map((l) => l.trim()).find((l) => /^at /.test(l) && !/withTimeout|restoreNow|exclusive/.test(l)) || '';
      log('⚠️ restore (' + step + '): ' + esc(message) + (where ? ' [' + esc(where.slice(0, 140)) + ']' : '') + ' — the saved build is retained for retry', 'warn');
      return { ok: false, message };
    } finally { ensuring = false; ownUntil = Date.now() + 2500; Prog.end(); }
  }
  // Someone else changed the build (a human preset click, another tab, the engine): what this tab remembers applying may be stale.
  // Which memos an owner can invalidate; an unknown owner clears everything.
  const OWNS = { 'gear-presets': ['gear', BEST], 'pet-presets': ['pet', BEST], 'crystal-presets': ['crystal'], 'build-engine': ['gear', 'pet', BEST] };
  function foreignEnd(d) {
    if (d && d.tab === Core.tabId && (ensuring || Date.now() < ownUntil)) return;   // our own applies (this tab): ensure() keeps its memo itself
    const ks = (d && OWNS[d.owner]) || Object.keys(applied);
    ks.forEach((k) => { delete applied[k]; });
    if (Tab.isMain()) Origin.touched(d && d.owner);                    // you (or another tab) changed the build: that part is no longer ours to put back
  }
  if (typeof Core.on === 'function') Core.on('loadout:end', foreignEnd);
  // "gear: Boss gear · pet: Boss pets" for the Status tab, or an em dash when nothing was applied this session
  const summary = () => { const a = kinds().filter((k) => applied[k]).map((k) => k + ': ' + (String(applied[k]).startsWith('__best') ? 'best' : nameOf(k, String(applied[k]).split('@')[0]))); if (applied.crystal && !kinds().includes('crystal')) a.push('crystal: best'); return a.length ? a.join(' · ') : '—'; };
  const note = () => !haveCaps() ? 'needs Core 3.16.0+' : (kinds().length ? kinds().map((k) => `${k} (${list(k).length})`).join(' · ') : 'none offered');
  return { timingText, kinds, pickKinds, available, list, ensure, wanted, autoFor, buildOf, defaultPick, crystalAuto, engineMob, summary, note, restore, origin: Origin, applied: () => Object.assign({}, applied), forget: () => { Object.keys(applied).forEach((k) => delete applied[k]); buildEpoch++; } };
})();

/* ---- build planner: which boss next, so the build changes as little as possible ------------------------------------------
 * Every boss that is about to be fought has a "build signature": what will be equipped for it (the Build Engine's best gear + pets, or the
 * saved presets' names) and its crystal preset. distance() counts the changes between two builds (one per gear slot, per pet, per link,
 * 1 for another crystal preset); order() puts the bosses in the order that needs the fewest changes from the build that is on now.
 * Up to EXACT_MAX bosses: the cheapest order of all (DP over subsets). More: nearest-first, then improved until no
 * reversal / move makes it cheaper. No cut-off, no setting: it is a sort by distance, the same for every boss. Your own order of the list plays no part (ties are settled by name). Plan is pure (no Core, no DOM): tests/plan.test.js loads it as it is.
 */
/* PLAN-BEGIN */
const Plan = (() => {
  const UNRELATED = 20, EXACT_MAX = 12;
  const nz = (v) => (v == null ? '' : String(v));
  const cryst = (c) => (c == null || c === '' ? null : String(c));
  // sig: { any, tag, gear:{Slot:name}, mains:[name], links:{main:[l1,l2]}, crystal } — any: needs no change (keeps what is equipped); tag: a saved-preset build, not comparable with a searched one
  function sigFromSel(sel, crystal) {
    const mains = [], links = {};
    ((sel && sel.mains) || []).forEach((m, i) => { m = nz(m); if (!m) return; mains.push(m); links[m] = [nz(((sel.link1) || [])[i]), nz(((sel.link2) || [])[i])]; });
    return { any: false, tag: '', gear: Object.assign({}, (sel && sel.gear) || {}), mains, links, crystal: cryst(crystal) };
  }
  const tagSig = (tag, crystal) => ({ any: false, tag: String(tag), gear: {}, mains: [], links: {}, crystal: cryst(crystal) });
  const anySig = (crystal) => ({ any: true, tag: '', gear: {}, mains: [], links: {}, crystal: cryst(crystal) });
  const linkSet = (s, i) => new Set(s.mains.map((m) => nz(((s.links || {})[m] || [])[i])).filter(Boolean));   // the pets linked at one level (0 = Link 1, 1 = Link 2)
  function distance(a, b) {
    let d = a.crystal != null && b.crystal != null && a.crystal !== b.crystal ? 1 : 0;
    if (a.any || b.any) return d;
    if (a.tag !== b.tag) return d + UNRELATED;
    if (a.tag) return d;
    new Set([...Object.keys(a.gear), ...Object.keys(b.gear)]).forEach((slot) => { if (nz(a.gear[slot]) !== nz(b.gear[slot])) d++; });
    // Where a pet stands changes nothing (the Build Engine keeps pets where they are): the mains count as a SET, and the links as a set PER LEVEL
    // (a link moved to another main at the same level costs nothing; the same pet at the other level is a change).
    const am = new Set(a.mains), bm = new Set(b.mains);
    am.forEach((m) => { if (!bm.has(m)) d++; });
    bm.forEach((m) => { if (!am.has(m)) d++; });
    for (let i = 0; i < 2; i++) {
      const la = linkSet(a, i), lb = linkSet(b, i); let add = 0, gone = 0;
      lb.forEach((n) => { if (!la.has(n)) add++; }); la.forEach((n) => { if (!lb.has(n)) gone++; });
      d += Math.max(add, gone);                                      // a pet put in the place of another is one change
    }
    return d;
  }
  const dist0 = (start, sig) => (start ? distance(start, sig) : 0);
  function cost(start, sigs) { let c = 0, cur = start; sigs.forEach((s) => { c += dist0(cur, s); cur = s; }); return c; }
  // items: [{ key, sig }] in any order (the order you gave them is ignored). Returns { keys, cost, mode }. Always a real sort by build distance,
  // no cut-off and no ranking: the cost of an order is the sum of the changes between each boss and the one fought right BEFORE it (the first
  // one is measured from the build that is on now), so a chain A -> B -> C is paid A->B + B->C. Up to EXACT_MAX bosses the cheapest chain of
  // all (DP over subsets); more: nearest-first from that build, then improved (reverse a stretch / move one boss) until no step makes it
  // cheaper. Equal chains are settled by boss name, so the same bosses always give the same order.
  function order(items, start) {
    items = (items || []).slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const n = items.length;
    if (!n) return { keys: [], cost: 0, mode: 'exact' };
    const sigs = items.map((i) => i.sig), keysOf = (idx) => idx.map((i) => items[i].key);
    const D = sigs.map((a) => sigs.map((b) => distance(a, b))), S = sigs.map((a) => dist0(start, a));
    if (n <= EXACT_MAX) {
      const BIG = 1e6, FULL = (1 << n) - 1;
      const best = new Float64Array((FULL + 1) * n).fill(Infinity), from = new Int16Array((FULL + 1) * n).fill(-1);
      const pen = (i, pos) => i * (n - pos);                         // equal chains: the name that sorts first goes first (items are sorted by name above)
      for (let i = 0; i < n; i++) best[(1 << i) * n + i] = S[i] * BIG + pen(i, 0);
      for (let m = 1; m <= FULL; m++) {
        let pos = 0; for (let x = m; x; x &= x - 1) pos++;
        for (let l = 0; l < n; l++) {
          const cur = best[m * n + l]; if (cur === Infinity) continue;
          for (let j = 0; j < n; j++) {
            if (m & (1 << j)) continue;
            const nm = m | (1 << j), c = cur + D[l][j] * BIG + pen(j, pos);
            if (c < best[nm * n + j]) { best[nm * n + j] = c; from[nm * n + j] = l; }
          }
        }
      }
      let l = 0; for (let i = 1; i < n; i++) if (best[FULL * n + i] < best[FULL * n + l]) l = i;
      const idx = []; let m = FULL;
      while (l >= 0) { idx.push(l); const pl = from[m * n + l]; m &= ~(1 << l); l = pl; }
      idx.reverse();
      return { keys: keysOf(idx), cost: cost(start, idx.map((i) => sigs[i])), mode: 'exact' };
    }
    const left = items.map((_, i) => i), idx = []; let last = -1;
    while (left.length) {                                            // nearest-first (reduce keeps the first by name on a tie)
      const d = (i) => (last < 0 ? S[i] : D[last][i]), pick = left.reduce((a, b) => (d(b) < d(a) ? b : a));
      idx.push(pick); left.splice(left.indexOf(pick), 1); last = pick;
    }
    const len = (p) => { let c = 0; for (let i = 0; i < p.length; i++) c += i ? D[p[i - 1]][p[i]] : S[p[i]]; return c; };
    let bestLen = len(idx), improved = true, guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {                       // reverse a stretch
        const p = idx.slice(0, i).concat(idx.slice(i, j + 1).reverse(), idx.slice(j + 1)), c = len(p);
        if (c < bestLen) { idx.splice(0, n, ...p); bestLen = c; improved = true; }
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {                               // move one boss elsewhere
        if (i === j) continue;
        const p = idx.slice(), x = p.splice(i, 1)[0]; p.splice(j, 0, x); const c = len(p);
        if (c < bestLen) { idx.splice(0, n, ...p); bestLen = c; improved = true; }
      }
    }
    return { keys: keysOf(idx), cost: cost(start, idx.map((i) => sigs[i])), mode: 'heuristic' };
  }
  // "Weapon, Ring + 2 pets": what changing from build a to build b touches (for the status text)
  function describe(a, b) {
    const slots = [...new Set([...Object.keys(a.gear), ...Object.keys(b.gear)])].filter((k) => nz(a.gear[k]) !== nz(b.gear[k]));
    let pets = 0; const am = new Set(a.mains);
    b.mains.forEach((m) => { if (!am.has(m)) pets++; });
    am.forEach((m) => { if (!b.mains.includes(m)) pets++; });
    for (let i = 0; i < 2; i++) { const la = linkSet(a, i), lb = linkSet(b, i); let add = 0, gone = 0; lb.forEach((n) => { if (!la.has(n)) add++; }); la.forEach((n) => { if (!lb.has(n)) gone++; }); pets += Math.max(add, gone); }
    const parts = [...slots.slice(0, 4), ...(slots.length > 4 ? ['+' + (slots.length - 4) + ' more'] : []), ...(pets ? [pets + ' pet' + (pets === 1 ? '' : 's')] : [])];
    return parts.join(', ');
  }
  return { sigFromSel, tagSig, anySig, distance, order, cost, describe };
})();
/* PLAN-END */

const Planner = (() => {
  const cache = new Map();                                            // boss -> { at, sel } : the engine's best selection (valid while your gear / pets did not change)
  const TTL = 15 * 60000, SEARCH_MS = 90000;
  let lastLog = '', onNow = null;                                     // onNow: the build the last pick will have equipped (used when no fresh search says what is on)
  const on = () => !!(cfg.autoBuild && cfg.autoBuild.order) && Presets.available('best');
  const reset = () => { cache.clear(); lastLog = ''; onNow = null; };
  const crystalNow = () => { const c = Presets.applied().crystal; return c ? String(c).split('@')[0] : null; };
  // -> { sig, cur }   cur = the live selection (from the same search), for the starting point
  const ckey = (t) => (t.swarm ? t.low + ':swarm' : t.low + ':' + (t.monsterId != null ? t.monsterId : ''));            // a dungeon swarm is many mobs with one name: one search per kind of mob
  async function sigFor(t) {
    const w = Presets.wanted(t.low, t), crystal = w.crystal != null && w.crystal !== '__best' ? w.crystal : null;   // auto crystals follow the gear: the gear distance already counts them
    if (w.best) {
      let hit = cache.get(ckey(t)), cur = null;
      if (!hit || Date.now() - hit.at > TTL) {
        let r = null; const mob = await Presets.engineMob(t);
        try { r = mob ? await withTimeout(Promise.resolve(Core.call('build.best', mob, { mode: OPT_MODE })), SEARCH_MS, null) : null; } catch (_) { r = null; }
        if (r && r.timing && !r.timing.cached) log(`⏱ searched ${esc(t.name)}: ${Presets.timingText(r.timing)}`, 'info');
        if (r && r.ok !== false && r.best && r.best.sel) { hit = { at: Date.now(), sel: r.best.sel }; if (cache.size > 200) cache.clear(); cache.set(ckey(t), hit); cur = r.current && r.current.sel; }
        else hit = null;
      }
      if (hit) return { sig: Plan.sigFromSel(hit.sel, crystal), cur };
      return { sig: Plan.tagSig('unknown:' + t.low, crystal), cur: null };              // no answer from the engine: treated as a full switch
    }
    if (w.gear || w.pet) return { sig: Plan.tagSig('gear:' + (w.gear || '-') + '/pet:' + (w.pet || '-'), crystal), cur: null };
    return { sig: Plan.anySig(crystal), cur: null };                                     // keep-equipped: costs nothing wherever it runs
  }
  // list = candidates(). Returns the boss to fight next (the one that is cheapest to reach from the build that is on). Never throws: on any trouble it is list[0], the old behaviour.
  async function pick(list, curLow) {
    if (!on() || list.length < 2) return list[0];
    const keep = curLow ? list.find((t) => t.low === curLow) : null;
    if (keep) return keep;                                                              // finish the boss you are on: leaving it is a build change too
    try {
      // Every boss that has no fresh search yet costs one Build Engine search (up to a minute or two each, one after another: the engine does
      // one at a time). Searches are kept for 15 min, so the next pick is instant. The status shows which boss is being searched.
      const seenK = new Set(), stale = list.filter((t) => { const k = ckey(t); if (seenK.has(k) || !Presets.wanted(t.low, t).best || (cache.get(k) || {}).at > Date.now() - TTL) return false; seenK.add(k); return true; });
      if (stale.length) { log(`🧭 planning the order for ${list.length} bosses (${stale.length} to search)…`, 'info'); await Promise.all(stale.map((t) => Presets.engineMob(t).catch(() => null))); }
      const label = (t) => (t.name || t.low).split(/[ ,]/)[0], names = stale.map((t, i) => `${label(t)} (${i + 1}/${stale.length})`);
      Prog.start('Planning the build order', names, 'PLANNING');
      // Bosses that need the very same build are ONE stop (15 Gribbles = one build, fought back to back), so the order is a real shortest chain
      // over the different builds only, and equal builds always sit together. Within a stop: by name.
      const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { o[k] = canon(v[k]); return o; }, {}) : v);
      const groups = new Map(), wild = []; let fresh = null;
      for (const t of list) {
        const si = stale.indexOf(t); if (si >= 0) Prog.at(names[si]);
        const r = await sigFor(t);
        if (r.cur && !fresh) fresh = Plan.sigFromSel(r.cur, crystalNow());
        if (r.sig.any) { wild.push(t); continue; }
        const fp = JSON.stringify(canon(r.sig)); if (!groups.has(fp)) groups.set(fp, { sig: r.sig, ts: [], fp }); groups.get(fp).ts.push(t);
      }
      const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : String(a.instanceId || '').localeCompare(String(b.instanceId || ''), undefined, { numeric: true }) || (a.monsterId > b.monsterId ? 1 : a.monsterId < b.monsterId ? -1 : 0));
      const gl = [...groups.values()]; gl.forEach((g) => { g.ts.sort(byName); g.key = (g.ts[0].name || g.ts[0].low) + '|' + g.fp; });
      const start = fresh || onNow;
      const res = Plan.order(gl.map((g) => ({ key: g.key, sig: g.sig })), start);
      const byKey = new Map(gl.map((g) => [g.key, g]));
      const stops = res.keys.map((k) => byKey.get(k)).filter(Boolean);
      const seq = wild.slice().sort(byName).concat(...stops.map((g) => g.ts));
      // "Gribbles ×15 → Oceanus": the same boss in a row is one entry
      const parts = []; seq.forEach((t) => { const n = label(t), l = parts[parts.length - 1]; if (l && l.n === n) l.c++; else parts.push({ n, c: 1 }); });
      // res.cost is a score, not a step count: one per gear slot / pet / link that differs (each is an unequip + equip, so more real steps), crystals and sigils are not in it,
      // and a saved-preset build or a boss with no search result counts a flat 20 against any other build. So the number is only quoted when every build was searched.
      const sized = gl.every((g) => !g.sig.tag) && !(start && start.tag);
      const sizeTxt = sized ? `about ${res.cost} gear / pet change${res.cost === 1 ? '' : 's'}, each several steps; crystals and sigils not counted` : 'size of each switch not known: saved presets or no search result';
      const line = parts.map((x) => (x.c > 1 ? `${x.n} ×${x.c}` : x.n)).join(' → ') + ` (${sizeTxt}${res.mode === 'heuristic' ? ', nearest-first' : ''})`;
      if (line !== lastLog) { lastLog = line; log('🧭 build order: ' + esc(line), 'ok'); }
      const first = seq[0] || list[0], fg = stops.find((g) => g.ts.includes(first));
      if (fg) onNow = fg.sig;                                                              // the engine is about to put this build on
      return first;
    } catch (e) { log('⚠️ build planner: ' + esc((e && e.message) || String(e)) + ' — using your order', 'warn'); return list[0]; }
    finally { Prog.end(); }
  }
  return { on, pick, reset };
})();

/* ---- side-mob / shielded-boss support (TOGGLE in Settings, off by default: it should not be needed) --------------------
 * A shielded boss rejects the class skill ("divine shield" / "couldn't pierce"). With the toggle on this is fully automatic:
 * we remember the boss is shielded and cast ONLY the class skill on a live regular mob (never a boss): first one in an open
 * normal dungeon (Shadowbridge), else one on the boss's wave page. The damage attack always goes to the real boss.
 * No per-boss setting, no picker.
 */
const SideMob = (() => {
  const shStore = Core.store(ID + '-shielded', { def: [] });
  const shielded = new Set(shStore.get() || []);
  const saveSh = () => { let a = [...shielded]; if (a.length > 300) { a = a.slice(-300); shielded.clear(); a.forEach((k) => shielded.add(k)); } shStore.set(a); };
  const SHIELD_RE = /divine shield|couldn'?t pierce|cannot pierce/i;
  const isShieldMsg = (m) => SHIELD_RE.test(String(m == null ? '' : m));
  const keyOf = (t) => (t.kind || 'wave') + ':' + t.monsterId + (t.instanceId ? ':' + t.instanceId : '');
  const modeOf = () => 'auto';                                      // always: divert once the server says the boss is shielded
  const eligible = (t) => !!cfg.sideMob.enabled && modeOf(t.low) !== 'normal';
  const isShielded = (t) => shielded.has(keyOf(t));
  const mark = (t) => { const k = keyOf(t); if (!shielded.has(k)) { shielded.add(k); saveSh(); } };
  let cache = null; const joined = new Map();

  async function waveMob(t) {
    const loc = bossLoc(t.low); if (!loc) return null;
    let html; try { html = await Lane.run(() => netText(`/active_wave.php?gate=${loc.gate}&wave=${loc.wave}`, { ttl: 15000, key: `ma:wave:${loc.gate}:${loc.wave}` }, 'alive')); } catch (_) { return null; }
    const doc = parseHtml(html); if (Guard.pageState(doc) !== 'ok') return null;
    for (const card of doc.querySelectorAll('.monster-container .monster-card, .monster-card')) {
      if (!Scan.cardAlive(card)) continue;
      const id = Scan.cardId(card); if (!id || String(id) === String(t.monsterId)) continue;
      const name = (card.dataset.name || '').trim().toLowerCase();
      if (!name || Roster.get(name)) continue;                          // never a boss
      const mob = { kind: 'wave', monsterId: String(id), name: card.dataset.name || 'wave mob', low: name };
      if (!shielded.has(keyOf(mob))) return mob;
    }
    return null;
  }
  async function find(t) {
    const now = Date.now();
    if (cache && cache.exp > now && keyOf(cache.mob) !== keyOf(t) && !shielded.has(keyOf(cache.mob))) return cache.mob;
    let mob = null;
    try { if (Dungeons.sideMobs) mob = await Dungeons.sideMobs(keyOf(t), shielded); } catch (_) { /* fall back to a wave mob */ }
    if (!mob) { mob = await waveMob(t); if (mob) log(`🌊 no dungeon mob for the pierce — using wave mob ${esc(mob.name)}`, 'info'); }
    if (mob) cache = { mob, exp: now + 30000 };
    else log('⚠️ no usable side mob (all dungeon / wave mobs empty, shielded or locked)', 'warn');
    return mob;
  }
  const forgetCache = () => { cache = null; };
  const targetFields = (m) => (m.kind === 'dungeon' ? { dgmid: m.monsterId, instance_id: m.instanceId, location_id: m.locationId } : { monster_id: m.monsterId });
  // a side mob must be joined before it takes a cast (kept for 60 s; rejoin after an inactivity kick)
  async function join(m, force) {
    const k = keyOf(m);
    if (!force && (joined.get(k) || 0) > Date.now()) return true;
    const u = uid(); if (!u) return false;
    const r = await Act.run(() => postForm(m.kind === 'dungeon' ? '/dungeon_join_battle.php' : '/user_join_battle.php',
      m.kind === 'dungeon' ? { dgmid: m.monsterId, instance_id: m.instanceId, user_id: u, location_id: m.locationId } : { monster_id: m.monsterId, user_id: u }), cfg.minActionGapMs);
    if (r.ok) joined.set(k, Date.now() + 60000);
    return r.ok;
  }
  const isRejoin = (m) => /removed due to inactivity|rejoin the battle/i.test(String(m || ''));
  return { isShieldMsg, eligible, isShielded, mark, find, forgetCache, join, isRejoin, targetFields, keyOf, modeOf, shielded: () => shielded.size, forget: () => { shielded.clear(); saveSh(); cache = null; } };
})();

/* ---- the attack engine -------------------------------------------------------------------------------------------
 * One loop, owned by the MAIN tab. Every pass: (1) scan whatever is due (wave pages are scanned WHILE fighting too, so a second
 * spawn never waits for the first), (2) pick the first alive + uncapped target in priority order, (3) one swing.
 * A swing is join -> class skill -> attack, exactly the 3.0.0 request shapes. Every failure has a reason and a wait; a rejected
 * reply is never retried instantly.
 */
const Engine = (() => {
  let token = 0, loopRunning = false, forceScan = true, current = null, curLow = '', idleSince = 0, wake = false, idleRestoreAt = 0;
  let skillOffUntil = 0, stallLogAt = 0, lastFightAt = 0;
  const skip = new Map(), fails = new Map(), capLogged = new Set();
  const joinedMon = new Set();                                      // monsters joined this run: the join is sent once, before the first swing, then only again after a "removed due to inactivity" reply
  const live = (tk) => tk === token && Run.active();
  async function sleepLive(tk, ms) {
    const end = Date.now() + ms;
    while (live(tk) && !wake && Date.now() < end) await sleep(Math.min(500, Math.max(0, end - Date.now())));
    wake = false;
  }
  const tfields = (t) => (t.kind === 'dungeon' ? { dgmid: t.monsterId, instance_id: t.instanceId, location_id: t.locationId } : { monster_id: t.monsterId });
  // ---- build change in progress (Core.tx 'loadout') -------------------------------------------------------------------
  // While gear / pets / crystals are being rewritten (a human preset click, another tab, the Build Engine) no join, skill or attack is
  // sent: the swing would hit a half-built loadout. Our own Presets.ensure runs between swings, so it never waits on itself.
  // Without Core.tx (older Core) there is nothing to wait for. The wait is time-boxed; after that the request is not sent and the
  // normal failure path (wait, retry) takes over.
  const BUILD_WAIT_MS = 180000;
  const buildBusy = () => { try { return Core.tx && typeof Core.tx.busy === 'function' ? Core.tx.busy('loadout') : null; } catch (_) { return null; } };
  let buildWake = null;
  if (typeof Core.on === 'function') Core.on('loadout:end', () => { if (buildWake) buildWake(); });
  async function holdForBuild(tk) {
    if (!buildBusy()) return true;
    const b = buildBusy();
    log('⏸ build change in progress, waiting' + (b && b.owner && b.owner !== 'unknown' ? ' (' + esc(b.owner) + ')' : ''), 'info'); Diag.skip('build-change', 'a gear / pet / crystal change is running');
    const end = Date.now() + BUILD_WAIT_MS;
    while (live(tk) && buildBusy()) {
      if (Date.now() >= end) { log('⚠️ build change still running after ' + Math.round(BUILD_WAIT_MS / 60000) + ' min — not swinging', 'warn'); return false; }
      await new Promise((res) => { const to = setTimeout(res, 750); buildWake = () => { clearTimeout(to); res(); }; });   // woken by loadout:end, else a short poll
      buildWake = null;
    }
    return live(tk);
  }
  const HELD = { ok: false, status: 0, text: '', json: null, held: true };       // what act() answers when the build never settled
  const act = (t, fn, gap) => { const tk = token; return Act.run(async () => ((await holdForBuild(tk)) ? fn() : HELD), t.kind === 'dungeon' ? 0 : gap); };
  const remPct = (cap, dealt) => (cap > 0 ? (Math.max(0, cap - dealt) / cap * 100).toFixed(1) : '0');
  let lastWarn = { msg: '', at: 0 };
  const warnOnce = (msg) => { if (lastWarn.msg !== msg || Date.now() - lastWarn.at > 30000) { lastWarn = { msg, at: Date.now() }; log(msg, 'warn'); } };

  // one cast of the class skill (optionally redirected to a side mob). Returns { used, total (of the cast target), shield, stop }
  async function castSkill(t, cs, tk, target) {
    const r = await act(t, () => postForm('/damage.php', Object.assign(SideMob.targetFields(target), { skill_id: cs.id, stamina_cost: 1 })), cfg.minActionGapMs);
    if (!live(tk)) return { stop: true };
    const j = r.json || {}, msg = String(j.message || j.error || '');
    if (j.status === 'success' || j.totaldmgdealt !== undefined) {
      const mana = j.mana !== undefined ? j.mana : j.mp; Me.mp = mana !== undefined && mana !== null ? parseNum(mana) : Math.max(0, Me.mp - cs.cost);
      try { Core.me.fromAttack(j); } catch (_) { /* */ }
      return { used: true, total: parseNum(j.totaldmgdealt, NaN) };
    }
    return { used: false, msg, cr: classifyReject(msg || JSON.stringify(j)), r };
  }

  // "Your damage" minus "Phase DMG" on the boss's own page = what was dealt before this phase (0 for phase 1, or when the page has no Phase DMG chip)
  async function phaseBase(t) {
    const def = Roster.get(t.low), e = Board.get(t.low);
    if (!e || !def || def.kind !== 'wave' || Roster.members(def).indexOf(def) < 1) return 0;
    if (Board.baseKnown(t.low)) return Board.base(t.low);
    try {
      const html = await netText(t.kind === 'dungeon' ? `/battle.php?dgmid=${encodeURIComponent(t.monsterId)}&instance_id=${encodeURIComponent(t.instanceId)}` : `/battle.php?id=${encodeURIComponent(t.monsterId)}`, { force: true, ttl: 0 });
      if (Guard.pageState(html) !== 'ok') return 0;
      const doc = parseHtml(html), el = doc.getElementById('yourDamageValue'), chip = Array.from(doc.querySelectorAll('.chip')).find((c) => /^phase dmg/i.test((c.textContent || '').trim()));
      const mine = el ? parseNum(el.textContent, null) : null, ph = chip ? parseNum(chip.textContent.replace(/^[^:]*:/, ''), null) : null;
      if (mine == null || (chip && (ph == null || ph > mine))) return 0;               // unreadable: try again next swing
      const base = chip ? mine - ph : 0;
      Board.patch(t.low, { phBase: base, phBaseFor: String(t.monsterId) });
      if (base > 0) log(`📐 ${esc(t.name)}: ${fmtNum(base)} was dealt before this phase, so its cap counts only damage from here`, 'info');
      return base;
    } catch (_) { return 0; }
  }

  // JOIN: once per monster. A reply that never arrived is not remembered (the next swing joins again); a death reply ends the target.
  async function ensureJoined(t, tk, again) {
    const jk = targetKey(t), userId = uid();
    if (!again && joinedMon.has(jk)) return { ok: true };
    for (let i = 0; i < 2; i++) {
      const jr = await act(t, () => postForm(t.kind === 'dungeon' ? '/dungeon_join_battle.php' : '/user_join_battle.php',
        t.kind === 'dungeon' ? { dgmid: t.monsterId, instance_id: t.instanceId, location_id: t.locationId } : { monster_id: t.monsterId, user_id: userId }), cfg.minActionGapMs);
      if (!live(tk)) return { ok: false, reason: 'halt' };
      if (jr.text && /invalid monster|already dead/i.test(jr.text)) return { ok: false, reason: 'dead' };
      if (jr.text && AF_MSG.test(jr.text)) { if (await AF.pauseIfNeeded()) continue; return { ok: false, reason: 'autofarm' }; }
      if (jr.status === 0) { warnOnce('⚠️ join request failed: ' + esc(jr.text)); return { ok: true }; }
      if (joinedMon.size > 300) joinedMon.clear();
      joinedMon.add(jk); return { ok: true };
    }
    return { ok: false, reason: 'autofarm' };
  }

  async function swing(t, tk) {
    const raw = bossCap(t.low), cap = raw + await phaseBase(t); let cur = Board.dealt(t);
    if (!(raw > 0) || cur >= cap) return { ok: false, reason: 'capped' };
    const userId = uid();
    if (!userId) return { ok: false, reason: 'auth' };

    // 1) JOIN (once per monster; see ensureJoined)
    const jn = await ensureJoined(t, tk, false);
    if (!jn.ok) return jn;

    // 2) CLASS SKILL (optional bonus hit; mana is refilled first when it is low)
    if (!Me.stamKnown()) { try { await syncMe(); } catch (_) { /* */ } }
    const cls = cfg.useClassSkill ? effectiveClass() : null, cs = cls ? CLASS_SKILLS[cls] : null;
    const wb = pickTier(t.low, Math.max(0, cap - cur), cfg.maxTier, Me.stam()) === 'WORLD_BREAKER';   // the class skill is only cast before World Breaker
    let skillUsed = false;
    if (cs && wb && Date.now() >= skillOffUntil) {
      if (Me.mpKnown && (Me.mp <= cfg.mana.threshold || Me.mp < cs.cost)) await Potions.refillMana('auto', cs.cost);
      if (!live(tk)) return { ok: false, reason: 'halt' };
      if (Me.mp >= cs.cost || !Me.mpKnown) {
        const eligible = SideMob.eligible(t);
        let target = t, side = null;
        if (eligible && (SideMob.modeOf(t.low) === 'shielded' || SideMob.isShielded(t))) {
          side = await SideMob.find(t);
          if (side) { target = side; log(`🛡→🐀 ${esc(t.name)} shielded — casting ${cs.label} on side mob ${esc(side.name)} #${esc(side.monsterId)}`, 'skill'); }
          else if (SideMob.modeOf(t.low) === 'shielded') warnOnce(`🛡 ${esc(t.name)}: targeting is "shielded" but no side mob was found — casting on the boss`);
        }
        for (let attempt = 1; attempt <= 2 && live(tk); attempt++) {
          if (side && !(await SideMob.join(side, false))) { side = null; target = t; }
          const c = await castSkill(t, cs, tk, target);
          if (c.stop) return { ok: false, reason: 'halt' };
          if (c.used) {
            if (!side && c.total > cur) { cur = c.total; Board.confirm(t, c.total); }
            log(`🔮 ${cs.label} → ${side ? 'side mob ' + esc(side.name) : esc(t.name)}`, 'skill'); skillUsed = true; break;
          }
          if (c.cr.reason === 'autofarm') { if (await AF.pauseIfNeeded()) continue; return { ok: false, reason: 'autofarm' }; }
          if (!side && SideMob.isRejoin(c.msg)) { const j = await ensureJoined(t, tk, true); if (!j.ok) return j; continue; }
          if (SideMob.isShieldMsg(c.msg)) {
            if (!side) {
              SideMob.mark(t);
              if (eligible) { side = await SideMob.find(t); if (side) { target = side; log(`🛡 ${esc(t.name)} shielded — diverting ${cs.label} to ${esc(side.name)}`, 'skill'); continue; } }
              warnOnce(`🛡 ${esc(t.name)} shielded — no side mob to pierce with`); break;
            }
            SideMob.mark(side); SideMob.forgetCache(); side = await SideMob.find(t);
            if (side) { target = side; continue; }
            warnOnce(`🛡 no unshielded side mob left for ${esc(t.name)}`); break;
          }
          if (side && SideMob.isRejoin(c.msg)) { await SideMob.join(side, true); continue; }
          if (c.cr.reason === 'cooldown') { await sleepLive(tk, cfg.skillToAttackGapMs); continue; }
          if (c.cr.reason === 'mp') { skillOffUntil = Date.now() + 30000; Diag.skip('skill-no-mana', 'class skill paused 30s'); break; }
          if (c.cr.reason === 'duel-phase' || c.cr.reason === 'dead' || c.cr.reason === 'player-dead') return Object.assign({ ok: false }, c.cr);
          break;
        }
      } else Diag.skip('skill-skipped-low-mp', `${Me.mp}/${cs.cost}`);
    }
    const attackGap = skillUsed ? cfg.skillToAttackGapMs : (cs && wb ? 600 : 120);

    // 3) ATTACK (tier downgrade until the estimated hit fits what is left under the cap and the stamina on hand)
    if (!Me.stamKnown()) { try { await syncMe(); } catch (_) { /* */ } }
    let tier = pickTier(t.low, Math.max(0, cap - cur), cfg.maxTier, Me.stam()), afTry = 0, rejoinTry = 0;
    for (let attempt = 1; attempt <= 3 && live(tk); attempt++) {
      if (Me.stam() < SKILLS[tier].cost) {
        if (!(await Potions.refillStamina())) return { ok: false, reason: 'stam' };
        tier = pickTier(t.low, Math.max(0, cap - cur), cfg.maxTier, Me.stam());
      }
      const pre = cur;
      const r = await act(t, () => postForm('/damage.php', Object.assign(tfields(t), { skill_id: SKILLS[tier].id, stamina_cost: SKILLS[tier].cost })), attackGap);
      if (!live(tk)) return { ok: false, reason: 'halt' };
      const j = r.json || {};
      if (j.status === 'success' || j.totaldmgdealt !== undefined) {
        const raw = parseNum(j.damage, 0), total = Number.isFinite(parseNum(j.totaldmgdealt, NaN)) && j.totaldmgdealt !== undefined ? parseNum(j.totaldmgdealt) : pre + raw;
        const perHit = total > pre ? total - pre : raw;          // the confirmed delta, not j.damage (it has reported 0 while the total climbed)
        DmgProfile.record(t.low, tier, perHit);
        stats.hits++; stats.dmg += perHit;
        Me.fromAttack(j);
        Board.confirm(t, total); cur = Math.max(cur, total);
        fails.delete(targetKey(t));
        log(`${skillUsed ? '🔮 ' + (cs ? cs.label : 'skill') + ' + ' : ''}⚔️ ${esc(t.name)} · ${SKILLS[tier].label} · hit ${fmtNum(perHit)} · total ${fmtNum(total)} · rem ${remPct(cap, cur)}%`, 'dmg', undefined, { bn: t.name, bp: remPct(cap, cur) });
        UI.dirty('status');
        return { ok: true, perHit, total, tier };
      }
      const msg = String(j.message || j.error || (r.status === 0 ? r.text : '') || JSON.stringify(j));
      const cr = classifyReject(msg);
      if (cr.reason === 'autofarm') { if (afTry++ < 2 && (await AF.pauseIfNeeded())) { attempt--; continue; } return { ok: false, reason: 'autofarm' }; }   // server auto-farm was on: pause it, swing again straight away
      if (SideMob.isRejoin(msg) && rejoinTry++ < 2) { const j = await ensureJoined(t, tk, true); if (!j.ok) return j; attempt--; continue; }   // kicked for inactivity: join again, swing again
      if (SideMob.isShieldMsg(msg)) {
        SideMob.mark(t);
        if (cs && SideMob.eligible(t)) {
          const side = await SideMob.find(t);
          if (side && (await SideMob.join(side, false))) {
            const c = await castSkill(t, cs, tk, side);
            if (c.stop) return { ok: false, reason: 'halt' };
            if (c.used) { log(`🛡→🐀 buffed via side mob ${esc(side.name)} — retrying ${SKILLS[tier].label} on ${esc(t.name)}`, 'skill'); await sleepLive(tk, 250); attempt--; continue; }
            if (SideMob.isShieldMsg(c.msg)) { SideMob.mark(side); SideMob.forgetCache(); }
          }
        }
        warnOnce(`🛡 ${esc(t.name)} blocked — the shield was not pierced`);
        return { ok: false, reason: 'shielded', backoffMs: 3000 };
      }
      if (cr.reason === 'stam') {                                   // our stamina number was stale: ask the server, then re-pick
        try { await syncMe(); } catch (_) { /* */ }
        const t2 = pickTier(t.low, Math.max(0, cap - cur), cfg.maxTier, Me.stam());
        if (t2 === tier && Me.stam() < SKILLS[tier].cost) { if (!(await Potions.refillStamina())) return { ok: false, reason: 'stam' }; }
        tier = pickTier(t.low, Math.max(0, cap - cur), cfg.maxTier, Me.stam()); continue;
      }
      if (cr.reason === 'cooldown') { if (attempt < 3) { await sleepLive(tk, cr.backoffMs); continue; } return Object.assign({ ok: false }, cr); }
      if (cr.reason === 'dead' || cr.reason === 'player-dead' || cr.reason === 'duel-phase') return Object.assign({ ok: false }, cr);
      if (r.status === 0) { if (attempt < 3) { await sleepLive(tk, 500); continue; } return { ok: false, reason: 'net', backoffMs: 800, detail: r.text }; }
      return { ok: false, reason: cr.reason, backoffMs: cr.backoffMs || 800, detail: msg };
    }
    return { ok: false, reason: 'unknown', backoffMs: 800 };
  }

  async function onReject(t, res, tk) {
    const low = t.low, loc = bossLoc(low);
    switch (res.reason) {
      case 'halt': return;
      case 'capped': {
        const k = targetKey(t);
        if (!capLogged.has(k)) { capLogged.add(k); if (capLogged.size > 400) capLogged.clear(); log(`✅ ${esc(t.name)} capped (${fmtNum(Math.max(0, Board.dealt(t) - Board.base(low)))}/${fmtNum(bossCap(low))})`, 'ok'); }
        if (t.swarm) Board.dropSwarm(t);
        return;
      }
      case 'dead':
        log(`⏭️ ${esc(t.name)} is dead`, 'info');
        if (t.swarm) Board.dropSwarm(t); else Board.patch(low, { alive: false });
        if (t.kind === 'wave' && loc) await Lane.run(() => Scan.page(loc.gate, loc.wave));     // the page knows the respawn time
        else if (t.kind === 'dungeon') await Dungeons.refresh([low]);
        return;
      case 'auth': Guard.fault('signedout', 'no login cookie'); return;
      case 'player-dead': {
        Me.hp = 0; UI.dirty('status');
        if (!(await Potions.heal('player reported dead'))) { Run.stop('dead with no usable HP potion'); return; }
        await sleepLive(tk, 700); return;
      }
      case 'stam': {
        try { await Loot.onStamStall(); } catch (e) { log('⚠️ stamina-stall loot: ' + e.message, 'warn'); }
        try { await syncMe(); } catch (_) { /* */ }
        if (Me.stam() >= SKILLS.SLASH.cost) return;                  // a level-up from loot refilled it: never really stalled
        // stamina only comes back on the hour (Core.me.secondsToTick): wait for that, not for a request every 2.5 s
        const secs = (() => { try { return Core.me.secondsToTick(); } catch (_) { return 60; } })();
        const wait = Math.min(60000, Math.max(5000, secs * 1000 + 1500));
        Status.set('NO STAMINA');
        if (Date.now() - stallLogAt > 600000) { stallLogAt = Date.now(); log(`⏳ out of stamina (${Me.stam()}/${Me.maxStam()}) and no potion — waiting for the next regen (${fmtDur(secs * 1000)})`, 'warn'); }
        Diag.skip('no-stamina', `${Me.stam()}/${Me.maxStam()} — regen in ${fmtDur(secs * 1000)}`);
        await sleepLive(tk, wait); return;
      }
      case 'duel-phase': {
        log(`⚔️ ${esc(t.name)} requires a Phase Duel`, cfg.autoDuel && Kernel.isOn('duels') && Duels.fight ? 'info' : 'warn');
        const now = Date.now();
        Board.patch(low, { needsDuel: true, needsDuelAt: now, duelRetryAt: now + 60000 });
        if (cfg.autoDuel && Kernel.isOn('duels') && Duels.fight) {
          Status.set('DUEL');
          const won = await Duels.fight(t, () => live(tk));
          if (won === null) return;                                  // halted / not possible: the retry timer holds it back
          if (won) { Board.patch(low, { needsDuel: false, duelRetryAt: 0 }); log(`✅ Phase Duel for ${esc(t.name)} won — resuming`, 'ok'); try { await Scan.one(low); } catch (_) { /* the next regular scan finds the new phase */ } }   // only this boss's page: the new phase shows up there, the other waves did not change
          else log(`⚠️ Phase Duel for ${esc(t.name)} not won — retrying in 60s`, 'warn');
        } else Diag.skip('duel-needed', `${t.name}: auto-duel is off`);
        return;
      }
      case 'shielded': await sleepLive(tk, res.backoffMs || 3000); return;
      case 'autofarm':
        if (Farm.busy()) { await sleepLive(tk, 3000); return; }          // a task's auto-farm run is going: wait, do not fight it
        warnOnce(cfg.autoFarmControl ? '⛔ the site says Auto-Farm is on and pausing it failed' : '⛔ the site says Auto-Farm is on — turn it off, or enable "Pause server auto-farm" in Settings');
        Diag.skip('auto-farm-on', 'the site refuses attacks while its Auto-Farm is on'); await sleepLive(tk, 3000); return;
      default: {                                                      // unknown / net / mp / cooldown that ran out: log ONCE, then wait
        const k = targetKey(t), n = (fails.get(k) || 0) + 1; fails.set(k, n);
        warnOnce(`⚠️ ${esc(t.name)}: ${res.reason}${res.detail ? ' — ' + esc(String(res.detail).slice(0, 140)) : ''} (try ${n})`);
        Diag.skip('attack-' + res.reason, `${t.name}: ${String(res.detail || '').slice(0, 100)}`);
        if (n >= 4) { skip.set(k, Date.now() + 60000); fails.delete(k); log(`⏸️ ${esc(t.name)} skipped for 60s after ${n} failed swings`, 'warn'); }
        await sleepLive(tk, Math.max(res.backoffMs || 0, 800));
      }
    }
  }

  async function loop(tk) {
    Status.set('RUNNING'); Work.set('scan', 'Loading your stats…');
    await Promise.all([withTimeout(syncMe().catch(() => {}), 10000), withTimeout(Me.refresh(0).catch(() => {}), 10000)]);   // bounded: a slow reply can no longer park the start
    Work.clear('scan');
    if (!cfg.detectedClass) detectClass().catch(() => {});
    while (live(tk)) {
      try {
        if (Guard.isFaulted()) { await sleepLive(tk, 2000); continue; }
        if (Lane.busy()) { await sleepLive(tk, 500); continue; }          // the graveyard scan has the site's cookie mode: wait for it
        Relics.refresh(); if (forceScan || Scan.anyDue()) { const f = forceScan; forceScan = false; if (f) Status.set('SCANNING'); await Scan.run(f); if (!live(tk)) break; }
        const now = Date.now();
        const list = candidates().filter((t) => !((skip.get(targetKey(t)) || 0) > now));
        if (!list.length) {
          current = null; curLow = '';
          if (!idleSince) idleSince = now;
          Status.set('WAITING');
          Diag.skip('no-target', `${cfg.targets.length} selected — none alive and under its cap`);
          if (now - idleSince > 15000) await AF.resumeIfWePaused('nothing to fight');
          if (now - idleSince > 20000 && now - idleRestoreAt > 300000 && Tab.isMain() && Presets.origin.get()) {   // nothing queued and nothing in action: your own build goes back (a failed try waits 5 min)
            idleRestoreAt = now; await Presets.restore('nothing to fight'); if (!live(tk)) break;
          }
          const next = Scan.nextDueIn();
          await sleepLive(tk, Math.min(5000, Math.max(500, Number.isFinite(next) ? next : 5000)));
          continue;
        }
        idleSince = 0;
        const t = await Planner.pick(list, curLow);
        if (!live(tk)) break;
        if (t.low !== curLow) {
          current = t; curLow = t.low;
          log(`🎯 target: ${esc(t.name)} (cap ${fmtNum(t.cap)}, dealt ${fmtNum(t.userDmg)})`, 'ok'); Relics.warn(t);
          try { Core.emit('automator:target', { name: t.name, low: t.low, kind: t.kind, cap: t.cap }); } catch (_) { /* */ }
          await Presets.ensure(t.low, t);
          if (!live(tk)) break;
        } else current = t;
        Status.set('FIGHTING');
        await Me.refresh(15000);
        if (Potions.hpTrip()) await Potions.heal(`HP ${Me.hp}/${Me.maxHp}`);
        stats.cycles++; lastFightAt = Date.now();
        const res = await swing(t, tk);
        if (!live(tk)) break;
        if (res.ok) {
          const gap = t.kind === 'dungeon' ? cfg.dungeonAttackDelayMs : cfg.attackDelayMs;
          if (gap > 0) await sleepLive(tk, gap);
        } else await onReject(t, res, tk);
      } catch (e) {
        log(`❌ engine error: ${e.message} — continuing in 5s`, 'err'); Diag.skip('engine-error', e.message);
        await sleepLive(tk, 5000);
      }
    }
    if (tk === token) loopRunning = false;
  }

  function start(force) {
    if (force) forceScan = true;
    if (loopRunning || !Run.active() || isDuelPage()) { poke(); return; }
    loopRunning = true; token++; idleSince = 0; joinedMon.clear();
    loop(token).catch((e) => { log('❌ engine stopped: ' + e.message, 'err'); loopRunning = false; });
  }
  function halt() { token++; loopRunning = false; current = null; curLow = ''; wake = true; joinedMon.clear(); }
  function poke(force) { if (force) forceScan = true; wake = true; }
  return { start, halt, poke, current: () => current, isLooping: () => loopRunning, scanNow: () => poke(true), clearSkips: () => { skip.clear(); fails.clear(); } };
})();

/* ===================================================================================================================
 * PART 2 — DUNGEONS (swappable: switch the part off, or delete this block, and the wave bosses keep working)
 * Castle of the Fallen Prince bosses (+ Khaal's second phase), the Shadowbridge Gribble swarm, mobs for the shield pierce,
 * and the dungeon pages the graveyard reads. NOT the cube / Polyhedral Crucible: Cube Suite owns it completely.
 * ================================================================================================================ */
const SHADOW_TERR = {
  1: { name: 'Brood Pits', mobs: ['Krak One-Horn', 'Nib Wickfingers', 'Orc Stone-Rend', 'Skrit Gear', 'Vorga Ash-Shaman'] },
  2: { name: 'Plunder Warrens', mobs: ['Gribble Junk-Magus', 'Makra the Mireborn', 'Shagra Bone-Singer', 'Talla Flint-Stem', 'Urzul Iron-Tusks'] },
  3: { name: 'Shattered Stone Causeways', mobs: ['Droknar Night-Blade', 'Hruk Forge-Eater', 'Pip Tanglefoot', 'Rukka The Wolf Raider', 'Zorgra Frost-Vein'] },
  4: { name: 'Territory Center', mobs: ['Brog Skull', 'Gorvash the Stone-Ram', 'Gribble Junk-Magus', 'Rukka The Wolf Raider', 'Tharka Blood-Howl'] },
};
const SHADOW_BOSS_LOC = 5, SHADOW_LOCS = [1, 2, 3, 4, SHADOW_BOSS_LOC];
const CUBE_BOSS_LOC = 14, CUBE_LOCS = [11, 12, 13, 14];   // the Cube's PvE rooms (Cube Suite: Gate Prism, Ash Lane, Crown Lens, Zenith Lock = boss). Known ids: no map read needed
// The other Shadowbridge mob types, one entry per NAME (a mob seen in two territories is one entry that covers both). Not loaded unless
// "Show all mobs" is on (cfg.shadowAll) or the entry is ticked: the Gribbles and the boss are the Shadowbridge list.
const shadowExtras = (() => {
  const by = new Map();
  Object.entries(SHADOW_TERR).forEach(([loc, t]) => t.mobs.forEach((m) => { if (/gribble/i.test(m)) return; const e = by.get(m) || { mob: m, locs: [], terr: [] }; e.locs.push(+loc); e.terr.push(t.name); by.set(m, e); }));
  return [...by.values()];
})();
function setShadowExtras(on) {
  shadowExtras.forEach((e) => {
    const name = e.mob, low = name.toLowerCase();
    if (on || cfg.targets.includes(low)) {
      if (!Roster.get(low)) Roster.add({ name, defaultCap: 1e6, kind: 'dungeon-swarm', dtype: 'easy', extra: true, locationId: e.locs[0], locationIds: e.locs, terr: e.terr.join(' + '),
        swarmMatch: new RegExp('^\\s*' + e.mob.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i') });
    } else if (Roster.get(low)) Roster.remove(low);
  });
}
(function seedDungeonRoster() {
  [
    { name: 'The Goblin Royal Vizier', defaultCap: 2e9, kind: 'dungeon', locationId: 6, dtype: 'hard' },
    { name: 'Vorrak the Bloodbound Berserker', defaultCap: 2e9, kind: 'dungeon', locationId: 7, dtype: 'hard' },
    { name: 'Grimgrowl the Chimera', defaultCap: 2e9, kind: 'dungeon', locationId: 8, dtype: 'hard' },
    { name: 'Drazhul The Broken Crown', defaultCap: 2e9, kind: 'dungeon', locationId: 9, dtype: 'hard' },
    { name: 'Khaal The Abomination Prince', defaultCap: 3e9, kind: 'dungeon', locationId: 10, dtype: 'hard', mapGated: true },
    { name: 'Gribbles', defaultCap: 1e6, kind: 'dungeon-swarm', dtype: 'easy', locationIds: [2, 4], swarmMatch: /gribble/i },
    { name: 'Prince Grixkar The Hybrid', defaultCap: 3e9, kind: 'dungeon', locationId: 5, dtype: 'easy', mapGated: true },
  ].forEach((d) => Roster.add(d));
  const khaal = Roster.get('khaal the abomination prince');
  if (khaal) Roster.addPhase(khaal, 'Khaal Sovereign of the Shattered Bloodline', 2e9);
})();

setShadowExtras(!!cfg.shadowAll);

Object.assign(Dungeons, (() => {
  const LIST = '/guild_dungeon.php', LOC = '/guild_dungeon_location.php';
  const typeOfTitle = (t) => { t = String(t || '').toLowerCase(); return t.includes('shadowbridge') ? 'easy' : t.includes('castle') ? 'hard' : t.includes('crucible') ? 'crucible' : ''; };
  const pillTexts = (el) => Array.from(el.querySelectorAll('.pill')).map((p) => (p.textContent || '').trim().toLowerCase());
  function monName(card) {
    const el = card.querySelector('div[style*="font-weight:700"]');
    if (!el) return (card.getAttribute('data-name') || '').trim();
    const c = el.cloneNode(true); c.querySelectorAll('.pill').forEach((x) => x.remove()); return c.textContent.trim();
  }
  function dgmidOf(card) {
    const a = card.querySelector('a.btn[href*="battle.php"]') || card.querySelector('a[href*="battle.php"]') || card.querySelector('a[href*="dgmid="]');
    if (!a) return '';
    try { return new URL(a.getAttribute('href'), BASE).searchParams.get('dgmid') || ''; } catch (_) { return ''; }
  }
  const iconOf = (card) => { const i = card.querySelector('img'); if (!i) return undefined; try { return new URL(i.getAttribute('src'), BASE).href; } catch (_) { return undefined; } };
  function expPerDmg(card) {
    for (const sp of card.querySelectorAll('.statpill')) {
      if (((sp.querySelector('.k') || {}).textContent || '').trim().toLowerCase() === 'exp/dmg') { const v = parseFloat(((sp.querySelector('.v') || {}).textContent || '').trim()); return Number.isFinite(v) ? v : null; }
    }
    return null;
  }
  async function pool(items, fn, n) {
    const out = new Array(items.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(n || 4, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
    return out;
  }
  // fetch + validate. null = fetch failed; { doc: null, state } = login / maintenance page (Guard already stopped the run)
  async function getDoc(url, ttl, key) {
    let html;
    try { html = await netText(url, { ttl, key: key || 'ma:' + url }); } catch (e) { Diag.skip('dungeon-fetch-failed', url + ' ' + e.message); return null; }
    const st = Guard.pageState(html); if (st !== 'ok') { Guard.fault(st, url); return { html, doc: null, state: st }; }
    return { html, doc: parseHtml(html), state: 'ok' };
  }

  /* ---- open + finished instances, by type (easy = Shadowbridge, hard = Castle, crucible = cube: its PvE room corpses are lootable like the others; Cube Suite does the fighting) ---- */
  let inst = { at: 0, v: { easy: [], hard: [], crucible: [] }, ended: { easy: [], hard: [], crucible: [] } };
  async function instances(force) {
    if (!force && Date.now() - inst.at < 30000) return inst;
    const r = await getDoc(LIST, force ? 0 : 30000, 'ma:dungeon-list'); if (!r || !r.doc) return inst;
    const v = { easy: [], hard: [], crucible: [] }, ended = { easy: [], hard: [], crucible: [] };
    r.doc.querySelectorAll('.grid:not(.ended) .card').forEach((card) => {
      const a = card.querySelector('a[href*="guild_dungeon_enter.php?id="]'), h = card.querySelector('.h'); if (!a || !h) return;
      let id = ''; try { id = new URL(a.getAttribute('href'), BASE).searchParams.get('id') || ''; } catch (_) { /* */ }
      const t = typeOfTitle(h.textContent); if (id && t) v[t].push(String(id));
    });
    // Clears = corpses still lootable, Failed = none. Each ended grid is told apart by the section heading above it ("Previous Instances (Clears)" / "(Failed)"), so an
    // empty or missing section can't shift the other one into its place (a page with only the Failed grid used to read it as the Clears). A page where neither heading
    // is recognised keeps the old positional read: the first ended grid is the Clears.
    const endedTitle = (g) => { let e = g.previousElementSibling; while (e && !e.matches('.section-title')) e = e.previousElementSibling; return e ? e.textContent || '' : ''; };
    const endedGrids = Array.from(r.doc.querySelectorAll('.grid.ended'));
    const clears = endedGrids.find((g) => /clears/i.test(endedTitle(g))) || endedGrids.find((g) => !/fail/i.test(endedTitle(g)));
    if (clears) clears.querySelectorAll('.card').forEach((card) => {
      const t = typeOfTitle((card.querySelector('.h') || {}).textContent), m = (card.textContent || '').match(/Instance #(\d+)/); if (t && m) ended[t].push(m[1]);
    });
    inst = { at: Date.now(), v, ended, grid: !!r.doc.querySelector('.grid') };   // grid: the page really had its lists on it (an empty or error page that the guard did not flag is not a read)
    try { Graveyard.noteClosed(inst); } catch (_) { /* a trigger is a bonus (the graveyard task is defined further down) */ }
    try { CubeMemo.fromList(inst); } catch (_) { /* a memo is a bonus */ }                       // the Cube card remembers the last finished Cube from here when its engine has not
    return inst;
  }
  async function pins(id) {                                              // the instance map: one pin per location
    const r = await getDoc(`/guild_dungeon_instance.php?id=${id}`, 10000, 'ma:dinst:' + id); if (!r || !r.doc) return null;
    const out = [];
    r.doc.querySelectorAll('a.pin').forEach((pin) => {
      const m = (pin.getAttribute('href') || '').match(/location_id=(\d+)/);
      const label = ((pin.querySelector('.label') || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const cm = label.match(/(\d+)\s*\/\s*(\d+)/), done = cm ? parseInt(cm[1], 10) : null, total = cm ? parseInt(cm[2], 10) : null;
      out.push({ locationId: m ? parseInt(m[1], 10) : null, isLocked: pin.classList.contains('locked'),
        isBoss: /\bboss\b/i.test(label) || /\bboss\b/i.test(pin.getAttribute('title') || ''), isDone: done !== null && total > 0 && done >= total });
    });
    return out;
  }
  async function dmgOn(id, dgmid) {                                       // the server's own damage total for us on that monster
    try {
      const html = await netText(`/battle.php?dgmid=${encodeURIComponent(dgmid)}&instance_id=${encodeURIComponent(id)}`, { force: true, ttl: 0 });
      if (Guard.pageState(html) !== 'ok') return null;
      const el = parseHtml(html).getElementById('yourDamageValue'); return el ? parseNum(el.textContent, null) : null;
    } catch (_) { return null; }
  }

  /* ---- a boss's phase: same group, same place, new name ---- */
  function resolveLive(def, scraped) {
    if (scraped) {
      const m = Roster.members(def).find((c) => Roster.namesMatch(c.name, scraped)); if (m) return m;
      if (!Roster.get(scraped.toLowerCase()) && Roster.looksLikePhase2Of(def, scraped)) {
        const p = Roster.addPhase(Roster.canon(def), scraped);
        log(`🆕 auto-detected phase for ${esc(Roster.canon(def).name)}: ${esc(scraped)}`, 'info'); return p;
      }
    }
    return def;
  }

  /* ---- one boss (one monster per location) ---- */
  async function discover(def) {
    const ins = await instances(), list = ins.v[def.dtype] || []; if (!list.length) return null;
    let sawDead = null, sawLocked = null;
    for (const id of list) {
      let locId = def.locationId;
      if (def.mapGated) {                                                  // Khaal: the map pin says whether the throne is open
        const p = await pins(id), bp = p && p.find((x) => x.isBoss);
        if (bp && bp.isLocked) { sawLocked = { locked: true, live: def, inst: id }; continue; }
        if (bp && bp.locationId) locId = bp.locationId;
      }
      const r = await getDoc(`${LOC}?instance_id=${id}&location_id=${locId}`, 8000, `ma:dloc:${id}:${locId}`);
      if (!r) continue; if (!r.doc) return undefined;
      if (/route is still sealed/i.test(r.html)) { sawLocked = { locked: true, live: def, inst: id }; continue; }
      const locked = Array.from(r.doc.querySelectorAll('.wrap .row .pill')).map((p) => (p.textContent || '').trim().toLowerCase()).includes('locked');
      const card = r.doc.querySelector('.mon');
      if (!card) { if (locked) sawLocked = { locked: true, live: def, inst: id }; continue; }
      const scraped = monName(card), live = resolveLive(def, scraped);
      if (card.classList.contains('dead')) { sawDead = { dead: true, live, inst: id }; continue; }
      const ps = pillTexts(card);
      if (locked || ps.includes('locked')) { sawLocked = { locked: true, live, inst: id }; continue; }
      const dgmid = dgmidOf(card); if (!dgmid) continue;
      const joined = ps.includes('joined');
      return { live, inst: id, loc: locId, id: dgmid, name: scraped || live.name, icon: iconOf(card), userDmg: joined ? ((await dmgOn(id, dgmid)) || 0) : 0 };
    }
    return sawDead || sawLocked || null;
  }
  const base = (low, p) => Object.assign({ low, name: bossName(low), kind: 'dungeon' }, p);
  async function refreshBoss(def) {
    const f = await discover(def); if (f === undefined) return;            // undefined: a login / maintenance page, the guard has taken over
    const now = Date.now(), liveLow = f && f.live ? f.live.low : def.low;
    for (const s of Roster.members(def)) { if (s.low === liveLow) continue; const pe = Board.get(s.low); if (pe && pe.alive !== false) Board.patch(s.low, { alive: false, locked: false, noInstance: false, seenAt: now }); }
    const prev = Board.get(liveLow) || {}, sameInst = f && prev.instanceId && String(prev.instanceId) === String(f.inst);
    const capHeld = !f || sameInst ? prev.capHeld : null;   // a different dungeon id = a new dungeon: nothing is held over (see capNow). Same id = same dungeon and the same mobs, so it stays
    if (!f) { Board.patch(liveLow, base(liveLow, { alive: false, locked: false, noInstance: true, seenAt: now })); return; }
    if (f.dead) { Board.patch(liveLow, base(liveLow, sameInst ? { alive: false, locked: false, noInstance: false, instanceId: f.inst, capHeld, seenAt: now } : { alive: false, locked: false, noInstance: false, instanceId: f.inst, capHeld, monsterId: undefined, userDmg: 0, seenAt: now })); return; }
    if (f.locked) { Board.patch(liveLow, base(liveLow, { alive: false, locked: true, noInstance: false, instanceId: f.inst, capHeld, seenAt: now })); return; }
    LootScan.learn({ name: f.name || def.name, kind: 'dungeon', dtype: def.dtype, locationId: f.loc || Roster.canon(def).locationId, boss: true, id: f.id, instanceId: f.inst, bossish: true });
    const same = sameInst && String(prev.monsterId) === String(f.id);
    Board.patch(liveLow, base(liveLow, {
      alive: true, locked: false, noInstance: false, monsterId: f.id, instanceId: f.inst, capHeld, locationId: f.loc || Roster.canon(def).locationId, name: f.name, icon: f.icon,
      userDmg: Math.max(same ? prev.userDmg || 0 : 0, f.userDmg || 0), firstAliveAt: same && prev.firstAliveAt ? prev.firstAliveAt : now, needsDuel: same ? prev.needsDuel : false, seenAt: now,
    }));
  }

  /* ---- the Gribble swarm: many small mobs, one fightable target per live Gribble still under the cap ---- */
  async function refreshSwarm(def) {
    const ins = await instances(), cap = bossCap(def.low), prev = Board.get(def.low) || {}, now = Date.now(), jobs = []; let icon = prev.icon;     // the Gribble's picture, from any Gribble card (dead ones too)
    for (const id of ins.v[def.dtype] || []) for (const loc of def.locationIds) {
      const r = await getDoc(`${LOC}?instance_id=${id}&location_id=${loc}`, 8000, `ma:dloc:${id}:${loc}`);
      if (!r) continue; if (!r.doc) return;
      if (/route is still sealed/i.test(r.html)) continue;
      for (const card of r.doc.querySelectorAll('.mon')) {
        if (!def.swarmMatch.test(monName(card))) continue;
        icon = iconOf(card) || icon;
        if (card.classList.contains('dead')) continue;
        const dgmid = dgmidOf(card); if (dgmid) { jobs.push({ id: String(id), loc, dgmid, joined: pillTexts(card).includes('joined') }); LootScan.learn({ name: monName(card), kind: 'dungeon', dtype: def.dtype, locationId: loc, boss: false, id: dgmid, instanceId: String(id) }); }
      }
      await sleep(100);
    }
    const found = [];
    await pool(jobs, async (j) => {
      const old = (prev.swarm || []).find((x) => String(x.monsterId) === j.dgmid && String(x.instanceId) === j.id);
      let dealt = old ? old.userDmg || 0 : 0, chk = old ? old.chk || 0 : 0;
      // a swing reply keeps the number current; ask the server only for a Gribble we have never seen, or once in a while (dropped replies)
      if (j.joined && (!old || now - chk > 600000)) { const f = await dmgOn(j.id, j.dgmid); if (Number.isFinite(f)) { dealt = Math.max(dealt, f); chk = now; } }
      if (cap > 0 && dealt >= cap) return;
      found.push({ monsterId: j.dgmid, instanceId: j.id, locationId: j.loc, userDmg: dealt, chk });
    }, 4);
    const ids = (ins.v[def.dtype] || []).map(String), sig = ids.slice().sort().join(','), isNew = sig !== '' && sig !== (prev.instSig || '');   // the dungeon ids it lives in, as one string: a different set than last time = a new dungeon (an empty list changes nothing)
    Board.put(def.low, { low: def.low, name: def.name, kind: 'dungeon-swarm', icon, alive: found.length > 0, swarm: found, totalAlive: jobs.length, seenAt: Date.now(), instSig: sig || prev.instSig || '', capHeld: isNew ? null : prev.capHeld });
  }

  /* ---- the Scan hooks ---- */
  function nextCheck(def) {
    const now = Date.now(); let e = null;                              // a phase boss is scanned as a group and the live phase gets the fresh stamp: use the newest entry of the group, not just the selected one
    for (const m of Roster.members(def)) { const x = Board.get(m.low); if (x && x.seenAt && (!e || x.seenAt > e.seenAt)) e = x; }
    if (!e) return now;
    return e.seenAt + cfg.fightScanMs * (e.locked ? 2 : 1);
  }
  async function refresh(lows, step) {
    const seen = new Set();
    for (const low of lows) {
      const def = Roster.get(low); if (!def || def.kind === 'wave') continue;
      const key = def.group ? 'g:' + def.group : def.low; if (seen.has(key)) continue; seen.add(key);
      if (step) step('Checking ' + def.name);
      try { if (def.kind === 'dungeon-swarm') await refreshSwarm(def); else await refreshBoss(def); }
      catch (e) { log(`⚠️ dungeon check (${esc(def.name)}): ${e.message}`, 'warn'); }
      await sleep(150);
    }
  }

  /* ---- a live regular (non-boss) dungeon mob for the shield pierce: Shadowbridge first; the cube is never used ---- */
  async function sideMobs(excludeKey, shielded) {
    const ins = await instances();
    for (const id of ins.v.easy || []) for (const loc of [1, 3, 2, 4]) {
      const r = await getDoc(`${LOC}?instance_id=${id}&location_id=${loc}`, 8000, `ma:dloc:${id}:${loc}`);
      if (!r || !r.doc || /route is still sealed/i.test(r.html)) continue;
      for (const card of r.doc.querySelectorAll('.mon')) {
        if (card.classList.contains('dead')) continue;
        const name = monName(card), dgmid = dgmidOf(card), known = Roster.get(name.toLowerCase()); if (!dgmid || (known && known.kind !== 'dungeon-swarm')) continue;
        const key = `dungeon:${dgmid}:${id}`; if (key === excludeKey || (shielded && shielded.has(key))) continue;
        return { kind: 'dungeon', monsterId: dgmid, instanceId: String(id), locationId: loc, name: name || 'dungeon mob', low: name.toLowerCase() };
      }
    }
    return null;
  }

  /* ---- for the graveyard (PART 4): finished-but-lootable corpses of a location ---- */
  const lockedUntil = new Map();
  async function deadMobs(id, loc, label) {
    const k = id + ':' + loc; if ((lockedUntil.get(k) || 0) > Date.now()) return [];
    const r = await getDoc(`${LOC}?instance_id=${id}&location_id=${loc}`, 8000, `ma:dloc:${k}`); if (!r || !r.doc) return [];
    const hp = Array.from(r.doc.querySelectorAll('.wrap .row .pill')).map((p) => (p.textContent || '').trim().toLowerCase());
    if (/route is still sealed/i.test(r.html) || hp.includes('locked')) { lockedUntil.set(k, Date.now() + 300000); return []; }
    lockedUntil.delete(k);
    const out = [];
    for (const card of r.doc.querySelectorAll('.mon')) {
      if (!card.classList.contains('dead')) continue;
      const pills = Array.from(card.querySelectorAll('.pill'));
      if (!pills.some((p) => (p.textContent || '').trim().toLowerCase() === 'joined')) continue;                       // never fought it
      if (!pills.some((p) => (p.getAttribute('title') || '').toLowerCase().includes('you can loot this'))) continue;   // already claimed
      const dgmid = dgmidOf(card); if (!dgmid) continue;
      out.push({ dgmid, name: monName(card) || label || `Location ${loc}`, icon: iconOf(card), expPerDmg: expPerDmg(card), needsLoot: true });
    }
    return out;
  }

  return { nextCheck, refresh, sideMobs, instances, pins, deadMobs, dmgOn, pool, monName, dgmidOf };
})());

/* ===================================================================================================================
 * PART 3 — PHASE DUELS (shared by wave and dungeon bosses)
 * The boss's own battle page carries the "Enter Phase Duel" link: we read the query string off it and drive the duel through
 * pvp_style_state.php / pvp_style_action.php directly, so the duel page never has to be opened. If the duel page IS opened
 * (by hand, or by a click), bootPage() plays it there and returns to the boss.
 * ================================================================================================================ */
function isDuelPage() { return /\/pvp_style_battle\.php/i.test(location.pathname); }

Kernel.register({ id: 'duels', name: 'Phase duels', icon: '👊' });
Object.assign(Duels, (() => {
  const enc = encodeURIComponent;
  let running = false, warnedAt = 0;
  async function resolveQs(t) {
    const url = t.kind === 'dungeon' ? `/battle.php?dgmid=${enc(t.monsterId)}&instance_id=${enc(t.instanceId)}` : `/battle.php?id=${enc(t.monsterId)}`;
    try {
      const html = await netText(url, { force: true, ttl: 0 });
      if (Guard.pageState(html) !== 'ok') return null;
      const m = html.match(/href="(pvp_style_battle\.php\?[^"]+)"/i); if (!m) return null;
      return new URL(m[1].replace(/&amp;/g, '&'), BASE).search.replace(/^\?/, '');
    } catch (_) { return null; }
  }
  async function jsonFetch(url, opts) {
    const res = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts));
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.ok) throw new Error((j && (j.error || j.message)) || `HTTP ${res.status}`);
    return j;
  }
  const getState = (qs, since) => { const p = new URLSearchParams(qs); p.set('since_log_id', String(since || 0)); return jsonFetch(`/pvp_style_state.php?${p}`); };
  const doAction = (qs, act, extra) => {
    const b = new URLSearchParams(qs); b.set('action', act); Object.entries(extra || {}).forEach(([k, v]) => b.set(k, String(v)));
    return jsonFetch('/pvp_style_action.php', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: b.toString() });
  };
  const pickTarget = (st) => { const en = ((st.teams || {}).enemy || {}).players_by_num || {}; for (const n of Object.keys(en)) { const p = en[n]; if (p && p.key && p.alive) return p; } return null; };
  const POWER_RE = /power\s*slash/i, SLASH_RE = /\bslash\b/i;
  // Power Slash first; then plain Slash (else the cheapest attack). Enemy-targeting skills only: no buffs / heals.
  const pickSkills = (skills) => {
    const atk = (skills || []).filter((x) => x && x.target === 'enemy'), ps = atk.find((x) => POWER_RE.test(x.name || '')), rest = atk.filter((x) => x !== ps);
    return [ps, rest.find((x) => !POWER_RE.test(x.name || '') && SLASH_RE.test(x.name || '')) || rest.slice().sort((a, b) => (Number(a.cost) || 0) - (Number(b.cost) || 0))[0]].filter(Boolean);
  };

  // true = won, false = gave up (10 losses / retry refused), null = halted or timed out
  async function play(qs, stillOn, maxMs) {
    const me0 = uid(), t0 = Date.now(); let since = 0, losses = 0;
    while (stillOn() && Date.now() - t0 < maxMs) {
      try {
        const st = await getState(qs, since);
        (st.new_logs || []).forEach((r) => { since = Math.max(since, parseInt(r.id || 0, 10)); });
        if (st.match && st.match.ended) {
          if (String(st.match.winner_side || '') === 'ally') return true;
          if (++losses > 10) { log('⚠️ Phase Duel lost 10 times — giving up for now', 'warn'); return false; }
          log('☠️ Phase Duel lost — retrying', 'warn');
          try { await doAction(qs, 'retry'); since = 0; } catch (e) { log(`⚠️ Phase Duel retry failed (${e.message})`, 'warn'); return false; }
        } else {
          const turn = st.turn || {}, me = st.me || {};
          if (me.in_match && String(turn.user_id) === String(me0) && turn.side === 'ally' && me.alive) {
            const target = pickTarget(st), skills = target ? pickSkills(me.skills) : []; let err = null, used = null;
            for (const skill of skills) {                                    // Power Slash when it goes through, otherwise fall back to Slash
              try { await doAction(qs, 'use_skill', { skill_id: skill.id, target_key: target.key }); used = skill; break; } catch (e) { err = e; }
            }
            if (used) log(`⚔️ [Duel] used ${esc(used.name || 'a skill')} on ${esc(target.username || 'the enemy')}`, 'dmg');
            else if (err) log(`⚠️ [Duel] action failed: ${err.message}`, 'warn');
            else if (Date.now() - warnedAt > 30000) { warnedAt = Date.now(); log('⚠️ [Duel] no usable skill / target this turn', 'warn'); }
          }
        }
      } catch (e) { if (Date.now() - warnedAt > 30000) { warnedAt = Date.now(); log(`⚠️ [Duel] state error: ${e.message}`, 'warn'); } }
      await sleep(1600);
    }
    return null;
  }

  // called by the engine when a swing is answered "PvP duel phase": fight it headless, then the engine resumes the boss
  async function fight(t, stillOn) {
    if (running) return null; running = true;
    try {
      const qs = await resolveQs(t);
      if (!qs) { log(`⚠️ no "Enter Phase Duel" link on ${esc(t.name)}'s battle page`, 'warn'); return null; }
      log(`👊 Phase Duel for ${esc(t.name)} — fighting`, 'ok');
      const r = await play(qs, stillOn, 15 * 60000);
      if (r === true) log('✅ Phase Duel won', 'ok');
      return r;
    } finally { running = false; }
  }

  // the duel page itself is open in this tab (by hand): play it here, then go back to the boss
  async function bootPage() {
    if (!isDuelPage() || !cfg.autoDuel) return;
    const qs = location.search.replace(/^\?/, '');
    log('👊 Phase Duel page detected — auto-fighting', 'ok');
    const r = await play(qs, () => true, 30 * 60000);
    if (r === null) return;
    log(r ? '✅ Phase Duel won — returning to the boss' : '⚠️ Phase Duel not won — returning to the boss', r ? 'ok' : 'warn');
    const back = '/battle.php?id=' + enc(new URLSearchParams(qs).get('active_id') || '');
    // in a runner tab a plain location.href would leave the runner (and send the user's own cookie): go through the runner's own boot URL
    setTimeout(() => { location.href = (Core.realm && Core.realm.active && Core.realm.url) ? Core.realm.url(Core.realm.pid, back) : back; }, 1200);
  }
  return { fight, bootPage };
})());

/* ===================================================================================================================
 * PART 4 — LOOT: graveyard scan (dead monsters you fought, still lootable) + EXP-aware auto-loot
 * Claims only for a level-up: Graveyard above its level limit (Loot.levelUpFirst, instead of a potion), Auto-loot when stamina and potions run out (Loot.onStamStall), or when you press a button. Oldest corpses first.
 * Mode toLevel: take the corpse that fits the EXP still needed, biggest first, stop as soon as the level rises. Mode all: take everything.
 * The cube instance (Polyhedral Crucible) is never listed or touched.
 * ================================================================================================================ */
Kernel.register({
  id: 'loot', name: 'Graveyard & loot',  icon: '🪦',          // no periodic scan: the graveyard is read on demand (Scan graveyard / Loot now / out of stamina)
});
Object.assign(Loot, (() => {
  const st = { rows: [], scanning: false, looting: false, estimating: false, clearing: '', lastScanAt: 0, lastStuckAt: 0, tryAt: 0, claiming: new Set() };
  const rate = new Map(), capInfo = new Map(), upTo = new Map(), dmgCache = new Map();
  const expNeeded = () => { const m = Core.me.get(), e = m && m.exp; return e && e.max > 0 ? Math.max(0, e.max - e.cur) : null; };

  /* ---- the LEDGER: every corpse the scans ever saw, kept by the id the game knows it by (battle id for waves; instance + dgmid + room for dungeons),
   * so a corpse the game stops listing (an old Cube that left Clears, a wave corpse that scrolled off) is not forgotten. A scan MERGES into it; it
   * never replaces it. state: lootable (seen on the last scan) | unverified (remembered, not listed any more: its battle page decides) | looted | gone
   * (the page says "Monster not found." / "Instance not found.") | foreign (a dungeon corpse of another guild's instance: kept apart, a later
   * old-dungeon scan can use it). Looted and gone are final. Every corpse is checked on its own battle page right before it is claimed. ---- */
  const ledger = Core.store(ID + '-graveyard', { def: { rows: {} } });
  const L_KEEP_MS = 14 * 86400000, L_MAX = 3000, VERIFY_MAX = 40;
  let led = (() => { try { const r = (ledger.get() || {}).rows; return r && typeof r === 'object' ? r : {}; } catch (_) { return {}; } })();
  let ledTimer = 0;
  const saveLed = () => { clearTimeout(ledTimer); ledTimer = setTimeout(() => { try { const o = {}; for (const [k, e] of Object.entries(led)) { const c = Object.assign({}, e); delete c.est; o[k] = c; } ledger.set({ rows: o }); } catch (_) { /* storage full: memory still has it */ } }, 400); };
  const isLive = (e) => e.state === 'lootable' || e.state === 'unverified';
  const FAIL_MAX = 3, FAIL_PAUSE_MS = 6 * 3600000;
  const blocked = (e) => (e.fails || 0) >= FAIL_MAX && Date.now() - (e.failAt || 0) < FAIL_PAUSE_MS;      // a corpse the game keeps refusing is left alone for a while (not retried on every pass), then tried again
  function setState(e, state, why) {
    e.state = state; e.why = why || ''; e.needsLoot = isLive(e); if (!e.needsLoot) { e.closedAt = Date.now(); st.rows = st.rows.filter((x) => x.key !== e.key); }
    saveLed(); UI.dirty('loot');
  }
  const liveRows = (prev) => { const m = new Map((prev || []).map((r) => [r.key, r])); return Object.values(led).filter(isLive).map((e) => { const o = m.get(e.key); if (o && o.est !== undefined) e.est = o.est; e.needsLoot = true; return e; }); };
  st.rows = liveRows();                                                   // what was remembered before the reload is lootable straight away
  function merge(fresh, kinds) {
    const now = Date.now(), nowSec = Math.floor(now / 1000), seen = new Set();
    for (const r of fresh) {
      seen.add(r.key); const e = led[r.key];
      if (!e) { led[r.key] = Object.assign({}, r, { state: 'lootable', needsLoot: true, first: now, seen: now, verified: 0 }); continue; }
      e.icon = r.icon || e.icon; e.area = r.area || e.area; e.isBoss = r.isBoss; e.closed = !!r.closed; if (r.expPerDmg != null) e.expPerDmg = r.expPerDmg; if (Number.isFinite(r.userDamage)) e.userDamage = r.userDamage; if (r.expire) e.expire = r.expire;
      e.seen = now; if (e.state === 'unverified') { e.state = 'lootable'; e.why = ''; }
    }
    for (const e of Object.values(led)) {
      if (!isLive(e) || seen.has(e.key) || !kinds.has(e.kind)) continue;     // (a kind that was not scanned this time says nothing about its corpses)
      if (e.kind === 'wave' && e.expire > 0 && e.expire < nowSec) setState(e, 'gone', 'expired'); else if (e.state === 'lootable') { e.state = 'unverified'; e.why = 'not listed any more'; }
    }
    const all = Object.entries(led);
    for (const [k, e] of all) if (!isLive(e) && now - (e.closedAt || e.seen || 0) > L_KEEP_MS) delete led[k];
    if (Object.keys(led).length > L_MAX) Object.entries(led).filter(([, e]) => !isLive(e)).sort((a, b) => (a[1].closedAt || 0) - (b[1].closedAt || 0)).slice(0, Object.keys(led).length - L_MAX).forEach(([k]) => delete led[k]);
    saveLed();
  }
  const battleUrlOf = (r) => (r.kind === 'dungeon' ? `/battle.php?dgmid=${r.monsterId}&instance_id=${r.instanceId}` : `/battle.php?id=${r.monsterId}`);
  // The battle page of one corpse says what it is. Returns lootable | looted | gone | foreign | unknown | error and updates the ledger. A dungeon page whose
  // loot state is not recognised stays 'unknown' (not dropped): the claim itself settles it.
  async function verify(e) {
    let html;
    try { html = await netText(battleUrlOf(e), { force: true, ttl: 0, key: 'ma:gyv:' + e.key }); } catch (_) { return 'error'; }
    const gs = Guard.pageState(html); if (gs !== 'ok') { Guard.fault(gs, 'graveyard check'); return 'error'; }
    const p = Extract.pageOf(html); e.verified = Date.now();
    if (p.state === 'gone' || p.state === 'instance-gone') { setState(e, 'gone', p.state); return 'gone'; }
    if (p.state === 'foreign') { setState(e, 'foreign', 'not your guild instance'); return 'foreign'; }   // later: old-dungeon scanning (another guild's instance)
    if (p.loot === 'looted') { setState(e, 'looted', 'already claimed'); return 'looted'; }
    if (p.loot === 'lootable') { if (e.state !== 'lootable') { e.state = 'lootable'; e.why = ''; saveLed(); } return 'lootable'; }
    return 'unknown';
  }
  async function verifyPending() {                                        // the remembered corpses the game no longer lists: look each one up by its id
    const todo = Object.values(led).filter((e) => e.state === 'unverified').sort((a, b) => (a.verified || 0) - (b.verified || 0)).slice(0, VERIFY_MAX);
    for (const [i, e] of todo.entries()) {
      if (Guard.isFaulted()) break; Work.set('scan', 'Graveyard · checking remembered corpses', i, todo.length);
      if ((await verify(e)) === 'error') break; await sleep(150);
    }
  }

  /* ---- wave corpses: the wave page with the monster cookies set to show dead ones ---- */
  async function waveRows() {
    const seen = new Set(), locs = [], out = [];
    for (const d of Roster.list) { if (d.kind !== 'wave') continue; const l = bossLoc(d.low); if (!l) continue; const k = l.gate + '/' + l.wave; if (!seen.has(k)) { seen.add(k); locs.push(l); } }
    for (const [i, l] of locs.entries()) {
      Work.set('scan', `Graveyard · Gate ${l.gate} · Wave ${l.wave}`, i, locs.length);
      let html;
      try { html = await netText(`/active_wave.php?gate=${l.gate}&wave=${l.wave}`, { ttl: 20000, key: `ma:gy:${l.gate}:${l.wave}` }, 'all'); }
      catch (e) { log(`⚠️ graveyard fetch failed (${l.gate}/${l.wave}): ${e.message}`, 'warn'); continue; }
      const doc = parseHtml(html), s = Guard.pageState(doc);
      if (s !== 'ok') { Guard.fault(s, `graveyard ${l.gate}/${l.wave}`); return out; }
      if (!Guard.chromeOk(doc)) { Diag.skip('graveyard-page-no-chrome', `${l.gate}/${l.wave}`); continue; }
      const nowSec = Math.floor(Date.now() / 1000);
      doc.querySelectorAll('.monster-card[data-dead="1"]').forEach((card) => {          // dead bosses too: their battle page still shows the loot
        const nm = (card.dataset.name || '').trim(), cid = Scan.cardId(card);
        if (nm && cid && (card.dataset.boss === '1' || Roster.get(nm.toLowerCase()))) LootScan.learn({ name: Roster.get(nm.toLowerCase()) ? Roster.get(nm.toLowerCase()).name : ((card.querySelector('.monster-name,.name,h2,h3') || {}).textContent || nm).trim(), kind: 'wave', gate: l.gate, wave: l.wave, id: cid, bossish: card.dataset.boss === '1' });
      });
      doc.querySelectorAll('.monster-card[data-dead="1"][data-joined="1"]').forEach((card) => {
        const dmg = parseNum(card.dataset.userdmg, 0); if (dmg <= 0) return;
        const exp = parseNum(card.dataset.expire, 0); if (exp > 0 && exp < nowSec) return;       // despawned: nothing to claim
        const id = card.dataset.monsterId, raw = (card.dataset.name || '').trim(); if (!id || !raw) return;
        const img = card.querySelector('img');
        out.push({ key: 'wave:' + id, kind: 'wave', gate: l.gate, wave: l.wave, area: WaveMap.of(l.gate, l.wave).group.id, monsterId: String(id), name: raw, nameLow: raw.toLowerCase(), isBoss: !!Roster.get(raw.toLowerCase()), icon: img ? img.getAttribute('src') : undefined, userDamage: dmg, needsLoot: true, expire: exp });
      });
      await sleep(150);
    }
    return out;
  }

  /* ---- dungeon corpses: Castle locations the map shows as cleared, Shadowbridge Gribble rooms, the Cube's PvE rooms (open and cleared Cubes alike: an old Cube stays here until its corpses are all claimed) ---- */
  async function dungeonRows() {
    Work.set('scan', 'Graveyard · dungeon maps', 0, 0);
    const ins = await Dungeons.instances(true), out = [];
    const counted = (label, fn, total) => { let n = 0; Work.set('scan', label, 0, total); return (j) => fn(j).finally(() => Work.set('scan', label, ++n, total)); };
    const all = (t) => [...new Set([...(ins.v[t] || []), ...(ins.ended[t] || [])])];
    // closed = on the Clears list and not open any more. The game deletes a closed dungeon as soon as another one of the same type closes and auto-loots what is left
    // in it (guild_dungeon.php: "Dungeon Closure Rule"), so these corpses cannot be stashed: the level-up plan (oldestPlan) takes them FIRST.
    const isClosed = (t, inst) => (ins.ended[t] || []).map(String).includes(String(inst)) && !(ins.v[t] || []).map(String).includes(String(inst));
    const push = (rows, inst, loc, isBoss, dtype) => rows.forEach((r) => { LootScan.learn({ name: r.name, kind: 'dungeon', dtype, locationId: loc, boss: isBoss, id: r.dgmid, instanceId: inst }); out.push({ key: `dungeon:${inst}:${r.dgmid}`, kind: 'dungeon', dtype, area: dtype === 'hard' ? 'castle' : dtype === 'crucible' ? 'cube' : 'shadow', monsterId: r.dgmid, instanceId: inst, locationId: loc, name: r.name, nameLow: r.name.toLowerCase(), isBoss, icon: r.icon, userDamage: null, needsLoot: true, expPerDmg: r.expPerDmg, closed: isClosed(dtype, inst) }); });
    const hard = all('hard'), pinSets = await Dungeons.pool(hard, (id) => Dungeons.pins(id), 3), jobs = [];
    hard.forEach((id, i) => (pinSets[i] || []).forEach((p) => { if (!p.isLocked && p.isDone && p.locationId != null) jobs.push({ inst: id, loc: p.locationId }); }));
    const hr = await Dungeons.pool(jobs, counted('Graveyard · Castle rooms', (j) => Dungeons.deadMobs(j.inst, j.loc), jobs.length), 4);
    jobs.forEach((j, i) => push(hr[i] || [], j.inst, j.loc, true, 'hard'));
    const easy = []; all('easy').forEach((id) => SHADOW_LOCS.forEach((loc) => easy.push({ inst: id, loc })));
    const er = await Dungeons.pool(easy, counted('Graveyard · Shadowbridge rooms', (j) => Dungeons.deadMobs(j.inst, j.loc), easy.length), 4);
    easy.forEach((j, i) => push(er[i] || [], j.inst, j.loc, j.loc === SHADOW_BOSS_LOC, 'easy'));
    const cube = []; all('crucible').forEach((id) => CUBE_LOCS.forEach((loc) => cube.push({ inst: id, loc })));
    const cr = await Dungeons.pool(cube, counted('Graveyard · Cube rooms', (j) => Dungeons.deadMobs(j.inst, j.loc), cube.length), 4);
    cube.forEach((j, i) => push(cr[i] || [], j.inst, j.loc, j.loc === CUBE_BOSS_LOC, 'crucible'));
    return out;
  }

  async function scan(manual) {
    if (st.scanning) return; st.scanning = true; UI.dirty('loot');
    try { await Lane.run(async () => {
      const t0 = Date.now(), before = st.lastScanAt ? st.rows.length : -1, prev = Status.get(); Status.set('GRAVEYARD');
      if (manual === true) log('🪦 scanning the graveyard…', 'info');
      try {
        const w = await waveRows(), dOn = Kernel.isOn('dungeons');
        const d = dOn ? await dungeonRows() : [];
        const prev = st.rows; merge([...w, ...d], new Set(dOn ? ['wave', 'dungeon'] : ['wave']));
        await verifyPending(); st.rows = liveRows(prev); st.lastScanAt = Date.now();
        const kept = st.rows.filter((r) => r.state === 'unverified').length;
        if (manual === true || st.rows.length !== before) log(`🪦 graveyard scan done · ${st.rows.length} corpse${st.rows.length === 1 ? '' : 's'} (${w.length} wave, ${d.length} dungeon${kept ? `, ${kept} remembered but no longer listed` : ''}) · ${((Date.now() - t0) / 1000).toFixed(1)}s`, 'info');
      } catch (e) { log(`⚠️ graveyard scan error: ${e.message}`, 'warn'); }
      finally { Work.clear('scan'); if (Status.get() === 'GRAVEYARD') Status.set(prev); }
    }); await estimateAll().catch(() => {});                          // the total EXP of what the scan found (after the site lane is free again)
    } finally { st.scanning = false; UI.dirty('loot'); }          // always released: a throw before the inner try used to leave scanning=true and block every later scan AND the out-of-stamina loot
  }

  /* ---- age, from the corpse itself (no history needed): a wave corpse that expires sooner is older; dungeon ids only go up (instance, then room mob). Waves
   * count as older than dungeon corpses: they are the ones that despawn. (A CLOSED dungeon's corpses do not stay either: oldestPlan puts them before all of these.) ---- */
  const nz = (x) => Number(x) || 0;
  const ageOrder = (a, b) => (a.kind === b.kind
    ? (a.kind === 'wave' ? (a.expire > 0 ? a.expire : Infinity) - (b.expire > 0 ? b.expire : Infinity) || nz(a.monsterId) - nz(b.monsterId) : nz(a.instanceId) - nz(b.instanceId) || nz(a.monsterId) - nz(b.monsterId))
    : a.kind === 'wave' ? -1 : 1);
  /* ---- EXP estimate per corpse (one battle page per monster NAME gives rate, cap and reward level) ---- */
  const battleUrl = (r) => (r.kind === 'dungeon' ? `/battle.php?dgmid=${r.monsterId}&instance_id=${r.instanceId}` : `/battle.php?id=${r.monsterId}`);
  const block = (doc, label) => Array.from(doc.querySelectorAll('.stat-block')).find((b) => ((b.querySelector('.label') || {}).textContent || '').trim() === label);
  async function loadInfo(r) {
    const ld = LootData.get(r.nameLow);                                                 // saved by the loot pickup: no battle page needed for these
    if (ld) {
      if (!rate.has(r.nameLow) && Number.isFinite(ld.expPerDmg)) rate.set(r.nameLow, ld.expPerDmg);
      if (!capInfo.has(r.nameLow) && Number.isFinite(ld.expCapDmg)) capInfo.set(r.nameLow, { capDmg: ld.expCapDmg });
      if (!upTo.has(r.nameLow) && Number.isFinite(ld.upTo)) upTo.set(r.nameLow, ld.upTo);
    }
    const needName = !rate.has(r.nameLow) || !upTo.has(r.nameLow), needDmg = r.userDamage == null;
    if (needDmg && dmgCache.has(r.key)) r.userDamage = dmgCache.get(r.key);
    if (!needName && r.userDamage != null) return;
    let doc = null;
    try { const html = await netText(battleUrl(r), { force: true, ttl: 0 }); if (Guard.pageState(html) === 'ok') doc = parseHtml(html); } catch (_) { /* */ }
    if (!doc) return;
    if (r.userDamage == null) { const el = doc.getElementById('yourDamageValue'); r.userDamage = el ? parseNum(el.textContent, null) : null; dmgCache.set(r.key, r.userDamage); }
    if (!rate.has(r.nameLow)) { const b = block(doc, 'EXP / DMG'), v = b ? parseFloat(((b.querySelector('strong') || {}).textContent || '').trim()) : NaN; rate.set(r.nameLow, Number.isFinite(v) ? v : null); }
    if (!capInfo.has(r.nameLow)) {
      const b = block(doc, 'EXP Cap'), dm = b && b.textContent.match(/Deal\s*~?([\d,]+)\s*dmg to hit cap/i);
      capInfo.set(r.nameLow, { capDmg: dm ? parseNum(dm[1]) : null });
    }
    if (!upTo.has(r.nameLow)) {
      const cell = Array.from(doc.querySelectorAll('.monster-stat-cell')).find((c) => ((c.querySelector('.label') || {}).textContent || '').trim() === 'Rewards Up To');
      const m = cell && ((cell.querySelector('strong') || {}).textContent || '').match(/([\d,]+)/);
      upTo.set(r.nameLow, m ? parseNum(m[1]) : null);
    }
  }
  async function estimate(r) {                                // number = predicted xp, 0 = out-levelled, null = unknown
    await loadInfo(r);
    if (!Number.isFinite(r.userDamage)) return null;
    const lim = upTo.get(r.nameLow); if (lim != null && Me.level() > lim) return 0;
    const rt = r.expPerDmg != null ? r.expPerDmg : rate.get(r.nameLow); if (rt == null) return null;
    const ci = capInfo.get(r.nameLow), eff = ci && ci.capDmg != null ? Math.min(r.userDamage, ci.capDmg) : r.userDamage;
    return Math.ceil(eff * rt);
  }
  // estimated EXP of every corpse of the last scan, kept on the row (row.est: a number, 0 = out-levelled, null = unknown). The Loot tab sums them.
  async function estimateAll(onlyNew) {
    const rows = st.rows.filter((r) => r.needsLoot !== false && (!onlyNew || r.est === undefined)); if (!rows.length) return;
    st.estimating = true; UI.dirty('loot');
    try {
      let n = 0; Work.set('scan', 'Graveyard · estimating EXP', 0, rows.length);
      await Dungeons.pool(rows, async (r) => {
        try { const e = await estimate(r); r.est = Number.isFinite(e) ? e : null; } catch (_) { r.est = null; }
        Work.set('scan', 'Graveyard · estimating EXP', ++n, rows.length);
      }, 4);
    } finally { Work.clear('scan'); st.estimating = false; UI.dirty('loot'); }
  }
  // The corpses that cover the EXP gap. CLOSED-dungeon corpses come first (the game deletes a closed dungeon and auto-loots what is left, so they cannot wait), oldest first;
  // if they do not cover the gap the rest follow (dungeon + normal), OLDEST first: a wave corpse that expires sooner goes before one that keeps, then older dungeon corpses.
  // The ones about to be lost are spent first, whatever the mob (5 Drakzareth and 4 Titan: whichever are older). The 15% margin covers estimates that run low; pass() stops
  // at the level-up anyway.
  const isClosedRow = (r) => r.kind === 'dungeon' && !!r.closed;
  function oldestPlan(known, needed) {
    const pool = known.slice().sort((a, b) => (isClosedRow(a.r) ? 0 : 1) - (isClosedRow(b.r) ? 0 : 1) || ageOrder(a.r, b.r)), plan = []; let sum = 0;
    for (const p of pool) { plan.push(p.r); sum += p.est; if (sum >= needed * 1.15) break; }
    return plan;
  }
  // What the next level-up would take, from the last scan (no requests): { need, picks (oldest first), pickSum, total (all known EXP), all (EXP corpses known) }
  function nextPlan() {
    const need = expNeeded(), rows = st.rows.filter((r) => r.needsLoot !== false && !blocked(r) && r.est > 0), total = rows.reduce((n, r) => n + r.est, 0);
    const levels = Math.max(0, Number(cfg.tasks.graveyard.keepLevels) || 0), m = Core.me.get(), max = m && m.exp && m.exp.max > 0 ? m.exp.max : 0;
    const cl = rows.filter(isClosedRow), closed = { n: cl.length, exp: cl.reduce((n, r) => n + r.est, 0) };   // corpses of closed dungeons that still give EXP
    if (!(need > 0)) return { ok: false, need: 0, picks: [], pickSum: 0, total, all: rows.length, allowance: 0, levels, armed: false, closed };
    const allowance = levels > 0 ? need + (levels - 1) * max : 0;       // what `levels` level-ups cost: the one you need now, the others at today's level cost
    const picks = total >= need ? oldestPlan(rows.map((r) => ({ r, est: r.est })), need) : [];
    // armed = the next potion becomes a loot: the corpses can give the level-up AND (a closed dungeon has corpses waiting, or they are worth more than the stash limit)
    return { ok: true, need, picks, pickSum: picks.reduce((n, r) => n + r.est, 0), total, all: rows.length, allowance, levels, armed: total >= need && (closed.n > 0 || total > allowance), closed };
  }
  async function buildPlan(rows) {
    await syncMe(); const needed = expNeeded(); if (!(needed > 0)) return [];
    const known = []; let total = 0;
    await Dungeons.pool(rows, async (r) => { const est = await estimate(r); if (est != null && est > 0) { known.push({ r, est }); total += est; } }, 4);
    if (total < needed) { log(`⏸️ known EXP (${fmtNum(total)}) is short of the ${fmtNum(needed)} needed — no loot this pass`, 'info'); return []; }
    return oldestPlan(known, needed);
  }

  /* ---- claiming (one request at a time, through the action queue) ---- */
  async function claim(row) {
    const v = await verify(row);                                  // right before it is needed: is it still there, still unclaimed, still ours?
    if (v === 'looted' || v === 'gone' || v === 'foreign') return { ok: false, skipped: v, expDelta: 0 };
    if (v === 'error') return { ok: false, retry: true, expDelta: 0 };                      // the check did not load (signed out / site down): never claim blind, and it is not a refusal either
    const r = await Act.run(() => (row.kind === 'dungeon'
      ? post('/dungeon_loot.php', { instance_id: row.instanceId, dgmid: row.monsterId, user_id: uid() })
      : post('/loot.php', { monster_id: row.monsterId })), cfg.minActionGapMs);
    const j = r && r.json;
    const ok = !!(j && j.status === 'success') || (row.kind === 'wave' && !j && /success|looted|claimed/i.test((r && r.text) || ''));
    if (ok) setState(row, 'looted', 'claimed'); else if (row.state) { row.fails = (row.fails || 0) + 1; row.failAt = Date.now(); await verify(row); saveLed(); }   // a refused claim: the page tells why (already claimed / gone), else it is tried again next time
    return { ok, expDelta: Number(j && j.rewards && j.rewards.exp) || 0 };
  }
  /* One round: plan the oldest corpses that cover the next level-up, claim them in order. Every corpse is checked on its own page right before it is claimed, so
   * a corpse the scan listed as lootable can turn out already looted (claimed elsewhere), gone, or not ours. Those are dropped, and the plan loses their EXP.
   * Returns { leveled, dropped, claimed, planned }: pass() re-plans while corpses were dropped and the level has not risen. */
  async function passRound() {
    const out = { leveled: false, dropped: 0, claimed: 0, planned: 0 };
    const claimable = st.rows.filter((r) => r.needsLoot !== false && !blocked(r)); if (!claimable.length) return out;
    const plan = await buildPlan(claimable); out.planned = plan.length; if (!plan.length) return out;
    await syncMe(); const startLevel = Me.level();
    for (const row of plan) {
      if (!Tab.isMain()) break;
      const res = await claim(row);
      if (res.ok) {
        out.claimed++;
        log(`🎒 looted ${esc(row.name)}${row.isBoss ? ' 👑' : ''}${res.expDelta ? ` (+${fmtNum(res.expDelta)} EXP)` : ''}`, 'ok');
        st.rows = st.rows.filter((x) => x.key !== row.key);
        if (res.expDelta > 0) await syncMe();
        if (Me.level() > startLevel) { log('✅ leveled up — stopping the loot pass', 'ok'); out.leveled = true; break; }
      } else if (res.skipped) {
        out.dropped++;
        log(`🪦 ${esc(row.name)} is ${res.skipped === 'looted' ? 'already looted' : res.skipped === 'foreign' ? 'not yours (another guild\'s instance)' : 'gone'} — dropped from the graveyard`, 'info');
      } else if (res.retry) { log(`⚠️ could not check ${esc(row.name)} (page did not load) — stopping the loot pass`, 'warn'); break; }
      else log(`⚠️ loot claim failed for ${esc(row.name)}`, 'warn');
      UI.dirty('loot'); await sleep(cfg.autoLoot.claimGapMs ?? 250);
    }
    return out;
  }
  const PASS_ROUNDS = 6;                                        // re-plans after dropped corpses, at most (each round claims or drops at least one corpse, so it always ends)
  async function pass() {                                      // true when the level rose
    if (st.looting || st.clearing) return false;
    if (!st.rows.some((r) => r.needsLoot !== false)) return false;
    st.looting = true; UI.dirty('loot'); let leveled = false;
    try {
      for (let round = 1; round <= PASS_ROUNDS && Tab.isMain(); round++) {
        const r = await passRound();
        if (r.leveled) { leveled = true; break; }
        if (!r.dropped) break;                                 // nothing was stale: a short pass is a real shortfall, not a bad plan
        if (round === PASS_ROUNDS) break;
        log(`🪦 ${r.dropped} corpse${r.dropped === 1 ? ' was' : 's were'} already gone — looking again for the level-up (round ${round + 1})`, 'info');
        await sleep(cfg.autoLoot.claimGapMs ?? 250);
        // the rows left are the ones the game may also have changed: take a fresh look before planning again
        st.looting = false; try { await scan(); } finally { st.looting = true; }
      }
    } finally { st.looting = false; UI.dirty('loot'); }
    return leveled;
  }
  async function claimGroup(nameLow, area) {                   // the "Claim all" button of one monster name, within one area
    const ck = (area || '') + '|' + nameLow;
    if (st.claiming.has(ck)) return; st.claiming.add(ck); UI.dirty('loot');
    try {
      for (const row of st.rows.filter((r) => r.nameLow === nameLow && (r.area || '') === (area || '') && r.needsLoot !== false)) {
        const res = await claim(row);
        if (res.ok) { log(`🎒 looted ${esc(row.name)}${res.expDelta ? ` (+${fmtNum(res.expDelta)} EXP)` : ''}`, 'ok'); row.needsLoot = false; if (res.expDelta > 0) await syncMe(); }
        else if (res.skipped) log(`🪦 ${esc(row.name)} is ${res.skipped === 'looted' ? 'already looted' : res.skipped === 'foreign' ? 'not yours' : 'gone'} — dropped`, 'info');
        else log(`⚠️ claim failed for ${esc(row.name)}`, 'warn');
        UI.dirty('loot'); await sleep(cfg.autoLoot.claimGapMs ?? 250);
      }
      st.rows = st.rows.filter((r) => r.needsLoot !== false);
    } finally { st.claiming.delete(ck); UI.dirty('loot'); }
  }
  async function onStamStall() {
    if (!lootOn() || !Kernel.isOn('loot') || !Tab.isMain()) return;
    if (st.scanning || st.looting || st.clearing || Date.now() - st.lastStuckAt < 15000) return;
    st.lastStuckAt = Date.now();
    log('⏸️ out of stamina and no potion — checking the graveyard for loot', 'info');
    await scan(); await pass();
  }
  // Graveyard: before a stamina potion, if corpses of a CLOSED dungeon are waiting (the game auto-loots those when the next dungeon of that type closes), or the corpses are worth
  // MORE than the level limit, the next potion becomes a loot: the corpses that cover the next level-up are looted, closed-dungeon ones first and then the rest (dungeon + normal),
  // oldest first, and it stops as soon as the level rises (which refills stamina for free). Otherwise nothing happens: the corpses are saved and the potion is used as usual.
  // True when the level rose.
  // After a miss it waits 5 minutes before trying again, so a low bar never turns into a graveyard check on every swing.
  async function levelUpFirst() {
    if (!graveyardOn() || !Kernel.isOn('loot') || !Tab.isMain()) return false;
    if (st.scanning || st.looting || st.clearing || Date.now() - st.tryAt < 5 * 60000) return false;
    if (!st.rows.length || Date.now() - st.lastScanAt > 10 * 60000) await scan();
    const P = nextPlan(); if (!P.armed) return false;                       // under the limit: saved for later, the potion goes as usual
    st.tryAt = Date.now();
    log(P.closed && P.closed.n
      ? `🪦 ${P.closed.n} corpse${P.closed.n === 1 ? '' : 's'} in closed dungeons — looting ${P.closed.n === 1 ? 'it' : 'them'} first (plus others if needed) for the level-up instead of a potion`
      : `🪦 corpses are worth over ${P.levels > 0 ? P.levels + ' level-up' + (P.levels === 1 ? '' : 's') : 'the next level-up'} — looting the oldest instead of a potion`, 'info');
    const up = await pass();
    if (up) st.tryAt = 0; else log('🪦 the corpses did not give the level-up — a potion it is', 'info');
    return up;
  }
  // "Loot now": always look first (the rows are only as fresh as the last scan), then claim
  async function scanAndPass() { if (st.clearing) return; await scan(true); await pass(); }
  const ledgerInfo = () => { const c = { lootable: 0, unverified: 0, looted: 0, gone: 0, foreign: 0 }; Object.values(led).forEach((e) => { c[e.state] = (c[e.state] || 0) + 1; }); return c; };
  // Corpses of closed dungeons that still give EXP (what the next level-up takes first), from the last scan: { n, exp }
  const closedWaiting = () => nextPlan().closed;
  return { onStamStall, levelUpFirst, closedWaiting, nextPlan, scan, ageOrder, pass, scanAndPass, blocked, expNeeded, waiting: () => Object.values(led).filter(isLive), ledgerInfo, state: st, estimate, claimOne: async (row) => { const r = await claim(row); if (r.ok) { st.rows = st.rows.filter((x) => x.key !== row.key); UI.dirty('loot'); } return r; } };
})());

/* ===================================================================================================================
 * PART 4b — LOOT SCAN (swappable: delete this block and the Bosses tab just loses its Scan / Export buttons)
 * Reads every boss's battle page once per monster NAME (dead ones included, like the "Possible Loot" panel does) and keeps
 *   loot tier, item, drop %, DMG req · Level Req · EXP Cap % (and the damage it takes to reach it) · EXP / DMG · HP
 * in the loot store (PART 1: LootData). Every loot DMG req becomes a cap choice of that boss, and bosses the roster did not
 * know yet are added. "Export .txt" writes everything saved so far as a plain-text report.
 * Read-only: GET requests only, one at a time through the same action queue as the attacks (so it keeps their pace and
 * never overlaps an attack), stops on a login / maintenance page. Never joins, attacks, loots or equips. The cube is left alone.
 * Extra wave pages can be added by hand before pressing Scan:  window.LOOT_SCAN = { waves: [[5, 18]] }
 * ================================================================================================================ */
Object.assign(LootScan, (() => {
  const st = LootScan.state;
  class Halt extends Error { }                                   // a deliberate stop (Stop pressed, signed out, site down)
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const numIn = (s) => { const m = clean(s).replace(/,/g, '').match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
  const gapMs = () => Math.max(250, cfg.minActionGapMs || 450);
  const note = (m) => { st.notes.push(m); };
  const step = (label) => { st.label = label; UI.dirty('scan'); };
  const check = () => { if (st.stop) throw new Halt('stopped'); };
  let found = {};                                                // nameLow -> record, for this run
  const skipped = new Set();                                     // regular mobs seen and left alone, for this run

  /* WHO COUNTS AS A BOSS (regular mobs are never saved, and the scan only ADDS a monster it is sure about): a monster the roster already
   * knows (or the Gribble swarm), or one the page itself marks as a boss with data-boss="1". Nothing you removed is ever read again. */
  const isKnown = (low, name) => !!Roster.get(low) || Roster.list.some((r) => r.swarmMatch && r.swarmMatch.test(name || low));
  const bossish = (card) => card.dataset.boss === '1';

  /* one GET through the action queue, validated. mode: 'all' shows dead monsters on wave pages (Core swaps the cookies under its lock) */
  async function page(url, where, mode) {
    check();
    if (Guard.isFaulted()) throw new Halt('the site is signed out or unavailable right now');
    let html;
    try {
      html = await Act.run(() => netText(url, { force: true, ttl: 0, key: 'ma:scan:' + (mode || '') + url }, mode), gapMs());
    } catch (e) { throw new Error(`${where}: ${e.message}`); }
    const doc = parseHtml(html), s = Guard.pageState(doc);
    if (s !== 'ok') { Guard.fault(s, 'boss loot read'); throw new Halt(s === 'signedout' ? 'you are signed out' : 'the site is unavailable'); }
    if (!Guard.chromeOk(doc)) throw new Error(`${where}: not a normal game page`);
    return doc;
  }

  /* a battle page -> loot + requirements (the same selectors as the "Possible Loot" panel on the wave page) */
  function parseBattle(doc) {
    const stat = (label) => Array.from(doc.querySelectorAll('.stat-block')).find((b) => clean((b.querySelector('.label') || {}).textContent).toLowerCase() === label) || null;
    const val = (b) => numIn(b && (b.querySelector('strong') || {}).textContent);
    const expBlock = stat('exp cap'), m = expBlock && /deal\s*~?\s*([\d,]+)/i.exec(expBlock.textContent || '');
    const loot = [], panel = Array.from(doc.querySelectorAll('.panel')).find((p) => /possible loot/i.test((p.querySelector('strong') || {}).textContent || ''));
    if (panel) {
      let tier = '';
      Array.from((panel.querySelector('.loot-grid') || panel).children).forEach((child) => {
        if (child.matches && child.matches('h4.tier-head')) { tier = clean(child.textContent).toUpperCase(); return; }
        (child.querySelectorAll ? child.querySelectorAll('.loot-card') : []).forEach((card) => {
          const chips = Array.from(card.querySelectorAll('.chip')).map((c) => clean(c.textContent));
          const im = card.querySelector('img'), icon = im ? (im.getAttribute('src') || im.getAttribute('data-src') || '') : '';
          loot.push({ tier, name: clean((card.querySelector('.loot-name') || {}).textContent), icon: icon || undefined, gp: (card.classList.contains('phase-loot-card') || chips.some((t) => /^phase\s*\d/i.test(t))) ? numIn(chips.find((t) => /^phase\s*\d/i.test(t))) || 3 : undefined, dropPct: numIn(chips.find((t) => /drop:/i.test(t))), dmgReq: numIn(chips.find((t) => /dmg req:/i.test(t))) });
        });
      });
    }
    const upCell = Array.from(doc.querySelectorAll('.monster-stat-cell')).find((c) => clean((c.querySelector('.label') || {}).textContent) === 'Rewards Up To'), upM = upCell && /([\d,]+)/.exec((upCell.querySelector('strong') || {}).textContent || '');
    return { upTo: upM ? numIn(upM[1]) : null, levelReq: val(stat('level req')), expCapPct: val(expBlock), expCapDmg: m ? numIn(m[1]) : null, expPerDmg: val(stat('exp / dmg')), hp: val(stat('monster hp')), loot };
  }
  const hasData = (b) => !!(b.loot.length || b.levelReq || b.hp);
  const readBattle = async (url, where) => parseBattle(await page(url, where));
  function keep(name, extra, b) {
    const low = clean(name).toLowerCase(), old = LootData.get(low);
    // a page that shows no loot panel this time must not wipe loot we already know
    const rec = Object.assign({ name: clean(name), scannedAt: Date.now() }, extra, { isBoss: true }, b);
    if (!rec.loot.length && old && Array.isArray(old.loot) && old.loot.length) rec.loot = old.loot;
    found[low] = rec; st.read = Object.keys(found).length; UI.dirty('scan');
  }

  /* ---- waves ---- */
  async function discoverWaves() {
    const waves = new Map(), add = (g, w) => { if (g > 0 && w > 0) waves.set(g + '/' + w, [g, w]); };
    Roster.list.forEach((d) => { if (d.kind === 'wave') { const l = bossLoc(d.low); if (l) add(l.gate, l.wave); } });
    Object.values(LootData.all()).forEach((e) => { if (e && e.kind === 'wave') add(e.gate, e.wave); });
    ((window.LOOT_SCAN && window.LOOT_SCAN.waves) || []).forEach(([g, w]) => add(+g, +w));
    // best effort: a wave page the gates pages link to (this does not stop the scan when the page looks different)
    const queue = ['/gates.php'], seen = new Set();
    while (queue.length && seen.size < 12) {
      const path = queue.shift(); if (seen.has(path)) continue; seen.add(path); step('Looking for wave pages…');
      let doc; try { doc = await page(path, path); } catch (e) { if (e instanceof Halt) throw e; note(`${path}: ${e.message}`); continue; }
      doc.querySelectorAll('a[href]').forEach((a) => {
        let u; try { u = new URL(a.getAttribute('href'), location.origin); } catch (_) { return; }
        if (u.origin !== location.origin) return;
        if (/active_wave\.php$/.test(u.pathname)) add(+u.searchParams.get('gate'), +u.searchParams.get('wave'));
        else if (/(gate|wave)/i.test(u.pathname + u.search) && !/battle\.php|guild|pvp/i.test(u.pathname)) queue.push(u.pathname + u.search);
      });
    }
    return [...waves.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  /* One wave page in one cookie view (Core swaps hide_dead_monsters / show_dead_bosses_only around the request).
   * 'alive' has to be the real alive view: no dead card in it. If Core's swap did not take, ask once more, then say so. */
  async function waveDoc(gate, wave, mode) {
    const where = `Gate ${gate} · Wave ${wave}`, url = `/active_wave.php?gate=${gate}&wave=${wave}`, dead = (d) => d.querySelector('.monster-card[data-dead="1"]');
    let doc = await page(url, where, mode);
    if (mode === 'alive' && dead(doc)) {
      doc = await page(url, where, mode);
      if (dead(doc)) note(`${where}: asked for the alive view but the page still listed dead monsters, so live ones may have been missed`);
    }
    return doc;
  }
  /* monster name -> its cards on a wave page (alive ones only when aliveOnly) */
  function cardsByName(doc, aliveOnly) {
    const names = new Map();
    doc.querySelectorAll('.monster-card').forEach((c) => {
      if (aliveOnly && c.dataset.dead === '1') return;
      const name = clean((c.querySelector('h3,.monster-name,.name,h2') || {}).textContent) || clean(c.dataset.name);       // the visible title keeps its capitals; data-name is lowercase
      const id = Scan.cardId(c); if (!name || !id) return;
      if (cfg.ignored.includes(name.toLowerCase()) || (!isKnown(name.toLowerCase(), name) && !bossish(c))) { skipped.add(name.toLowerCase()); return; }          // a regular mob: not saved, its battle page is not even opened
      const e = names.get(name.toLowerCase()) || { name, ids: [] }; e.ids.push({ id, dead: c.dataset.dead === '1' }); names.set(name.toLowerCase(), e);
    });
    return names;
  }
  async function readNames(names, gate, wave) {
    for (const e of names.values()) {
      let got = false;
      for (const { id } of e.ids.sort((a, b) => a.dead - b.dead)) {         // alive first; a dead one is fine too, it still shows its loot
        let b; try { b = await readBattle(`/battle.php?id=${encodeURIComponent(id)}`, e.name); } catch (err) { if (err instanceof Halt) throw err; note(`${e.name}: ${err.message}`); continue; }
        if (!hasData(b)) continue;
        keep(e.name, { kind: 'wave', gate, wave }, b); got = true; break;
      }
      if (!got) note(`${e.name} (Gate ${gate} · Wave ${wave}): its battle page showed no loot or stats`);
    }
  }
  async function scanWave(gate, wave) {
    // 1. the alive view: every monster that is up right now (the one you are fighting included, in whichever phase it is in)
    await readNames(cardsByName(await waveDoc(gate, wave, 'alive'), true), gate, wave);
    // 2. roster bosses of this wave with no data yet (a phase counts for its whole boss): they may be dead, so look at the "all" view once
    const bosses = Roster.list.filter((d) => { const l = d.kind === 'wave' && Roster.canon(d) === d && bossLoc(d.low); return l && l.gate === gate && l.wave === wave; });
    const have = (d) => Roster.members(d).some((m) => found[m.low] || LootData.get(m.low));
    let missing = bosses.filter((d) => !have(d));
    if (missing.length) {
      const all = cardsByName(await waveDoc(gate, wave, 'all'), false), pick = new Map();
      all.forEach((e, low) => { if (missing.some((d) => Roster.members(d).some((m) => m.low === low))) pick.set(low, e); });
      await readNames(pick, gate, wave);
      missing = bosses.filter((d) => !have(d));
    }
    missing.forEach((d) => note(`${d.name}${Roster.members(d).length > 1 ? ' (or its later phase)' : ''}: not on the Gate ${gate} · Wave ${wave} page, alive or dead (not spawned yet?), so no loot data`));
  }

  /* ---- dungeons (Shadowbridge = easy, Castle = hard; the Crucible is the cube and is never touched) ---- */
  async function scanDungeons() {
    if (!Dungeons.instances || !Dungeons.pins || !Dungeons.monName) { note('The Dungeons part is not installed, so dungeons were skipped'); return; }
    const ins = await Dungeons.instances(true);
    for (const type of ['hard', 'easy']) {
      const label = type === 'hard' ? 'Castle' : 'Shadowbridge', id = (ins.v[type] || [])[0] || (ins.ended[type] || [])[0];
      if (!id) { note(`${label}: no instance open or finished right now, skipped`); continue; }
      step(label); check();
      const pins = await Dungeons.pins(id);
      if (!pins) { note(`${label}: could not read the map`); continue; }
      let read = 0;
      for (const pin of pins) {
        if (pin.locationId == null) continue;
        if (read >= 60) break;
        if (pin.isLocked) { note(`${label} location ${pin.locationId}: sealed, skipped (scan again once it is open)`); continue; }
        step(`${label} · location ${pin.locationId}`);
        let doc; try { doc = await page(`/guild_dungeon_location.php?instance_id=${id}&location_id=${pin.locationId}`, `${label} location ${pin.locationId}`); } catch (e) { if (e instanceof Halt) throw e; note(e.message); continue; }
        if (/route is still sealed/i.test((doc.body && doc.body.textContent) || '')) { note(`${label} location ${pin.locationId}: sealed, skipped`); continue; }
        const seen = new Set(), cards = Array.from(doc.querySelectorAll('.mon')), lone = new Set(cards.map((c) => clean(Dungeons.monName(c)).toLowerCase())).size === 1;
        for (const card of cards) {
          const name = Dungeons.monName(card), dgmid = Dungeons.dgmidOf(card), low = clean(name).toLowerCase();
          if (!name || !dgmid || seen.has(low) || read >= 60) continue; seen.add(low);
          if (cfg.ignored.includes(low) || (!isKnown(low, name) && !(pin.isBoss && lone))) { skipped.add(low); continue; }                 // a regular dungeon mob: left alone
          try {
            const b = await readBattle(`/battle.php?dgmid=${encodeURIComponent(dgmid)}&instance_id=${encodeURIComponent(id)}`, name);
            if (hasData(b)) { keep(name, { kind: 'dungeon', dtype: type, locationId: pin.locationId, boss: !!pin.isBoss }, b); read++; }
          } catch (e) { if (e instanceof Halt) throw e; note(`${name}: ${e.message}`); }
        }
      }
    }
  }

  /* ---- run / stop ---- */
  function save() {
    const rows = Object.keys(found); if (!rows.length) return 0;
    const prev = (() => { const o = lootStore.get(), b = o && o.bosses && typeof o.bosses === 'object' ? o.bosses : {}, out = {}; Object.keys(b).forEach((k) => { if (LootData.isBossRecord(k, b[k])) out[k] = b[k]; }); return out; })();     // (regular mobs saved by an earlier scan are dropped here too)
    st.added = rows.filter((k) => !Roster.get(k) && !prev[k]).length;
    lootStore.set({ v: 1, at: Date.now(), bosses: Object.assign({}, prev, found) });
    return rows.length;
  }
  async function run() {
    if (st.running) return;
    Object.assign(st, { running: true, stop: false, label: 'Starting…', done: 0, total: 0, read: 0, added: 0, notes: [], error: '', skipped: 0, startedAt: Date.now(), endedAt: 0 });
    found = {}; skipped.clear(); UI.dirty('scan'); log('🔎 boss loot read started (read-only)', 'info');
    try {
      const waves = await discoverWaves();
      st.total = waves.length + 1; UI.dirty('scan');
      for (const [g, w] of waves) {
        step(`Gate ${g} · Wave ${w}`);
        try { await scanWave(g, w); } catch (e) { if (e instanceof Halt) throw e; note(`Gate ${g} · Wave ${w}: ${e.message}`); }
        st.done++; UI.dirty('scan');
      }
      try { await scanDungeons(); } catch (e) { if (e instanceof Halt) throw e; note('Dungeons: ' + e.message); }
      st.done++;
    } catch (e) { st.error = e instanceof Halt ? (e.message === 'stopped' ? '' : e.message) : String((e && e.message) || e); }
    finally {
      st.skipped = skipped.size;
      let n = 0; try { n = save(); } catch (e) { st.error = 'could not save: ' + e.message; }
      st.running = false; st.endedAt = Date.now(); st.label = '';
      if (!n) { if (!st.error) st.error = 'nothing was read. Are you signed in?'; }
      log(`${st.error ? '⚠️' : '✅'} boss loot read ${st.stop ? 'stopped' : 'finished'}: ${n} monster${n === 1 ? '' : 's'} read${st.added ? ', ' + st.added + ' new' : ''}${st.skipped ? ', ' + st.skipped + ' ordinary mob' + (st.skipped === 1 ? '' : 's') + ' ignored' : ''}${st.notes.length ? ', ' + st.notes.length + ' note' + (st.notes.length === 1 ? '' : 's') : ''}${st.error ? ' — ' + st.error : ''}`, st.error ? 'warn' : 'ok');
      UI.dirty('scan'); UI.dirty('loot');
    }
  }
  const stop = () => { if (st.running) { st.stop = true; st.label = 'Stopping…'; UI.dirty('scan'); } };

  /* ---- export: everything saved so far, as plain text ---- */
  const shortN = (n) => (Number.isFinite(n) ? fmtNum(n).replace(/\.?0+([TBMK])$/, '$1') : '?');
  const fullN = (n) => (Number.isFinite(n) ? Number(n).toLocaleString('en-US') : '?');
  const when = (t) => { if (!t) return 'never'; const d = new Date(t), p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const TIER_RANK = { MYTHIC: 0, LEGENDARY: 1, EPIC: 2, RARE: 3, UNCOMMON: 4, COMMON: 5 };
  function whereOf(e) {
    if (e.kind === 'wave') { const w = WaveMap.of(e.gate, e.wave); return { sort: (e.gate || 0) * 1000 + (e.wave || 0), head: `${w.group.title} · Gate ${e.gate} · Wave ${e.wave}${w.group.id === 'other' ? '' : ' · ' + w.label}`, short: `G${e.gate} W${e.wave}` }; }
    const hard = e.dtype === 'hard', cube = e.dtype === 'crucible', area = hard ? 'Castle' : cube ? 'Cube' : 'Shadowbridge';
    return { sort: 1e6 + (hard ? 0 : cube ? 2e4 : 1e4) + (e.locationId || 0), head: `${area} · location ${e.locationId || '?'}`, short: `${area} #${e.locationId || '?'}` };
  }
  /* One entry per BOSS, not per saved record: the phases of a boss (Roster groups) are merged, so a general in phase 2 is not listed again next to its first form.
   * Loot is merged by item + requirement + tier (a later phase's page repeats the earlier phases' loot), phase-only items keep their phase tag. */
  function bossEntries() {
    const groups = new Map();
    Object.values(LootData.all()).filter((e) => e && e.name).forEach((e) => {
      const d = Roster.get(e.name.toLowerCase()), c = d ? Roster.canon(d) : null, key = c ? 'g:' + c.low : 'n:' + e.name.toLowerCase();
      if (!groups.has(key)) groups.set(key, { canon: c, recs: [] });
      groups.get(key).recs.push(e);
    });
    return Array.from(groups.values()).map(({ canon, recs }) => {
      const order = canon ? Roster.members(canon).map((m) => m.low) : [], pos = (e) => { const k = order.indexOf(e.name.toLowerCase()); return k < 0 ? 99 : k; };
      recs.sort((a, b) => pos(a) - pos(b) || (a.scannedAt || 0) - (b.scannedAt || 0));
      const first = recs[0], seen = new Map();
      recs.forEach((r) => (r.loot || []).forEach((l) => {
        const k = [l.name, l.dmgReq || 0, l.tier || ''].join('|'), o = seen.get(k);
        if (!o) seen.set(k, Object.assign({}, l)); else { if (l.gp && !o.gp) o.gp = l.gp; if (o.dropPct == null && l.dropPct != null) o.dropPct = l.dropPct; }
      }));
      const stats = (r) => [r.levelReq ? `Level req ${fullN(r.levelReq)}` : '', r.expCapPct != null ? `EXP cap ${r.expCapPct}%${r.expCapDmg ? ` (~${shortN(r.expCapDmg)} dmg to reach it)` : ''}` : '', r.expPerDmg != null ? `EXP/DMG ${r.expPerDmg}` : '', r.hp ? `HP ${shortN(r.hp)}` : ''].filter(Boolean).join('  ·  ');
      const lines = recs.map((r) => ({ name: r.name, text: stats(r) })), same = lines.every((l) => l.text === lines[0].text);
      return { e: Object.assign({}, first, { name: canon ? canon.name : first.name, loot: Array.from(seen.values()) }), recs, lines, same, scannedAt: Math.max(...recs.map((r) => r.scannedAt || 0)) };
    });
  }
  function text() {
    const ridx = new Map(Roster.list.map((d, i) => [d.low, i])), ri = (e) => { const k = ridx.get(e.name.toLowerCase()); return k == null ? -1 : k; };
    const rows = bossEntries().map((b) => Object.assign(b, { w: whereOf(b.e) }))
      .sort((a, b) => a.w.sort - b.w.sort || (ri(a.e) - ri(b.e)) || a.e.name.localeCompare(b.e.name));
    const L = [], rule = '='.repeat(78), thin = '-'.repeat(78);
    L.push('AUTOMATOR · BOSS LOOT FINDINGS', rule, `Exported        ${when(Date.now())}   (Automator v${VERSION})`, `Data saved      ${when(LootData.at())}`, `Monsters        ${rows.length}`, '');
    if (!rows.length) { L.push('Nothing has been scanned yet. Press Scan bosses in the Bosses tab.'); return L.join('\r\n'); }

    L.push('CAP CHOICES (the loot DMG requirements; the highest one is the default cap)', thin);
    const nw = Math.min(46, Math.max(...rows.map((r) => r.e.name.length)));
    rows.forEach(({ e, w }) => {
      const reqs = Array.from(new Set((e.loot || []).map((l) => l.dmgReq).filter((n) => n > 0))).sort((a, b) => a - b).map(shortN).join(' · ') || '-';
      L.push(`${e.name.slice(0, nw).padEnd(nw)}  ${w.short.padEnd(13)}  ${reqs}`);
    });
    L.push('', '');

    L.push('DETAILS', rule);
    let head = '';
    rows.forEach(({ e, w, recs, lines, same, scannedAt }) => {
      if (w.head !== head) { head = w.head; L.push('', `■ ${head}`, thin); }
      L.push(e.name + (e.boss ? '  [boss location]' : '') + (recs.length > 1 ? `  (${recs.length} phases)` : ''));
      if (recs.length > 1) L.push('   Phases: ' + recs.map((r, i) => `${i + 1}. ${r.name}`).join('  →  '));
      if (same) L.push('   ' + (lines[0].text || 'no stats found'));
      else lines.forEach((l, i) => L.push(`   Phase ${i + 1}: ${l.text || 'no stats found'}`));
      const loot = (e.loot || []).slice().sort((a, b) => (b.dmgReq || 0) - (a.dmgReq || 0) || (TIER_RANK[a.tier] ?? 9) - (TIER_RANK[b.tier] ?? 9) || String(a.name).localeCompare(String(b.name)));
      if (!loot.length) L.push('   (no loot shown)');
      loot.forEach((l) => L.push(`   ${(l.dmgReq > 0 ? shortN(l.dmgReq) + ' dmg' : 'no dmg req').padStart(11)}   ${String(l.tier || '').padEnd(10)} ${l.name}${l.dropPct != null ? `  (${l.dropPct}% drop)` : ''}${l.gp ? `  [phase ${l.gp} only]` : ''}`));
      L.push(`   scanned ${when(scannedAt)}`, '');
    });

    if (st.notes.length) { L.push('', 'NOT READ / NOTES FROM THE LAST SCAN', thin); st.notes.forEach((n) => L.push('- ' + n)); }
    return L.join('\r\n');
  }
  function download() {
    const body = text(), n = bossEntries().length, d = new Date(), p = (x) => String(x).padStart(2, '0');
    const name = `automator-boss-loot-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.txt`;
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' })); a.download = name;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      log(`⬇ exported ${n} monster${n === 1 ? '' : 's'} to ${name}`, 'info');
    } catch (e) { log('❌ export failed: ' + e.message, 'err'); }
    return name;
  }

  /* ---- automatic pickup: a boss seen (alive or dead) that has no loot data yet is read the moment it is discovered, so the Scan button is only
   *      needed for waves nobody has looked at yet. One read-only battle page per NAME, queued, spaced out, retried at most every 30 minutes. ---- */
  const auto = { queue: new Map(), busy: false, tried: new Map() };
  function learn(info) {
    try {
      if (!info || !info.name || !info.id || !Tab.isMain()) return;
      const low = clean(info.name).toLowerCase();
      if (auto.queue.has(low) || cfg.ignored.includes(low)) return;
      const have = LootData.get(low); if (have && Array.isArray(have.loot) && have.loot.length) return;
      if (!info.bossish && !isKnown(low, info.name)) return;                 // a regular mob: never read
      if (Date.now() - (auto.tried.get(low) || 0) < 30 * 60000 || auto.queue.size >= 40) return;
      auto.queue.set(low, info); drain();
    } catch (_) { /* never breaks a scan */ }
  }
  async function drain() {
    if (auto.busy) return; auto.busy = true;
    try {
      await sleep(1500);                                                   // let the scan that found it finish first
      while (auto.queue.size) {
        if (st.running || Guard.isFaulted() || !Tab.isMain()) break;         // the manual scan is doing it, or the site is down
        const [low, info] = auto.queue.entries().next().value; auto.queue.delete(low);
        const have = LootData.get(low); if (have && Array.isArray(have.loot) && have.loot.length) continue;
        auto.tried.set(low, Date.now());
        try {
          const url = info.kind === 'dungeon' ? `/battle.php?dgmid=${encodeURIComponent(info.id)}&instance_id=${encodeURIComponent(info.instanceId)}` : `/battle.php?id=${encodeURIComponent(info.id)}`;
          const html = await Act.run(() => netText(url, { force: true, ttl: 0, key: 'ma:learn:' + url }), gapMs());
          const doc = parseHtml(html), ps = Guard.pageState(doc);
          if (ps !== 'ok') { Guard.fault(ps, 'loot pickup'); break; }
          if (!Guard.chromeOk(doc)) continue;
          const b = parseBattle(doc); if (!hasData(b)) continue;
          const extra = info.kind === 'dungeon' ? { kind: 'dungeon', dtype: info.dtype, locationId: info.locationId, boss: !!info.boss } : { kind: 'wave', gate: info.gate, wave: info.wave };
          const rec = Object.assign({ name: clean(info.name), scannedAt: Date.now() }, extra, { isBoss: true }, b);
          const cur = lootStore.get(), prev = cur && cur.bosses && typeof cur.bosses === 'object' ? cur.bosses : {};
          lootStore.set({ v: 1, at: Date.now(), bosses: Object.assign({}, prev, { [low]: rec }) });
          log(`📚 picked up the loot options of ${esc(rec.name)} (${rec.loot.length} drop${rec.loot.length === 1 ? '' : 's'})`, 'info');
          UI.dirty();
        } catch (e) { if (Guard.isFaulted()) break; }
        await sleep(600);
      }
    } finally { auto.busy = false; }
  }
  return { available: true, run, stop, download, text, learn };
})());

/* ===================================================================================================================
 * PART 5a — FARM: the ONE auto-farm service every task shares (Adventure Guild quests, Battle Pass hunt, whatever comes next)
 *
 * The site's Auto-Farm only works on BASIC MOBS IN WAVES (never bosses, dungeons or the cube), so that is the only thing it is used for:
 * the Monsters task keeps fighting bosses by hand, tasks ask Farm for "N kills of mob X at >= D damage" (Farm.want) and Farm does the rest.
 *
 *   - TWO WAYS to do a request, chosen AUTOMATICALLY for every run (nothing to configure but one switch, "Use Auto-Farm", which is live):
 *       Auto-Farm      level 400+ and the switch on: the site's API batches several mobs (needs the monster type ids, below)
 *       attack path    under level 400 (the game locks Auto-Farm), switch off, or the site refuses it: the same swings the boss engine makes
 *                      (join → tier by damage profile → stamina / HP potions) on basic wave mobs until your damage on each reaches the
 *                      minimum. Needs only the mob's name. Nothing is sent to the Auto-Farm API while it is locked or off.
 *     Reaching level 400 or flipping the switch while a run is going ends that run cleanly and the next one uses the other way.
 *     Ids for Auto-Farm come from a learned cache (every wave page that DOES show the panel teaches it) or nothing to type.
 *   - LOOT is found the way the Dragon Realm script does it: the wave page is read in its dead view (checked to BE the dead view, asked again
 *     if the cookie swap handed back the alive one), cards that are dead + joined + damaged + not despawned count, a stack counts as its size,
 *     a corpse far bigger than what is still needed is left alone, and live mobs that already carry the minimum damage are only waited for.
 *   - Several targets share one run when their stacks are within 10% of each other (the Dragon Realm orchestrator's rule: a small remainder
 *     never drags a full 250-stack along). Each target stacks at most 250 per cycle; kills = stack x cycles.
 *     The active quest's mob leads the run, and every mob that is done in ONE cycle (need <= 250) rides along: all the queued kill quests are
 *     pre-killed together with it instead of one run each.
 *   - Your own Auto-Farm set-up is captured BEFORE it is touched and put back afterwards (owed + persisted: a reload mid-run still restores it).
 *     The restore trusts the ids it captured (an event mob that is not in the base waves still goes back), asks for a new id by name only if the
 *     server refuses one, never throws the snapshot away when a target cannot be put back, and says which ones.
 *   - While a run is going the Monsters engine is paused (one stamina pool), and put back to work when the run is over.
 * ================================================================================================================ */
Object.assign(Farm, (() => {
  const ACT = '/auto_farm_actions.php', STAT = '/auto_farm_status.php';
  const DRY_MS = 40000, DRY_LOOK = 15000, MAX_REARMS = 40, POT_IDS = { large: 251, full: 35 };      // dry run: no kill for DRY_MS with the bar at or under half -> look every DRY_LOOK; at most MAX_REARMS top-ups per run; POT_IDS: the site's item ids (the panel's own list wins, see learn)
  const LEVEL_LOCK = 400, MAX_STACK = 250, SIMILAR = 0.9, GAP = 180, POLL = 5000, BLIND_POLL = 20000, EXTRA = 1, UNLIMITED = 999999, DEMAND_TTL = 30 * 60000, PROBE_TTL = 10 * 60000, HELD_MARGIN = 3 * 60, WHERE_TTL = 20 * 60000;       // HELD_MARGIN (s): a kill-ahead corpse that would expire within this long no longer counts as held (the chain of quests uses them within a few minutes, so keep it short: a wide margin re-kills mobs that are about to be looted)
  const store = Core.store(ID + '-farm', { def: { snap: null, owed: false, ids: {} } });
  const idxStore = Core.store(ID + '-farm-index', { def: { fullAt: 0, where: {}, known: {} } });   // which page each mob lives on: survives a reload, so the first quest check after one is not a sweep of every page
  const S = { where: new Map(), known: new Map(), fullDeadAt: 0, idxDirty: false, acctFull: false, busy: false, running: false, dirty: false, served: new Map(), kick: 0, lastActive: 0, hold: false, retryAt: 0, sess: null, qtxt: '', stop: false, recheck: false, looted: new Set(), line: '', last: '', probe: null, probeAt: 0, demands: new Map(), skipped: new Map(), runs: 0, kills: 0, waves: { at: 0, alive: new Map() } };
  const stateOf = () => Object.assign({ snap: null, owed: false, ids: {} }, store.get() || {});
  const patch = (p) => { const s = Object.assign(stateOf(), p); store.set(s); return s; };
  const say = (line) => { S.line = line; UI.dirty('tasks'); };
  (function loadIdx() {                                                      // the page index learned before the last reload (a full sweep older than WHERE_TTL still forces a fresh one, see survey)
    try {
      const d = idxStore.get() || {}, now = Date.now();
      for (const [k, v] of Object.entries(d.known || {})) if (k && v && v.name) S.known.set(k, { name: String(v.name), boss: !!v.boss });
      for (const [k, urls] of Object.entries(d.where || {})) if (k && Array.isArray(urls) && urls.length) S.where.set(k, new Map(urls.map((u) => [String(u), now])));
      const at = Number(d.fullAt) || 0; S.fullDeadAt = at > 0 && at <= now ? at : 0;
    } catch (_) { /* nothing saved yet */ }
  })();
  function flushIdx() {
    if (!S.idxDirty) return; S.idxDirty = false;
    try { idxStore.set({ fullAt: S.fullDeadAt, known: Object.fromEntries(S.known), where: Object.fromEntries([...S.where].map(([k, w]) => [k, [...w.keys()]])) }); } catch (_) { S.idxDirty = true; }
  }

  /* ---- site requests (through Act.run: one state-changing request at a time, with the other parts) ---- */
  const rq = (url, body) => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    const init = body ? { method: 'POST', credentials: 'include', signal: ctl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }, body } : { credentials: 'include', cache: 'no-store', signal: ctl.signal };
    return fetch(url + (body ? '' : '?_=' + Date.now()), init)
      .then(async (r) => { let j = null; try { j = await r.json(); } catch (_) { /* not json: a login page, an error page */ } return { http: r.status, json: j, ok: !!(j && j.ok), msg: String((j && (j.msg || j.message || j.error)) || ''), net: false }; })
      .catch((e) => ({ http: 0, json: null, ok: false, msg: String((e && e.message) || e), net: true }))
      .finally(() => clearTimeout(timer));
  };
  const api = (action, p) => Act.run(() => rq(ACT, new URLSearchParams(Object.assign({ action }, p || {})).toString()), GAP);
  async function status() {
    const r = await rq(STAT), set = r.json && r.json.settings;
    return { ok: !!(r.ok && set), settings: set || null, targets: r.json && Array.isArray(r.json.targets) ? r.json.targets : [], msg: r.msg, http: r.http, net: r.net };
  }
  const capOut = (v) => { const n = Number(v); if (!Number.isFinite(n)) return 0; return n < 0 ? UNLIMITED : Math.max(0, Math.floor(n)); };

  /* ---- may Auto-Farm be used right now? '' = yes, else why not. Read live, so the switch and the level take effect at once ---- */
  function locked() {
    if ((cfg.tasks.farm || {}).auto === false) return 'Auto-Farm is switched off';
    const lv = Me.level();
    if (lv > 0 && lv < LEVEL_LOCK) return `Auto-Farm is locked below level ${LEVEL_LOCK} (you are level ${lv})`;
    return '';
  }
  const wantAuto = () => !locked();
  function mode() {                                                       // what the next run will use: { kind: 'auto' | 'hand', why }
    const lk = locked(); if (lk) return { kind: 'hand', why: lk };
    const pr = S.probe; if (pr && !pr.ok && !pr.transient) return { kind: 'hand', why: 'Auto-Farm refused: ' + pr.why };
    return { kind: 'auto', why: '' };
  }
  function nudge() {                                                      // the switch was flipped: a running run notices, an idle one re-plans now
    S.probe = null; S.probeAt = 0;
    if (S.busy) S.recheck = true;
    wake(300);                                                            // (a pass already running marks itself dirty and re-plans when it ends)
    UI.dirty('tasks');
  }
  /* ---- is it usable at all? Asks the API (only when it is not locked or switched off) ---- */
  async function probe(force) {
    const lk = locked(); if (lk) { S.probe = { ok: false, why: lk, locked: true }; S.probeAt = 0; return S.probe; }       // never remembered: reaching 400 is noticed at once
    if (!force && S.probe && !S.probe.locked && Date.now() - S.probeAt < PROBE_TTL) return S.probe;
    const s = await status();
    let res;
    if (s.ok) res = { ok: true, via: 'status', blind: false };
    else if (s.net) return S.probe || { ok: false, why: 'network error — will retry', transient: true };          // not remembered
    else {
      // The status page may be refused below level 400 while the action API still answers: ask it something harmless ("off").
      const t = await api('toggle', { enabled: 0 });
      res = t.ok ? { ok: true, via: 'actions', blind: true } : { ok: false, why: t.msg || s.msg || `HTTP ${s.http || t.http}`, blind: true };
    }
    if (!res.ok) res.why = `Auto-Farm refused: ${res.why}`;
    S.probe = res; S.probeAt = Date.now(); UI.dirty('tasks');
    return res;
  }

  /* ---- monster ids: the Auto-Farm API wants the monster TYPE id, which only the site's own panel shows ---- */
  /* ---- name matching: one key for every spelling the site uses (case, spacing, punctuation, accents, plural / singular), then a careful typo fallback ---- */
  const IRREG = { fungi: 'fungu', mice: 'mouse', geese: 'goose', oxen: 'ox', teeth: 'tooth', feet: 'foot', children: 'child', people: 'person' };
  const MEN_KEEP = /^(?:omen|specimen|abdomen|acumen|regimen|stamen|bitumen|albumen|cyclamen|lumen|foramen)$/;   // singular words that merely end in -men
  const singular = (t) => (IRREG[t] || (MEN_KEEP.test(t) ? t : t.endsWith('men') ? t.slice(0, -3) + 'man' : t.endsWith('ies') && t.length > 4 ? t.slice(0, -3) + 'y' : t.endsWith('ves') && t.length > 4 ? t.slice(0, -3) + 'f' : t.endsWith('s') && t.length > 3 && !t.endsWith('ss') ? t.slice(0, -1) : t));
  const loose = (t) => t.replace(/ie$/, 'y').replace(/ve$/, 'f').replace(/fe$/, 'f');            // zombie = zombies, hive = hives, knife = knives (one stem for both forms)
  const keyOf = (n) => { const w = String(n || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’‘`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(?:the|a|an)\s+/, '').split(' ').filter(Boolean); if (w.length) w[w.length - 1] = loose(singular(w[w.length - 1])); return w.join(' '); };
  const osa = (a, b) => { const d = []; for (let i = 0; i <= a.length; i++) { d[i] = [i]; for (let j = 1; j <= b.length; j++) d[i][j] = i ? 0 : j; }
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); }
    return d[a.length][b.length]; };
  // typo fallback: the SAME number of words, exactly ONE word different (6+ letters, no digits, one slip — two for a 10+ letter word), and only ONE known name that close.
  // Never across numerals or short words (Golem 1 / Golem 2, Guard I / Guard II) and never when two names are that close: a wrong monster is worse than "not found".
  // one name is the other with leading words added ("Flamecasters" on the quest, "Lizardman Flamecaster" on the wave): same mob when the shared tail is 5+ letters and only ONE known name fits
  const tailOf = (k, keys) => { let hit = '', n = 0; for (const c of keys) { if (c === k) return c; if ((c.endsWith(' ' + k) && k.length >= 5) || (k.endsWith(' ' + c) && c.length >= 5)) { hit = c; n++; } } return n === 1 ? hit : ''; };
  const fuzzyKey = (k, keys) => { keys = Array.from(keys); const tail = tailOf(k, keys); if (tail) return tail; const kt = k.split(' '); let hit = '', n = 0;
    for (const c of keys) { if (c === k) return c; const ct = c.split(' '); if (ct.length !== kt.length) continue;
      const diff = []; for (let i = 0; i < kt.length; i++) if (kt[i] !== ct[i]) diff.push(i); if (diff.length !== 1) continue;
      const a = kt[diff[0]], b = ct[diff[0]]; if (a.length < 6 || b.length < 6 || /\d/.test(a + b)) continue;
      if (osa(a, b) <= (Math.min(a.length, b.length) >= 10 ? 2 : 1)) { hit = c; n++; } }
    return n === 1 ? hit : ''; };
  const fuzzyGet = (map, k) => { const c = fuzzyKey(k, map.keys()); return c ? map.get(c) : undefined; };
  const fuzzyNote = new Set();
  const idOk = (v) => /^\d+$/.test(String(v || '').trim()) && Number(v) > 0;
  function learn(doc) {                                                   // every page that shows the panel teaches the cache
    if (!doc) return 0; const ids = Object.assign({}, stateOf().ids); let n = 0;
    const put = (id, label) => { id = String(id || '').trim(); label = String(label || '').replace(/\s+/g, ' ').trim(); const k = keyOf(label); if (idOk(id) && k && ids[k] !== id) { ids[k] = id; n++; } };
    doc.querySelectorAll('#afAddMonster option, .afTMonster option').forEach((o) => put(o.value, o.textContent));
    doc.querySelectorAll('#afMultiGrid .af-ms-check').forEach((c) => put(c.value, (c.closest('label') || {}).innerText));
    doc.querySelectorAll('.monster-card').forEach((c) => {                // opportunistic: a card that carries its type id itself
      const nm = c.dataset.name; if (!nm) return;
      for (const k of Object.keys(c.dataset)) if (/^(monster)?(type|template|mob)id$/i.test(k) && idOk(c.dataset[k])) put(c.dataset[k], nm);
    });
    if (n) patch({ ids });
    const pots = Object.assign({}, stateOf().pots); let pn = 0;                // the stamina-potion priority list names each potion's item id
    doc.querySelectorAll('#afStPriority option').forEach((o) => { const id = String(o.value || '').trim(), k = String(o.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase(); if (idOk(id) && k && pots[k] !== id) { pots[k] = id; pn++; } });
    if (pn) patch({ pots });
    return n;
  }
  const potId = (item) => { const k = String(item || '').trim().toLowerCase(), p = stateOf().pots || {}; return Number(p[k]) || (/full/i.test(k) ? POT_IDS.full : POT_IDS.large); };
  const typed = () => ({});                                               // (ids are learned from the site's own panel, nothing to type)
  function lookup(name) {
    const k = keyOf(name), all = {}; for (const [c, id] of Object.entries(Object.assign({}, stateOf().ids, typed()))) all[keyOf(c)] = id;   // (ids saved under an older spelling rule are re-keyed here)
    if (all[k]) return all[k];
    const f = fuzzyKey(k, Object.keys(all)); return f ? all[f] : null;
  }

  /* ---- wave pages ---- */
  function waveUrls() {
    const seen = new Set(), out = [];
    const add = (u) => { try { const x = new URL(u, BASE), k = x.pathname + x.search; if (!seen.has(k)) { seen.add(k); out.push(k); } } catch (_) { /* not a url */ } };
    for (const d of Roster.list) { if (d.kind !== 'wave') continue; const l = bossLoc(d.low); if (l) add(`/active_wave.php?gate=${l.gate}&wave=${l.wave}`); }
    [[3, 3], [3, 5], [3, 8], [5, 9]].forEach(([g, w]) => add(`/active_wave.php?gate=${g}&wave=${w}`));
    return out;
  }
  const wavePage = (u, mode) => Lane.run(async () => {
    try {
      const doc = parseHtml(await netText(u, { force: true, ttl: 0, key: `ma:farm:${mode}:${u}` }, mode)), st = Guard.pageState(doc);
      if (st !== 'ok') { Guard.fault(st, 'farm ' + u); return null; }
      return doc;
    } catch (_) { return null; }
  });
  const stackOf = (c) => { const b = c.querySelector('.stack-badge'), m = b && /x\s*([\d,]+)/i.exec(b.textContent || ''), n = m ? parseInt(m[1].replace(/,/g, ''), 10) : 1; return n > 0 ? n : 1; };
  const cardsOf = (doc) => Array.from(doc.querySelectorAll('.monster-card')).map((c) => ({
    id: Scan.cardId(c), name: String(c.dataset.name || (c.querySelector('.monster-name,.name,h2,h3') || {}).textContent || '').trim(), dead: c.dataset.dead === '1', joined: c.dataset.joined === '1',
    dmg: parseNum(c.dataset.userdmg, 0), expire: parseNum(c.dataset.expire, 0), boss: c.dataset.boss === '1', w: stackOf(c),
  })).filter((c) => c.id && c.name);
  /* ---- loot detection (the Dragon Realm way) ---- */
  const deadView = (doc) => /show\s*alive/i.test(String((doc.getElementById('toggleDeadBtn') || {}).textContent || '')) || /dead\s*monsters/i.test(String((doc.querySelector('.monster-section-title') || {}).textContent || '')) || !!doc.querySelector('.monster-card[data-dead="1"]');
  async function graveyard(u) {          // the dead view of a wave page, verified: the cookie swap can silently hand back the alive view. null = page unavailable, false = not verified
    for (let i = 0; i < 2; i++) { const doc = await wavePage(u, 'all'); if (!doc) return null; if (deadView(doc)) return doc; await sleep(400); }
    return false;
  }
  function note(u, cards) {                                                  // every page read teaches: this mob is on this page; this is its name; boss or not
    const now = Date.now();
    for (const c of cards) { const k = keyOf(c.name); if (!k) continue; const prev = S.known.get(k), boss = !!(c.boss || (prev && prev.boss)); if (!prev || prev.boss !== boss) S.idxDirty = true; S.known.set(k, { name: (prev && prev.name) || c.name, boss });
      if (!c.boss) { let w = S.where.get(k); if (!w) S.where.set(k, w = new Map()); if (!w.has(u)) S.idxDirty = true; w.set(u, now); } }
  }
  async function survey(match, wantLive, keys) {   // every wave page: { live: cards of mobs still up, dead: lootable corpses you damaged, verified, full }
    // `keys` (names, dead view only): once a full sweep is recent, only the pages where those mobs have been seen are read — not the whole graveyard for every quest
    const live = [], dead = [], seen = new Set(), now = Math.floor(Date.now() / 1000), all = waveUrls(); let verified = true, urls = all, failed = false;
    if (keys && !wantLive && Date.now() - S.fullDeadAt < WHERE_TTL) {
      const sub = new Set(); let ok = true;
      for (const k of keys) { const w = S.where.get(k); if (!w || !w.size) { ok = false; break; } for (const u of w.keys()) sub.add(u); }
      if (ok) urls = all.filter((u) => sub.has(u));
    }
    const full = urls.length === all.length;
    for (const u of urls) {
      if (wantLive) { const a = await wavePage(u, 'alive'); if (a) { const ca = cardsOf(a); note(u, ca); for (const c of ca) { if (c.dead || c.boss || !match(c.name) || seen.has(c.id)) continue; seen.add(c.id); live.push(c); } } await sleep(120); }
      const g = await graveyard(u);
      if (g === false) verified = false; else if (g === null) failed = true;
      else if (g) { const cg = cardsOf(g); note(u, cg); for (const c of cg) { if (!c.dead || c.boss || !match(c.name) || seen.has(c.id) || !c.joined || c.dmg <= 0 || (c.expire > 0 && c.expire < now)) continue; seen.add(c.id); dead.push(c); } }
      await sleep(120);
    }
    if (full && verified && !failed) { S.fullDeadAt = Date.now(); S.idxDirty = true; }   // only a verified dead-view sweep of EVERY page counts as the full picture
    flushIdx();
    return { live, dead, verified, full };
  }
  async function lootOne(id) {
    const res = await Act.run(() => post('/loot.php', { monster_id: String(id) }), cfg.minActionGapMs), j = res && res.json;
    const ok = !!((j && j.status === 'success') || (!j && /success|looted|claimed/i.test((res && res.text) || '')));
    if (ok) { S.looted.add(String(id)); if (S.looted.size > 5000) for (const k of S.looted) { S.looted.delete(k); if (S.looted.size <= 4000) break; } }   // (a corpse id is only ever looted once; the dead view forgets old ones)
    await sleep(cfg.autoLoot.claimGapMs ?? 250);
    return ok;
  }
  async function alive(force) {                                           // name key -> { name, count, boss, url } over every known wave (cached a minute); also teaches the id cache
    if (!force && Date.now() - S.waves.at < 60000) return S.waves.alive;
    const m = new Map();
    for (const u of waveUrls()) {
      const doc = await wavePage(u, 'alive'); if (!doc) continue; learn(doc);
      note(u, cardsOf(doc));
      for (const c of cardsOf(doc)) { if (c.dead) continue; const k = keyOf(c.name), e = m.get(k) || { name: c.name, count: 0, boss: false, url: u }; e.count++; e.boss = e.boss || c.boss; m.set(k, e); }
      await sleep(120);
    }
    S.waves = { at: Date.now(), alive: m }; return m;
  }
  // can this mob be done? { ok, id } (Auto-Farm), { ok, manual, why } (attack path: no id needed) or { ok:false, why } (a boss, or the network is down)
  async function canFarm(name) {
    const low = String(name || '').toLowerCase().trim(); if (!low) return { ok: false, why: 'no monster name' };
    const nk = keyOf(name);
    if (Roster.get(low) || Roster.list.some((d) => keyOf(d.name) === nk)) return { ok: false, why: 'a boss — the Monsters task fights it' };
    const pr = await probe();
    if (!pr.ok && pr.transient) return { ok: false, why: pr.why };
    const near = (m) => m.get(nk) || fuzzyGet(m, nk);
    let seen = near(S.waves.alive || new Map()) || near(S.known);                       // (a mob seen before keeps its name and boss flag: no sweep of every page because it is dead right now)
    if (!seen) { const m = await alive(); seen = near(m) || near(S.known); }                // the cached view (a minute): not one full wave sweep per quest per look
    if (seen && seen.boss) return { ok: false, why: 'a boss — only basic wave mobs are done here' };
    if (seen && keyOf(seen.name) !== nk && !fuzzyNote.has(nk)) { fuzzyNote.add(nk); log(`🌾 auto-farm: “${esc(name)}” read as “${esc(seen.name)}” (spelling) — check it is the right mob`, 'info'); }
    if (!pr.ok) return { ok: true, manual: true, locked: !!pr.locked, why: pr.why, seen: !!seen, canon: seen ? seen.name : '' };                  // locked / off / refused: the normal attack path
    const id = lookup(seen ? seen.name : name);
    if (!id) return { ok: true, manual: true, why: `no Auto-Farm id for "${seen ? seen.name : name}" yet (it is learned from a wave page that shows the site's Auto-Farm panel)`, seen: !!seen, canon: seen ? seen.name : '' };
    return { ok: true, id, seen: !!seen, canon: seen ? seen.name : '' };
  }

  /* ---- planner: 10% rule ---- */
  function plan(list) {
    const rem = new Map(), info = new Map(), shown = new Map();
    for (let d of list) {
      const n = Math.max(0, Math.floor(Number(d.need) || 0)); if (!n) continue;
      const kk = keyOf(d.name); if (!shown.has(kk)) shown.set(kk, d.name);              // "Zombie" and "Zombies" are ONE target (the site refuses the same monster twice)
      d = Object.assign({}, d, { name: kk });
      rem.set(d.name, Math.max(rem.get(d.name) || 0, n));                // two owners wanting the same mob share the kills (the bigger need wins)
      const o = info.get(d.name) || { id: d.id, minDamage: 0, defer: true }; o.minDamage = Math.max(o.minDamage, Number(d.minDamage) || 0); o.id = o.id || d.id; o.defer = o.defer && !!d.defer; info.set(d.name, o);   // defer: only quests that are not active want it, so the corpses wait
    }
    const batches = []; let guard = 0;
    while ([...rem.values()].some((v) => v > 0) && guard++ < 500) {
      const avail = [...rem.keys()].filter((k) => rem.get(k) > 0), stack = new Map(avail.map((k) => [k, Math.min(MAX_STACK, rem.get(k))]));
      const live = avail.filter((k) => !info.get(k).defer), base = live.length ? live : avail;   // a quest that is active now leads the run
      const floor = Math.max(...base.map((k) => stack.get(k))) * SIMILAR, names = base.filter((k) => stack.get(k) >= floor);
      const cycles = Math.max(1, Math.min(...names.map((k) => Math.floor(rem.get(k) / stack.get(k)))));
      if (cycles === 1) for (const k of avail) if (!names.includes(k) && rem.get(k) <= MAX_STACK) names.push(k);   // one cycle only: every mob that is done in one cycle (stack = what is needed) shares this run, so ALL the queued quests are killed together
      const targets = names.map((k) => ({ name: shown.get(k) || k, key: k, id: info.get(k).id, minDamage: info.get(k).minDamage, defer: !!info.get(k).defer, stack: stack.get(k), kills: stack.get(k) * cycles }));
      batches.push({ cycles, targets, total: targets.reduce((a, t) => a + t.kills, 0), cycleTotal: targets.reduce((a, t) => a + t.stack, 0) });
      for (const t of targets) rem.set(t.key, Math.max(0, rem.get(t.key) - t.kills));
    }
    return batches;
  }

  /* ---- the site's own panel (when it shows one): target rows + loot inputs. A row whose monster is not in the page's list (an event mob) is still read. ---- */
  function panelOf(doc) {
    if (!doc || !doc.querySelector('.af-row[data-target-id], #afAddMonster, #autoFarmBody')) return null;
    const num = (el, d) => { const n = parseInt(String((el && el.value) || ''), 10); return Number.isFinite(n) ? n : d; };
    const rows = Array.from(doc.querySelectorAll('.af-row[data-target-id]')).map((row) => {
      const sel = row.querySelector('.afTMonster'), opt = sel && ((sel.options && sel.selectedIndex >= 0 && sel.options[sel.selectedIndex]) || sel.querySelector('option[selected]'));
      const id = String((sel && sel.value) || (opt && opt.value) || row.getAttribute('data-monster-id') || '').trim();
      const name = String((opt && opt.textContent) || row.getAttribute('data-monster-name') || '').replace(/\s+/g, ' ').trim();
      const q = (s) => row.querySelector(s);
      return { targetId: row.getAttribute('data-target-id'), monsterId: idOk(id) ? id : '', name, enabled: String((q('.afTEnabled') || {}).value ?? '1') !== '0', mode: num(q('.afTMode'), 1), minDamage: num(q('.afTMin'), 0), stack: Math.max(1, num(q('.afTStack'), 1)) };
    });
    const g = (id) => { const e = doc.getElementById(id); return e ? e.value : null; };
    return { rows, autoLoot: g('afAutoLootToLevel'), expLeft: g('afPrcExpLeft'), hasList: !!doc.querySelector('#afAddMonster') };
  }

  /* ---- snapshot / restore of the player's own set-up ---- */
  const KEYS = ['TOTAL_MONSTERS_TO_KILL', 'AUTO_LOOT_TO_LEVEL', 'PRC_EXP_LEFT', 'STAM_POT_PRIORITY_ITEM_ID', 'HP_POTIONS_MAX_TO_USE', 'STAM_POT_SMALL_ITEM_MAX_TO_USE', 'STAM_POT_HALF_ITEM_ID_MAX_TO_USE', 'STAM_POT_FULL_ITEM_ID_MAX_TO_USE', 'STAM_POT_ADV_ITEM_MAX_TO_USE'];
  async function capture() {
    const s = await status(); let panel = null;
    for (const u of waveUrls().slice(0, 4)) { const doc = await wavePage(u, 'alive'); learn(doc); panel = panelOf(doc); if (panel) break; }
    const norm = (t) => ({ targetId: t.targetId || t.TARGET_ID || '', monsterId: String(t.monsterId ?? t.MONSTER_ID ?? ''), name: String(t.monsterName ?? t.MONSTER_NAME ?? '').trim(), enabled: Number(t.enabled ?? t.IS_ENABLED ?? 1) !== 0 && (t.enabled ?? t.IS_ENABLED) !== false, mode: Number(t.mode ?? t.DAMAGE_OR_CAP ?? 1), minDamage: Number(t.minDamage ?? t.MIN_DAMAGE ?? 0), stack: Math.max(1, Number(t.maxStack ?? t.MAX_STACK_PER_HIT ?? t.stack ?? 1)) });
    const targets = panel && panel.rows.length ? panel.rows : (s.ok ? s.targets.map(norm) : []);
    const settings = {}; if (s.ok) for (const k of KEYS) if (s.settings[k] != null) settings[k] = s.settings[k];
    if (panel) { if (panel.autoLoot != null) settings.AUTO_LOOT_TO_LEVEL = Number(panel.autoLoot); if (panel.expLeft != null) settings.PRC_EXP_LEFT = Number(panel.expLeft); }
    const running = s.ok && Number(s.settings.IS_ENABLED) === 1 && Number(s.settings.FINISHED) !== 1;
    return { at: Date.now(), enabled: running || AF.paused(), settings, targets, seen: !!panel || (s.ok && s.targets.length > 0), blind: !s.ok };
  }
  async function putTarget(t) {
    const body = (id) => ({ MONSTER_ID: id, DAMAGE_OR_CAP: t.mode, MIN_DAMAGE: t.minDamage, IS_ENABLED: t.enabled ? 1 : 0, MAX_STACK_PER_HIT: t.stack });
    let r = t.monsterId ? await api('add_target', body(t.monsterId)) : { ok: false, msg: 'no id captured' };
    if (!r.ok && t.name) {                                                // the captured id was refused (event over / changed): look the mob up again by name
      let alt = lookup(t.name); if (!alt) { await alive(true); alt = lookup(t.name); }
      if (alt && String(alt) !== String(t.monsterId)) r = await api('add_target', body(alt));
    }
    if (!r.ok && t.monsterId) { await sleep(800); r = await api('add_target', body(t.monsterId)); }   // one more go with the id it had: a single refusal is often a hiccup
    return r;
  }
  async function restore(why) {
    const st = stateOf(), snap = st.snap; if (!snap) { patch({ owed: false }); return { ok: true, put: 0, left: [] }; }
    const s = await status(); if (!s.ok && s.net) throw new Error('the site could not be reached');      // nothing was put back: the set-up stays owed, and is tried again (a reload during an outage used to give it up as "an ended event")
    if (s.ok && Number(s.settings.FINISHED) === 1) await api('reset');
    await api('toggle', { enabled: 0 });
    const clr = await api('clear_targets'); if (!clr.ok) throw new Error('could not clear the target list: ' + (clr.msg || 'no reply'));   // (adding yours on top of the run's would mix the two)
    if (Object.keys(snap.settings || {}).length) {                         // ONE call with everything: the endpoint resets any field that is left out
      const set = Object.assign({}, snap.settings);
      for (const k of ['TOTAL_MONSTERS_TO_KILL', 'HP_POTIONS_MAX_TO_USE', 'STAM_POT_SMALL_ITEM_MAX_TO_USE', 'STAM_POT_HALF_ITEM_ID_MAX_TO_USE', 'STAM_POT_FULL_ITEM_ID_MAX_TO_USE', 'STAM_POT_ADV_ITEM_MAX_TO_USE']) if (set[k] != null) set[k] = capOut(set[k]);
      await api('save_settings', set);
    }
    const put = [], left = [];
    for (const t of snap.targets || []) { const r = await putTarget(t); (r.ok ? put : left).push(t.name || t.monsterId || '?'); await sleep(100); }
    if (snap.enabled && put.length) { await api('toggle', { enabled: 1 }); AF.clearPaused(); }
    else if (snap.enabled && !(snap.targets || []).length) AF.clearPaused();
    if (left.length) { patch({ owed: false, snap: Object.assign({}, snap, { left }) }); log(`⚠️ auto-farm: put back ${put.length} of ${put.length + left.length} of your targets (${why || 'restore'}) — could not re-add: ${left.map(esc).join(', ')} (an ended event?). Your saved set-up is kept; it is tried again on the next run and after a reload`, 'warn'); }
    else { patch({ owed: false }); if (put.length) log(`↩ auto-farm: your ${put.length} target${put.length === 1 ? '' : 's'} and settings are back${snap.enabled ? ' (running again)' : ''}`, 'ok', 'farm-run'); }
    return { ok: !left.length, put: put.length, left };
  }

  /* ---- one run of one batch ---- */
  function settingsFor(batch, killed) {
    const set = { TOTAL_MONSTERS_TO_KILL: killed + batch.total + EXTRA, AUTO_LOOT_TO_LEVEL: 0, PRC_EXP_LEFT: 80 };   // auto-loot off: the corpses are looted here (quest credit comes from the loot)
    const big = (on) => (on ? UNLIMITED : 0), item = cfg.stam.item, st = cfg.stam.enabled && !Potions.held();
    const q = Math.floor(Number(cfg.stam.queue)), queue = (on) => (on ? (Number.isFinite(q) ? (q > 0 ? q : UNLIMITED) : 10) : 0);   // the potions the server may drink in this run (0 in Settings = no limit); when they are gone the run goes dry, see refuel
    Object.assign(set, { HP_POTIONS_MAX_TO_USE: big(cfg.hp.enabled), STAM_POT_SMALL_ITEM_MAX_TO_USE: 0, STAM_POT_ADV_ITEM_MAX_TO_USE: 0,
      STAM_POT_HALF_ITEM_ID_MAX_TO_USE: queue(st && /large/i.test(item)), STAM_POT_FULL_ITEM_ID_MAX_TO_USE: queue(st && /full/i.test(item)),
      STAM_POT_PRIORITY_ITEM_ID: st ? potId(item) : 0 });       // (the endpoint resets a field that is left out: the potion to drink first has to be named too)
    return set;
  }
  async function corpses(batch, all) {                                         // dead mobs of this batch that you damaged enough, still lootable (a stack counts as its size)
    const want = new Map(batch.targets.map((t) => [keyOf(t.name), t])), list = [], per = {}; let total = 0;
    const sv = await survey((n) => want.has(keyOf(n)), false);
    for (const c of sv.dead) { const t = want.get(keyOf(c.name)); if (!t || (t.defer && !all) || c.dmg < t.minDamage || S.looted.has(String(c.id))) continue; list.push({ id: c.id, name: t.name, w: c.w, defer: !!t.defer }); per[t.name] = (per[t.name] || 0) + c.w; total += c.w; }
    return { list, per, total, verified: sv.verified };
  }
  async function lootAll(batch) {                                              // ONE sweep of the graveyard: it serves the loot below and the kill-ahead count after it (returned as `all`)
    let all = await corpses(batch, true); if (!all.verified) { await sleep(1500); all = await corpses(batch, true); }   // the dead view could not be confirmed: look once more before believing "nothing there"
    const al = all.list.filter((r) => !r.defer), c = { list: al, total: al.reduce((n, r) => n + r.w, 0), verified: all.verified };   // (corpses held for a quest that is not active yet are never looted)
    const room = new Map(batch.targets.map((t) => [t.name, t.defer ? 0 : t.kills])); let n = 0;      // only as many as the quest asked for: extras stay for the next quest that wants that mob
    for (const r of c.list.slice().sort((a, b) => a.w - b.w)) { if (S.stop) break; const l = room.get(r.name) || 0; if (l <= 0 || r.w > l * 1.5) continue; if (await lootOne(r.id)) { n += r.w; room.set(r.name, l - r.w); } }
    return { n, of: c.total, verified: c.verified, all };
  }
  async function waitFor(batch) {
    const stallMs = 10 * 60000; let last = -1, moved = Date.now(), offSince = 0, lookAt = 0, topUpAt = -1, topUps = 0;
    for (;;) {
      if (S.stop || !Tab.isMain()) return 'stopped';
      if (!wantAuto()) return 'switched';                                  // the switch went off (or the level says no): this run ends, the next one uses the attack path
      if (batch.targets.every((t) => t.defer) && collect().some((d) => !d.defer)) return 'preempted';   // a quest is active now: it goes first, what is killed so far stays counted
      S.recheck = false;
      await sleep(S.probe && S.probe.blind ? BLIND_POLL : POLL);
      const s = await status(); let killed;
      if (s.ok) {
        const set = s.settings; killed = Number(set.TOTAL_MONSTERS_TO_KILLED || 0);
        if (Number(set.FINISHED || 0) === 1) return 'finished';
        if (Number(set.IS_ENABLED || 0) === 0) { offSince = offSince || Date.now(); if (Date.now() - offSince > 20000) return 'disabled'; } else offSince = 0;
      } else if (s.net) { moved = Date.now(); continue; }                // the site could not be reached: the stall clock waits too, or the first answer after a long outage would read as a stall
      else { killed = (await corpses(batch, true)).total; if (killed >= batch.total) return 'finished'; }       // no status page (below level 400): count the corpses
      S.kills = killed; say(`${S.qtxt ? S.qtxt + ' · ' : ''}${killed}/${batch.total} kills · ${batch.targets.map((t) => t.name).join(', ')}${batch.targets.every((t) => t.defer) ? ' (ahead)' : ''}`);
      if (killed !== last) { last = killed; moved = Date.now(); }
      else {
        if (cfg.stam.enabled && Date.now() - moved > DRY_MS && Date.now() - lookAt > DRY_LOOK) {   // potions are on and no kill for a while: is it the stamina? (the bar at or under half: a potion would not be wasted). With potions off nothing changes: the old stall rule below
          lookAt = Date.now(); try { await syncMe(); } catch (_) { /* */ }
          if (stamLow()) {
            if (killed === topUpAt || topUps >= MAX_REARMS) { log(`🌾 auto-farm: a potion was drunk but nothing was killed since (${killed} kills) — stopping the run instead of drinking more`, 'warn'); return 'dry'; }
            const r = await refuel(batch);
            if (r !== 'ok') return 'dry';
            topUpAt = killed; topUps++; moved = Date.now();
          }
        }
        if (Date.now() - moved > stallMs) return 'stalled';
      }
    }
  }
  /* ---- a run that went dry: the potions queued for the server are used up (or it is not drinking them). The site refuses item use while its Auto-Farm is on,
   * so: stop it, drink one by hand, queue a fresh batch and start it again. No potion to drink (none left / on hold / saved for a level-up) = 'none': the run ends and waits for the hourly tick. ---- */
  const regenMs = () => { let secs = 60; try { secs = Core.me.secondsToTick(); } catch (_) { /* */ } return Math.max(60, secs + 5) * 1000; };
  const stamLow = () => { if (!Me.stamKnown()) return false; const mx = Me.maxStam(); return mx > 0 ? Me.stam() <= mx * 0.5 : Me.stam() < 100; };
  async function refuel(batch) {
    await api('toggle', { enabled: 0 });
    if (!(await Potions.refillStamina())) { log(`🌾 auto-farm: out of stamina (${Me.stam()}/${Me.maxStam()}) and no ${esc(cfg.stam.item)} to drink — waiting for the next regen (${fmtDur(regenMs())})`, 'warn'); return 'none'; }
    const sv = await api('save_settings', settingsFor(batch, 0)); if (!sv.ok) { log('⚠️ auto-farm: could not queue more potions: ' + esc(sv.msg || 'no reply'), 'warn'); return 'failed'; }
    const on = await api('toggle', { enabled: 1 }); if (!on.ok) { log('⚠️ auto-farm: could not start again: ' + esc(on.msg || 'no reply'), 'warn'); return 'failed'; }
    log(`🌾 auto-farm: the queued potions ran out — drank one by hand and queued ${cfg.stam.queue > 0 ? cfg.stam.queue : 'no limit of'} more`, 'info');
    return 'ok';
  }
  async function runBatch(batch) {
    const names = batch.targets.map((t) => t.name).join(' + ');
    say(`saving your auto-farm set-up…`);
    if (!stateOf().owed) { const snap = await capture(); patch({ snap, owed: true }); }       // owed BEFORE anything is changed: a reload from here on restores it
    let s = await status();
    if (s.ok) {
      const on = Number(s.settings.IS_ENABLED) === 1 && Number(s.settings.FINISHED) !== 1;
      if (on && !cfg.autoFarmControl) throw new Error('your own Auto-Farm is running and "Pause server auto-farm" is off in Settings');
      if (Number(s.settings.FINISHED) === 1 || Number(s.settings.TOTAL_MONSTERS_TO_KILLED || 0) > 0 || on) { await api('toggle', { enabled: 0 }); await api('reset'); }
    } else await api('toggle', { enabled: 0 });
    const clr = await api('clear_targets'); if (!clr.ok) throw new Error('could not clear the target list: ' + (clr.msg || 'no reply'));
    const sv = await api('save_settings', settingsFor(batch, 0)); if (!sv.ok) throw new Error('could not save the farm settings: ' + (sv.msg || 'no reply'));
    const refused = [];
    for (const t of batch.targets) {
      say(`adding ${t.name}…`);
      const r = await api('add_target', { MONSTER_ID: t.id, DAMAGE_OR_CAP: 1, MIN_DAMAGE: t.minDamage, IS_ENABLED: 1, MAX_STACK_PER_HIT: t.stack });
      if (!r.ok) { refused.push(t.name); log(`⚠️ auto-farm refused ${esc(t.name)}: ${esc(r.msg || 'no reason')}`, 'warn'); }
    }
    if (refused.length) throw new Error(`the site refused ${refused.join(', ')} — nothing was started (a run with fewer targets than planned would kill the wrong mobs)`);
    const chk = await status();                                              // what the site holds is what was planned: every target in and on, and the limit saved
    if (chk.ok) {
      const on = chk.targets.filter((t) => Number(t.enabled ?? t.IS_ENABLED ?? 1) !== 0).length, want = Number(settingsFor(batch, 0).TOTAL_MONSTERS_TO_KILL), got = Number(chk.settings.TOTAL_MONSTERS_TO_KILL);
      if (chk.targets.length && on !== batch.targets.length) throw new Error(`the site shows ${on} enabled target${on === 1 ? '' : 's'}, ${batch.targets.length} were planned — nothing was started`);
      if (Number.isFinite(got) && got !== want) throw new Error(`the kill limit reads ${got}, ${want} was planned — nothing was started`);
    }
    const on = await api('toggle', { enabled: 1 }); if (!on.ok) throw new Error('could not start: ' + (on.msg || 'no reply'));
    S.runs++; log(`🌾 auto-farm started: ${batch.targets.map((t) => `${esc(t.name)} ×${t.kills} (≥${fmtNum(t.minDamage)})`).join(' · ')}${batch.cycles > 1 ? ` — ${batch.cycles} cycles` : ''}`, 'info');
    const how = await waitFor(batch);
    await api('toggle', { enabled: 0 }); await api('reset');                  // the site refuses loot claims while its Auto-Farm is on
    if (how === 'stopped') return how;
    const lt = await lootAll(batch);
    if (how === 'switched') log('🌾 Auto-Farm was switched off — carrying on with the normal attack path', 'info');
    const heldT = batch.targets.filter((t) => t.defer), held = heldT.map((t) => t.name);
    if (!lt.verified) { log('⚠️ auto-farm: the graveyard could not be confirmed — nothing was looted this time; the quest check loots them at its next look', 'warn'); Diag.skip('graveyard-unverified', names); }
    let ahead = null;                                                          // a pre-kill is never looted, so the loot count says nothing about it: count what is actually dead
    if (heldT.length) ahead = lt.all;                                          // (the sweep lootAll just made: not a second read of every page)
    const actT = batch.targets.filter((t) => !t.defer), actTxt = actT.length ? `${lt.n} of ${lt.of} corpse${lt.of === 1 ? '' : 's'} looted (${actT.map((t) => esc(t.name)).join(' + ')})` : '';
    let aheadTxt = '', aheadOk = true;
    if (heldT.length) {
      const want = heldT.reduce((n, t) => n + t.kills, 0);
      if (ahead && ahead.verified) {
        const got = heldT.reduce((n, t) => n + Math.min(t.kills, ahead.per[t.name] || 0), 0), short = heldT.filter((t) => (ahead.per[t.name] || 0) < t.kills).map((t) => `${esc(t.name)} ${ahead.per[t.name] || 0}/${t.kills}`);
        aheadOk = !short.length;
        aheadTxt = `killed ahead ${got}/${want} (${held.map(esc).join(' + ')}), kept unlooted until the quest is accepted${short.length ? ` — SHORT: ${short.join(', ')}` : ''}`;
      } else { aheadOk = false; aheadTxt = `killed ahead: could not be counted (${held.map(esc).join(' + ')}) — the next check counts them again before anything is killed twice`; }
    }
    log(`🌾 auto-farm ${how === 'dry' ? 'ran dry' : how}: ${[actTxt, aheadTxt].filter(Boolean).join(' · ')}`, how === 'finished' && aheadOk ? 'ok' : 'warn');
    return how;
  }

  /* ---- by hand: the normal attack path on basic wave mobs (Auto-Farm locked or refused) ---- */
  const HUNT_BUDGET = 8 * 60000;
  async function huntJoin(id) {
    const u = uid(); if (!u) return { ok: false, reason: 'auth' };
    const r = await Act.run(() => postForm('/user_join_battle.php', { monster_id: String(id), user_id: u }), cfg.minActionGapMs);
    if (r.text && /invalid monster|already dead/i.test(r.text)) return { ok: false, reason: 'dead' };
    if (r.text && AF_MSG.test(r.text)) return (await AF.pauseIfNeeded()) ? huntJoin(id) : { ok: false, reason: 'autofarm' };
    return { ok: true };
  }
  async function huntHit(mob, minDamage, low) {                             // one swing at `mob` → { ok, total } | { ok:false, reason, ... }
    if (!Me.stamKnown()) { try { await syncMe(); } catch (_) { /* */ } }
    let cur = mob.dmg, tier = pickTier(low, Math.max(0, minDamage - cur), cfg.maxTier, Me.stam()), afTry = 0, rejoin = 0;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (S.stop) return { ok: false, reason: 'stopped' };
      if (Me.stam() < SKILLS[tier].cost) { if (!(await Potions.refillStamina())) return { ok: false, reason: 'stam' }; tier = pickTier(low, Math.max(0, minDamage - cur), cfg.maxTier, Me.stam()); }
      const r = await Act.run(() => postForm('/damage.php', { monster_id: String(mob.id), skill_id: SKILLS[tier].id, stamina_cost: SKILLS[tier].cost }), cfg.minActionGapMs), j = r.json || {};
      if (j.status === 'success' || j.totaldmgdealt !== undefined) {
        const raw = parseNum(j.damage, 0), total = j.totaldmgdealt !== undefined && Number.isFinite(parseNum(j.totaldmgdealt, NaN)) ? parseNum(j.totaldmgdealt) : cur + raw, perHit = total > cur ? total - cur : raw;
        DmgProfile.record(low, tier, perHit); Me.fromAttack(j); return { ok: true, total, perHit, tier };
      }
      const msg = String(j.message || j.error || (r.status === 0 ? r.text : '') || JSON.stringify(j)), cr = classifyReject(msg);
      if (cr.reason === 'autofarm') { if (afTry++ < 2 && (await AF.pauseIfNeeded())) { attempt--; continue; } return { ok: false, reason: 'autofarm' }; }
      if (/removed due to inactivity|rejoin the battle/i.test(msg) && rejoin++ < 2) { await huntJoin(mob.id); attempt--; continue; }
      if (cr.reason === 'stam') { try { await syncMe(); } catch (_) { /* */ } if (Me.stam() < SKILLS[tier].cost && !(await Potions.refillStamina())) return { ok: false, reason: 'stam' }; tier = pickTier(low, Math.max(0, minDamage - cur), cfg.maxTier, Me.stam()); continue; }
      if (cr.reason === 'cooldown') { await sleep(cr.backoffMs || 1200); continue; }
      if (cr.reason === 'player-dead') { if (!(await Potions.heal('hunt'))) return { ok: false, reason: 'hp' }; await sleep(700); continue; }
      if (cr.reason === 'dead') return { ok: false, reason: 'dead' };
      if (r.status === 0) { await sleep(500); continue; }
      return { ok: false, reason: cr.reason, detail: msg };
    }
    return { ok: false, reason: 'unknown' };
  }
  async function hunt(d) {                                                  // d = { name, need, minDamage } → { looted, why, wait }
    const key = canonKey(d.name), minD = Math.max(0, Number(d.minDamage) || 0), t0 = Date.now(), out = { looted: 0, why: '', wait: 0 }, low = String(d.name).toLowerCase().trim(), skip = new Set(), autoAtStart = wantAuto(), defer = !!d.defer; let fails = 0, held = 0;       // defer: kill ahead for a quest that is not active yet — the corpses are counted, not looted
    const got = () => (defer ? held : out.looted);
    const regen = () => { let secs = 60; try { secs = Core.me.secondsToTick(); } catch (_) { /* */ } return Math.max(60, secs + 5) * 1000; };
    while (!S.stop && Tab.isMain() && Date.now() - t0 < HUNT_BUDGET) {
      if (S.recheck || wantAuto() !== autoAtStart) { S.recheck = false; out.switched = true; break; }          // the switch was flipped or level 400 was reached: the service re-plans
      if (defer && collect().some((x) => !x.defer)) break;                  // a quest is active now: it goes first
      const sv = await survey((n) => keyOf(n) === key, true), live = sv.live, dead = sv.dead.filter((c) => c.dmg >= minD && !S.looted.has(String(c.id))).sort((a, b) => a.w - b.w);
      if (defer) held = dead.reduce((n, c) => n + c.w, 0);
      if (dead.length && !defer) {                                                     // 1. loot first: that is what the quest counts
        let did = 0;
        for (const c of dead) { if (S.stop) break; const left = d.need - out.looted; if (left <= 0) break; if (c.w > left * 1.5) continue; if (await lootOne(c.id)) { out.looted += c.w; did++; } }
        say(`${out.looted} looted · ${d.name}`); if (did) continue;
      }
      const pending = live.filter((c) => c.joined && c.dmg >= minD).reduce((n, c) => n + c.w, 0), ready = live.filter((c) => c.dmg < minD && !skip.has(c.id) && c.w <= Math.max(1, d.need - got()) * 1.5).sort((a, b) => b.dmg - a.dmg);
      const stillNeeded = Math.max(0, d.need - got() - pending);
      if (d.need - got() <= 0) { out.done = true; break; }                                   // everything asked for is looted
      if (!stillNeeded) { say(`${got()}/${d.need} ${defer ? 'killed ahead' : 'looted'} · waiting for ${pending} ${d.name} to die`); await sleep(8000); continue; }   // enough are damaged: they just have to die
      const mob = ready[0];
      if (!mob) { out.why = `no live ${d.name} on the waves right now${pending ? ` (${pending} damaged, waiting for them to die)` : ''}`; out.wait = 4 * 60000; if (!pending) break; await sleep(8000); continue; }
      if (!mob.joined) { const j = await huntJoin(mob.id); if (!j.ok) { if (j.reason === 'autofarm') { out.why = 'your own Auto-Farm is on (allow “Pause server auto-farm” in Settings)'; out.wait = 10 * 60000; break; } skip.add(mob.id); continue; } }
      say(`${got()}/${d.need}${defer ? ' ahead' : ''} · ${d.name} #${mob.id} ${fmtNum(mob.dmg)}/${fmtNum(minD)}`);
      let stop = false;
      while (mob.dmg < minD && !stop) {
        if (S.recheck || wantAuto() !== autoAtStart) break;                  // switched mid-mob: the loop above notices and hands over
        const h = await huntHit(mob, minD, low);
        if (h.ok) { mob.dmg = Math.max(mob.dmg + 1, h.total); fails = 0; say(`${got()}/${d.need}${defer ? ' ahead' : ''} · ${d.name} #${mob.id} ${fmtNum(mob.dmg)}/${fmtNum(minD)}`); continue; }
        if (h.reason === 'dead') { skip.add(mob.id); break; }
        if (h.reason === 'stam') { out.why = 'out of stamina and no stamina potion — resumes when it ticks back'; out.wait = regen(); stop = true; break; }
        if (h.reason === 'hp') { out.why = 'you are dead and have no HP potion'; out.wait = 10 * 60000; stop = true; break; }
        if (h.reason === 'autofarm') { out.why = 'your own Auto-Farm is on (allow “Pause server auto-farm” in Settings)'; out.wait = 10 * 60000; stop = true; break; }
        if (h.reason === 'stopped') { stop = true; break; }
        if (++fails >= 3) { out.why = `the attack was refused: ${h.detail || h.reason}`; out.wait = 10 * 60000; stop = true; break; }
        await sleep(800);
      }
      if (stop) break;
    }
    return out;
  }

  /* ---- demands: tasks say what they need, the service batches it ---- */
  // a quest's monster name as the waves spell it (known mobs only; no unique match = the name as given)
  const canonKey = (name) => { const k = keyOf(name); return S.known.has(k) ? k : fuzzyKey(k, S.known.keys()) || k; };
  const canonName = (name) => { const e = S.known.get(canonKey(name)); return e && !e.boss ? e.name : name; };
  // asOf = when the owner READ the numbers these items come from (default: now). A demand is only as fresh as that read: see S.served in collect().
  function want(owner, items, asOf) {
    S.demands.set(owner, { at: Date.now(), asOf: Number(asOf) > 0 ? Number(asOf) : Date.now(), items: (items || []).filter((i) => i && i.need > 0).map((i) => Object.assign({}, i, { name: canonName(i.name) })) }); S.skipped.delete(owner);
    if ((items || []).some((i) => i && i.need > 0 && !i.defer)) {                          // a quest that is active NOW: do not wait for the 15 s timer
      S.lastActive = Date.now(); wake(600);
    }
  }
  function drop(owner) { S.demands.delete(owner); }
  /* ONE way to start a pass. service() is single-flight: every caller (a quest turning active, the switch being flipped, the 15 s timer, the end of a pass)
     goes through here. Idle: one coalesced timer starts it. Running: it only marks "something changed" and the pass runs again by itself when it ends.
     (Before, three copies of this checked S.busy, which is false while a pass is still probing / reading the board: two passes could run at once, each
     clearing the other's server-side target list, and a demand that arrived mid-pass was dropped when that pass ended.) */
  function wake(ms) {
    if (S.running) { S.dirty = true; return; }
    if (S.kick) return;
    S.kick = setTimeout(() => { S.kick = 0; service().catch((e) => log('⚠️ auto-farm: ' + esc(e.message), 'warn')); }, ms == null ? 600 : ms);
  }
  /* A quest's remaining need is read by its owner (the guild board, the pass page) and arrives here later; this farm's own looting changes that number in
     between. Without a check, a demand written from a read taken BEFORE the farm looted a mob for the active quest asked for those kills again after the
     quest was already complete: a whole wasted run (and the hand-in waited behind it). S.served says when each mob was last satisfied for an active quest;
     an active item read before that moment is stale and is skipped (its owner is poked when the pass ends and asks again with the true number).
     Kill-ahead items need no check: their corpses stay in the graveyard, so the graveyard count already covers them. */
  function collect() {
    const out = [], now = Date.now();
    for (const [k, t] of S.served) if (now - t > DEMAND_TTL) S.served.delete(k);
    for (const [o, d] of S.demands) {
      if (now - d.at > DEMAND_TTL) { S.demands.delete(o); continue; }
      d.items.forEach((i) => { if (!i.defer && (d.asOf || d.at) <= (S.served.get(keyOf(i.name)) || 0)) return; out.push(Object.assign({ owner: o }, i)); });
    }
    return out;
  }
  const served = (items) => { const now = Date.now(); for (const i of items) if (i && !i.defer) S.served.set(keyOf(i.name), now); };   // these active items are fully done (looted / killed)
  /* earlier kills are still in the graveyard: loot them first for a quest that is active now (the quest counts them), and take the ones held for a
     quest that is not active yet off what has to be killed (otherwise every look at the board would pre-kill the same mobs again) */
  async function account(items) {                                            // loot / count what is held: the pages these mobs are known on first, the whole graveyard only if something is still owed
    S.acctFull = false; const carry = { st: null, taken: new Set() };
    const first = await accountPass(items, carry);
    if (!first || !first.length || S.acctFull || !S.acct) return first;
    return accountPass(first, carry);                                            // narrow pass left something owed: look at every page before believing it is not there
  }
  async function accountPass(items, carry) {
    S.acct = null;                                                              // (the "why did it start" line reads this: never a stale check)
    const keys = new Set(items.map((i) => keyOf(i.name)));
    let sv; try { sv = await survey((n) => keys.has(keyOf(n)), false, keys); } catch (_) { return items; }
    S.acctFull = !!sv.full;
    if (!sv.verified && !sv.dead.length) return items.every((i) => i.defer) ? null : items;     // the dead view could not be read: a kill-ahead must not guess (it would kill the same mobs twice)
    const dead = sv.dead.filter((c) => !S.looted.has(String(c.id))).sort((a, b) => a.w - b.w), out = []; let looted = 0;
    const st = S.acct = carry.st || (carry.st = { seen: 0, looted: 0, low: 0, big: 0, expiring: 0, refused: 0 }), soon = Math.floor(Date.now() / 1000) + HELD_MARGIN;
    for (const i of items) {
      const k = keyOf(i.name), minD = Math.max(0, Number(i.minDamage) || 0); let left = Math.max(0, Math.floor(Number(i.need) || 0));
      for (const c of dead) {
        if (left <= 0) break; if (keyOf(c.name) !== k || c.taken || carry.taken.has(String(c.id))) continue;
        st.seen++;
        if (c.dmg < minD) { st.low++; continue; }
        if (i.defer) { if (c.w > left * 1.5) { st.big++; continue; } if (c.expire > 0 && c.expire < soon) { st.expiring++; continue; } c.taken = true; carry.taken.add(String(c.id)); left -= c.w; continue; }          // held: counts, stays unlooted
        if (S.stop || c.w > left * 1.5) { st.big++; continue; }
        if (await lootOne(c.id)) { c.taken = true; left -= c.w; looted += c.w; st.looted += c.w; } else st.refused++;
      }
      if (left > 0) out.push(Object.assign({}, i, { need: left }));
    }
    if (looted) log(`🌾 auto-farm: ${looted} earlier kill${looted === 1 ? '' : 's'} looted for the active quest`, 'ok', 'farm-run');
    return out;
  }
  const acctTxt = () => { const a = S.acct; if (!a || !a.seen) return 'no matching corpses in the graveyard'; const p = [`${a.seen} matching corpse${a.seen === 1 ? '' : 's'}`]; if (a.looted) p.push(`${a.looted} looted`); if (a.low) p.push(`${a.low} under the minimum damage`); if (a.big) p.push(`${a.big} the wrong size`); if (a.expiring) p.push(`${a.expiring} about to expire`); if (a.refused) p.push(`${a.refused} refused by the site`); return p.join(', '); };
  async function service() {
    if (S.running) { S.dirty = true; return; }                                          // single-flight: the running pass picks the change up when it ends
    S.running = true; S.dirty = false;
    try { await pass(); }
    finally { S.running = false; if (S.dirty) { S.dirty = false; wake(600); } }
  }
  async function pass() {
    if (S.busy || S.hold || !Tab.isMain() || Guard.isFaulted() || !Run.tasksOn()) return;   // stopped / halted: nothing starts, queued demands wait; a skill quest casting needs the server farm off
    const list = collect(); if (!list.length) { if (S.line) say(''); if (S.sess && Date.now() - S.sess.at > 15 * 60000) S.sess = null; return; }
    if (!list.some((d) => !d.defer) && (Date.now() < S.retryAt || Date.now() - S.lastActive < 45000)) return;   // only kill-ahead is asked, and it is not its time: no probe / mob lookups for nothing
    const seen = new Map(S.demands), consume = (o) => { if (S.demands.get(o) === seen.get(o)) S.demands.delete(o); };   // only a demand this pass actually read is answered: one that was replaced meanwhile (a quest accepted mid-pass) stays
    if (!S.sess) S.sess = { done: 0, at: Date.now() }; S.sess.at = Date.now();                    // "quests done / quests in the queue" for the status line
    S.qtxt = `${S.sess.done}/${S.sess.done + list.length} quest${S.sess.done + list.length === 1 ? '' : 's'}`;
    const pr = await probe(); if (!pr.ok && pr.transient) { say(pr.why); return; }
    const items = []; for (const d of list) { const c = await canFarm(d.name); if (c.ok) items.push(Object.assign({}, d, { id: c.id, manual: !!c.manual, why: c.why, name: c.canon || d.name })); else { S.skipped.set(d.owner, `${d.name}: ${c.why}`); Diag.skip('auto-farm-target', `${d.name}: ${c.why}`); } }
    const act = items.filter((i) => !i.defer);
    let pool = act.length ? act.concat(items.filter((i) => i.defer && !i.manual)) : items;   // the active quest leads; the queued quests are killed in the same run (kill-ahead, looted once accepted)
    if (!pool.length) return;
    if (act.length) S.lastActive = Date.now();
    const ahead = !act.length;
    if (ahead && (Date.now() < S.retryAt || Date.now() - (S.lastActive || 0) < 45000)) return;   // (an unreadable graveyard delays only the kill-ahead, never a quest that is active)                    // a quest was active a moment ago: the guild is between "handed in" and "accepted" — the next one is about to need these corpses, not a new run
    if (ahead) {                                                                        // kill-ahead: corpses already held count, so the same mobs are not killed twice
      S.busy = true; let left; try { say('checking the graveyard for earlier kills…'); left = await account(pool); } finally { S.busy = false; say(''); }
      if (collect().some((d) => !d.defer)) { S.dirty = true; return; }                          // a quest became active while the graveyard was being read: it goes first, from the top
      if (!left) { S.retryAt = Date.now() + 2 * 60000; Diag.skip('graveyard-unverified', 'kill-ahead waits: the dead view could not be read'); return; }
      if (!left.length) { for (const d of pool) consume(d.owner); return; }               // all of it is already held: nothing to do until the guild asks again
      pool = left;
    }
    const manual = pool.some((i) => i.manual), first = manual ? null : plan(pool)[0]; if (!manual && !first) return;
    S.busy = true; S.stop = false; S.manual = manual; const paused = Run.wanted() && !Run.paused(); if (paused) Run.pause('farm');
    const owners = [...new Set(list.map((d) => d.owner))]; let waitFor = 0; S.owners = [...new Set(pool.map((d) => d.owner))];
    try {
      if (manual) {
        const d = pool.find((i) => i.manual); say(`hunting ${d.name}…`); log(`🗡 attack path (${esc(d.why || 'Auto-Farm not usable')}): ${esc(d.name)} ×${d.need} (≥${fmtNum(d.minDamage)})${d.defer ? ' — kill ahead, not looted yet' : ''}`, 'info');
        const r = await hunt(d); S.runs++; waitFor = r.wait || 0; if (r.done) { S.sess.done++; served([d]); }
        log(`🗡 hunt: ${d.defer ? 'killed ahead (unlooted until the quest is accepted)' : r.looted + ' ' + esc(d.name) + ' looted'}${r.switched ? ' — switching to Auto-Farm' : ''}${r.why ? ' — ' + esc(r.why) : ''}`, r.looted ? 'ok' : 'warn'); if (r.why) S.skipped.set(d.owner, `${d.name}: ${r.why}`);
      } else {
        let left = pool; if (!ahead) { say('checking the graveyard for earlier kills…'); left = await account(pool); }      // an active quest: loot what was killed ahead first
        if (!left) left = pool;
        else served(pool.filter((i) => !left.some((l) => l.owner === i.owner && keyOf(l.name) === keyOf(i.name))));     // looted whole from the graveyard
        const batch = left.length === pool.length && left.every((x, i) => x.need === pool[i].need) ? first : left.length ? plan(left)[0] : null;
        if (batch) { log(`🌾 auto-farm: killing ${batch.targets.map((t) => esc(t.name)).join(' + ')} — graveyard check: ${acctTxt()}`, 'info'); const how = await runBatch(batch); if (how === 'dry') waitFor = Math.max(waitFor, regenMs()); if (how === 'finished') served(pool.filter((i) => batch.targets.some((t) => keyOf(t.name) === keyOf(i.name)))); if (how === 'finished') S.sess.done += pool.filter((i) => batch.targets.some((t) => keyOf(t.name) === keyOf(i.name))).length; }
        else { S.sess.done += pool.length; log('🌾 auto-farm: nothing left to kill — the earlier kills cover it', 'ok', 'farm-run'); }
      }
    }
    catch (e) { log(`⚠️ auto-farm: ${esc(e.message)}`, 'warn'); Diag.skip('auto-farm-failed', e.message); waitFor = Math.max(waitFor, 5 * 60000); }       // not again in 20 seconds
    finally {
      if (!manual) { try { await restore('run over'); } catch (e) { log(`⚠️ auto-farm restore: ${esc(e.message)} — it is tried again on the next run and after a reload`, 'warn'); } }
      S.busy = false; S.manual = false; S.owners = []; say(''); if (manual) { try { await AF.resumeIfWePaused('hunt over'); } catch (_) { /* */ } } if (paused) Run.resume('farm');
      owners.forEach((o) => { consume(o); try { Tasks.poke(o, waitFor); } catch (_) { /* tasks not up yet */ } });     // the owners re-read their numbers and ask again if something is left
    }
  }
  async function recover(tries = 0) {                                       // a reload in the middle of a run: the snapshot is owed
    if (S.busy || S.running || !stateOf().owed) return;                     // (a run in progress puts it back itself when it ends)
    try { await restore('recovered after reload'); } catch (e) {
      log(`⚠️ auto-farm recovery: ${esc(e.message)}`, 'warn');
      if (tries < 3) setTimeout(() => { try { if (Tab.isMain()) recover(tries + 1); } catch (_) { /* */ } }, 5 * 60000);   // the site was unreachable: try again, 3 times at most
    }
  }
  /* ---- which basic mob drops an item: the "Possible Loot" panel of each mob's battle page (Drop % + DMG req, the same chips as the boss loot scan),
   * read once per mob and kept a week. The Adventure Guild uses it for collection quests it is short on. Nothing is guessed: no known source = no farming. ---- */
  const dropStore = Core.store(ID + '-drops', { def: { mobs: {}, sweptAt: 0 } }), DROP_TTL = 7 * 86400000, SWEEP_GAP = 6 * 3600000;
  function lootOf(doc) {
    const cl = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim(), num = (v) => { const m = cl(v).replace(/,/g, '').match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
    const panel = Array.from(doc.querySelectorAll('.panel')).find((p) => /possible loot/i.test((p.querySelector('strong') || {}).textContent || '')); if (!panel) return [];
    return Array.from(panel.querySelectorAll('.loot-card')).map((c) => { const chips = Array.from(c.querySelectorAll('.chip')).map((x) => cl(x.textContent)); return { name: cl((c.querySelector('.loot-name') || {}).textContent), dropPct: num(chips.find((t) => /drop:/i.test(t))), dmgReq: num(chips.find((t) => /dmg req:/i.test(t))) }; }).filter((l) => l.name);
  }
  const sourcesIn = (mobs, item) => {
    const k = String(item).trim().toLowerCase(), out = [];
    for (const m of Object.values(mobs)) for (const l of m.loot || []) if (l.name.toLowerCase() === k) out.push({ name: m.name, dropPct: l.dropPct, dmgReq: l.dmgReq || 0 });
    return out.sort((a, b) => (b.dropPct || 0) - (a.dropPct || 0) || a.dmgReq - b.dmgReq);
  };
  async function dropSources(item) {                                        // [{ name, dropPct, dmgReq }], best first; [] = no known source
    const saved = dropStore.get() || {}, mobs = Object.assign({}, saved.mobs), hit = sourcesIn(mobs, item), now = Date.now();
    if (hit.length || now - (saved.sweptAt || 0) < SWEEP_GAP) return hit;   // (a sweep that found nothing is not repeated for 6 h)
    const fresh = new Map();                                                // one alive card per basic mob that has no recent table
    for (const u of waveUrls()) {
      const doc = await wavePage(u, 'alive'); if (!doc) continue;
      for (const c of cardsOf(doc)) { const k = keyOf(c.name); if (c.dead || c.boss || fresh.has(k) || (mobs[k] && now - mobs[k].at < DROP_TTL)) continue; fresh.set(k, c); }
      await sleep(120);
    }
    if (fresh.size) log(`📚 reading the drop tables of ${fresh.size} mob${fresh.size === 1 ? '' : 's'} (for a collection quest)…`, 'info');
    for (const [k, c] of [...fresh].slice(0, 60)) {
      if (!Run.tasksOn() || Guard.isFaulted()) break;
      try {
        const doc = parseHtml(await Act.run(() => netText(`/battle.php?id=${encodeURIComponent(c.id)}`, { force: true, ttl: 0, key: 'ma:drops:' + k }), cfg.minActionGapMs)), ps = Guard.pageState(doc);
        if (ps !== 'ok') { Guard.fault(ps, 'drop tables'); break; }
        if (!Guard.chromeOk(doc)) continue;
        mobs[k] = { name: c.name, at: Date.now(), loot: lootOf(doc) };
      } catch (_) { /* that mob is read next time */ }
    }
    dropStore.set({ mobs, sweptAt: Date.now() }); return sourcesIn(mobs, item);
  }

  setInterval(() => { service().catch((e) => log('⚠️ auto-farm: ' + esc(e.message), 'warn')); }, 15000);

  return {
    dropSources, _lootOf: lootOf,
    busy: () => S.busy, hold: (v) => { S.hold = !!v; }, owners: () => S.owners || [], manual: () => S.busy && S.manual, locked, mode, nudge, wantAuto, line: () => S.line, stop: () => { S.stop = true; }, want, drop, canFarm, plan, probe, recover, learn, panelOf, keyOf, restoreNow: () => restore('you asked'),
    info: () => ({ probe: S.probe, ids: Object.keys(stateOf().ids).length, owed: stateOf().owed, snap: stateOf().snap, runs: S.runs, skipped: Object.fromEntries(S.skipped), demands: collect().length }),
    forget: () => patch({ snap: null, owed: false }), service, _test: { capture, restore, rq, api, status, lookup, settingsFor },
  };
})());

/* ===================================================================================================================
 * PART 5b — TASKS: the automator as a task master. Every task is { id, name, icon, desc, every, tick, enabled } and shows up in the Tasks tab with
 * its own switch. Monsters (the boss engine) is the first task; below are the ones that ask the shared Farm (5a) for kills.
 *
 *   Adventure Guild   reads the quest board (the board is the only truth, nothing is remembered) and does all three kinds of quest:
 *                       KILL     asks Farm for the kills still needed (basic wave mobs; Farm picks Auto-Farm or the attack path by itself)
 *                       COLLECT  donates the quest's item until the quest can be handed in
 *                       SKILL    casts your class skill on a wave-3/5 mob (mana potions are drunk when needed) until the count is done
 *                     finishes done quests, accepts the next one it can do.
 *   Battle Pass       the hunt on /battle_pass.php (Lizardman Flamecaster / Shadowclaw by default) the same way.
 *   Merchant          buys the weekly-restock gold items (and Damon's weekly offers) once per server week (resets Sunday 00:00 server time).
 *   Graveyard         two settings: keep a stash of EXP corpses worth N level-ups (default 5) and check every N days (default 1; also right after a Cube run, and as soon
 *                     as a closed dungeon turns up that the last check did not cover). A check only scans. The next time a stamina potion is needed, the potion becomes a level-up
 *                     loot when a CLOSED dungeon has corpses (the game deletes a closed dungeon when the next one of that type closes and auto-loots what is left), or when the
 *                     corpses are worth more than the stash: closed-dungeon corpses are taken first, then the rest (dungeon + normal) oldest first, and it stops at the level-up;
 *                     out-levelled (0 EXP) corpses are left alone. The EXP-needed auto-loot on a stamina stall uses the same order.
 *   Extraction        raises shadows from one dead Grakthar gate mob type you pick (a General or a normal mob). Needs only the corpse: no join, no kill. Remembers the
 *                     ids of the chosen mob while they live, checks each corpse's battle page, POSTs the extraction; stops when the day's attempts are used
 *                     and tries again every 10 min (a refused try costs nothing); skips a mob type the game refuses (until Retry skipped types).
 *   PvP               placeholders (Solo, Team): your PvP module registers itself with  Automator.tasks.define({ id: 'pvp.solo', ... }).
 *   (Cube Suite       will register here later the same way.)
 * Tasks only run in the main tab, one tick at a time per task; a tick that cannot finish says why in the task's status line.
 * NOTHING POLLS ON A TIMER: a tick returns when it next has something to do (a quest cooldown that ends, the weekly reset, a stamina tick, a
 * farm run that finishes pokes its owner) and the task sleeps until then. "every" is only the fallback when a tick says nothing.
 * ================================================================================================================ */
const Guild = (() => {
  const URL_GUILD = '/adventurers_guild.php', SKILL_QUEST_USES = 20;
  const parseIntSafe = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
  function parseAbbrevNumber(raw) {
    const text = String(raw || '').trim().toLowerCase().replace(/,/g, '');
    const match = text.match(/^(\d+(?:\.\d+)?)([kmb])?$/i);
    if (!match) return 0;
    let value = parseFloat(match[1]);
    const suffix = (match[2] || '').toLowerCase();
    if (suffix === 'k') value *= 1e3;
    if (suffix === 'm') value *= 1e6;
    if (suffix === 'b') value *= 1e9;
    return Math.round(value);
  }
  function isCollectionQuest(text) {
    const source = String(text || '').toLowerCase();
    return /\b(collect|gather|bring|donate|turn in|turn-in|submit)\b/i.test(source);
  }
  function cleanMonsterName(raw) {
    let text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    text = text.replace(/^['"“”‘’]+|['"“”‘’]+$/g, '');
    text = text.replace(/^(?:a|an|the)\s+(?=[A-Z])/i, '');
    text = text.replace(/\s*\([^)]*\)\s*$/g, '').trim();
    text = text.replace(
      /\s+(?:has|have|had|is|are|was|were|now|begins?|began|begun|emerges?|emerged|appears?|appeared|returns?|returned|haunts?|lurks?|roams?|prowls?|stalks?|guards?|waits?|dwells?|terrorizes?|harasses?|ambushes?|devours?|assails?|threatens?|menaces?|plagues?|torments?|ravages?|wanders?|bides?)\b.*$/i,
      ''
    );
    text = text.replace(/[·•].*$/g, '');
    text = text.replace(/[.,;:!?]+$/g, '').trim();
    return text;
  }
  function looksLikeMonsterName(name) {
    const text = String(name || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 80) return false;
    if (/^(?:monster|monsters|creature|creatures|enemy|enemies|target|targets|mob|mobs)$/i.test(text)) return false;
    return !/\b(?:has|have|had|is|are|was|were|now|begins?|appears?|returns?|while|with|for|to)\b/i.test(text);
  }
  function extractMonsterFromObjective(requirements) {
    const text = String(requirements || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    let m = text.match(
      /\bmonster:\s*(.+?)(?=\s*(?:[·•]|$|\bmin(?:imum)?\b|\bat\s*least\b|\bdmg\b|\bdamage\b))/i
    );
    if (m) {
      const name = cleanMonsterName(m[1]);
      return looksLikeMonsterName(name) ? name : '';
    }
    m = text.match(
      /\b(?:kill|slay|defeat|hunt|eliminate|destroy|vanquish)\b\s+\d[\d,]*\s+(?:x\s+)?(.+?)(?=\s*(?:[·•]|$|\bmin(?:imum)?\b|\bat\s*least\b|\bdmg\b|\bdamage\b|\bwhile\b|\bwith\b|\bfor\b|\bto\b))/i
    );
    if (m) {
      // "and" ends the name only when it starts something else ("Wolves and 5 Bears", "Slimes and loot"); "Fire and Ice Elementals" is one name
      const name = cleanMonsterName(m[1].split(/\s+and\s+(?=\d|[a-z])/)[0]);
      return looksLikeMonsterName(name) ? name : '';
    }
    return '';
  }
  function extractMonsterFromActiveDescription(description) {
    const text = String(description || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const patterns = [
      /^\s*(?:huge\s+)?(?:numbers|swarms|hordes|packs|groups|waves|legions|throngs)\s+of\s+(.+?)(?=\s+(?:are|is|have|has|had|was|were|begins?|began|begun|emerges?|emerged|appears?|appeared|returns?|returned|pouring|pour|spilling|spills|overwhelming|overwhelm|threatening|threatens)\b|[.,;]|$)/i,
      /^(.+?)(?=,\s*(?:has|have|had|is|are)\b)/i,
      /^(.+?)(?=\s+(?:has|have|had|is|are)\b)/i,
      /^(.+?)(?=\s+(?:now\s+)?(?:haunts?|lurks?|roams?|prowls?|stalks?|guards?|waits?|dwells?|terrorizes?|harasses?|ambushes?|devours?|assails?|threatens?|menaces?|plagues?|torments?|ravages?|wanders?|bides?|pouring|pour|spilling|spills|overwhelming|overwhelm)\b)/i,
      /^(.+?)(?=\s+(?:begins?|began|begun|emerges?|emerged|appears?|appeared|returns?|returned|claimed|claims)\b)/i,
      /^(.+?)(?=,|\.)/i
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (!m) continue;
      const name = cleanMonsterName(m[1]);
      if (looksLikeMonsterName(name)) return name;
    }
    return '';
  }
  function isSkillUsageQuest(text = '') {
    const t = String(text).toLowerCase().replace(/\s+/g, ' ').trim();
    return /\buse\s+\d+\s+skills?\b/i.test(t);
  }
  function extractCombatQuestData({ requirements = '', description = '', isActive = false } = {}) {
    const reqText = String(requirements || '').replace(/\s+/g, ' ').trim();
    const descText = String(description || '').replace(/\s+/g, ' ').trim();
    const combined = `${reqText} ${descText}`.trim();
    const reqLower = reqText.toLowerCase();
    const skillUseMatch = combined.match(/\buse\s+(\d[\d,]*)\s+skills?\b/i);
    if (isSkillUsageQuest(combined) || skillUseMatch) {
      return {
        monsterName: '',
        amountNeeded: skillUseMatch
        ? parseInt(skillUseMatch[1].replace(/,/g, ''), 10) || SKILL_QUEST_USES
        : SKILL_QUEST_USES,
        minimumDamage: 0,
        isCollectionQuest: false,
        unsupported: false,
        skillUsageQuest: true
      };
    }
    // The game always renders a structured "Objective" line verbatim as
    // either "Kill Nx monster(s) · Monster: X · min Y dmg" or
    // "Gather Nx item(s) · Item: X". That line is unambiguous and should
    // always win over the free-text description, whose narrative verbs
    // ("bring down", "retrieve", "defeated", "deliver", etc.) can otherwise
    // false-trigger either classification in either direction — e.g. a kill
    // quest saying "Bring down the beast" or a gather quest saying
    // "Retrieve a sample from a defeated Orc". Only fall back to loose
    // keyword scanning if neither structured pattern is present at all.
    const hasExplicitKillObjective =
          /\bkill\s+\d[\d,]*\s*(?:monster\(s\)|monsters?)\b/i.test(reqText) ||
          /\bmonster:\s*/i.test(reqText);
    const hasExplicitGatherObjective =
          /\bgather\s+\d[\d,]*x?\s*(?:item\(s\)|items?)\b/i.test(reqText) ||
          /\bitem:\s*/i.test(reqText);
    const isExplicitlyCollection = hasExplicitGatherObjective && !hasExplicitKillObjective;
    const isExplicitlyKill = hasExplicitKillObjective && !hasExplicitGatherObjective;
    if (isExplicitlyCollection || (!isExplicitlyKill && !hasExplicitGatherObjective && !hasExplicitKillObjective && isCollectionQuest(reqLower))) {
      return {
        monsterName: '',
        amountNeeded: 0,
        minimumDamage: 0,
        isCollectionQuest: true,
        unsupported: false
      };
    }
    let monsterName = '';
    let amountNeeded = 0;
    let minimumDamage = 0;
    let m = reqText.match(/\b(?:kill|slay|defeat|hunt|eliminate|destroy|vanquish)\b\s+(\d[\d,]*)/i);
    if (m) {
      amountNeeded = parseInt(m[1].replace(/,/g, ''), 10) || 0;
    } else {
      m = reqText.match(/\b(\d[\d,]*)\s*(?:monster\(s\)|monsters?|monster)\b/i);
      if (m) amountNeeded = parseInt(m[1].replace(/,/g, ''), 10) || 0;
    }
    m =
      reqText.match(/\b(?:min(?:imum)?|at\s*least)\b[^0-9]{0,12}(\d[\d,]*(?:\.\d+)?(?:\s*[kmb])?)/i) ||
      reqText.match(/\b(\d[\d,]*(?:\.\d+)?(?:\s*[kmb])?)\s*(?:dmg|damage)\b/i) ||
      reqText.match(/\b(?:dmg|damage)\b[^0-9]{0,12}(\d[\d,]*(?:\.\d+)?(?:\s*[kmb])?)/i);
    if (m) minimumDamage = parseAbbrevNumber(m[1]);
    if (isActive) {
      monsterName = extractMonsterFromObjective(reqText) || extractMonsterFromObjective(descText) || extractMonsterFromActiveDescription(descText);
    } else {
      monsterName = extractMonsterFromObjective(reqText);
    }
    return {
      monsterName: String(monsterName || '').trim(),
      amountNeeded,
      minimumDamage,
      isCollectionQuest: false,
      unsupported: false,
      skillUsageQuest: false
    };
  }
  const txt = (el) => String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  const argsOf = (el, fn) => { const m = String((el && el.getAttribute && el.getAttribute('onclick')) || '').match(new RegExp(fn + '\\(([^)]*)\\)')); return m ? m[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : []; };
  function readRow(row) {
    const q = (s) => row.querySelector(s);
    const name = txt(q('.quest-main-title')) || String(row.getAttribute('data-name') || '').trim(); if (!name) return null;
    const desc = txt(q('.quest-main-desc')), req = [...new Set([desc, txt(q('.quest-req-text')), txt(q('.quest-requirements'))].filter(Boolean))].join(' · ');
    const pm = txt(q('.quest-progress')).match(/(\d+)\s*\/\s*(\d+)/), prog = pm && +pm[2] > 0 ? { current: +pm[1], total: +pm[2] } : null;
    const accept = q('[onclick*="acceptQuest("], .quest-accept-btn'), finish = q('[onclick*="finishQuest("], .quest-finish-btn'), donate = q('[onclick*="donateGatherItem("], .quest-donate-btn'), giveUp = q('[onclick*="giveUpQuest("], .quest-giveup-btn');
    const cool = parseIntSafe((q('[data-cooldown-ts]') || { getAttribute: () => '0' }).getAttribute('data-cooldown-ts'));
    const dArgs = argsOf(donate, 'donateGatherItem');
    const active = !!(finish || donate || giveUp || prog), meta = extractCombatQuestData({ requirements: req, description: desc, isActive: active });
    const kill = !!(meta.monsterName && meta.amountNeeded > 0 && meta.minimumDamage > 0 && !meta.isCollectionQuest && !meta.skillUsageQuest);
    const kind = meta.skillUsageQuest ? 'skill' : (meta.isCollectionQuest || donate) ? 'collect' : kill ? 'kill' : 'other';
    const cdOn = cool > 0;                                                // the original Quest Center's rule: a cooldown node is a cooldown (the site reloads the page itself when its timer hits zero)
    return { name, desc, req, progress: prog, cooldown: cdOn, cooldownTs: cool, active, available: !!accept && !active && !cdOn, acceptId: parseIntSafe(argsOf(accept, 'acceptQuest')[0]), finishId: parseIntSafe(argsOf(finish, 'finishQuest')[0]),
      donateQ: parseIntSafe(dArgs[0]), donateItem: parseIntSafe(dArgs[1]), kind, kill, meta,
      note: txt(q('.quest-status-note')) };                                  // the site's own reason a quest cannot be taken ("Finish or abandon your current quest first.")
  }
  const parseBoard = (doc) => Array.from(doc.querySelectorAll('section.quests-section .quest-row, section.section.quests-section .quest-row')).map(readRow).filter(Boolean);
  const setInfo = (p) => Tasks.info('guild', p);
  const MIN = 60000, DONE_RE = /item donated|donated (?:item|successfully)|already donated|quest accepted|accepted quest|quest completed|quest finished|already completed|already active/i;
  const ok200 = (j, text) => !!(j && (j.status === 'success' || j.status === 'ok' || j.ok === true || j.success === true)) || DONE_RE.test(String((j && (j.message || j.msg)) || text || ''));
  const msgOf = (r) => String((r && r.json && (r.json.message || r.json.msg || r.json.error)) || (r && r.text && !/^\s*</.test(r.text) ? r.text : '') || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const left = (r) => (r.progress ? Math.max(0, r.progress.total - r.progress.current) : Math.max(0, (r.meta.amountNeeded || 0)));
  const kinds = () => cfg.tasks.guild;

  /* ---- COLLECT: a plain request, the same one the Adventure Guild script sends: POST /adventurers_donate_gather.php { quest_id, item_id }. Each request
   * donates ONE item. The two ids are read off the quest row (its donateGatherItem(quest, item) call); nothing is clicked. The board is the truth: once the
   * quest is full it shows Finish. A "you must have N of this item…" reply means you are short: that is a wait, not a failure. ---- */
  const SHORT_RE = /you must have|of this item to donate one|at least|not enough/i;
  async function donate(a) {
    if (!a.donateQ || !a.donateItem) return { n: 0, wait: 15 * MIN, why: 'the quest row has no donate ids (donateGatherItem)' };
    let n = 0;
    for (let i = 0, cap = Math.min(Math.max(1, left(a)), 300); i < cap; i++) {
      if (!Run.tasksOn() || Guard.isFaulted()) break;                          // Stop (or a halt) mid-donation stops the next one
      const r = await Act.run(() => post('/adventurers_donate_gather.php', { quest_id: String(a.donateQ), item_id: String(a.donateItem) }), 150), m = msgOf(r);
      if (ok200(r && r.json, r && r.text)) { n++; await sleep(150); continue; }
      if (SHORT_RE.test(m)) return { n, wait: 15 * MIN, short: true, msg: m, why: `not enough items to donate yet${m ? ' (' + m + ')' : ''}` };
      if (n) break;                                                    // the quest is full: the board shows the Finish button next
      return { n, wait: 10 * MIN, why: m || 'the donation was refused' };
    }
    return { n };
  }

  /* ---- SKILL: cast the class skill N times on a wave-3/5 mob (the wave the site's own skill quest uses) ---- */
  const SKILL_WAVE = '/active_wave.php?gate=3&wave=5';
  async function skillTarget(skip) {
    const doc = parseHtml(await Lane.run(() => netText(SKILL_WAVE, { force: true, ttl: 0, key: 'ma:skillwave' }, 'alive'))), st = Guard.pageState(doc);
    if (st !== 'ok') { Guard.fault(st, 'skill quest wave'); return null; }
    for (const c of doc.querySelectorAll('.monster-card')) {
      if (!Scan.cardAlive(c)) continue; const id = Scan.cardId(c); if (!id || skip.has(String(id)) || c.dataset.boss === '1') continue;
      const name = String(c.dataset.name || '').trim(); if (!name || Roster.get(name.toLowerCase())) continue;
      return { kind: 'wave', monsterId: String(id), name, low: name.toLowerCase() };
    }
    return null;
  }
  async function castSkills(a, onCast) {                                  // the farm is held back while casts go out (a server Auto-Farm run would refuse them)
    Farm.hold(true); AF.castHold(true); try { return await castSkillsRun(a, onCast); } finally { AF.castHold(false); Farm.hold(false); }
  }
  async function castSkillsRun(a, onCast) {
    let cls = effectiveClass(); if (!cls) { try { await detectClass(); } catch (_) { /* */ } cls = effectiveClass(); }
    const cs = cls ? CLASS_SKILLS[cls] : null;
    if (!cs) return { n: 0, wait: 30 * MIN, why: 'no class detected — pick a class (the site\'s Classes page) or set Class in Settings' };
    if (Farm.busy()) return { n: 0, wait: 3 * MIN, why: 'the auto-farm is running — it casts when that run is over' };
    const total = a.progress ? a.progress.total : (a.meta.amountNeeded || SKILL_QUEST_USES);
    let need = Math.min(60, Math.max(0, left(a) || total)), n = 0, mob = null, bad = 0, afTried = false; const skip = new Set();
    while (n < need) {
      if (!Tab.isMain() || Guard.isFaulted() || !Run.tasksOn()) return { n, wait: 5 * MIN, why: 'stopped or halted' };
      if (!Me.mpKnown) await Me.refresh(0);
      if (Me.mpKnown && Me.mp < cs.cost) { await Potions.refillMana('skill quest', cs.cost); if (Me.mp < cs.cost) return { n, wait: 10 * MIN, why: `not enough mana for ${cs.label} (${cs.cost}) and no mana potion to drink` }; }
      if (!mob) { mob = await skillTarget(skip); if (!mob) return { n, wait: 10 * MIN, why: 'no living basic mob on wave 3/5 to cast on right now' }; if (!(await SideMob.join(mob, true))) { skip.add(mob.monsterId); mob = null; if (++bad >= 4) return { n, wait: 10 * MIN, why: 'could not join any mob on wave 3/5' }; continue; } }
      const r = await Act.run(() => postForm('/damage.php', { monster_id: mob.monsterId, skill_id: cs.id, stamina_cost: 1 }), cfg.minActionGapMs), j = r.json || {}, m = String(j.message || j.error || '');
      if (j.status === 'success' || j.totaldmgdealt !== undefined) {
        n++; bad = 0; const mana = j.mana !== undefined ? j.mana : j.mp; Me.mp = mana !== undefined && mana !== null ? parseNum(mana) : Math.max(0, Me.mp - cs.cost);
        try { Core.me.fromAttack(j); } catch (_) { /* */ }
        if (onCast) onCast(Math.min(total, (a.progress ? a.progress.current : 0) + n), total);          // the quest's own counter, live
        continue;
      }
      const c = classifyReject(m || JSON.stringify(j));
      if (c.reason === 'autofarm') { if (afTried || !(await AF.pauseIfNeeded())) return { n, wait: 10 * MIN, why: 'your own Auto-Farm is on (allow “Pause server auto-farm” in Settings to let it step aside)' }; afTried = true; continue; }
      if (SideMob.isRejoin(m)) { await SideMob.join(mob, true); if (++bad >= 4) return { n, wait: 10 * MIN, why: m }; continue; }
      if (c.reason === 'stam') { let secs = 60; try { secs = Core.me.secondsToTick(); } catch (_) { /* */ } return { n, wait: Math.max(60, secs + 5) * 1000, why: 'out of stamina — resumes when it ticks back' }; }
      if (c.reason === 'mp') { await Potions.refillMana('skill quest', cs.cost); if (++bad >= 4) return { n, wait: 10 * MIN, why: 'mana keeps running out' }; continue; }
      if (c.reason === 'dead' || SideMob.isShieldMsg(m)) { skip.add(mob.monsterId); mob = null; continue; }
      if (c.reason === 'player-dead') return { n, wait: 10 * MIN, why: 'you are dead' };
      if (++bad >= 4) return { n, wait: 10 * MIN, why: m || 'the skill cast was refused' };
      await sleep(c.backoffMs || 800);
    }
    return { n };
  }

  /* ---- COLLECT, short on items: the quest row names its item ("Gather Nx item(s) · Item: X"); what you hold is on the inventory page (Materials, which also holds the relics, plus Consumables; gear is skipped); the mobs that drop it come from their battle pages (Farm.dropSources). Farm kills the best source, the guild donates what
   * dropped. Nothing is guessed (no known source = no farming), and a quest whose farming gains nothing for NO_GAIN_RUNS runs is left alone. ---- */
  const NO_GAIN_RUNS = 3, noGain = new Map();
  const itemOf = (r) => { const m = /\bitem:\s*(.+?)(?=\s*(?:[·•]|\breward\b|\bprogress\b|$))/i.exec(r.req || ''); return m ? m[1].trim() : ''; };
  const totalOf = (r) => { const m = /\bgather\s+(\d[\d,]*)/i.exec(r.req || ''); return m ? parseInt(m[1].replace(/,/g, ''), 10) || 0 : 0; };
  async function owned(item) {                                              // how many you hold; null = the inventory page could not be read
    let doc; try { doc = parseHtml(await netText('/inventory.php', { force: true, ttl: 0, key: 'ma:inv-collect' })); } catch (_) { return null; }
    if (Guard.pageState(doc) !== 'ok' || !doc.querySelector('.slot-box')) return null;
    const k = item.trim().toLowerCase(); let n = 0;
    doc.querySelectorAll('.slot-box').forEach((b) => { const sec = b.closest('[data-section-key]'); if (sec && /equip/i.test(sec.getAttribute('data-section-key'))) return;   // gear is not a quest item (materials, relics, consumables are)
      const nm = String(((b.querySelector('.info-btn') || { dataset: {} }).dataset.name) || '').trim().toLowerCase(), m = /\bx\s*(\d[\d,]*)/i.exec(b.textContent || ''); if (nm === k && m) n += parseInt(m[1].replace(/,/g, ''), 10) || 0; });
    return n;
  }
  async function farmable(item) {                                           // the best known source Farm can do: { src } or { why }
    const src = await Farm.dropSources(item); if (!src.length) return { why: 'no basic mob is known to drop it (nothing is guessed)' };
    for (const s of src) { if (!(s.dropPct > 0)) continue; const c = await Farm.canFarm(s.name); if (c.ok) return { src: s }; }
    return { why: `it drops from ${src.map((s) => s.name).join(', ')} — none of those can be farmed here` };
  }
  async function farmItems(a, msg) {                                        // { note, wait, want? }
    const item = itemOf(a); if (!item) return { note: 'not enough items, and the quest row names no item to look up', wait: 15 * MIN };
    const have = await owned(item); if (have == null) return { note: `not enough ${item} — the inventory page could not be read`, wait: 10 * MIN };
    const need = Math.max(0, left(a) || totalOf(a)), short = need - have;
    if (short <= 0) return { note: `have ${have} ${item} but the site still refuses${msg ? ' (' + msg + ')' : ''}`, wait: 15 * MIN };
    const f = await farmable(item); if (!f.src) return { note: `${item} ${have}/${need} — ${f.why}`, wait: 30 * MIN };
    const g = noGain.get(a.name) || { have, runs: 0, at: Date.now() };
    if (have > g.have) { g.have = have; g.runs = 0; g.at = Date.now(); } else if (Date.now() - g.at > 10 * MIN) { g.runs++; g.at = Date.now(); }
    noGain.set(a.name, g);
    if (g.runs >= NO_GAIN_RUNS) return { note: `${item} ${have}/${need} — ${NO_GAIN_RUNS} farm runs of ${f.src.name} gained nothing, left alone (check the drop)`, wait: 60 * MIN };
    const kills = Math.min(300, Math.ceil(short / (f.src.dropPct / 100)));                // drops are deterministic: exactly what the drop % implies
    return { note: `${item} ${have}/${need} — ${f.src.name} (${f.src.dropPct}% drop, ≈${kills} kills)${FARM_MARK}`, wait: 20 * MIN, want: { name: f.src.name, need: kills, minDamage: f.src.dmgReq || 0 } };
  }
  async function collectOk(r) {                                             // accept a collection quest only when it can be filled: held, or a source is farmable
    const item = itemOf(r), total = totalOf(r); if (!item || !total || kinds().collectFarm === false) return true;
    const have = await owned(item); if (have == null || have >= total) return true;
    const f = await farmable(item); if (!f.src) Diag.skip('guild-collect-unfillable', `${r.name}: ${item} — ${f.why}`);
    return !!f.src;
  }

  let lastSkillWhy = '';
  async function tick() {
    const G = kinds(); if (!G.enabled) return;
    setInfo({ state: 'run', line: 'reading the quest board…' });
    const doc = parseHtml(await netText(URL_GUILD, { force: true, ttl: 0, key: 'ma:guild' })), readAt = Date.now(), st = Guard.pageState(doc);
    if (st !== 'ok') { Guard.fault(st, 'guild'); setInfo({ state: 'err', line: 'not signed in' }); return 5 * MIN; }
    const rows = parseBoard(doc);
    Tasks.info('guild', { board: rows.map((r) => ({ name: r.name, kind: r.kind, active: !!r.active, available: !!r.available, done: !!r.finishId, cooldown: !!r.cooldown, cdTs: r.cooldownTs || 0, note: r.note || '', cur: r.progress ? r.progress.current : null, total: r.progress ? r.progress.total : null, mob: (r.meta && r.meta.monsterName) || '', minDmg: (r.meta && r.meta.minimumDamage) || 0 })) });
    if (!rows.length) { setInfo({ state: 'warn', line: 'no quest board on the guild page (not in the guild yet, or the page changed)' }); Farm.drop('guild'); return 30 * MIN; }
    const fin = rows.find((r) => r.finishId);
    if (fin) {                                                           // 1. a quest that is done: turn it in
      setInfo({ state: 'run', line: `handing in “${fin.name}”…` });
      const r = await Act.run(() => post('/adventurers_finish_quest.php', { quest_id: String(fin.finishId) }), 250), good = ok200(r && r.json, r && r.text);
      log(good ? `🏁 quest finished: ${esc(fin.name)}` : `⚠️ could not finish ${esc(fin.name)}: ${esc(msgOf(r) || 'no reply')}`, good ? 'ok' : 'warn');
      setInfo({ state: good ? 'ok' : 'warn', line: good ? `finished “${fin.name}”` : 'finish was refused — retrying' }); return good ? 3000 : MIN;
    }
    let next = Infinity; const notes = [], wants = [], later = (ms) => { next = Math.min(next, ms); };
    let working = false, did = 0;
    for (const a of rows.filter((r) => r.active)) {                      // 2. every quest in progress, whatever its kind
      if (a.kind === 'collect') {
        if (G.collect === false) { notes.push(`“${a.name}”: collection quests are switched off`); later(60 * MIN); continue; }
        const r = await donate(a); did += r.n;
        if (r.n) { setInfo({ state: 'run', line: `“${a.name}”: donated ${r.n} — checking the board` }); return 2500; }
        if (r.short && G.collectFarm !== false) { setInfo({ state: 'run', line: `“${a.name}” — short on items, looking for a source…` }); const f = await farmItems(a, r.msg); notes.push(`“${a.name}”: ${f.note}`); later(f.wait); if (f.want) { wants.push(f.want); working = true; } }
        else if (r.why) { notes.push(`“${a.name}”: ${r.why}`); later(r.wait); }
      } else if (a.kind === 'skill') {
        if (G.skill === false) { notes.push(`“${a.name}”: skill quests are switched off`); later(60 * MIN); continue; }
        setInfo({ state: 'run', line: `“${a.name}” ${a.progress ? a.progress.current + '/' + a.progress.total : ''} — casting` });
        const upTo = (cur, tot) => {                                       // each cast moves the status line AND the quest's row in the overview (the board is only re-read after the run)
          const gi = Tasks.info('guild'), board = Array.isArray(gi.board) ? gi.board.map((q) => (q.name === a.name ? Object.assign({}, q, { cur, total: tot }) : q)) : gi.board;
          setInfo({ state: 'run', line: `“${a.name}” ${cur}/${tot} — casting`, board });
        };
        const r = await castSkills(a, upTo); did += r.n; const was = a.progress ? a.progress.current : 0, tot = a.progress ? a.progress.total : 0;
        if (r.n) log(`✨ skill quest “${esc(a.name)}”: ${r.n} cast${r.n === 1 ? '' : 's'}${tot ? ` · ${Math.min(tot, was + r.n)}/${tot}` : ''}`, 'ok');
        if (r.why) { notes.push(`“${a.name}”: ${r.why}`); later(r.wait); if (r.why !== lastSkillWhy) { lastSkillWhy = r.why; log(`⏸️ skill quest “${esc(a.name)}” waiting: ${esc(r.why)}`, 'warn'); } } else { lastSkillWhy = ''; return 2500; }       // all casts went through: look at the board again
      } else if (a.kind === 'kill') {
        const mob = a.meta.monsterName, c = await Farm.canFarm(mob);
        if (!c.ok) { notes.push(`“${a.name}”: ${mob} — ${c.why}`); Diag.skip('guild-not-farmable', `${mob}: ${c.why}`); later(c.locked ? 30 * MIN : 20 * MIN); continue; }
        const have = a.progress ? a.progress.current : 0, total = a.progress ? a.progress.total : a.meta.amountNeeded;
        wants.push({ name: mob, need: Math.max(0, total - have), minDamage: a.meta.minimumDamage });
        notes.push(`“${a.name}” ${have}/${total} — ${mob} ≥ ${fmtNum(a.meta.minimumDamage)}${FARM_MARK}`); working = true; later(20 * MIN);   // the farm run pokes this task when it is over
      } else { notes.push(`“${a.name}” is not something the automator can do — by hand`); Diag.skip('guild-unsupported', a.name); later(60 * MIN); }
    }
    const queuedQ = new Set();                                           // kill quests that cannot be taken yet: farm their mobs now, loot them once the quest is active
    const skillCasting = G.skill !== false && rows.some((r) => r.active && r.kind === 'skill');   // pre-kills wait until the skill quest is done
    for (const r of rows) {
      if (skillCasting || r.active || r.finishId || r.cooldown || r.kind !== 'kill' || !r.meta || !r.meta.monsterName) continue;
      const mob = r.meta.monsterName, c = await Farm.canFarm(mob);
      if (!c.ok) { Diag.skip('guild-prekill-skip', `${r.name}: ${c.why}`); continue; }
      const total = r.progress ? r.progress.total : r.meta.amountNeeded;
      wants.push({ name: mob, need: Math.max(0, total), minDamage: r.meta.minimumDamage, defer: true }); queuedQ.add(r.name);
      later(20 * MIN);
    }
    if (queuedQ.size) notes.push(`${working ? '+ ' : ''}${queuedQ.size} more kill quest${queuedQ.size === 1 ? '' : 's'} queued to pre-kill`);   // one short line: the rows in the Overview say which
    { const b = Tasks.info('guild').board; if (Array.isArray(b)) b.forEach((q) => { q.queued = queuedQ.has(q.name); }); }
    if (wants.length) Farm.want('guild', wants, readAt); else Farm.drop('guild');
    const worked = working || did > 0;
    if (!rows.some((r) => r.active)) {                       // 3. no quest in progress (the guild holds one at a time): take the next one that can be done
      let noClass = false; if (G.skill !== false && rows.some((x) => x.available && x.kind === 'skill') && !effectiveClass()) { try { await detectClass(); } catch (_) { /* */ } noClass = !effectiveClass(); }
      // skill quests go LAST: the guild holds ONE quest at a time, and a skill quest taken first blocked the kill / collect quest behind it
      // (the farm then killed ahead for it, burning the stamina, and the casts never got a window). Kill and collect quests only need the farm.
      const rank = (r) => ({ kill: 0, collect: 1, skill: 2 }[r.kind]);
      const cand = rows.filter((x) => x.available && ((x.kind === 'skill' && G.skill !== false && !noClass) || x.kind === 'kill' || (x.kind === 'collect' && G.collect !== false)))
        .sort((x, y) => rank(x) - rank(y));
      let refused = 0;                                                   // a quest the site refuses (a requirement, a hiccup) must not hold back the others behind it: up to 3 tries
      for (const r of cand) {
        if (r.kind === 'kill') { const c = await Farm.canFarm(r.meta.monsterName); if (!c.ok) { Diag.skip('guild-skip-available', `${r.name}: ${c.why}`); continue; } }
        if (r.kind === 'collect' && !(await collectOk(r))) continue;
        setInfo({ state: 'run', line: `accepting “${r.name}”…` });
        const res = await Act.run(() => post('/adventurers_accept_quest.php', { quest_id: String(r.acceptId) }), 250), good = ok200(res && res.json, res && res.text);
        log(good ? `📜 quest accepted: ${esc(r.name)} (${r.kind}${r.kind === 'kill' ? `: ${r.meta.amountNeeded} × ${esc(r.meta.monsterName)} ≥ ${fmtNum(r.meta.minimumDamage)}` : ''})` : `⚠️ could not accept ${esc(r.name)}: ${esc(msgOf(res) || 'no reply')}`, good ? 'ok' : 'warn');
        if (good) { setInfo({ state: 'ok', line: `accepted “${r.name}”` }); return 3000; }
        notes.push(`could not accept “${r.name}”: ${msgOf(res) || 'no reply'}`); later(30 * MIN); if (++refused >= 3) break;
      }
    }
    if (!rows.some((r) => r.active) && rows.some((r) => r.available && r.kind === 'skill') && !effectiveClass()) notes.push('a skill quest is waiting but no class is picked (the site\'s Classes page)');
    const cds = rows.filter((r) => r.cooldownTs > 0).map((r) => r.cooldownTs * 1000 - nowMs() + 3000).filter((ms) => ms > 0);
    if (cds.length && !worked) later(Math.min(...cds));                  // the next quest comes off cooldown then
    const idle = !notes.length;
    if (idle) { const cd = rows.filter((r) => r.cooldown).length; later(60 * MIN); notes.push(cd ? `nothing to do — ${cd} quest${cd === 1 ? '' : 's'} on cooldown${cds.length ? ', next one in ' + fmtDur(Math.min(...cds)) : ''}` : 'nothing to do — no quest on the board that can be done'); }
    setInfo({ state: idle ? 'idle' : worked ? 'run' : 'warn', line: notes.join(' · ') });
    return next === Infinity ? undefined : next;
  }
  return { tick, parseBoard, readRow };
})();

const Battle = (() => {
  let bpDoneLogged = false;                                             // the "hunt complete" line is logged once per completion, not every hourly look
  const setInfo = (p) => Tasks.info('bp', p);
  const num = (s) => parseNum(String(s || '').replace(/,/g, ''), 0);
  function parseQuest(el) {                                              // one .card .quest of the pass page
    const title = String((el.querySelector('strong') || {}).textContent || '').replace(/\s+/g, ' ').trim().toLowerCase(), text = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    const pm = text.match(/(\d+)\s*\/\s*(\d+)/), prog = pm && +pm[2] > 0 ? { current: +pm[1], total: +pm[2] } : null;
    const isStam = /\bstamina\b/i.test(title) || /target:\s*stamina:/i.test(text), isHunt = /\b(lizard|hunt)\b/i.test(title) || /damage min:/i.test(text) || /target:\s*count:/i.test(text);
    if (isStam && !isHunt) { const m = text.match(/Target:\s*Stamina:\s*(\d[\d,]*)\s*•\s*Points:\s*(\d+)/i); return { type: 'stamina', current: prog ? prog.current : 0, total: m ? num(m[1]) : prog ? prog.total : 0, minimumDamage: 0 }; }
    if (isHunt) { const m = text.match(/Target:\s*Count:\s*(\d[\d,]*)\s*•\s*Damage Min:\s*([\d,]+)\s*•\s*Points:\s*(\d+)/i); return { type: 'hunt', current: prog ? prog.current : 0, total: m ? num(m[1]) : prog ? prog.total : 0, minimumDamage: m ? num(m[2]) : 300000 }; }
    return null;
  }
  async function tick() {
    if (!cfg.tasks.bp.enabled) return;
    setInfo({ state: 'run', line: 'reading the pass page…' });
    const doc = parseHtml(await netText('/battle_pass.php', { force: true, ttl: 0, key: 'ma:bp' })), readAt = Date.now(), st = Guard.pageState(doc);
    if (st !== 'ok') { Guard.fault(st, 'battle pass'); setInfo({ state: 'err', line: 'not signed in' }); return 5 * 60000; }
    let hunt = null, stam = null;
    doc.querySelectorAll('.card .quest').forEach((q) => { const p = parseQuest(q); if (p && p.type === 'hunt') hunt = p; if (p && p.type === 'stamina') stam = p; });
    const sx = stam ? ` · stamina ${stam.current}/${stam.total}` : '';
    if (!hunt) { Farm.drop('bp'); setInfo({ state: 'idle', line: 'no hunt on the pass page' + sx, have: null, total: 0 }); return 60 * 60000; }
    if (hunt.current >= hunt.total) { Farm.drop('bp'); if (!bpDoneLogged) { bpDoneLogged = true; log(`🎫 Battle Pass hunt complete · ${fmtNum(hunt.current)}/${fmtNum(hunt.total)}`, 'ok'); } setInfo({ state: 'ok', line: `hunt done ${hunt.current}/${hunt.total}` + sx, have: hunt.current, total: hunt.total }); return 60 * 60000; }
    bpDoneLogged = false;                                                  // a new hunt (or progress not complete yet): the next completion is logged again
    const names = ['Lizardman Flamecaster', 'Lizardman Shadowclaw']; let pick = null, any = null, why = '', lockedNow = false;     // the first one Auto-Farm can do; else the first the attack path can
    for (const n of names) { const c = await Farm.canFarm(n); if (c.ok && !c.manual) { pick = n; break; } if (c.ok) { any = any || n; if (c.locked) lockedNow = true; } else why = `${n}: ${c.why}`; }
    pick = pick || any;
    if (!pick) { Farm.drop('bp'); setInfo({ state: 'warn', line: `hunt ${hunt.current}/${hunt.total} — ${why || 'no target names set'}` + sx, have: hunt.current, total: hunt.total }); Diag.skip('bp-not-farmable', why); return lockedNow ? 30 * 60000 : 20 * 60000; }
    Farm.want('bp', [{ name: pick, need: hunt.total - hunt.current, minDamage: hunt.minimumDamage }], readAt);
    setInfo({ state: 'run', line: `hunt ${hunt.current}/${hunt.total} — ${pick} ≥ ${fmtNum(hunt.minimumDamage)}${FARM_MARK}` + sx, have: hunt.current, total: hunt.total });
    return 20 * 60000;                                                   // the farm run pokes this task when it is over
  }
  return { tick, parseQuest };
})();

const Graveyard = (() => {                                              // the task: a full scan that keeps the corpse list and EXP estimates fresh, every N days, right after a Cube run, and as soon as a dungeon is seen closed. Nothing is looted here: the corpses are spent on the next level-up instead of a stamina potion (Loot.levelUpFirst), CLOSED-dungeon corpses first (the game deletes a closed dungeon when the next one of that type closes and auto-loots what is left), then the rest oldest first
  const setInfo = (p) => Tasks.info('graveyard', p);
  const DAY = 86400000, RETRY_MS = 20 * 60000, TYPES = ['easy', 'hard', 'crucible'];
  const trig = Core.store(ID + '-graveyard-trigger', { def: { lastRunAt: 0, cubeDue: false, closedDue: false, seen: [], line: '' } });   // lastRunAt: the last finished check; cubeDue: a Cube run ended and its corpses are not scanned yet; closedDue: a closed dungeon the last check did not know turned up; seen: the closed dungeon ids the last check covered; line: the result shown while waiting
  const T = () => Object.assign({ lastRunAt: 0, cubeDue: false, closedDue: false, seen: [], line: '' }, trig.get() || {});
  const gapMs = () => Math.max(0.25, Number(cfg.tasks.graveyard.everyDays) || 1) * DAY;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const save = (o) => trig.set(Object.assign(T(), o));
  const closedIds = (ins) => [].concat(...TYPES.map((t) => ((ins && ins.ended) || {})[t] || [])).map(String);   // the Clears list: closed dungeons whose corpses can still be looted (the Failed ones have none)
  let working = false;                                                  // a check is under way: its own list reads must not ask for another one
  // Every read of the dungeon list calls this (Dungeons.instances). A closed dungeon the last check did not cover = a check is due now, not in up to a day: the game deletes
  // a closed dungeon (and auto-loots it) as soon as another of that type closes. The first read after a fresh start covers every closed dungeon, so what is already waiting is known too.
  function noteClosed(ins) {
    try {
      if (working || !cfg.tasks.graveyard.enabled || !ins || !ins.grid) return;
      const t = T(); if (t.closedDue) return;
      const seen = new Set((t.seen || []).map(String)); if (!closedIds(ins).some((id) => !seen.has(id))) return;
      save({ closedDue: true }); Tasks.poke('graveyard', 5000);
    } catch (_) { /* a trigger is a bonus: the interval check still runs */ }
  }
  async function tick() {
    const g = cfg.tasks.graveyard; if (!g.enabled) return;
    if (Loot.state.clearing || Loot.state.looting || Loot.state.scanning) { setInfo({ state: 'idle', line: 'the graveyard is busy — looks again soon' }); return 2 * 60000; }
    const t = T();
    const wait = t.lastRunAt + gapMs() - Date.now();                      // a first check (lastRunAt 0) is due at once; a page load alone does not make one due
    if (!t.cubeDue && !t.closedDue && wait > 0) { setInfo({ state: 'ok', line: t.line || 'waiting for the next check', at: t.lastRunAt }); return wait; }   // shown with the time of the last real check
    const wasCube = !!t.cubeDue, wasClosed = !!t.closedDue; if (wasCube || wasClosed) save({ cubeDue: false, closedDue: false });  // cleared as the scan starts: a Cube run that ends while it is under way owes the next one
    log(`🪦 graveyard check — ${wasCube ? 'a Cube run ended' : wasClosed ? 'a dungeon is closed' : 'the interval is up'}`, 'info');
    setInfo({ state: 'run', line: 'scanning the whole graveyard…' });
    working = true; let covered = null;
    try {
      // the closed dungeons this check covers = the list as it is BEFORE the scan: one that closes while the scan / loot runs is not marked covered, so it gets its own check
      try { if (typeof Dungeons.instances === 'function') { const pre = await Dungeons.instances(true); if (pre && pre.grid) covered = closedIds(pre); } } catch (_) { /* no list: nothing is marked covered */ }
      const t0 = Date.now(); await Loot.scan(true);                       // looks first: the rows (and which of them are in a closed dungeon) are only as fresh as this scan
      if (!(Loot.state.lastScanAt >= t0)) { if (wasCube || wasClosed) save({ cubeDue: wasCube, closedDue: wasClosed }); setInfo({ state: 'warn', line: 'could not scan the graveyard — trying again later' }); return RETRY_MS; }   // signed out / site down / stopped: it picks up again
      // (nothing is looted here: closed-dungeon corpses are the first the next level-up takes, see Loot.levelUpFirst)
      if (covered) save({ seen: covered });
    } finally { working = false; }
    const P = Loot.nextPlan(), core = P.ok ? plural(P.all, 'EXP corpse') + ' · ' + String(gyText(P)).replace(/^\S+ /, '') : 'scanned · could not read your EXP';
    const cw = Loot.closedWaiting(), line = (cw && cw.n ? `${plural(cw.n, 'closed-dungeon corpse')} (${fmtNum(cw.exp)} EXP) used first at the next level-up · ` : '') + core;
    save({ lastRunAt: Date.now(), line });
    setInfo({ state: P.ok ? 'ok' : 'warn', line });
    return gapMs();
  }
  const afterCube = () => { if (!cfg.tasks.graveyard.enabled) return; save({ cubeDue: true }); Tasks.poke('graveyard', 90000); };   // a Cube run leaves corpses in the Cube rooms: a scan 90 s after it ends
  return { tick, afterCube, noteClosed, nextAt: () => T().lastRunAt + gapMs() };
})();

const Merchant = (() => {
  const ONE_TIME_GOLD = new Set(['26', '40', '41']);                      // limited gold items that never restock (same list as the UI Cleanup merchant)
  const store = Core.store(ID + '-merchant', { def: { week: 0, done: false, verified: false, at: 0, spent: 0, bought: 0 } });
  const setInfo = (p) => Tasks.info('merchant', p);
  const weekStart = () => { try { const n = Core.clock.next('sun', '00:00'); if (n > 0) return n - 7 * 86400000; } catch (_) { /* no server clock yet */ } return 0; };
  const save = (o) => store.set(Object.assign({}, store.get(), o));       // merge: the shop list below survives every save
  const left = (it) => (it.limit > 0 ? Math.max(0, it.limit - it.bought) : Infinity);
  const weekly = (it) => it.currency === 'gold' && it.limit > 1 && (it.source === 'damon' || !ONE_TIME_GOLD.has(it.id));
  function scrape(doc) {
    const items = [];
    doc.querySelectorAll('.card[data-merch-id]').forEach((c) => { const d = c.dataset;
      items.push({ source: 'merch', id: String(d.merchId), currency: String(d.currency || 'gold').toLowerCase() === 'gems' ? 'gems' : 'gold', name: ((c.querySelector('.name') || {}).textContent || 'Item').trim(), price: parseInt(d.price, 10) || 0, limit: parseInt(d.maxq, 10) || 0, bought: parseInt(d.bought, 10) || 0 }); });
    return items;
  }
  const shopOf = (items) => items.filter(weekly).map((i) => ({ src: i.source, name: i.name, bought: i.bought, limit: i.limit, price: i.price }));   // what the Overview counts: per shop, items and units
  const goldOf = (doc) => { const el = doc.getElementById('goldBalance'), n = el ? parseNum(el.textContent, -1) : -1; if (n >= 0) return n; try { return Number(Core.me.get().gold) || 0; } catch (_) { return 0; } };
  async function damon() {      // -> { items, ok }. ok=false: the Damon shop could not be READ (network error, not JSON). A shop that answers "no offers" is a clean empty read (ok=true)
    try {
      const r = await fetch('/olympus_damon_buy.php?action=state', { headers: { Accept: 'application/json' }, credentials: 'include' }), j = await r.json();
      if (!j || j.status !== 'success' || !Array.isArray(j.offers)) return { items: [], ok: true };
      return { ok: true, items: j.offers.map((o) => { const limit = Number(o.weekly_limit) || 0; return { source: 'damon', id: String(o.key || ''), currency: 'gold', name: String(o.name || 'Item'), price: Number(o.price) || 0, limit, bought: limit > 0 && o.remaining !== undefined ? Math.max(0, limit - Number(o.remaining || 0)) : Number(o.bought) || 0 }; }) };
    } catch (_) { return { items: [], ok: false }; }
  }
  // One read of both shops. { err } when it cannot be trusted: signed out, fetch failed, or the page has no merchant cards at all (not loaded / layout changed / error page).
  async function readShop() {
    let doc;
    try { doc = parseHtml(await netText('/merchant.php', { force: true, ttl: 0, key: 'ma:merchant' })); } catch (e) { return { err: 'fetch', msg: (e && e.message) || 'fetch failed' }; }
    const st = Guard.pageState(doc); if (st !== 'ok') { Guard.fault(st, 'merchant'); return { err: 'signedout' }; }
    const cards = scrape(doc); if (!cards.length) return { err: 'empty' };
    const d = await damon();
    return { doc, items: [...d.items, ...cards], damonOk: d.ok, gold: goldOf(doc) };
  }
  async function buy(it, qty) {
    const r = await Act.run(() => (it.source === 'damon' ? post('/olympus_damon_buy.php', { offer: it.id, qty: String(qty) }) : post('/merchant_buy.php', { merch_id: it.id, qty: String(qty) })), 150), j = r && r.json;
    return { ok: !!(j && String(j.status || '').trim() === 'success'), msg: String((j && j.message) || '').trim() };
  }
  const untilReset = () => { try { const n = Core.clock.next('sun', '00:00'); if (n > Date.now()) return n - Date.now() + 60000; } catch (_) { /* no server clock yet */ } return 6 * 3600000; };   // asleep until the weekly reset
  const REVERIFY_MS = 6 * 3600000;                                           // a "done" is only trusted this long, then the shop is read again (a wrong server clock or a stale flag heals itself)
  const RETRY_UNREADABLE_MS = 10 * 60000;
  async function tick() {
    const t = cfg.tasks.merchant; if (!t.enabled) return;
    setInfo({ state: 'run', line: 'reading the merchant…' });
    const wk = weekStart(), s = store.get() || {};
    // "done" counts only when a real read of the shop proved it (verified) and it is not old. A done flag without `verified` (left by an older version, which marked a week done
    // after an empty / failed read) is ignored: the shop is read again.
    if (wk && s.week === wk && s.done && s.verified && Array.isArray(s.shop) && Date.now() - (s.at || 0) < REVERIFY_MS) {
      setInfo({ state: 'ok', line: `this week's restock is bought (${fmtNum(s.spent || 0)} gold) · next reset ${(() => { try { return new Date(Core.clock.next('sun', '00:00')).toLocaleString(); } catch (_) { return 'Sunday'; } })()} server time` });
      return Math.min(untilReset(), Math.max(60000, (s.at || 0) + REVERIFY_MS - Date.now()));
    }
    let sh = await readShop();
    if (sh.err === 'signedout') { setInfo({ state: 'err', line: 'not signed in' }); return 5 * 60000; }
    if (sh.err) {                                                            // an unreadable shop is NEVER "nothing to buy": nothing is marked done
      const why = sh.err === 'empty' ? 'the merchant page showed no items (not loaded, or its layout changed)' : 'could not load the merchant (' + (sh.msg || 'error') + ')';
      log(`⚠️ merchant: ${why} — will look again`, 'warn');
      save({ week: wk, done: false, verified: false });
      setInfo({ state: 'warn', line: why + ' — will look again' }); return RETRY_UNREADABLE_MS;
    }
    let gold = sh.gold; const keep = 0;
    save({ shop: shopOf(sh.items), gold });
    const cands = sh.items.filter((i) => weekly(i) && left(i) > 0 && i.price > 0).sort((a, b) => left(a) * a.price - left(b) * b.price);
    let spent = 0, n = 0, short = false, failed = 0;
    for (const it of cands) {
      const qty = Math.min(left(it), Math.floor(Math.max(0, gold - keep) / it.price), 99999);
      if (qty < 1) { short = true; continue; }
      if (!Run.tasksOn() || Guard.isFaulted()) { setInfo({ state: 'idle', line: 'stopped or halted — carries on later' }); return 15000; }       // Stop (or a halt) mid-shop stops the next purchase
      setInfo({ state: 'run', line: `buying ${qty} × ${it.name}…` });
      const r = await buy(it, qty);
      if (r.ok) { gold -= qty * it.price; spent += qty * it.price; n++; it.bought += qty; if (qty < left(it)) short = true; log(`🛒 merchant: ${qty} × ${esc(it.name)} for ${fmtNum(qty * it.price)} gold`, 'ok'); }
      else { log(`⚠️ merchant: ${esc(it.name)} — ${esc(r.msg || 'no valid reply from the server')}`, 'warn'); if (/not enough/i.test(r.msg)) short = true; else failed++; }
      await sleep(150);
    }
    // Do not trust our own bookkeeping or the buy replies: read the shop again and let IT say what is left (only when something was bought; otherwise the read above is fresh).
    let final = sh;
    if (n) { await sleep(400); final = await readShop(); if (final.err === 'signedout') { setInfo({ state: 'err', line: 'not signed in' }); return 5 * 60000; } }
    const prev = s.week === wk ? s : {}, tot = { spent: (prev.spent || 0) + spent, bought: (prev.bought || 0) + n };
    if (final.err) {
      save({ week: wk, done: false, verified: false, at: Date.now(), spent: tot.spent, bought: tot.bought });
      log('⚠️ merchant: could not re-read the shop to check the purchases — will look again', 'warn');
      setInfo({ state: 'warn', line: `bought ${n} item${n === 1 ? '' : 's'} (${fmtNum(spent)} gold) — could not check the shop afterwards, will look again` }); return RETRY_UNREADABLE_MS;
    }
    const remaining = final.items.filter((i) => weekly(i) && left(i) > 0 && i.price > 0);
    const gold2 = final.gold != null ? final.gold : gold;
    const done = remaining.length === 0 && final.damonOk;
    save({ week: wk, done, verified: done, at: Date.now(), spent: tot.spent, bought: tot.bought, shop: shopOf(final.items), gold: gold2 });
    let line, state, wait;
    if (done) { line = n ? `bought ${n} weekly item${n === 1 ? '' : 's'} for ${fmtNum(spent)} gold — shop checked, nothing left` : 'shop checked — every weekly item is already at its limit'; state = 'ok'; wait = Math.min(untilReset(), REVERIFY_MS); }
    else if (!final.damonOk && !remaining.length) { line = `bought ${n} item${n === 1 ? '' : 's'} — the Damon shop could not be read, will look again`; state = 'warn'; wait = 30 * 60000; }
    else if (failed && !short) { line = `bought ${n} item${n === 1 ? '' : 's'} (${fmtNum(spent)} gold) — ${failed} purchase${failed === 1 ? '' : 's'} failed, will look again`; state = 'warn'; wait = 30 * 60000; }
    else if (short) { line = `bought ${n} item${n === 1 ? '' : 's'} (${fmtNum(spent)} gold) — not enough gold for the rest${keep ? ' (keeping ' + fmtNum(keep) + ')' : ''}, will look again`; state = 'warn'; wait = 30 * 60000; }
    else { line = `${remaining.length} weekly item${remaining.length === 1 ? ' is' : 's are'} still available after buying — will look again`; state = 'warn'; wait = RETRY_UNREADABLE_MS; log('⚠️ merchant: the server said it sold the items, but the shop still shows some left (' + remaining.map((i) => esc(i.name)).join(', ') + ') — will try again', 'warn'); }
    setInfo({ state, line }); return wait;
  }
  return { tick, scrape, weekly, left, state: () => store.get() || {}, reset: () => store.set({ week: 0, done: false, verified: false, at: 0, spent: 0, bought: 0 }) };
})();

/* ---- Extraction: raises a shadow from a dead Grakthar-gate monster. All it needs is the corpse: no join, no kill, no damage. ----
 * A tick:  read the gate's wave pages (alive view + dead view) -> remember the id of every TICKED mob while it is alive -> an id that is no longer
 *          alive (or shows on the dead view) is a candidate -> its battle page says what it is (ready / shadowless / gone / still alive)
 *          -> POST action=extract_shadow to /battle.php?id=<id>. The corpse closest to expiring goes first.
 * Replies:  ok = done · "used all your extraction attempts" = asleep until a probe works again (one try per PROBE_MS, a refused try costs nothing)
 *           "Necromancers only" = the task switches itself off · "no extractable form" / "skill not strong enough" = that mob type is skipped until
 *           you press Retry skipped types (the page never says whether a refused try spends an attempt, so it is never tried twice).
 * The loot ledger / graveyard is NOT involved: unjoined corpses never show there and extraction does not need them to. */
const Extract = (() => {
  const GATE = 3, WAVES = [3, 5, 8];                         // Grakthar gate; the waves known to hold mobs (the Roster's gate-3 waves are added)
  const LEARN_MS = 12 * 3600000;                             // a wave that does not hold the chosen mob is only re-read this often, and only its alive view: just to learn the mob names
  const PROBE_MS = 60 * 60000;                               // out of attempts: one extraction try this often
  const SCAN_LIMITED_MS = 30 * 60000;                        // out of attempts: the wave pages are only re-read this often
  const MAX_VERIFY = 20, MAX_IDS = 600, KEEP_MS = 7 * 86400000, READY_TRUST_MS = 6 * 3600000;
  const EMPTY = { ids: {}, mobs: {}, never: {}, weak: {}, seen: {}, limitedAt: 0, scanAt: 0, got: 0, run: 0, last: [] };
  const store = Core.store(ID + '-extract', { def: EMPTY });
  const setInfo = (p) => Tasks.info('extract', p);
  let resetAt = 0;                                           // when Retry skipped types was last pressed (a tick that started before it must not save the old skips back)
  const S = () => Object.assign(JSON.parse(JSON.stringify(EMPTY)), JSON.parse(JSON.stringify(store.get() || {})));
  const put = (s) => store.set(s);
  const norm = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const lowOf = (n) => String(n || '').trim().toLowerCase();
  const textOf = (doc) => { const b = doc && doc.body; if (!b) return ''; const c = b.cloneNode(true); c.querySelectorAll('script,style').forEach((n) => n.remove()); return norm(c.textContent); };

  /* ---- parsers (pure: no requests) ---- */
  // What a corpse's battle page says. A blank page ("Monster not found.", "Instance not found.", "Not your guild instance.") has no site header at all.
  // state: gone | instance-gone | foreign (a dungeon corpse of another guild: kept apart for old-dungeon scanning later) | ready (Extraction button)
  //        | shadowless (nothing to extract: already extracted, or a mob that has no shadow) | alive | unknown      loot: lootable | looted | ''
  function pageOf(html) {
    const doc = typeof html === 'string' ? parseHtml(html) : html, text = textOf(doc), chrome = !!(doc.querySelector('.gtb-inner') || doc.getElementById('stamina_span'));
    const blank = (re) => text.length < 400 && re.test(text);
    let state = 'unknown';
    if (blank(/monster not found/i)) state = 'gone';
    else if (blank(/instance not found/i)) state = 'instance-gone';
    else if (blank(/not your guild instance/i)) state = 'foreign';
    else if (doc.getElementById('extract-shadow-btn')) state = 'ready';
    else if (/this monster is shadowless/i.test(text)) state = 'shadowless';
    else if (chrome && !/monster has been slain/i.test(text)) state = 'alive';
    const loot = doc.getElementById('loot-button') ? 'lootable' : /already claimed your loot/i.test(text) ? 'looted' : '';
    return { state, loot };
  }
  // The POST reply -> { kind, msg, shadow }.  kind: done | limit | necro | weak | never | shadowless | gone | alive | net | unknown
  // (only "done", "used all your extraction attempts" and the shape of a success are known word for word: the rest match loosely, and an unknown
  //  reply is logged as it came so the match can be tightened)
  function replyOf(res) {
    const j = res && res.json, raw = j && j.message != null ? j.message : res && !j ? res.text : '', msg = norm(raw).slice(0, 200);
    if (j && j.ok === true) return { kind: 'done', msg, shadow: j.shadow && typeof j.shadow === 'object' ? j.shadow : {} };
    if (!j && res && (res.error || res.timeout || !res.status)) return { kind: 'net', msg, shadow: null };
    const k = (kind) => ({ kind, msg, shadow: null });
    if (/used all|all your (daily )?extraction attempts|no (more )?(extraction )?attempts|attempts? (left|remaining)|daily (extraction )?limit/i.test(msg)) return k('limit');
    if (/necromancer/i.test(msg)) return k('necro');
    if (/not (strong|powerful|skilled|high)|too (weak|low)|stronger|insufficient|(skill|level).{0,40}(low|weak|not enough)|not enough.{0,20}(skill|level)/i.test(msg)) return k('weak');
    if (/already (been )?extracted|shadowless/i.test(msg)) return k('shadowless');
    if (/no (extractable )?shadow|(can ?not|can't|cannot) be extracted|not extractable|unextractable|no extract/i.test(msg)) return k('never');
    if (/still alive|not (been )?(slain|dead|killed)|must be (dead|slain)/i.test(msg)) return k('alive');
    if (/not found|despawn|expired|no longer (exist|available)/i.test(msg)) return k('gone');
    return k('unknown');
  }

  /* ---- the Grakthar gate's wave pages ---- */
  const waves = () => {
    const m = new Map(WAVES.map((w) => [w, [GATE, w]]));
    for (const d of Roster.list) { if (d.kind !== 'wave') continue; const l = bossLoc(d.low); if (l && String(l.gate) === String(GATE) && Number(l.wave) > 0) m.set(Number(l.wave), [GATE, Number(l.wave)]); }
    return [...m.values()].sort((a, b) => a[1] - b[1]);
  };
  const wavePage = (gate, wave, mode) => Lane.run(async () => {                // 'alive' | 'all' (the dead view): the two views take turns with the boss scan
    try {
      const doc = parseHtml(await netText(`/active_wave.php?gate=${gate}&wave=${wave}`, { force: true, ttl: 0, key: `ma:ex:${mode}:${gate}:${wave}` }, mode)), st = Guard.pageState(doc);
      if (st !== 'ok') { Guard.fault(st, `extraction ${gate}/${wave}`); return null; }
      return Guard.chromeOk(doc) ? doc : null;
    } catch (_) { return null; }
  });
  const cardsOf = (doc) => Array.from(doc.querySelectorAll('.monster-card')).map((c) => ({
    id: String(Scan.cardId(c) || ''), name: norm(c.dataset.name || (c.querySelector('.monster-name,.name,h2,h3') || {}).textContent), dead: c.dataset.dead === '1',
    expire: parseNum(c.dataset.expire, 0), boss: c.dataset.boss === '1', img: ((c.querySelector('img.monster-img') || {}).getAttribute ? c.querySelector('img.monster-img').getAttribute('src') : '') || '',
  })).filter((c) => c.id && c.name);

  /* ---- the mob list (what the dropdown shows) and the one that is chosen ---- */
  const chosen = () => lowOf(cfg.tasks.extract.mob);
  const isOn = (low) => !!low && low === chosen();
  function mobs() {
    const cnt = {}; for (const v of Object.values(S().ids)) { const c = cnt[v.low] || (cnt[v.low] = { waiting: 0, alive: 0 }); if (v.state === 'dead' || v.state === 'ready') c.waiting++; else if (v.state === 'alive') c.alive++; }                                                              // every mob seen on the gate + its Generals, in wave order
    const s = S(), m = new Map(Object.entries(s.mobs).filter(([, v]) => Number(v.gate) === GATE).map(([low, v]) => [low, Object.assign({ low }, v)]));
    for (const d of Roster.list) { const l = d.kind === 'wave' ? bossLoc(d.low) : null; if (l && String(l.gate) === String(GATE) && Number(l.wave) > 0 && !m.has(d.low)) m.set(d.low, { low: d.low, name: d.name, gate: GATE, wave: Number(l.wave), boss: true }); }
    return [...m.values()].map((v) => Object.assign({ skip: s.never[v.low] ? 'no shadow form' : s.weak[v.low] ? 'skill too low' : '', label: WaveMap.of(v.gate, v.wave).label, waiting: (cnt[v.low] || {}).waiting || 0, alive: (cnt[v.low] || {}).alive || 0 }, v)).sort((a, b) => a.gate - b.gate || a.wave - b.wave || (b.boss ? 1 : 0) - (a.boss ? 1 : 0) || a.name.localeCompare(b.name));
  }

  /* ---- the ledger of remembered corpses ---- */
  const close = (s, id, why) => { const v = s.ids[id]; if (v) s.ids[id] = { low: v.low, name: v.name, state: 'closed', why, at: Date.now() }; };
  const closeType = (s, low, why) => { for (const [id, v] of Object.entries(s.ids)) if (v.low === low && v.state !== 'closed') close(s, id, why); };
  function prune(s) {
    const now = Date.now();
    for (const [id, v] of Object.entries(s.ids)) if ((v.state === 'closed' && now - v.at > KEEP_MS) || (v.state === 'alive' && now - (v.alive || v.firstSeen || 0) > 3 * 86400000)) delete s.ids[id];
    const all = Object.entries(s.ids);
    if (all.length > MAX_IDS) all.sort((a, b) => (a[1].state === 'closed' ? 0 : 1) - (b[1].state === 'closed' ? 0 : 1) || (a[1].at || a[1].firstSeen || 0) - (b[1].at || b[1].firstSeen || 0)).slice(0, all.length - MAX_IDS).forEach(([id]) => delete s.ids[id]);
  }
  const rank = (v) => (v.dexp > 0 ? v.dexp * 1000 : 1e15 + (v.firstSeen || 0));              // closest to expiring first; unknown expiry last
  const queue = (s) => Object.entries(s.ids).filter(([, v]) => (v.state === 'dead' || v.state === 'ready') && isOn(v.low) && !s.never[v.low] && !s.weak[v.low]).sort((a, b) => rank(a[1]) - rank(b[1]));

  const learnMob = (s, c, g, w) => { const low = lowOf(c.name), m = s.mobs[low]; if (!m || m.wave !== w || m.gate !== g || (c.boss && !m.boss) || m.img == null || (c.img && m.img !== c.img)) s.mobs[low] = { name: c.name, gate: g, wave: w, boss: !!(c.boss || (m && m.boss)), img: c.img || (m && m.img) || '' }; };
  // read the gate: learn the mob names, remember ticked ids while they are alive, and mark the ones that are not alive any more
  async function scan(s) {
    const now = Date.now(), list = waves(), aliveSeen = new Set(), okWave = new Set(); let read = 0, fresh = 0;
    const hot = new Set(mobs().filter((m) => isOn(m.low) && !m.skip).map((m) => m.gate + '/' + m.wave));   // the waves that hold a ticked mob: read every time, the others only now and then
    const learn = (c, g, w) => learnMob(s, c, g, w);
    try {
      for (const [i, [g, w]] of list.entries()) {
        Work.set('scan', `Extraction · Gate ${g} · Wave ${w}`, i, list.length);
        const key = g + '/' + w, isHot = hot.has(key); if (!isHot && s.seen[key] && now - s.seen[key] < LEARN_MS) { fresh++; continue; }
        const a = await wavePage(g, w, 'alive');
        if (a) {
          read++; okWave.add(key); s.seen[key] = now;
          for (const c of cardsOf(a)) {
            if (c.dead) continue; learn(c, g, w); const low = lowOf(c.name); if (!isOn(low) || s.never[low] || s.weak[low]) continue;
            aliveSeen.add(c.id); const v = s.ids[c.id];
            if (!v) s.ids[c.id] = { low, name: c.name, gate: g, wave: w, state: 'alive', firstSeen: now, alive: now, dexp: 0 }; else if (v.state === 'alive') v.alive = now;
          }
        }
        await sleep(150);
        if (!isHot) continue;                                                // nobody is extracting here: the alive view was enough to learn the names
        const d = await wavePage(g, w, 'all');
        if (d) {
          for (const c of cardsOf(d)) {
            if (!c.dead) continue; learn(c, g, w); const low = lowOf(c.name); if (!isOn(low) || s.never[low] || s.weak[low]) continue;
            const v = s.ids[c.id];
            if (!v) s.ids[c.id] = { low, name: c.name, gate: g, wave: w, state: 'dead', firstSeen: now, alive: 0, dexp: c.expire };
            else if (v.state === 'alive') { v.state = 'dead'; v.dexp = c.expire; }
            else if (v.state === 'dead' || v.state === 'ready') v.dexp = c.expire || v.dexp;
          }
        }
        await sleep(150);
      }
    } finally { Work.clear('scan'); }
    for (const [id, v] of Object.entries(s.ids)) if (v.state === 'alive' && okWave.has(v.gate + '/' + v.wave) && !aliveSeen.has(id)) v.state = 'dead';   // read fine and not on the alive view any more: it died (or went), its battle page decides which
    s.scanAt = now; prune(s); put(s);
    return read > 0 || fresh > 0;
  }

  // the battle page of one corpse
  let learning = false, learnTry = 0;
  async function learnSoon() {
    if (learning || !Tab.isMain() || Tasks.busy('extract') || Date.now() - learnTry < 10 * 60000) return;
    const s = S(), now = Date.now(), stale = waves().filter(([g, w]) => !(s.seen[g + '/' + w] && now - s.seen[g + '/' + w] < LEARN_MS) || Object.values(s.mobs).some((m) => m.gate === g && m.wave === w && m.img == null)); if (!stale.length) return;
    learning = true; learnTry = now;
    try {
      let n = 0;
      for (const [g, w] of stale) { const a = await wavePage(g, w, 'alive'); if (!a) continue; n++; cardsOf(a).forEach((c) => learnMob(s, c, g, w)); s.seen[g + '/' + w] = Date.now(); await sleep(150); }
      if (n) { const f = S(); f.mobs = Object.assign(f.mobs, s.mobs); f.seen = Object.assign(f.seen, s.seen); put(f); UI.dirty('tasks'); }
    } catch (_) { /* the list just stays as it was */ } finally { learning = false; }
  }
  async function look(id) {
    let html;
    try { html = await netText(`/battle.php?id=${encodeURIComponent(id)}`, { force: true, ttl: 0, key: 'ma:ex:b:' + id }); } catch (_) { return { state: 'error' }; }
    const st = Guard.pageState(html); if (st !== 'ok') { Guard.fault(st, 'extraction'); return { state: 'error' }; }
    return pageOf(html);
  }
  const ago2 = (t) => (t ? fmtDur(Date.now() - t) : '?');
  const lineOf = (s, n, extra) => {
    const bits = [];
    if (!chosen()) return 'no mob chosen yet — pick one in the list';
    if (s.limitedAt) bits.push(`⏸ daily attempts used (${ago2(s.limitedAt)} ago) — one try every ${PROBE_MS / 60000} min`);
    bits.push(`${n} corpse${n === 1 ? '' : 's'} waiting`); if (s.run) bits.push(`${s.run} extracted since the last limit`); if (s.got) bits.push(`${s.got} in total`);
    if (extra) bits.push(extra);
    return bits.join(' · ');
  };

  async function tick() {
    const t = cfg.tasks.extract; if (!t.enabled) return;
    if (learning) return 20000;
    const t0 = Date.now(), put = (x) => { if (resetAt >= t0) { x.never = {}; x.weak = {}; } store.set(x); };
    const every = Math.max(1, Number(t.everyMin) || 5) * 60000, s = S(); let wait = every, more = false, extra = '', probed = false, verified = 0;
    setInfo({ state: 'run', line: 'reading the gate waves…' });
    if (Date.now() - s.scanAt >= (s.limitedAt ? SCAN_LIMITED_MS : every) - 5000) {
      if (!(await scan(s))) { setInfo({ state: 'warn', line: 'could not read the gate\'s wave pages — tries again soon' }); return 2 * 60000; }
    }
    for (const [id] of queue(s)) {
      if (!Run.tasksOn() || Guard.isFaulted()) { put(s); setInfo({ state: 'idle', line: 'stopped or halted — carries on later' }); return 15000; }
      const v = s.ids[id]; if (!v || (v.state !== 'dead' && v.state !== 'ready')) continue;
      if (s.limitedAt && probed) break;                                            // out of attempts: ONE try per tick
      if (v.dexp > 0 && v.dexp < Math.floor(Date.now() / 1000) - 30) { close(s, id, 'expired'); continue; }
      if (v.state !== 'ready' || Date.now() - (v.okAt || 0) > READY_TRUST_MS) {
        if (verified >= MAX_VERIFY) { more = true; break; }
        verified++; setInfo({ state: 'run', line: `checking ${v.name} (${verified})…` });
        const pg = await look(id);
        if (pg.state === 'error') { wait = 60000; extra = '⚠️ a page did not load — retrying'; break; }
        if (pg.state === 'gone' || pg.state === 'instance-gone' || pg.state === 'foreign') { close(s, id, pg.state); continue; }
        if (pg.state === 'shadowless') { close(s, id, 'shadowless'); continue; }
        if (pg.state === 'alive') { v.state = 'alive'; v.alive = Date.now(); continue; }
        if (pg.state !== 'ready') { v.tries = (v.tries || 0) + 1; if (v.tries >= 3) close(s, id, 'unreadable'); Diag.skip('extract-page-unknown', id); continue; }
        v.state = 'ready'; v.okAt = Date.now();
      }
      probed = true; setInfo({ state: 'run', line: `extracting ${v.name}…` });
      const res = await Act.run(() => post(`/battle.php?id=${encodeURIComponent(id)}`, { action: 'extract_shadow' }), cfg.minActionGapMs), r = replyOf(res);
      if (r.kind === 'done') {
        const sh = r.shadow || {}; s.got++; s.run++; if (s.limitedAt) { s.limitedAt = 0; log('☠ extraction: attempts are back — carrying on', 'info'); }
        s.last = [{ mob: v.name, shadow: sh.name || 'Shadow', stars: sh.stars_text || '', copies: sh.extra_copies_now == null ? null : sh.extra_copies_now, at: Date.now() }, ...s.last].slice(0, 8);
        log(`☠ extracted ${esc(sh.name || 'a shadow')}${sh.stars_text ? ' ' + esc(sh.stars_text) : ''} from ${esc(v.name)}${sh.extra_copies_now != null ? ' · extra copies ' + esc(String(sh.extra_copies_now)) : ''}`, 'ok');
        close(s, id, 'extracted'); put(s); await sleep(cfg.autoLoot.claimGapMs ?? 250); continue;
      }
      if (r.kind === 'limit') { if (!s.limitedAt) log('☠ extraction: all of today\'s attempts are used — probing again every ' + PROBE_MS / 60000 + ' min', 'info'); s.limitedAt = s.limitedAt || Date.now(); s.run = 0; put(s); wait = PROBE_MS; break; }
      if (r.kind === 'necro') { put(s); t.enabled = false; saveCfg(); UI.dirty(); log('☠ extraction: the game says only Necromancers can extract — switched off', 'warn'); setInfo({ state: 'warn', line: 'only Necromancers can extract — switched off' }); return; }
      if (r.kind === 'never' || r.kind === 'weak') {
        (r.kind === 'never' ? s.never : s.weak)[v.low] = r.msg || r.kind; closeType(s, v.low, r.kind);
        log(`☠ extraction: ${esc(v.name)} — ${esc(r.msg || (r.kind === 'weak' ? 'skill not strong enough' : 'no extractable shadow'))} — skipped until you press Retry skipped types`, 'warn'); put(s); continue;
      }
      if (r.kind === 'shadowless' || r.kind === 'gone') { close(s, id, r.kind); put(s); continue; }
      if (r.kind === 'alive') { v.state = 'alive'; v.alive = Date.now(); put(s); continue; }
      if (r.kind === 'net') { wait = 60000; extra = '⚠️ no answer — retrying'; break; }
      v.tries = (v.tries || 0) + 1; if (v.tries >= 3) close(s, id, 'unreadable');           // unknown reply: log it as it came, then back off
      log(`⚠️ extraction: unexpected reply for ${esc(v.name)}: "${esc(r.msg || 'empty')}" — backing off`, 'warn'); Diag.skip('extract-reply-unknown', r.msg); put(s); wait = PROBE_MS; extra = '⚠️ unexpected reply — see Activity'; break;
    }
    put(s);
    if (more && wait === every) wait = 15000;                                           // more to check than one tick does: the rest follows at once
    if (s.limitedAt && wait < PROBE_MS && wait === every) wait = PROBE_MS;
    const n = queue(s).length;
    setInfo({ state: extra ? 'warn' : s.limitedAt ? 'idle' : 'ok', line: lineOf(s, n, extra), queued: n, limited: s.limitedAt });
    return wait;
  }
  const resetSkips = () => { resetAt = Date.now(); const s = S(); s.never = {}; s.weak = {}; put(s); Tasks.poke('extract'); UI.dirty('tasks'); };
  return { tick, state: S, mobs, learnSoon, resetSkips, pageOf, replyOf, _test: { scan, queue, prune } };
})();

/* ---- the registry + scheduler ---- */
Object.assign(Tasks, (() => {
  const defs = new Map(), state = new Map(), due = new Map(), busy = new Set(), t0 = Date.now();
  const mins = (n, d) => Math.max(1, Number(n) || d) * 60000;
  function define(d) { if (!d || !d.id) return; defs.set(d.id, Object.assign({ icon: '🧩', name: d.id, desc: '', every: 600000, enabled: () => false, group: '' }, d)); UI.dirty('tasks'); return d; }
  function info(id, p) { if (p === undefined) return state.get(id) || { state: 'idle', line: '', at: 0 }; state.set(id, Object.assign({}, state.get(id), p, { at: Number(p.at) > 0 ? Number(p.at) : Date.now() })); UI.dirty('tasks'); }
  const poked = new Map();
  function poke(id, inMs) { due.set(id, Date.now() + (inMs || 0)); poked.set(id, Date.now()); }
  async function beat() {
    if (!Tab.isMain() || Guard.isFaulted() || !Run.tasksOn() || Date.now() - t0 < 15000) return;       // stopped, or halted (signed out / site down): no task starts anything. Each task has its own timer, so one busy task never holds another
    const now = Date.now();
    for (const d of defs.values()) {
      if (!d.tick || busy.has(d.id) || !d.enabled() || now < (due.get(d.id) || 0)) continue;
      busy.add(d.id); due.set(d.id, now + (typeof d.every === 'function' ? d.every() : d.every)); info(d.id, { state: 'run' });
      Promise.resolve().then(() => d.tick())
        .then((wait) => { if (Number.isFinite(wait) && wait > 0 && !((poked.get(d.id) || 0) >= now)) due.set(d.id, Date.now() + Math.min(Math.max(wait, 2000), 6 * 3600000)); })     // the tick said when it next has something to do (unless something poked it meanwhile)
        .catch((e) => { log(`⚠️ ${d.name}: ${esc(e.message)}`, 'warn'); info(d.id, { state: 'err', line: String(e.message) }); due.set(d.id, Date.now() + 5 * 60000); })
        .finally(() => busy.delete(d.id));
    }
  }
  setInterval(() => { beat().catch(() => {}); }, 1000);
  define({ id: 'monsters', name: 'Monsters', icon: '👹', desc: 'Wave bosses, Generals and dungeon bosses, with their gear / pets / cap (set up in Bosses)', enabled: () => false, special: true });
  define({ id: 'guild', name: 'Adventure Guild', icon: '📜', desc: 'Kill quests: finish, accept, auto-farm the kills', every: () => mins(cfg.tasks.guild.everyMin, 5), enabled: () => !!cfg.tasks.guild.enabled, tick: Guild.tick });
  define({ id: 'bp', name: 'Battle Pass', icon: '🎫', desc: 'The hunt of the pass, auto-farmed', every: () => mins(cfg.tasks.bp.everyMin, 10), enabled: () => !!cfg.tasks.bp.enabled, tick: Battle.tick });
  define({ id: 'merchant', name: 'Merchant', icon: '🛒', desc: 'Buys the weekly restock once per server week', every: () => mins(cfg.tasks.merchant.everyMin, 30), enabled: () => !!cfg.tasks.merchant.enabled, tick: Merchant.tick });
  define({ id: 'graveyard', name: 'Corpse stash', icon: '🪦', desc: 'Keeps EXP corpses for your next level-ups. The next time a stamina potion is needed, corpses of a closed dungeon (Shadowbridge, Castle, Cube) are looted for the level-up instead, closed ones first, until the level rises; past the limit the same happens without a closed dungeon', every: () => 6 * 3600000, enabled: () => !!cfg.tasks.graveyard.enabled, tick: Graveyard.tick });
  define({ id: 'extract', name: 'Extraction', icon: '☠️', desc: 'Raises shadows from dead Grakthar gate monsters: no join or kill needed', every: () => mins(cfg.tasks.extract.everyMin, 5), enabled: () => !!cfg.tasks.extract.enabled, tick: Extract.tick });
  define({ id: 'pvp.solo', name: 'PvP · Solo', icon: '⚔️', group: 'pvp', desc: 'placeholder — plug your PvP module in', placeholder: true, enabled: () => !!cfg.tasks.pvp.solo.enabled });
  define({ id: 'pvp.team', name: 'PvP · Team', icon: '🛡️', group: 'pvp', desc: 'placeholder — plug your PvP module in', placeholder: true, enabled: () => !!cfg.tasks.pvp.team.enabled });
  return { define, info, poke, nextDue: (id) => due.get(id) || 0, list: () => [...defs.values()], get: (id) => defs.get(id), busy: (id) => busy.has(id) };
})());

/* ===================================================================================================================
 * PART 5c — CUBE FAST RUN, scheduled (swappable: delete this block and nothing else changes)
 * Cube Suite owns the Cube and is a SERVICE (it runs on any page and offers cube.* capabilities). This part only clears the way, notices the new
 * Cube, and COMMANDS Cube Suite: Core.call('cube.fastrun.start', { instanceId }) / 'cube.status' / 'cube.follow' / 'cube.background.set'.
 * It never opens or navigates a tab and never touches Cube Suite's storage or URL.
 * The weekly slot is SERVER time: Core.clock.next(day, time, now - 3 days) is the run that is current right now.
 *   idle   until slot - lead (5 min): nothing
 *   watch  from slot - lead: boss engine + tasks paused (Run.pause), your own build put back (the boss engine's gear / pets must not be what Cube Suite
 *          fights in), the Cube ids already open are remembered, guild_dungeon.php is read every pollSec (5 s) until a Cube id that was not there
 *          before appears. Dungeons.instances() is the same list Castle / Shadowbridge use.
 *   late   opened (or switched on) AFTER the slot: a person looks at the list and takes the Cube that is newer than the last one they knew. Ids only go up,
 *          so "known" = the highest Cube id ever seen / run here (kept across weeks) or in the Clears list; an open Cube above it is the new one and is
 *          taken at once, any time within the 3 days the slot stays current. With nothing known yet (first week) everything open counts as old: safe.
 *   run    new Cube: cube.fastrun.start (follow it, Fast Run, automation on, background on). Everything stays paused until cube.status says the
 *          mode is back to normal (Cube Suite does that by itself when the whole dungeon is cleared). No timer: that is the only exit.
 *          On the way out the follow pin is dropped and Cube Suite is left paused with background off (unless the Cube task keeps it on).
 *          (No new Cube within WATCH_MIN of the slot: watching stops and everything resumes.)
 *   done   this slot is finished; next week's slot re-arms by itself
 * ================================================================================================================ */
/* CUBEFAST-BEGIN */
const CubeFast = (() => {
  const GONE_EVERY = 60000;                                                             // run phase: how often the list is read to see that the Cube is still open
  const BLIND_MS = 15 * 60000;                                                          // run phase: the dungeon list unreadable (page down, stale, no lists on it) this long -> let go of the Automator, leave Cube Suite as it is
  let goneAt = 0, goneN = 0, hopWarnAt = 0, badAt = 0, blindAt = 0, susBusy = false;                                             // (memory only) last still-open read, misses in a row, last "would not start" warning
  const WATCH_MIN = 60;                                                                 // the watch ends this long after the slot if no new Cube ever shows up (not a setting: a Fast Run itself has no time limit)
  const st = Core.store(ID + '-cubefast', { def: { slot: 0, phase: 'idle', base: [], inst: '', at: 0, warned: false, known: 0, sus: '', owe: null } });   // known: the highest Cube id seen or run so far (survives the weekly reset)
  const fresh = (slot, known) => ({ slot, phase: 'idle', base: [], inst: '', at: 0, warned: false, known: known || 0, sus: '', owe: null });   // owe: { pin, mode } = what Cube Suite still has to be told when a run ends (follow pin dropped, back on Normal): kept until it did
  const top = (ids) => (ids || []).reduce((m, x) => Math.max(m, Number(x) || 0), 0);
  const live = (s) => !!s && (s.phase === 'watch' || s.phase === 'run');
  const driving = (s) => !!s && s.phase === 'run' && !s.sus;                         // a Fast Run the Automator is carrying right now
  const ownRun = (s) => !!s && s.phase === 'run' && Date.now() - (s.at || 0) < 4 * 86400000;   // a Fast Run that started less than 4 days ago keeps its slot, whatever the schedule says now
  const put = (n) => { if (JSON.stringify(n) !== JSON.stringify(st.get())) st.set(n); return n; };
  // The slot this week's run belongs to stays the same for 3 days after it starts, so a long Fast Run keeps its state. Then the next week's slot takes over.
  const slotNow = () => { const c = cfg.cubeFast; try { return Core.clock.next(c.day, c.time, Date.now() - 3 * 86400000); } catch (_) { return null; } };
  const upcoming = () => { const c = cfg.cubeFast; try { return Core.clock.next(c.day, c.time); } catch (_) { return null; } };
  const hold = () => { if (!Run.pausedBy().includes('cubefast')) Run.pause('cubefast'); };
  const release = () => { if (Run.pausedBy().includes('cubefast')) Run.resume('cubefast'); };
  const cubeIds = (ins) => ((ins && ins.v && ins.v.crucible) || []).map(String);
  const gotList = (ins) => !!ins && ins.grid !== false && Date.now() - ins.at < 20000;           // Dungeons.instances() hands back its old list when a fetch fails: never act on that
  // Every command goes to Cube Suite through its capabilities (Core.call). Nothing here touches its storage keys, its URL or its tab.
  const cube = async (name, ...args) => {
    try { const r = await Core.call(name, ...args); return r && typeof r === 'object' ? r : { ok: true, value: r }; }
    catch (e) { return { ok: false, missing: !!(e && e.code === 'NO_CAP'), message: (e && e.message) || String(e) }; }
  };
  // Cube Suite's PvE potion flags are not settings here: they follow Settings → Potions (Stamina, Health), and the damage model follows the profile (Normal = eco, Fast Run = fast).
  // They stay ON for Cube Suite on purpose: the Automator's own potion code only runs inside its boss / hunt attacks (paused during a Cube Fast Run), so nothing else drinks for the Cube's PvE fights.
  // Cube Suite drinks through Core.potions, shared with the Automator, so the two never double up. Checked every beat for BOTH profiles; only a difference is sent, and one that was refused is not retried until something changes.
  const pveLast = {};
  function syncPve() {
    try {
      if (!Core.has('cube.pve.get') || !Core.has('cube.pve.set')) return;
      const get = Core.cap('cube.pve.get'), S = cfg.stam, cap = Math.min(100, Math.max(0, Number(S.save && S.save.thresholdPct) || 100));
      for (const profile of ['normal', 'fast']) {
        const d = get({ profile }); if (!d || d.profile !== profile) continue;           // an older Cube Suite answers only for the active profile
        const want = { damageModel: profile === 'fast' ? 'fast' : 'eco', useStaminaPotion: !!S.enabled, staminaPotionExpCap: cap, useHpPotion: !!cfg.hp.enabled }, diff = {};
        for (const k in want) if (d[k] !== want[k]) diff[k] = want[k];
        const sig = JSON.stringify(diff);
        if (sig === '{}') { pveLast[profile] = ''; continue; }
        if (pveLast[profile] === sig) continue;
        pveLast[profile] = sig; Promise.resolve(Core.call('cube.pve.set', Object.assign({ profile }, diff))).catch(() => {});
      }
    } catch (_) { /* Cube Suite not ready */ }
  }
  // The boss engine is halted but its gear / pets stay on: put your own build back, so Cube Suite fights in it. Never awaited: Fast Run is never delayed by it.
  const restoreBuild = (why) => {
    try { if (Tab.isMain() && Presets.origin.get()) Presets.restore(why).then((r) => { if (r && r.ok === false) log(`⚠️ cube fast run: could not put your own build back (${r.message || 'unknown'}) — Fast Run uses what is on now`, 'warn'); }).catch(() => {}); } catch (_) { /* no build part */ }
  };
  // Cube Suite is told to let go of the Cube (follow pin) and, when asked, to go back to Normal. Refused (page loading, a tab without it): `owe` stays and every beat tries again.
  async function settle() {
    const s = st.get(); if (!s || !s.owe) return;
    const ok = await cubeSeq(async () => {
      const cur = st.get(); if (!cur || !cur.owe) return true;                          // a new hop took over while this waited in the queue: nothing is owed any more
      const a = await cube('cube.follow', null), b = cur.owe.mode ? await cube('cube.mode.set', 'normal') : { ok: true };
      return !!(a.ok && b.ok);
    });
    if (ok) { const n = st.get(); if (n && n.owe) put({ ...n, owe: null }); }
  }
  async function finish(s, why, kind, o) {                                              // the run is over (back on Normal, switched off, gave up): hand Cube Suite back the way it was
    const owe = s.phase === 'run' && !s.sus ? { pin: true, mode: !!(o && o.resetMode) } : (s.owe || null);   // resetMode: the Cube ended without being cleared, Cube Suite would stay on Fast Run for the next Cube
    put({ ...s, phase: 'done', sus: '', owe }); release();
    if (s.phase === 'run') { try { Graveyard.afterCube(); } catch (_) { /* no graveyard task */ } }
    if (owe) await settle();
    cubeSync();                                                                          // the switches: back to what they were, or (Cube task on) stay on for any page
    if (why) log('⏰ cube fast run: ' + why, kind || 'info');
  }
  // Suspended: Stop, or the Cube task switched off, during a Fast Run. Cube Suite is handed back (follow pin, Normal, switches as before), nothing stays paused for it,
  // but the run is kept (phase 'run', same Cube id). It is picked up again by resumeSus: on Start (sus 'stop') or when the Cube task is back on (sus 'task').
  async function suspend(why) {
    const s = st.get(); if (susBusy || !s || s.phase !== 'run' || s.sus) return;
    susBusy = true;
    try {
      put({ ...s, sus: why, owe: { pin: true, mode: true } }); release();
      cubeSync();
      await settle();
      log(`⏰ cube fast run: suspended (${why === 'task' ? 'Cube task switched off' : 'Automator stopped'}); Cube #${s.inst} stays open and is picked up again ${why === 'task' ? 'when the Cube task is back on' : 'when you press Start'}`, 'info');
    } finally { susBusy = false; }
  }
  async function resumeSus(s) {
    if (s.sus === 'task' && !cfg.tasks.cube.enabled) { release(); return; }              // still switched off: stays suspended, nothing is held
    const ins = await Dungeons.instances(true);
    if (!gotList(ins)) return;                                                          // no fresh list: nothing is held, try again next beat
    if (!cubeIds(ins).includes(String(s.inst))) return finish(s, `Cube #${s.inst} closed while it was suspended — resuming`, 'warn', { resetMode: true });
    hold();
    await hop(s, s.inst, true);
  }
  async function hop(s, id, again) {
    const warn = (m) => { if (Date.now() - hopWarnAt >= 60000) { hopWarnAt = Date.now(); log(`⚠️ cube fast run: ${m} — still trying every beat`, 'warn'); } };
    if (!(await cubeSeq(cubeKeep).catch(() => false))) { warn(`Cube Suite would not tell what it is set to, so it was not started on #${id}`); return; }   // it must answer before it is switched on
    const r = await cubeSeq(() => cube('cube.fastrun.start', { instanceId: id }));
    if (!r.ok) { warn(`Cube Suite would not start on #${id} (${r.message || 'no answer'})`); return; }
    goneAt = Date.now(); goneN = 0; blindAt = 0;
    put({ ...s, phase: 'run', sus: '', owe: null, inst: id, at: Date.now(), warned: false, known: Math.max(s.known || 0, Number(id) || 0) });
    cubeSync();
    log(again ? `⏰ cube fast run: back on Cube #${id} — Fast Run commanded again` : `⏰ cube fast run: new Cube #${id} — Fast Run commanded`, 'ok');
  }

  async function tick() {
    syncPve();
    { const s0 = st.get(); if (s0 && s0.owe && !driving(s0)) await settle(); }          // a hand-back Cube Suite refused is retried every beat
    if (cubeFail || (!cubeWants() && ((stateStore.get() || {}).cubePrev || cubeLeftOn()))) cubeSync();    // same for the switches (and a Start that could not reach Cube Suite); a background switch left on without the Automator driving is switched off here, started or not
    if (!Run.wanted()) { release(); const s0 = st.get(); if (s0 && s0.phase === 'run' && !s0.sus) await suspend('stop'); return; }   // Start is the master switch (for tasks too): while the Automator is stopped nothing is watched, held, swapped or commanded (a Fast Run that is going is suspended, from any tab)
    const c = cfg.cubeFast; let s = st.get() || fresh(0);
    let slot = c.enabled ? slotNow() : null;
    if (c.enabled && !slot && ((s.phase === 'watch' && s.slot) || ownRun(s))) slot = s.slot;   // switched ON but no server clock yet (a reload, a hiccup): a watch or run that is already going carries on from its own stored slot. Its exits (the window is over, Cube Suite back on Normal, the Cube gone) never needed the clock, so it can neither be cut off nor stay held for ever
    if (!slot) {
      if (c.enabled) { release(); return; }                                              // switched ON, no clock, nothing live to carry on (an old state is wound up once the clock is back)
      if (live(s)) await finish(s, 'switched off — resuming'); else release(); return;   // switched off: stand down
    }
    if (s.slot !== slot) {                                                              // a new week's slot, or you edited the day / time
      if (ownRun(s)) slot = s.slot;                                                     // a Fast Run that is going belongs to its own slot until it ends: editing the schedule must not let the boss engine start under it
      else {                                                                            // forget the last slot (a run that never ended is wound up first: follow pin, background switch)
        if (live(s)) await finish(s, `last week's run${s.inst ? ' (Cube #' + s.inst + ')' : ''} never ended — handing Cube Suite back`, 'warn');
        s = fresh(slot, s.known);
      }
    }
    const now = Date.now(), end = slot + WATCH_MIN * 60000;
    if (s.phase === 'done' || (s.phase === 'idle' && now < slot - c.leadMin * 60000)) { put(s); release(); return; }
    if (s.phase === 'idle' && now > end) { put({ ...s, phase: 'done' }); release(); return; }   // the watch window is over and nothing ran: done for this week. Never a late catch-up: a Fast Run on an ordinary day (Mon-Wed) was the bug
    if (s.phase === 'run' && s.sus) return resumeSus(s);                                // suspended: nothing is held until it is picked up again
    hold();                                                                             // watch / run: nothing else may spend stamina or swap the build
    if (s.phase === 'run') {
      const cs = await cube('cube.status');
      if (!cs.ok) { if (!badAt) badAt = now; if (now - badAt < 90000) return; badAt = 0; return finish(s, 'Cube Suite stopped answering for 90 s — resuming', 'warn'); }   // one failed read (the page navigating) is not the end of a Fast Run
      badAt = 0;
      if (cs.mode !== 'fast') { if (now - s.at < 45000) return; return finish(s, 'Cube Suite is back on Normal — resuming'); }   // right after the command Cube Suite may still be switching: give it 45 s
      if (!cs.running && !s.warned && now - s.at > 3 * 60000) { put({ ...s, warned: true }); log('⚠️ cube fast run: Cube Suite has not reported in for 3 min — is any tab open on this site?', 'warn'); }
      if (now - goneAt >= GONE_EVERY) {                                                 // a Cube can end without being cleared (it ran out of time): Cube Suite then never goes back to Normal. Two fresh reads in a row without it = over
        goneAt = now; const ins = await Dungeons.instances(true);
        if (gotList(ins)) { blindAt = 0; goneN = cubeIds(ins).includes(String(s.inst)) ? 0 : goneN + 1; if (goneN >= 2) return finish(s, `Cube #${s.inst} is no longer open — resuming`, 'warn', { resetMode: true }); }
        else if (!blindAt) blindAt = now;
        else if (now - blindAt >= BLIND_MS) { blindAt = 0; return finish(s, 'the dungeon list has been unreadable for 15 min — resuming (Cube Suite is left as it is)', 'warn'); }
      }
      return;
    }
    if (s.phase === 'watch' && now > end) { await finish(s, 'no new Cube appeared — giving up, resuming', 'warn'); return; }
    const ins = await Dungeons.instances(true);                                         // force: a fresh read of guild_dungeon.php every time
    if (!gotList(ins)) return;                                                          // no fresh list: try again next beat
    if (s.phase === 'idle') {
      // On time (before the slot): everything open now is old. After the slot a person takes the Cube that is newer than the last one they knew; ids only go up.
      // known = the highest id seen / run before (kept across weeks) or sitting in the Clears list. Nothing known yet: everything open is old (safe).
      const ids = cubeIds(ins), seen = Math.max(s.known || 0, top((ins.ended || {}).crucible)), after = now >= slot && seen > 0;
      const base = after ? ids.filter((x) => Number(x) <= seen) : ids, found = after && base.length < ids.length, known = Math.max(seen, top(base));
      if (!(await Core.when('cube.fastrun.start', { timeout: 3000 }))) { put({ ...s, phase: 'done', known }); release(); log('⚠️ cube fast run: Cube Suite is not loaded — nothing to drive, skipping this week', 'warn'); return; }
      const cs = await cube('cube.status'), ft = (cs && cs.fastTargets) || {};
      s = put({ ...s, phase: 'watch', base, known });
      log(`⏰ cube fast run: ${found ? `a new Cube is already open (newer than #${seen}) — taking it` : `watching for the new Cube (${s.base.length ? 'already open, ignored: #' + s.base.join(', #') : 'none open yet'})`} — everything else paused`, 'info');
      if (!(ft.node7MatchNo > 0 || ft.node8MatchNo > 0)) log('⚠️ cube fast run: Cube Suite has no match number set for Node 7 / 8 (Settings → Cube) — Fast Run will have nothing assigned to join', 'warn');
      restoreBuild('cube fast run');
      if (!found) return;                                                               // on time: the next beat looks for the Cube. Late: it is there already, hop now
    }
    const id = cubeIds(ins).filter((x) => !s.base.includes(x)).sort((a, b) => b - a)[0];   // newest id that was not open when we started watching
    if (id) await hop(s, id);
  }
  function onMain() {                                                                    // a reload must not let the engine start before the first beat
    cubeSync();                                                                         // (and a hand-back that was cut short by it is finished)
    const s = st.get(); if (Run.wanted() && live(s) && !s.sus && cfg.cubeFast.enabled && (s.slot === slotNow() || ownRun(s))) { hold(); restoreBuild('cube fast run, after a reload'); }
  }
  function line() {
    const s = st.get(), up = upcoming();
    if (cfg.cubeFast.enabled && !Run.wanted()) return 'Automator is stopped: the scheduled fast run will not start';
    if (s && s.phase === 'run' && s.sus && ownRun(s)) return `Fast Run on Cube #${s.inst} suspended (${s.sus === 'task' ? 'Cube task off' : 'Automator stopped'})`;
    if (live(s) && (s.slot === slotNow() || ownRun(s))) return s.phase === 'watch' ? 'Watching for the new Cube — everything else is paused' : `Fast Run on Cube #${s.inst} — everything else is paused`;
    return up ? `Next run in ${fmtDur(up - Date.now())}` : 'Waiting for the server clock';
  }
  return { tick, onMain, line, suspend, driving: () => driving(st.get()), state: () => st.get() };
})();
/* CUBEFAST-END */
Kernel.register({ id: 'cubefast', name: 'Cube fast run', icon: '⏰', every: () => (CubeFast.state() && (CubeFast.state().phase === 'watch' || CubeFast.state().phase === 'run') ? cfg.cubeFast.pollSec * 1000 : 30000), tick: CubeFast.tick, onMain: CubeFast.onMain });

/* ===================================================================================================================
 * PART 5 — PANEL (one Core.float button + panel)
 *   Overview   what it is doing now: vitals, bosses being farmed, session numbers (collapsible groups)
 *   Bosses     loot scan strip, Waves | Dungeons switch; waves grouped by area (Generals / Ocean / Olympus), one row per wave with its bosses as
 *              bubbles (dungeons: Castle / Shadowbridge by location). Tapping a boss opens its picker under the row (one at a time, no tabs):
 *              Gear / Crystal / Pet dropdowns, damage cap (the number, a track of loot levels to tap, and what the cap gets you), timed cap (dungeon bosses).
 *              ☑ Select: tick bosses (one by one, by wave, by group, All shown, or Farming), choose gear / crystal / pet / cap once, Apply to all of them.
 *              "⧉ Copy loadout to…" in a boss's picker starts that with the boss's own picks filled in.
 *   Settings   potions (stamina + save near EXP cap, HP, mana, auto-loot), fighting switches, request timing
 *   Loot       the graveyard
 *   Activity   log + skip reasons in one place
 * Look: the rounded, gradient look of Boss DMG Automator 3.0.0 (pills, bubbles, underline tabs, big Start / Stop) at a smaller size, on Core's
 * palette. Core's own classes (core-btn ...) where they fit, ma-* for the rest. The modal frame is tightened for this panel only.
 * Forms are never redrawn while you are typing in them.
 * ================================================================================================================ */
const Panel = (() => {
  const { h, btn } = Core.ui;
  const TABS = [['home', 'Overview', '🏠'], ['tasks', 'Tasks', '✅'], ['bosses', 'Bosses', '👹'], ['loot', 'Loot', '🪦'], ['settings', 'Settings', '⚙️'], ['activity', 'Activity', '📜']];
  const DIRTY_TAB = { status: 'home', tasks: 'tasks', log: 'activity', diag: 'activity', loot: 'loot', relics: 'bosses', origin: 'bosses' };   // 'scan' repaints only the strip
  const uiStore = Core.store(ID + '-ui', { def: { tab: 'home', open: {}, filter: '', bsec: 'waves' } });
  const ui = Object.assign({ tab: 'home', open: {}, filter: '', bsec: 'waves' }, uiStore.get() || {}); if (!ui.open || typeof ui.open !== 'object') ui.open = {};
  const saveUi = () => uiStore.set(ui);
  if (ui.tab === 'supplies') ui.tab = 'settings';                  // the Supplies tab is part of Settings now
  let root = null, tab = TABS.some((t) => t[0] === ui.tab) ? ui.tab : 'home', shown = false, drawT = 0;
  const phaseSel = {};                                              // boss entry -> which phase the boss page is on
  /* Select mode (Bosses tab): tap bosses to tick them, pick gear / crystal / pet / cap once, apply to all. Not saved: it is a one-off action. */
  const BK = { on: false, sel: new Set(), ph: null, pick: {}, cap: '', n: 3e9, msg: '', from: '' };
  const isOpen = (key, dflt) => (ui.open[key] != null ? !!ui.open[key] : !!dflt);

  (function css() {
    const old = document.getElementById('ma-css'); if (old) old.remove();
    const s = document.createElement('style'); s.id = 'ma-css';
    s.textContent = `
/* frame: Core's modal card, tightened for this panel only (less padding, smaller title, footer flush with the bottom edge) */
.core-modal-card:has(.ma-root){padding:12px 14px 0;border-radius:24px}
.core-modal-card:has(.ma-root) .core-modal-head{margin-bottom:6px}
.core-modal-card:has(.ma-root) .core-modal-title{font-size:16px;font-weight:800}
.ma-root,.ma-ffa-pop{--cu-done:#62b6a9;--cu-miss:#b1464c;--cu-late:#d5b76d;--cu-live:#72a6f2;--cu-todo:#2b3760;--cu-done-t:#8cd4c8;--cu-miss-t:#f4b0af;--cu-late-t:#d8c28c;--cu-live-t:#a6c6f5}
.ma-root{display:flex;flex-direction:column;font:12.5px/1.35 Arial,sans-serif;color:#eef3ff}
.ma-root *{box-sizing:border-box}
.ma-root button{font-family:inherit}
.ma-root .core-btn{padding:6px 12px;font-size:12px;border-radius:12px}
/* tabs: underline, the active one tinted (3.0.0) */
.ma-tabs{display:flex;gap:2px;margin:0 0 9px;border-bottom:1px solid rgba(255,255,255,.08);overflow-x:auto;scrollbar-width:none}
.ma-tabs::-webkit-scrollbar{display:none}
.ma-tab{flex:1 0 auto;background:none;border:none;border-bottom:2px solid transparent;margin-bottom:-1px;color:#9caad0;font:700 11.5px Arial,sans-serif;padding:7px 8px;border-radius:10px 10px 0 0;cursor:pointer;white-space:nowrap;transition:.15s ease}
.ma-tab:hover{color:#cfd8f7}.ma-tab.on{color:#6ea8ff;border-bottom-color:#6ea8ff;background:rgba(110,168,255,.08)}
.ma-body{min-height:200px;padding-bottom:6px}
/* cards */
.ma-card{background:#11192d;border:1px solid rgba(255,255,255,.06);border-radius:16px;padding:9px 12px;margin-bottom:7px}
.ma-card.off{background:#0f1628}
.ma-card-h{display:flex;align-items:center;gap:9px}
.ma-card-t{flex:1;min-width:0}.ma-card-t b{display:block;font-size:12.5px;color:#fff}.ma-card-t small{display:block;color:#8b97bd;font-size:11px;line-height:1.3}
.ma-card-b{margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.06)}
.ma-ico{flex:0 0 auto;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;background:#1a2440;border:1px solid rgba(255,255,255,.07);border-radius:10px}
.ma-cap{color:#6e7a9c;font:800 9.5px Arial,sans-serif;text-transform:uppercase;letter-spacing:.07em;margin:10px 4px 4px}
.ma-note{color:#8b97bd;font-size:11px;line-height:1.4;margin:4px 3px}
.ma-trow{display:flex;align-items:center;gap:8px}.ma-trow .ma-note{flex:1;min-width:0;margin:2px 3px}.ma-trow .core-btn{flex:0 0 auto;padding:5px 12px;font-size:11.5px}
.ma-empty{padding:14px 12px;text-align:center;color:#8b97bd;background:rgba(255,255,255,.02);border:1px dashed rgba(255,255,255,.1);border-radius:16px;font-size:12px;line-height:1.4}
.ma-empty .core-btn{margin-top:8px}
.ma-alert{margin-bottom:7px;padding:7px 11px;border-radius:14px;font-size:11.5px;line-height:1.4;background:rgba(255,107,122,.08);border:1px solid rgba(255,107,122,.28);color:#ff9aa6}
.ma-alert.info{background:rgba(110,168,255,.08);border-color:rgba(110,168,255,.25);color:#b9d2ff}
.ma-alert .core-btn{margin-top:6px;padding:5px 10px;font-size:11.5px}
/* switch */
.ma-sw{position:relative;display:inline-block;width:32px;height:18px;flex:0 0 auto;cursor:pointer}
.ma-sw input{opacity:0;width:0;height:0;position:absolute}
.ma-sl{position:absolute;inset:0;background:#2b3552;border-radius:18px;transition:.15s}
.ma-sl::before{content:'';position:absolute;width:12px;height:12px;left:3px;top:3px;background:#dfe6ff;border-radius:50%;transition:.15s}
.ma-sw input:checked+.ma-sl{background:linear-gradient(135deg,#3657a7,#4b6dd0)}.ma-sw input:checked+.ma-sl::before{transform:translateX(14px);background:#fff}
.ma-sw input:focus-visible+.ma-sl{box-shadow:0 0 0 2px rgba(110,168,255,.55)}
.ma-sw.sm{width:30px;height:17px}.ma-sw.sm .ma-sl::before{width:11px;height:11px}.ma-sw.sm input:checked+.ma-sl::before{transform:translateX(13px)}
/* segmented + chips: pills */
.ma-seg{display:flex;gap:4px}.ma-seg.full .ma-seg-btn{flex:1}
.ma-seg-btn{background:#0d1322;border:1px solid #27324f;color:#aeb9dc;font:700 11.5px Arial,sans-serif;padding:5px 11px;border-radius:999px;cursor:pointer;transition:.15s;white-space:nowrap}
.ma-seg-btn:disabled{opacity:.45;cursor:not-allowed}.ma-seg-btn:hover{border-color:#3b4a73}.ma-seg-btn.on{background:rgba(75,115,224,.2);border-color:#6ea8ff;color:#d6e5ff}
.ma-chips{display:flex;gap:4px;flex-wrap:wrap}
.ma-chip{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#0d1322;border:1px solid #27324f;color:#9caad0;font:700 11.5px Arial,sans-serif;padding:5px 11px;border-radius:999px;cursor:pointer;transition:.15s}
.ma-chip:hover{border-color:#3b4a73;color:#cfd8f7}.ma-chip.on{background:rgba(75,115,224,.2);border-color:#6ea8ff;color:#d6e5ff}
.ma-chip i{font-style:normal;margin-left:5px;opacity:.7}
.ma-mp-sel{display:flex;align-items:center;gap:10px;background:#0d1322;border:1px solid #27324f;border-radius:12px;padding:8px 10px}.ma-mp-sel .t{min-width:0;flex:1}
.ma-mp-sel b{display:block;font:700 13px Arial,sans-serif;color:#e4ebff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ma-mp-sel small{color:#8fa0cf;font:11.5px Arial,sans-serif}
.ma-mp-h{margin:10px 0 5px;font:800 10.5px Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#7f8fba}
.ma-mc-g{display:flex;flex-wrap:wrap;gap:6px}.ma-mc{display:inline-flex;align-items:center;gap:6px;background:#0d1322;border:1px solid #27324f;border-radius:999px;padding:5px 11px;color:#aab7dc;font:600 12px Arial,sans-serif;text-transform:capitalize;cursor:pointer}.ma-mc:hover{border-color:#3b4a73;color:#d6e0ff}.ma-mc.on{background:rgba(75,115,224,.22);border-color:#6ea8ff;color:#e4ecff}.ma-mc.bad{opacity:.45}.ma-mc em{font:800 10px Arial,sans-serif;font-style:normal;background:#2a7a4b;color:#fff;border-radius:999px;padding:1px 6px}
/* inputs */
.ma-in{box-sizing:border-box;width:92px;background:#101a33;border:1px solid rgba(255,255,255,.12);color:#eef3ff;border-radius:10px;padding:5px 9px;font:12.5px Arial,sans-serif;transition:.15s}
.ma-in:focus{outline:none;border-color:#6ea8ff;box-shadow:0 0 0 2px rgba(110,168,255,.18)}
select.ma-in{width:auto;max-width:100%;cursor:pointer;padding-right:4px}
.ma-num{display:inline-flex;align-items:center;gap:5px}.ma-num i{font-style:normal;color:#6e7a9c;font-size:11px;line-height:1}
.ma-in.flash{animation:ma-flash .9s ease-out}
@keyframes ma-flash{0%{background:rgba(110,168,255,.55);border-color:#6ea8ff}100%{background:#0d1322}}
.ma-search{box-sizing:border-box;flex:1;min-width:0;background:#101a33;border:1px solid rgba(255,255,255,.12);color:#eef3ff;border-radius:12px;padding:6px 11px;font:12.5px Arial,sans-serif}
.ma-search:focus{outline:none;border-color:#6ea8ff}
/* label + control rows */
.ma-set{display:flex;align-items:center;gap:10px;padding:5px 0}
.ma-set+.ma-set{border-top:1px solid rgba(255,255,255,.05)}
.ma-set.sub{margin:0 0 3px 6px;padding:0 0 0 10px;gap:8px;border-top:0;border-left:2px solid rgba(110,168,255,.25)}
.ma-set.sub .ma-set-t b{display:inline;font:400 11.5px Arial,sans-serif;color:#aeb9dc}.ma-set.sub .ma-set-t small{display:inline;margin-left:6px;font-size:10.5px;color:#6e7a9c}
.ma-set.sub .ma-in{padding:3px 7px;font-size:12px;border-radius:8px}
.ma-about{margin:10px 3px 2px;text-align:center;opacity:.8}
.ma-grp{padding:1px 12px}.ma-sr-w+.ma-sr-w{border-top:1px solid rgba(255,255,255,.05)}
.ma-sr{display:flex;align-items:center;gap:10px;padding:8px 0}
.ma-sr-o{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:end;gap:10px 12px;margin:0 0 10px 38px;padding:10px 12px 11px;background:#0d1322;border:1px solid rgba(255,255,255,.05);border-top-color:rgba(0,0,0,.4);border-radius:12px;box-shadow:inset 0 1px 3px rgba(0,0,0,.38)}
.ma-opt{display:flex;flex-direction:column;align-items:stretch;gap:5px;min-width:0}
.ma-opt>.ma-opt-l{color:#7f8bb1;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-opt.row{flex-direction:row;flex-wrap:wrap;align-items:center;gap:2px 10px}.ma-opt.row>.ma-opt-l{flex:1;color:#c3cdef;font-size:12px;font-weight:600;letter-spacing:0;text-transform:none}.ma-opt.row>small{flex-basis:100%}
.ma-opt>small{color:#6e7a9c;font-size:10.5px;line-height:1.2}
.ma-opt .ma-in{width:100%;min-width:0;box-sizing:border-box;height:32px;padding:0 10px;font-size:12.5px;border-radius:9px;background:#0a0f1c;box-shadow:inset 0 1px 3px rgba(0,0,0,.5)}
.ma-opt .ma-in:focus{box-shadow:inset 0 1px 3px rgba(0,0,0,.5),0 0 0 2px rgba(110,168,255,.18)}
.ma-opt .ma-num{position:relative;display:flex;width:100%}.ma-opt .ma-num .ma-in{flex:1 1 auto;width:auto;padding-right:44px}
.ma-opt .ma-num i{position:absolute;right:11px;top:50%;transform:translateY(-50%);pointer-events:none}
.ma-opt .ma-seg{width:100%}.ma-opt .ma-seg-btn{padding:5px 9px;font-size:11px}
.ma-opt-l small{margin-left:6px;color:#6e7a9c;font-size:10px;font-weight:400;letter-spacing:0;text-transform:none}
.ma-opt.wide{grid-column:1/-1}
/* timing: the labels may wrap, the fields stay level */
.ma-sr-o.tm{margin:0 0 2px}.ma-sr-o.tm .ma-opt-l{white-space:normal;line-height:1.25}.ma-sr-o.tm .ma-opt-l small{display:block;margin:1px 0 0}
.ma-sr-o.tm>.ma-opt:last-child:nth-child(odd){grid-column:1/-1}
@media (max-width:420px){.ma-sr-o:not(.tm){grid-template-columns:minmax(0,1fr);margin-left:0}}
/* loot: one header (title + status line, rescan icon, Loot now), one auto-loot line under it */
.ma-lh{padding:9px 12px;margin-bottom:7px}
.ma-lh-r{display:grid;grid-template-columns:minmax(0,1fr) 28px auto;gap:8px;align-items:center}
.ma-lh-t{min-width:0}.ma-lh-t b{display:block;font:700 13px/1.3 Arial,sans-serif}.ma-lh-t small{display:block;color:#7c88ad;font-size:11px;line-height:1.35}
.ma-lh .core-btn{height:28px;padding:0 14px;font-size:11.5px;box-sizing:border-box}
.ma-lh-l{display:flex;align-items:center;gap:6px;margin-top:8px;padding-top:7px;border-top:1px solid rgba(255,255,255,.06);font-size:11px;color:#8b97bd}
.ma-lh-l>.ma-lh-s{flex:1;min-width:0}.ma-lh-d{color:#6e7a9c}.ma-lh-d.on{color:#4fd1a1}
.ma-tag{display:inline-block;margin-left:7px;padding:0 7px;height:16px;line-height:15px;border-radius:999px;border:1px solid rgba(98,182,169,.4);background:rgba(98,182,169,.12);color:#8cd4c8;font-size:10.5px;vertical-align:middle;white-space:nowrap}
.ma-card.off .ma-ico{opacity:.55}.ma-card.off .ma-card-t b{color:#aeb9dc}
.ma-card-b .ma-set{padding:6px 0}.ma-card-b .ma-fld{margin:2px 0 4px}
.ma-set-t{flex:1;min-width:0}.ma-set-t b{display:block;font:600 12.5px Arial,sans-serif;color:#e8edff}.ma-set-t small{display:block;color:#8b97bd;font-size:11px;line-height:1.3}
.ma-fld{margin:7px 0}.ma-fld>label,.ma-fld>.ma-lbl{display:flex;align-items:baseline;gap:8px;color:#c4cdeb;font:700 11.5px Arial,sans-serif;margin-bottom:4px}.ma-fld>label small,.ma-lbl small{font-weight:400;color:#6e7a9c;font-size:11px}
.ma-two{display:grid;grid-template-columns:1fr 1fr;gap:8px}
/* folds */
/* Folds follow the approved mockup's .cat / .ch: bold title on the left, the one-line summary right-aligned, the chevron (▾ shut, ▴ open) at the far right. */
.ma-fold{margin-bottom:5px;border:1px solid rgba(255,255,255,.07);border-radius:10px;background:#11192d;overflow:hidden}
.ma-fold.ac{border-color:#6ea8ff}
.ma-fold-h{display:flex;align-items:center;gap:8px;padding:7px 10px;cursor:pointer;user-select:none}
.ma-fold-h:hover{background:rgba(255,255,255,.025)}
.ma-fold-h>:not(.ma-fold-t):not(.ma-fch){flex:0 0 auto}
.ma-fch{flex:0 0 auto;color:#8b97bd;font-size:12px;line-height:1;transition:.15s;width:12px;text-align:center}.ma-fold.open>.ma-fold-h>.ma-fch{transform:rotate(180deg)}
.ma-fold-t{flex:1;min-width:0;font:800 12.5px Arial,sans-serif;color:#eef3ff;display:flex;align-items:center;gap:7px}
.ma-fold-t small{flex:1;min-width:0;margin-left:auto;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 12px Arial,sans-serif;color:#8b97bd}
.ma-fold-b{padding:2px 10px 8px}
.ma-link{background:none;border:none;color:#7fa6ff;font:700 11px Arial,sans-serif;cursor:pointer;padding:2px 5px;border-radius:8px}.ma-link:hover{color:#b5ccff;background:rgba(127,166,255,.1)}
.ma-pill{display:inline-flex;align-items:center;font:800 9.5px Arial,sans-serif;letter-spacing:.03em;text-transform:uppercase;padding:2px 8px;border-radius:999px;border:1px solid rgba(255,255,255,.12);color:#9caad0;background:rgba(255,255,255,.05);white-space:nowrap}
.ma-pill.ok{color:#8ee6a8;border-color:rgba(46,204,113,.35);background:rgba(46,204,113,.12)}.ma-pill.warn{color:#ffd978;border-color:rgba(227,179,65,.35);background:rgba(227,179,65,.1)}
.ma-pill.err{color:#ff9aa6;border-color:rgba(255,107,122,.35);background:rgba(255,107,122,.1)}.ma-pill.cap{color:#8fb7a0;border-color:rgba(143,183,160,.3)}.ma-pill.blue{color:#9fc1ff;border-color:rgba(110,168,255,.35);background:rgba(110,168,255,.12)}
/* loot scan strip (top of Bosses) */
.ma-scan{display:flex;align-items:center;gap:9px;padding:8px 10px;margin-bottom:7px;border-radius:16px;background:linear-gradient(135deg,#17233f,#11192d);border:1px solid rgba(110,168,255,.2)}
.ma-scan-t{flex:1;min-width:0}.ma-scan-t b{display:block;font:800 12px Arial,sans-serif;color:#fff}.ma-scan-t small{display:block;color:#9aa7cf;font-size:11px;line-height:1.35}
.ma-scan .ma-bar{margin-top:5px;height:5px}
.ma-scan-b{display:flex;gap:5px;flex:0 0 auto}.ma-scan-b .core-btn{padding:6px 11px}
.ma-scan-n{margin:-3px 4px 7px;padding:6px 10px;border-radius:12px;background:rgba(227,179,65,.07);border:1px solid rgba(227,179,65,.2);color:#ffd978;font-size:11px;line-height:1.45}
.ma-scan-n div+div{margin-top:2px}
/* Waves | Dungeons */
.ma-sec{display:flex;gap:6px;margin:0 0 7px}
.ma-sec button{flex:1;display:flex;align-items:center;justify-content:center;gap:7px;background:#0d1322;border:1px solid #27324f;color:#9caad0;font:800 12px Arial,sans-serif;padding:7px 10px;border-radius:14px;cursor:pointer;transition:.15s}
.ma-sec button:hover{border-color:#3b4a73;color:#cfd8f7}
.ma-sec button.on{background:rgba(110,168,255,.12);border-color:#6ea8ff;color:#d6e5ff}
.ma-sec button i{font-style:normal;font-size:10px;padding:1px 8px;border-radius:99px;background:rgba(255,255,255,.07);color:#9caad0}
.ma-sec button.on i{background:rgba(110,168,255,.28);color:#fff}
.ma-tool{display:flex;gap:6px;margin:0 0 7px}
.ma-tbtn{flex:0 0 auto;background:#0d1322;border:1px solid rgba(255,255,255,.12);color:#9caad0;font:700 11.5px Arial,sans-serif;padding:0 11px;border-radius:12px;cursor:pointer;transition:.15s;white-space:nowrap}
.ma-tbtn:hover{border-color:#3b4a73;color:#cfd8f7}.ma-tbtn.on{background:rgba(75,115,224,.2);border-color:#6ea8ff;color:#d6e5ff}
/* a wave = one row: its label + the bosses on it as bubbles (and the editor of an open boss underneath) */
.ma-wv{display:grid;grid-template-columns:64px minmax(0,1fr);gap:6px 8px;align-items:center;padding:5px 0}
.ma-wv+.ma-wv{border-top:1px solid rgba(255,255,255,.05)}
.ma-wv-l{align-self:stretch;display:flex;flex-direction:column;justify-content:center;padding:0 4px;border-radius:12px;cursor:pointer;min-width:0}
.ma-wv-l:hover{background:rgba(255,255,255,.04)}
.ma-wv-l b{font:800 13px Arial,sans-serif;color:#cfd8f7}.ma-wv-l small{font-size:10.5px;color:#7c88ad;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-wv-l.on b{color:#8fb7ff}
.ma-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;min-width:0}
.ma-grid.solo{padding:4px 0 0}
.ma-bb{position:relative;display:flex;align-items:center;gap:8px;min-width:0;padding:6px 9px 6px 7px;border-radius:14px;background:#0f1628;border:1px solid rgba(255,255,255,.06);cursor:pointer;transition:.15s}
.ma-bb:hover{background:#141d38}.ma-bb.old .ma-bb-n small{opacity:.6}.ma-bb.old .ma-av-wrap{opacity:.7}
.ma-bb.pk{cursor:pointer}.ma-bb.ro{cursor:default}.ma-bb.ro:hover{background:#0f1628}.ma-bb.ro.on:hover{background:rgba(75,115,224,.11)}
.ma-bb.on{background:rgba(75,115,224,.11);border-color:rgba(110,168,255,.38)}
.ma-bb.open{border-color:#6ea8ff;box-shadow:0 0 0 2px rgba(110,168,255,.16)}
.ma-bb-n{flex:1;min-width:0}
.ma-bb-n b{display:block;font:700 12px/1.25 Arial,sans-serif;color:#eef3ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ma-bb-n b.ph{display:flex;align-items:baseline;gap:5px}.ma-bb-n b.ph .nm{min-width:0;overflow:hidden;text-overflow:ellipsis}.ma-bb-n .ma-phn{flex:0 0 auto;font:600 10px Arial,sans-serif;color:#7c88ad}
.ma-bb-n small{display:block;color:#7c88ad;font-size:10.5px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ma-bb-n small .st-ok{color:#8ee6a8}.ma-bb-n small .st-warn{color:#ffd978}.ma-bb-n small .st-cap{color:#8fb7a0}.ma-bb-n small .st-blue{color:#9fc1ff}.ma-bb-n small .st-err{color:#ff9aa6}
.ma-bb-n small .capv{color:#aeb9dc;font-weight:700}.ma-bb-n small .ma-rl{color:#ffd978;font-weight:800}
/* the editor of an open boss */
.ma-big{display:flex;align-items:center;gap:10px;margin-bottom:7px}.ma-big .ma-in{font:800 17px Arial,sans-serif;padding:7px 10px}.ma-big small{color:#7c88ad;font-size:11px;line-height:1.35}
.ma-ed{grid-column:1/-1;margin:1px 0 3px;padding:9px 11px 10px;background:#16213f;border:1px solid rgba(110,168,255,.34);border-radius:16px}.ma-ed .ma-in,.ma-bulk .ma-in{background:#101a33}
.ma-pm-h{cursor:pointer}.ma-pm-s{color:#9fb0e0;font-size:11px;white-space:nowrap}.ma-pm-c{font-style:normal;color:#8896c8;width:10px;text-align:center}.ma-pm-ed{padding:4px 2px 10px 6px;border-top:1px dashed rgba(255,255,255,.07)}.ma-pmw.open{background:rgba(255,255,255,.025);border-radius:10px}.ma-pms{margin-top:4px}.ma-pm{display:flex;align-items:center;gap:10px;padding:7px 2px;border-top:1px solid rgba(255,255,255,.06)}.ma-pm-n{flex:1;min-width:0;font-size:12px;color:#d6e0ff;overflow-wrap:anywhere}.ma-pm .ma-num{width:104px;flex:0 0 auto}.ma-pm .ma-num .ma-in{width:100%;height:30px;padding:0 10px;font-size:12px;border-radius:9px}
.ma-card.cube{background:linear-gradient(180deg,#152040,#111a33);border-color:rgba(110,168,255,.16);box-shadow:0 6px 16px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.04);padding:11px 13px;margin-bottom:9px}.ma-card.cube.off{background:#0f1628;box-shadow:none}.ma-card.cube .ma-ico{width:32px;height:32px;font-size:16px;background:#1d2b55;border-color:rgba(110,168,255,.22)}.ma-card.cube .ma-card-b{margin-top:10px;padding-top:10px}.ma-card.cube .ma-sr-o.tm{margin:0}.ma-card.cube .ma-seg{flex:0 0 auto;width:auto}
/* 1.15 Tasks: grouped rows. Every control has a fixed size, so nothing stretches. */
.ma-tg{background:#11192d;border:1px solid rgba(255,255,255,.06);border-radius:14px;margin:0 0 7px;overflow:hidden}
.ma-tw+.ma-tw{border-top:1px solid rgba(255,255,255,.06)}.ma-tw.off .ma-ico{opacity:.55}.ma-tw.off .ma-tt b{color:#aeb9dc}
.ma-tr{display:grid;grid-template-columns:28px minmax(0,1fr) 28px 22px 32px;gap:8px;align-items:center;box-sizing:border-box;min-height:46px;padding:8px 12px}
.ma-tt{min-width:0}.ma-tt b{display:block;font:700 12.5px/1.3 Arial,sans-serif;color:#fff}
.ma-tt small{display:block;color:#8b97bd;font:11px/1.35 Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-tslot{display:block;width:28px;height:28px}
.ma-ib{box-sizing:border-box;flex:0 0 auto;width:28px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:9px;border:1px solid rgba(255,255,255,.12);background:transparent;color:#9caad0;font:14px/1 Arial,sans-serif;cursor:pointer;transition:.15s}
.ma-ib:hover{border-color:#3b4a73;color:#cfd8f7}.ma-ib.sm{width:22px;height:22px;border:0;font-size:16px}
.ma-cvb{box-sizing:border-box;width:22px;height:28px;padding:0;border:0;background:none;color:#7f8bb1;font:11px/1 Arial,sans-serif;cursor:pointer}.ma-cvb:hover{color:#cfd8f7}
.ma-tx{padding:0 12px 10px}
.ma-cd{color:#6e7a9c}.ma-cd.on{color:var(--cu-done)}
.ma-xsel{text-overflow:ellipsis}
/* the Cube card: two panels on one five-row grid, so their rows line up */
.ma-cv2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:start}
@media (max-width:480px){.ma-cv2{grid-template-columns:minmax(0,1fr)}}
.ma-cp{box-sizing:border-box;min-width:0;background:linear-gradient(180deg,#1a2442,#141d38);border:1px solid rgba(120,160,255,.15);box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 2px 6px rgba(0,0,0,.28);border-radius:12px;padding:6px 9px;display:grid;grid-template-rows:18px 14px 16px auto 14px;row-gap:3px;align-items:center}
.ma-cph{display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0;font:11px Arial,sans-serif;color:#8b97bd;white-space:nowrap}.ma-cph b{font:700 12px Arial,sans-serif;color:#e8edff}
.ma-cph>span{display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden}
.ma-cpl{margin:0;font:11px/1.2 Arial,sans-serif;color:#8b97bd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-cdot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--cu-done);flex:0 0 auto}
.ma-cpills{display:flex;flex-wrap:wrap;gap:3px 5px;min-width:0}.ma-cpills .ma-pill{flex:0 0 auto;font-size:8.5px;font-weight:700;padding:1px 6px}.ma-cpills .ma-pill.blue{color:var(--cu-live-t);border-color:rgba(114,166,242,.28);background:rgba(114,166,242,.09)}.ma-cpills .ma-pill.warn{color:var(--cu-late-t);border-color:rgba(213,183,109,.28);background:rgba(213,183,109,.09)}.ma-cpills .ma-pill.ok{color:var(--cu-done-t);border-color:rgba(98,182,169,.3);background:rgba(98,182,169,.1)}.ma-cpills .ma-pill.cap{color:#8b97bd;border-color:rgba(255,255,255,.1)}
.ma-sb{display:flex;gap:3px;min-width:0}.ma-sb i{display:block;flex:1;height:6px;border-radius:2px;background:#2b3760;box-shadow:inset 0 1px 1px rgba(0,0,0,.35)}.ma-sb i.f,.ma-sb i.m,.ma-sb i.n,.ma-sb i.o{box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 0 0 1px rgba(0,0,0,.12)}.ma-sb.big i{height:6px}.ma-sb.mt{gap:2px}
.ma-sb.sa4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}.ma-sb.sa4 i{flex:none;height:7px}.ma-sb.ga{gap:6px}.ma-sb .g{display:flex;gap:2px;min-width:0}.ma-sb .g i{flex:1}
.ma-sb i.f{background:var(--cu-done)}.ma-sb i.m{background:var(--cu-miss)}.ma-sb i.n{background:var(--cu-live)}.ma-sb i.o{background:var(--cu-late)}
.ma-cnr{display:grid;grid-template-columns:28px minmax(0,1fr) 12px 28px;gap:5px;align-items:center;font:11px Arial,sans-serif;color:#8b97bd}
.ma-cnr b{font-weight:700;color:#cfd8f7}.ma-cnr em{font-style:normal;color:var(--cu-miss-t);font-size:10.5px;text-align:center}.ma-cnr>span{text-align:right}.ma-cnr .lk{grid-column:2;text-align:left;color:#6e7a9c}
.ma-clg{display:flex;flex-wrap:wrap;gap:4px 12px;margin:7px 2px 0;font:10.5px Arial,sans-serif;color:#8b97bd}.ma-clg span{display:flex;align-items:center;gap:5px}.ma-clg i{display:block;width:10px;height:8px;border-radius:2px}
.ma-cf{display:grid;grid-template-columns:1.25fr 1.15fr .8fr .8fr auto;gap:8px;align-items:end;margin-top:9px}
@media (max-width:440px){.ma-cf{grid-template-columns:repeat(3,minmax(0,1fr))}}
.ma-cf .ma-opt{min-width:0}.ma-cf .ma-opt .ma-in{height:28px;font-size:12px;background:linear-gradient(180deg,#0d152c,#121b37);border:1px solid rgba(120,160,255,.2);box-shadow:inset 0 1px 3px rgba(0,0,0,.45),0 1px 0 rgba(255,255,255,.04)}.ma-cf .ma-opt .ma-in:hover{border-color:rgba(120,160,255,.36)}.ma-cf .ma-opt .ma-in:focus{border-color:#6ea8ff;box-shadow:inset 0 1px 3px rgba(0,0,0,.45),0 0 0 3px rgba(110,168,255,.2)}.ma-cf .ma-opt>.ma-sw{width:30px;height:17px;margin:5px 0 6px}.ma-cf .ma-num .ma-in{padding:0 8px}
.ma-ffa{display:inline;height:auto;padding:0;border:0;background:none;color:#7fa6ff;font:700 11.5px Arial,sans-serif;cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px}.ma-ffa:hover{color:#b5ccff}
.ma-ffa-pop{position:fixed;z-index:2147483000;box-sizing:border-box;width:300px;background:#16213f;border:1px solid rgba(110,168,255,.34);border-radius:12px;padding:10px;font:12px Arial,sans-serif;color:#cfd8f7;box-shadow:0 10px 28px rgba(0,0,0,.45)}
.ma-ffa-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font:700 13px Arial,sans-serif;color:#fff}
.ma-ffa-tl{position:relative;padding-left:30px}.ma-ffa-rail{position:absolute;left:11px;top:13px;bottom:13px;width:2px;background:#27324f}
.ma-ffa-fill{position:absolute;left:11px;top:13px;width:2px;background:#4b73e0}.ma-ffa-mk{position:absolute;left:6px;width:12px;height:12px;border-radius:50%;background:#4b73e0}
.ma-ftr{position:relative;display:grid;grid-template-columns:62px 1fr auto;gap:8px;align-items:center;min-height:26px;font-size:12px;color:#8b97bd}
.ma-ftr::before{content:'';position:absolute;left:-22px;top:9px;width:8px;height:8px;border-radius:50%;background:#3b4a73}
.ma-ftr.d::before{background:var(--cu-done)}.ma-ftr.m::before{background:var(--cu-miss)}.ma-ftr.n::before{background:var(--cu-live)}.ma-ftr.o::before{background:var(--cu-late)}.ma-ftr.e{opacity:.65}
.ma-ftr .tm{color:#fff}.ma-ftr .sx{font-size:10px;text-transform:uppercase;letter-spacing:.04em}.ma-ftr.m .sx{color:var(--cu-miss-t)}.ma-ftr.n .sx{color:var(--cu-live-t)}.ma-ftr.d .sx{color:var(--cu-done-t)}.ma-ftr.o .sx{color:var(--cu-late-t)}
.ma-ffa-n{margin:8px 0 0;font:11px/1.4 Arial,sans-serif;color:#8b97bd}
/* Overview: read-only Cube strip */
.ma-ovc{margin:8px 0 0;padding:8px 12px;border-radius:14px;background:linear-gradient(180deg,#16203c,#121a32);border:1px solid rgba(120,160,255,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 2px 6px rgba(0,0,0,.25);cursor:pointer}.ma-ovc:hover{border-color:rgba(110,168,255,.3)}
.ma-ovc-h{display:grid;grid-template-columns:28px minmax(0,1fr) 14px;gap:8px;align-items:center}.ma-ovc-c{color:#7f8bb1;font:16px/1 Arial,sans-serif;text-align:center}
.ma-ovc-s{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px;margin-top:7px;padding-top:7px;border-top:1px solid rgba(255,255,255,.06)}
@media (max-width:480px){.ma-ovc-s{grid-template-columns:minmax(0,1fr)}}
.ma-ovi{display:grid;grid-template-columns:22px minmax(0,1fr);gap:3px 6px;align-items:center;font:10.5px Arial,sans-serif;color:#8b97bd}.ma-ovi small{grid-column:2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:10.5px}
.ma-ovi .ma-sb{gap:2px}.ma-ovi .ma-sb i{height:6px}.ma-ovi .ma-sb.ga{gap:6px}
/* Loot toolbar */
.ma-lh{box-sizing:border-box;margin:0 0 7px;padding:9px 12px;border-radius:14px;background:#11192d;border:1px solid rgba(255,255,255,.06)}
.ma-lh-r{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;align-items:center}
.ma-lb{box-sizing:border-box;flex:0 0 auto;height:28px;padding:0 12px;border-radius:9px;border:1px solid #6ea8ff;background:rgba(75,115,224,.28);color:#fff;font:700 11.5px Arial,sans-serif;cursor:pointer;white-space:nowrap}.ma-lb:hover{background:rgba(75,115,224,.42)}
.ma-lh-n{display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px;margin-top:7px;padding-top:7px;border-top:1px solid rgba(255,255,255,.06);font:11px/1.4 Arial,sans-serif;color:#8b97bd}
.ma-lh-n .ma-link{padding:0 2px;font-size:11px}
.ma-cinfo{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:3px 3px 5px}.ma-cinfo>b{flex:0 0 32px;font:800 10.5px Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#7c88ad}
.ma-ed-f{display:flex;gap:10px;margin:6px 0 8px}.ma-ed-f>.ma-opt{flex:1 1 0;gap:4px}.ma-ed-f .ma-opt-l{font-size:11px;font-weight:600;letter-spacing:0;text-transform:none;color:#c3cdef}.ma-ed-f .ma-in{height:30px;font-size:12px}
.ma-prof{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 8px}.ma-prof .ma-note{flex:1 1 100%}.ma-ed-n{margin:-2px 1px 8px;min-height:15px;color:#7c88ad}.ma-pvg{grid-column:1/-1;padding:8px 10px 3px;background:#0d1322;border:1px solid rgba(255,255,255,.06);border-radius:14px}.ma-pvg-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:6px}.ma-pvg-h b{font:800 11px Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#cfd8f7}.ma-pvg-h small{font-size:10.5px;color:#7c88ad}.ma-pvg .ma-ed-f{margin:0 0 8px}.ma-pvg .ma-ed-n{margin:-3px 1px 8px}.ma-ed-c{display:flex;justify-content:space-between;gap:8px;padding:2px 2px 2px;color:#7c88ad;font-size:10.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.ma-pm>.ma-in{flex:0 1 150px;min-width:0;height:27px;font-size:11.5px}.ma-ed .ma-pm{padding:4px 2px;gap:9px}.ma-ed .ma-pm:first-child{border-top:0}.ma-ed .ma-pm .ma-num .ma-in{height:27px;font-size:12px}
.ma-ed-h{display:flex;align-items:center;gap:8px;margin-bottom:4px}.ma-ed-t{flex:1;min-width:0;display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap}.ma-ed-t b{font:800 13px Arial,sans-serif;color:#fff;overflow-wrap:anywhere}
.ma-ed-t small{display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:#7c88ad;font-size:10.5px}
.ma-in.off,.ma-in:disabled{opacity:.45;cursor:not-allowed}   /* Auto is choosing: plain greyed-out disabled, same look as any disabled control */
.ma-origin{margin:9px 0 0;padding:9px 11px;border-radius:14px;background:linear-gradient(180deg,#1c2a52,#162241);border:1px solid rgba(255,255,255,.08)}
.ma-origin-r{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}.ma-origin-t{flex:1;min-width:150px}.ma-origin-b{display:flex;align-items:center;gap:6px;flex:0 0 auto}.ma-origin-b .core-btn{padding:6px 14px;font-size:12px}
.ma-origin-t b{display:block;font:800 12px Arial,sans-serif;color:#fff}.ma-origin-t small{display:block;color:#8b97bd;font-size:10.5px;margin-top:2px;line-height:1.35}
.ma-ld{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:6px;margin:2px 0 2px}
.ma-ld label{display:block;font:800 9.5px Arial,sans-serif;color:#6e7a9c;text-transform:uppercase;letter-spacing:.06em;margin:0 3px 3px}
.ma-ld select{width:100%;text-overflow:ellipsis}
.ma-capbar{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-bottom:9px}.ma-capbar .ma-in{font:800 14px Arial,sans-serif;padding:5px 9px}
.ma-capmeta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;flex:1;min-width:120px}.ma-capmeta small{color:#6e7a9c;font-size:10.5px}
.ma-pill.xp{color:#d9c4ff;border-color:rgba(160,122,216,.4);background:rgba(160,122,216,.12)}
.ma-segs{display:inline-flex;gap:2px;align-items:center}.ma-segs i{width:9px;height:5px;border-radius:2px;background:#27324f}.ma-segs i.on{background:#4b73e0}
.ma-lvs{display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:8px}
.ma-lv{position:relative;display:flex;flex-direction:column;gap:9px;padding:13px 9px 9px;background:linear-gradient(180deg,#1c2a52,#162241);border:1px solid rgba(255,255,255,.08);border-radius:14px;cursor:pointer;transition:.15s;overflow:hidden;min-width:0}
.ma-lvh{display:flex;align-items:center;gap:5px;min-height:16px}.ma-lvh b{margin-right:auto}.ma-lvx{color:#d9c4ff;font-size:12px;line-height:1}
.ma-lv::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;background:#2a375f}
.ma-lv:hover{border-color:rgba(159,193,255,.4)}
.ma-lv.got::before{background:linear-gradient(90deg,#3f6be0,#6ea8ff)}
.ma-lv:not(.got){background:#131c36;border-style:dashed;border-color:rgba(255,255,255,.1)}
.ma-lv:not(.got) .ma-lvt{opacity:.5;filter:grayscale(.8)}
.ma-lv.on{background:linear-gradient(180deg,#2a3c72,#1f2f5d);border-color:#6ea8ff;box-shadow:0 0 0 2px rgba(110,168,255,.28),0 6px 16px rgba(20,40,110,.35)}.ma-lv.on::before{background:#b4d0ff}
.ma-lv.on .ma-lvh::after{content:'✓';display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#6ea8ff;color:#0b1430;font:800 10px Arial,sans-serif}
.ma-lv b{font:800 14px Arial,sans-serif;color:#7c89b2;letter-spacing:.01em}.ma-lv.got b{color:#fff}.ma-lv.exp b{color:#d9c4ff}
.ma-timed-bar{display:flex;align-items:center;justify-content:space-between;width:100%;box-sizing:border-box;margin-top:9px;padding:10px 13px;background:#101a33;border:1px solid rgba(255,255,255,.1);border-radius:12px;color:#cfe0ff;font:700 12px Arial,sans-serif;cursor:pointer;text-align:left}.ma-timed-bar:hover{border-color:rgba(159,193,255,.4);background:#14203d}.ma-timed-bar.open{border-color:rgba(110,168,255,.5)}.ma-timed-bar i{font-style:normal;color:#7fa6ff}
.ma-lc{content-visibility:auto;contain-intrinsic-size:auto 56px}
.ma-rgs{display:flex;flex-direction:column}
.ma-rg{position:relative;display:grid;grid-template-columns:16px 52px minmax(0,1fr);align-items:center;gap:6px;padding:7px 8px 7px 6px;border-radius:12px;cursor:pointer;transition:.15s;min-width:0}
.ma-rg::before{content:'';position:absolute;left:13px;top:0;bottom:0;width:2px;background:#27324f}.ma-rg:first-child::before{top:50%}.ma-rg:last-child::before{bottom:50%}.ma-rg.got::before{background:#4b73e0}
.ma-rg-n{position:relative;z-index:1;width:12px;height:12px;margin-left:2px;box-sizing:border-box;border-radius:50%;background:#131c36;border:2px solid #34416b}
.ma-rg.got .ma-rg-n{background:#4b73e0;border-color:#6ea8ff}.ma-rg.on .ma-rg-n{background:#dce9ff;border-color:#6ea8ff;box-shadow:0 0 0 3px rgba(110,168,255,.3)}
.ma-rg:hover{background:rgba(110,168,255,.08)}.ma-rg.on{background:linear-gradient(90deg,rgba(75,115,224,.24),rgba(75,115,224,.05));box-shadow:inset 0 0 0 1px rgba(110,168,255,.45)}
.ma-rg-b{display:flex;flex-direction:column;align-items:flex-start;gap:1px}.ma-rg-v{display:flex;align-items:center;gap:4px}.ma-rg-b b{font:800 14px Arial,sans-serif;color:#7c89b2}.ma-rg.got .ma-rg-b b{color:#fff}.ma-rg.exp .ma-rg-b b{color:#d9c4ff}
.ma-rg-i{display:flex;flex-wrap:wrap;gap:5px 6px;justify-content:flex-start;align-items:center;min-width:0}
.ma-it{display:inline-flex;align-items:center;gap:5px;min-width:0;border-radius:8px;padding-right:7px;background:rgba(110,168,255,.12)}
.ma-rg:not(.got) .ma-it{opacity:.4;filter:grayscale(.8);background:none}
.ma-it.ph{background:rgba(217,196,255,.16);box-shadow:inset 0 0 0 1px rgba(217,196,255,.35)}.ma-rg.lock{cursor:default;opacity:.55}.ma-rg.lock .ma-it{filter:grayscale(.8);background:none}.ma-rg.lock:hover{background:none}.ma-lockh{margin:8px 2px 2px;font:700 11px Arial,sans-serif;color:#9aa6c9}
.ma-it .ma-ti{width:26px;height:26px;aspect-ratio:auto;flex:0 0 26px;border-radius:7px}.ma-rg.got .ma-ti{border-color:rgba(110,168,255,.7)}
.ma-it em{font:700 10.5px Arial,sans-serif;font-style:normal;color:#cfe0ff;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ma-rg .ma-none{justify-self:start;color:#d9c4ff;background:rgba(160,122,216,.14);border:1px solid rgba(160,122,216,.35);border-radius:999px;font:700 10px Arial,sans-serif;padding:3px 8px;letter-spacing:.03em}
.ma-lvt{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;align-content:start}
.ma-ti{aspect-ratio:1;min-width:0;box-sizing:border-box;border-radius:8px;overflow:hidden;border:1px solid #33406a;background:#131c38;display:flex;align-items:center;justify-content:center}.ma-ti.more{font:800 10px Arial,sans-serif;color:#9caad0}
.ma-lv.got .ma-ti{border-color:rgba(110,168,255,.7)}
.ma-ti img{width:100%;height:100%;object-fit:contain;display:block}
.ma-ti-fb{width:100%;height:100%;display:flex;align-items:center;justify-content:center;font:800 9px Arial,sans-serif;color:#fff}
.ma-ti.xp{border-color:#a07ad8;background:#2a2050;color:#e3d3ff;font:800 17px Arial,sans-serif}
.ma-lv .ma-none{align-self:flex-start;color:#d9c4ff;background:rgba(160,122,216,.14);border:1px solid rgba(160,122,216,.35);border-radius:999px;font:700 10px Arial,sans-serif;padding:3px 8px;letter-spacing:.03em}
/* select several bosses: the check on a bubble, and the bar that applies one setup to all of them */
.ma-ck{flex:0 0 auto;width:20px;height:20px;box-sizing:border-box;border-radius:50%;border:2px solid #33406a;display:flex;align-items:center;justify-content:center;font:900 11px Arial,sans-serif;color:#fff}
.ma-bb.pick{background:rgba(75,115,224,.2);border-color:#6ea8ff}.ma-bb.rlw{border-color:#e3b341;box-shadow:0 0 0 1px rgba(227,179,65,.25)}.ma-bb.pick .ma-ck{background:#4b73e0;border-color:#6ea8ff}
.ma-bulk{position:sticky;top:0;z-index:3;margin:0 0 8px;padding:12px 12px 12px;background:#131d38;border:1px solid rgba(110,168,255,.45);border-radius:14px;box-shadow:0 6px 16px rgba(0,0,0,.35)}
.ma-bk-sel{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:6px;margin-top:7px}.ma-bk-sel select{width:100%;text-overflow:ellipsis}
@media (max-height:720px){.ma-bulk{position:static}}
.ma-bk-h{display:flex;align-items:center;gap:2px;flex-wrap:wrap;margin-top:9px}.ma-bk-l{font:800 9.5px Arial,sans-serif;color:#6e7a9c;text-transform:uppercase;letter-spacing:.06em;margin:0 6px 0 3px}
.ma-bulk .ma-card-h .core-btn{padding:5px 12px;font-size:11.5px}
.ma-bk-from{margin:2px 0 0;color:#9fc1ff;font-size:11px}
.ma-bulk .ma-ld{margin-top:9px}.ma-bulk .ma-in.chg{border-color:#6ea8ff}
.ma-bk-cap{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:7px}.ma-bk-cap label{font:800 9.5px Arial,sans-serif;color:#6e7a9c;text-transform:uppercase;letter-spacing:.06em;margin:0 3px}
.ma-bk-go{display:flex;align-items:center;gap:9px;margin-top:8px}.ma-bk-go span{flex:1;min-width:0;font-size:11px;color:#9fb0dc;line-height:1.35}.ma-bk-go .core-btn{padding:7px 16px;font-size:12px}.ma-bk-go .core-btn:disabled{opacity:.4;cursor:default;pointer-events:none}
.ma-what{margin:7px 3px 0;color:#7c88ad;font-size:11px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ma-reset{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:9px;padding-top:6px;border-top:1px solid rgba(255,255,255,.06)}.ma-reset .sp{flex:1}
.ma-link.warn{color:#ff9b9b}.ma-link.warn:hover{color:#ffc4c4;background:rgba(255,120,120,.1)}
.ma-sched{margin-top:8px;padding:7px 10px;background:#101a33;border:1px solid rgba(255,255,255,.06);border-radius:14px}
.ma-sub-h{display:flex;align-items:center;gap:8px;color:#c4cdeb;font:700 11.5px Arial,sans-serif;margin-bottom:4px}.ma-sub-h .sp{flex:1}.ma-sub-h small{font-weight:400;color:#6e7a9c}
.ma-srow{display:grid;grid-template-columns:112px auto minmax(0,1fr) 24px;align-items:center;gap:7px;margin:1px -5px;padding:3px 5px;border-radius:12px}.ma-srow .arrow{color:#53608a}
.ma-srow{position:relative}.ma-srow>*{position:relative;z-index:1}
.ma-srow.now::before{content:'';position:absolute;z-index:0;left:0;top:0;bottom:0;right:36px;border-radius:12px;background:rgba(61,220,151,.09)}.ma-srow.now .arrow{color:#3ddc97}
.ma-srow .ma-num{position:relative;display:flex;width:100%}.ma-srow .ma-num .ma-in{flex:1 1 auto;width:auto;min-width:0}
.ma-srow .ma-num i{position:absolute;right:11px;top:50%;transform:translateY(-50%);pointer-events:none}.ma-srow .ma-num.u .ma-in{padding-right:58px}
.ma-srow .ma-in,.ma-time{height:30px;box-sizing:border-box}
.ma-time{display:flex;align-items:stretch;width:100%;min-width:0;border:1px solid rgba(255,255,255,.12);border-radius:10px;overflow:hidden;background:#101a33;transition:.15s}
.ma-time:focus-within{border-color:#6ea8ff;box-shadow:0 0 0 2px rgba(110,168,255,.18)}
.ma-time input,.ma-time .t{flex:1 1 0;min-width:0;border:none;background:transparent;color:#eef3ff;font:12.5px Arial,sans-serif;font-variant-numeric:tabular-nums;width:auto;padding:0;text-align:center}
.ma-time input:focus{outline:none;background:rgba(75,115,224,.2)}.ma-time span{display:flex;align-items:center;justify-content:center;color:#6e7a9c}.ma-time .ma-ampm{display:flex;align-items:center}
.ma-time.ro{opacity:.45}
.ma-ampm{flex:0 0 auto;border:none;border-left:1px solid rgba(255,255,255,.12);background:transparent;color:#9fb0e0;font:800 10px Arial,sans-serif;padding:0 10px;cursor:pointer;letter-spacing:.03em}.ma-ampm:hover{background:#18213b;color:#fff}
.ma-x{background:transparent;border:none;color:#6e7a9c;cursor:pointer;width:24px;height:24px;border-radius:50%;font-size:11px;flex:0 0 auto}.ma-x:hover{background:#1c2644;color:#ff9aa6}
.ma-add{width:100%;margin-top:3px;background:transparent;border:1px dashed #33406a;color:#9fb0e0;border-radius:12px;padding:5px 0;font:700 11px Arial,sans-serif;cursor:pointer}.ma-add:hover{border-color:#6ea8ff;color:#fff}
/* avatars */
.ma-av-wrap{position:relative;flex:0 0 auto;width:32px;height:32px}.ma-av-wrap.lg{width:46px;height:46px}.ma-av-wrap.xs{width:26px;height:26px}
.ma-av,.ma-av-fb{width:100%;height:100%;border-radius:11px;display:block}.ma-av-wrap.lg .ma-av,.ma-av-wrap.lg .ma-av-fb{border-radius:13px}
.ma-av{object-fit:cover;background:#0d1322;border:1px solid rgba(255,255,255,.1);box-sizing:border-box}
.ma-av-fb{display:flex;align-items:center;justify-content:center;font:800 14px Arial,sans-serif;color:#fff}.ma-av-wrap.lg .ma-av-fb{font-size:18px}.ma-av-wrap.xs .ma-av-fb{font-size:11px;border-radius:8px}
.ma-crown{position:absolute;bottom:-3px;right:-3px;width:14px;height:14px;border-radius:50%;background:#e3b341;border:2px solid #11192d;color:#3a2c04;font:900 7px/10px Arial,sans-serif;text-align:center}
.ma-bb .ma-crown{border-color:#0f1628}
.ma-bb .ma-dot{position:absolute;top:-2px;left:-2px;width:10px;height:10px;border:2px solid #0f1628;box-shadow:none}
/* overview */
.ma-hero{padding:10px 12px;border-radius:18px;background:linear-gradient(135deg,#17233f,#11192d);border:1px solid rgba(110,168,255,.22);margin-bottom:7px}
.ma-hero-top{display:flex;align-items:center;gap:11px}
.ma-hero-t{flex:1;min-width:0}
.ma-state{display:flex;align-items:center;gap:6px;font:800 10px Arial,sans-serif;text-transform:uppercase;letter-spacing:.07em;color:#8b97bd}
.ma-hero-name{font:800 14.5px/1.25 Arial,sans-serif;color:#fff;margin-top:2px;overflow-wrap:anywhere}
.ma-hero-sub{color:#9aa7cf;font-size:11.5px;margin-top:2px}
.ma-dot{width:8px;height:8px;border-radius:50%;background:#ff6b7a;flex:0 0 auto}.ma-dot.running{background:#33b57f;box-shadow:0 0 0 3px rgba(51,181,127,.2)}.ma-dot.waiting{background:#e3b341}.ma-dot.follower{background:#6e7a8c}
.ma-dot.s-ok{background:#33b57f}.ma-dot.s-warn{background:#e3b341}.ma-dot.s-cap{background:#6e8f7c}.ma-dot.s-blue{background:#6ea8ff}.ma-dot.s-err{background:#ff6b7a}
.ma-bar{height:6px;border-radius:99px;background:#0a0f1c;border:1px solid rgba(255,255,255,.05);overflow:hidden}.ma-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#3657a7,#6ea8ff);transition:width .3s}
.ma-bar.done i{background:linear-gradient(90deg,#217f5b,#33b57f)}
.ma-hero .ma-bar{margin-top:8px}
.ma-vitals{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;margin-bottom:7px}
.ma-meter{background:#11192d;border:1px solid rgba(255,255,255,.06);border-radius:14px;padding:6px 10px}
.ma-meter-top{display:flex;justify-content:space-between;gap:6px;white-space:nowrap;font-size:10px;color:#8b97bd;margin-bottom:4px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}.ma-meter-top span{min-width:0;overflow:hidden;text-overflow:ellipsis}.ma-meter-top b{flex:none;color:#fff;font-size:11px;text-transform:none;letter-spacing:0}
.ma-meter .ma-bar{height:5px}
.ma-meter.hp i{background:linear-gradient(90deg,#b4465c,#ff6b7a)}.ma-meter.st i{background:linear-gradient(90deg,#b08a1d,#e3b341)}.ma-meter.mp i{background:linear-gradient(90deg,#3657a7,#6ea8ff)}.ma-meter.xp i{background:linear-gradient(90deg,#7a4fc4,#a371f7)}
.ma-q{display:flex;align-items:center;gap:9px;padding:5px 6px;border-radius:14px;cursor:pointer}.ma-q:hover{background:rgba(255,255,255,.035)}
.ma-q-n{flex:1;min-width:0}.ma-q-n b{display:block;font:700 12px Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ma-q-n .ma-bar{height:4px;margin-top:3px}
.ma-sum{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:8px 2px 2px}.ma-sum .ma-link{margin-left:auto}
.ma-minis{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:4px;margin-top:6px}
.ma-mini{display:flex;align-items:center;gap:7px;min-width:0;padding:4px 7px;background:#0d1322;border:1px solid #1d2742;border-radius:11px;cursor:pointer}.ma-mini:hover{border-color:#3b4a73}
.ma-mini>div{min-width:0}.ma-mini b{display:block;font:700 11px Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ma-mini small{display:block;font-size:10px;color:#7c88ad;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-q small{color:#7c88ad;font-size:10.5px;margin-top:2px;display:block}
.ma-stats{display:flex;gap:5px;flex-wrap:wrap;margin:2px 0 6px}
.ma-stat{background:#0d1322;border:1px solid rgba(255,255,255,.06);border-radius:999px;padding:4px 10px;font-size:11px;color:#9aa7cf}.ma-stat b{color:#fff;margin-left:4px}
.ma-actions.ma-block{margin:9px 0 0}.ma-actions.ma-block .core-btn{flex:1 1 100%;width:100%;text-align:center}
.ma-actions{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px}.ma-actions .core-btn{padding:6px 12px;font-size:11.5px}
/* graveyard */
.ma-lc{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:16px;background:#11192d;border:1px solid rgba(255,255,255,.06);margin-bottom:5px}
.ma-lc-n{flex:1;min-width:0}.ma-lc-n b{display:block;font:700 12.5px/1.3 Arial,sans-serif}.ma-lc-n small{display:block;color:#7c88ad;font-size:11px}
.ma-claim{background:linear-gradient(135deg,#217f5b,#33b57f)!important;box-shadow:0 6px 14px rgba(33,127,91,.28)!important;padding:6px 13px!important;font-size:11.5px!important}
/* activity */
.ma-act{container:act/inline-size}
.ma-log{display:flex;flex-direction:column;max-height:460px;overflow-y:auto;padding:2px 10px 0}
.ma-log::-webkit-scrollbar{width:6px}.ma-log::-webkit-scrollbar-thumb{background:#27324f;border-radius:4px}
/* the stream sits in a darker well with its own border (the panel's own card colours: #0d1322 with the #27324f border used by the other cards): rows, folds and the footer are each a visible step */
.ma-lbox{border:1px solid #27324f;background:#0d1322;border-radius:12px;overflow:hidden;box-shadow:inset 0 1px 0 rgba(255,255,255,.04)}
.ma-lsr{display:flex;gap:6px;align-items:center;margin:0 0 8px}.ma-lsr .ma-ib{width:32px;height:32px;border-radius:10px;background:#1b2542}
.ma-in.ma-lq{flex:1;min-width:0;width:auto;height:32px;margin:0;font-size:12.5px}
.ma-lp{display:flex;align-items:center;gap:8px;margin:0 0 9px}.ma-lp .ma-chips{flex:1;min-width:0}
.ma-lsw{display:inline-flex;align-items:center;gap:7px;flex:0 0 auto;font:700 12px Arial,sans-serif;color:#cfd8f7;cursor:pointer;white-space:nowrap}
.ma-sv{width:9px;height:9px;background:currentColor;display:inline-block;flex:none}.ma-sv.i{color:#8b97bd;border-radius:50%}.ma-sv.o{color:#4cd68d;border-radius:50%}.ma-sv.w{color:#e3b341;transform:rotate(45deg)}.ma-sv.e{color:#e5484d;border-radius:2px}
.ma-lr{display:grid;grid-template-columns:56px minmax(0,1fr) auto;grid-template-areas:"t m n";gap:2px 8px;align-items:center;padding:6px 6px 6px 8px;border-top:1px solid #1f2945;font:12.5px/1.4 Arial,sans-serif;color:#d5def8;cursor:default;margin:0 -10px;padding-left:18px;padding-right:16px}
.ma-lr.go{cursor:pointer}
.ma-lr.ac{grid-template-columns:56px 78px minmax(0,1fr) auto;grid-template-areas:"t a m n"}
.ma-lr>.ma-lt{grid-area:t}.ma-lr>.ma-lac{grid-area:a}.ma-lr>.ma-lm{grid-area:m;min-width:0;overflow-wrap:anywhere}.ma-lr>.ma-ln{grid-area:n}
.ma-lday+.ma-lr,.ma-lnew+.ma-lr,.ma-more+.ma-lday+.ma-lr,.ma-lday+.ma-lfw>.ma-lr{border-top:0}
.ma-lr:hover{background:rgba(110,168,255,.07)}
.ma-lr.warn{background:rgba(227,179,65,.10);box-shadow:inset 3px 0 0 #e3b341}.ma-lr.err{background:rgba(229,72,77,.12);box-shadow:inset 3px 0 0 #e5484d}
.ma-lr.sk .ma-lm{color:#8b97bd}.ma-lr.sk{opacity:.7}.ma-lr.off{opacity:.55}
.ma-lr.sel,.ma-lr.sel:hover{background:#1d2d5c;box-shadow:inset 3px 0 0 #6ea8ff}
.ma-lr.flash{animation:ma-lfl 1.6s ease-out}@keyframes ma-lfl{0%,40%{background:rgba(110,168,255,.4)}100%{background:transparent}}
.ma-lt{color:#7f8bb0;font-weight:400;font-size:11.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.ma-lac{display:inline-flex;align-items:center;gap:5px;font:700 11.5px Arial,sans-serif;color:#e4ebff;white-space:nowrap;min-width:0}.ma-lac,.ma-ad{flex:none}.ma-lac{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis}
.ma-ad{width:8px;height:8px;border-radius:50%;display:inline-block}.ma-ad.hol{border:1.5px solid #8b97bd;background:none;width:9px;height:9px;box-sizing:border-box}
.ma-dots{display:inline-flex}.ma-dots .ma-ad{margin-left:-2px;box-shadow:0 0 0 1.5px #0d1322}.ma-dots .ma-ad:first-child{margin-left:0}
.ma-ln{font-style:normal;background:#1f2b52;border-radius:99px;padding:0 7px;font:800 11px Arial,sans-serif;color:#a9b6e6;white-space:nowrap}
.ma-lr.ma-lf{background:#1b2850;box-shadow:inset 0 0 0 1px #3a4b86;border-top:0;border-radius:9px;margin:4px -4px;padding:6px 10px;grid-template-columns:12px 56px minmax(0,1fr);grid-template-areas:"g t m"}
.ma-lr.ma-lf.ac{grid-template-columns:12px 56px 78px minmax(0,1fr);grid-template-areas:"g t a m"}.ma-lr>.ma-ch2{grid-area:g}.ma-lr.ma-lf:hover{background:#243367}
.ma-ch2{font-style:normal;color:#9fb0e6;font-size:11px;line-height:1}
.ma-lfw>.ma-lr:not(.ma-lf){margin-left:6px}
.ma-lday{padding:9px 0 3px;font:800 10.5px Arial,sans-serif;letter-spacing:.07em;text-transform:uppercase;color:#7f8bb0}
.ma-lnew{display:flex;align-items:center;gap:8px;padding:7px 0 5px;color:#9fc1ff;font:800 11px Arial,sans-serif}
.ma-lnew::before,.ma-lnew::after{content:"";height:1px;background:currentColor;opacity:.5;flex:1}.ma-lnew::before{flex:0 0 14px}
.ma-llk{border:0;background:none;color:inherit;font:700 11.5px Arial,sans-serif;text-decoration:underline;text-underline-offset:2px;cursor:pointer;padding:2px 4px}
.ma-lact{display:flex;gap:2px;flex-wrap:wrap;padding:0 6px 6px 38px;margin:0 -10px;background:#1d2d5c;box-shadow:inset 3px 0 0 #6ea8ff}
.ma-lab{border:0;background:none;color:#9fc1ff;font:700 12px Arial,sans-serif;padding:3px 8px;border-radius:6px;cursor:pointer}.ma-lab:hover{background:rgba(255,255,255,.08)}
.ma-more{align-self:center;flex:0 0 auto;height:26px;margin:8px 0 2px;padding:0 14px;border-radius:999px;border:1px solid #27324f;background:#0d1530;color:#9fc1ff;font:700 11px Arial,sans-serif;cursor:pointer}.ma-more:hover{border-color:#4d62a8}
.ma-lfoot{display:flex;align-items:center;gap:8px;padding:7px 14px;border-top:1px solid #27324f;background:#11192d;font:11.5px Arial,sans-serif;color:#8b97bd}
.ma-lfoot .live{display:inline-flex;align-items:center;gap:7px;font-weight:700}.ma-lfoot .live::before{content:"";width:7px;height:7px;border-radius:50%;background:#4cd68d}.ma-lfoot.p .live::before{background:#8b97bd}
.ma-lnw{border:0;background:linear-gradient(135deg,#3657a7,#4b6dd0);color:#fff;border-radius:999px;padding:3px 11px;font:700 12px Arial,sans-serif;cursor:pointer}
.ma-att{border:1px solid #8a6a1f;background:rgba(227,179,65,.10);border-radius:12px;padding:7px 10px;margin:0 0 9px}
.ma-att-h{display:flex;align-items:center;gap:8px;font:800 12.5px Arial,sans-serif;color:#ffe3a3;cursor:pointer;min-width:0}.ma-att-h small{flex:1;font:600 11.5px Arial,sans-serif;color:#b9a56e}
.ma-att-pk{flex:1;min-width:0;display:flex;align-items:center;gap:6px;font:600 12px Arial,sans-serif;color:#e4ebff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-att .ma-ch3{margin-left:auto;color:#b9a56e;font-style:normal}.ma-att-h small+.ma-llk+.ma-ch3,.ma-att-h .ma-llk+.ma-ch3{margin-left:0}
.ma-att .ma-llk{color:#e4ebff;margin-left:auto}
.ma-att-r{display:flex;align-items:center;gap:8px;padding:6px 0 0;font:12.5px Arial,sans-serif;color:#e4ebff;cursor:pointer;min-width:0}.ma-att-r .ma-lm{flex:1;min-width:0;overflow-wrap:anywhere}
.ma-ix{border:0;background:none;color:#9aa7d6;width:24px;height:24px;border-radius:6px;cursor:pointer;font-size:12px}.ma-ix:hover{background:rgba(255,255,255,.08)}
.ma-bg{font-style:normal;background:#e3b341;color:#1a1204;border-radius:99px;min-width:16px;height:16px;padding:0 4px;display:inline-flex;align-items:center;justify-content:center;font:800 10.5px Arial,sans-serif}
.ma-scope{position:relative;flex:0 0 auto}
.ma-scope-t{display:inline-flex;align-items:center;gap:7px;height:32px;box-sizing:border-box;background:#11192d;border:1px solid #27324f;color:#e4ebff;border-radius:10px;padding:0 10px;font:700 12px Arial,sans-serif;cursor:pointer;white-space:nowrap;max-width:170px}.ma-scope-t:hover{border-color:#4d62a8}
.ma-ch3{font-size:10px;opacity:.8}
.ma-scope-m{position:absolute;z-index:30;left:0;top:100%;margin-top:4px;min-width:250px;max-width:86vw;background:#0d1322;border:1px solid #27324f;border-radius:14px;padding:4px;box-shadow:0 10px 30px rgba(0,0,0,.55)}
.ma-scope-i{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;background:none;border:0;color:#cfd8f7;text-align:left;padding:7px 9px;border-radius:10px;font:12.5px Arial,sans-serif;cursor:pointer}.ma-scope-i:hover{background:rgba(110,168,255,.1)}.ma-scope-i.on{background:#1d2d5c}
.ma-scope-i b{font-weight:700;color:#e4ebff}.ma-scope-i small{margin-left:auto;color:#8b97bd;font-size:11.5px}.ma-scope-i .ma-bg{margin-left:auto}.ma-scope-i.sw{justify-content:space-between;cursor:default}.ma-scope-i.sw:hover{background:none}
.ma-lmore{position:relative;flex:0 0 auto}.ma-lmore .ma-scope-m{left:auto;right:0;min-width:230px}.ma-lmb{display:none}
.ma-tabs.fl{-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 18px);mask-image:linear-gradient(90deg,transparent 0,#000 18px)}
.ma-tabs.fr{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 18px),transparent 100%);mask-image:linear-gradient(90deg,#000 calc(100% - 18px),transparent 100%)}
.ma-tabs.fl.fr{-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 18px,#000 calc(100% - 18px),transparent 100%);mask-image:linear-gradient(90deg,transparent 0,#000 18px,#000 calc(100% - 18px),transparent 100%)}
@container act (max-width:470px){
 .ma-lx,.ma-lcl,.ma-lp>.ma-lsw{display:none}.ma-lmb{display:inline-flex}
 .ma-lr,.ma-lr.ac{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"t a n" ". m m";row-gap:1px;padding-top:7px;padding-bottom:7px}
 .ma-lr:not(.ac){grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"t m n"}
 .ma-lr.ma-lf{grid-template-columns:12px auto minmax(0,1fr);grid-template-areas:"g t m"}
 .ma-lr.ma-lf.ac{grid-template-columns:12px auto 78px minmax(0,1fr);grid-template-areas:"g t a m"}
 .ma-lp .ma-chips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.ma-lp .ma-chips::-webkit-scrollbar{display:none}.ma-chip{flex:0 0 auto}
 .ma-att-h small{display:none}.ma-att-r .ma-lt{display:none}
 .ma-lact{padding-left:20px}
}
.ma-dot.none{background:transparent;border:2px solid #6e7a9c;width:9px;height:9px}
.ma-acc{position:relative;margin:0 0 0 auto;flex:0 0 auto}
.ma-acc-trig{display:inline-flex;align-items:center;gap:7px;background:#11192d;border:1px solid #27324f;color:#e4ebff;border-radius:12px;padding:5px 10px;font:700 12px Arial,sans-serif;cursor:pointer}.ma-acc-trig:hover{border-color:#3b4a73}
.ma-acc-menu{position:absolute;z-index:30;right:0;left:auto;top:100%;margin-top:4px;min-width:280px;max-width:90vw;background:#0d1322;border:1px solid #27324f;border-radius:14px;padding:4px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
.ma-acc-it{display:flex;align-items:center;gap:8px;width:100%;background:none;border:0;color:#cfd8f7;text-align:left;padding:7px 9px;border-radius:10px;font:12px Arial,sans-serif;cursor:pointer}.ma-acc-it:hover{background:rgba(110,168,255,.1)}.ma-acc-it.self{background:rgba(110,168,255,.1)}.ma-acc-t{flex:1;min-width:0}.ma-acc-t b{display:block;font:700 12px Arial,sans-serif;color:#e4ebff}.ma-acc-t small{display:block;margin:2px 0 0;color:#8b97bd;font-size:10.5px}
.ma-alert.info.ma-acc-note{position:absolute;right:0;top:100%;margin:4px 0 0;width:260px;max-width:calc(100vw - 48px);z-index:20;cursor:pointer;background:#10213f;border-color:#2d4a7f;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.ma-tag{font:600 10px Arial,sans-serif;font-style:normal;padding:2px 7px;border-radius:99px;background:#1b2542;color:#9db0e8;border:1px solid #27324f;margin-left:6px;vertical-align:1px}.ma-tag.me{color:#7fe0b3;background:#33b57f1f;border-color:#33b57f44}
.ma-ar{border:1px solid transparent}.ma-ar.self{border-color:#3d57a8;background:rgba(75,109,208,.08)}.ma-ar-bar{width:56px;flex:0 0 auto}.ma-ar-bar .ma-bar{height:5px;margin:0}
.ma-acc-sum{display:flex;align-items:center;gap:5px;font:400 11px Arial,sans-serif;color:#8b97bd}
.ma-cr{display:flex;align-items:center;gap:8px;padding:5px 2px}.ma-cr.same{opacity:.5}.ma-cr .t{flex:1;min-width:0}.ma-cr .t b{display:block;font-size:12px;color:#e4ebff}.ma-cr .t small{display:block;color:#8b97bd;font-size:11px}
.ma-src{display:inline-block;margin-right:6px;padding:1px 5px;border-radius:4px;border:1px solid #8b8d9844;background:#8b8d9822;color:#8b8d98;font:700 9px/1.3 Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;vertical-align:1px}   /* Cube Suite's own source colors */
.ma-src.acct{color:#b9d2ff;background:#6ea8ff22;border-color:#6ea8ff44}.ma-src.pvp{color:#7eb8f0;background:#7eb8f022;border-color:#7eb8f044}.ma-src.sa{color:#c49afa;background:#c49afa22;border-color:#c49afa44}.ma-src.pve{color:#8fd19e;background:#8fd19e22;border-color:#8fd19e44}.ma-src.sys{color:#71727d;background:#71727d22;border-color:#71727d44}
.ma-ctl{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
/* footer: status + Start / Stop, always visible */
.ma-foot{position:sticky;bottom:0;z-index:2;display:flex;align-items:center;gap:10px;margin:8px -14px 0;padding:9px 14px 12px;background:#0e1422;border-top:1px solid rgba(255,255,255,.08);border-radius:0 0 24px 24px}
.ma-foot-st{flex:1;min-width:0}.ma-foot-st b{display:flex;align-items:center;gap:7px;font:800 11.5px Arial,sans-serif;color:#eef3ff;text-transform:uppercase;letter-spacing:.04em}
.ma-foot-st span{display:block;color:#8b97bd;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ma-foot-st .ma-bar{height:4px;margin-top:5px}
.ma-foot .core-btn{padding:8px 18px;font-size:12.5px;border-radius:12px}
.ma-foot .core-btn-success{box-shadow:0 8px 18px rgba(33,127,91,.3)}.ma-foot .core-btn-danger{box-shadow:0 8px 18px rgba(180,70,92,.3)}
.ma-kv{display:flex;justify-content:space-between;gap:10px;padding:3px 2px;font-size:11.5px;color:#aeb9dc}.ma-kv b{color:#fff}
@media (max-width:560px){.ma-two,.ma-tiers,.ma-grid{grid-template-columns:1fr}.ma-tab{padding:7px 7px}.ma-wv{grid-template-columns:1fr}.ma-wv-l{flex-direction:row;align-items:baseline;gap:8px;padding:2px 4px}}`;
    document.head.appendChild(s);
  })();

  /* ---- building blocks ---- */
  const ago = (t) => (t ? fmtDur(Date.now() - t) + ' ago' : 'never');
  const hueOf = (s) => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${x % 360} 48% 40%)`; };
  const iconUrl = (i) => { if (!i) return null; try { return new URL(i, BASE).href; } catch (_) { return null; } };
  const badIcons = new Set();                                         // an icon that failed once is not requested again on every redraw
  const imgTag = (src, cls, fb) => (badIcons.has(src) ? fb() : h('img', Object.assign({ src, loading: 'lazy', decoding: 'async', alt: '', onerror: (e) => { badIcons.add(src); e.target.replaceWith(fb()); } }, cls ? { class: cls } : {})));
  function avatar(name, icon, o = {}) {
    const bg = hueOf(String(name || '?').toLowerCase()), letter = (String(name || '?').trim().charAt(0) || '?').toUpperCase();
    const fb = () => h('div', { class: 'ma-av-fb', style: { background: bg } }, letter), src = iconUrl(icon);
    const inner = src ? imgTag(src, 'ma-av', fb) : fb();
    return h('span', { class: 'ma-av-wrap' + (o.size ? ' ' + o.size : '') }, inner, o.boss ? h('span', { class: 'ma-crown', title: 'Boss' }, '♛') : null, o.dot ? h('i', { class: 'ma-dot s-' + o.dot }) : null);
  }
  const stop = (e) => e.stopPropagation();
  // Cube Suite is a service reached through capabilities. Not loaded on this page = nothing to call: say so (it used to fail silently and the switch jumped back).
  const cubeMissing = '⚠️ Cube Suite is not loaded on this page: open Core ⚙️ and check it is ON and not SKIPPED. If it says SKIPPED here, the cube-suite entry in addons.json still has a "match" for the Cube page only';
  const cubeSt = () => { try { const f = Core.cap('cube.status'); return f ? f() : null; } catch (_) { return null; } };
  const CUBE_PILL = { cleared: 'ok', joined: 'blue', avail: 'warn', cd: 'warn', locked: 'cap', mon: '' };   // Cube Suite's pill kinds -> ours
  const cubeSet = (name, v) => {
    if (!Core.has(name)) { log('⚠️ ' + (Core.has('cube.status') ? 'Cube Suite is too old for ' + name + ' — reload so 3.5.6+ loads' : 'Cube Suite is not loaded on this page (Core ⚙️ → Cube Suite; no "match" in addons.json)'), 'warn'); return Promise.resolve(); }
    return Promise.resolve(Core.call(name, v)).then(() => draw()).catch((e) => log('⚠️ Cube Suite: ' + esc((e && e.message) || e), 'warn'));
  };
  const sw = (get, set, o = {}) => h('label', { class: 'ma-sw' + (o.sm ? ' sm' : ''), onclick: stop },
    h('input', { type: 'checkbox', checked: get() ? true : null, onclick: stop, onchange: (e) => { set(e.target.checked); saveCfg(); if (o.redraw !== false) draw(); } }), h('span', { class: 'ma-sl' }));
  const seg = (opts, cur, set, o = {}) => h('div', { class: 'ma-seg' + (o.full ? ' full' : '') }, opts.map(([v, label, tip]) =>
    h('button', { type: 'button', title: tip || null, class: 'ma-seg-btn' + (String(v) === String(cur) ? ' on' : ''), onclick: (e) => { stop(e); if (String(v) !== String(cur)) { set(v); saveCfg(); draw(); } } }, label)));
  const chips = (opts, cur, set) => h('div', { class: 'ma-chips' }, opts.map(([v, label]) => h('button', { type: 'button', class: 'ma-chip' + (String(v) === String(cur) ? ' on' : ''), onclick: (e) => { stop(e); set(v); saveCfg(); draw(); } }, label)));
  const dropdown = (opts, cur, set, off, tip) => h('select', Object.assign({ class: 'ma-in' + (off ? ' off' : ''), onclick: stop, onchange: (e) => { set(e.target.value); saveCfg(); draw(); } }, off ? { disabled: true, title: tip || 'Off while Auto is on' } : {}),
    opts.reduce((k, [v, l, g]) => { const o = h('option', Object.assign({ value: v }, String(v) === String(cur) ? { selected: true } : {}), l), last = k[k.length - 1]; if (!g) k.push(o); else if (last && last.label === g) last.append(o); else k.push(h('optgroup', { label: g }, o)); return k; }, []));
  const num = (get, set, o = {}) => h('span', { class: 'ma-num' }, h('input', { class: 'ma-in', inputmode: 'decimal', style: o.w ? { width: o.w + 'px' } : null, value: o.fmt ? o.fmt(get()) : get(), onclick: stop,
    onchange: (e) => { const n = (o.parse || parseCap)(e.target.value); if (n != null && Number.isFinite(n) && (o.min == null || n >= o.min) && (o.max == null || n <= o.max)) { set(n); saveCfg(); e.target.value = o.fmt ? o.fmt(n) : n; } else e.target.value = o.fmt ? o.fmt(get()) : get(); } }),
    o.unit ? h('i', {}, o.unit) : null);
  const caption = (t) => h('div', { class: 'ma-cap' }, t);
  const note = (t) => h('div', { class: 'ma-note' }, t);
  const pill = (txt, kind) => h('span', { class: 'ma-pill' + (kind ? ' ' + kind : '') }, txt);
  const fold = (key, dflt, head, body, o = {}) => {
    const op = o.force || isOpen(key, dflt);
    return h('div', { class: 'ma-fold' + (op ? ' open' : '') + (o.sub ? ' sub' : '') + (o.accent ? ' ac' : '') },
      h('div', { class: 'ma-fold-h', onclick: () => { ui.open[key] = !op; saveUi(); draw(); } }, h('span', { class: 'ma-fold-t' }, ...[].concat(head)), ...(o.aside ? [].concat(o.aside) : []), h('span', { class: 'ma-fch' }, '▾')),
      op ? h('div', { class: 'ma-fold-b' }, ...[].concat(body())) : null);
  };
  const card = (icon, title, desc, on, setOn, body, head) => h('div', { class: 'ma-card' + (on ? '' : ' off') },
    h('div', { class: 'ma-card-h' }, h('span', { class: 'ma-ico' }, icon), h('div', { class: 'ma-card-t' }, h('b', {}, title), h('small', {}, desc)), head || null, setOn ? sw(() => on, setOn) : null),
    body ? h('div', { class: 'ma-card-b' }, ...[].concat(body)) : null);

  // settings rows: [icon] title / description ........ control; the options of an enabled row sit in a line under it
  const srow = (icon, title, desc, ctl, opts) => { opts = (opts || []).filter(Boolean); return h('div', { class: 'ma-sr-w' },
    h('div', { class: 'ma-sr' }, h('span', { class: 'ma-ico' }, icon), h('div', { class: 'ma-set-t' }, h('b', {}, title), desc ? h('small', {}, desc) : null), ctl),
    opts.length ? h('div', { class: 'ma-sr-o' }, ...opts) : null); };
  const opt = (label, ctl, hint, mode) => h('div', { class: 'ma-opt' + (mode ? ' wide' : '') + (mode === 'row' ? ' row' : '') }, h('span', { class: 'ma-opt-l' }, label), ctl, hint ? h('small', {}, hint) : null);
  const group = (...rows) => h('div', { class: 'ma-card ma-grp' }, ...rows.filter(Boolean));

  /* ---- time helpers (server clock) ---- */
  const toMin = (at) => { const [hr, mi] = String(at || '00:00').split(':').map(Number); return (hr || 0) * 60 + (mi || 0); };
  const fmtClock = (mins) => { const hr = Math.floor(mins / 60) % 24, mi = mins % 60; return `${(hr % 12) || 12}:${String(mi).padStart(2, '0')} ${hr >= 12 ? 'PM' : 'AM'}`; };
  const hhmm = (mins) => String(Math.floor(mins / 60) % 24).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
  function timePicker(at, onSet) {
    const hr = Math.floor(toMin(at) / 60), mi0 = toMin(at) % 60;
    let st = { h12: (hr % 12) || 12, mi: mi0, pm: hr >= 12 };
    const hi = h('input', { maxlength: 2, inputmode: 'numeric', value: String(st.h12).padStart(2, '0'), onclick: (e) => { stop(e); e.target.select(); } });
    const mi = h('input', { maxlength: 2, inputmode: 'numeric', value: String(st.mi).padStart(2, '0'), onclick: (e) => { stop(e); e.target.select(); } });
    const commit = () => {
      let a = parseInt(hi.value, 10), b = parseInt(mi.value, 10);
      if (!(a >= 1 && a <= 12)) a = st.h12; if (!(b >= 0 && b <= 59)) b = st.mi;
      st = { h12: a, mi: b, pm: st.pm }; onSet(String((a % 12) + (st.pm ? 12 : 0)).padStart(2, '0') + ':' + String(b).padStart(2, '0'));
    };
    hi.addEventListener('change', commit); mi.addEventListener('change', commit);
    return h('div', { class: 'ma-time' }, hi, h('span', {}, ':'), mi, h('button', { type: 'button', class: 'ma-ampm', title: 'Toggle AM / PM', onclick: (e) => { stop(e); st.pm = !st.pm; commit(); } }, st.pm ? 'PM' : 'AM'));
  }

  /* ---- boss helpers ---- */
  const ovr = (low) => cfg.bosses[low] || (cfg.bosses[low] = {});
  const baseCap = (low) => baseCapOf(low);
  const short = (n) => fmtNum(n).replace(/\.?0+([TBMK])$/, '$1');   // 3.00B -> 3B, 1.50B -> 1.5B
  let tSet = null, tSrc = null, tN = -1;                              // the selected bosses as a Set (the list is changed in place and replaced, so check both)
  const targetSet = () => { if (tSrc !== cfg.targets || tN !== cfg.targets.length) { tSrc = cfg.targets; tN = cfg.targets.length; tSet = new Set(cfg.targets); } return tSet; };
  const isOn = (def) => { const t = targetSet(); return Roster.members(def).some((m) => t.has(m.low)); };
  // own picture, else another phase's (a phase 1 that was never seen up, because the boss is always in phase 2 by the time it is looked at, has none of its own)
  const iconOfBoss = (low) => { const e = Board.get(low); if (e && e.icon) return e.icon; const d = Roster.get(low); for (const m of d ? Roster.members(d) : []) { const x = Board.get(m.low); if (x && x.icon) return x.icon; } return undefined; };
  function bossState(low) {
    const def = Roster.get(low), e = Board.get(low), cap = bossCap(low); if (!def) return ['?', 'err'];
    if (cap <= 0) return ['skipped', ''];
    if (!e || !e.seenAt) return ['not scanned', 'warn'];
    if (def.kind === 'dungeon-swarm') return [`${(e.swarm || []).length} open`, (e.swarm || []).length ? 'ok' : ''];
    if (e.alive) { if (e.needsDuel) return ['needs duel', 'warn']; return Board.baseKnown(low) && (e.userDmg || 0) >= cap + Board.base(low) ? ['capped', 'cap'] : ['alive', 'ok']; }
    if (e.locked) return ['locked', 'warn'];
    if (e.noInstance) return ['no dungeon', ''];
    if (e.nextTs && spawnAtMs(e) > Date.now()) return ['in ' + fmtDur(spawnAtMs(e) - Date.now()), 'blue'];
    return ['not up', ''];
  }
  function entryState(def) {   // the phase that is actually up, else the first
    const ms = Roster.members(def), live = ms.find((m) => { const e = Board.get(m.low); return e && e.alive; });
    return bossState((live || ms[0]).low);
  }
  function nextChange(low) {
    const d = Roster.get(low), o = cfg.bosses[low]; if (!d || d.kind === 'wave' || !o || !Array.isArray(o.schedule) || !o.schedule.length) return null;   // timed caps are for dungeon bosses
    const now = serverMinutes(); if (now == null) return null;
    return o.schedule.map((b) => ({ t: toMin(b.at), cap: b.cap })).sort((a, b) => a.t - b.t).find((b) => b.t > now) || null;
  }
  let idxMap = null, idxN = -1;                                       // roster position by name, rebuilt only when the roster changes
  const rIdx = (low) => { if (!idxMap || idxN !== Roster.list.length) { idxMap = new Map(); Roster.list.forEach((d, i) => idxMap.set(d.low, i)); idxN = Roster.list.length; } const d = Roster.get(low); return d ? idxMap.get(d.low) : -1; };
  function setMany(defs, on) {
    defs.forEach((def) => {
      const ms = Roster.members(def);
      if (on) ms.forEach((m) => { if (!cfg.targets.includes(m.low)) cfg.targets.push(m.low); });
      else cfg.targets = cfg.targets.filter((l) => !ms.some((m) => m.low === l));
    });
    cfg.targets.sort((x, y) => rIdx(x) - rIdx(y));          // no manual ordering: strongest-listed first, same order as the Bosses tab
    saveCfg(); Engine.poke(true); draw();
  }
  const selectedEntries = () => { const seen = new Set(), out = []; cfg.targets.forEach((low) => { const d = Roster.get(low); if (!d) return; const c = Roster.canon(d); if (!seen.has(c.low)) { seen.add(c.low); out.push(c); } }); return out.sort((x, y) => rIdx(x.low) - rIdx(y.low)); };

  /* ---- footer (always visible): status + Start / Stop ---- */
  const STATE_TXT = { FIGHTING: 'Fighting', RUNNING: 'Running', SCANNING: '🔎 Scanning bosses', GRAVEYARD: '🪦 Scanning graveyard', WAITING: 'Waiting for a boss', 'NO STAMINA': 'Out of stamina', DUEL: 'Phase duel', SWITCHING: '🎒 Switching build', PLANNING: '🧭 Planning build order', PAUSED: 'Paused', FARMING: '🌾 Auto-farming', STOPPED: 'Stopped', FOLLOWER: 'Another tab is running it' };
  const dotOf = (st) => (!Tab.isMain() ? 'follower' : /FIGHT|RUN|DUEL|SCAN|GRAVE|SWITCH|PLAN|FARM/.test(st) ? 'running' : /WAIT|STAMINA/.test(st) ? 'waiting' : /PAUSE/.test(st) ? 'follower' : '');
  // what the automator is doing apart from the bosses: the farm (and who it farms for), a task mid-tick, or the tasks that are switched on
  const SHORT = { guild: 'Quests', bp: 'BP', merchant: 'Merchant', extract: 'Extraction', graveyard: 'Corpse stash' }, tShort = (d) => SHORT[d.id] || d.name, taskTag = (d) => `${d.icon} ${tShort(d)}`;
  const taskDone = (d) => { const i = Tasks.info(d.id) || {}; return i.at > 0 && (i.state === 'ok' || i.state === 'idle'); };            // this task has nothing to do for now
  const enabledTasks = () => Tasks.list().filter((d) => d.id !== 'monsters' && !d.placeholder && d.enabled && d.enabled());
  function otherWork() {
    const tk = Tasks.list().find((d) => d.id !== 'monsters' && Tasks.busy(d.id));
    if (Farm.busy()) { const o = (Farm.owners ? Farm.owners() : []).map((id) => Tasks.get(id)).filter(Boolean).map(taskTag); return { icon: '🌾', name: o.length ? o.join(' + ') : 'Auto-farming', sub: Farm.line() || 'running' }; }
    if (tk) { const ln = String(Tasks.info(tk.id).line || 'working').split(FARM_MARK).join(''); return /^reading/i.test(ln) ? { icon: '🔎', name: 'Scanning · ' + tShort(tk), sub: ln } : { icon: tk.icon, name: tShort(tk), sub: ln }; }
    return null;
  }
  function idleLine() {                                                  // nothing is working this second: "Idle" when every enabled task has nothing to do, else each task's own mark
    const on = enabledTasks(); return !on.length ? '' : on.every(taskDone) ? 'Idle' : on.map((d) => (taskDone(d) ? '✅ ' : d.icon + ' ') + tShort(d)).join(' · ');
  }
  // headline state + dot. The boss engine only knows WAITING; the tasks (Quests / BP / Merchant) and the farm run beside it, so while the bosses wait
  // the headline shows what is really happening: scanning a task's page, running a task, or the farm
  function stateView(st) {
    const ow = Tab.isMain() && (st === 'WAITING' || st === 'RUNNING') ? otherWork() : null;
    return ow ? { txt: ow.icon === '🌾' ? STATE_TXT.FARMING : ow.icon === '🔎' ? '🔎 Scanning' : '⚙️ Running a task', dot: 'running' } : { txt: STATE_TXT[st] || st, dot: dotOf(st) };
  }
  function footer() {
    const st = Status.get(), cur = Engine.current(), run = Run.wanted();
    const wk = Work.get('build') || Work.get('scan'), tk = Tasks.list().find((d) => d.id !== 'monsters' && Tasks.busy(d.id)), sub0 = Farm.busy() ? '🌾 ' + ((Farm.owners ? Farm.owners() : []).map((id) => Tasks.get(id)).filter(Boolean).map(taskTag).join(' + ') || 'auto-farm') + ' · ' + (Farm.line() || 'running') : tk ? (/^reading/i.test(Tasks.info(tk.id).line || '') ? `🔎 Scanning · ${tShort(tk)}` : `${taskTag(tk)} · ${Tasks.info(tk.id).line || 'working'}`) : wk ? (wk.step ? `${wk.label} · ${wk.step}${wk.total > 1 ? ` (${Math.min(wk.done + 1, wk.total)}/${wk.total})` : ''}${wk.phases > 1 ? ` · part ${wk.phase} of ${wk.phases}` : ''}` : wk.label) : cur ? '🎯 ' + cur.name : (Tab.isMain() ? (cfg.targets.length ? (idleLine() === 'Idle' ? 'Idle · no tasks right now' : idleLine() ? `no tasks right now · ${idleLine()}` : 'no tasks right now') : (idleLine() || 'no bosses selected')) : 'this tab is following');
    let who = ''; try { const r = Accts.brief(), m = r.find((x) => x.self); if (r.length > 1 && m) who = m.name; } catch (_) { /* */ }   // brief(): list() reads every account's log for its last line, and the footer is redrawn on every tab
    const sub = who ? who + ' only · ' + sub0 : sub0;
    return h('div', { class: 'ma-foot' },
      h('div', { class: 'ma-foot-st' }, h('b', {}, h('i', { class: 'ma-dot ' + stateView(st).dot }), stateView(st).txt), h('span', { title: sub }, sub), wk && wk.total > 1 ? h('div', { class: 'ma-bar' }, h('i', { style: { width: Math.max(6, pctOf({ done: wk.done + 0.5, total: wk.total })).toFixed(1) + '%' } })) : null),
      run ? btn('⏹ Stop', 'danger', () => { Run.stop('stopped from the panel'); draw(); }) : btn('▶ Start', 'success', () => { Run.start(); draw(); }));
  }
  const go = (t) => { if (tab === 'activity' && t !== 'activity') leaveAct(); if (t === 'activity' && tab !== 'activity') enterAct(); tab = t; ui.tab = t; saveUi(); draw(); };
  const fadeTabs = (el) => { if (!el) return; const o = el.scrollWidth > el.clientWidth + 1; el.classList.toggle('fl', o && el.scrollLeft > 4); el.classList.toggle('fr', o && el.scrollLeft + el.clientWidth < el.scrollWidth - 4); };
  window.addEventListener('resize', () => { if (root && root.isConnected) fadeTabs(root.querySelector('.ma-tabs')); });   // a turned phone or a resized window changes what scrolls
  const tabsBar = () => { const el = h('div', { class: 'ma-tabs', onscroll: () => fadeTabs(el) }, TABS.map(([id, label, ico]) => h('button', { type: 'button', class: 'ma-tab' + (id === tab ? ' on' : ''), onclick: () => go(id) }, ico + ' ' + label))); return el; };

  /* =================================================== TASKS =================================================== */
  const SDOT = { ok: '✅ ', run: '▶ ', warn: '⚠️ ', err: '⛔ ', idle: '' };
  const farmWorksFor = (id) => { try { if (!Farm.busy()) return false; const o = Farm.owners ? Farm.owners() : []; return o.includes(id) || (!o.length && !!Farm.line()); } catch (_) { return false; } };   // (no owner yet = the kill-ahead check, which is for the quests waiting on the board)
  const liveLine = (id, ln) => String(ln).split(FARM_MARK).join(farmWorksFor(id) ? ' · 🌾 farming' : ' · queued');   // what it farms is in the Auto-Farm fold, not repeated in every task
  const tStatus = (id) => { const i = Tasks.info(id); return i.line ? h('div', { class: 'ma-note' }, (SDOT[i.state] || '') + liveLine(id, i.line) + (i.at ? ' · ' + ago(i.at) : '')) : null; };
  const nextNote = (id) => { const d = Tasks.nextDue(id) - Date.now(); return Tasks.busy(id) ? null : farmWorksFor(id) ? (Tasks.info(id).line ? null : h('div', { class: 'ma-note' }, '🌾 auto-farm is on it')) : !Run.tasksOn() ? h('div', { class: 'ma-note' }, Run.wanted() ? '⏸ halted (signed out)' : '⏹ stopped — press ▶ Start') : h('div', { class: 'ma-note' }, d > 1500 ? '⏱ next look in ' + fmtDur(d) : '⏱ looking now'); };
  // Tasks tab: ONE line per card, what it did and when it looks again, with the card's action button at its right. (Stopped / halted is said once, at the top of the tab.)
  const nextBit = (id) => { if (Tasks.busy(id) || !Run.tasksOn()) return ''; if (farmWorksFor(id)) return '🌾 farming'; const d = Tasks.nextDue(id) - Date.now(); return d > 1500 ? 'next in ' + fmtDur(d) : 'checking now'; };
  const taskLine = (id, on, action) => {
    const i = Tasks.info(id) || {}, bits = [i.line ? (SDOT[i.state] || '') + liveLine(id, i.line) + (i.at ? ' · ' + ago(i.at) : '') : '', on ? nextBit(id) : ''].filter(Boolean);
    return !bits.length && !(on && action) ? null : h('div', { class: 'ma-trow' }, h('div', { class: 'ma-note' }, bits.join(' · ')), on && action ? action : null);
  };

  /* =============================================== TASKS (1.15: grouped rows) ===============================================
   * One row per task: icon · title with ONE live line · action icon · chevron (options) · switch. Same slots on every row, so the switches line up.
   * The Cube is a task like the others: its card (PvP, Shadow army, schedule) sits under its chevron. */
  const taskText = (id, on) => { const i = Tasks.info(id) || {}; return [i.line ? (SDOT[i.state] || '') + liveLine(id, i.line) + (i.at ? ' · ' + ago(i.at) : '') : '', on ? nextBit(id) : ''].filter(Boolean).join(' · '); };
  function taskRow(o) {                                              // o: { key, icon, title, tip, line (string | nodes), on, setOn, action: { icon, tip, fn }, body (fn -> nodes), open }
    const has = typeof o.body === 'function', k = 'task:' + o.key, op = has && isOpen(k, !!o.open);
    return h('div', { class: 'ma-tw' + (o.on ? '' : ' off') },
      h('div', { class: 'ma-tr' }, h('span', { class: 'ma-ico' }, o.icon),
        h('div', { class: 'ma-tt', title: o.tip || null }, h('b', {}, o.title), h('small', {}, ...[].concat(o.line == null ? '' : o.line))),
        o.action ? h('button', { type: 'button', class: 'ma-ib', title: o.action.tip, 'aria-label': o.action.tip, onclick: (e) => { stop(e); o.action.fn(); } }, o.action.icon) : h('span', { class: 'ma-tslot' }),
        has ? h('button', { type: 'button', class: 'ma-cvb', title: op ? 'Hide options' : 'Options', 'aria-label': op ? 'Hide options' : 'Show options', onclick: (e) => { stop(e); ui.open[k] = !op; saveUi(); draw(); } }, op ? '▾' : '▸') : h('span', { class: 'ma-tslot' }),
        o.setOn ? sw(() => o.on, o.setOn) : h('span')),
      op ? h('div', { class: 'ma-tx' }, ...[].concat(o.body())) : null);
  }
  const tgroup = (...rows) => h('div', { class: 'ma-tg' }, ...rows.filter(Boolean));

  /* ---- Cube: data from cube.status().view (Cube Suite 3.6.2+) ---- */
  const CUBE_FFA_MIN = 960;                                          // 4:00 PM server: the PvP cap rises from 6 to 40 (Cube Suite PVP_SCHEDULE)
  const cubeView = () => { const c = cubeSt(); return c && c.view ? c.view : null; };
  const SA_CLS = { fought: 'f', missed: 'm', live: 'n', overdue: 'o', upcoming: '', unknown: '' };
  const SA_WORD = { fought: 'fought', missed: 'ended without you', live: 'live now', overdue: 'past its slot, still open', upcoming: 'to come', unknown: 'not read' };
  const saSlot = (m) => m.offsetMin ? '+' + m.offsetMin + ' min' : fmtClock(m.hour * 60 + m.minute);   // Cube Suite 3.9+: minutes after the Cube opened; older: the clock time
  const saTally = (v) => { let fought = 0, total = 0, missed = 0; v.sa.forEach((n) => n.matches.forEach((m) => { total++; if (m.state === 'fought') fought++; if (m.state === 'missed') missed++; })); return { fought, total, missed }; };
  const saNext = (v) => { for (const n of v.sa) { const m = n.matches.find((x) => x.state === 'live' || x.state === 'overdue' || x.state === 'upcoming'); if (m) return { node: n.node, m }; } return null; };
  // The last CLOSED Cube and what is still lootable in it (rows of the last graveyard scan; the memo knows the id when no corpse is left): { id, n, exp } or null.
  // A closed Cube is not "active", but it is not nothing: its corpses are what the next level-up takes first (Loot.levelUpFirst).
  const cubeClosedInfo = () => {
    try {
      const rows = ((Loot.state && Loot.state.rows) || []).filter((r) => r.kind === 'dungeon' && r.dtype === 'crucible' && r.closed && r.needsLoot !== false);
      const lm = CubeMemo.get(), memoId = lm && lm.ended && lm.instanceId ? String(lm.instanceId) : '';
      const rowId = rows.length ? String(rows.reduce((m, r) => Math.max(m, Number(r.instanceId) || 0), 0) || '') : '';
      const id = rowId || memoId; if (!id) return null;
      return { id, n: rows.length, exp: rows.reduce((n, r) => n + (r.est > 0 ? r.est : 0), 0) };
    } catch (_) { return null; }
  };
  const closedCubeText = (k) => k ? `last Cube #${k.id} closed${k.n ? ` · ${k.n} corpse${k.n === 1 ? '' : 's'} to loot${k.exp ? ' (' + fmtNum(k.exp) + ' EXP)' : ''}` : ''}` : '';
  const cubeStatusBits = (c, full) => {
    if (!c) return ['Cube Suite is not loaded on this page'];
    if (!c.running) { const b = [c.background ? 'not read yet' : 'not running']; if (cfg.cubeFast.enabled) b.push(CubeFast.line().replace(/^Next/, 'next')); return b; }   // no heartbeat from its engine (never ran, or silent for 5 min): nothing it says is current
    const v = c.view, bits = [c.instanceId ? '#' + c.instanceId : 'no active Cube', c.mode === 'fast' ? 'Fast Run' : 'Normal'];
    if (!c.instanceId) { const t = closedCubeText(cubeClosedInfo()); if (t) bits.splice(1, 0, t); }
    if (!c.master) bits.push('automation paused');
    if (full) { if (v) { const t = saTally(v); bits.push('PvP ' + v.pvp.joined + '/' + v.pvp.cap, 'SA ' + t.fought + '/' + t.total); } else if (c.instanceId) bits.push('PvP and SA not read'); }
    if (cubeEngine(c) && !cubeDriven()) bits.unshift('running on its own');            // Cube Suite works (Cube page, or left on) but the Automator is not the one running it
    if (cfg.cubeFast.enabled) bits.push(CubeFast.line().replace(/^Next/, 'next'));
    return bits;
  };
  const cubeEngine = (c) => !!(c && c.running && c.master && c.instanceId && (!c.seenAt || Date.now() - c.seenAt < 120000));   // Cube Suite's OWN engine is live (seenAt: its last report; older Cube Suites do not send it). "running" alone is only its heartbeat
  const cubeFastLive = () => CubeFast.driving();                                                       // a Fast Run the Automator is driving now
  const cubeDriven = () => Run.wanted() && (!!cfg.tasks.cube.enabled || cubeFastLive());               // the Automator is the one running Cube Suite: started, and the Cube task on or a Fast Run going
  const cubeWorking = (c) => cubeEngine(c) && cubeDriven();                                             // a stopped Automator (or the task off) is not working, whatever Cube Suite does on its own page
  const cubeDot = (c) => { const w = cubeWorking(c); return h('span', { class: 'ma-cd ' + (w ? 'on' : ''), title: w ? 'Working' : cubeEngine(c) ? 'Cube Suite is running on its own, not through the Automator' : 'Not working' }, '●'); };
  const segBar = (cls, items) => h('div', { class: 'ma-sb ' + cls }, ...items);
  const pvpStrip = (pv, big) => {
    if (pv.cap <= 12) return segBar(big ? 'big' : '', Array.from({ length: pv.cap }, (_, i) => h('i', { class: i < pv.joined ? 'f' : '' })));
    const j = Math.min(pv.joined, pv.cap);                           // 40 ticks are unreadable: one proportional bar
    return segBar((big ? 'big ' : '') + 'mt', [h('i', { class: 'f', style: { flex: String(j) } }), h('i', { style: { flex: String(Math.max(0, pv.cap - j)) } })]);
  };
  /* The FFA schedule: Cube Suite's long timeline (rail, progress fill, marker), opened from the "FFA" link on hover or click. It floats, so it takes no room in the card. */
  let ffaPop = null, ffaPin = false, ffaDog = 0;
  function closeFfa() { if (ffaPop) { ffaPop.remove(); ffaPop = null; } ffaPin = false; clearInterval(ffaDog); document.removeEventListener('mousedown', ffaOut, true); document.removeEventListener('keydown', ffaKey, true); }
  function ffaOut(e) { if (ffaPop && !ffaPop.contains(e.target) && !(e.target.closest && e.target.closest('[data-ffa]'))) closeFfa(); }
  function ffaKey(e) { if (e.key === 'Escape') closeFfa(); }
  function openFfa(anchor, pin) {
    if (ffaPop) { if (pin) ffaPin = true; return; }
    const v = cubeView(); if (!v) return;
    const slots = v.sa.flatMap((n) => n.matches.map((m) => ({ n: n.node, m }))).sort((a, b) => (a.m.offsetMin != null && b.m.offsetMin != null ? a.m.offsetMin - b.m.offsetMin : (a.m.hour * 60 + a.m.minute) - (b.m.hour * 60 + b.m.minute))), RH = 26;
    const word = { fought: 'done', missed: 'missed', live: 'live', overdue: 'late', upcoming: 'upcoming', unknown: 'not read' }, pcls = { fought: 'd', missed: 'm', live: 'n', overdue: 'o', upcoming: '', unknown: '' };
    const prog = v.ffaProgress, rows = [h('div', { class: 'ma-ftr e' }, h('span', {}), h('span', {}, 'Cube opening'), h('span', {}, 'start'))]
      .concat(slots.map((s) => h('div', { class: 'ma-ftr ' + pcls[s.m.state] }, h('span', { class: 'tm' }, saSlot(s.m)), h('span', {}, 'Node ' + s.n + ' · ' + (s.n === 11 ? 'Final' : 'Match ' + s.m.no)), h('span', { class: 'sx' }, word[s.m.state]))))
      .concat([h('div', { class: 'ma-ftr e' }, h('span', {}), h('span', {}, 'After'), h('span', {}, 'end'))]);
    const el = h('div', { class: 'ma-ffa-pop', role: 'dialog', 'aria-label': 'Shadow army schedule' },
      h('div', { class: 'ma-ffa-h' }, h('span', {}, 'Shadow army nukes - from Cube opening'), h('button', { type: 'button', class: 'ma-ib sm', 'aria-label': 'Close', onclick: closeFfa }, '×')),
      h('div', { class: 'ma-ffa-tl' }, h('div', { class: 'ma-ffa-rail' }), prog != null ? h('div', { class: 'ma-ffa-fill', style: { height: Math.round(prog * RH) + 'px' } }) : null, prog != null ? h('div', { class: 'ma-ffa-mk', style: { top: Math.round(13 + prog * RH - 6) + 'px' } }) : null, ...rows),
      h('p', { class: 'ma-ffa-n' }, prog == null ? 'Cube opening not detected yet.' : 'Each nuke is due that long after the Cube opened. One that is overdue and still open is nuked as soon as it can be.'));
    el.style.visibility = 'hidden'; document.body.append(el); ffaPop = el; ffaPin = !!pin;
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
    el.style.top = Math.max(8, r.bottom + 6 + hh > innerHeight - 8 ? r.top - hh - 6 : r.bottom + 6) + 'px'; el.style.visibility = '';
    el.addEventListener('mouseleave', () => { if (!ffaPin) closeFfa(); });
    document.addEventListener('mousedown', ffaOut, true); document.addEventListener('keydown', ffaKey, true);
    ffaDog = setInterval(() => { if (!ffaPop) return clearInterval(ffaDog); if (!ffaPin && !ffaPop.matches(':hover') && !document.querySelector('[data-ffa]:hover')) closeFfa(); }, 400);   // the tab redraws every few seconds: the link under the mouse is a new element, so mouseleave alone can miss
  }
  const ffaLink = () => h('button', { type: 'button', class: 'ma-ffa', 'data-ffa': '1', title: 'Show the Shadow army nuke schedule', onmouseenter: (e) => openFfa(e.currentTarget, false), onmouseleave: () => { setTimeout(() => { if (!ffaPin && ffaPop && !ffaPop.matches(':hover')) closeFfa(); }, 180); },
    onclick: (e) => { stop(e); if (ffaPop && ffaPin) closeFfa(); else { closeFfa(); openFfa(e.currentTarget, true); } } }, 'every 5 min');
  /* a Cube Suite node pill: [kind, text, until?]. until = when the cooldown ends (Cube Suite 3.7.0+): shown as the time left, counted from the clock on every redraw */
  const cpill = ([k, t, until]) => {
    const left = until > Date.now() ? fmtDur(until - Date.now()) : '', base = String(t).replace(' · ', ' ');
    return h('span', { class: 'ma-pill' + (CUBE_PILL[k] ? ' ' + CUBE_PILL[k] : ''), title: String(t) + (left ? ' · ' + left + ' left' : k === 'cd' ? ' · timer not reported (reload so Cube Suite 3.7.0+ loads)' : '') }, left ? base + ' · ' + left : base);
  };
  function cubePanels(c, v) {
    const pv = v.pvp, nowM = serverMinutes(), pills = ((c.nodes || {}).pvp || []);
    const ffaTxt = pv.ffa ? 'FFA open · cap ' + pv.cap : nowM != null && nowM < CUBE_FFA_MIN ? 'FFA 4:00 PM · in ' + fmtDur((CUBE_FFA_MIN - nowM) * 60000) : 'FFA 4:00 PM';
    const pvp = h('div', { class: 'ma-cp' }, h('div', { class: 'ma-cph' }, h('b', {}, 'PvP'), h('span', {}, ffaTxt)), pvpStrip(pv, true),
      h('p', { class: 'ma-cpl' }, pv.joined + ' of ' + pv.cap + ' joined'), h('div', { class: 'ma-cpills' }, pills.map(cpill)), h('p', { class: 'ma-cpl' }, pv.ffa ? 'Cap stays ' + pv.cap + ' until the next Cube.' : 'Next: FFA 4:00 PM, cap rises to 40.'));
    const nx = saNext(v), t = saTally(v), unread = v.sa.every((n) => !n.read && !n.locked);
    const rows = v.sa.map((n) => { const f = n.matches.filter((m) => m.state === 'fought').length, ms = n.matches.filter((m) => m.state === 'missed').length;
      return h('div', { class: 'ma-cnr' }, h('b', {}, 'N' + n.node),
        n.locked ? h('span', { class: 'lk' }, 'locked') : segBar('sa4', n.matches.map((m) => h('i', { class: SA_CLS[m.state], title: 'Match ' + m.no + ' · ' + saSlot(m) + ' · ' + SA_WORD[m.state] }))),
        h('em', { title: ms ? ms + ' missed' : '' }, ms ? String(ms) : ''), h('span', {}, n.locked ? '' : f + '/' + n.matches.length)); });
    const sa = h('div', { class: 'ma-cp' }, h('div', { class: 'ma-cph' }, h('b', {}, 'Shadow army'), h('span', { title: v.schedClear ? 'Scheduled clear is on' : 'Scheduled clear is off (turn it on in Cube Suite)' }, v.schedClear ? h('i', { class: 'ma-cdot' }) : null, 'Clear ', ffaLink())), ...rows,
      h('p', { class: 'ma-cpl' }, unread ? 'Not read yet' : nx ? 'Next: N' + nx.node + (nx.node === 11 ? ' final' : ' match ' + nx.m.no) + ' · ' + saSlot(nx.m) : 'All slots done' + (t.missed ? ' · ' + t.missed + ' missed' : '')));
    return [h('div', { class: 'ma-cv2' }, pvp, sa)];
  }
  function cubeBody(c) {
    const out = [], v = c.view;
    if (v) out.push(...cubePanels(c, v));
    else if (!c.running) { const lm = CubeMemo.get(), lastNote = lm && lm.ended && lm.instanceId ? ' Last Cube: #' + lm.instanceId + '.' : ''; out.push(note((c.background ? 'Cube Suite has not read the page yet. It reports once its engine has looped.' : 'Cube Suite is not running on this page. It runs on the Cube page, or on any page while Cube is on in Tasks and the Automator is started.') + lastNote)); }
    else if (c.instanceId && !('view' in c)) out.push(note('This Cube Suite is too old to report PvP and Shadow army (needs 3.6.5+). Reload so the new version loads.'));   // no `view` key at all = an older Cube Suite: it will never report them
    else out.push(note(c.instanceId ? 'PvP and Shadow army are not read yet: Cube Suite reports them on its next loop.' : 'No active Cube.' + (cubeClosedInfo() ? ' Last Cube: #' + cubeClosedInfo().id + ' (closed)' + (cubeClosedInfo().n ? ', ' + cubeClosedInfo().n + ' corpse' + (cubeClosedInfo().n === 1 ? '' : 's') + ' still lootable' + (cubeClosedInfo().exp ? ' (' + fmtNum(cubeClosedInfo().exp) + ' EXP)' : '') + ': they are the first the next level-up takes.' : '.') : '') + ' PvP and Shadow army show here while a Cube is open and Cube Suite runs.'));
    return out;
  }
  const cubeSchedOn = (x) => { cfg.cubeFast.enabled = !!x; };                         // the schedule only: no command goes to Cube Suite until the Fast Run itself starts
  const cubeTaskOn = (x) => { cfg.tasks.cube.enabled = !!x; if (Run.wanted()) { if (!x) CubeFast.suspend('task'); cubeSync(); } };   // off during a Fast Run: it is suspended (not ended) and the next beat after switching on hops back into the same Cube   // a standing choice: while the Automator runs the switch acts at once, while stopped Start applies it; never touches the schedule
  function cubeRow() {
    const c = cubeSt();
    return taskRow({ key: 'cube', icon: '🧊', title: 'Cube', tip: 'On: Start turns Cube Suite on (any page), Stop turns it off. Off: the Automator leaves Cube Suite alone. The scheduled fast run (Settings → Cube) has its own switch, but switching this off during a fast run suspends it, and switching it back on picks it up again. PvP and Shadow army: Overview.',
      line: [cubeDot(c), ' ', cubeStatusBits(c, true).join(' · '), cfg.tasks.cube.enabled && !Run.wanted() ? ' · starts with Start' : ''], on: !!cfg.tasks.cube.enabled,
      setOn: cubeTaskOn,
      body: () => [h('div', { class: 'ma-sr-o tm', style: { margin: 0 } }, opt('Tyrant Conclave each Cube', sw(() => cubeTyrantOn(), (v) => { cfg.tasks.cube.tyrant = !!v; if (Run.wanted()) cubeSync(); }, { redraw: false, sm: true }), 'Auto-join + auto-attack node 9 while the Automator runs Cube Suite · Stop turns it off', 'row'))] });
  }
  function tTasks() {
    const out = [], T = cfg.tasks, cur = Engine.current();
    if (!Tab.isMain()) out.push(h('div', { class: 'ma-alert info' }, 'Another tab is the main one and runs the tasks. This tab only shows them.', h('div', {}, btn('Take over this tab', 'soft', () => { Tab.takeOver(); }))));
    if (!Run.tasksOn()) out.push(h('div', { class: 'ma-note' }, Run.wanted() ? '⏸ Halted (signed out): the tasks carry on when you are back.' : '⏹ Stopped: press ▶ Start and the tasks below run.'));
    const check = (id, tip) => ({ icon: '↻', tip, fn: () => { Tasks.poke(id); draw(); } });
    // Fighting
    out.push(caption('Fighting'));
    out.push(tgroup(
      taskRow({ key: 'monsters', icon: '👹', title: 'Monsters', tip: 'Wave and dungeon bosses', on: monstersOn(),
        line: !monstersOn() ? 'Off · the tasks below still run' : cur ? '🎯 ' + cur.name : (cfg.targets.length ? `${cfg.targets.length} ticked · ${STATE_TXT[Status.get()] || Status.get()}` : 'None ticked yet'),
        setOn: (v) => { cfg.tasks.monsters = { enabled: !!v }; if (Run.wanted() && !Run.paused()) { if (v) Kernel.engineStart(true); else { Engine.halt(); Status.set('RUNNING'); } } },   // only the bosses: Start / Stop is the master switch
        action: { icon: '☰', tip: 'Choose bosses', fn: () => go('bosses') } }),
      cubeRow()));
    // Chores
    out.push(caption('Chores'));
    const ms = Merchant.state(), gt = T.graveyard, gNext = gyText(Loot.nextPlan());
    Extract.learnSoon().catch(() => {});
    const xt = T.extract, xm = Extract.mobs(), xs = Extract.state(), xBad = xt.mob && (xs.never[xt.mob] || xs.weak[xt.mob]), xCur = xm.find((m) => m.low === xt.mob);
    const xShort = (n) => String(n).replace(/^(lizardman|general)\s+/i, '').replace(/\s+the\s+.*$/i, '') || n;                // "Lizardman Vanguard" -> "Vanguard", "General Skarn the Radiant Bastion" -> "Skarn"
    const xGroup = (m) => (m.label && !/^Gate /.test(m.label) ? m.label : `Wave ${m.wave}`);
    const xSelect = () => {                                                                                                  // one dropdown, most corpses waiting first; the mobs the game refuses sit apart with the reason
      const ok = xm.filter((m) => !m.skip).sort((a, b) => (b.waiting - a.waiting) || String(a.name).localeCompare(String(b.name))), bad = xm.filter((m) => m.skip);
      const o = (m, dis) => h('option', Object.assign({ value: m.low }, m.low === xt.mob ? { selected: true } : {}, dis ? { disabled: true } : {}), dis ? `${xShort(m.name)} · ${m.skip}` : `${xShort(m.name)} · ${xGroup(m)} · ${m.waiting ? m.waiting + ' waiting' : 'none waiting'}`);
      return h('select', { class: 'ma-in ma-xsel', onclick: stop, onchange: (e) => { xt.mob = e.target.value; saveCfg(); Tasks.poke('extract'); draw(); } },
        h('option', Object.assign({ value: '' }, xt.mob ? {} : { selected: true }), xm.length ? 'Pick a mob…' : 'No mobs seen yet'), ...ok.map((m) => o(m, false)), bad.length ? h('optgroup', { label: 'Refused by the game' }, ...bad.map((m) => o(m, true))) : null);
    };
    out.push(tgroup(
      taskRow({ key: 'guild', icon: '📜', title: 'Adventure Guild', tip: 'Quests: kills, collections and skills', on: T.guild.enabled, line: taskText('guild', T.guild.enabled) || 'Quests: kills, collections and skills',
        setOn: (v) => { T.guild.enabled = v; if (v) Tasks.poke('guild'); else Farm.drop('guild'); }, action: check('guild', 'Check now') }),
      taskRow({ key: 'bp', icon: '🎫', title: 'Battle Pass', tip: 'The pass hunt, farmed for you', on: T.bp.enabled, line: taskText('bp', T.bp.enabled) || 'The pass hunt, farmed for you',
        setOn: (v) => { T.bp.enabled = v; if (v) Tasks.poke('bp'); else Farm.drop('bp'); }, action: check('bp', 'Check now') }),
      taskRow({ key: 'merchant', icon: '🛒', title: 'Merchant', tip: 'Weekly restock · resets Sunday 00:00 server', on: T.merchant.enabled, line: taskText('merchant', T.merchant.enabled) || 'Weekly restock · resets Sunday 00:00 server',
        setOn: (v) => { T.merchant.enabled = v; if (v) Tasks.poke('merchant'); }, action: { icon: '↻', tip: ms.done ? 'Recheck' : 'Buy now', fn: () => { Merchant.reset(); Tasks.poke('merchant'); draw(); } } }),
      taskRow({ key: 'graveyard', icon: '🪦', title: 'Corpse stash', tip: 'Keeps EXP corpses for your next level-ups. Past this many levels\' worth, the next potion is looted instead. So is the next potion whenever a closed dungeon has corpses: those are looted first (then others if needed) until the level rises, because the game auto-loots them when the next dungeon of that type closes', on: gt.enabled,
        line: (gt.enabled ? `keeping ${gt.keepLevels} level${gt.keepLevels === 1 ? '' : 's'}` : 'Keeps EXP corpses for your next level-ups') + (taskText('graveyard', gt.enabled) ? ' · ' + taskText('graveyard', gt.enabled) : ''),
        setOn: (v) => { gt.enabled = !!v; if (v) Tasks.poke('graveyard'); }, action: { icon: '📈', tip: Loot.state.looting ? 'Looting…' : 'Level up now', fn: () => { Loot.scanAndPass().then(() => draw()); draw(); } },
        body: () => [h('div', { class: 'ma-sr-o tm', style: { margin: 0 } }, opt('Keep a stash of', num(() => gt.keepLevels, (n) => { gt.keepLevels = Math.round(n); }, { min: 0, max: 50, unit: 'levels', parse: parseFloat }))), gNext ? note(gNext) : null] }),
      taskRow({ key: 'extract', icon: '☠️', title: 'Extraction', tip: 'Raises a shadow from a dead Grakthar mob', on: xt.enabled,
        line: [taskText('extract', xt.enabled), xCur ? `${xShort(xCur.name)} · ${xCur.waiting} waiting` : ''].filter(Boolean).join(' · ') || (xt.mob ? '' : 'Pick the mob to raise a shadow from'),
        setOn: (v) => { xt.enabled = !!v; if (v) Tasks.poke('extract'); }, action: check('extract', 'Look now'), open: !xt.mob,
        body: () => [h('div', { class: 'ma-sr-o tm', style: { margin: 0 } }, opt('Raise a shadow from', xSelect())),
          xBad ? h('div', { class: 'ma-trow' }, h('div', { class: 'ma-note' }, `⚠️ Refused by the game: ${xs.never[xt.mob] ? 'no shadow form' : 'extraction skill too low'}. Pick another mob.`), btn('Retry', 'soft', () => { Extract.resetSkips(); draw(); })) : null] })));
    return out;
  }

  /* =================================================== OVERVIEW =================================================== */
  const meter = (label, cur, max, cls, known, txt) => {
    const pct = known && max > 0 ? Math.min(100, cur / max * 100) : 0;
    return h('div', { class: 'ma-meter ' + cls }, h('div', { class: 'ma-meter-top' }, h('span', {}, label), h('b', {}, known ? (txt || `${fmtNum(cur)} / ${fmtNum(max)}`) : '—')), h('div', { class: 'ma-bar' }, h('i', { style: { width: pct.toFixed(1) + '%' } })));
  };
  /* ---- account dropdown (top of the panel). Selecting any account switches the visible account page;
   * the selected runner's own Automator panel and settings become active. Auto remains a separate switch. ---- */
  const UIM = { menu: false, note: '', t: 0 };
  const noteFor = (res, pid) => (res && res.ok !== false ? '' : res && res.reason === 'frame-failed' ? 'Could not start ' + Accts.nameOf(pid) + ' inside this tab.' : res && res.reason === 'live-in-your-tab' ? Accts.nameOf(pid) + ' is already open in another normal tab of yours: switch to that tab.' : res && res.reason === 'view-unavailable' ? 'Account view switching is unavailable on this page.' : 'Could not open ' + Accts.nameOf(pid) + '.');
  function say(msg) { UIM.note = msg; clearTimeout(UIM.t); if (msg) UIM.t = setTimeout(() => { UIM.note = ''; draw(); }, 7000); }
  function openAcct(pid) { let res = null; try { res = Accts.openRunner(pid); } catch (_) { res = { ok: false, reason: 'error' }; } UIM.menu = false; say(noteFor(res || { ok: false }, pid)); draw(); }
  function viewAcct(pid) {
    let res = null; const name = Accts.nameOf(pid);
    try {
      const row = Accts.list().find((x) => x.pid === String(pid));
      // A runner that never reported has no Automator panel to switch to: "click to inspect" shows its page as it is, with a way back (Core.runners.inspect).
      if (row && row.failed && Core.runners && Core.runners.inspect) res = Core.runners.inspect(pid, { path: '/stats.php', name, failed: row.failed });      // it said why it failed: show that page now, do not wait for a report
      else if (row && notReporting(row) && Core.runners && Core.runners.inspect) res = Core.runners.inspect(pid, { path: '/stats.php', name });
      else res = Core.runners && Core.runners.view ? Core.runners.view(pid, { path: '/stats.php', name, addon: ID }) : { ok: false, reason: 'view-unavailable' };
    } catch (_) { res = { ok: false, reason: 'error' }; }
    UIM.menu = false;
    if (!res || res.ok === false) say(noteFor(res || { ok: false }, pid));
    else if (res.pending && !(Core.runners.viewing && String(Core.runners.viewing()) === String(pid))) say('Opening ' + name + '… a first start can take a minute.');   // the page is not switched until that runner has reported: say so instead of looking dead
    else say('');
    draw();
  }
  // view() gave up waiting (the runner never reported, or its Automator panel never opened): say so on the panel the user is still looking at
  if (typeof Core.on === 'function') Core.on('runners:view-failed', (e) => { const pid = String((e && e.pid) || ''); if (!pid) return; say(Accts.nameOf(pid) + (e.reason === 'failed' ? ' failed to start: ' + String(e.message || '').slice(0, 200) + ' Click it to see the page.' : e.reason === 'panel-not-ready' ? ': its Automator panel did not open in time. Click the account to try again.' : ' did not report in time. Click it to inspect the page.')); draw(); });
  const accDot = (r) => (r.self ? (Run.wanted() ? 'running' : '') : !r.open ? (r.auto || r.framePending ? 'waiting' : 'none') : /FIGHT|RUN|DUEL|SCAN|GRAVE|SWITCH|PLAN|FARM/.test(r.state || '') ? 'running' : r.auto ? 'waiting' : '');
  // A cold start (the loader, runner-boot.js, Core, the sign-in and the first page, all over the network) can take a good while: the line says "slow" after 20 s and only calls
  // the runner lost after a minute with no heartbeat. Core.runners.notReportingMs is the same number, so the two never disagree.
  const SLOW_START_MS = 20000, notReporting = (r) => !!r.framePending && !r.coreReady && r.frameAge > ((Core.runners && Core.runners.notReportingMs) || 60000);
  // one short status line per account (the dropdown and the Accounts card share it)
  function acctLine(r) {
    if (!r.self && r.failed) return 'Runner failed to start · click to see why';
    if (!r.self && !r.open) return r.framePending ? (notReporting(r) ? 'Runner not reporting · click to inspect' : r.frameAge > SLOW_START_MS ? 'Starting… slow, still waiting' : 'Starting…') : r.auto ? 'Auto on · starting runner' : 'Not running';
    if (!r.self && r.open && r.coreReady && !r.state && !r.boss && !r.line && !r.sess) return r.auto ? 'Runner online · waiting for Automator' : 'Runner online · Auto off';
    if (r.sess === 'signedout') return 'Signed out · resumes by itself';
    if (r.sess) return 'Paused · ' + r.sess;
    if (r.boss) return 'Attacking ' + r.boss + ' · ' + r.pct + '%';
    return (STATE_TXT[r.state] || r.state || (r.auto ? 'Waiting' : 'Stopped'));
  }
  function acctBar() {
    let rows = []; try { rows = Accts.list(); } catch (_) { return null; }
    if (rows.length < 2) return null;
    const me = rows.find((r) => r.self) || rows[0];
    return h('div', { class: 'ma-acc' },
      h('button', { type: 'button', class: 'ma-acc-trig', title: 'Switch the Automator view to another account', onclick: () => { UIM.menu = !UIM.menu; draw(); } }, h('i', { class: 'ma-dot ' + accDot(me) }), 'as ' + me.name, h('span', {}, UIM.menu ? '▴' : '▾')),
      UIM.menu ? h('div', { class: 'ma-acc-menu' }, rows.map((r) => h('button', { type: 'button', class: 'ma-acc-it' + (r.self ? ' self' : ''), 'data-pid': r.pid, onclick: () => { if (r.self) { UIM.menu = false; draw(); } else viewAcct(r.pid); } },
        h('i', { class: 'ma-dot ' + accDot(r) }), h('span', { class: 'ma-acc-t' }, h('b', {}, r.name), h('small', {}, acctLine(r))), r.self ? h('i', { class: 'ma-tag' }, 'viewing') : null))) : null,
      UIM.note ? h('div', { class: 'ma-alert info ma-acc-note', title: 'Click to dismiss', onclick: () => { say(''); draw(); } }, UIM.note) : null);
  }
  // the dropdown lives in Core's title row (next to the close button), not on a row of its own
  function mountBar(bar) {
    const card = root.closest('.core-modal-card'), head = card && card.querySelector('.core-modal-head'), host = head || root;
    host.querySelectorAll(':scope > .ma-acc').forEach((e) => e.remove());
    if (!bar) return;
    if (head) head.insertBefore(bar, head.lastElementChild); else root.prepend(bar);
  }

  /* Settings: copy / send between accounts. Pull = bring one account's groups into THIS one, push = send this account's groups to others. */
  const CP = { open: false, dir: 'pull', src: '', dst: [], g: {} };
  function copyCard() {
    let accts = []; try { accts = Accts.list(); } catch (_) { return null; }
    const me = Accts.mine(), others = accts.filter((a) => !a.self);
    if (!me || !others.length) return null;
    if (CP.dir === 'pull' && !others.some((o) => o.pid === CP.src)) CP.src = others[0].pid;
    CP.dst = CP.dst.filter((p) => others.some((o) => o.pid === p));
    const last = Copy.last();
    const head = h('div', { class: 'ma-trow' }, h('b', { style: { flex: 1, fontSize: '12.5px' } }, '⧉ Copy settings'),
      last ? btn('↶ Undo last copy', 'soft', () => { const n = Copy.undo(); say(n ? 'Put ' + n + ' setting group' + (n === 1 ? '' : 's') + ' back.' : ''); draw(); }) : null,
      btn(CP.open ? 'Close' : 'Copy…', CP.open ? 'soft' : '', () => { CP.open = !CP.open; draw(); }));
    if (!CP.open) return h('div', { class: 'ma-card' }, head);
    const pull = CP.dir === 'pull', srcPid = pull ? CP.src : me, dsts = pull ? [me] : CP.dst;
    const rows = dsts.length ? Copy.diff(srcPid, dsts) : Copy.groups.map((g) => ({ k: g.k, label: g.label, tab: g.tab, n: 0, of: 0, src: '', dst: '' }));
    const ticked = (r) => r.n > 0 && CP.g[r.k] !== false, nOn = rows.filter(ticked).length;
    const pickBtn = (a) => { const on = pull ? CP.src === a.pid : CP.dst.includes(a.pid); return h('button', { type: 'button', class: 'ma-chip' + (on ? ' on' : ''), onclick: () => { if (pull) CP.src = a.pid; else CP.dst = on ? CP.dst.filter((p) => p !== a.pid) : CP.dst.concat(a.pid); draw(); } }, a.name); };
    return h('div', { class: 'ma-card' }, head,
      h('div', { class: 'ma-seg', style: { margin: '8px 0 6px' } },
        h('button', { type: 'button', class: 'ma-seg-btn' + (pull ? ' on' : ''), onclick: () => { CP.dir = 'pull'; draw(); } }, 'Pull into ' + accts.find((a) => a.self).name),
        h('button', { type: 'button', class: 'ma-seg-btn' + (pull ? '' : ' on'), onclick: () => { CP.dir = 'push'; draw(); } }, 'Push to…')),
      h('div', { class: 'ma-chips', style: { marginBottom: '6px' } }, h('span', { class: 'ma-note', style: { margin: '5px 6px 0 0' } }, pull ? 'from' : 'to'), others.map(pickBtn)),
      !pull && !CP.dst.length ? h('div', { class: 'ma-note' }, 'Pick one or more accounts.') : rows.map((r) => h('div', { class: 'ma-cr' + (r.n ? '' : ' same'), 'data-g': r.k },
        h('label', { class: 'ma-sw sm' }, h('input', { type: 'checkbox', checked: ticked(r) ? true : null, disabled: r.n ? null : true, onchange: (e) => { CP.g[r.k] = e.target.checked; draw(); } }), h('span', { class: 'ma-sl' })),
        h('div', { class: 't' }, h('b', {}, r.label + ' '), h('small', {}, pull ? (r.n ? r.dst + ' → ' + r.src : 'same · ' + r.src) : (r.n ? r.src + ' · differs on ' + r.n + ' of ' + r.of : 'already the same · ' + r.src))))),
      h('div', { class: 'ma-actions', style: { marginTop: '6px' } }, btn(nOn ? (pull ? 'Apply ' + nOn + ' group' + (nOn === 1 ? '' : 's') + ' here' : 'Send ' + nOn + ' group' + (nOn === 1 ? '' : 's') + ' to ' + dsts.length + ' account' + (dsts.length === 1 ? '' : 's')) : 'Nothing to copy', nOn ? 'success' : 'soft', () => {
        if (!nOn) return;
        const keys = rows.filter(ticked).map((r) => r.k), res = Copy.apply(srcPid, dsts, keys);
        log('⧉ copied ' + res.groups + ' setting group' + (res.groups === 1 ? '' : 's') + (pull ? ' from ' + esc(Accts.nameOf(srcPid)) + ' into this account' : ' to ' + dsts.map((p) => esc(Accts.nameOf(p))).join(', ')), 'ok');
        CP.open = false; CP.g = {}; say('Copied ' + res.groups + ' setting group' + (res.groups === 1 ? '' : 's') + (res.accounts > 1 ? ' to ' + res.accounts + ' accounts' : '') + '. A runner picks it up by itself.'); draw();
      })),
      h('div', { class: 'ma-note' }, 'Never copied: sign-in details, player ID, gear / pet / crystal picks and loadouts (they belong to one account\'s items). A runner picks the change up by itself.'));
  }

  /* Overview: one row per account (this one included): dot, name, tags, what it is doing (the boss and how far it is), a small bar, the Auto switch.
   * Clicking another account's row brings its isolated runner page and its own Automator panel into view; Auto remains a separate switch. */
  function accountsCard() {
    let rows = []; try { rows = Accts.list(); } catch (_) { return null; }
    if (rows.length < 2 && !rows.some((r) => r.runner)) return null;
    const on = rows.filter((r) => r.auto).length;
    const sum = h('span', { class: 'ma-acc-sum' }, rows.map((r) => h('i', { class: 'ma-dot ' + accDot(r) })), h('span', {}, `${on} of ${rows.length} auto on`));
    const tags = (r) => [r.self ? h('i', { class: 'ma-tag me' }, 'this tab') : r.open ? h('i', { class: 'ma-tag' }, r.runner ? 'in this tab' : 'open tab') : null, r.self ? h('i', { class: 'ma-tag' }, 'viewing') : null];
    return fold('ov:accounts', true, ['👥 Accounts'], () => [
      ...rows.map((r) => h('div', { class: 'ma-q ma-ar' + (r.self ? ' self' : ''), 'data-pid': r.pid, title: r.self ? null : 'View as ' + r.name, onclick: r.self ? null : () => viewAcct(r.pid) },
        h('span', { class: 'ma-ico' }, h('i', { class: 'ma-dot ' + accDot(r) })),
        h('div', { class: 'ma-q-n' }, h('b', {}, r.name, ...tags(r)), h('small', { title: r.line || null }, acctLine(r))),
        h('span', { class: 'ma-ar-bar' }, h('div', { class: 'ma-bar' + (r.boss && r.pct >= 100 ? ' done' : '') }, h('i', { style: { width: (r.boss ? Math.max(0, Math.min(100, r.pct)) : 0) + '%' } }))),
        r.self ? sw(() => Run.wanted(), (v) => { if (v) Run.start(); else Run.stop('stopped from the panel'); }, { redraw: false })
               : sw(() => r.auto, (v) => { const res = Accts.setAuto(r.pid, v); say(noteFor(res, r.pid)); draw(); }))),
    ], { aside: sum });
  }

  function tHome() {
    const st = Status.get(), cur = Engine.current(), out = [];
    const gi = Guard.info(); if (gi.faulted || gi.lastInfo) out.push(h('div', { class: 'ma-alert' }, '🔒 ' + (gi.lastInfo || gi.faulted) + (gi.lastInfo === 'unconfigured' ? ' — add a login source (Account Switcher) or sign in by hand' : '')));
    if (!Tab.isMain()) out.push(h('div', { class: 'ma-alert info' }, 'Another tab is the main one and does the attacking. This tab only shows what it is doing.', h('div', {}, btn('Take over this tab', 'soft', () => { Tab.takeOver(); }))));

    // hero: what it is doing right now
    let nextIn = null; try { const n = Scan.nextDueIn(); if (Number.isFinite(n)) nextIn = n; } catch (_) { /* */ }
    if (cur) {
      const ev = Board.get(cur.low) || {}, cap = bossCap(cur.low), dmg = Math.max(0, Math.max(ev.userDmg || 0, Board.dealt(cur)) - Board.base(cur.low)), bw = Work.get('build'), pct = bw && bw.total ? pctOf({ done: bw.done + 0.5, total: bw.total }) : cap > 0 ? Math.min(100, dmg / cap * 100) : 0;
      out.push(h('div', { class: 'ma-hero' }, h('div', { class: 'ma-hero-top' }, avatar(cur.name, ev.icon, { size: 'lg', boss: true }),
        h('div', { class: 'ma-hero-t' }, h('div', { class: 'ma-state' }, h('i', { class: 'ma-dot ' + dotOf(st) }), STATE_TXT[st] || st), h('div', { class: 'ma-hero-name' }, cur.name), h('div', { class: 'ma-hero-sub' }, bw ? `🎒 ${bw.step || bw.label}${bw.total > 1 ? ` · step ${Math.min(bw.done + 1, bw.total)} of ${bw.total}` : ''}${bw.phases > 1 ? ` · part ${bw.phase} of ${bw.phases}` : ''}` : `${fmtNum(dmg)} of ${fmtNum(cap)} damage · ${pct.toFixed(0)}%`))),
        h('div', { class: 'ma-bar' + (!bw && pct >= 100 ? ' done' : '') }, h('i', { style: { width: pct.toFixed(1) + '%' } }))));
    } else {
      const l = Diag.last(), why = l.reason && l.reason !== 'no-target' ? `${l.reason}${l.detail ? ' — ' + l.detail : ''}` : '', wk = Work.get('build') || Work.get('scan'), ow = wk ? null : otherWork(), idle = !wk && !ow ? idleLine() : '';
      out.push(h('div', { class: 'ma-hero' }, h('div', { class: 'ma-hero-top' }, h('span', { class: 'ma-ico', style: { width: '50px', height: '50px', fontSize: '24px', borderRadius: '13px' } }, wk ? (st === 'GRAVEYARD' ? '🪦' : st === 'SWITCHING' ? '🎒' : st === 'PLANNING' ? '🧭' : '🔎') : ow ? ow.icon : Run.wanted() ? '⏳' : '💤'),
        h('div', { class: 'ma-hero-t' }, h('div', { class: 'ma-state' }, h('i', { class: 'ma-dot ' + stateView(st).dot }), stateView(st).txt),
          h('div', { class: 'ma-hero-name' }, wk ? wk.label : ow ? ow.name : idle && Run.wanted() ? idle : !cfg.targets.length && !idle ? 'No bosses selected' : Run.wanted() ? 'No tasks right now' : 'Ready when you are'),
          h('div', { class: 'ma-hero-sub' }, wk ? (wk.total ? `${wk.step ? wk.step + ' · ' : ''}Step ${Math.min(wk.done + 1, wk.total)} of ${wk.total}${wk.phases > 1 ? ` · part ${wk.phase} of ${wk.phases}` : ''}` : 'One moment…') : ow ? ow.sub + (cfg.targets.length && nextIn != null ? ` · no boss up (next look in ${fmtDur(nextIn)})` : '') : idle && Run.wanted() ? 'No tasks right now' + (nextIn != null ? ' · next check in ' + fmtDur(nextIn) : '') + (why ? ' · last skip: ' + why : '') : !cfg.targets.length ? 'Pick what to farm in the Bosses tab.' : Run.wanted() && nextIn != null ? 'Next check in ' + fmtDur(nextIn) + (why ? ' · last skip: ' + why : '') : (why ? 'Last skip: ' + why : 'Press Start to begin.')))),
        wk && wk.total ? h('div', { class: 'ma-bar' }, h('i', { style: { width: pctOf({ done: wk.done + (wk.step ? 0.5 : 0), total: wk.total }).toFixed(1) + '%' } })) : null));
    }

    // vitals
    const xp = Me.expPct();
    out.push(h('div', { class: 'ma-vitals', style: { marginTop: '8px', marginBottom: 0 } },
      meter('HP', Me.hp, Me.maxHp, 'hp', Me.hpKnown), meter('Stam', Me.stam(), Me.maxStam(), 'st', Me.stamKnown()),
      meter('Mana', Me.mp, Me.maxMp, 'mp', Me.mpKnown), meter('Lv ' + (Me.level() || '?'), xp || 0, 100, 'xp', xp != null, xp != null ? xp.toFixed(1) + '%' : '')));
    const acc = accountsCard(); if (acc) out.push(acc);

    // bosses being farmed: a one-line summary, the ones that are up right now, and everything else folded away
    const sel = selectedEntries();
    const go2 = (def) => () => { ui.bsec = def.kind === 'wave' ? 'waves' : 'dungeons'; ui.sel = def.low; go('bosses'); };
    const rows = sel.map((def) => { const [txt, kind] = entryState(def); return { def, txt, kind, live: (Roster.members(def).find((m) => { const e = Board.get(m.low); return e && e.alive; }) || def).low }; });
    const isUp = (r) => r.kind === 'ok' || r.txt === 'needs duel';                                   // up and under its cap, or waiting on a duel
    const upNow = rows.filter(isUp), rest = rows.filter((r) => !isUp(r));
    const bigRow = (r) => {
      const def = r.def, ev = Board.get(r.live) || {}, cap = bossCap(r.live), dmg = Math.max(0, (ev.userDmg || 0) - Board.base(r.live)), swarm = def.kind === 'dungeon-swarm';
      return h('div', { class: 'ma-q', onclick: go2(def) }, avatar(def.name, ev.icon || iconOfBoss(def.low), { boss: true }),
        h('div', { class: 'ma-q-n' }, h('b', {}, def.name), swarm ? null : h('div', { class: 'ma-bar' + (cap > 0 && dmg >= cap ? ' done' : '') }, h('i', { style: { width: (cap > 0 ? Math.min(100, dmg / cap * 100) : 0).toFixed(1) + '%' } })), swarm ? null : h('small', {}, `${fmtNum(dmg)} / ${fmtNum(cap)}`)), pill(r.txt, r.kind));
    };
    const miniRow = (r) => h('div', { class: 'ma-mini', title: r.def.name, onclick: go2(r.def) }, avatar(r.def.name, iconOfBoss(r.live), { size: 'xs' }), h('div', {}, h('b', {}, nameOf(r.def)), h('small', { class: 'st-' + (r.kind || 'x') }, r.txt)));
    const tally = (k, label) => { const n = rest.filter((r) => k(r)).length; return n ? pill(`${n} ${label}`, k === isCapped ? 'cap' : k === isWait ? 'blue' : 'warn') : null; };
    const isCapped = (r) => r.kind === 'cap', isWait = (r) => r.kind === 'blue' || r.kind === '' , isOther = (r) => !isCapped(r) && !isWait(r);
    const few = rows.length <= 6, all = isOpen('ov:rest', false);
    out.push(fold('ov:targets', true, ['🎯 Bosses to farm', h('small', {}, sel.length ? `${sel.length} selected · ${upNow.length} up` : '')], () => {
      if (!sel.length) return [h('div', { class: 'ma-empty', style: { margin: '8px 0 0' } }, 'Nothing to farm yet.', h('div', {}, btn('Choose bosses', '', () => go('bosses'))))];
      if (few) return rows.map(bigRow);
      const body = [];
      body.push(upNow.length ? h('div', {}, upNow.map(bigRow)) : h('div', { class: 'ma-note', style: { margin: '8px 3px 2px' } }, 'None of them is up right now.'));
      if (rest.length) {
        body.push(h('div', { class: 'ma-sum' }, tally(isCapped, 'capped'), tally(isWait, 'waiting'), tally(isOther, 'other'),
          h('button', { type: 'button', class: 'ma-link', onclick: () => { ui.open['ov:rest'] = !all; saveUi(); draw(); } }, (all ? '▾ hide ' : '▸ show ') + rest.length)));
        if (all) body.push(h('div', { class: 'ma-minis' }, rest.map(miniRow)));
      }
      return body;
    }));

    // the other tasks: one collapsible each, only for the ones that are switched on
    const tcfg = cfg.tasks;
    const stPill = (i) => pill({ run: 'working', warn: 'check', err: 'error' }[i.state] || 'idle', { run: 'blue', warn: 'warn', err: 'err' }[i.state] || 'ok');   // "ok" and "idle" both mean nothing to do now: one word
    const barRow = (ico, name, cur2, tot, sub, pl) => h('div', { class: 'ma-q' }, h('span', { class: 'ma-ico' }, ico), h('div', { class: 'ma-q-n' }, h('b', {}, name), tot > 0 ? h('div', { class: 'ma-bar' + (cur2 >= tot ? ' done' : '') }, h('i', { style: { width: Math.min(100, cur2 / tot * 100).toFixed(1) + '%' } })) : null, sub ? h('small', {}, sub) : null), pl || null);
    const KIND = { kill: ['⚔️', 'kill'], collect: ['📦', 'collect'], skill: ['✨', 'skill'] };
    // One row per quest, as it always was: name, kind, mob / progress and a state pill. What needs you comes first, the cooldowns last (soonest first),
    // each with its own time left (counted from the server clock on every redraw). The row has no click target: the Tasks tab owns the settings.
    const guildRows = (board) => {
      const now = nowMs(), left = (q) => q.cooldown && q.cdTs > 0 ? Math.max(0, q.cdTs * 1000 - now) : 0;
      const rank = (q) => q.done ? 0 : q.active ? 1 : q.queued ? 2 : q.available ? 3 : q.cooldown ? 5 : 4;
      return board.slice().sort((a, b) => rank(a) - rank(b) || (rank(a) === 5 ? (left(a) || 1e15) - (left(b) || 1e15) : 0)).map((q) => {
        const k = KIND[q.kind] || ['📜', q.kind || 'quest'], cd = left(q);
        const sub = [k[1], q.kind === 'kill' && q.mob ? `${q.mob} ≥ ${fmtNum(q.minDmg)}` : '', q.total ? `${fmtNum(q.cur || 0)} / ${fmtNum(q.total)}` : ''].filter(Boolean).join(' · ');
        const txt = q.done ? 'hand it in' : q.active ? 'active' : q.cooldown ? (cd ? 'cooldown ' + fmtDur(cd) : 'cooldown') : q.available ? 'available' : q.queued ? 'queued' : q.note ? (/finish or abandon/i.test(q.note) ? 'waiting' : q.note.slice(0, 28)) : '—';
        return barRow(k[0], q.name, q.cur || 0, q.total || 0, sub, pill(txt, q.done ? 'ok' : q.active || q.queued ? 'blue' : q.cooldown ? '' : 'warn'));
      });
    };
    if (tcfg.guild.enabled) {
      const gi = Tasks.info('guild'), board = Array.isArray(gi.board) ? gi.board : [], act = board.filter((q) => q.active || q.done);
      out.push(fold('ov:guild', true, ['📜 Adventure Guild', h('small', {}, act.length ? `${act.length} in progress` : board.length ? 'nothing in progress' : '')], () => [
        ...guildRows(board),
        tStatus('guild'), nextNote('guild')], { aside: stPill(gi) }));
    }
    if (tcfg.bp.enabled) {
      const bi = Tasks.info('bp');
      out.push(fold('ov:bp', true, ['🎫 Battle Pass', h('small', {}, bi.total ? `hunt ${bi.have || 0} / ${bi.total}` : '')], () => [
        bi.total ? barRow('🎫', 'Hunt', bi.have || 0, bi.total, `${fmtNum(bi.have || 0)} / ${fmtNum(bi.total)}`, null) : null, tStatus('bp'), nextNote('bp')], { aside: stPill(bi) }));
    }
    if (tcfg.merchant.enabled) {
      const mi = Tasks.info('merchant'), mst = Merchant.state(), shop = Array.isArray(mst.shop) ? mst.shop : [];
      const tally = (src) => { const xs = shop.filter((x) => x.src === src), units = xs.reduce((n, x) => n + x.limit, 0), got = xs.reduce((n, x) => n + Math.min(x.bought, x.limit), 0), full = xs.filter((x) => x.bought >= x.limit).length, cost = xs.reduce((n, x) => n + Math.max(0, x.limit - x.bought) * x.price, 0); return { n: xs.length, units, got, full, cost }; };
      const shopRow = (ico, name, t) => !t.n ? null : barRow(ico, name, t.got, t.units, `${t.full}/${t.n} items bought · ${fmtNum(t.got)} / ${fmtNum(t.units)} units${t.cost ? ' · ' + fmtNum(t.cost) + ' gold to finish' : ''}`, pill(t.got >= t.units ? 'bought' : fmtNum(t.units - t.got) + ' left', t.got >= t.units ? 'ok' : 'warn'));
      const wm = tally('merch'), dm = tally('damon');
      out.push(fold('ov:merchant', true, ['🛒 Merchant', h('small', {}, mst.done ? 'bought this week' : wm.n + dm.n ? `${wm.got + dm.got} / ${wm.units + dm.units} units${mst.gold != null ? ' · ' + fmtNum(mst.gold) + ' gold' : ''}` : '')], () => [
        shopRow('🛒', 'Weekly Merchant', wm), shopRow('🏛️', "Damon's shop", dm),
        mst.spent || mst.bought ? note(`This week: ${fmtNum(mst.bought || 0)} purchase${mst.bought === 1 ? '' : 's'} for ${fmtNum(mst.spent || 0)} gold.`) : null, tStatus('merchant'), nextNote('merchant')], { aside: stPill(mi) }));
    }
    if (tcfg.graveyard.enabled) {
      const gi = Tasks.info('graveyard'), left = Loot.state.rows.filter((r) => r.needsLoot !== false).length;
      out.push(fold('ov:graveyard', true, ['🪦 Corpse stash', h('small', {}, left ? `${left} corpse${left === 1 ? '' : 's'} waiting` : '')], () => [tStatus('graveyard'), nextNote('graveyard')], { aside: stPill(gi) }));
    }
    if (tcfg.extract.enabled) {
      const ei = Tasks.info('extract'), es = Extract.state();
      out.push(fold('ov:extract', true, ['☠️ Extraction', h('small', {}, ei.queued ? `${ei.queued} waiting` : es.got ? `${es.got} extracted` : '')], () => [
        tStatus('extract'), nextNote('extract'), ...es.last.slice(0, 3).map((x) => note(`${x.shadow}${x.stars ? ' ' + x.stars : ''} · from ${x.mob} · ${ago(x.at)}`))], { aside: stPill(ei) }));
    }
    const cs = cubeSt();
    if (cs || cfg.cubeFast.enabled) out.push(fold('ov:cube', true, ['🧊 Cube', h('small', {}, cubeStatusBits(cs, false).join(' · '))], () => cs ? cubeBody(cs) : [note('Cube Suite is not loaded on this page, so PvP and Shadow army cannot be read here. The scheduled fast run needs it too.')], { aside: stPill({ state: cubeWorking(cs) ? 'run' : 'idle' }) }));   // always there while Cube Suite is loaded (it used to vanish when no Cube was open and the switches were off)
    if (tcfg.guild.enabled || tcfg.bp.enabled) {
      const F = Farm.info(), md = Farm.mode();
      out.push(fold('ov:farm', true, ['🌾 Auto-Farm', h('small', {}, Farm.busy() ? (Farm.line() || 'running') : md.kind === 'auto' ? '' : 'attack path')], () => [
        h('div', { class: 'ma-note' }, !Farm.busy() && md.kind === 'hand' ? md.why + ' — using the normal attack path' : (Farm.busy() ? '' : 'idle · ') + `${F.ids} monster id${F.ids === 1 ? '' : 's'} known · ${F.runs} run${F.runs === 1 ? '' : 's'} this session${F.demands ? ' · ' + F.demands + ' request' + (F.demands === 1 ? '' : 's') + ' waiting' : ''}`),
        ...Object.values(F.skipped).map((x) => note('⚠️ ' + x)),
        F.snap && F.snap.left && F.snap.left.length ? note('⚠️ could not put back: ' + F.snap.left.join(', ')) : null], { aside: stPill({ state: Farm.busy() ? 'run' : F.snap && F.snap.left && F.snap.left.length ? 'warn' : 'idle' }) }));
    }

    // numbers
    const up = Date.now() - (stats.started || Date.now()), ap = Presets.summary();
    out.push(fold('ov:session', false, '📊 This session', () => [h('div', { class: 'ma-stats', style: { marginTop: '8px' } }, [['⚔️ Hits', stats.hits, 'Attacks landed this session'], ['💥 DMG', fmtNum(stats.dmg), 'Total damage dealt this session'], ['🧪 STAM', stats.stamA + stats.stamB, 'Stamina potions used this session'], ['💊 HP', stats.hpUses, 'HP potions used this session'], ['💧 MP', stats.mpRefills, 'Mana potions used this session'], ['⏱ Up', fmtDur(up), 'Time since the automator started this session']].map(([k, v, tip]) => h('div', { class: 'ma-stat', title: tip }, k, h('b', {}, v)))),
      ap && ap !== '—' ? note('🎒 Equipped by Automator: ' + ap) : null]));
    out.push(h('div', { class: 'ma-actions', style: { marginTop: '12px' } }, btn('🔄 Refresh bosses', 'soft', () => Engine.scanNow()), btn('Clear skips', 'soft', () => { Engine.clearSkips(); Diag.clear(); draw(); })));
    return out;
  }

  /* ==================================================== BOSSES ==================================================== */
  function scheduleEditor(low) {
    const o = cfg.bosses[low] || {}, list = Array.isArray(o.schedule) ? o.schedule : [], now = serverMinutes(), base = baseCapOf(low);
    const sortSave = () => { ovr(low).schedule.sort((a, b) => toMin(a.at) - toMin(b.at)); saveCfg(); draw(); };
    const act = now != null ? list.indexOf(capNow(low).row) : -1;   // the row bossCap() is on right now (-1 = the default)
    const nxt = nextChange(low), inTxt = (m) => (m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min');
    const rows = list.map((b, i) => h('div', { class: 'ma-srow' + (i === act ? ' now' : '') },
      timePicker(b.at, (at) => { ovr(low).schedule[i].at = at; sortSave(); }), h('span', { class: 'arrow' }, '→'),
      num(() => b.cap, (n) => { ovr(low).schedule[i].cap = n; saveCfg(); }, { fmt: fmtNum }),
      h('button', { type: 'button', class: 'ma-x', title: 'Remove', onclick: (e) => { stop(e); ovr(low).schedule.splice(i, 1); if (!ovr(low).schedule.length) delete ovr(low).schedule; saveCfg(); draw(); } }, '✕')));
    return h('div', { class: 'ma-sched' },
      h('div', { class: 'ma-sub-h' }, 'Server clock', h('span', { class: 'sp' }), h('small', { style: { whiteSpace: 'nowrap' } }, now != null ? fmtClock(now) + ' IST' : 'not read yet')),
      rows.length ? rows : h('div', { class: 'ma-note', style: { margin: '2px 0 6px' } }, 'Change the cap at set times of the day (server clock, IST, daily). Each new dungeon starts from the cap for the current time.'),
      rows.length ? h('div', { class: 'ma-note', style: { margin: '4px 2px 6px' } }, now == null ? 'Waiting for the server clock (open any game page).' : nxt ? `${act < 0 ? `Now at the default, ${fmtNum(base)}. ` : ''}Next change at ${fmtClock(nxt.t)} → ${fmtNum(nxt.cap)}, in ${inTxt(nxt.t - now)}.` : 'No more changes today. A dungeon still running at midnight keeps this cap until a new one starts.') : null,
      h('button', { type: 'button', class: 'ma-add', onclick: (e) => { stop(e); const t = now != null ? hhmm((Math.floor(now / 60) + 1) * 60) : '12:00'; (ovr(low).schedule = ovr(low).schedule || []).push({ at: t, cap: bossCap(low) }); sortSave(); } }, '+ Add a cap change'));
  }
  /* ---- the picker under a boss row: ONE flat card, no tabs, nothing to scroll through.
   *      Gear / Crystal / Pet = three dropdowns side by side (one tap to switch), then the damage cap: the number, one chip per loot requirement. ---- */
  const KIND_ICO = { gear: '⚔️', crystal: '💎', pet: '🐾' };
  const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const lvTxt = (n) => 'Lv ' + Number(n).toLocaleString('en-US');
  const presetOpts = (k) => Presets.list(k).map((p) => [p.id, p.name]);
  const loadoutGrid = (pick) => h('div', { class: 'ma-ld' }, Presets.pickKinds().map((k) => h('div', {}, h('label', {}, (KIND_ICO[k] || '🎒') + ' ' + cap1(k)), pick(k))));
  function bossLoadout(low) {                                        // this boss's own pick; "Default" = whatever the Loadout card gives it
    const o = cfg.bosses[low] || {}, AB = cfg.autoBuild || {};
    const t = { low };
    return loadoutGrid((k) => {
      const d = Presets.defaultPick(k), dp = d ? Presets.list(k).find((x) => x.id === String(d)) : null;
      const auto = k === 'crystal' ? Presets.crystalAuto(low, t) : Presets.autoFor(low, t), saved = !!(AB.enabled && Presets.available('best')) && !d;
      const dflt = auto ? 'Default · 🤖 Auto' : d ? 'Default · ' + (dp ? dp.name : d) : saved ? 'Default · keep equipped' : 'Default';
      return dropdown([['', dflt], ['__keep', 'Keep equipped'], ...presetOpts(k)], o[k] || '', (v) => { if (v) ovr(low)[k] = v; else delete ovr(low)[k]; Presets.forget(); Planner.reset(); });
    });
  }

  /* DAMAGE: the number, then one card per loot level: the damage it takes, with the loot it unlocks as pictures. Tap a card to cap there; bright = the cap reaches it. */
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
  function lootIcon(name) {
    const src = iconUrl(LootData.icon(name)), fb = () => h('span', { class: 'ma-ti-fb', style: { background: hueOf(String(name).toLowerCase()) } }, initials(name));
    return src ? imgTag(src, '', fb) : fb();
  }
  function damageBlock(low, io) {                                    // io = { get, set } for something that is not a roster boss (a cube mob); a boss uses its own cap override
    const cur = () => (io ? io.get() : baseCap(low)), put = (v) => { if (io) io.set(v); else ovr(low).cap = v; }, who = io ? 'monster' : 'boss';
    const base = cur(), info = LootData.src(low);
    const exp = info && info.expCapDmg > 0 ? info.expCapDmg : 0;
    const rungs = LootData.tiers(low).map((t) => ({ req: t.req, items: t.items, ph: t.ph, exp: t.req === exp })), later = LootData.tiers(low, true), own = LootData.ownPhase(low);
    if (exp && !rungs.some((r) => r.exp)) { rungs.push({ req: exp, items: [], exp: true }); rungs.sort((a, b) => a.req - b.req); }
    const pctTxt = info && info.expCapPct != null ? ` (${info.expCapPct}%)` : '';
    const setCap = (v) => (e) => { stop(e); put(v); saveCfg(); draw(); };
    const reached = rungs.filter((r) => r.req <= base).length, rl = io ? null : Relics.info(low);
    const head = h('div', { class: 'ma-capbar' }, num(() => cur(), (n) => { put(n); draw(); }, { fmt: fmtNum, w: 84 }),
      h('div', { class: 'ma-capmeta' },
        info && info.levelReq ? pill(lvTxt(info.levelReq)) : null,
        rl && rl.have != null ? h('span', { title: `${rl.relic}: ${rl.have}/10 (each relic adds 5% damage, 10 = full)` }, pill(`✨ ${rl.have}/10 · ${rl.pct}% dmg`, rl.short ? 'warn' : 'ok')) : null,
        info && info.expCapPct != null ? pill(`EXP cap ${info.expCapPct}%`, 'xp') : null,
        rungs.length && base > 0 ? pill(`${reached}/${rungs.length} levels`, reached === rungs.length ? 'ok' : '') : null,
        exp && base > 0 ? h('small', {}, base >= exp ? '★ EXP cap reached' : '★ EXP cap needs +' + short(exp - base)) : null,
        h('small', {}, '0 = skip')));
    if (!rungs.length) {
      return [head, chips([[1e8, '100M'], [5e8, '500M'], [1e9, '1B'], [2e9, '2B'], [3e9, '3B'], [5e9, '5B']], base, (v) => { put(v); }),
        h('div', { class: 'ma-what' }, base <= 0 ? `Cap 0: this ${who} is skipped.` : !info ? (io ? 'No loot ladder for this monster yet: it fills in after its loot is read (a corpse looted, or Scan bosses). The number and chips work now.' : LootScan.available ? 'No loot data yet. Press Scan bosses at the top to read it.' : 'No loot data for this boss yet.') : '')];
    }
    const topReq = rungs[rungs.length - 1].req;
    const at = new Map();                                              // item -> every level that drops it (for the hover text)
    rungs.forEach((r) => r.items.forEach((nm) => { const e = at.get(nm) || []; e.push(r.req); at.set(nm, e); }));
    // a loot ladder: one row per level; levels the cap reaches are bright, the rest are greyed out
    const rows = rungs.map((r) => {
      const MAXT = 12, tiles = r.items.slice(0, MAXT).map((nm) => h('span', { class: 'ma-it' + (r.ph.includes(nm) ? ' ph' : ''), title: `${nm}${r.ph.includes(nm) ? ' (phase loot: only damage dealt in this phase counts)' : ''}\nDrops at ${at.get(nm).map(short).join(' · ')} damage` }, h('span', { class: 'ma-ti' }, lootIcon(nm)), h('em', {}, nm)));
      if (r.items.length > MAXT) tiles.push(h('span', { class: 'ma-it', title: r.items.slice(MAXT).join(', ') }, h('span', { class: 'ma-ti more' }, '+' + (r.items.length - MAXT))));
      return h('div', { class: 'ma-rg' + (r.req <= base ? ' got' : '') + (r.req === base ? ' on' : '') + (r.exp ? ' exp' : ''), title: `Cap at ${fmtNum(r.req)}` + (r.items.length ? ': ' + r.items.join(', ') : ''), onclick: setCap(r.req) },
        h('span', { class: 'ma-rg-n' }),
        h('div', { class: 'ma-rg-b' }, h('span', { class: 'ma-rg-v' }, h('b', {}, short(r.req)), r.exp ? h('span', { class: 'ma-lvx', title: `Reaches the EXP cap${pctTxt}` }, '★') : null)),
        tiles.length ? h('div', { class: 'ma-rg-i' }, tiles) : h('span', { class: 'ma-none' }, 'EXP cap'));
    });
    // loot of a later phase is on this form too, but locked: only damage dealt in THAT phase unlocks it (like the lock on the battle page)
    const lockRows = later.length ? [h('div', { class: 'ma-lockh' }, `🔒 Phase ${later[0].gp > 2 ? later[0].gp - 1 : later[0].gp} loot · only damage dealt in that phase counts`),
      h('div', { class: 'ma-rgs' }, later.map((r) => h('div', { class: 'ma-rg lock', title: `Needs ${fmtNum(r.req)} damage dealt in that phase: ${r.items.join(', ')}` },
        h('span', { class: 'ma-rg-n' }), h('div', { class: 'ma-rg-b' }, h('span', { class: 'ma-rg-v' }, h('b', {}, short(r.req)), h('span', {}, '🔒'))),
        h('div', { class: 'ma-rg-i' }, r.items.slice(0, 12).map((nm) => h('span', { class: 'ma-it', title: nm }, h('span', { class: 'ma-ti' }, lootIcon(nm)), h('em', {}, nm))))))) ] : [];
    return [head, h('div', { class: 'ma-rgs' }, rows), ...lockRows, own > 1 ? h('div', { class: 'ma-what' }, 'This phase\'s cap counts only damage dealt in this phase (earlier phases are not counted).') : null,
      base <= 0 ? h('div', { class: 'ma-what' }, `Cap 0: this ${who} is skipped.`) : base > topReq ? h('div', { class: 'ma-what' }, `Above the top level (${short(topReq)}): the extra damage adds nothing.`) : null];
  }
  function placeOf(m) {
    if (m.kind === 'wave') { const l = bossLoc(m.low); return l ? `Gate ${l.gate} · Wave ${l.wave}` : ''; }
    return (m.dtype === 'easy' || m.kind === 'dungeon-swarm' ? 'Shadowbridge' : 'Castle') + (m.terr ? ' · ' + m.terr : m.locationId ? ' · location ' + m.locationId : m.locationIds ? ' · locations ' + m.locationIds.join(' + ') : '');
  }
  /* a boss the loot scan added (not in the built-in list): remove it, and the scan will not bring it back */
  function removeAdded(defs) {
    defs.forEach((def) => Roster.members(def).slice().forEach((m) => {
      LootData.dismiss(m.low); Roster.remove(m.low);
      cfg.targets = cfg.targets.filter((l) => l !== m.low); delete cfg.bosses[m.low];
    }));
    if (ui.sel && !Roster.get(ui.sel)) { ui.sel = ''; saveUi(); }
    saveCfg(); Engine.poke(true); draw();
  }
  function bossEditor(def) {
    const ms = Roster.members(def), idx = Math.min(phaseSel[def.low] || 0, ms.length - 1), m = ms[idx], low = m.low, o = cfg.bosses[low] || {}, kinds = Presets.pickKinds();
    const sched = Array.isArray(o.schedule) && o.schedule.length > 0, tOpen = isOpen('time', sched), [txt, kind] = entryState(def), place = placeOf(m);
    const timedBtn = m.kind !== 'wave' ? h('button', { type: 'button', class: 'ma-timed-bar' + (tOpen ? ' open' : ''), onclick: () => { ui.open.time = !tOpen; saveUi(); draw(); } }, h('span', {}, '⏰ Timed cap' + (sched ? ' · ' + o.schedule.length + ' set' + (serverMinutes() != null ? ' · now ' + short(bossCap(low)) : '') : '')), h('i', {}, tOpen ? '▾' : '▸')) : null;
    const resetBtn = Object.keys(o).length ? h('button', { type: 'button', class: 'ma-link', onclick: () => { delete cfg.bosses[low]; saveCfg(); draw(); } }, '↺ Reset') : null;
    const copyBtn = kinds.length ? h('button', { type: 'button', class: 'ma-link', title: 'Give other bosses this boss’s gear / crystal / pet picks', onclick: (e) => { stop(e); startBulk(def, low); } }, '⧉ Copy loadout to…') : null;
    const removeBtn = def.fromScan ? h('button', { type: 'button', class: 'ma-link warn', title: 'The boss scan added this boss. Remove it from the list (a rescan will not bring it back).', onclick: (e) => { stop(e); removeAdded([def]); } }, '🗑 Remove') : null;
    return h('div', { class: 'ma-ed' },
      h('div', { class: 'ma-ed-h' }, h('div', { class: 'ma-ed-t' }, h('b', { title: m.name }, m.name), place ? h('small', {}, place) : null), pill(txt, kind),
        h('button', { type: 'button', class: 'ma-x', title: 'Close', onclick: (e) => { stop(e); ui.sel = ''; saveUi(); draw(); } }, '✕')),
      ms.length > 1 ? h('div', { style: { margin: '0 0 6px' } }, seg(ms.map((x, i) => [i, 'Phase ' + (i + 1), x.name]), idx, (v) => { phaseSel[def.low] = v; }, { full: true })) : null,
      Presets.pickKinds().length ? bossLoadout(low) : null,
      caption('🎯 Damage cap'), ...damageBlock(low),
      timedBtn, m.kind !== 'wave' && tOpen ? scheduleEditor(low) : null,
      resetBtn || removeBtn || copyBtn ? h('div', { class: 'ma-reset' }, h('span', { class: 'sp' }), copyBtn, resetBtn, removeBtn) : null);
  }
  /* ---- Loadout: the one place for how builds are chosen ---------------------------------------------------------------
   * The default gear / crystal / pet presets, plus one 🤖 Auto best button (top right): the engine picks gear + pets for each boss, crystals and
   * sigils follow. Fewest build changes and putting your build back are always on. "Apply to several bosses" opens the tick-and-apply bar. */
  const ageTxt = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
  let restoring = false, restoreMsg = '', restoreMsgAt = 0;
  function originRow() {
    const o = Presets.origin.get();
    if (!o) { restoreMsg = ''; restoreMsgAt = 0; return null; }
    if (restoreMsgAt && restoreMsgAt !== o.at) { restoreMsg = ''; restoreMsgAt = 0; }  // a later build gets a fresh message, never an old restore result
    const parts = [o.sel ? 'gear + pets' : '', o.crystals ? 'crystals' : '', (o.moves || []).length ? 'sigils' : ''].filter(Boolean).join(', ');
    const retry = Number(o.retryAt || 0) > Date.now() ? 'automatic retry scheduled' : 'automatic restore pending';
    return h('div', { class: 'ma-origin' },
      h('div', { class: 'ma-origin-r' },
        h('div', { class: 'ma-origin-t' }, h('b', {}, '📌 Saved build'), h('small', {}, `${ageTxt(o.at)} · before ${o.boss || 'the first boss'} · ${parts} · ${retry}`)),
        h('div', { class: 'ma-origin-b' },
          btn(restoring ? 'Restoring…' : '↩ Restore', 'success', () => { if (restoring) return; restoring = true; restoreMsg = ''; restoreMsgAt = o.at; draw(); Presets.restore('you asked').then((r) => { restoreMsg = r.ok ? '✅ ' + r.message : '⚠️ ' + r.message; }).finally(() => { restoring = false; draw(); }); }),
          h('button', { type: 'button', class: 'ma-link', title: 'Throw the saved build away: it will not be put back', onclick: () => { Presets.origin.clear(); restoreMsg = ''; restoreMsgAt = 0; draw(); } }, 'Forget'))),
      restoreMsg ? h('div', { class: 'ma-note', style: { margin: '6px 0 0' } }, restoreMsg) : null);
  }
  function loadoutPanel() {
    const AB = cfg.autoBuild, has = Presets.available('best'), kinds = Presets.pickKinds(), reset = () => { Presets.forget(); Planner.reset(); };
    const auto = has && AB.enabled;
    const body = [];
    if (!has) body.push(note('🤖 Auto needs the Build Engine addon, and it is not loaded.'));
    body.push(note(auto ? 'Best gear, pets, crystals and sigils for every boss, dungeons included. Your build is put back when nothing is left to fight.' : 'Equipped before every boss without its own pick. Your build is put back when nothing is left to fight.'));
    if (kinds.length) body.push(loadoutGrid((k) => {
      const off = auto && (k !== 'crystal' || AB.crystals !== false);           // Auto is choosing it: the dropdown says so instead of showing a preset
      const AUTO_TIP = { gear: 'Auto: the Build Engine equips the best gear for each boss.', pet: 'Auto: the Build Engine picks the best pets for each boss; sigils follow them.', crystal: 'Auto: best attack crystals assigned on whatever gear is equipped.' };
      return dropdown(off ? [['', '🤖 Auto']] : [['', 'Keep equipped'], ...presetOpts(k)], off ? '' : (cfg.loadout || {})[k] || '', (v) => { cfg.loadout = cfg.loadout || {}; if (v) cfg.loadout[k] = v; else delete cfg.loadout[k]; reset(); }, off, AUTO_TIP[k] || 'Auto is choosing this for every boss.');
    }));
    else body.push(note('No gear / crystal / pet preset addon is loaded.'));
    const o = originRow(); if (o) body.push(o);
    const autoBtn = h('div', { class: 'ma-seg' }, h('button', { type: 'button', disabled: !has || null, title: has ? 'Picks the best gear, pets, crystals and sigils for each boss, so the presets are off' : 'Needs the Build Engine addon', class: 'ma-seg-btn' + (auto ? ' on' : ''), onclick: (e) => { stop(e); if (!has) return; AB.enabled = !AB.enabled; if (AB.enabled && BK.on) { endBulk(); } reset(); saveCfg(); draw(); } }, '🤖 Auto'));
    const picks = kinds.filter((k) => cfg.loadout && cfg.loadout[k]);     // the presets above that are set: that is what there is to give to other bosses
    if (!auto && picks.length) body.push(h('div', { class: 'ma-actions ma-block' }, btn('Apply these to several bosses…', 'success', () => { BK.on = true; BK.sel = new Set(); BK.pick = {}; BK.cap = ''; BK.msg = ''; BK.from = ''; BK.ph = null; picks.forEach((k) => { BK.pick[k] = String(cfg.loadout[k]); }); ui.sel = ''; saveUi(); draw(); })));   // nothing set (or Auto on) = nothing to apply, no button
    return h('div', { class: 'ma-card' }, h('div', { class: 'ma-card-h' }, h('span', { class: 'ma-ico' }, '🎒'), h('div', { class: 'ma-card-t' }, h('b', {}, 'Loadout'), h('small', {}, 'How a boss gets its gear, pets, crystals and sigils')), autoBtn), h('div', { style: { marginTop: '9px' } }, ...body));
  }

  /* a boss as a bubble: avatar (dot = state), short name, cap · state, switch. Tap it to select it (one at a time) and open its editor. */
  const nameOf = (d) => (d.kind === 'dungeon-swarm' ? d.name : /vizier/i.test(d.name) ? 'Vizier' : splitName(d.name)[0]);   // shorthand for every boss (wave + dungeon); only the normal dungeon mobs (Gribbles etc.) keep the full name
  function splitName(n) {
    n = String(n || ''); const c = n.indexOf(',');
    if (c > 0) return [n.slice(0, c).trim(), n.slice(c + 1).trim()];
    const m = /^(.+?)\s+(the\s.+)$/i.exec(n);                         // "Oceanus The Water Titan" -> Oceanus | The Water Titan
    return m && !/\bof$/i.test(m[1]) ? [m[1], m[2]] : [n, ''];
  }
  const loadoutBits = (def) => {                                     // "build: auto best · gear: PVE Full SS" for the first phase that has its own picks
    const kinds = Presets.pickKinds();
    for (const m of Roster.members(def)) {
      const o = cfg.bosses[m.low]; if (!o) continue;
      const a = [...kinds.filter((k) => o[k]).map((k) => k + ': ' + (o[k] === '__keep' ? 'keep equipped' : (Presets.list(k).find((x) => x.id === String(o[k])) || { name: o[k] }).name))];
      if (a.length) return a;
    }
    return [];
  };
  function bubble(def) {
    const pickMode = BK.on, picked = pickMode && BK.sel.has(def.low);
    const on = isOn(def), op = !pickMode && ui.sel === def.low, ms = Roster.members(def), cap = bossCap(def.low), [txt, kind] = entryState(def), nx = nextChange(def.low), ld = loadoutBits(def);
    const loc = def.kind === 'wave' ? '' : def.locationId ? 'Loc ' + def.locationId : def.locationIds ? 'Loc ' + def.locationIds.join('/') : '';
    const rl = Relics.info(def.low), bits = [h('span', { class: 'capv' }, cap > 0 ? 'cap ' + short(cap) : 'skipped'), rl && rl.short ? h('span', { class: 'ma-rl', title: `${rl.relic}: ${rl.have}/10 — only ${rl.pct}% of your damage gets through` }, `✨ ${rl.pct}%`) : '', nx ? `→ ${short(nx.cap)} ${fmtClock(nx.t)}` : '', ld.length ? h('span', { title: ld.join('\n') }, '🎒') : '', loc, on && !(cap <= 0 && txt === 'skipped') ? h('span', { class: 'st-' + (kind || 'x') }, txt) : ''].filter(Boolean);   // cap 0 already says "skipped": not twice
    const sub = []; bits.forEach((b, i) => { if (i) sub.push(' · '); sub.push(b); });
    return h('div', { class: 'ma-bb' + (on ? ' on' : '') + (op ? ' open' : '') + (picked ? ' pick' : '') + (rl && rl.short ? ' rlw' : ''), title: def.name + (ld.length ? '\n' + ld.join('\n') : ''),
      onclick: pickMode ? () => toggleSel([def]) : () => { ui.sel = op ? '' : def.low; saveUi(); draw(); if (!op) setTimeout(() => { const e = root && root.querySelector('.ma-ed'); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 40); } },
      avatar(def.name, iconOfBoss(def.low), { boss: true, dot: on ? kind || 'x' : '' }),
      h('div', { class: 'ma-bb-n' }, ms.length > 1 ? h('b', { class: 'ph' }, h('span', { class: 'nm' }, nameOf(def)), h('span', { class: 'ma-phn' }, ms.length + ' phases')) : h('b', {}, nameOf(def)), h('small', {}, ...sub)),   // "N phases" sits next to the name, so the cap and the state keep the room
      pickMode ? h('span', { class: 'ma-ck' }, picked ? '✓' : '') : sw(() => on, (v) => setMany([def], v), { sm: true, redraw: false }));
  }
  /* one row = a label (W12 for a wave, L6 for a dungeon territory) + its bosses as bubbles */
  function rowOf(label, defs, wv) {
    const open = BK.on ? [] : defs.filter((d) => ui.sel === d.low), all = defs.every(isOn), allPick = BK.on && defs.every((d) => BK.sel.has(d.low)), anyPick = BK.on && defs.some((d) => BK.sel.has(d.low));
    const lab = wv ? h('div', { class: 'ma-wv-l' + ((BK.on ? anyPick : defs.some(isOn)) ? ' on' : ''), title: BK.on ? `${allPick ? 'Untick' : 'Tick'} every boss of this wave` : `Switch every boss of this wave ${all ? 'off' : 'on'}`, onclick: () => { if (BK.on) toggleSel(defs); else setMany(defs, !all); } }, h('b', {}, wv.wave ? 'W' + wv.wave : '?'), h('small', { title: label }, label)) : null;
    return h('div', { class: 'ma-wv', style: wv ? null : { gridTemplateColumns: 'minmax(0,1fr)' } }, lab, h('div', { class: 'ma-grid' }, defs.map(bubble)), ...open.map(bossEditor));
  }

  /* ---- select mode: tick several bosses, choose gear / crystal / pet / cap once, apply to every ticked boss ---- */
  const selCount = () => { let n = 0; BK.sel.forEach((l) => { if (Roster.get(l)) n++; }); return n; };
  function toggleSel(defs, force) {
    const on = force != null ? force : !defs.every((d) => BK.sel.has(d.low));
    defs.forEach((d) => { if (on) BK.sel.add(d.low); else BK.sel.delete(d.low); });
    BK.msg = ''; draw();
  }
  function startBulk(def, low) {                                      // from a boss's editor: carry its picks over, then tick the bosses to give them to
    const o = cfg.bosses[low || def.low] || {};
    BK.on = true; BK.sel = new Set(); BK.pick = {}; BK.cap = ''; BK.msg = ''; BK.from = def.name;
    Presets.pickKinds().forEach((k) => { if (o[k]) BK.pick[k] = o[k]; });
    const cp = baseCapOf(low || def.low); if (cp > 0) { BK.cap = 'num'; BK.n = cp; } else if (cp === 0) BK.cap = 'skip';      // its damage cap is copied too (tap the chip again to leave it out)
    const ms = Roster.members(def); BK.ph = ms.length > 1 ? ms.map((m) => { const mo = cfg.bosses[m.low] || {}, r = { cap: baseCapOf(m.low) }; Presets.pickKinds().forEach((k) => { if (mo[k]) r[k] = mo[k]; }); return r; }) : null;   // a boss with phases: each phase goes to the same phase of the target
    ui.sel = ''; saveUi(); draw();
    setTimeout(() => { const e = root && root.querySelector('.ma-bulk'); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 40);
  }
  function endBulk() { BK.on = false; BK.ph = null; BK.sel = new Set(); BK.pick = {}; BK.cap = ''; BK.msg = ''; BK.from = ''; draw(); }
  const bulkChanges = () => Presets.pickKinds().filter((k) => BK.pick[k]).length + (BK.cap ? 1 : 0);
  function applyBulk() {
    const defs = [...BK.sel].map((l) => Roster.get(l)).filter(Boolean), kinds = Presets.pickKinds(), did = new Set(), mode = BK.cap; let capDefs = 0, noExp = 0;
    defs.forEach((def) => {
      let capped = false;
      Roster.members(def).forEach((m, i) => {                                                            // every phase of the boss gets it (phase by phase when the copied boss has phases)
        const o = ovr(m.low), sp = BK.ph && BK.ph[Math.min(i, BK.ph.length - 1)], pk = sp || BK.pick, md = sp ? (sp.cap > 0 ? 'num' : sp.cap === 0 ? 'skip' : '') : mode, nn = sp ? sp.cap : BK.n;
        kinds.forEach((k) => { const v = pk[k]; if (!v) return; if (v === '__default') delete o[k]; else o[k] = v; did.add(k); });
        if (md === 'max') { delete o.cap; capped = true; }
        else if (md === 'skip') { o.cap = 0; capped = true; }
        else if (md === 'num') { o.cap = Math.max(0, Math.round(nn) || 0); capped = true; }
        else if (md === 'exp') { const i = LootData.of(m.low); if (i && i.expCapDmg > 0) { o.cap = i.expCapDmg; capped = true; } }
        if (!Object.keys(o).length) delete cfg.bosses[m.low];
      });
      if (capped) capDefs++; else if (mode === 'exp') noExp++;
    });
    saveCfg(); Engine.poke(true);
    const parts = [...did]; if (capDefs) parts.push('cap' + (capDefs < defs.length ? ` (${capDefs} of ${defs.length})` : '')); const cnt = defs.length;
    BK.msg = parts.length ? `✅ ${parts.join(' + ')} applied to ${cnt} boss${cnt === 1 ? '' : 'es'}` + (noExp ? ` · ${noExp} ${noExp === 1 ? 'has' : 'have'} no EXP cap data, so ${noExp === 1 ? 'its' : 'their'} cap was left alone` : '') : '⚠ nothing changed' + (noExp ? ': none of them has EXP cap data (scan the loot first)' : '');
    BK.sel = new Set();                                                // ready for the next bosses: the copied loadout / cap / phases stay until Cancel, so Apply goes green again as soon as one is ticked
    draw();
  }
  function bulkBar(sec) {
    const kinds = Presets.pickKinds(), n = selCount(), chg = bulkChanges();
    const lnk = (label, title, fn) => h('button', { type: 'button', class: 'ma-link', title, onclick: (e) => { stop(e); fn(); } }, label);
    // one dropdown per loadout kind: the unset state IS "no change" and wears the kind's name, so no labels and no "Leave as is"
    const pickBox = (k) => {
      const ico = KIND_ICO[k] || '🎒', cur = BK.pick[k] || '', opts = [['__default', 'Default loadout'], ['__keep', 'Keep equipped'], ...presetOpts(k)];
      return h('select', { class: 'ma-in' + (cur ? ' chg' : ''), title: cap1(k) + ': ' + (cur ? 'will change' : 'no change'), onclick: stop, onchange: (e) => { if (e.target.value) BK.pick[k] = e.target.value; else delete BK.pick[k]; BK.ph = null; BK.msg = ''; draw(); } },
        h('option', { value: '' }, 'No change'), ...opts.map(([v, l]) => h('option', Object.assign({ value: v }, String(v) === String(cur) ? { selected: true } : {}), l)));
    };
    const capChip = (v, label, tip) => h('button', { type: 'button', title: tip, class: 'ma-chip' + (BK.cap === v ? ' on' : ''), onclick: (e) => { stop(e); BK.cap = BK.cap === v ? '' : v; BK.ph = null; BK.msg = ''; draw(); } }, label);   // tap again to clear
    const plan = [...kinds.filter((k) => BK.pick[k]).map((k) => { const o = [['__default', 'default loadout'], ['__keep', 'keep equipped'], ...presetOpts(k)].find(([v]) => v === BK.pick[k]); return `${cap1(k)} → ${o ? o[1] : '…'}`; }),
      ...(BK.cap ? [{ max: 'Cap → max loot', exp: 'Cap → EXP cap', skip: 'Cap → skip', num: 'Cap → ' + fmtNum(BK.n) }[BK.cap]] : [])].join(' · ');
    const ok = n && chg, go = btn(ok ? `Apply to ${n} boss${n === 1 ? '' : 'es'}` : 'Apply', ok ? 'success' : 'soft', applyBulk); go.disabled = !ok;   // greyed out until there is something to apply; Cancel is the way out
    return h('div', { class: 'ma-bulk' },
      h('div', { class: 'ma-card-h' }, h('span', { class: 'ma-ico' }, '🎒'),
        h('div', { class: 'ma-card-t' }, h('b', {}, BK.from ? `Copy from ${BK.from}` : 'Apply to several bosses'), h('small', {}, n ? `${n} boss${n === 1 ? '' : 'es'} selected` : 'Tap bosses below to select them')),
        btn('Cancel', 'soft', endBulk)),
      h('div', { class: 'ma-bk-h' }, h('span', { class: 'ma-bk-l' }, 'Select'),
        lnk('All shown', 'Select every boss in the list below (it follows the filter)', () => toggleSel(shownDefs(sec), true)),
        lnk('Farming', 'Select the bosses that are switched on', () => toggleSel(Roster.list.filter((d) => Roster.canon(d) === d && isOn(d)), true)),
        lnk('None', 'Clear the selection', () => toggleSel([...BK.sel].map((l) => Roster.get(l)).filter(Boolean), false))),
      BK.from ? h('div', { class: 'ma-bk-from' }, `Loadout and cap copied from ${BK.from}${BK.ph ? ', phase by phase' : ''}. Select the bosses that should get it.`) : null,
      kinds.length ? loadoutGrid(pickBox) : null,
      h('div', { class: 'ma-bk-cap' }, h('label', {}, '🎯 Cap'),
        capChip('max', 'Max loot', 'Cap at the highest loot level'), capChip('exp', 'EXP cap', 'Cap at the damage that reaches the EXP cap'), capChip('skip', 'Skip', 'Cap 0: the boss is skipped'), capChip('num', 'Set…', 'Type a number'),
        BK.cap === 'num' ? num(() => BK.n, (v) => { BK.n = v; BK.ph = null; }, { fmt: fmtNum, w: 90 }) : null),
      h('div', { class: 'ma-bk-go' }, go, h('span', {}, BK.msg || (plan ? plan + (n ? '' : ' · now select bosses') : 'Pick a cap or a loadout to apply. Anything you leave alone stays as it is.'))));
  }
  function waveGroups(defs) {
    const groups = new Map();
    defs.forEach((def) => {
      const l = bossLoc(def.low), w = WaveMap.of(l && l.gate, l && l.wave);
      let g = groups.get(w.group.id); if (!g) groups.set(w.group.id, (g = Object.assign({}, w.group, { waves: new Map(), defs: [] })));
      let wv = g.waves.get(w.key); if (!wv) g.waves.set(w.key, (wv = { gate: l && l.gate, wave: l && l.wave, label: w.label, defs: [] }));
      wv.defs.push(def); g.defs.push(def);
    });
    return [...groups.values()].sort((a, b) => a.order - b.order).map((g) => {
      const waves = [...g.waves.values()].sort((a, b) => (a.gate || 0) - (b.gate || 0) || (a.wave || 0) - (b.wave || 0)); waves.forEach((wv) => wv.defs.sort((a, b) => rIdx(a.low) - rIdx(b.low)));
      const nums = waves.map((x) => x.wave).filter(Boolean);
      const sub = g.id === 'other' ? g.sub : nums.length > 1 ? `${g.sub} · waves ${Math.min(...nums)}–${Math.max(...nums)}` : nums.length ? `${g.sub} · wave ${nums[0]}` : g.sub;
      return Object.assign(g, { waves, sub });
    });
  }
  function dungeonGroups(defs) {
    const isShadow = (d) => d.kind === 'dungeon-swarm' || d.dtype === 'easy', locOf = (d) => d.locationId || (d.locationIds || [0])[0] || 0;
    const sort = (a) => a.slice().sort((x, y) => (x.extra ? 1 : 0) - (y.extra ? 1 : 0) || locOf(x) - locOf(y) || rIdx(x.low) - rIdx(y.low));     // Gribbles, the boss, then the others
    return [{ id: 'castle', title: 'Castle', ico: '🏰', sub: 'hard', defs: sort(defs.filter((d) => !isShadow(d))) }, { id: 'shadow', title: 'Shadowbridge', ico: '🌉', sub: 'easy', defs: sort(defs.filter(isShadow)) }].filter((g) => g.defs.length);
  }
  const shownDefs = (sec) => {                                        // the bosses the list shows right now (this section, after the filter)
    const f = (ui.filter || '').trim().toLowerCase();
    return Roster.list.filter((d) => Roster.canon(d) === d && (sec === 'dungeons' ? d.kind !== 'wave' && Kernel.isOn('dungeons') : d.kind === 'wave') && (!f || Roster.members(d).some((m) => m.name.toLowerCase().includes(f))));
  };
  /* ---- the Cube in the Dungeons list. PvP and SA run by themselves, so here they are INFO only: one line of pills each (Cube Suite's own node states, status().nodes).
     The PvE rooms are the part you steer, and they look like Castle / Shadowbridge: a bubble per room with an on / off switch, tap it for its mobs and caps,
     everything that is profile-wide sits in one fold above them. ---- */
  const CUBE_ROOMS = ['Gate Prism', 'Ash Lane', 'Crown Lens', 'Zenith Lock'];   // the PvE rooms (fixed ids in Cube Suite): listed even when nothing is live
  const cubePillName = (t) => String(t).split(' · ')[0];
  const cubeRoomNames = (d = cubePveGet()) => (d && Array.isArray(d.nodes) && d.nodes.length ? d.nodes.map((n) => n.label) : CUBE_ROOMS);
  const cubeNodeCount = () => cubeRoomNames().length;
  /* ---- PvE damage settings (Cube Suite's PvE profile for the current mode: cube.pve.get / cube.pve.set): damage mode, fixed cap, and per mob: ticked + cap ---- */
  const PVE_MODES = [['exp', 'EXP cap'], ['fixed', 'Fixed cap (all mobs)'], ['monster', 'Per-mob caps'], ['loot', 'Full loot unlock']];   // + ['scheduled', ...] on the Normal profile: same names as Cube Suite's panel
  const PVE_RULES = [['exp', 'EXP cap'], ['loot', 'Loot unlock'], ['cap', 'Damage number']];   // a mob's OWN stop rule (Cube Suite 3.7.0+): overrides the stop condition for that mob only
  const PVE_QUICK = [[1e8, '100M'], [5e8, '500M'], [1e9, '1B'], [2e9, '2B'], [5e9, '5B']];
  const PVE_MODE_HINT = { exp: 'Stops at each mob\'s server EXP cap. No setup needed.', fixed: 'One damage cap for all mobs. 0 = no limit.', monster: 'Per-mob caps below. 0 = skip that mob.', loot: 'Stops once you\'ve hit the DMG req for the rarest drop on each mob.', scheduled: 'Different caps at different times of day. Tap a room below to set its times.' };
  const cubePveSet = (o) => {
    if (!Core.has('cube.pve.set')) { log('⚠️ Cube Suite is too old for PvE settings: reload so 3.6.1+ loads', 'warn'); return Promise.resolve(); }
    return Promise.resolve(Core.call('cube.pve.set', ui.cubeProf ? Object.assign({ profile: ui.cubeProf }, o) : o)).then((r) => { if (r && r.ok === false) log('⚠️ Cube Suite: ' + esc(r.message || 'refused'), 'warn'); draw(); }).catch((e) => log('⚠️ Cube Suite: ' + esc((e && e.message) || e), 'warn'));
  };
  /* Scheduled stop condition, one room: the times are edited HERE through cube.pve.set (Cube Suite 3.6.1+), not on the Cube page. A row applies from its time until the next one;
     "Default" applies before the first. Rows keep Cube Suite's own order (idx), the list shows them sorted. */
  const SCHED_MODES = [['exp', 'EXP cap'], ['fixed', 'Fixed cap'], ['loot', 'Loot unlock'], ['monster', 'Per-mob'], ['skip', 'Skip']];
  function cubePveSchedule(node) {
    if (!Array.isArray(node.schedule)) return note(node.schedule === null ? 'Timed caps are not part of Fast Run.' : 'Needs Cube Suite 3.6.1+ to set the times here (reload so the new version loads).');
    const list = node.schedule, nodeId = node.id, n = list.length, now = serverMinutes();
    const set = (idx, o) => cubePveSet({ schedule: Object.assign({ nodeId, idx }, o) });
    const minOf = (e) => e.hour * 60 + e.minute;
    const timed = list.map((e, idx) => ({ e, idx })).filter((x) => !x.e.noTime).sort((a, b) => minOf(a.e) - minOf(b.e));
    const def = list.findIndex((e) => e.noTime);
    let act = now == null ? -1 : def;                                                // the row in force right now: the latest time already passed, else the default
    if (now != null) for (const x of timed) if (now >= minOf(x.e)) act = x.idx;
    const rows = (def >= 0 ? [{ e: list[def], idx: def }] : []).concat(timed);
    const row = ({ e, idx }) => h('div', { class: 'ma-srow' + (idx === act ? ' now' : '') },
      e.noTime ? h('div', { class: 'ma-time' }, h('span', { class: 't', title: 'Applies until the first time below' }, 'Default'))
        : timePicker(hhmm(minOf(e)), (at) => { const [hr, mi] = at.split(':').map(Number); set(idx, { hour: hr, minute: mi }); }),
      h('span', { class: 'arrow' }, '→'),
      h('div', { style: { display: 'flex', gap: '6px', minWidth: 0 } },
        dropdown(SCHED_MODES, e.mode, (v) => { set(idx, { mode: v }); }),
        e.mode === 'fixed' ? num(() => e.fixedCap, (v) => { set(idx, { fixedCap: v }); }, { w: 64, min: 0, fmt: pveFmt, parse: parseCap }) : null),
      h('button', { type: 'button', class: 'ma-x', title: 'Remove', onclick: (ev) => { stop(ev); set(idx, { remove: true }); } }, '✕'));
    const addTime = (ev) => { stop(ev); const hr = now != null ? (Math.floor(now / 60) + 1) % 24 : 12; cubePveSet({ schedule: { nodeId, add: true } }).then(() => cubePveSet({ schedule: { nodeId, idx: n, hour: hr, minute: 0 } })); };
    const addDefault = (ev) => { stop(ev); cubePveSet({ schedule: { nodeId, add: true } }).then(() => cubePveSet({ schedule: { nodeId, idx: n, noTime: true } })); };
    const waitUntil = def < 0 && timed.length && now != null && act < 0 ? fmtClock(minOf(timed[0].e)) : '';
    return h('div', { class: 'ma-sched' },
      h('div', { class: 'ma-sub-h' }, 'Timed caps', h('span', { class: 'sp' }), h('small', { style: { whiteSpace: 'nowrap' } }, now != null ? 'server ' + fmtClock(now) : 'server clock not read yet')),
      rows.length ? rows.map(row) : note('No times set: this room is not fought while Scheduled is on.'),
      rows.length ? note(waitUntil ? `Nothing is fought here until ${waitUntil}. Add a default to fight earlier.` : 'Each row applies from its time until the next one.') : null,
      list.some((e) => e.mode === 'monster') ? note('Per-mob rows copy the per-mob table; fine-tune each time on the Cube page.') : null,
      h('div', { style: { display: 'flex', gap: '6px' } },
        h('button', { type: 'button', class: 'ma-add', style: { flex: '1 1 0' }, onclick: addTime }, '+ Add a time'),
        def < 0 ? h('button', { type: 'button', class: 'ma-add', style: { flex: '1 1 0' }, onclick: addDefault }, '+ Add a default') : null));
  }
  const cubePveGet = () => {
    try {
      const f = Core.has('cube.pve.get') ? Core.cap('cube.pve.get') : null; if (!f) return null;
      const d = f(ui.cubeProf ? { profile: ui.cubeProf } : undefined);
      if (d && ui.cubeProf && d.profile !== ui.cubeProf) { ui.cubeProf = ''; saveUi(); return Object.assign({}, d, { noProfile: true }); }   // this Cube Suite ignores { profile }: edits would land on the ACTIVE mode, so stop sending it
      return d;
    } catch (_) { return null; }
  };
  const pveFmt = (n) => (n > 0 ? short(n) : '0');
  const pveCapWord = (d) => ({ monster: 'damage cap', exp: 'EXP cap', loot: 'loot unlock', scheduled: 'timed caps', fixed: 'every mob: ' + (d.fixedDamageCap > 0 ? short(d.fixedDamageCap) : 'no limit') }[d.damageMode] || '');
  /* ONE fold for everything that is profile-wide (all rooms): stop condition, damage model, potions, copy from the other profile. Closed by default: its summary says what is set. */
  function cubePveSettings(d) {
    const fast = d.profile === 'fast', other = fast ? 'Normal' : 'Fast Run';
    const own = (d.nodes || []).reduce((n, nd) => n + (nd.mobs || []).filter((m) => m.mode).length, 0);       // mobs with their own stop rule
    const timedN = (d.nodes || []).reduce((n, nd) => n + (nd.mobs || []).filter((m) => Array.isArray(m.schedule) && m.schedule.length).length, 0);   // mobs with their own timed caps
    const head = ['⚙ PvE settings', h('small', {}, (fast ? 'Fast Run' : 'Normal') + ' · ' + (pveCapWord(d) || d.damageMode) + (own ? ' · ' + own + ' custom' : '') + (timedN ? ' · ' + timedN + ' timed' : '') + ' · ' + (fast ? 'fewest hits' : 'eco'))];   // the damage model follows the mode: Normal = eco, Fast Run = fast (no setting of its own)
    const copy = h('button', { type: 'button', class: 'ma-link', title: 'Overwrite this profile\'s mob picks and caps with ' + other + '\'s', onclick: (e) => { stop(e); if (confirm(`Copy all PvE settings (mob caps and picks) from ${other} into the current profile? This overwrites it. The stop condition stays.`)) cubePveSet({ copyFromOther: true }); } }, 'Copy from ' + other + '…');
    return fold('cube:pvecfg', false, head, () => [
      h('div', { class: 'ma-prof' },
        d.noProfile ? h('div', { class: 'ma-note' }, `Editing ${fast ? 'Fast Run' : 'Normal'} settings (the mode that is active now). Switching to the other one from here needs the updated Cube Suite (cube-suite-profile-patch.py).`)
          : h('div', { title: 'Which profile you edit here. It does not change the mode. Normal and Fast Run keep separate PvE settings, mob picks, caps and own rules.' }, seg([['normal', 'Normal'], ['fast', 'Fast Run']], d.profile, (v) => { ui.cubeProf = v; saveUi(); })),
        copy),
      h('div', { class: 'ma-ed-f' },
        opt('Stop condition', dropdown(PVE_MODES.concat(fast ? [] : [['scheduled', 'Scheduled (per-node, time-based)']]), d.damageMode, (v) => { cubePveSet({ damageMode: v }); }))),
      h('div', { class: 'ma-note ma-ed-n' }, PVE_MODE_HINT[d.damageMode] || ''),
      d.damageMode === 'fixed' ? h('div', { class: 'ma-ed-f' }, opt('Fixed cap', num(() => d.fixedDamageCap, (n) => { cubePveSet({ fixedDamageCap: n }); }, { min: 0, fmt: pveFmt, parse: parseCap })),
        chips(PVE_QUICK, d.fixedDamageCap, (v) => { cubePveSet({ fixedDamageCap: v }); })) : null
    ], { sub: true });
  }
  /* ONE mob's own timed caps (Cube Suite 3.8.0+, Normal profile). While a mob has rows they decide ITS cap, whatever the stop condition is: a row applies from its time until the
     next, "Default" applies before the first, and with neither the mob waits for its first time. Same layout as a room's rows. */
  const MOB_SCHED_MODES = [['exp', 'EXP cap'], ['fixed', 'Fixed cap'], ['loot', 'Loot unlock'], ['skip', 'Skip']];
  const rowMin = (e) => e.hour * 60 + e.minute;
  function schedRowNow(list) {                                       // the row in force now: the latest time already passed, else the default, else none
    const now = serverMinutes(), def = (list || []).find((e) => e.noTime) || null; if (now == null) return def;
    let act = def, best = -1; (list || []).filter((e) => !e.noTime).forEach((e) => { const t = rowMin(e); if (now >= t && t >= best) { act = e; best = t; } });
    return act;
  }
  function mobSchedWord(list) {                                      // what the rows give the mob right now, in words
    const e = schedRowNow(list);
    if (!e) { const first = list.filter((x) => !x.noTime).sort((a, b) => rowMin(a) - rowMin(b))[0]; return first ? 'waits until ' + fmtClock(rowMin(first)) : 'no times'; }
    return e.mode === 'fixed' ? (e.fixedCap > 0 ? 'cap ' + short(e.fixedCap) : 'no limit') : e.mode === 'loot' ? 'loot unlock' : e.mode === 'skip' ? 'skipped' : 'EXP cap';
  }
  function cubeMobSchedule(nodeId, m) {
    const list = m.schedule, n = list.length, now = serverMinutes(), act = schedRowNow(list);
    const set = (idx, o) => cubePveSet({ mobSchedule: Object.assign({ nodeId, key: m.key, idx }, o) });
    const timed = list.map((e, idx) => ({ e, idx })).filter((x) => !x.e.noTime).sort((a, b) => rowMin(a.e) - rowMin(b.e));
    const def = list.findIndex((e) => e.noTime), rows = (def >= 0 ? [{ e: list[def], idx: def }] : []).concat(timed);
    const row = ({ e, idx }) => h('div', { class: 'ma-srow' + (e === act ? ' now' : '') },
      e.noTime ? h('div', { class: 'ma-time' }, h('span', { class: 't', title: 'Applies until the first time below' }, 'Default'))
        : timePicker(hhmm(rowMin(e)), (at) => { const [hr, mi] = at.split(':').map(Number); set(idx, { hour: hr, minute: mi }); }),
      h('span', { class: 'arrow' }, '→'),
      h('div', { style: { display: 'flex', gap: '6px', minWidth: 0 } },
        dropdown(MOB_SCHED_MODES, e.mode, (v) => { set(idx, { mode: v }); }),
        e.mode === 'fixed' ? num(() => e.fixedCap, (v) => { set(idx, { fixedCap: v }); }, { w: 64, min: 0, fmt: pveFmt, parse: parseCap }) : null),
      h('button', { type: 'button', class: 'ma-x', title: 'Remove', onclick: (ev) => { stop(ev); set(idx, { remove: true }); } }, '✕'));
    const addTime = (ev) => { stop(ev); const hr = now != null ? (Math.floor(now / 60) + 1) % 24 : 12; cubePveSet({ mobSchedule: { nodeId, key: m.key, add: true } }).then(() => cubePveSet({ mobSchedule: { nodeId, key: m.key, idx: n, hour: hr, minute: 0 } })); };
    const addDefault = (ev) => { stop(ev); cubePveSet({ mobSchedule: { nodeId, key: m.key, add: true } }).then(() => cubePveSet({ mobSchedule: { nodeId, key: m.key, idx: n, noTime: true } })); };
    const clear = (ev) => { stop(ev); cubePveSet({ mobSchedule: { nodeId, key: m.key, clear: true } }); };
    const first = timed.length ? fmtClock(rowMin(timed[0].e)) : '';
    return h('div', { class: 'ma-sched' },
      h('div', { class: 'ma-sub-h' }, 'Timed caps for ' + m.name, h('span', { class: 'sp' }), h('small', { style: { whiteSpace: 'nowrap' } }, now != null ? 'server ' + fmtClock(now) : 'server clock not read yet')),
      rows.map(row),
      note(def < 0 && first && act === null && now != null ? `${m.name} is not fought until ${first}. Add a default to fight it earlier.` : 'Each row applies from its time until the next. While there are rows they decide this monster\'s cap.'),
      h('div', { style: { display: 'flex', gap: '6px' } },
        h('button', { type: 'button', class: 'ma-add', style: { flex: '1 1 0' }, onclick: addTime }, '+ Add a time'),
        def < 0 ? h('button', { type: 'button', class: 'ma-add', style: { flex: '1 1 0' }, onclick: addDefault }, '+ Add a default') : null,
        h('button', { type: 'button', class: 'ma-add', style: { flex: '1 1 0' }, onclick: clear }, 'Remove all')));
  }
  /* LOCAL: one room. Only what belongs to this room: which of its mobs are attacked and, in per-mob mode, each one's cap. */
  function cubePveEditor(label) {
    const close = () => { ui.cubeSel = ''; saveUi(); draw(); };
    const head = (sub) => h('div', { class: 'ma-ed-h' }, h('div', { class: 'ma-ed-t' }, h('b', {}, label), h('small', {}, sub)), h('button', { type: 'button', class: 'ma-link', title: 'Close', onclick: close }, '✕'));
    const d = cubePveGet();
    if (!d) return h('div', { class: 'ma-ed' }, head('monsters'), note('Needs Cube Suite 3.6.0+ (reload so the new version loads).'));
    const node = (d.nodes || []).find((n) => n.label === label), mobs = node ? node.mobs : [], monster = d.damageMode === 'monster', sched = d.damageMode === 'scheduled';
    const dflt = { monster: 'damage number', exp: 'EXP cap', loot: 'loot unlock', fixed: 'fixed ' + (d.fixedDamageCap > 0 ? short(d.fixedDamageCap) : 'no limit') }[d.damageMode] || '';
    // every mob has its own stop rule: follow the stop condition (default), or EXP cap / loot unlock / its own damage number. A damage number needs no mode switch.
    const ruleOf = (m) => m.mode || (monster ? 'cap' : '');
    const hasRules = mobs.every((m) => m.mode !== undefined);                      // an older Cube Suite (before 3.7.0) does not know own rules: only its per-mob number in Per-mob mode
    const RULES = [['', 'Default'], ['cap', 'Number'], ['exp', 'EXP cap'], ['loot', 'Loot unlock']];
    const setRule = (m, v) => {
      if (v === 'cap' && !(m.cap > 0)) cubePveSet({ mob: { nodeId: node.id, key: m.key, mode: 'cap', cap: d.fixedDamageCap > 0 ? d.fixedDamageCap : 1e9 } });   // 0 would skip the mob: start from the fixed cap, else 1B
      else cubePveSet({ mob: { nodeId: node.id, key: m.key, mode: v } });
    };
    // what a mob's row says: its own number / rule, else what the stop condition gives it
    const sum = (m) => { const r = ruleOf(m); return r === 'cap' ? (m.cap > 0 ? 'cap ' + short(m.cap) : 'skipped') : r === 'exp' ? 'EXP cap' : r === 'loot' ? 'loot unlock' : dflt; };
    // a cube mob is edited like a boss: the same damage editor (number, quick chips, the loot ladder once its loot is known), writing the number into Cube Suite
    const io = (m) => ({ get: () => m.cap || 0, set: (n) => { cubePveSet({ mob: hasRules ? { nodeId: node.id, key: m.key, mode: 'cap', cap: n } : { nodeId: node.id, key: m.key, cap: n } }); } });
    // a new list of timed caps starts as ONE default row that does what the mob does now, so nothing changes until a time is added
    const startRow = (m) => {
      const cur = sched ? schedRowNow(node.schedule || []) : null, how = sched ? (cur ? cur.mode : 'skip') : (ruleOf(m) || d.damageMode);
      if (how === 'exp' || how === 'loot' || how === 'skip') return { mode: how, fixedCap: 0 };
      if (how === 'cap' || how === 'monster') return m.cap > 0 ? { mode: 'fixed', fixedCap: m.cap } : { mode: 'skip', fixedCap: 0 };
      return { mode: 'fixed', fixedCap: sched && cur ? cur.fixedCap || 0 : d.fixedDamageCap || 0 };
    };
    const startTimed = (m) => { const s0 = startRow(m); return cubePveSet({ mobSchedule: { nodeId: node.id, key: m.key, add: true } }).then(() => cubePveSet({ mobSchedule: { nodeId: node.id, key: m.key, idx: 0, noTime: true, mode: s0.mode, fixedCap: s0.fixedCap } })); };
    // Scheduled mode only: the room's times decide, and a mob can get times of its own with this button. Everywhere else "Timed" is one of the mob's rules.
    const timedBlock = (m) => {
      if (m.schedule === null) return note('Timed caps are not part of Fast Run.');
      if (!Array.isArray(m.schedule)) return note('Needs Cube Suite 3.8.0+ for timed caps on one monster (reload so the new version loads).');
      if (m.schedule.length) return cubeMobSchedule(node.id, m);
      return h('div', { style: { margin: '6px 0 0' } }, h('button', { type: 'button', class: 'ma-add', style: { width: '100%' }, onclick: (ev) => { stop(ev); startTimed(m); } }, '+ Timed caps for this monster'),
        note('Gives this monster its own times instead of the room\'s.'));
    };
    // a mob with timed rows has its cap decided by them, so picking another rule removes the rows: ask first
    const pickRule = (m, v, timedOn) => {
      if (v === 'timed') return startTimed(m);
      if (!timedOn) return setRule(m, v);
      if (!confirm(`Remove ${m.name}'s timed caps and use this rule instead?`)) return undefined;
      return cubePveSet({ mobSchedule: { nodeId: node.id, key: m.key, clear: true } }).then(() => setRule(m, v));
    };
    const ruleNote = (r) => note(r === 'exp' ? 'Stops at this mob\'s server EXP cap, whatever it is on each Cube.' : r === 'loot' ? 'Stops once the DMG req for this mob\'s rarest drop is reached.' : 'Follows the stop condition (' + dflt + ').');
    const body = (m) => {
      const r = ruleOf(m), canTime = Array.isArray(m.schedule), timedOn = canTime && m.schedule.length > 0;
      if (sched) return h('div', { class: 'ma-pm-ed' }, timedBlock(m));                    // Scheduled: the room's rows decide, unless this monster has rows of its own
      return h('div', { class: 'ma-pm-ed' },
        hasRules ? h('div', { style: { margin: '0 0 6px' } }, seg(canTime ? RULES.concat([['timed', 'Timed']]) : RULES, timedOn ? 'timed' : r, (v) => pickRule(m, v, timedOn), { full: true })) : null,
        !hasRules && !monster ? note('Needs Cube Suite 3.7.0+ to give one mob its own number outside Per-mob mode (reload so the new version loads).') : null,
        timedOn ? cubeMobSchedule(node.id, m)
          : r === 'cap' ? damageBlock(String(m.name).trim().toLowerCase(), io(m))
          : ruleNote(r),
        hasRules && m.schedule === undefined ? timedBlock(m) : null);
    };
    const row = (m) => {
      const k = node.id + ':' + m.key, open = ui.cubeMob === k;
      return h('div', { class: 'ma-pmw' + (open ? ' open' : '') },
        h('div', { class: 'ma-pm ma-pm-h', onclick: () => { ui.cubeMob = open ? '' : k; saveUi(); draw(); } },
          sw(() => !!m.selected, (v) => { cubePveSet({ mob: { nodeId: node.id, key: m.key, selected: v } }); }, { sm: true, redraw: false }),
          h('span', { class: 'ma-pm-n' }, m.name),
          Array.isArray(m.schedule) && m.schedule.length ? h('small', { class: 'ma-pm-s', title: 'Its own timed caps' }, '⏱ ' + mobSchedWord(m.schedule))
            : sched || !(m.mode || monster) ? null : h('small', { class: 'ma-pm-s' }, sum(m)), h('i', { class: 'ma-pm-c' }, open ? '▾' : '▸')),
        open ? body(m) : null);
    };
    return h('div', { class: 'ma-ed' }, head(mobs.length ? mobs.filter((m) => m.selected).length + ' of ' + mobs.length + ' attacking' : 'monsters'),
      d.damageMode === 'scheduled' && node ? cubePveSchedule(node) : null,
      mobs.length ? h('div', { class: 'ma-pms' }, mobs.map(row))
        : h('div', { class: 'ma-empty' }, 'No monsters known on this room yet: the Cube scan lists them as soon as it has seen it.'));
  }
  const CUBE_WORD = { cleared: 'cleared', joined: 'joined', avail: 'available', cd: 'cooldown', locked: 'locked', mon: 'waiting', idle: 'idle' };   // only used when a pill has no " · state" part
  const cubeLive = ([k]) => k === 'joined' || k === 'avail';
  /* a PvE room as a bubble, like a boss: avatar (dot = live state), name, "picked/total mobs · state", switch (the whole room on / off). Tap it for its mobs and caps. */
  function cubeRoom(c, d, nm, mv) {
    const none = mv && (mv.kind === 'ended' || mv.kind === 'none');         // no Cube to read: the room is not "idle", there is simply nothing live to say
    const live = (((mv && mv.nodes) || c.nodes || {}).pve || []).find(([, t]) => cubePillName(t) === nm) || ['idle', nm + ' · ' + (none ? 'no Cube' : 'idle')];
    const kind = CUBE_PILL[live[0]] || '', st = String(live[1]).split(' · ').slice(1).join(' · ') || CUBE_WORD[live[0]] || '';
    const node = d && (d.nodes || []).find((n) => n.label === nm), mobs = node ? node.mobs : [], picked = mobs.filter((m) => m.selected).length, on = picked > 0, open = ui.cubeSel === nm;
    const old = mv && mv.kind === 'last', at = { class: 'ma-bb' + (on ? ' on' : '') + (open ? ' open' : '') + (old ? ' old' : ''), title: nm + ' (tap for mobs and caps)' + (old ? ' · state from ' + ago(mv.at) : '') };
    at.onclick = () => { ui.cubeSel = open ? '' : nm; saveUi(); draw(); };
    return h('div', at,
      avatar(nm, null, { dot: kind }),
      h('div', { class: 'ma-bb-n' }, h('b', {}, nm), h('small', {}, mobs.length ? picked + '/' + mobs.length + ' mobs · ' : '', h('span', { class: kind ? 'st-' + kind : '' }, st), old ? ' · ' + ago(mv.at) : '')),
      node && mobs.length ? sw(() => on, (v) => { cubePveSet({ node: { nodeId: node.id, selected: v } }); }, { sm: true, redraw: false }) : null);
  }
  function cubeFold(f, force) {
    const c = cubeSt(); if (!c) return null;                         // Cube Suite is not loaded on this page: the Settings tab explains it, no empty folder here
    const d = cubePveGet(), mv = CubeMemo.view(c, ago), n = mv.nodes || {}, rooms = cubeRoomNames(d);
    const shown = rooms.filter((nm) => !f || ['cube', 'crucible', 'pve', nm].join(' ').toLowerCase().includes(f));
    if (f && !shown.length && !'cube crucible pvp sa shadow army'.includes(f)) return null;
    const all = [].concat(n.pvp || [], n.sa || [], n.pve || []).filter(([k]) => k !== 'locked'), done = all.filter(([k]) => k === 'cleared').length;   // locked / not-assigned nodes can never be cleared: leave them out of the goal
    const head = ['\u{1F9CA} Cube', h('small', {}, (!c.running ? (c.background ? 'not read yet' : 'not running') : c.instanceId ? '#' + c.instanceId + ' · ' + (c.mode === 'fast' ? 'fast run' : 'normal') : 'no active Cube') + (mv.kind === 'last' ? ' · read ' + ago(mv.at) : mv.kind === 'ended' ? (mv.at ? ' · last Cube ' + ago(mv.at) : ' · last Cube #' + mv.id) : ''))];
    const aside = [all.length ? h('span', { class: 'ma-pill' + (done === all.length ? ' ok' : done ? ' blue' : '') }, done + '/' + all.length) : null].filter(Boolean);
    return fold('grp:cube', !!(c.running || c.background), head, () => {
      const body = [];                                               // PvP and Shadow army live in Overview, the schedule in Settings → Cube, the on / off switch in Tasks; here only the PvE rooms
      if (mv.note) body.push(note(mv.note));                           // live: nothing to say; otherwise what the states are (remembered, none, waiting) and why
      if (!d) { body.push(note('Needs Cube Suite 3.6.0+ for the PvE rooms (reload so the new version loads).')); return body; }
      body.push(cubePveSettings(d));
      body.push(h('div', { class: 'ma-wv' },
        h('div', { class: 'ma-wv-l' + ((n.pve || []).some(cubeLive) ? ' on' : '') }, h('b', {}, 'PvE'), h('small', {}, 'rooms')),
        h('div', { class: 'ma-grid' }, shown.map((nm) => cubeRoom(c, d, nm, mv))),
        ...(ui.cubeSel && shown.includes(ui.cubeSel) ? [cubePveEditor(ui.cubeSel)] : [])));
      return body;
    }, { force, aside });
  }
  function bossSections(sec) {
    const f = (ui.filter || '').trim().toLowerCase(), force = !!f;
    const match = (d) => !f || Roster.members(d).some((m) => m.name.toLowerCase().includes(f));
    const canon = Roster.list.filter((d) => Roster.canon(d) === d && match(d));
    const lit = (d) => (BK.on ? BK.sel.has(d.low) : isOn(d));            // select mode counts ticked bosses, otherwise switched-on ones
    const counts = (defs) => { const n = defs.filter(lit).length; return h('span', { class: 'ma-pill' + (n ? ' blue' : '') }, n + '/' + defs.length); };
    const bulk = (defs) => [h('button', { class: 'ma-link', type: 'button', onclick: (e) => { stop(e); if (BK.on) toggleSel(defs, true); else setMany(defs, true); } }, 'All'), h('button', { class: 'ma-link', type: 'button', onclick: (e) => { stop(e); if (BK.on) toggleSel(defs, false); else setMany(defs, false); } }, 'None')];
    const showAll = () => h('button', { class: 'ma-link', type: 'button', title: 'The other Shadowbridge mob types are not loaded until you show them', onclick: (e) => { stop(e); cfg.shadowAll = !cfg.shadowAll; setShadowExtras(cfg.shadowAll); saveCfg(); draw(); } }, cfg.shadowAll ? 'Hide others' : 'Show all mobs');
    const mk = (g, body) => fold('grp:' + g.id, g.defs.some(lit), [g.ico + ' ' + g.title, g.sub ? h('small', {}, g.sub) : null], body, { force, aside: [counts(g.defs), ...bulk(g.defs), ...(g.id === 'shadow' ? [showAll()] : [])] });
    let out;
    if (sec === 'dungeons') out = (Kernel.isOn('dungeons') ? dungeonGroups(canon.filter((d) => d.kind !== 'wave')) : []).map((g) => mk(g, () => { const rows = []; for (let i = 0; i < g.defs.length; i += 2) rows.push(rowOf('', g.defs.slice(i, i + 2), null)); return rows; }));
    else out = waveGroups(canon.filter((d) => d.kind === 'wave')).map((g) => mk(g, () => g.waves.map((wv) => rowOf(wv.label, wv.defs, wv))));
    if (sec === 'dungeons') { const cf = cubeFold(f, force); if (cf) out.push(cf); }
    if (!out.length) out = [h('div', { class: 'ma-empty' }, f ? `No ${sec === 'dungeons' ? 'dungeon' : 'wave'} boss matches “${ui.filter}”.` : 'No bosses known yet.')];
    return out;
  }

  /* ---- loot scan strip (the buttons of PART 4b). Repainted on its own while a scan runs, so the tab does not redraw. ---- */
  let scanBox = null, scanOpen = false;
  function scanBar() {
    const s = LootScan.state, n = Object.keys(LootData.all()).length, out = [];
    if (s.running) {
      const pct = s.total ? Math.min(100, Math.round(s.done / s.total * 100)) : 0;
      out.push(h('div', { class: 'ma-scan' }, h('span', { class: 'ma-ico' }, '⏳'),
        h('div', { class: 'ma-scan-t' }, h('b', {}, `Reading boss loot… ${pct}%`), h('small', {}, (s.label || '') + (s.read ? ` · ${s.read} read` : '')), h('div', { class: 'ma-bar' }, h('i', { style: { width: pct + '%' } }))),
        h('div', { class: 'ma-scan-b' }, btn('■ Stop', 'danger', () => LootScan.stop()))));
      return out;
    }
    const sub = s.error ? '⚠ ' + s.error : n ? `${n} boss${n === 1 ? '' : 'es'} saved · updated ${ago(LootData.at())}` + (s.endedAt ? ` · last run read ${s.read}${s.added ? ', ' + s.added + ' new' : ''}${s.skipped ? ' · ignored ' + s.skipped + ' ordinary mob' + (s.skipped === 1 ? '' : 's') : ''}` : '') : 'Reads every boss’s loot, level requirement and EXP cap.';
    out.push(h('div', { class: 'ma-scan' }, h('span', { class: 'ma-ico' }, '🔎'), h('div', { class: 'ma-scan-t' }, h('b', {}, 'Boss loot'), h('small', { title: sub }, sub)),
      h('div', { class: 'ma-scan-b' }, btn(n ? '↻ Rescan bosses' : '🔎 Scan bosses', 'soft', () => LootScan.run()), n ? btn('⬇ Export .txt', 'soft', () => LootScan.download()) : null, n ? btn('🗑 Clear', 'danger', () => { if (confirm(`Delete the saved loot data of ${n} boss${n === 1 ? '' : 'es'}? Your caps and targets stay. A boss is read again on the next Scan or when it spawns.`)) { LootData.clear(); draw(); } }) : null)));
    if (s.notes.length) {
      out.push(h('div', { style: { margin: '-3px 4px 6px' } }, h('button', { type: 'button', class: 'ma-link', onclick: () => { scanOpen = !scanOpen; paintScan(); } }, `⚠ ${s.notes.length} thing${s.notes.length === 1 ? '' : 's'} could not be read ${scanOpen ? '▾' : '▸'}`)));
      if (scanOpen) out.push(h('div', { class: 'ma-scan-n' }, s.notes.map((t) => h('div', {}, t))));
    }
    return out;
  }
  function paintScan() { if (scanBox && scanBox.isConnected) scanBox.replaceChildren(...scanBar()); }

  function tBosses() {
    Relics.refresh(); const out = [];
    if (LootScan.available) { scanBox = h('div', {}, ...scanBar()); out.push(scanBox); } else scanBox = null;
    const canon = Roster.list.filter((d) => Roster.canon(d) === d), dunOn = Kernel.isOn('dungeons'), cubeOk = !!cubeSt(), dunTab = dunOn || cubeOk;
    const sets = { waves: canon.filter((d) => d.kind === 'wave'), dungeons: dunOn ? canon.filter((d) => d.kind !== 'wave') : [] };
    const sec = dunTab && ui.bsec === 'dungeons' ? 'dungeons' : 'waves';
    const badge = (id) => { if (id === 'dungeons' && !dunOn) return String(cubeNodeCount()); const f = (ui.filter || '').trim().toLowerCase(), defs = sets[id]; return f ? String(defs.filter((d) => Roster.members(d).some((m) => m.name.toLowerCase().includes(f))).length) : `${defs.filter(isOn).length}/${defs.length}`; };
    const badges = {};
    out.push(h('div', { class: 'ma-sec' }, [['waves', '🌊 Waves'], ...(dunTab ? [['dungeons', '🏰 Dungeons']] : [])].map(([id, label]) => h('button', { type: 'button', class: id === sec ? 'on' : '', onclick: () => { ui.bsec = id; saveUi(); draw(); } }, label, (badges[id] = h('i', {}, badge(id)))))));
    const kinds = Presets.pickKinds(), box = h('div', {}), fill = () => { box.replaceChildren(...bossSections(sec)); Object.keys(badges).forEach((id) => { badges[id].textContent = badge(id); }); };
    out.push(h('div', { class: 'ma-tool' }, h('input', { class: 'ma-search', placeholder: '🔎 Filter bosses…', value: ui.filter || '', oninput: (e) => { ui.filter = e.target.value; saveUi(); fill(); } }),
      kinds.length || Presets.available('best') ? h('button', { type: 'button', class: 'ma-tbtn' + (ui.open.loadout || BK.on ? ' on' : ''), title: 'How bosses get their gear, pets, crystals and sigils — and apply a setup to several bosses', onclick: () => { ui.open.loadout = !(ui.open.loadout || BK.on); if (!ui.open.loadout && BK.on) endBulk(); saveUi(); draw(); } }, '🎒 Loadout' + (Presets.available('best') ? (cfg.autoBuild.enabled ? ' · Auto' : ' · Saved') : '')) : null));
    if (BK.on) out.push(bulkBar(sec));                                // selecting: this ONE panel (it wears the Loadout card's look); otherwise the Loadout card
    else if ((kinds.length || Presets.available('best')) && ui.open.loadout) out.push(loadoutPanel());
    fill(); out.push(box);
    return out;
  }

  /* ===================================================== LOOT ===================================================== */
  function tLoot() {
    const L = cfg.autoLoot, s = Loot.state, groups = new Map();
    const AREAS = [...Object.values(WaveMap.groups).sort((a, b) => a.order - b.order).map((g) => ({ id: g.id, title: g.title, ico: g.ico })), { id: 'castle', title: 'Castle', ico: '🏰' }, { id: 'shadow', title: 'Shadowbridge', ico: '🌉' }, { id: 'cube', title: 'Cube', ico: '🧊' }];
    const areaOf = (r) => r.area || (r.kind === 'wave' ? WaveMap.of(r.gate, r.wave).group.id : (r.dtype === 'hard' ? 'castle' : r.dtype === 'crucible' ? 'cube' : 'shadow'));   // same monster name in two areas = two cards
    s.rows.filter((r) => r.needsLoot !== false).forEach((r) => { const area = areaOf(r), key = area + '|' + r.nameLow; const g = groups.get(key) || { name: r.name, low: r.nameLow, area, rows: [], boss: r.isBoss, icon: r.icon }; g.rows.push(r); if (!g.icon && r.icon) g.icon = r.icon; groups.set(key, g); });
    const need = (() => { const m = Core.me.get(), e = m && m.exp; return e && e.max > 0 ? Math.max(0, e.max - e.cur) : null; })();
    const gyOn = cfg.tasks.graveyard.enabled, P = lootOn() || gyOn ? Loot.nextPlan() : null, useKeys = new Set(P ? P.picks.map((r) => r.key) : []);      // the corpses the next level-up would spend, oldest first
    const list = [...groups.entries()].sort((a, b) => (b[1].boss - a[1].boss) || a[1].name.localeCompare(b[1].name)), total = list.reduce((n, [, g]) => n + g.rows.length, 0);
    const lootCard = ([low, g]) => {
      const dmg = g.rows.reduce((n, r) => n + (Number.isFinite(r.userDamage) ? r.userDamage : 0), 0), busy = s.claiming.has(low), up = P && P.ok ? g.rows.filter((r) => useKeys.has(r.key)).length : 0;
      const b = btn(busy ? 'Claiming…' : 'Claim', 'soft', () => { Loot.claimGroup(g.low, g.area); }); b.classList.add('ma-claim');
      return h('div', { class: 'ma-lc' }, avatar(g.name, g.icon, { boss: g.boss }), h('div', { class: 'ma-lc-n' }, h('b', {}, g.name), h('small', {}, `${g.rows.length} corpse${g.rows.length === 1 ? '' : 's'}${dmg ? ' · ' + fmtNum(dmg) + ' damage' : ''}`, up ? h('span', { class: 'ma-tag' }, up + ' for the next level-up') : null)), b);
    };
    const sections = AREAS.map((a) => ({ a, items: list.filter(([, g]) => g.area === a.id) })).filter((x) => x.items.length)
      .map(({ a, items }) => { const n = items.reduce((c, [, g]) => c + g.rows.length, 0); return fold('loot:' + a.id, true, [a.ico + ' ' + a.title, h('small', {}, `${n} corpse${n === 1 ? '' : 's'}`)], () => items.map(lootCard)); });
    const led = Loot.ledgerInfo(), kept = led.unverified, odd = led.foreign, ledOpen = isOpen('lootLedger', false);
    const ledTxt = `${kept ? kept + ' remembered corpse' + (kept === 1 ? '' : 's') + ' the game no longer lists (checked by id before looting)' : ''}${kept && odd ? ' · ' : ''}${odd ? odd + ' in another guild\'s instance' : ''}`;
    const gyTxt = gyOn ? (P && P.armed ? 'over the limit, the next potion is looted instead' : 'saving corpses, potions as usual') : 'Graveyard off';
    const sum = (() => {                                           // one line: lootable · XP · level-ups · when scanned · EXP to the next level
        if (!s.lastScanAt) return { t: 'Not scanned yet' };
        const rows = [...groups.values()].flatMap((g) => g.rows), known = rows.filter((r) => Number.isFinite(r.est)), xp = known.reduce((n, r) => n + r.est, 0), unk = rows.length - known.length;
        const me = Core.me.get(), ex = me && me.exp, cost = ex && ex.max > 0 ? ex.max : 0;      // levels: the first needs what is left of this one, each next one is guessed at the same size
        const lvUp = cost && need != null && xp > 0 ? (xp >= need ? 1 + Math.floor((xp - need) / cost) : 0) : null;
        const bits = [`${total} lootable`];
        if (total) {
          bits.push(s.estimating && !known.length ? '✨ estimating…' : '✨ ~' + fmtNum(xp) + ' XP');
          if (lvUp != null) bits.push(lvUp > 0 ? '📈 ~+' + lvUp + ' level' + (lvUp === 1 ? '' : 's') : '📈 0 levels · ' + Math.round((ex.cur + xp) / cost * 100) + '% to next');
          if (s.estimating && known.length) bits.push('estimating…'); else if (unk) bits.push(unk + ' unknown');
        }
        if (P && P.ok) bits.push(levelText(P));
        bits.push('scanned ' + ago(s.lastScanAt));
        if (need != null) bits.push(fmtNum(need) + ' EXP to next level');
        return { t: bits.join(' · '), tip: 'Level-ups are an estimate: the first level needs what is left of the one you are on, every next level is assumed to need about as much as this one' };
      })();
    return [
      h('div', { class: 'ma-card ma-lh' },
        h('div', { class: 'ma-lh-r' },
          h('div', { class: 'ma-lh-t', title: sum.tip || null }, h('b', {}, 'Graveyard'), h('small', {}, sum.t)),
          h('button', { type: 'button', class: 'ma-ib', title: 'Scan graveyard', 'aria-label': 'Scan graveyard', onclick: () => { Loot.scan(true); } }, s.scanning ? '…' : '↻'),
          btn(s.looting || s.clearing ? 'Looting…' : 'Loot now', 'success', () => { Loot.scanAndPass(); })),
        h('div', { class: 'ma-lh-l' }, h('span', { class: 'ma-lh-d' + (lootOn() ? ' on' : '') }, '●'), h('span', { class: 'ma-lh-s' }, (lootOn() ? 'Auto-loot on' : 'Auto-loot off') + ' · ' + gyTxt),
          kept || odd ? h('button', { type: 'button', class: 'ma-link', onclick: () => { ui.open.lootLedger = !ledOpen; saveUi(); draw(); } }, kept ? kept + ' remembered' : odd + ' elsewhere') : null,
          h('button', { type: 'button', class: 'ma-link', onclick: () => go('settings') }, 'Settings')),
        ledOpen && ledTxt ? h('div', { class: 'ma-note' }, '🗂 ' + ledTxt) : null),
      ...(list.length ? sections
        : [h('div', { class: 'ma-empty' }, s.lastScanAt ? 'Nothing lootable right now.' : 'Not scanned yet, press Scan graveyard.')])];
  }

  /* =============================== SETTINGS (potions, fighting, timing) =============================== */
  const afDesc = () => { const md = Farm.mode(); return md.kind === 'auto' ? 'On: Auto-Farm whenever the game allows it (level 400+), the normal attack path below — picked for you' : md.why + ' — using the normal attack path'; };
  function tSettings() {
    const S = cfg.stam, SV = S.save, H = cfg.hp, M = cfg.mana, L = cfg.autoLoot;
    const cls = effectiveClass(), cs = cls ? CLASS_SKILLS[cls] : null;
    const skillOn = cfg.useClassSkill;
    return [
      copyCard(),
      caption('Potions & loot'),
      group(
        srow('⚡', 'Stamina', 'Drinks a potion when you run out', sw(() => S.enabled, (v) => { S.enabled = v; }), S.enabled ? [
          opt('Potion', dropdown([['Large Stamina Potion', 'Large'], ['Full Stamina Potion', 'Full']], S.item, (v) => { S.item = v; })),
          opt(['Save past', h('small', {}, '100 = never')], num(() => SV.thresholdPct, (n) => { SV.thresholdPct = n; }, { parse: parseFloat, min: 1, max: 100, unit: '% EXP' }))] : null),
        srow('❤️', 'Health', 'Drinks when HP hits 0', sw(() => H.enabled, (v) => { H.enabled = v; H.thresholdPct = 0; }, { redraw: false })),
        srow('💧', 'Mana', 'Drinks when MP runs low', sw(() => M.enabled, (v) => { M.enabled = v; }), M.enabled ? [
          opt('Potion', dropdown([['S', 'Small · 20'], ['M', 'Medium · 40'], ['L', 'Large · 60'], ['XL', 'XL · 100']], M.type, (v) => { M.type = v; })),
          opt('Drink at or below', num(() => M.threshold, (n) => { M.threshold = n; }, { min: 0, unit: 'MP' }))] : null),
        srow('🪦', 'Auto-loot', 'Out of stamina and potions: loots what levels you up', sw(() => L.enabled, (v) => { L.enabled = v; }))),
      caption('Fighting'),
      group(
        srow('✨', 'Class skill', (cs ? cs.label : 'Not detected') + ' · cast before each World Breaker slash', sw(() => cfg.useClassSkill, (v) => { cfg.useClassSkill = v; }), skillOn ? [
          !cs ? opt('Class', seg([['warrior', 'Warrior'], ['cleric', 'Cleric'], ['hunter', 'Hunter'], ['mage', 'Mage']], cfg.classOverride, (v) => { cfg.classOverride = v; }), null, true) : null,
          opt('Pierce shielded mobs', sw(() => cfg.sideMob.enabled, (v) => { cfg.sideMob.enabled = v; }, { redraw: false, sm: true }), `${cs ? cs.label : 'class skill'} on a regular mob`, 'row')] : null),
        srow('⚔️', 'Phase duels', 'Fought automatically', sw(() => cfg.autoDuel, (v) => { cfg.autoDuel = v; }, { redraw: false })),
        srow('⏸️', 'Pause server auto-farm', 'So the two never fight over stamina', sw(() => cfg.autoFarmControl, (v) => { cfg.autoFarmControl = v; }, { redraw: false }))),
      caption('Cube'),
      group(
        srow('🧊', 'Scheduled fast run', 'Switches the Cube to Fast Run at its time, only while the Automator is started; everything else pauses until the Cube is cleared', sw(() => cfg.cubeFast.enabled, cubeSchedOn), cfg.cubeFast.enabled ? [
          opt('Day', dropdown([['sun', 'Sunday'], ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday']], cfg.cubeFast.day, (x) => { cfg.cubeFast.day = x; })),
          opt('Server time', num(() => toMin(cfg.cubeFast.time), (n) => { cfg.cubeFast.time = hhmm(n); }, { min: 0, fmt: fmtClock, parse: (x) => { const k = parseClock(x); return k == null ? null : toMin(k); } })),
          ...[['node7MatchNo', 'N7 match'], ['node8MatchNo', 'N8 match']].map(([k, label]) => opt(label, Core.has('cube.settings.set') ? num(() => (cubeSt() || { fastTargets: {} }).fastTargets[k] || 0, (n) => { cubeSet('cube.settings.set', { [k]: n }); }, { min: 0, max: 20, parse: parseFloat }) : h('span', { class: 'ma-note' }, '—'))),
          opt('Leader', Core.has('cube.settings.set') ? sw(() => !!(cubeSt() || {}).leader, (x) => { cubeSet('cube.settings.set', { isLeader: x }); }, { sm: true, redraw: false }) : h('span', { class: 'ma-note' }, '—'), null, 'row'),
          h('div', { class: 'ma-note', style: { gridColumn: '1 / -1', margin: 0 } }, `Starts watching ${cfg.cubeFast.leadMin} min before. N7 / N8: the match joined on Fast Run, 0 = none.`)] : null)),
      caption('Tasks'),
      group(
        srow('🌾', 'Use Auto-Farm', afDesc(), sw(() => cfg.tasks.farm.auto !== false, (v) => { cfg.tasks.farm.auto = v; Farm.nudge(); })),
        srow('📦', 'Collection quests', 'Adventure Guild: donates the quest item', sw(() => cfg.tasks.guild.collect !== false, (v) => { cfg.tasks.guild.collect = v; })),
        srow('🌾', 'Farm missing items', 'Short on a collection quest\'s item: find the mob that drops it and farm it (nothing is guessed)', sw(() => cfg.tasks.guild.collectFarm !== false, (v) => { cfg.tasks.guild.collectFarm = v; })),
        srow('✨', 'Skill quests', 'Adventure Guild: casts your class skill', sw(() => cfg.tasks.guild.skill !== false, (v) => { cfg.tasks.guild.skill = v; }))),
      caption('Advanced'),
      fold('adv', false, ['⏱ Timing', h('small', {}, `scan ${+(cfg.fightScanMs / 60000).toFixed(1)} min · waves ${cfg.attackDelayMs} ms · dungeons ${cfg.dungeonAttackDelayMs} ms`)], () => [h('div', { class: 'ma-sr-o tm' },
        opt(['Scan every', h('small', {}, 'Waves, dungeons, and loot')], num(() => cfg.fightScanMs / 60000, (n) => { cfg.fightScanMs = Math.round(n * 60000); }, { unit: 'min', min: 0.1, parse: parseFloat })),
        opt('Wave attack cooldown', num(() => cfg.attackDelayMs, (n) => { cfg.attackDelayMs = n; }, { unit: 'ms', min: 0 })),
        opt('Dungeon attack cooldown', num(() => cfg.dungeonAttackDelayMs, (n) => { cfg.dungeonAttackDelayMs = n; }, { unit: 'ms', min: 0 })),
        skillOn ? opt('Skill → attack gap', num(() => cfg.skillToAttackGapMs, (n) => { cfg.skillToAttackGapMs = n; }, { unit: 'ms', min: 0 })) : null,
        L.enabled ? opt('Gap between loot claims', num(() => L.claimGapMs, (n) => { L.claimGapMs = n; }, { unit: 'ms', min: 0 })) : null)]),
      h('div', { class: 'ma-note ma-about' }, 'v' + VERSION)];
  }

  const unesc = (t) => String(t).replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');   // log lines were escaped for html but are shown as text

  /* ---- Activity: ONE stream. This account's lines (or every account's) with the Cube lines and, for this account, the skip reasons mixed in by time.
   * Runs of hits / skills fold into one line, the warnings of the last 24 h are pinned above as one "Needs attention" line, and "new since you last
   * looked" is a marker in the stream. View state (what is searched, how far back, which menu is open) is not saved; the filter, the fold switch,
   * the last-seen times, the dismissed warnings and each account's colour are (ui store / cfg.logFilter). ---- */
  const LOG_PAGE = 200, DAY = 864e5;
  const PAL = ['#7b8cff', '#b585f0', '#4cc3e6', '#f07ac0', '#4cd68d', '#f5b24b'];       // an account's colour = its fixed place in this list (ui.pal), the same in every tab
  for (const k of ['pal', 'seen', 'dis']) if (!ui[k] || typeof ui[k] !== 'object') ui[k] = {};
  const LV = { visit: 0, q: '', lim: LOG_PAGE, acc: 'me', menu: '', sel: '', open: new Set(), paused: false, pauseAt: 0, newN: 0, att: false, jump: '', total: 0 };   // acc: 'me' (this account), an account's player id, or 'all'
  const strip = (m) => unesc(String(m).replace(/<[^>]+>/g, ''));
  const logDay = (at) => { if (!at) return ''; const d = new Date(at), n = new Date(), y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1); return d.toDateString() === n.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
  const cubeLogCap = () => { try { return Core.cap('cube.log.get'); } catch (_) { return null; } };
  const CUBE_SRC = { pvp: 'PvP', sa: 'SA', pve: 'PvE', sys: 'Sys' };
  const cubeRowOf = (l) => ({ t: l.time, at: l.at, src: l.source, k: l.level === 'error' ? 'err' : l.level === 'warn' ? 'warn' : 'info', msg: String(l.msg == null ? '' : l.msg), cube: true });
  const colorOf = (pid) => { if (ui.pal[pid] == null) { ui.pal[pid] = Object.keys(ui.pal).length % PAL.length; saveUi(); } return PAL[ui.pal[pid] % PAL.length]; };
  const KINDS = { dmg: 'combat', skill: 'combat', warn: 'problems', err: 'problems' };
  /* Cube Suite writes a line for every scan it makes ("node 7 - scanning...", "still locked", "already cleared - skipping", "Available PvP nodes ..."): dozens a minute.
   * Those are kept out of All (and out of its number); warnings, errors, joins, hits and results still show there, and the Cube view and the search show everything. */
  const CUBE_QUIET = /scanning|still locked|now available|confirmed clear|already (cleared|participated|committed|at cap|at the new cap|dead|occupying|in match|assigned)|skipping|skipped|available (pvp|sa|pve) nodes|cooldown (active|cleared)|committed to a match|checking for idle captains|no (free captains|live enemies)|recovery sweep|waits for its first|nothing is fought|damage not yet visible|layout read/i;
  const quietCube = (r) => r.cube && r.k === 'info' && CUBE_QUIET.test(String(r.msg || ''));
  const FLAB = { all: 'All', problems: 'Problems', combat: 'Combat', cube: 'Cube', skips: 'Skips' };
  const GLYPH = { info: 'i', dmg: 'i', skill: 'i', ok: 'o', warn: 'w', err: 'e' };

  /* where the lines come from. Another account's saved log is parsed ONCE and kept; Core.store.at(...).watch hands over the new value when that
   * account writes (the parse happens inside Core, not here), so a redraw never parses a log again. Its Cube log is re-parsed only when the stored text changed. */
  const Src = (() => {
    const mem = new Map(), cmem = new Map(); let ownCube = { src: null, n: -1, last: null, rows: [] };
    function rowsOf(pid) {
      if (pid === Accts.mine()) return Log.all();
      let e = mem.get(pid);
      if (!e) {
        e = { rows: [], un: null }; mem.set(pid, e);
        try { const st = Core.store.at(pid, ID + '-log', { def: [] }), v = st.get(); e.rows = Array.isArray(v) ? v : []; e.un = st.watch((nv) => { e.rows = Array.isArray(nv) ? nv : []; if (shown && tab === 'activity') schedule(800); }); } catch (_) { /* */ }
      }
      return e.rows;
    }
    function cubeOf(pid) {
      if (pid === Accts.mine()) {
        try { const f = cubeLogCap(), r = f ? f({}) : null, ls = (r && r.lines) || [], last = ls[ls.length - 1]; if (ownCube.src !== ls || ownCube.n !== ls.length || ownCube.last !== last) ownCube = { src: ls, n: ls.length, last, rows: ls.map(cubeRowOf) }; return ownCube.rows; } catch (_) { return []; }
      }
      try {                                                          // a runner keeps its Cube log under its own key, the user's own tab under the plain one
        const key = 'ds_suite_log_shared_v1' + (pid === Accts.nativePid() ? '' : '@' + pid), raw = localStorage.getItem(key) || ''; let e = cmem.get(key);
        if (!e || e.raw !== raw) { let a = []; try { a = JSON.parse(raw || '[]'); } catch (_) { /* */ } e = { raw, rows: (Array.isArray(a) ? a : []).map(cubeRowOf) }; cmem.set(key, e); }
        return e.rows;
      } catch (_) { return []; }
    }
    const reset = () => { for (const e of mem.values()) if (e.un) e.un(); mem.clear(); cmem.clear(); };
    return { rowsOf, cubeOf, reset };
  })();

  const TXT = new WeakMap(), LOW = new WeakMap();                    // a row's text without markup, and its lower-case search form: made once per row object
  const plain = (r) => { if (r.msg != null) return String(r.msg); let x = TXT.get(r); if (x === undefined) { x = strip(r.n > 1 && r.b ? r.b : r.m); TXT.set(r, x); } return x; };   // (a repeated line: the text without its "(×n)")
  const hay = (r) => { let x = LOW.get(r); if (x === undefined) { x = ((r.cube ? (CUBE_SRC[r.src] || r.src) + ' · ' : r.skip ? 'skip ' : '') + plain(r)).toLowerCase(); LOW.set(r, x); } return x; };
  const rowKey = (r, pid) => pid + '|' + (r.at || 0) + '|' + r.k + '|' + plain(r).length;
  const vw = (r, pid, a) => ({ r, pid, a: a ? a.name : '#' + pid, off: !!a && !a.open && !a.self, at: r.at || 0, t: r.t || '', k: r.k, cube: !!r.cube, skip: !!r.skip, src: r.src, n: r.n || 1, key: rowKey(r, pid) });

  const scopePids = () => {
    const me = Accts.mine();
    if (LV.acc === 'all') { const l = Accts.brief().map((a) => a.pid); if (me && !l.includes(me)) l.unshift(me); return l.length ? l : [me]; }
    return [LV.acc === 'me' || !LV.acc || !me ? me : LV.acc];
  };
  const effFilter = (own) => { const f = cfg.logFilter || 'all', g = f === 'dmg' || f === 'skill' ? 'combat' : f === 'warn' || f === 'err' ? 'problems' : FLAB[f] ? f : 'all'; return (g === 'skips' && !own) || (g === 'cube' && !cubeLogCap()) ? 'all' : g; };   // (older versions saved dmg / skill / warn / err)

  /* the view: one pass over each source counts for the pills, keeps what the filter and the search let through, and only the NEWEST page of each
   * source is made into row objects; those are merged by time. With `full` (export) nothing is cut. */
  function stream(full) {
    const me = Accts.mine(), pids = scopePids(), own = pids.length === 1 && pids[0] === me, f = effFilter(own), q = LV.q.trim().toLowerCase(), lim = full ? Infinity : LV.lim;
    const info = new Map(Accts.brief().map((a) => [a.pid, a])), counts = { all: 0, problems: 0, combat: 0, cube: 0, skips: 0 }, picked = []; let total = 0;
    const scan = (rows, pid, isCube) => {
      const hits = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]; if (!r) continue;
        const g = KINDS[r.k], quiet = isCube && quietCube(r); if (!quiet) counts.all++; if (g) counts[g]++; if (isCube) counts.cube++;
        if (quiet && f === 'all' && !q) continue;
        if (f === 'problems' ? g !== 'problems' : f === 'combat' ? g !== 'combat' || isCube : f === 'cube' ? !isCube : f === 'skips') continue;
        if (q && !hay(r).includes(q)) continue;
        hits.push(r);
      }
      total += hits.length;
      for (const r of hits.length > lim ? hits.slice(-lim) : hits) picked.push(vw(r, pid, info.get(pid)));
    };
    for (const pid of pids) { scan(Src.rowsOf(pid), pid, false); scan(Src.cubeOf(pid), pid, true); }
    if (own) {                                                       // skip reasons: this account only, from memory (gone after a reload)
      const hits = [];
      for (const e of Diag.events) {
        counts.all++; counts.skips++;
        if (f !== 'all' && f !== 'skips') continue;
        const r = { skip: true, k: 'info', at: e.at || 0, t: e.t, msg: e.reason + (e.detail ? ' — ' + e.detail : '') };
        if (q && !hay(r).includes(q)) continue;
        hits.push(r);
      }
      total += hits.length; for (const r of hits.length > lim ? hits.slice(-lim) : hits) picked.push(vw(r, pids[0], info.get(pids[0])));
    }
    picked.sort((x, y) => x.at - y.at);
    const rows = picked.length > lim ? picked.slice(-lim) : picked;
    return { rows, total, more: total - rows.length, counts, f, pids, own, info, multi: info.size > 1 };
  }
  const bossOf = (x) => { if (x.r.bn) return { n: x.r.bn, p: x.r.bp }; const m = /⚔️\s*(.+?) · .*?\brem ([\d.]+)%/.exec(plain(x.r)); return m ? { n: m[1], p: Number(m[2]) } : null; };   // (a line from before the fields existed: read once from its text)
  const isCombat = (x) => !x.cube && !x.skip && (x.k === 'dmg' || x.k === 'skill');
  const monsterOf = (x) => { const b = bossOf(x); return b && b.n ? String(b.n).trim() : ''; };
  function foldRows(rows) {                                          // two or more combat lines in a row on the SAME monster (same account) become one line; another monster starts a new one
    if (ui.fold === false) return rows;
    const out = []; let run = [], mon = '';
    const flush = () => {
      if (run.length < 2) out.push(...run);
      else {
        const hits = run.filter((x) => x.k === 'dmg'), b = hits.map(bossOf).filter(Boolean).pop();
        out.push({ fold: true, items: run, pid: run[0].pid, a: run[0].a, off: run[0].off, at: run[0].at, t: run[0].t, hits: hits.length, skills: run.length - hits.length, boss: mon || (b ? b.n : ''), pct: b && Number.isFinite(b.p) ? b.p : null, key: 'f|' + run[0].key });
      }
      run = []; mon = '';
    };
    for (const x of rows) {
      if (!isCombat(x)) { flush(); out.push(x); continue; }
      const m = monsterOf(x);
      if (run.length && (run[0].pid !== x.pid || (m && mon && m !== mon))) flush();   // a line with no monster name (a skill line) stays with the run it follows
      run.push(x); if (m && !mon) mon = m;
    }
    flush(); return out;
  }

  /* warnings and errors of the last 24 h on every known account: one entry per distinct line (repeats add up), minus what was dismissed since it last happened */
  // Old builds logged these self-handled phase-duel transitions as warnings. Keep them
  // in the Activity stream, but don't pin them as user-attention items after an upgrade.
  const SELF_HEALING = /requires a Phase Duel$|Phase Duel lost — retrying|Phase Duel for .* not won — retrying/;
  function issues() {
    const cut = Date.now() - DAY, out = [];
    for (const a of Accts.brief()) {
      const rows = Src.rowsOf(a.pid), by = new Map();
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i]; if (!r) continue;
        if (r.at && r.at < cut) break;                              // the log is in time order: everything before this is older
        if (r.k !== 'warn' && r.k !== 'err') continue;
        if (SELF_HEALING.test(strip(r.b || r.m))) continue;
        const base = String(r.b || r.m), key = a.pid + '|' + r.k + '|' + base, e = by.get(key);
        if (e) e.n += r.n || 1; else by.set(key, { key, pid: a.pid, a: a.name, k: r.k, at: r.at || 0, n: r.n || 1, r, rk: rowKey(r, a.pid) });
      }
      for (const e of by.values()) if (!((ui.dis[e.key] || 0) >= e.at)) out.push(e);
    }
    return out.sort((x, y) => y.at - x.at);
  }
  function dismiss(items) { const now = Date.now(); for (const e of items) ui.dis[e.key] = now; for (const k of Object.keys(ui.dis)) if (now - ui.dis[k] > 2 * DAY) delete ui.dis[k]; saveUi(); }
  const markSeen = (pids) => { const now = Date.now(); for (const p of pids) if (p) ui.seen[p] = now; saveUi(); };
  function enterAct() { LV.visit = Date.now(); LV.lim = LOG_PAGE; LV.paused = false; LV.newN = 0; LV.sel = ''; LV.open.clear(); LV.att = false; LV.menu = ''; LV.jump = ''; Src.reset(); }
  function leaveAct() { try { markSeen(scopePids()); } catch (_) { /* */ } LV.menu = ''; Src.reset(); }
  document.addEventListener('click', (e) => { if (LV.menu && tab === 'activity' && root && root.isConnected && !(e.target.closest && e.target.closest('.ma-scope, .ma-lmore'))) { LV.menu = ''; draw(); } });

  /* ---- drawing ---- */
  const nearEnd = (b) => b.scrollTop + b.clientHeight >= b.scrollHeight - 30;
  const clock = (t) => String(t || '').slice(0, 5);
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  function jumpTo(key, at) {                                         // clear the search and the filter, load back far enough, open the fold that holds the line, scroll to it
    LV.q = ''; cfg.logFilter = 'all'; saveCfg(); LV.menu = ''; LV.sel = ''; LV.jump = key; LV.att = false;
    LV.lim = Math.max(LOG_PAGE, stream(true).rows.filter((x) => x.at >= at).length + 40); LV.paused = true; LV.pauseAt = Date.now(); draw();
    requestAnimationFrame(() => {
      const el = root && [...root.querySelectorAll('[data-rk]')].find((x) => x.dataset.rk === key);
      if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
      LV.jump = '';
    });
  }
  function loadOlder() { const b = root && root.querySelector('.ma-log'); if (!b) return; const below = b.scrollHeight - b.scrollTop; LV.lim += LOG_PAGE; if (!LV.paused) { LV.paused = true; LV.pauseAt = Date.now(); } refill(); b.scrollTop = b.scrollHeight - below; }

  function rowNode(x, multi) {
    const mine = x.pid === Accts.mine(), sel = LV.sel === x.key, canStart = !mine;
    const tip = x.at ? new Date(x.at).toLocaleString() + ' (your browser clock)' : 'your browser clock';
    return h('div', { class: 'ma-lr ' + x.k + (canStart ? ' go' : '') + (multi ? ' ac' : '') + (x.skip ? ' sk' : '') + (x.off ? ' off' : '') + (sel ? ' sel' : ''), 'data-rk': x.key, onclick: canStart ? () => { LV.sel = sel ? '' : x.key; refill(); } : null },
      h('b', { class: 'ma-lt', title: tip }, x.t),
      multi ? h('span', { class: 'ma-lac', title: x.a }, h('i', { class: 'ma-ad', style: { background: colorOf(x.pid) } }), x.a) : null,
      h('span', { class: 'ma-lm' }, x.skip ? h('i', { class: 'ma-src' }, 'Skip') : null, x.cube ? h('i', { class: 'ma-src ' + x.src }, CUBE_SRC[x.src] || x.src) : null, plain(x.r)),
      x.n > 1 ? h('span', { class: 'ma-ln' }, '×' + x.n) : null);
  }
  function actionsNode(x) {
    return x.pid === Accts.mine() ? null : h('div', { class: 'ma-lact' },
      h('button', { type: 'button', class: 'ma-lab', onclick: (e) => { stop(e); openAcct(x.pid); } }, 'Start ' + x.a + ' ›'));
  }
  function foldNode(fx, multi) {
    const open = LV.open.has(fx.key) || fx.items.some((i) => i.key === LV.jump);
    const sum = [fx.hits ? plural(fx.hits, 'hit') : '', fx.skills ? plural(fx.skills, 'skill') : '', fx.boss, fx.pct != null ? +fx.pct.toFixed(1) + '% left' : ''].filter(Boolean).join(' · ');
    return h('div', { class: 'ma-lfw' },
      h('div', { class: 'ma-lr ma-lf' + (multi ? ' ac' : '') + (fx.off ? ' off' : ''), 'data-rk': fx.key, onclick: () => { if (open) LV.open.delete(fx.key); else LV.open.add(fx.key); refill(); } },
        h('i', { class: 'ma-ch2' }, open ? '▾' : '▸'), h('b', { class: 'ma-lt' }, clock(fx.t)),
        multi ? h('span', { class: 'ma-lac', title: fx.a }, h('i', { class: 'ma-ad', style: { background: colorOf(fx.pid) } }), fx.a) : null, h('span', { class: 'ma-lm' }, sum)),
      open ? fx.items.flatMap((i) => [rowNode(i, multi), LV.sel === i.key ? actionsNode(i) : null]) : null);   // (flatMap: Core.h flattens one level only, a list of pairs would turn into text)
  }
  function listNodes(res) {
    const kids = [], rows = foldRows(res.rows), multi = res.multi && res.pids.length > 1, seen = res.pids.length === 1 && !LV.q ? ui.seen[res.pids[0]] || 0 : 0;
    if (!LV.visit) LV.visit = Date.now();
    const fresh = seen ? res.rows.filter((x) => x.at > seen && x.at <= LV.visit).length : 0; let day = '', marked = !fresh;   // only what came in BEFORE this visit began: lines that arrive while you watch do not start a marker
    if (res.more > 0) kids.push(h('button', { type: 'button', class: 'ma-more', onclick: loadOlder }, `Load older · ${fmtNum(res.more)} more`));
    rows.forEach((x, i) => {
      const d = logDay(x.at); if (d && d !== day) { day = d; kids.push(h('div', { class: 'ma-lday' }, d)); }
      if (!marked && x.at > seen && (i > 0 || res.more > 0)) { marked = true; kids.push(h('div', { class: 'ma-lnew' }, h('span', {}, `New since ${new Date(seen).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${plural(fresh, 'line')}`), h('button', { type: 'button', class: 'ma-llk', onclick: () => { markSeen(res.pids); draw(); } }, 'Mark seen'))); }
      if (x.fold) kids.push(foldNode(x, multi)); else { kids.push(rowNode(x, multi)); if (LV.sel === x.key) kids.push(actionsNode(x)); }
    });
    if (!rows.length) kids.push(h('div', { class: 'ma-empty' }, LV.q ? `No line matches “${LV.q.trim()}”${res.f !== 'all' ? ' in ' + FLAB[res.f] : ''}.` : res.f === 'skips' ? 'No skips recorded.' : 'Nothing logged yet.',
      LV.q ? btn('Clear search', 'soft', () => { LV.q = ''; draw(); }) : null));
    return kids;
  }
  const footNode = () => LV.paused
    ? h('div', { class: 'ma-lfoot p' }, h('span', { class: 'live' }, 'Paused · reading older lines'), h('span', { style: { flex: '1' } }), h('button', { type: 'button', class: 'ma-lnw', onclick: () => { LV.paused = false; LV.newN = 0; refill(); } }, LV.newN ? '↓ ' + LV.newN + ' new' : '↓ Newest'))
    : h('div', { class: 'ma-lfoot' }, h('span', { class: 'live' }, 'Live · following the newest line'));
  function refill() {                                                // redraw just the list and its footer (typing, a new line, a tapped row): the rest of the panel stays
    const box = root && root.querySelector('.ma-log'); if (!box) return;
    let res = stream();
    if (LV.paused && LV.total && res.total > LV.total) { LV.lim += res.total - LV.total; res = stream(); }   // reading older lines: new lines go below, the ones on screen stay where they are
    LV.total = res.total; const top = box.scrollTop;
    box.replaceChildren(...listNodes(res)); box.scrollTop = LV.paused ? top : box.scrollHeight;
    LV.newN = LV.paused ? res.rows.filter((x) => x.at > LV.pauseAt).length : 0;
    const f = root.querySelector('.ma-lfoot'); if (f) f.replaceWith(footNode());
  }
  let paintT = 0;
  function paintLog() {                                              // a new line of THIS account: only the list changes (coalesced: a fight logs several a second)
    if (!root || !root.querySelector('.ma-log') || LV.acc === 'all') return false;
    if (!paintT) paintT = setTimeout(() => { paintT = 0; if (shown && tab === 'activity') { refill(); schedule(4000); } }, 250);   // the pills and the attention line catch up a moment later
    return true;
  }
  function exportLog() {
    const res = stream(true), p = (x) => String(x).padStart(2, '0'), d = new Date(), name = `automator-log-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.txt`;
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([res.rows.map((x) => [x.at ? new Date(x.at).toLocaleString() : x.t, res.multi && res.pids.length > 1 ? x.a : null, x.skip ? 'skip' : x.cube ? 'cube-' + x.k : x.k, plain(x.r)].filter((v) => v != null).join('\t')).join('\n')], { type: 'text/plain;charset=utf-8' })); a.download = name;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    } catch (e) { log('❌ log export failed: ' + e.message, 'err'); }
  }
  const foldSw = () => h('label', { class: 'ma-lsw', onclick: stop }, 'Fold hits', h('span', { class: 'ma-sw sm' }, h('input', { type: 'checkbox', checked: ui.fold !== false ? true : null, onclick: stop, onchange: (e) => { ui.fold = e.target.checked; saveUi(); LV.open.clear(); draw(); } }), h('span', { class: 'ma-sl' })));
  const clearLog = () => { if (confirm('Clear this account\'s log (' + fmtNum(Log.all().length) + ' lines)?')) { Log.clear(); Diag.clear(); draw(); } };

  function tActivity() {
    const res = stream(), multi = res.multi && res.pids.length > 1, all = issues(), inScope = all.filter((e) => res.pids.includes(e.pid)), brief = [...res.info.values()];
    for (const p of res.pids) if (p && ui.seen[p] == null) { ui.seen[p] = Date.now(); saveUi(); }   // the first time an account's log is looked at, nothing counts as new
    LV.total = res.total; const bad = new Map(); for (const e of all) bad.set(e.pid, (bad.get(e.pid) || 0) + 1);
    const badge = (n) => (n ? h('i', { class: 'ma-bg' }, n) : null);
    const label = LV.acc === 'all' ? 'All accounts' : (res.info.get(res.pids[0]) || { name: 'This account' }).name, outside = all.filter((e) => !res.pids.includes(e.pid)).length;
    const pick = (v) => { LV.acc = v; LV.lim = LOG_PAGE; LV.sel = ''; LV.paused = false; LV.menu = ''; draw(); };
    const scope = brief.length > 1 ? h('div', { class: 'ma-scope' },
      h('button', { type: 'button', class: 'ma-scope-t', 'aria-haspopup': 'menu', 'aria-expanded': LV.menu === 'scope' ? 'true' : 'false', onclick: (e) => { stop(e); LV.menu = LV.menu === 'scope' ? '' : 'scope'; draw(); } },
        LV.acc === 'all' ? h('span', { class: 'ma-dots' }, brief.slice(0, 4).map((a) => h('i', { class: 'ma-ad', style: { background: colorOf(a.pid) } }))) : h('i', { class: 'ma-ad', style: { background: colorOf(res.pids[0]) } }), label, badge(outside), h('span', { class: 'ma-ch3' }, '▾')),
      LV.menu === 'scope' ? h('div', { class: 'ma-scope-m', role: 'menu' },
        h('button', { type: 'button', class: 'ma-scope-i' + (LV.acc === 'all' ? ' on' : ''), 'data-scope': 'all', onclick: () => pick('all') }, h('span', { class: 'ma-dots' }, brief.slice(0, 4).map((a) => h('i', { class: 'ma-ad', style: { background: colorOf(a.pid) } }))), h('b', {}, 'All accounts'), h('small', {}, 'master log')),
        brief.map((a) => h('button', { type: 'button', class: 'ma-scope-i' + (LV.acc !== 'all' && res.pids[0] === a.pid ? ' on' : ''), 'data-scope': a.pid, onclick: () => pick(a.self ? 'me' : a.pid) },
          h('i', { class: 'ma-ad' + (a.open ? '' : ' hol'), style: a.open ? { background: colorOf(a.pid) } : null }), h('b', {}, a.name), bad.get(a.pid) ? badge(bad.get(a.pid)) : a.open ? null : h('small', {}, 'no tab · saved log')))) : null) : null;
    const attention = inScope.length ? (() => {
      const top = inScope[0], pk = (multi ? top.a + ' · ' : '') + plain(top.r);
      return h('div', { class: 'ma-att' + (LV.att ? ' open' : '') },
        h('div', { class: 'ma-att-h', role: 'button', tabindex: '0', onclick: () => { LV.att = !LV.att; draw(); } },
          h('i', { class: 'ma-sv ' + GLYPH[top.k] }), h('b', {}, 'Needs attention · ' + inScope.length),
          LV.att ? h('small', {}, 'Last 24 h · tap a line to jump to it') : h('span', { class: 'ma-att-pk' }, pk, top.n > 1 ? h('i', { class: 'ma-ln' }, '×' + top.n) : null),
          LV.att ? h('button', { type: 'button', class: 'ma-llk', onclick: (e) => { stop(e); dismiss(inScope); draw(); } }, 'Dismiss all') : null, h('i', { class: 'ma-ch3' }, LV.att ? '▴' : '▾')),
        LV.att ? inScope.map((e) => h('div', { class: 'ma-att-r', onclick: () => jumpTo(e.rk, e.at) }, h('i', { class: 'ma-sv ' + GLYPH[e.k] }), multi ? h('span', { class: 'ma-lac' }, h('i', { class: 'ma-ad', style: { background: colorOf(e.pid) } }), e.a) : null, h('span', { class: 'ma-lm' }, plain(e.r)),
          e.n > 1 ? h('span', { class: 'ma-ln' }, '×' + e.n) : null, h('b', { class: 'ma-lt' }, clock(e.r.t)), h('button', { type: 'button', class: 'ma-ix', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: (ev) => { stop(ev); dismiss([e]); draw(); } }, '✕'))) : null);
    })() : null;
    const ib = (cls, ico, tip, fn) => h('button', { type: 'button', class: 'ma-ib ' + cls, title: tip, 'aria-label': tip, onclick: (e) => { stop(e); fn(); } }, ico);
    const more = h('div', { class: 'ma-lmore' }, ib('ma-lmb', '⋯', 'Export, clear, fold', () => { LV.menu = LV.menu === 'more' ? '' : 'more'; draw(); }),
      LV.menu === 'more' ? h('div', { class: 'ma-scope-m ma-lmm', role: 'menu' },
        h('button', { type: 'button', class: 'ma-scope-i', onclick: () => { LV.menu = ''; exportLog(); draw(); } }, h('b', {}, 'Export what is shown (.txt)')),
        res.own ? h('button', { type: 'button', class: 'ma-scope-i', onclick: () => { LV.menu = ''; clearLog(); } }, h('b', {}, 'Clear this account\'s log'), h('small', {}, label + ' only')) : null,
        h('div', { class: 'ma-scope-i sw' }, h('b', {}, 'Fold hits'), foldSw())) : null);
    const c = res.counts, pills = [['all', c.all], ['problems', c.problems], ['combat', c.combat], ...(cubeLogCap() ? [['cube', c.cube]] : []), ...(res.own ? [['skips', c.skips]] : [])];
    const box = h('div', { class: 'ma-log', onscroll: (e) => { const b = e.currentTarget, end = nearEnd(b); if (end && LV.paused) { LV.paused = false; LV.newN = 0; const f = root.querySelector('.ma-lfoot'); if (f) f.replaceWith(footNode()); } else if (!end && !LV.paused) { LV.paused = true; LV.pauseAt = Date.now(); LV.newN = 0; const f = root.querySelector('.ma-lfoot'); if (f) f.replaceWith(footNode()); } } }, listNodes(res));
    const nTotal = fmtNum(Log.all().length);
    return [h('div', { class: 'ma-act' },
      UIM.note ? h('div', { class: 'ma-alert info' }, UIM.note) : null, attention,
      h('div', { class: 'ma-lsr' }, scope,
        h('input', { class: 'ma-in ma-lq', type: 'search', placeholder: multi ? 'Search all accounts' : 'Search the log', value: LV.q, onclick: stop, oninput: (e) => { LV.q = e.target.value; LV.lim = LOG_PAGE; LV.paused = false; refill(); } }),
        ib('ma-lx', '⬇', 'Export what is shown as a .txt', exportLog), res.own ? ib('ma-lcl', '🗑', 'Clear this account\'s log', clearLog) : null, more),
      h('div', { class: 'ma-lp' }, h('div', { class: 'ma-chips' }, pills.map(([v, n]) => h('button', { type: 'button', class: 'ma-chip' + (v === res.f ? ' on' : ''), onclick: () => { cfg.logFilter = v; saveCfg(); LV.lim = LOG_PAGE; LV.paused = false; LV.sel = ''; draw(); } }, FLAB[v], n ? h('i', {}, n) : null))), foldSw()),
      h('div', { class: 'ma-lbox' }, box, footNode()),
      note(multi ? (brief.some((a) => !a.open && !a.self) ? brief.filter((a) => !a.open && !a.self).map((a) => a.name).join(', ') + ' ha' + (brief.filter((a) => !a.open && !a.self).length === 1 ? 's' : 've') + ' no tab open: ' + 'its lines come from its saved log and are greyed. ' : '') + 'Clear and Skips belong to one account, so they only show on that account.'
        : `${nTotal} lines kept · warnings, errors and info keep up to 2,000, hits and skills the last 300. Cube lines sit in the same stream. Skip reasons are the dimmed rows: this account only, and gone after a reload.`))];
  }
  const BUILD = { tasks: tTasks, home: tHome, bosses: tBosses, loot: tLoot, settings: tSettings, activity: tActivity };
  function scroller(el) { for (let n = el && el.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n; } return null; }
  /* A redraw builds the tab off-screen first. For the automatic ones (a timer, a status change) the page is only touched when the result
   * differs from what is showing: most ticks change nothing, so nothing is replaced, no image reloads, no scroll jump, no lost focus. */
  let lastSig = '', lastTab = '';
  const sigOf = (box) => box.innerHTML + '\u0001' + Array.from(box.querySelectorAll('input,select')).map((e) => (e.type === 'checkbox' ? (e.checked ? 1 : 0) : e.value)).join('\u0002');
  function draw(auto) {
    if (!root || !shown || !root.isConnected) return;
    let body; try { body = BUILD[tab]() } catch (e) { body = [h('div', { class: 'ma-alert' }, 'panel error: ' + e.message)]; console.warn('[automator] panel', e); }
    const bar = tab === 'activity' ? null : acctBar(), next = [tabsBar(), h('div', { class: 'ma-body' }, ...[].concat(body).filter(Boolean)), footer()].filter(Boolean);
    const tmp = document.createElement('div'); tmp.append(...next);
    const sig = tab + '\u0003' + sigOf(tmp) + '\u0004' + (bar ? bar.outerHTML : '');
    if (auto === true && sig === lastSig && root.firstChild) return;
    lastSig = sig;
    const oldTabs = root.querySelector('.ma-tabs'), tabsLeft = oldTabs ? oldTabs.scrollLeft : 0;
    const sc = scroller(root), top = sc ? sc.scrollTop : 0, pl = root.querySelector('.ma-log'), stick = !pl || pl.scrollTop + pl.clientHeight >= pl.scrollHeight - 30, lt = pl ? pl.scrollTop : 0;
    root.replaceChildren(...next); mountBar(bar);
    if (sc) sc.scrollTop = top;
    const nl = root.querySelector('.ma-log'); if (nl) nl.scrollTop = stick ? nl.scrollHeight : lt;
    const tb = root.querySelector('.ma-tabs'); if (tb) { tb.scrollLeft = tabsLeft; const on = tb.querySelector('.on'); if (on && tb.scrollWidth > tb.clientWidth && (on.offsetLeft < tb.scrollLeft || on.offsetLeft + on.offsetWidth > tb.scrollLeft + tb.clientWidth)) tb.scrollLeft = on.offsetLeft + on.offsetWidth - tb.clientWidth + 6; fadeTabs(tb); }      // the log keeps its place in the same frame (newest line is at the bottom: follow it unless you scrolled up)
  }
  const typing = () => root && root.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
  function schedule(ms) { if (drawT) return; drawT = setTimeout(() => { drawT = 0; if (typing() || document.hidden) schedule(1500); else draw(true); }, ms || 400); }
  if (typeof Core.on === 'function') Core.on('cube:log', () => { if (shown && tab === 'activity') schedule(600); });   // Cube Suite logged something (any tab): the Cube view re-reads it
  if (typeof Core.on === 'function') Core.on('caps:changed', (d) => { if (shown && d && (d.added || []).some((n) => n.startsWith('preset.') || n === 'cube.log.get')) schedule(300); });   // a preset addon loaded late
  UI.hook((what) => { if (!shown) return; if (what === 'scan') { if (tab === 'bosses') paintScan(); return; } if ((what === 'log' || what === 'diag') && tab === 'activity' && paintLog()) return; if (what === undefined || what === 'status' || what === 'tasks' || DIRTY_TAB[what] === tab) schedule(); });
  let beat = 0;
  setInterval(() => { if (!shown || !root || !root.isConnected || document.hidden) return; if (++beat % 3 === 0 && (tab === 'home' || tab === 'tasks' || tab === 'settings' || (tab === 'bosses' && ui.bsec === 'dungeons' && cubeSt()) || (tab === 'activity' && LV.acc !== 'me')) && !typing()) draw(true); }, 1000);   // overview: vitals + timers refresh every 3 s

  function register() {
    Core.float.add({ id: ID, title: 'Automator', icon: '🤖', order: 40, width: 560,
      render(el) { root = h('div', { class: 'ma-root' }); el.replaceChildren(root); shown = true; draw(); },
      onShow() { shown = true; if (tab === 'activity') enterAct(); }, onHide() { shown = false; if (tab === 'activity') leaveAct(); } });
  }
  return { register, draw };
})();
/* ===================================================================================================================
 * PART 6 — BOOT
 * ================================================================================================================ */
Kernel.register({ id: 'bosses', name: 'Wave bosses', icon: '🌊' });
(function dropRegularMobs() {
  const gone = LootData.purge(); if (!gone.length) return;
  const set = new Set(gone); let t = 0;
  cfg.targets = cfg.targets.filter((x) => { if (set.has(x)) { t++; return false; } return true; });
  gone.forEach((l) => { delete cfg.bosses[l]; });
  saveCfg(); log(`🧹 removed ${gone.length} regular mob${gone.length === 1 ? '' : 's'} that an earlier boss scan had saved${t ? ' (and ' + t + ' target tick' + (t === 1 ? '' : 's') + ')' : ''}`, 'info');
})();
LootData.apply();
Panel.register();
// `__automatorLoaded` prevents duplicate execution; readiness is set only after the floating panel exists.
window.__automatorReady = VERSION;
Duels.bootPage().catch((e) => log('❌ duel page: ' + e.message, 'err'));
Tab.join().catch((e) => log('❌ tab leadership: ' + e.message, 'err'));

return {
  version: VERSION, cfg: () => cfg, draw: Panel.draw, board: Board.all, status: Status.get,
  start: Run.start, stop: Run.stop, scanNow: Engine.scanNow, register: Kernel.register, tasks: Tasks, farm: Farm, loot: LootData.all, lootScan: LootScan,
};

  },
});
