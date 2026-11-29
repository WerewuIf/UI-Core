/* ==========================================================================
 * Visuals  (Core addon, one file, five modules)
 *
 *   sidebar          every page      your menu order (drag to rearrange), submenus, the WAVE GATES (Grakthar / Olympus) under Home, the Stats entry,
 *                                    the guild's OPEN DUNGEONS under Guild, Battle Pass daily quests,
 *                                    your WEEKLY RANK and damage under your name
 *   pets             pets.php        Feed button on each pet with the treats that reach the next level
 *   dungeon-attack   guild_dungeon_location.php   Quick attack panel: every monster starts ticked (tick a whole kind at once); each kind gets its own rule (a damage cap, EXP cap, a loot
 *                                    tier or item, a number of hits, or skip) and you press Attack.
 *                                    Always on, not options: Eco attack choice (starts with Slash on an unlearned monster), no pause between hits, join a monster first.
 *                                    Other settings: the Overdamage switch (rules that stop at a cap: reach it even when the monster has less HP left) and the two potion switches (Stamina Pot, HP Pot).
 *   artisans-guild   blacksmith.php, legendary_forge.php, legendary_decraft.php   Craft / Legendary tabs, click-to-craft, repeat without reloads
 *   black-merchant   black_merchant.php            same look as the Merchant rework
 *
 *   v2.2.17 Quick attack: the whole header row is the fold toggle (like the folds in Automator): tap anywhere on it. Hide dead, Group kinds and Select all / none sit on that row and just do their own job;
 *           the little arrow turns to point down when the panel is open.
 *
 *   v2.2.16 Quick attack: the whole panel folds. The arrow beside "Quick attack" folds it to one line (how many are ticked, plus Hide dead / Group kinds / Select none); remembered between visits. A run that is
 *           going keeps its Stop button and status on screen while folded. Overdamage, Stamina Pot and HP Pot are now three equal switches in one row (they stack on a phone); Overdamage used to be a longer row of its own.
 *
 *   v2.2.15 Quick attack: no more Hits / Per mob switch. The panel is always Per mob: every kind has its own rule (Cap, EXP cap, Loot, Hits or Skip) from the start. The "N hits each" box and the mode setting are
 *           gone (a mode saved by an older version is ignored). The attack picker, which only a Hits rule uses, shows up only while some kind is on the Hits rule.
 *
 *   v2.2.14 Quick attack: the EXP cap is the damage the battle page says. Its "EXP Cap  20.00%  Deal ~7,000,000 dmg to hit cap." block is read for the number after "Deal" (shown as 7M); it used to take the 20 of
 *           "20.00%" as the damage. If the "Deal" sentence is missing, that % of the monster's max HP stands in. The Ctrl / Cmd / Shift + click shortcut is gone: the picture and the name always open the
 *           monster, a tap anywhere else on a living row selects it. Changing a kind's rule while battle pages are being read no longer leaves rows stuck on "Reading its battle page".
 *
 *   v2.2.13 Quick attack: Group kinds now folds the dead of a kind in with the living (3 or more rows of one kind, dead included). One order for the whole stack: highest HP first, so the dead (0 HP) sink to the bottom.
 *           The header says how healthy the strongest one is as a % ("top 95%"); the exact HP is in the hover text. Spam clicks: a quick 2nd / 3rd click on a row or header is another tap, never a text selection, so a burst
 *           always ends on select or unselect by its click count. The small open arrow on the name line is gone and the picture and the name open the battle again, as before 2.2.12 (Ctrl / Cmd / Shift + click there selects instead). A kind with nothing alive is a greyed
 *           header that only opens / folds. Rows keep following HP while you fight without the headers being rebuilt.
 *
 *   v2.2.12 Quick attack: new Group kinds link (off by default). A kind with 3 or more living monsters folds into ONE header row (picture and HP of the strongest, "x N", how many are ticked) with the
 *           monsters under it, highest HP first. Tap the header to tick the whole kind (some / none -> all, all -> none), the arrow to open or fold it; folded rows keep their tick. Which kinds are open is
 *           remembered, and turning it off puts the rows back in the page's order. Rows: a tap ANYWHERE on a living row, the picture and the name included, now selects / unselects it (a picture or name tap used to
 *           open the monster). A small arrow on the name line opens it instead (Ctrl / Cmd / Shift + click on the picture or name does too); a dead row still opens from its picture or name.
 *
 *   v2.2.11 Quick attack: the three switches are labelled Overdamage (was "Bigger hit when HP is low"), Stamina Pot and HP Pot (were "Drink stamina potion when empty" / "Drink HP potion when dead");
 *           the old wording is now the hover text. New Hide dead / Show dead (N) link in the header: dead rows leave the list (the kind boxes still show them); remembered between visits.
 *
 *   v2.2.10 Quick attack rows: the body of a row never takes you to the battle. A living row toggles on a tap anywhere except the picture and the name's own text; a dead row
 *           (nothing to select) used to open on any tap, now only its picture, name or View button open it. A status pill (joined / dead...) no longer counts as the name.
 *
 *   v2.2.9  Quick attack panel tidied for two modes: the Hits / Per mob switch is two equal halves (it was still laid out for five buttons); Hits is one row
 *           (the attack and "N hits each" side by side); Per mob loses its two filler rows and the hint line shows only there. Shorter in both modes.
 *
 *   v2.2.8  Quick attack has two modes: Hits and Per mob. EXP cap, Same cap and Loot cap are gone, because a Per mob rule does each of them for any kind (set every kind to
 *           EXP cap, Loot or the same Cap). A mode saved by an older version just opens in Hits. The hidden single-cap setting and its box are removed.
 *
 *   v2.2.7  Per mob: every kind picks its OWN stop rule (Cap, EXP cap, Loot, Hits or Skip), so one dungeon can mix them; a Loot rule can target the rarest drop (as before),
 *           a whole tier (e.g. Rare = its highest damage requirement) or one item, read from the monster's battle page (a kind that is all dead is read once too, so its
 *           rule can be set for the next dungeon); the target column names it (Loot · Rare, Hits 4, ...). Tapping the empty space on a
 *           row's name line now selects the row; only the picture, the name's text and its pills open the monster.
 *
 *   v2.2.6  Quick attack rows: tap a row to select / unselect it (picks any few of them, works on a phone); tap the picture or the name to open that monster;
 *           a dead row has nothing to select, so a tap anywhere on it opens it. Ctrl / Cmd / Shift + click on the picture or name selects instead of opening.
 *
 *   v2.2.5  Quick attack: dead kinds are listed in every mode (greyed, "dead", box disabled), not only Per mob; a row that is not ticked says "Not selected" in its
 *           target column (its cap stays readable) and the column updates the moment a tick changes; a dead row shows the EXP cap / Loot cap of its kind (copied from a
 *           living monster of that kind, or one page read for a kind that is all dead) instead of a dash.
 *
 *   v2.2.4  Quick attack rows: the site's own pills (joined / not joined, dead, not looted / no loot) are laid out on the name line to the right of the name, with dead
 *           shown once and the loot pill after it; a dead kind's cap box in Per mob stays fully visible and editable (only its name and count are dimmed);
 *           lighter rendering (no transitioned box-shadow, no transforms for centring, off-screen rows skipped with content-visibility).
 *
 *   v2.2.3  Quick attack rows: a TARGET column on the right edge of every row (rule label, cap in short form like 6M, attack) instead of a line under the HP;
 *           ATK / DEF / EXP per dmg share the line with the HP text; Fight and Hit buttons and the blue tick badge are gone: click a row to open that monster,
 *           Ctrl / Cmd / Shift + click to tick it for Attack (the kind boxes and Select all / none still work), and the unticked rows are remembered per page across
 *           reloads; Joined / Not joined / Dead pill on the name line; Per mob keeps all-dead kinds so their cap can be set for the next dungeon;
 *           the panel sits under UI Cleanup's Total / Left / Loot All bar.
 *
 * Needs Core 3.20+ (modules, drag-to-rearrange lists, hidden fields): Addons panel > Visuals > Options shows ONE switch per module, with that
 * module's own options under it. A module that is off does not load, and the whole addon is skipped on a page where no module is on.
 * Quick attack has NO entry in Options besides its switch: all of its settings live in the panel on the map, in one place.
 * On an older Core everything still runs; the options are just not grouped (and lists reorder with the keys only).
 *
 * addons.json:  { "id": "visuals-addition", "name": "Visuals", "version": "2.2.17", "url": "addons/visuals-addition.js", "button": false }
 *   (no "match": the sidebar module needs every page; the other modules check their own page.)
 *
 * Your saved Sidebar / Pets / Dungeon Attack options from the old separate ids are copied across once, only where you
 * had changed something and the new option is still at its default.
 *
 * Debugging handles: window.__uicSidebar, __uicPets, __uicDungeonAttack, __uicArtisans, __uicBlackMerchant.
 * ========================================================================== */

/* ------------------------------------------------------------------ shared: modules + options (one Options window for all five) */
const VS = (() => {
  const PARENT = 'visuals-addition';
  const C = window.Core;
  const MODULES = [
    { id: 'sidebar',        label: 'Sidebar',        icon: '☰',  pages: '*',                                    help: 'Your menu order, submenus, the guild\'s open dungeons, daily quests and your weekly rank.' },
    { id: 'pets',           label: 'Pets',           icon: '🐾', pages: ['/pets.php'],                          help: 'What each pet still needs to level up, the treats that cover it, and a Feed button.' },
    { id: 'dungeon-attack', label: 'Dungeon Attack', icon: '⚡', pages: ['/guild_dungeon_location.php'],        help: 'The Quick attack panel on the dungeon map. Its settings are in that panel, not here.' },
    { id: 'artisans-guild', label: 'Artisans Guild', icon: '⚒️', pages: ['/blacksmith.php', '/legendary_forge.php', '/legendary_decraft.php'], help: 'Craft, Upgrade and Decraft in one page, without reloads.' },
    { id: 'black-merchant', label: 'Black Merchant', icon: '🕯️', pages: ['/black_merchant.php'],               help: 'Same look as the Merchant rework.' },
  ];
  const ok = !!(C && C.settings && C.settings.define);
  const hasModules = ok && typeof C.settings.module === 'function';
  const norm = (p) => String(p || '').split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase() || '/';
  const here = () => norm(location.pathname);
  const pageMatch = (m) => m.pages === '*' || [].concat(m.pages).some((x) => norm(x) === here());
  const specs = {};
  const key = (part, k) => part + '.' + k;
  const full = () => ({
    title: 'Visuals', icon: '🎨', modules: MODULES,
    fields: Object.keys(specs).flatMap((part) => specs[part].fields.map((f) => (f.key ? Object.assign({}, f, { key: key(part, f.key), module: part }) : Object.assign({}, f, { module: part })))),
  });
  const api = {
    ok,
    on(id) {
      const m = MODULES.find((x) => x.id === id);
      if (!m) return false;
      return hasModules ? !!C.settings.module(PARENT, id) : pageMatch(m);
    },
    define(part, spec) { specs[part] = spec; if (ok) { try { C.settings.define(PARENT, full()); } catch (e) { console.warn('[visuals] options not registered', e); } } },   // registered at once: a module reads its own options in the same tick
    get(part, k) { return C.settings.get(PARENT, key(part, k)); },
    set(part, k, v) { C.settings.set(PARENT, key(part, k), v); },
    list(part, k) { return C.settings.list(PARENT, key(part, k)); },
    onChange(part, fn) { return C.settings.onChange(PARENT, (k, v, all) => { if (k.indexOf(part + '.') === 0) fn(k.slice(part.length + 1), v, all); }); },
    open() { C.settings.open(PARENT); },
    /* call once, after all five modules had their turn: registers every module's options on EVERY page so the Options window is complete anywhere */
    finish() {
      if (!ok) return;
      try { C.settings.define(PARENT, full()); } catch (e) { console.warn('[visuals] options not registered', e); return; }
      try { migrate(); } catch (e) { console.warn('[visuals] option migration skipped', e); }
    },
  };
  if (ok) { try { C.settings.define(PARENT, { title: 'Visuals', icon: '🎨', modules: MODULES, fields: [] }); } catch (_) {} }   // so on() works before the options are registered

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const dflt = (f) => {
    if (f.default !== undefined) return f.default;
    if (f.type === 'bool') return false;
    if (f.type === 'number') return typeof f.min === 'number' ? f.min : 0;
    if (f.type === 'orderlist') return { order: (f.items || []).map((i) => i.id), hidden: (f.items || []).filter((i) => i.hidden).map((i) => i.id) };
    if (f.type === 'select') { const o = (f.options || [])[0]; return Array.isArray(o) ? o[0] : o; }
    return '';
  };
  function migrate() {
    let done = false; try { done = localStorage.getItem('uic:visuals:migrated') === '1'; } catch (_) {}
    if (done) return;
    Object.keys(specs).forEach((part) => specs[part].fields.forEach((f) => {
      if (!f.key || f.type === 'heading' || f.type === 'button') return;
      const old = C.settings.get(part, f.key);                                   // the old separate id ("sidebar", "pets", "dungeon-attack")
      if (old === undefined) return;
      const d = dflt(f), cur = C.settings.get(PARENT, key(part, f.key));
      if (!same(old, d) && same(cur, d)) C.settings.set(PARENT, key(part, f.key), old);
    }));
    try { localStorage.setItem('uic:visuals:migrated', '1'); } catch (_) {}
  }
  return api;
})();

/* ====================================================================== SIDEBAR ====================================================================== */
(function sidebar() {
  'use strict';


  const ID = 'sidebar';

  /* The order you asked for. `native` = the href prefix of the game's own entry (used to borrow its current label/icon and to find the newest event). */
  const A = (id, icon, label, href) => ({ id, icon, label, href });
  const W = (id, label, gate, wave) => A(id, '⚔️', label, '/active_wave.php?gate=' + gate + '&wave=' + wave);   // one wave gate
  const H = (id, head) => ({ id, head });                                                                     // a small heading between groups of submenu links
  const ITEMS = [
    { id: 'event',        icon: '🔥', label: 'Emberfall Event',   href: '/event_page.php', event: true },
    { id: 'home',         icon: '🏠', label: 'Home',              href: '/game_dash.php', keepNativeLabel: true,
      kids: [H('gh-grakthar', 'Grakthar'), W('gw-3-3', 'Wave 1  🧌 👹 🛡️', 3, 3), W('gw-3-5', 'Wave 2  👹 🦖 🛡️', 3, 5), W('gw-3-8', 'Wave 3  🦖 🐉 🛡️', 3, 8),
             H('gh-olympus', 'Olympus'), W('gw-5-9', 'Wave 1  🏛️ 🔱 🛡️', 5, 9), W('gw-5-10', 'Hermes  🏛️ ⚚ 🛡️', 5, 10), W('gw-5-11', 'Artemis  🏛️ 🏹 🛡️', 5, 11)] },
    { id: 'guild',        icon: '🏰', label: 'Guild',             href: '/guild_dash.php', dungeons: true,
      kids: [A('war', '🗺️', 'Territory War', '/world_map.php'), A('gdungeon', '🕳️', 'Guild Dungeon', '/guild_dungeon.php')] },
    { id: 'battlepass',   icon: '🎟️', label: 'Battle Pass',       href: '/battle_pass.php', quests: true },
    { id: 'pvp',          icon: '⚔️', label: 'PvP',               href: '/pvp.php',
      kids: [A('colosseum', '🏟️', 'Colosseum', '/colosseum.php')] },
    { id: 'artisans',     icon: '⚒️', label: 'Artisans Guild',    href: '/blacksmith.php',
      kids: [A('blacksmith', '⚒️', 'Blacksmith', '/blacksmith.php'), A('forge', '🔥', 'Legendary Forge', '/legendary_forge.php'), A('decraft', '🪓', 'Decraft Altar', '/legendary_decraft.php')] },
    { id: 'adventurers',  icon: '✨', label: 'Adventurers Guild', href: '/adventurers_guild.php', keepNativeLabel: true },
    { id: 'stats',        icon: '📊', label: 'Stats',             href: '/stats.php' },
    { id: 'crystals',     icon: '💎', label: 'Power Crystals',    href: '/power_crystals.php' },
    { id: 'pets',         icon: '🐾', label: 'Pets',              href: '/pets.php' },
    { id: 'inventory',    icon: '🎒', label: 'Inventory',         href: '/inventory.php' },
    { id: 'merchant',     icon: '🛒', label: 'Merchant',          href: '/merchant.php',
      kids: [A('blackmerchant', '🕯️', 'Black Merchant', '/black_merchant.php')] },
    { id: 'collections',  icon: '📚', label: 'Collections',       href: '/collections.php' },
    { id: 'achievements', icon: '🏆', label: 'Achievements',      href: '/achievements.php' },
    { id: 'classes',      icon: '🎓', label: 'Classes',           href: '/classes.php',
      kids: [A('secondary', '☾', 'Secondary Class', '/secondary_classes.php'), A('advanced', '✦', 'Advanced Class', '/advanced_classes.php')] },
    { id: 'shadow',       icon: '🥷', label: 'Shadow Army',       href: '/shadow_army.php' },
    // off by default (still in the options list if you want them back)
    { id: 'mail',         icon: '✉',  label: 'Mail',              href: '/game_mail.php',         hidden: true },
    { id: 'browse',       icon: '⚑',  label: 'Browse Guilds',     href: '/guild_join_create.php', hidden: true },
  ];

  const Core = window.Core;
  const hasSettings = VS.ok;
  if (hasSettings) {
    VS.define(ID, {
      title: 'Sidebar', icon: '☰',
      fields: [
        { key: 'items', type: 'orderlist', label: 'Menu items', help: 'Switch an item off to hide it. Drag the handle on the left of a row to change the order.', items: ITEMS.map(({ id, icon, label, hidden }) => ({ id, icon, label, hidden: !!hidden })) },
        { key: 'showNew', type: 'bool', label: 'Keep new game menu items', help: 'A menu entry the game adds later that is not in the list above is shown at the end.', default: true },
        { key: 'submenus', type: 'bool', label: 'Show submenus', help: 'A ▸ button on Home (the wave gates), Guild, PvP, Artisans Guild, Merchant and Classes opens their other pages.', default: true },
        { key: 'quests', type: 'bool', label: 'Daily quests under Battle Pass', help: 'A ▸ button on Battle Pass shows today\'s quests with progress. Loaded only when you open it.', default: true },
        { key: 'dungeons', type: 'bool', label: 'Open dungeons under Guild', help: 'The Guild group lists the dungeons your guild has open right now, each linking to its map. It starts open; the list is read at most every 2 minutes.', default: true },
        { key: 'weekly', type: 'bool', label: 'Weekly rank and damage', help: 'Your weekly leaderboard rank next to your level in the menu, and your weekly damage under it. Read from the Weekly page at most every 5 minutes.', default: true },
      ],
    });
  } else if (Core && Core.ui) console.warn('[sidebar] this Core has no Core.settings (needs 3.19+): using the default order, no options button.');
  /* module gate: runs only when this module is switched on in Options and the page matches */
  if (window.__uicSidebar) return;
  if (!VS.on('sidebar')) return;


  /* --------------------------------------------------------------- helpers */
  const path = (s) => String(s || '').replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase() || '/';
  const query = (s) => { const i = String(s || '').indexOf('?'); return i < 0 ? new URLSearchParams() : new URLSearchParams(String(s).slice(i + 1).split('#')[0]); };
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v); }
    kids.flat().forEach((c) => { if (c != null) n.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  };
  const cfg = () => (hasSettings
    ? { list: (VS.list(ID, 'items') || []).length ? VS.list(ID, 'items') : ITEMS.map((i) => Object.assign({}, i, { hidden: !!i.hidden })), showNew: VS.get(ID, 'showNew') !== false, submenus: VS.get(ID, 'submenus') !== false, quests: VS.get(ID, 'quests') !== false, dungeons: VS.get(ID, 'dungeons') !== false, weekly: VS.get(ID, 'weekly') !== false }
    : { list: ITEMS.map((i) => Object.assign({}, i, { hidden: !!i.hidden })), showNew: true, submenus: true, quests: true, dungeons: true, weekly: true });

  /* ------------------------------------------------------------------ build */
  let drawn = [], busy = false;

  // What the game's own menu lists right now: { href, icon, label } per entry.
  function nativeEntries(nav) {
    return [...nav.querySelectorAll('a.side-nav-item')].filter((a) => !a.dataset.uic).map((a) => ({
      href: a.getAttribute('href') || '',
      icon: ((a.querySelector('.side-icon') || {}).textContent || '').trim(),
      label: ((a.querySelector('.side-label') || {}).textContent || a.textContent || '').trim(),
    }));
  }
  // Highest event=N wins ("the newest one").
  function newestEvent(native) {
    const ev = native.filter((n) => path(n.href) === '/event_page.php');
    ev.sort((a, b) => (parseInt(query(b.href).get('event'), 10) || 0) - (parseInt(query(a.href).get('event'), 10) || 0));
    return ev[0] || null;
  }

  /* ---------------------------------------------------------- submenus */
  const OPEN_KEY = 'uic_sidebar_open';
  const openState = () => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') || {}; } catch (_) { return {}; } };
  const setOpen = (id, on) => { const o = openState(); o[id] = on ? 1 : 0; try { localStorage.setItem(OPEN_KEY, JSON.stringify(o)); } catch (_) {} };
  const samePage = (href, here) => path(href) === here.path;

  function link(item, active, cls) {
    return el('a', { class: 'side-nav-item' + (cls ? ' ' + cls : '') + (active ? ' active' : ''), href: item.href, 'data-uic': item.id },
      el('span', { class: 'side-icon' }, item.icon), el('span', { class: 'side-label' }, item.label));
  }

  /* ----------------------------------------------------- daily quests */
  const BP_KEY = 'uic_sidebar_bp', BP_TTL = 5 * 60 * 1000;
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const who = () => { const a = document.querySelector('#sideDrawer a[href*="player.php?pid="], .side-drawer a[href*="player.php?pid="]'); const m = a && /pid=(\d+)/.exec(a.getAttribute('href') || ''); return m ? m[1] : ''; };
  const cached = (key, ttl) => { try { const c = JSON.parse(sessionStorage.getItem(key) || 'null'); if (c && c.who === who() && Date.now() - c.t < ttl) return c.data; } catch (_) {} return null; };
  const keep = (key, data) => { try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), who: who(), data })); } catch (_) {} };
  function parseQuests(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const card = [...doc.querySelectorAll('.card')].find((c) => /daily quests/i.test((c.querySelector('.title') || {}).textContent || ''));
    if (!card) return null;
    return {
      title: clean((card.querySelector('.title') || {}).textContent) || 'Daily Quests',
      quests: [...card.querySelectorAll('.quest')].map((q) => {
        const mutes = q.querySelectorAll('.muted'), bar = q.querySelector('.progress div');
        const progress = clean((mutes[mutes.length - 1] || {}).textContent);
        return { name: clean((q.querySelector('strong') || {}).textContent), details: clean((mutes[0] || {}).textContent),
          pct: parseFloat(bar && bar.style && bar.style.width) || 0, progress, done: /completed|✅/i.test(progress) };
      }),
    };
  }
  async function getQuests(force) {
    if (!force) { const c = cached(BP_KEY, BP_TTL); if (c) return c; }
    const res = await fetch('/battle_pass.php', { credentials: 'same-origin' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = parseQuests(await res.text());
    if (!data) throw new Error('no daily quests on the page');
    keep(BP_KEY, data);
    return data;
  }
  const bar = (pct, big) => el('span', { class: 'uic-sq-bar' + (big ? ' uic-sq-bar-lg' : '') }, el('i', { style: 'width:' + Math.max(0, Math.min(100, pct)) + '%' }));
  function fillQuests(box, force) {
    box.replaceChildren(el('div', { class: 'uic-sq-msg' }, 'Loading quests…'));
    getQuests(force).then((d) => {
      box.replaceChildren(
        el('div', { class: 'uic-sq-head' }, el('span', {}, d.title), el('button', { class: 'uic-sq-refresh', type: 'button', title: 'Reload', 'aria-label': 'Reload quests', onclick: () => fillQuests(box, true) }, '↻')),
        ...d.quests.map((q) => el('button', { class: 'uic-sq' + (q.done ? ' is-done' : ''), type: 'button', onclick: () => questModal(q) },
          el('span', { class: 'uic-sq-name' }, q.name), bar(q.pct), el('span', { class: 'uic-sq-txt' }, q.progress))));
    }).catch(() => {
      box.replaceChildren(el('div', { class: 'uic-sq-msg' }, 'Could not load the quests. ', el('button', { class: 'uic-sq-refresh', type: 'button', onclick: () => fillQuests(box, true) }, 'Try again')));
    });
  }

  /* --------------------------------------------- open guild dungeons */
  const GD_KEY = 'uic_sidebar_gd', GD_TTL = 2 * 60 * 1000;
  // guild_dungeon.php lists the dungeons your guild has OPEN under "Active Dungeon Templates" (one card each, with an Enter link).
  function parseDungeons(doc) {
    const title = [...doc.querySelectorAll('.section-title')].find((t) => /active dungeon/i.test(t.textContent));
    if (!title) return null;                                          // not the dungeon list (signed out, no guild)
    let grid = title.nextElementSibling;
    while (grid && !grid.matches('.grid') && !grid.matches('.section-title')) grid = grid.nextElementSibling;
    if (!grid || !grid.matches('.grid')) return [];                   // the section is empty
    return [...grid.querySelectorAll('.card')].map((c) => {
      const a = [...c.querySelectorAll('a')].find((x) => /guild_dungeon_enter\.php/i.test(x.getAttribute('href') || ''));
      if (!a) return null;
      const op = [...c.querySelectorAll('.tag')].map((t) => clean(t.textContent)).find((t) => /^opened/i.test(t)) || '';
      return {
        id: (/[?&]id=(\d+)/.exec(a.getAttribute('href')) || [])[1] || '',
        name: clean((c.querySelector('.h') || {}).textContent) || 'Dungeon',
        href: '/' + String(a.getAttribute('href')).replace(/^\/+/, ''),
        opened: op.replace(/\d{4}-\d{2}-\d{2}\s+(\d{2}:\d{2}):\d{2}/, '$1'),
      };
    }).filter(Boolean);
  }
  async function getDungeons(force) {
    if (!force) { const c = cached(GD_KEY, GD_TTL); if (c) return c; }
    let doc;
    if (path(location.pathname) === '/guild_dungeon.php') doc = document;   // already on the list: no request
    else {
      const res = await fetch('/guild_dungeon.php', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    }
    const data = parseDungeons(doc);
    if (!data) throw new Error('no dungeon list on the page');
    keep(GD_KEY, data);
    return data;
  }
  function fillDungeons(box, force) {
    box.replaceChildren(el('div', { class: 'uic-sq-msg' }, 'Loading dungeons…'));
    const q = new URLSearchParams(location.search);
    const here = (/guild_dungeon_enter\.php/i.test(location.pathname) ? q.get('id') : q.get('instance_id')) || '';
    getDungeons(force).then((list) => {
      box.replaceChildren(
        el('div', { class: 'uic-sq-head' }, el('span', {}, 'Open dungeons' + (list.length ? ' (' + list.length + ')' : '')),
          el('button', { class: 'uic-sq-refresh', type: 'button', title: 'Reload', 'aria-label': 'Reload open dungeons', onclick: () => fillDungeons(box, true) }, '↻')),
        ...(list.length
          ? list.map((d) => el('a', { class: 'side-nav-item uic-sub uic-dg' + (d.id && d.id === here ? ' active' : ''), href: d.href, 'data-uic': 'gd-' + d.id, title: d.opened || null },
            el('span', { class: 'side-icon' }, '🕳️'), el('span', { class: 'side-label' }, d.name, d.opened ? el('small', { class: 'uic-dg-when' }, d.opened) : null)))
          : [el('div', { class: 'uic-sq-msg' }, 'No dungeon is open right now.')]));
    }).catch(() => {
      box.replaceChildren(el('div', { class: 'uic-sq-msg' }, 'Could not load the open dungeons. ', el('button', { class: 'uic-sq-refresh', type: 'button', onclick: () => fillDungeons(box, true) }, 'Try again')));
    });
  }

  /* ------------------------------------------------ weekly rank + damage */
  // weekly.php shows "YOUR RANKING": #265 and "• 701,864,411,299 damage". The rank goes next to your level, the damage under it.
  // (Same element ids as the old Veyra script, so running both never shows it twice.)
  const WK_KEY = 'uic_sidebar_weekly', WK_TTL = 5 * 60 * 1000;
  function parseWeekly(doc) {
    const box = doc.querySelector('#quick-rank-display');
    if (!box) return null;
    const spans = [...box.querySelectorAll('span')].map((x) => clean(x.textContent));
    const i = spans.findIndex((t) => /^#\d+$/.test(t));
    const rank = i >= 0 ? spans[i] : null;
    let damage = (i >= 0 && spans[i + 1]) || spans.find((t) => /damage/i.test(t)) || null;
    if (damage) damage = damage.replace(/^[•\s]+/, '').trim();
    return rank || damage ? { rank, damage } : null;
  }
  async function getWeekly() {
    const c = cached(WK_KEY, WK_TTL); if (c) return c;
    let doc;
    if (path(location.pathname) === '/weekly.php') doc = document;
    else {
      const res = await fetch('/weekly.php', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    }
    const data = parseWeekly(doc);
    if (!data) throw new Error('your ranking is not on the page');
    keep(WK_KEY, data);
    return data;
  }
  const levelEl = () => document.querySelector('.small-user .small-user-meta .small-level');
  function unpaintWeekly() {
    const lvl = levelEl(); if (!lvl) return;
    if (lvl.dataset.uicBase !== undefined) lvl.textContent = lvl.dataset.uicBase;
    const d = document.getElementById('weekly-damage'); if (d) d.remove();
  }
  function paintWeekly(d) {
    const lvl = levelEl(); if (!lvl) return;
    if (lvl.dataset.uicBase === undefined) lvl.dataset.uicBase = lvl.textContent.replace(/\s*Ranking\s*#\d+\s*$/i, '').trim();
    lvl.textContent = lvl.dataset.uicBase + (d.rank ? ' Ranking ' + d.rank : '');
    let dmg = document.getElementById('weekly-damage');
    if (!d.damage) { if (dmg) dmg.remove(); return; }
    if (!dmg) { dmg = el('div', { id: 'weekly-damage' }); lvl.after(dmg); }
    dmg.textContent = d.damage; dmg.title = 'Your damage on this week\'s leaderboard';
  }
  function weekly() {
    if (!cfg().weekly) { unpaintWeekly(); return; }
    getWeekly().then(paintWeekly).catch((e) => console.debug('[sidebar] weekly rank not shown:', e && e.message));
  }

  function questModal(q) {
    const back = el('div', { class: 'uic-sq-back' });
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    function close() { back.remove(); document.removeEventListener('keydown', onKey, true); }
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', onKey, true);
    back.append(el('div', { class: 'uic-sq-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': q.name },
      el('button', { class: 'uic-sq-x', type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
      el('div', { class: 'uic-sq-type' }, 'Daily quest'), el('h3', {}, q.name), el('p', {}, q.details), bar(q.pct, true), el('div', { class: 'uic-sq-txt' }, q.progress)));
    document.body.append(back);
  }

  function make(item, here, opt) {
    const kids = opt.submenus && item.kids && item.kids.length ? item.kids : null;
    const hasQ = !!(opt.quests && item.quests);
    const hasD = !!(opt.dungeons && item.dungeons);
    const own = samePage(item.href, here) && (!item.event || query(item.href).get('event') === here.query.get('event'));
    if (!kids && !hasQ && !hasD) return link(item, own);

    // A wave gate shares one page with the others: it is the current one only when gate AND wave match.
    const kidOn = (k) => !k.head && samePage(k.href, here) && (!/[?&]wave=/.test(k.href) || (query(k.href).get('gate') === here.query.get('gate') && query(k.href).get('wave') === here.query.get('wave')));
    const kidActive = !!kids && kids.some(kidOn);
    const saved = openState()[item.id];
    const open = (saved === 1 ? true : saved === 0 ? false : hasD) || kidActive;   // untouched: the Guild group starts open so its dungeons show
    const grp = el('div', { class: 'uic-side-grp' + (open ? ' is-open' : ''), 'data-uic': item.id });
    const panel = hasQ ? el('div', { class: 'uic-side-quests' }) : null;
    const dpanel = hasD ? el('div', { class: 'uic-side-open' }) : null;
    const load = () => [[panel, fillQuests], [dpanel, fillDungeons]].forEach(([p, f]) => { if (p && !p.dataset.loaded) { p.dataset.loaded = '1'; f(p); } });
    const chev = el('button', { class: 'uic-side-chev', type: 'button', 'aria-expanded': String(open), title: 'Show / hide ' + item.label + ' pages', 'aria-label': 'Show or hide ' + item.label + ' pages',
      onclick: (e) => {
        e.preventDefault(); e.stopPropagation();
        const on = !grp.classList.contains('is-open');
        grp.classList.toggle('is-open', on); chev.setAttribute('aria-expanded', String(on)); setOpen(item.id, on);
        if (on) load();
      } }, '▸');
    grp.append(
      el('div', { class: 'uic-side-head' }, link(item, own || kidActive), chev),
      el('div', { class: 'uic-side-sub' }, kids ? kids.map((k) => (k.head ? el('div', { class: 'uic-sub-head' }, k.head) : link(k, kidOn(k), 'uic-sub'))) : null, panel, dpanel));
    if (open) load();
    return grp;
  }

  function render() {
    const nav = document.querySelector('#sideDrawer .side-nav, .side-drawer .side-nav');
    if (!nav || busy) return;
    busy = true;
    try {
      // The game's own entries are read ONCE (our own are marked data-uic and skipped), then kept.
      const native = nav._uicNative || (nav._uicNative = nativeEntries(nav));
      const here = { path: path(location.pathname), query: new URLSearchParams(location.search) };
      const { list, showNew, submenus, quests, dungeons } = cfg();
      const nativeBy = new Map(native.map((n) => [path(n.href) + (path(n.href) === '/event_page.php' ? '' : ''), n]));
      const out = [], used = new Set();
      list.forEach((it) => {
        if (it.hidden) { used.add(path(it.href)); return; }
        const meta = ITEMS.find((x) => x.id === it.id) || it;
        let item = { id: it.id, icon: meta.icon, label: it.label || meta.label, href: meta.href, kids: meta.kids, quests: meta.quests, dungeons: meta.dungeons };
        if (meta.event) {
          const ne = newestEvent(native);
          if (!ne) return;                               // no event running: nothing to show
          item = { id: it.id, icon: ne.icon || meta.icon, label: ne.label || meta.label, href: ne.href };
        } else {
          const n = nativeBy.get(path(meta.href));
          if (n && n.icon && meta.keepNativeLabel) { item.label = n.label || item.label; item.icon = n.icon || item.icon; }
          if (n && n.href) item.href = n.href;           // keep any query string the game uses
        }
        used.add(path(item.href));
        out.push(item);
      });
      if (showNew) {
        const known = new Set(ITEMS.flatMap((i) => [path(i.href)].concat((i.kids || []).filter((k) => k.href && !/\?/.test(k.href)).map((k) => path(k.href)))));
        const shownEvent = out.find((o) => o.id === 'event');
        native.forEach((n) => {
          const p = path(n.href);
          if (!n.href || /logout|^#/.test(n.href)) return;
          if (known.has(p) || used.has(p)) return;
          out.push({ id: 'new:' + p, icon: n.icon || '•', label: n.label || p, href: n.href });
        });
        void shownEvent;
      }
      if (!out.length) return;                         // nothing to draw: leave the game's own menu alone
      nav.replaceChildren(...out.map((o) => make(o, here, { submenus, quests, dungeons })));
      drawn = out;
    } finally { busy = false; }
  }

  function addGear() {
    if (!hasSettings) return;
    const title = document.querySelector('#sideDrawer .side-title, .side-drawer .side-title');
    if (!title || title.querySelector('.uic-side-gear')) return;
    const gear = el('button', { class: 'uic-side-gear', type: 'button', title: 'Sidebar options', 'aria-label': 'Sidebar options', onclick: (e) => { e.preventDefault(); e.stopPropagation(); VS.open(ID); } }, '⚙');
    const close = title.querySelector('.side-close-btn');
    if (close) close.before(gear); else title.append(gear);
  }
  function css() {
    if (document.getElementById('uic-sidebar-css')) return;
    const s = el('style', { id: 'uic-sidebar-css' });
    s.textContent = [
      '.uic-side-gear{margin-left:auto;margin-right:6px;background:#1e1f2c;border:1px solid #2b2d44;color:#cfd3ea;border-radius:8px;padding:3px 8px;font-size:13px;line-height:1.2;cursor:pointer}',
      '.uic-side-gear:hover{background:#2a2c44;color:#fff}',
      /* The disclosure control is the trailing segment of the menu row, not a second floating button. */
      '.uic-side-grp{margin-bottom:8px}',
      '.uic-side-head{display:flex;align-items:stretch;gap:0;min-width:0;overflow:hidden;background:#1a1b25;border:1px solid #2b2d44;border-radius:10px;box-shadow:0 4px 12px rgba(0,0,0,.35)}',
      '.uic-side-head>.side-nav-item{flex:1 1 auto;min-width:0;margin:0!important;border:0!important;border-radius:0!important;box-shadow:none!important;background:transparent!important}',
      '.uic-side-head>.side-nav-item:hover{background:rgba(255,255,255,.045)!important}',
      '.uic-side-head>.side-nav-item.active{background:rgba(127,137,255,.12)!important}',
      '.uic-side-chev{flex:0 0 34px;align-self:stretch;display:flex;align-items:center;justify-content:center;padding:0;margin:0;border:0;border-left:1px solid rgba(207,211,234,.16);border-radius:0;background:transparent;color:#cfd3ea;cursor:pointer;font-size:13px;line-height:1;box-shadow:none;transition:transform .12s ease,background .12s ease}',
      '.uic-side-chev:hover{background:rgba(255,255,255,.07);color:#fff}',
      '.uic-side-chev:focus-visible,.uic-sq:focus-visible,.uic-sq-refresh:focus-visible{outline:2px solid #7f89ff;outline-offset:2px}',
      '.uic-side-grp.is-open>.uic-side-head>.uic-side-chev{transform:rotate(90deg)}',
      '.uic-side-sub{display:none;margin:6px 0 0 14px}',
      '.uic-side-grp.is-open>.uic-side-sub{display:block}',
      '.side-nav-item.uic-sub{font-size:12px;padding:7px 10px;margin-bottom:6px;border-left:3px solid #7f89ff;box-shadow:none}',
      '.uic-sub-head{font-size:11px;font-weight:700;color:#cfd3ea;margin:8px 0 6px 2px}',
      '.uic-sub-head:first-child{margin-top:0}',
      '.uic-side-quests,.uic-side-open{margin-bottom:6px}',
      '.side-nav-item.uic-dg{border-left-color:#5aa4e5}',
      '.uic-dg-when{display:block;font-size:10px;font-weight:400;color:#9aa0b8;margin-top:1px}',
      '#weekly-damage{font-size:11px;color:#89b4fa;margin-top:2px}',
      '.uic-sq-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;font-weight:700;color:#cfd3ea;margin:0 0 6px}',
      '.uic-sq-refresh{background:none;border:0;color:#9aa0b8;font:inherit;font-size:12px;cursor:pointer;padding:2px 4px;text-decoration:underline}',
      '.uic-sq-refresh:hover{color:#fff}',
      '.uic-sq-msg{font-size:11px;color:#9aa0b8;padding:6px 2px}',
      '.uic-sq{display:flex;flex-direction:column;gap:5px;width:100%;text-align:left;font:inherit;color:#d5d9f5;background:#1a1b25;border:1px solid #2b2d44;border-left:3px solid #7f89ff;border-radius:8px;padding:7px 9px;margin-bottom:6px;cursor:pointer}',
      '.uic-sq:hover{background:#22243a}',
      '.uic-sq.is-done{border-left-color:#5fbf86}',
      '.uic-sq-name{font-size:11px;font-weight:700;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.uic-sq-bar{display:block;height:5px;border-radius:999px;background:#2a2b3a;overflow:hidden}',
      '.uic-sq-bar i{display:block;height:100%;background:#7f89ff;border-radius:999px}',
      '.uic-sq.is-done .uic-sq-bar i{background:#5fbf86}',
      '.uic-sq-bar-lg{height:8px;margin:12px 0 6px}',
      '.uic-sq-txt{font-size:10.5px;color:#9aa0b8}',
      '.uic-sq-back{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.68)}',
      '.uic-sq-dlg{position:relative;width:min(380px,100%);background:#1a1b25;color:#e0e0e0;border:1px solid #2b2d44;border-radius:14px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,.55);font-family:"Segoe UI",Arial,sans-serif}',
      '.uic-sq-dlg h3{margin:4px 22px 8px 0;font-size:16px;color:#f1f2fa;line-height:1.3}',
      '.uic-sq-dlg p{margin:0;font-size:13px;line-height:1.5;color:#b9bbd1}',
      '.uic-sq-type{font-size:11px;font-weight:700;color:#9aa0ff;text-transform:uppercase;letter-spacing:.04em}',
      '.uic-sq-x{position:absolute;top:8px;right:10px;background:none;border:0;color:#9aa0b8;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px}',
      '.uic-sq-x:hover{color:#fff}',
      '@media (prefers-reduced-motion:reduce){.uic-side-chev{transition:none}}',
    ].join('');
    (document.head || document.documentElement).appendChild(s);
  }

  /* ------------------------------------------------------------------ start */
  function start() {
    css(); addGear(); render(); weekly();
    window.addEventListener('popstate', render);
    window.addEventListener('uic:routechange', render);
    if (hasSettings) VS.onChange(ID, (k) => { render(); if (k === 'weekly') weekly(); });
    // If the game redraws its menu (or our list is wiped), draw ours again. The observer ignores our own changes.
    const nav = document.querySelector('#sideDrawer .side-nav, .side-drawer .side-nav');
    if (nav) {
      let t = 0;
      new MutationObserver(() => {
        if (busy) return;
        const foreign = [...nav.children].some((c) => !c.dataset || !c.dataset.uic);
        if (!foreign) return;
        clearTimeout(t); t = setTimeout(() => { nav._uicNative = null; render(); addGear(); }, 50);
      }).observe(nav, { childList: true });
    }
    window.__uicSidebar = { render, items: () => drawn.slice() };
  }

  function boot() {
    if (document.querySelector('#sideDrawer .side-nav, .side-drawer .side-nav')) return start();
    // The drawer is not there yet (script ran very early) or this page has none: wait a little, then give up quietly.
    let tries = 0;
    const iv = setInterval(() => {
      if (document.querySelector('#sideDrawer .side-nav, .side-drawer .side-nav')) { clearInterval(iv); start(); }
      else if (++tries > 100) clearInterval(iv);
    }, 100);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();

/* ====================================================================== PETS ====================================================================== */
(function pets() {
  'use strict';


  const ID = 'pets';
  const DEFAULTS = { feedButton: true, confirm: true };
  const FALLBACK = [{ id: '36', label: 'XL', exp: 100000 }, { id: '96', label: 'M', exp: 9000 }, { id: '32', label: 'S', exp: 300 }];   // only used if the Feed window is missing
  const Core = window.Core;
  const hasSettings = VS.ok;

  if (hasSettings) {
    VS.define(ID, {
      title: 'Pets', icon: '🐾',
      fields: [
        { key: 'feedButton', type: 'bool', label: 'Show a Feed button on each pet', default: DEFAULTS.feedButton, help: 'Feeds the treats shown beside it, to reach the next level.' },
        { key: 'confirm', type: 'bool', label: 'Ask before feeding', default: DEFAULTS.confirm },
      ],
    });
  }
  /* module gate: runs only when this module is switched on in Options and the page matches */
  if (!/\/pets\.php/i.test(location.pathname)) return;
  if (window.__uicPets) return;
  if (!VS.on('pets')) return;

  const mem = Object.assign({}, DEFAULTS);
  const S = {
    get: (k) => (hasSettings ? VS.get(ID, k) : mem[k]),
  };

  /* --------------------------------------------------------------- helpers */
  const NF = new Intl.NumberFormat();
  const fmt = (n) => NF.format(Math.max(0, Math.floor(Number(n) || 0)));
  const num = (t) => { const n = parseInt(String(t == null ? '' : t).replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? n : NaN; };
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v); }
    kids.flat().forEach((c) => { if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  };
  const toast = (msg, ok) => { try { if (Core && Core.ui && Core.ui.toast) { Core.ui.toast(msg, ok !== false, 3500); return; } } catch (_) {} if (ok === false) console.warn('[pets]', msg); };
  const parseJson = (raw) => { if (Core && Core.parseJson) return Core.parseJson(raw); try { return JSON.parse(raw); } catch (_) { return null; } };
  const DBG = { last: null };

  /* ---------------------------------------------------------------- treats */
  // Read from the game's Feed window:  .card[data-item-id]  with  "+9000 EXP",  .food-qty (owned),  a .feed-btn.
  function readTreats() {
    const out = [];
    document.querySelectorAll('#petFoodModal .card[data-item-id]').forEach((card) => {
      const exp = num((/\+\s*([\d,]+)\s*EXP/i.exec(card.textContent) || [])[1]);
      if (!(exp > 0)) return;
      const nameEl = [...card.querySelectorAll('div')].find((d) => /font-weight:\s*600/.test(d.getAttribute('style') || ''));
      const name = nameEl ? nameEl.textContent.trim() : 'Treat';
      const label = (name.split(/\s+/).pop() || name).slice(0, 4);
      const qtyEl = card.querySelector('.food-qty');
      out.push({ id: card.getAttribute('data-item-id'), name, label, exp, own: qtyEl ? Math.max(0, num(qtyEl.textContent) || 0) : 0, card });
    });
    if (!out.length) return FALLBACK.map((t) => Object.assign({ name: t.label, own: Infinity, card: null, assumed: true }, t)).sort((a, b) => b.exp - a.exp);
    return out.sort((a, b) => b.exp - a.exp);
  }

  // Cover `need` EXP: largest treats as many whole times as fit, then the smallest one rounds up the rest.
  function bestCombo(need, treats) {
    const parts = []; let rem = need;
    treats.forEach((t, i) => {
      if (rem <= 0) return;
      const last = i === treats.length - 1;
      const n = last ? Math.ceil(rem / t.exp) : Math.floor(rem / t.exp);
      if (n > 0) { parts.push({ t, n }); rem -= n * t.exp; }
    });
    return parts;
  }
  const owned = (parts) => parts.every((p) => p.n <= p.t.own);
  const label = (parts) => parts.map((p) => p.n + ' ' + p.t.label).join(' + ') || '—';
  const total = (parts) => parts.reduce((s, p) => s + p.n * p.t.exp, 0);

  // Everything worth showing in the hover list, best first, no duplicates.
  function allCombos(need, treats) {
    const rows = []; const seen = new Set();
    const add = (name, parts) => { const k = label(parts); if (!parts.length || seen.has(k)) return; seen.add(k); rows.push({ name, parts }); };
    add('Least waste', bestCombo(need, treats));
    treats.forEach((t) => add(t.label + ' only', [{ t, n: Math.ceil(need / t.exp) }]));
    if (treats.length > 1) {
      const small = treats[treats.length - 1];
      treats.slice(0, -1).forEach((big) => {
        const max = Math.floor(need / big.exp); if (max < 1) return;
        const steps = []; for (let m = max; m >= 1; m--) steps.push(m);
        const pick = steps.length > 5 ? [0, 1, 2, 3, 4].map((i) => steps[Math.round(i * (steps.length - 1) / 4)]) : steps;   // keep the list short
        [...new Set(pick)].forEach((m) => add('Mix', [{ t: big, n: m }, { t: small, n: Math.ceil((need - m * big.exp) / small.exp) }].filter((p) => p.n > 0)));
      });
    }
    return rows;
  }

  /* ----------------------------------------------------------------- cards */
  const cards = () => [...document.querySelectorAll('.slot-box[data-pet-inv-id]')].filter((c) => c.querySelector('.exp-current') && c.querySelector('.exp-required'));
  const needOf = (c) => num(c.querySelector('.exp-required').textContent) - num(c.querySelector('.exp-current').textContent);
  const petName = (c) => { const img = c.querySelector('.pet-img-wrap img'); return (img && img.getAttribute('alt')) || 'this pet'; };

  let treats = [];
  function decorate(c) {
    const need = needOf(c);
    let box = c.querySelector(':scope .uic-pet-need');
    if (!(need > 0)) { if (box) box.remove(); return; }
    if (!box) {
      box = el('div', { class: 'uic-pet-need' });
      const anchor = c.querySelector('.exp-top') || c.querySelector('.exp-current').parentNode;
      anchor.insertAdjacentElement('afterend', box);
    }
    const parts = bestCombo(need, treats), ok = owned(parts);
    box.dataset.need = String(need);
    box.replaceChildren();
    const txt = el('span', { class: 'uic-pet-txt' + (ok ? '' : ' short'), title: 'Hover for every combination' }, 'Needs ', el('b', null, fmt(need)), ' EXP · ', label(parts));
    box.append(txt);
    if (S.get('feedButton')) {
      const btn = el('button', { type: 'button', class: 'uic-pet-feed', disabled: !ok, title: ok ? 'Feed ' + label(parts) + ' to ' + petName(c) : 'You do not own enough of these treats' }, 'Feed');
      btn.addEventListener('click', (e) => { e.stopPropagation(); feed(c); });
      box.append(btn);
    }
    txt.addEventListener('mouseenter', (e) => showTip(c, txt, e, false));
    txt.addEventListener('mouseleave', () => { if (!tip.pinned) hideTip(); });
    txt.addEventListener('click', (e) => { e.stopPropagation(); if (tip.pinned && tip.owner === txt) { hideTip(); } else { showTip(c, txt, e, true); } });
  }
  function refresh() { treats = readTreats(); cards().forEach(decorate); if (tip.owner && !document.contains(tip.owner)) hideTip(); }

  /* --------------------------------------------------------------- tooltip */
  const tip = { node: null, owner: null, pinned: false };
  function showTip(c, owner, ev, pin) {
    const need = needOf(c); if (!(need > 0)) return;
    if (!tip.node) { tip.node = el('div', { class: 'uic-pet-tip' }); document.body.appendChild(tip.node); }
    tip.owner = owner; tip.pinned = !!pin;
    const rows = allCombos(need, treats);
    tip.node.replaceChildren(
      el('div', { class: 'uic-pet-tip-h' }, petName(c) + ' — ', el('b', null, fmt(need) + ' EXP'), ' to next level'),
      ...rows.map((r) => {
        const ok = owned(r.parts); const over = total(r.parts) - need;
        const lack = r.parts.filter((p) => p.n > p.t.own).map((p) => (p.n - p.t.own) + ' more ' + p.t.label);
        return el('div', { class: 'uic-pet-row' + (ok ? '' : ' short') },
          el('span', { class: 'n' }, r.name), el('span', { class: 'c' }, label(r.parts)),
          el('span', { class: 'o' }, ok ? (over ? '+' + fmt(over) + ' extra' : 'exact') : 'need ' + lack.join(', ')));
      }),
      el('div', { class: 'uic-pet-tip-f' }, 'You own: ' + (treats.map((t) => fmt(t.own) + ' ' + t.label).join(' · ') || 'no treats')));
    tip.node.style.display = 'block';
    const r = owner.getBoundingClientRect(), w = tip.node.offsetWidth, h = tip.node.offsetHeight;
    let left = Math.min(Math.max(8, r.left), Math.max(8, innerWidth - w - 8));
    let top = r.bottom + 6; if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
    tip.node.style.left = left + 'px'; tip.node.style.top = top + 'px';
  }
  function hideTip() { if (tip.node) tip.node.style.display = 'none'; tip.pinned = false; tip.owner = null; }

  /* --------------------------------------------------------------- feeding */
  let busy = false;
  async function feedOnce(petId, item, qty) {
    const body = new URLSearchParams({ pet_inv_id: petId, item_id: item, qty: String(qty) });
    let raw;
    try {
      const res = await fetch('pet_feed.php', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), credentials: 'same-origin' });
      raw = await res.text();
    } catch (_) { return { ok: false, message: 'Network error' }; }
    DBG.last = raw;
    const data = parseJson(raw);
    if (!data) return { ok: false, message: 'Unreadable reply from pet_feed.php' };
    if (data.status !== 'success') return { ok: false, message: String(data.message || 'The server refused to feed') };
    return { ok: true, data, used: typeof data.qty_used === 'number' ? Math.max(1, data.qty_used) : qty };
  }
  // Same fields the game's own Feed window updates, on every card of this pet.
  function paintPet(petId, d) {
    document.querySelectorAll('.slot-box[data-pet-inv-id="' + petId + '"]').forEach((c) => {
      const set = (sel, v) => { const n = c.querySelector(sel); if (n && v != null) n.textContent = v; };
      if (typeof d.level === 'number') set('.pet-level', d.level);
      if (typeof d.attack === 'number') set('[data-attack]', d.attack);
      if (typeof d.defense === 'number') set('[data-defense]', d.defense);
      const pow = c.querySelector('[data-power]'); if (pow && typeof d.power_text === 'string') { pow.textContent = d.power_text; pow.style.display = d.power_text ? '' : 'none'; }
      if (typeof d.exp_current === 'number') set('[data-exp-current]', d.exp_current);
      if (typeof d.exp_required === 'number') set('[data-exp-required]', d.exp_required);
      const fill = c.querySelector('[data-exp-fill]'); if (fill && typeof d.exp_percent === 'number') fill.style.width = d.exp_percent + '%';
    });
  }
  function useUp(t, used) {
    if (!t.card) return;
    const q = t.card.querySelector('.food-qty'), inp = t.card.querySelector('.feed-qty');
    const left = Math.max(0, (num(q && q.textContent) || 0) - used);
    if (q) q.textContent = String(left);
    if (inp) { inp.max = String(left); if (num(inp.value) > left) inp.value = String(Math.max(1, left)); }
    if (left === 0) t.card.remove();
  }
  async function feed(c) {
    if (busy) return;
    const petId = c.getAttribute('data-pet-inv-id'), need = needOf(c);
    if (!petId || !(need > 0)) return;
    treats = readTreats();
    const parts = bestCombo(need, treats);
    if (!parts.length || !owned(parts) || parts.some((p) => p.t.assumed)) { toast('Not enough treats for ' + petName(c), false); return; }
    if (S.get('confirm') && !window.confirm('Feed ' + label(parts) + ' to ' + petName(c) + '?\n(' + fmt(total(parts)) + ' EXP for ' + fmt(need) + ' needed)')) return;
    busy = true; document.querySelectorAll('.uic-pet-feed').forEach((b) => { b.disabled = true; });
    let fed = 0, failed = '';
    for (const p of parts) {
      const r = await feedOnce(petId, p.t.id, p.n);
      if (!r.ok) { failed = r.message; break; }
      fed += r.used; useUp(p.t, r.used); paintPet(petId, r.data);
    }
    busy = false; refresh();
    if (failed) toast((fed ? 'Fed ' + fed + ', then stopped: ' : 'Could not feed: ') + failed, false);
    else toast('Fed ' + label(parts) + ' to ' + petName(c));
  }

  /* ------------------------------------------------------------------- css */
  function css() {
    if (document.getElementById('uic-pets-css')) return;
    const s = document.createElement('style'); s.id = 'uic-pets-css';
    s.textContent = `
      .uic-pet-need{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:4px;font-size:12px;color:#cfd3ef}
      .uic-pet-txt{cursor:help;border-bottom:1px dotted #5a5f8f}
      .uic-pet-txt.short{color:#ffb4a8}
      .uic-pet-txt b{color:#fff}
      .uic-pet-feed{background:#2b2d52;color:#fff;border:1px solid #3a3d66;border-radius:6px;padding:3px 10px;font-size:12px;font-weight:700;cursor:pointer}
      .uic-pet-feed:hover:not(:disabled){background:#3a3e78}
      .uic-pet-feed:disabled{opacity:.4;cursor:not-allowed}
      .uic-pet-tip{position:fixed;z-index:10001;display:none;min-width:260px;max-width:min(360px,calc(100vw - 16px));background:#161827;color:#dfe3ff;border:1px solid #3a3d66;border-radius:10px;padding:10px 12px;box-shadow:0 10px 28px rgba(0,0,0,.5);font-size:12px;line-height:1.5}
      .uic-pet-tip-h{margin-bottom:6px;color:#fff}
      .uic-pet-tip-f{margin-top:6px;padding-top:6px;border-top:1px solid #2b2d44;color:#9aa3d6}
      .uic-pet-row{display:grid;grid-template-columns:92px 1fr auto;gap:8px;padding:2px 0}
      .uic-pet-row .n{color:#9aa3d6}.uic-pet-row .c{font-weight:700;color:#fff}.uic-pet-row .o{color:#90ee90;text-align:right}
      .uic-pet-row.short .c{color:#ffb4a8}.uic-pet-row.short .o{color:#ffb4a8}
    `;
    (document.head || document.documentElement).appendChild(s);
  }

  /* ----------------------------------------------------------------- start */
  function start() {
    if (document.getElementById('uic-pets-css')) return;
    css(); refresh();
    // Redraw whenever the page changes a pet's numbers, a treat count, or adds/removes cards. One pass per burst of changes.
    let t = 0; const queue = () => { clearTimeout(t); t = setTimeout(refresh, 60); };
    const root = document.querySelector('.container') || document.body;
    new MutationObserver((muts) => { if (muts.every((m) => m.target.nodeType === 1 && m.target.closest && m.target.closest('.uic-pet-need, .uic-pet-tip'))) return; queue(); })
      .observe(root, { childList: true, subtree: true, characterData: true });
    const modal = document.getElementById('petFoodModal');
    if (modal) new MutationObserver(queue).observe(modal, { childList: true, subtree: true, characterData: true });
    document.addEventListener('click', (e) => { if (tip.pinned && !(tip.node && tip.node.contains(e.target))) hideTip(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
    if (hasSettings) VS.onChange(ID, refresh);
    window.__uicPets = { treats: () => treats.map((x) => ({ id: x.id, label: x.label, exp: x.exp, own: x.own })), refresh, get last() { return DBG.last; } };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();

/* ====================================================================== DUNGEON-ATTACK ====================================================================== */
(function dungeonAttack() {
  'use strict';


  const ID = 'dungeon-attack';
  const ATTACKS = [
    { id: 'slash', stamina: 1, skill: 0, label: 'Slash' },
    { id: 'power', stamina: 10, skill: -1, label: 'Power Slash' },
    { id: 'heroic', stamina: 50, skill: -2, label: 'Heroic Slash' },
    { id: 'ultimate', stamina: 100, skill: -3, label: 'Ultimate Slash' },
    { id: 'legendary', stamina: 200, skill: -4, label: 'Legendary Slash' },
    { id: 'worldbreak', stamina: 1000, skill: -5, label: 'World Breaker Slash' },
  ];
  const SKILLS = ATTACKS.map((a) => [a.stamina, a.skill, a.label]);
  const STARTING_ATTACK_ID = 'slash';      // nothing learned for a monster yet: start with Slash and learn from it
  const ATTACK_DMG_KEY = 'autocube_pve_attackdmg_';
  const DMG_HISTORY_MAX = 20, OUTLIER_LOW_MULT = 0.5, OUTLIER_MULT = 1.5, KEEP_FRACTION = 0.6;
  /* Same stopping rules as Cube Suite's PvE caps (and the old Veyra auto farm): what "until damage on the monster" means. */
  const DEFAULTS = { skill: 1, hits: 1, mobCaps: {}, mobRules: {}, hideDead: false, folded: false, groupKinds: false, groupOpen: {}, overkill: true, staminaPotion: false, hpPotion: false };
  /* Not options any more: the attack is always picked the Eco way (saves stamina), there is no pause between hits, and a monster is always joined first. */
  const Core = window.Core;
  const hasSettings = VS.ok;

  /* Every setting of this module lives in the Quick attack panel on the map, in ONE place, so none of them is drawn in Core's options window
     (hidden: true: still stored, still shared between tabs). The module's own on / off switch stays in Options. */
  if (hasSettings) {
    VS.define(ID, {
      title: 'Dungeon Attack', icon: '⚡',
      fields: [
        { key: 'skill', type: 'select', hidden: true, options: SKILLS.map((s) => [s[0], s[2] + ' (' + s[0] + ' stamina)']), default: DEFAULTS.skill },
        { key: 'hits', type: 'number', hidden: true, min: 1, max: 100000, default: DEFAULTS.hits },
        { key: 'mobCaps', type: 'json', hidden: true, default: DEFAULTS.mobCaps },
        { key: 'mobRules', type: 'json', hidden: true, default: DEFAULTS.mobRules },
        { key: 'hideDead', type: 'bool', hidden: true, default: DEFAULTS.hideDead },
        { key: 'folded', type: 'bool', hidden: true, default: DEFAULTS.folded },
        { key: 'groupKinds', type: 'bool', hidden: true, default: DEFAULTS.groupKinds },
        { key: 'groupOpen', type: 'json', hidden: true, default: DEFAULTS.groupOpen },
        { key: 'overkill', type: 'bool', hidden: true, default: DEFAULTS.overkill },
        { key: 'staminaPotion', type: 'bool', hidden: true, default: DEFAULTS.staminaPotion },
        { key: 'hpPotion', type: 'bool', hidden: true, default: DEFAULTS.hpPotion },
      ],
    });
  }
  /* module gate: runs only when this module is switched on in Options and the page matches */
  if (!/\/guild_dungeon_location\.php/i.test(location.pathname)) return;
  if (window.__uicDungeonAttack) return;
  if (!VS.on('dungeon-attack')) return;

  const mem = Object.assign({}, DEFAULTS);
  const S = {
    get: (k) => (hasSettings ? VS.get(ID, k) : mem[k]),
    set: (k, v) => { if (hasSettings) VS.set(ID, k, v); else mem[k] = v; },
  };

  /* --------------------------------------------------------------- helpers */
  const NF = new Intl.NumberFormat();
  const fmt = (n) => NF.format(Math.max(0, Math.floor(Number(n) || 0)));
  const shortNum = (n) => { n = Math.floor(Number(n) || 0); const u = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']].find((x) => n >= x[0]); return u ? String(Math.round(n / u[0] * 100) / 100) + u[1] : String(n); };
  const compact = (n) => (Core && Core.compact ? Core.compact(n) : shortNum(n));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const params = new URLSearchParams(location.search);
  const instanceId = params.get('instance_id') || '';
  const skillOf = (cost) => SKILLS.find((s) => s[0] === Number(cost)) || SKILLS[0];
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const num = (v) => { const n = Core && Core.parseNum ? Core.parseNum(v) : parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };   // "5,000,000", "5m", "3b" all work
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v); }
    kids.flat().forEach((c) => { if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  };
  const parseJson = (raw) => { if (Core && Core.parseJson) return Core.parseJson(raw); try { return JSON.parse(raw); } catch (_) { return null; } };
  const DBG = { last: null };
  const damageModelOf = () => 'eco';
  const mobCaps = () => { const v = S.get('mobCaps'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  const mobRules = () => { const v = S.get('mobRules'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  /* Per mob: every kind picks its own stop rule (saved by monster name). The number a "Cap" rule uses is kept in mobCaps, so older saved caps still work and
     a kind keeps its number when it is switched to another rule and back. ruleFor() turns the kind's own rule into what ONE monster is given. */
  const RULES = ['cap', 'exp', 'loot', 'hits', 'skip'];
  function ruleFor(name) {
    const k = norm(name);
    const r = mobRules()[k] || {}, kind = RULES.includes(r.rule) ? r.rule : 'cap';
    if (kind === 'skip') return { mode: 'skip', why: 'skipped by its rule' };
    if (kind === 'cap') { const v = num(mobCaps()[k]); return v ? { mode: 'fixed', cap: v } : { mode: 'skip', why: 'no cap set' }; }
    if (kind === 'hits') return { mode: 'hits', hits: Math.max(1, Math.floor(Number(r.hits) || Number(S.get('hits')) || 1)) };
    if (kind === 'exp') return { mode: 'exp' };
    return { mode: 'loot', lootPick: typeof r.loot === 'string' && r.loot ? r.loot : 'all' };
  }
  // Loot target: 'all' = the rarest drop (highest damage requirement), 'tier:RARE' = the highest requirement among that tier's drops, 'item:Name' = that item's requirement.
  function lootCapFor(info, pick) {
    if (!info) return null;
    if (!pick || pick === 'all' || !info.loot || !info.loot.length) return info.lootCap;
    const kind = pick.slice(0, pick.indexOf(':')), key = pick.slice(pick.indexOf(':') + 1);
    const items = info.loot.filter((x) => (kind === 'tier' ? x.tier === key : x.name === key) && x.req > 0);
    return items.length ? Math.max(...items.map((x) => x.req)) : info.lootCap;
  }
  const tierTitle = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : '');

  /* ----------------------------------------------------------------- cards */
  const cards = () => [...document.querySelectorAll('.mon')].filter((c) => c.querySelector('a[href*="dgmid="]'));
  const midOf = (c) => { const a = c.querySelector('a[href*="dgmid="]'); const m = a && /[?&]dgmid=(\d+)/.exec(a.getAttribute('href')); return m ? m[1] : null; };
  const nameOf = (c) => { const box = c.querySelector('div[style*="font-weight:700"], div[style*="font-weight: 700"]'); if (!box) return 'monster'; const t = [...box.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim(); return t || 'monster'; };
  const pills = (c) => [...c.querySelectorAll('.pill')];
  const hasPill = (c, word) => pills(c).some((p) => p.textContent.trim().toLowerCase() === word);
  const readsDead = (c) => hasPill(c, 'dead') || /^\s*0\s*\/\s*[\d,]+\s*HP/i.test(hpTextEl(c) ? hpTextEl(c).textContent : '');
  // Before a row is decorated its pills and HP text are read; after that the class decides (decorateCard and markDead set it), because isDead runs for every row on every refresh.
  const isDead = (c) => c.classList.contains('dead') || c.classList.contains('uic-da-dead') || (!c.dataset.uicDa && readsDead(c));
  const isJoined = (c) => hasPill(c, 'joined');
  const hpTextEl = (c) => [...c.querySelectorAll('.muted')].find((m) => /\bHP\b/.test(m.textContent) && /\d\s*\/\s*\d/.test(m.textContent) && !m.querySelector('a'));
  const byMid = (mid) => cards().find((c) => midOf(c) === String(mid));

  // Shared verbatim data shape and selection strategy with Cube Suite. This deliberately
  // uses the same localStorage key so both tools learn from the same PvE hits.
  const attackHistoryKey = () => ATTACK_DMG_KEY + instanceId;
  function loadAttackHistory() {
    try { return JSON.parse(localStorage.getItem(attackHistoryKey())) || {}; } catch (_) { return {}; }
  }
  function saveAttackHistory(map) {
    try { localStorage.setItem(attackHistoryKey(), JSON.stringify(map)); }
    catch (_) {
      const keys = Object.keys(map);
      keys.slice(0, Math.ceil(keys.length / 2) || 1).forEach((k) => delete map[k]);
      try { localStorage.setItem(attackHistoryKey(), JSON.stringify(map)); } catch (_) { /* storage may be unavailable */ }
    }
  }
  function recordAttackDamage(monsterName, attackId, dmg) {
    if (!(dmg > 0)) return;
    const key = norm(monsterName) || '__unknown__';
    const map = loadAttackHistory(), node = map[key] || (map[key] = {}), hist = node[attackId] || (node[attackId] = []);
    hist.push(dmg); if (hist.length > DMG_HISTORY_MAX) hist.shift();
    saveAttackHistory(map);
  }
  function conservativeEstimate(hist) {
    if (!hist || !hist.length) return null;
    const sorted0 = [...hist].sort((a, b) => a - b);
    const median = sorted0[Math.floor(sorted0.length / 2)];
    const trimmed = median > 0 ? hist.filter((v) => v >= median * OUTLIER_LOW_MULT && v <= median * OUTLIER_MULT) : [...hist];
    const pool = (trimmed.length ? trimmed : hist).slice().sort((a, b) => a - b);
    const keepN = Math.max(1, Math.ceil(pool.length * KEEP_FRACTION));
    const bottom = pool.slice(0, keepN);
    return bottom.reduce((sum, v) => sum + v, 0) / bottom.length;
  }
  function estimatedDamage(monsterName, attackId) {
    const key = norm(monsterName) || '__unknown__';
    return conservativeEstimate(loadAttackHistory()[key]?.[attackId]);
  }
  function downgradeAttack(preferredId, staminaAvailable) {
    const ordered = [...ATTACKS].sort((a, b) => b.stamina - a.stamina);
    const idx = ordered.findIndex((a) => a.id === preferredId);
    const sequence = idx === -1 ? ordered : ordered.slice(idx);
    return sequence.find((a) => a.stamina <= staminaAvailable) || null;
  }
  function pickAttackBlindFallback(monsterName, preferredId, staminaAvailable) {
    const hist = loadAttackHistory()[norm(monsterName) || '__unknown__'] || {};
    const known = ATTACKS.filter((a) => a.stamina <= staminaAvailable && hist[a.id]?.length);
    return known.length ? known.sort((a, b) => b.stamina - a.stamina)[0] : downgradeAttack(preferredId, staminaAvailable);
  }
  function pickAttackFast(monsterName, preferredId, staminaAvailable, remaining) {
    const fallback = downgradeAttack(preferredId, staminaAvailable);
    if (typeof remaining !== 'number' || remaining <= 0) return pickAttackBlindFallback(monsterName, preferredId, staminaAvailable);
    const knownRates = ATTACKS.map((a) => { const est = estimatedDamage(monsterName, a.id); return est != null && est > 0 ? est / a.stamina : null; }).filter((r) => r != null);
    if (!knownRates.length) return fallback;
    const sorted = [...knownRates].sort((a, b) => a - b), baseRate = sorted[Math.floor(sorted.length / 2)];
    const affordable = ATTACKS.filter((a) => a.stamina <= staminaAvailable).map((a) => {
      const direct = estimatedDamage(monsterName, a.id), est = direct != null && direct > 0 ? direct : baseRate * a.stamina;
      return Object.assign({}, a, { est });
    }).filter((a) => a.est > 0);
    if (!affordable.length) return fallback;
    const scored = affordable.map((a) => {
      const hits = Math.ceil(remaining / a.est);
      const effectiveHits = hits === 1 && a.est > remaining * 1.5 ? 2 : hits;
      return Object.assign({}, a, { hits, effectiveHits });
    });
    const minEffective = Math.min(...scored.map((a) => a.effectiveHits));
    return scored.filter((a) => a.effectiveHits === minEffective).sort((a, b) => a.stamina - b.stamina)[0] || fallback;
  }
  function pickAttackEco(monsterName, preferredId, staminaAvailable, remaining) {
    const fallback = downgradeAttack(preferredId, staminaAvailable);
    if (typeof remaining !== 'number' || remaining <= 0) return pickAttackBlindFallback(monsterName, preferredId, staminaAvailable);
    const monsterHist = loadAttackHistory()[norm(monsterName) || '__unknown__'] || {};
    const withCeil = ATTACKS.filter((a) => a.stamina <= staminaAvailable).map((a) => {
      const hist = monsterHist[a.id], ceil = hist && hist.length ? Math.max(...hist) : null;
      return Object.assign({}, a, { ceil, proven: ceil != null });
    });
    const provenRates = withCeil.filter((a) => a.proven && a.stamina > 0).map((a) => a.ceil / a.stamina);
    const worstRate = provenRates.length ? Math.max(...provenRates) : null;
    const withEstimate = withCeil.map((a) => a.proven ? a : Object.assign({}, a, { ceil: worstRate != null ? worstRate * a.stamina : null, proven: false }));
    const fits = withEstimate.filter((a) => a.ceil != null && a.ceil <= remaining).sort((a, b) => b.stamina - a.stamina);
    if (fits.length) return fits[0];
    const anyKnown = withEstimate.filter((a) => a.ceil != null).sort((a, b) => a.stamina - b.stamina);
    return anyKnown.length ? anyKnown[0] : fallback;
  }
  function pickAttack(monsterName, preferredId, staminaAvailable, remaining, model) {
    return model === 'fast' ? pickAttackFast(monsterName, preferredId, staminaAvailable, remaining) : pickAttackEco(monsterName, preferredId, staminaAvailable, remaining);
  }
  /* Overkill: the monster has less HP left than the cap still needs (someone else hit it, or the cap is above its HP). A normal Eco hit would only
     take it down to dead and the cap would never be reached. So take the CHEAPEST attack whose learned damage still reaches the cap. Damage per attack comes
     from this monster's own history (the same conservative estimate Eco uses); an attack not seen yet is estimated from the lowest stamina-to-damage rate seen.
     Returns null when nothing is learned yet, or no affordable attack reaches the cap: the caller then uses the normal Eco pick. */
  function pickAttackOverkill(monsterName, staminaAvailable, need) {
    const hist = loadAttackHistory()[norm(monsterName) || '__unknown__'] || {};
    const est = (a) => conservativeEstimate(hist[a.id]);
    const rates = ATTACKS.map((a) => { const e = est(a); return e > 0 ? e / a.stamina : null; }).filter((r) => r != null);
    if (!rates.length || !(need > 0)) return null;
    const low = Math.min(...rates);
    const reach = ATTACKS.filter((a) => a.stamina <= staminaAvailable).map((a) => ({ a, dmg: est(a) > 0 ? est(a) : low * a.stamina })).filter((x) => x.dmg >= need).sort((x, y) => x.a.stamina - y.a.stamina)[0];
    return reach ? reach.a : null;
  }
  function readStamina() {
    try {
      const value = Core && Core.me && Core.me.get ? Number(Core.me.get().stamina) : NaN;
      if (Number.isFinite(value) && value >= 0) return value;
    } catch (_) { /* use page fallback */ }
    const span = document.getElementById('stamina_span');
    const parsed = span ? num(span.textContent) : 0;
    return parsed > 0 ? parsed : Infinity;
  }

  /* The status pills sit on the name line, to the right of the name. The site draws them on a line of their own ABOVE the name (joined / not joined, then \"not looted\" or
     \"no loot (not joined)\") and adds a \"dead\" pill after the name. They stay where the page put them (other scripts read their text) and are only tagged here:
     the CSS lays them out after the name, shows \"dead\" once, and hides joined / not joined on a dead row (its loot pill already says where it stands). */
  const nameBoxOf = (c) => c.querySelector('div[style*=\"font-weight:700\"], div[style*=\"font-weight: 700\"]');
  const pillKind = (p) => { const t = p.textContent.trim().toLowerCase(); return t === 'dead' ? 'dead' : t === 'joined' || t === 'not joined' ? 'state' : 'loot'; };
  function paintState(c, text) {
    const box = nameBoxOf(c); if (!box) return;
    box.classList.add('uic-da-nm');
    const dead = text === 'dead' || (!text && isDead(c));
    const add = (word) => { const n = el('span', { class: 'pill' }, word); box.append(n); return n; };
    let all = [...box.querySelectorAll('.pill')];
    let state = all.find((x) => pillKind(x) === 'state');
    if ((text === 'joined' || text === 'not joined') && state && state.textContent.trim().toLowerCase() !== text) state.textContent = text;
    if (!state && (text === 'joined' || text === 'not joined' || !dead)) state = add(text === 'joined' ? 'joined' : 'not joined');
    if (dead && !all.some((x) => pillKind(x) === 'dead')) add('dead');
    all = [...box.querySelectorAll('.pill')];
    let seenDead = false;
    all.forEach((x) => {
      const k = pillKind(x);
      x.classList.toggle('uic-da-p-state', k === 'state'); x.classList.toggle('uic-da-p-dead', k === 'dead'); x.classList.toggle('uic-da-p-loot', k === 'loot');
      x.classList.toggle('uic-da-p-extra', k === 'dead' && seenDead); if (k === 'dead') seenDead = true;      // a second \"dead\" is never shown
      if (k === 'state') x.dataset.state = x.textContent.trim().toLowerCase().replace(' ', '-');
    });
  }
  const setPill = (c, text) => paintState(c, text);
  function paintHp(c, hp) {
    if (!hp || typeof hp.value === 'undefined') return;
    const max = Number(hp.max) || 0, val = Math.max(0, Number(hp.value) || 0);
    const pct = typeof hp.percent === 'number' ? hp.percent : (max ? (val / max) * 100 : 0);
    const fill = c.querySelector('.bar .fill'); if (fill) fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
    const t = hpTextEl(c); if (t && max) t.textContent = fmt(val) + ' / ' + fmt(max) + ' HP';
  }
  function markDead(c) {
    if (isDead(c) && hasPill(c, 'dead')) return;
    c.classList.add('dead'); setPill(c, 'dead'); c.classList.add('uic-da-dead'); setRowTitle(c);
    const cb = c.querySelector('.uic-da-pick input'); if (cb) { cb.checked = false; cb.disabled = true; }
    schedulePlans();
    const left = [...document.querySelectorAll('.pill')].find((p) => /^Left:\s*[\d,]+$/i.test(p.textContent.trim()));
    if (left) { const n = parseInt(left.textContent.replace(/[^\d]/g, ''), 10) || 0; left.textContent = 'Left: ' + Math.max(0, n - 1); }
    refreshBar();
  }

  /* -------------------------------------------------------------- requests */
  async function joinMonster(mid) {
    const body = new URLSearchParams({ dgmid: mid, instance_id: instanceId });
    const res = await fetch('dungeon_join_battle.php', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: body.toString(), credentials: 'same-origin' });
    const txt = (await res.text()).toLowerCase();
    DBG.lastJoin = txt;
    return txt.includes('successfully') || txt.includes('already');
  }
  // One hit. Always resolves: { kind: 'ok' | 'stamina' | 'dead_player' | 'cooldown' | 'notjoined' | 'monster_dead' | 'error', ... }
  async function hit(mid, cost) {
    const sk = skillOf(cost);
    const body = new URLSearchParams({ instance_id: instanceId, dgmid: mid, skill_id: String(sk[1]), stamina_cost: String(sk[0]) });
    let raw;
    try {
      const res = await fetch('damage.php', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: body.toString(), credentials: 'same-origin' });
      raw = await res.text();
    } catch (e) { return { kind: 'error', message: 'Network error' }; }
    DBG.last = raw;
    const data = parseJson(raw);
    if (!data) return { kind: 'error', message: 'Unreadable reply from damage.php', raw };
    const msg = String(data.message || '');
    const low = msg.toLowerCase();
    if (data.status === 'success') {
      const m = /You have dealt\s*<strong>([\d,]+)<\/strong>/i.exec(msg);
      const reported = data.totaldmgdealt == null ? NaN : Number(data.totaldmgdealt);
      return { kind: 'ok', data, damage: m ? Number(m[1].replace(/,/g, '')) : null,
        totalDamage: Number.isFinite(reported) && reported >= 0 ? reported : null,
        stamina: data.stamina == null || !Number.isFinite(Number(data.stamina)) ? null : Number(data.stamina),
        dead: !!(data.hp && Number(data.hp.value) <= 0) };
    }
    if (low.includes('not enough stamina')) return { kind: 'stamina', message: msg, data, stamina: data.stamina == null || !Number.isFinite(Number(data.stamina)) ? null : Number(data.stamina) };
    if (low.includes('you are dead') || low.includes('you are defeated')) return { kind: 'dead_player', message: msg };
    if (low.includes('slow down') || low.includes('too quickly') || low.includes('cooldown')) return { kind: 'cooldown', message: msg };
    if (low.includes('not joined') || low.includes('join the battle') || low.includes('must join')) return { kind: 'notjoined', message: msg };
    if (/monster.*(dead|defeated|killed)|already (dead|defeated)/.test(low)) return { kind: 'monster_dead', message: msg };
    return { kind: 'error', message: msg || 'The server refused the attack', data };
  }

  /* The monster's own battle page: its EXP cap, the damage you already have on it, the damage the rarest drop needs.
     (Same three things Cube Suite's PvE caps and the old Veyra auto farm read.) null = could not be read (signed out, error page). */
  async function lookup(mid) {
    let res, text;
    try { res = await fetch('battle.php?dgmid=' + encodeURIComponent(mid) + '&instance_id=' + encodeURIComponent(instanceId), { credentials: 'same-origin' }); text = await res.text(); } catch (_) { return null; }
    if (!res.ok) return null;
    const doc = new DOMParser().parseFromString(text, 'text/html');
    if (!doc.querySelector('#yourStats, #yourDamageValue, #hpText, .stat-block')) return null;   // a login or error page is not a battle page
    const block = [...doc.querySelectorAll('.stat-block')].find((b) => norm((b.querySelector('.label') || {}).textContent) === 'exp cap');
    // The block reads "EXP Cap  20.00%  Deal ~7,000,000 dmg to hit cap.": the 20.00% is a share of the monster's HP, the DAMAGE is the number after "Deal".
    // (Reading the first number in the block used to give a cap of 20 damage.) If that sentence is missing, the share of the monster's max HP stands in for it.
    let monsterMaxHp = Number(doc.querySelector('#yourStats')?.getAttribute('data-maxhp')) || 0, hpNow = null;
    const hpM = /([\d,]+)\s*\/\s*([\d,]+)/.exec((doc.querySelector('#hpText') || {}).textContent || '');
    if (hpM) { if (!monsterMaxHp) monsterMaxHp = Number(hpM[2].replace(/,/g, '')) || 0; hpNow = Number(hpM[1].replace(/,/g, '')); }
    let expCap = null;
    if (block) {
      const lab = block.querySelector('.label');
      const txt = String(block.textContent || '').replace(lab ? lab.textContent : '', '').replace(/\s+/g, ' ').trim();
      const dm = /deal\s*~?\s*([\d,]+)\s*dmg/i.exec(txt), pm = /(\d+(?:\.\d+)?)\s*%/.exec(txt);
      if (dm) expCap = Number(dm[1].replace(/,/g, '')) || null;
      else if (pm && monsterMaxHp > 0) expCap = Math.ceil(Number(pm[1]) / 100 * monsterMaxHp) || null;
      else if (!pm) { const m = /(\d[\d,]*)/.exec(txt); expCap = m && Number(m[1].replace(/,/g, '')) > 0 ? Number(m[1].replace(/,/g, '')) : null; }      // a bare number with no % sign: take it as damage
    }
    const dmg = (doc.querySelector('#yourDamageValue') || {}).textContent;
    let lootCap = 0;
    doc.querySelectorAll('.loot-card .chip').forEach((chip) => {
      const m = /dmg req:\s*([\d,]+)/i.exec(norm(chip.textContent));
      if (m) lootCap = Math.max(lootCap, Number(m[1].replace(/,/g, '')) || 0);
    });
    // Every drop with its tier and damage requirement, in page order (tier headings are h4.tier-head), so a kind can be told to stop at a chosen tier or item.
    const loot = []; let tier = '';
    doc.querySelectorAll('h4.tier-head, .loot-card').forEach((n) => {
      if (n.matches('h4.tier-head')) { tier = norm(n.textContent).toUpperCase(); return; }
      const m = [...n.querySelectorAll('.chip')].map((x) => /dmg req:\s*([\d,]+)/i.exec(norm(x.textContent))).find(Boolean);
      loot.push({ tier, name: String((n.querySelector('.loot-name') || {}).textContent || '').replace(/\s+/g, ' ').trim(), req: m ? Number(m[1].replace(/,/g, '')) || 0 : 0 });
    });
    return { hpNow: Number.isFinite(hpNow) ? hpNow : null, damage: dmg ? Number(String(dmg).replace(/[^\d]/g, '')) || 0 : 0, expCap, lootCap: lootCap > 0 ? lootCap : null, loot, monsterMaxHp: monsterMaxHp > 0 ? monsterMaxHp : null };
  }

  // Damage history/attack selection is shared with Cube Suite above; no separate Hits-mode estimator.

  /* ------------------------------------------------------------------- run */
  const run = { on: false, stop: false, queue: 0, done: 0, hits: 0, damage: 0, kills: 0, capped: 0, skipped: [], notes: [], cur: null, note: '' };
  const strip = (msg) => String(msg || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const capName = { exp: 'EXP cap', fixed: 'cap', loot: 'loot cap' };

  /* Potions go through Core.potions, the one potion user shared by every addon and tab. `since` is when THIS run saw the need (the moment it sent the attack the
     server refused): a potion any other script or tab used after that already covers it, so Core turns the request down instead of using a second one. */
  async function drink(kind, since, why) {
    if (!(Core && Core.potions)) return { ok: false, reason: 'Core.potions is missing' };
    try { return await (kind === 'hp' ? Core.potions.hp({ since, why }) : Core.potions.stamina({ since, why })); } catch (_) { return { ok: false, reason: 'failed' }; }
  }

  async function attackMonsters(mids) {
    if (run.on) return;
    const want = Number(S.get('skill')) || 1;
    let staminaAvailable = readStamina(), seenAt = Date.now();                  // seenAt: when the stamina number we hold was true
    Object.assign(run, { on: true, stop: false, queue: mids.length, done: 0, hits: 0, damage: 0, kills: 0, capped: 0, skipped: [], notes: [], cur: null, note: '' });
    paintStatus(); refreshBar();
    let why = '';
    outer:
    for (const mid of mids) {
      if (run.stop) { why = 'stopped'; break; }
      let c = byMid(mid);
      if (!c || isDead(c)) { run.done++; continue; }
      const name = nameOf(c);
      const rule = ruleFor(name);                                  // the rule of its kind
      if (rule.mode === 'skip') { const why1 = name + ': ' + rule.why; if (!run.skipped.includes(why1)) run.skipped.push(why1); run.done++; continue; }      // listed once per kind
      const mode = rule.mode, hits = rule.hits;

      // 1. What is the stopping point for this monster?
      let cap = null, dealt = 0, monsterMaxHp = null, hpNow = null;
      if (mode !== 'hits') {
        if (mode === 'fixed') cap = rule.cap;
        run.note = 'Reading ' + name + '…'; run.cur = null; paintStatus();
        const info = await lookup(mid);
        if (run.stop) { why = 'stopped'; break; }
        if (!info) { run.skipped.push(name + ': battle page unreadable'); run.done++; continue; }
        infoCache.set(mid, info);
        dealt = info.damage;                                     // existing damage on the mob counts toward the stop condition
        monsterMaxHp = info.monsterMaxHp; hpNow = info.hpNow;
        if (mode === 'exp') cap = info.expCap;
        else if (mode === 'loot') cap = lootCapFor(info, rule.lootPick);
        if (monsterMaxHp && dealt >= monsterMaxHp) { if (c) markDead(c); run.kills++; run.done++; run.notes.push(name + ' was already at its HP limit'); continue; }
        if (cap == null) run.notes.push(name + ' has no ' + (mode === 'exp' ? 'EXP cap' : 'loot requirement') + ': continuing until it is dead');
        else if (dealt >= cap) { run.capped++; run.done++; run.notes.push(name + ' was already at its ' + capName[mode]); continue; }
      }

      // 2. Join it, then hit it until the stopping point.
      if (!isJoined(c)) {
        run.note = 'Joining ' + name + '…'; paintStatus();
        let joined = false;
        try { joined = await joinMonster(mid); } catch (_) { /* below */ }
        if (!joined) { why = 'Could not join ' + name; break; }
        setPill(c, 'joined');
      }
      let n = 0, cool = 0, retriedJoin = false, drinks = 0, flat = 0;
      // Hits mode is count-limited; all cap modes continue until their cap or the mob death is confirmed.
      while (mode !== 'hits' || n < hits) {
        if (run.stop) { why = 'stopped'; break outer; }
        c = byMid(mid);
        let attack = mode === 'hits' ? ATTACKS.find((a) => a.stamina === want) || ATTACKS[0] : null;
        const capRemaining = cap != null ? cap - dealt : null;
        const hpRemaining = hpNow != null ? Math.max(0, hpNow) : monsterMaxHp != null ? Math.max(0, monsterMaxHp - dealt) : null;   // the monster's real HP when known
        const left = [capRemaining, hpRemaining].filter((x) => typeof x === 'number').sort((a, b) => a - b)[0] ?? null;
        let over = false;
        if (mode !== 'hits') {
          if (S.get('overkill') && capRemaining != null && hpRemaining != null && hpRemaining < capRemaining) attack = pickAttackOverkill(name, staminaAvailable, capRemaining), over = !!attack;
          if (!attack) attack = pickAttack(name, STARTING_ATTACK_ID, staminaAvailable, left, damageModelOf());
        }
        if (!attack) {
          if (S.get('staminaPotion') && drinks < 3) {
            drinks++; run.note = 'Out of stamina: drinking a potion…'; paintStatus();
            const used = await drink('stamina', seenAt, 'no attack affordable');
            if (used.ok) { staminaAvailable = Infinity; await sleep(400); continue; }
          }
          why = 'Out of stamina'; break outer;
        }
        const cost = attack.stamina;
        run.cur = { name, dealt, cap, monsterMaxHp, n: n + 1, of: mode === 'hits' ? hits : 0, label: capName[mode] };
        run.note = over ? attack.label + ' (bigger hit to reach the cap)' : ''; paintStatus();
        const sentAt = Date.now(), r = await hit(mid, cost);
        seenAt = sentAt;
        if (r.kind === 'ok') {
          n++; run.hits++; cool = 0;
          const before = dealt;
          if (r.totalDamage != null) dealt = r.totalDamage;
          else if (r.damage != null) dealt += r.damage;
          if (r.data && r.data.hp && Number.isFinite(Number(r.data.hp.value))) hpNow = Math.max(0, Number(r.data.hp.value));
          if (r.stamina != null) staminaAvailable = r.stamina;
          else if (Number.isFinite(staminaAvailable)) staminaAvailable = Math.max(0, staminaAvailable - cost);
          const delta = Math.max(0, dealt - before);
          { const ci = infoCache.get(mid); if (ci) ci.damage = dealt; }
          run.damage += r.damage != null ? r.damage : delta;
          if (delta > 0 && r.totalDamage != null) recordAttackDamage(name, attack.id, delta);
          flat = delta > 0 ? 0 : flat + 1;
          // Older replies may omit the cumulative total; refresh the battle page to reconcile state.
          if (r.totalDamage == null && (cap != null || monsterMaxHp != null)) { const again = await lookup(mid); if (again) { dealt = again.damage; monsterMaxHp = again.monsterMaxHp || monsterMaxHp; } }
          if (Core && Core.me && Core.me.fromAttack) { try { Core.me.fromAttack(r.data); } catch (_) { /* top bar only */ } }
          if (c) paintHp(c, r.data.hp);
          schedulePlans();
          if (r.dead) { if (c) markDead(c); run.kills++; break; }
          if (cap != null && dealt >= cap) { run.capped++; break; }
          if (monsterMaxHp != null && dealt >= monsterMaxHp) { if (c) markDead(c); run.kills++; break; }
          if (flat >= 5) { run.notes.push(name + ': damage stopped increasing after five hits; left alone'); break; }
        } else if (r.kind === 'monster_dead') { if (c) markDead(c); break; }
        else if (r.kind === 'cooldown') { if (++cool > 6) { why = 'The game keeps saying "slow down"'; break outer; } await sleep(700); continue; }
        else if (r.kind === 'notjoined') {
          if (retriedJoin) { why = 'Could not join ' + (c ? nameOf(c) : 'the monster'); break outer; }
          retriedJoin = true; let j = false; try { j = await joinMonster(mid); } catch (_) { /* */ }
          if (!j) { why = 'Could not join ' + (c ? nameOf(c) : 'the monster'); break outer; }
          if (c) setPill(c, 'joined'); continue;
        } else if (r.kind === 'stamina') {
          staminaAvailable = Number.isFinite(cost) ? Math.max(0, cost - 1) : 0; // same downgrade rule as Cube Suite
          if (mode !== 'hits') {
            const lower = pickAttack(name, STARTING_ATTACK_ID, staminaAvailable, left, damageModelOf());
            if (lower && lower.stamina < cost) continue;
          }
          if (S.get('staminaPotion') && drinks < 3) {
            drinks++; run.note = 'Out of stamina: drinking a potion…'; paintStatus();
            const used = await drink('stamina', sentAt, 'not enough stamina for ' + cost);
            if (used.ok) { staminaAvailable = Infinity; await sleep(400); continue; }
            why = 'Out of stamina and no potion could be used' + (used.reason ? ' (' + used.reason + ')' : '');
          } else why = 'Out of stamina';
          break outer;
        } else if (r.kind === 'dead_player') {
          if (S.get('hpPotion') && drinks < 3) {
            drinks++; run.note = 'You died: drinking a Full HP potion…'; paintStatus();
            const used = await drink('hp', sentAt, 'dead');
            if (used.ok) { await sleep(400); continue; }
            why = 'You are dead and no potion could be used' + (used.reason ? ' (' + used.reason + ')' : '');
          } else why = 'You are dead (heal, then press Attack again)';
          break outer;
        } else { why = strip(r.message) || 'The server refused the attack'; break outer; }
      }
      run.done++;
    }
    run.on = false; run.cur = null;
    const bits = [fmt(run.hits) + ' hits'];
    if (run.damage) bits.push(compact(run.damage) + ' damage');
    if (run.kills) bits.push(run.kills + ' killed');
    if (run.capped) bits.push(run.capped + ' at their cap');
    if (run.skipped.length) bits.push('left alone: ' + run.skipped.slice(0, 3).join('; ') + (run.skipped.length > 3 ? ' and ' + (run.skipped.length - 3) + ' more' : ''));
    run.note = (why && why !== 'stopped' ? '⚠ ' + why + ' · ' : why === 'stopped' ? 'Stopped · ' : '✔ Done · ') + bits.join(', ') + (run.notes.length ? ' · ' + run.notes.slice(0, 2).join('; ') : '');
    paintStatus(why && why !== 'stopped' ? 'bad' : 'ok'); refreshBar();
  }

  /* -------------------------------------------------------------------- UI */
  let bar = null, overkillEl = null, hintEl = null, statusEl = null, attackBtn = null, stopBtn = null, skillSel = null, foldBtn = null, foldInfo = null, headEl = null, bodyEl = null, kindsEl = null, toggleBtn = null, deadBtn = null, groupBtn = null, hostObs = null;
  const checks = {};
  // Which rows are unticked is remembered per page (a reload, or opening a monster and coming back, keeps it). New monsters start ticked.
  const selKey = 'uic_da_off_' + location.pathname + location.search;
  let offSet = new Set(); try { offSet = new Set(JSON.parse(localStorage.getItem(selKey)) || []); } catch (_) { /* storage unavailable: nothing remembered */ }
  function saveSelection() {
    const off = cards().filter((c) => { const cb = c.querySelector('.uic-da-pick input'); return cb && !cb.disabled && !cb.checked; }).map(midOf);
    try { if (off.length) localStorage.setItem(selKey, JSON.stringify(off)); else localStorage.removeItem(selKey); } catch (_) { /* nothing remembered */ }
  }
  const infoCache = new Map();     // monster id -> its battle page numbers (EXP cap, loot cap, your damage), or false when unreadable
  const picked = () => cards().filter((c) => { const cb = c.querySelector('.uic-da-pick input'); return cb && cb.checked && !isDead(c); });

  function paintStatus(tone) {
    if (!statusEl) return;
    statusEl.className = 'uic-da-status' + (tone ? ' ' + tone : '');
    if (bar) bar.classList.toggle('running', !!run.on);
    if (!run.on) { statusEl.textContent = run.note; return; }
    const cur = run.cur;
    const where = cur ? cur.name + ' · ' + (cur.cap != null ? compact(cur.dealt) + ' / ' + compact(cur.cap) + ' ' + cur.label : cur.monsterMaxHp != null ? compact(cur.dealt) + ' / ' + compact(cur.monsterMaxHp) + ' mob HP' : 'no cap · hit ' + cur.n) : run.note;
    statusEl.textContent = '⏳ ' + where + ' · monster ' + Math.min(run.done + 1, run.queue) + '/' + run.queue + ' · ' + fmt(run.hits) + ' hits' + (run.damage ? ' · ' + compact(run.damage) : '') + (run.cur && run.note ? ' · ' + run.note : '');
  }
  // Everything that can be attacked is ticked from the start: pick the stop rule and press Attack. Tick or untick a whole KIND of monster
  // in the grid, or single monsters on the map. The button always says what it will do: "Attack all 31" or "Attack 12 of 31".
  /* Group kinds: a kind with 3 or more monsters (living AND dead) becomes one header row (picture of the living one with the most HP, "x N" living, how many are ticked,
     how many are dead) and ALL its rows sit under it: highest HP first (the dead have 0 HP, so they sit at the bottom), folded away until you open the header. The header says how healthy the strongest one is, as a %. Tapping the header
     ticks / unticks the whole kind (some or none ticked -> all, all -> none), the chevron opens or folds it. A kind with nothing alive is a greyed header: tapping it just
     opens it. Folded rows keep their tick, so Attack still uses them. Hide dead hides the dead rows (and a header with nothing alive). Turning grouping off puts the rows
     back in the order the page gave them. Which kinds are open is remembered. */
  const GROUP_MIN = 3;
  const heads = new Map();                       // kind key -> { node, cnt, sub, chev, members }
  let groupSig = '', grouped = false, ordSeq = 0;
  const hpNowOf = (c) => { const h = hpOf(c); return h ? h.now : 0; };
  const hpPctOf = (c) => { const h = hpOf(c); return h && h.max > 0 ? Math.max(0, Math.min(100, h.now / h.max * 100)) : 0; };
  const fmtPct = (p) => (p > 0 && p < 1 ? '<1' : String(Math.round(p))) + '%';
  // One order for a whole kind, living and dead alike: most HP first. A dead monster has 0 HP, so it sinks to the bottom of the stack on its own.
  const sortHp = (c) => (isDead(c) ? 0 : hpNowOf(c));                                       // a dead row counts as 0 HP even if its text has not caught up yet
  const byHpDesc = (x, y) => (sortHp(y) - sortHp(x)) || ((isDead(x) ? 1 : 0) - (isDead(y) ? 1 : 0));
  const groupOpen = () => { const o = S.get('groupOpen'); return o && typeof o === 'object' ? o : {}; };
  function foldGroups() {
    const open = groupOpen();
    heads.forEach((h, k) => { const o = !!open[k]; h.chev.setAttribute('aria-expanded', String(o)); h.node.classList.toggle('open', o); h.members.forEach((c) => c.classList.toggle('uic-da-gfold', !o)); });
  }
  function toggleGroup(k) {
    const a = aliveOf(k); if (!a.length) { flipGroup(k); return; }                      // nothing alive to tick: the tap just opens / folds it
    const all = a.every(isTicked);
    a.forEach((c) => { const cb = c.querySelector('.uic-da-pick input'); if (cb && !cb.disabled) cb.checked = !all; });
    refreshBar();
  }
  function flipGroup(k) {
    const o = Object.assign({}, groupOpen()); if (o[k]) delete o[k]; else o[k] = true;
    S.set('groupOpen', o); foldGroups();
  }
  function makeHead(k, name, src) {
    const cnt = el('b', { class: 'uic-da-gcount' }), sub = el('span', { class: 'uic-da-gsub' });
    const chev = el('button', { class: 'uic-da-gchev', type: 'button', 'aria-label': 'Show or hide each ' + name, title: 'Show / hide each ' + name, onclick: (e) => { e.stopPropagation(); flipGroup(k); } }, '▾');
    const node = el('div', { class: 'uic-da-grp', role: 'checkbox', tabindex: '0', 'aria-label': 'Every ' + name, title: 'Tap to select or unselect every ' + name, 'data-kind': k },
      el('span', { class: 'uic-da-gbox', 'aria-hidden': 'true' }),
      el('img', { class: 'uic-da-gimg', alt: '', src: src || null }),
      el('span', { class: 'uic-da-gtext' }, el('span', { class: 'uic-da-gtop' }, el('span', { class: 'uic-da-gname' }, name), cnt), sub),
      chev);
    node.addEventListener('click', () => toggleGroup(k));
    node.addEventListener('mousedown', (e) => { if (e.detail > 1) e.preventDefault(); });
    node.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && e.target === node) { e.preventDefault(); toggleGroup(k); } });
    return { node, cnt, sub, chev, members: [], name };
  }
  function paintHeads() {
    heads.forEach((h, k) => {
      const a = aliveOf(k), n = a.filter(isTicked).length, dead = h.members.filter(isDead).length, top = Math.max(0, ...a.map(hpPctOf)), topHp = Math.max(0, ...a.map(hpNowOf));
      const st = !a.length ? 'dead' : n === 0 ? 'none' : n === a.length ? 'all' : 'some';
      h.node.dataset.s = st; h.node.classList.toggle('on', n > 0);
      h.node.setAttribute('role', st === 'dead' ? 'button' : 'checkbox');                  // nothing alive to tick: it only opens / folds, so it is a button
      if (st === 'dead') h.node.removeAttribute('aria-checked'); else h.node.setAttribute('aria-checked', st === 'all' ? 'true' : st === 'some' ? 'mixed' : 'false');
      h.cnt.textContent = '×' + (a.length || h.members.length);
      h.node.title = (a.length ? 'Tap to select or unselect every ' + h.name + (topHp ? ' · strongest has ' + fmt(topHp) + ' HP' : '') : h.name + ' · all dead') ;
      h.sub.textContent = !a.length ? 'all dead' : n + '/' + a.length + ' selected' + (top ? ' · top ' + fmtPct(top) : '') + (dead ? ' · ' + dead + ' dead' : '');
    });
  }
  function clearGroupMarks() { cards().forEach((c) => c.classList.remove('uic-da-gfold', 'uic-da-gin')); }
  function ungroup() {
    heads.forEach((h) => h.node.remove()); heads.clear(); clearGroupMarks();
    const all = cards();
    if (grouped && all.length) {
      const mk = document.createComment(''); all[0].before(mk);
      all.slice().sort((x, y) => (+x.dataset.uicOrd || 0) - (+y.dataset.uicOrd || 0)).forEach((c) => mk.before(c)); mk.remove();
    }
    grouped = false; groupSig = '';
    if (hostObs) hostObs.takeRecords();
  }
  // HP moves while you fight: keep each kind's rows in HP order (headers are never rebuilt for that, so a tap on one is never lost halfway).
  function resortGroups() {
    let moved = false;
    heads.forEach((h) => {
      const sorted = h.members.slice().sort(byHpDesc);
      if (sorted.every((c, i) => c === h.members[i])) return;
      h.members = sorted; moved = true;
      let at = h.node; sorted.forEach((c) => { if (at.nextElementSibling !== c) at.after(c); at = c; });
    });
    if (moved && hostObs) hostObs.takeRecords();
  }
  function buildGroups() {
    const by = new Map();
    cards().forEach((c) => { const k = norm(nameOf(c)); if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
    const gs = [...by].filter(([, a]) => a.length >= GROUP_MIN);
    const sig = gs.map(([k, a]) => k + ':' + a.map((c) => midOf(c) + (isDead(c) ? 'd' : 'a')).sort().join(',')).join('|');
    if (sig === groupSig && [...heads.values()].every((h) => h.node.isConnected)) { resortGroups(); return; }      // same monsters, same state as last time: headers stay put, rows just follow their HP
    heads.forEach((h) => h.node.remove()); heads.clear(); clearGroupMarks();
    gs.forEach(([k, a]) => {
      const sorted = a.slice().sort(byHpDesc);                                                // living and dead together, highest HP first: the dead (0 HP) end up last
      const rep = sorted[0], im = rep.querySelector('img'), h = makeHead(k, nameOf(rep), im && im.getAttribute('src'));
      h.members = sorted; heads.set(k, h);
      a[0].before(h.node);                                                                    // where the kind's first row was
      let at = h.node; sorted.forEach((c) => { at.after(c); c.classList.add('uic-da-gin'); at = c; });
    });
    groupSig = sig; grouped = true;
    foldGroups();
    if (hostObs) hostObs.takeRecords();                                                       // our own moves are not the page changing
  }
  function paintGroups() {
    const on = !!S.get('groupKinds');
    if (groupBtn) { groupBtn.textContent = on ? 'Ungroup kinds' : 'Group kinds'; groupBtn.setAttribute('aria-pressed', String(on)); }
    if (on) { buildGroups(); paintHeads(); } else if (grouped || heads.size) ungroup();
  }
  // Hide dead: dead rows leave the list (the kind chips still show them). One class on <body> does it, so a row that dies mid-run or is added later follows the same rule.
  // The whole panel folds to its header line (Quick attack, how many are ticked, the list links). A run that is going keeps its Stop button and status on screen.
  function paintFold() {
    if (!bar) return;
    const f = !!S.get('folded');
    bar.classList.toggle('folded', f);
    if (foldBtn) { foldBtn.setAttribute('aria-expanded', String(!f)); foldBtn.title = f ? 'Open the Quick attack panel' : 'Fold the Quick attack panel'; }
    if (foldInfo) foldInfo.hidden = !f;
  }
  function paintDeadBtn() {
    const hide = !!S.get('hideDead'), n = cards().filter(isDead).length;
    document.body.classList.toggle('uic-da-nodead', hide);
    if (deadBtn) { deadBtn.hidden = !n; deadBtn.textContent = (hide ? 'Show dead' : 'Hide dead') + ' (' + n + ')'; deadBtn.setAttribute('aria-pressed', String(hide)); }
  }
  function refreshBar() {
    if (!bar) return;
    paintDeadBtn(); paintGroups();
    const alive = cards().filter((c) => !isDead(c)), n = picked().length, total = alive.length;
    if (toggleBtn) toggleBtn.textContent = n && n === total ? 'Select none' : 'Select all';
    attackBtn.textContent = !n ? 'Select monsters' : total === 1 ? 'Attack 1 monster' : n === total ? 'Attack all ' + n : 'Attack ' + n + ' of ' + total;
    attackBtn.disabled = run.on || n === 0;
    stopBtn.disabled = !run.on;
    bar.classList.toggle('running', !!run.on);
    if (foldInfo) foldInfo.textContent = '· ' + (total && n === total ? 'all ' + n : n + ' of ' + total) + ' selected';
    cards().forEach((c) => { const cb = c.querySelector('.uic-da-pick input'); c.classList.toggle('uic-da-sel', !!(cb && cb.checked && !cb.disabled)); });
    refreshMobGroupCounts(); saveSelection(); schedulePlans();
  }

  /* ------------------------------------------------------------- row plan
     Every row has a TARGET column on its right edge: the rule's label (EXP cap / Loot cap / Your cap), the cap, and one line saying which attack Eco would use.
     A dead row keeps its column (the cap it would have, and "Skipped") so caps can still be read, and set per kind for the next dungeon.
     A white tick on the HP bar marks where the cap falls: if the green HP ends before the tick, the cap needs more damage than the monster has left. */
  const hpOf = (c) => { const t = hpTextEl(c), m = t && /([\d,]+)\s*\/\s*([\d,]+)/.exec(t.textContent); return m ? { now: Number(m[1].replace(/,/g, '')), max: Number(m[2].replace(/,/g, '')) } : null; };
  const learnedFor = (name) => { const h = loadAttackHistory()[norm(name) || '__unknown__']; return !!(h && Object.values(h).some((v) => v && v.length)); };
  function capFor(c) {
    const name = nameOf(c), mid = midOf(c), rule = ruleFor(name);
    if (rule.mode === 'hits') return { label: 'Hits', val: String(rule.hits), cap: null, hit: true };
    if (rule.mode === 'skip') return { label: 'Your cap', val: 'Skip', cap: null, none: true };
    if (rule.mode === 'fixed') return rule.cap ? { label: 'Your cap', val: compact(rule.cap), cap: rule.cap, dealt: (infoCache.get(mid) || {}).damage || 0 } : { label: 'Your cap', val: 'Skip', cap: null, none: true };
    const pick = rule.lootPick && rule.lootPick !== 'all' ? rule.lootPick : '';
    const pk = pick.slice(pick.indexOf(':') + 1), label = rule.mode === 'exp' ? 'EXP cap' : pick ? 'Loot · ' + (pick.startsWith('tier:') ? tierTitle(pk) : pk).slice(0, 14) : 'Loot cap';
    let info = infoCache.get(mid);
    if (!info && isDead(c)) { const sib = cards().find((x) => infoCache.get(midOf(x)) && norm(nameOf(x)) === norm(name)); if (sib) info = Object.assign({}, infoCache.get(midOf(sib)), { damage: 0 }); }      // same kind, same caps
    if (info === undefined) return { label, val: '…', cap: null, wait: true };
    if (!info) return { label, val: 'Unreadable', cap: null, none: true, warn: true };
    const v = rule.mode === 'exp' ? info.expCap : lootCapFor(info, rule.lootPick);
    return v ? { label, val: compact(v), cap: v, dealt: info.damage || 0 } : { label, val: 'No cap', cap: null, none: true };
  }
  function planFor(c, cf) {
    const name = nameOf(c), hp = hpOf(c);
    if (cf.hit) { const a = ATTACKS.find((x) => x.stamina === (Number(S.get('skill')) || 1)) || ATTACKS[0]; return { text: a.label, tone: '' }; }
    if (cf.wait) return { text: 'Reading its battle page', tone: '' };
    if (cf.none) return { text: cf.warn ? 'Left alone' : cf.val === 'Skip' ? 'Left alone' : 'Hits until dead', tone: cf.warn ? 'warn' : '' };
    const need = cf.cap - (cf.dealt || 0);
    if (need <= 0) return { text: 'Already at its cap', tone: '' };
    const stamina = readStamina(), hpNow = hp ? hp.now : null;
    if (S.get('overkill') && hpNow != null && hpNow < need) {
      const a = pickAttackOverkill(name, stamina, need);
      if (a) return { text: 'Overkill: ' + a.label, tone: 'over' };
      const any = pickAttackOverkill(name, Infinity, need);
      if (any) return { text: 'Needs ' + fmt(any.stamina) + ' stamina', tone: 'warn' };
      if (learnedFor(name)) return { text: 'Cap out of reach', tone: 'warn' };      // even the biggest attack falls short: it is hit normally until dead
    }
    const a = pickAttack(name, STARTING_ATTACK_ID, stamina, hpNow != null ? Math.min(need, hpNow) : need, damageModelOf());
    return a ? { text: (learnedFor(name) ? '' : 'Learning: ') + a.label, tone: '' } : { text: 'Out of stamina', tone: 'warn' };
  }
  // A row is opened by clicking it, so the Fight link is hidden (kept in the page: the other scripts and midOf() still read its dgmid), the empty line it
  // leaves is hidden too, and the ATK / DEF / EXP row moves up onto the same line as the HP text.
  function tidyCard(c) {
    const fight = c.querySelector('a.btn[href*="dgmid="]') || c.querySelector('a[href*="dgmid="]');
    if (fight && !fight.classList.contains('uic-da-fight')) {
      fight.classList.add('uic-da-fight');
      const w = fight.parentNode;
      if (w && w !== c && w.children.length === 1 && w.textContent.trim() === fight.textContent.trim()) w.style.display = 'none';
    }
    const row = c.querySelector('.statrow'), hp = hpTextEl(c);
    if (row && hp && hp.parentNode && !c.querySelector('.uic-da-hpline')) { const line = el('div', { class: 'uic-da-hpline' }); hp.before(line); line.append(hp, row); }
  }
  function paintPlan(c) {
    let box = c._uicPlan;
    paintState(c);
    const dead = isDead(c);
    let cf = capFor(c); if (dead && (cf.wait || cf.warn)) cf = { label: cf.label, val: cf.wait ? '…' : '–', cap: null };        // a dead row shows its kind's cap once one page of that kind is read
    const pl = dead ? { text: 'Skipped', tone: '' } : !isTicked(c) ? { text: 'Not selected', tone: 'off' } : planFor(c, cf), hp = hpOf(c);
    if (!box || !box.isConnected) {
      box = c._uicPlan = el('div', { class: 'uic-da-plan' }, el('span', { class: 'uic-da-pl' }), el('b', { class: 'uic-da-pv' }), el('em', { class: 'uic-da-pn' }));
      c.append(box);        // absolutely placed on the row's right edge (see the CSS), so it does not depend on how the site nests the row
    }
    tidyCard(c);
    box.children[0].textContent = cf.label; box.children[1].textContent = cf.val; box.children[2].textContent = pl.text;
    box.children[2].className = 'uic-da-pn' + (pl.tone ? ' ' + pl.tone : '');
    const bar = c.querySelector('.bar');
    if (bar) {
      let u = bar.querySelector('.uic-da-tick');
      const pct = cf.cap && hp && hp.max ? cf.cap / hp.max * 100 : null;
      if (dead || pct == null || pct >= 100) { if (u) u.remove(); }
      else { if (!u) { u = el('u', { class: 'uic-da-tick', 'aria-hidden': 'true' }); bar.append(u); } u.style.left = pct.toFixed(1) + '%'; }
    }
  }
  let planTimer = 0;
  function schedulePlans() { if (planTimer) return; planTimer = setTimeout(() => { planTimer = 0; cards().forEach(paintPlan); paintKindLoot(); }, 60); }
  // EXP cap and loot cap live on each monster's battle page. Read them one at a time, slowly, once per page load (a run refreshes the one it is on).
  let infoBusy = false;
  const needsInfo = (c) => { const m = ruleFor(nameOf(c)).mode; return m === 'exp' || m === 'loot'; };      // does this monster's rule read its battle page?
  const capLookupMode = () => cards().some(needsInfo);
  async function ensureInfo() {
    if (infoBusy || !capLookupMode()) return;
    infoBusy = true;
    try {
      for (const c of cards()) {
        if (!capLookupMode() || run.on) break;
        const mid = midOf(c); if (!mid || isDead(c) || infoCache.has(mid) || !needsInfo(c)) continue;
        infoCache.set(mid, (await lookup(mid)) || false);
        schedulePlans(); await sleep(150);
      }
      // Dead rows show their cap too: one page per kind that has no living monster to copy it from (a kind with a living one already has it).
      const tried = new Set();
      for (const c of cards()) {
        if (!capLookupMode() || run.on) break;
        const mid = midOf(c), k = norm(nameOf(c)); if (!mid || !isDead(c) || tried.has(k) || infoCache.has(mid) || !needsInfo(c)) continue;
        tried.add(k); if (cards().some((x) => norm(nameOf(x)) === k && infoCache.get(midOf(x)))) continue;
        infoCache.set(mid, (await lookup(mid)) || false);
        schedulePlans(); await sleep(150);
      }
    } finally { infoBusy = false; }
    // A rule changed while pages were being read: the loop above had already gone past those rows, so go round again until every row that needs its page has it.
    if (!run.on && cards().some((c) => !isDead(c) && midOf(c) && needsInfo(c) && !infoCache.has(midOf(c)))) ensureInfo();
  }

  // The kinds grid: one cell per kind of monster that is still alive. Its box ticks / unticks every monster of that kind (a dash = some of them).
  // The same cell also holds that kind's rule. A kind that is all dead stays (greyed, "dead"): its rule can still be
  // set for the next dungeon (caps are saved by monster name), in the other modes it shows the same dead kinds as the rows below.
  const kindEls = new Map();
  let noneEl = null;
  const kindLoot = (k) => { for (const c of cards()) { if (norm(nameOf(c)) !== k) continue; const i = infoCache.get(midOf(c)); if (i && i.loot && i.loot.some((x) => x.req > 0)) return i.loot; } return null; };
  function paintKindLoot() {
    kindEls.forEach(({ lootSel, ruleSel }, k) => {
      if (!lootSel || document.activeElement === lootSel) return;
      const pick = (mobRules()[k] || {}).loot || 'all', loot = kindLoot(k), opts = [['all', 'All loot (rarest)']];
      if (loot) {
        const tiers = [], seen = new Set();
        loot.forEach((x) => { if (x.req > 0 && x.tier && !seen.has(x.tier)) { seen.add(x.tier); tiers.push(x.tier); } });
        tiers.forEach((t) => opts.push(['tier:' + t, tierTitle(t) + ' · ' + compact(Math.max(...loot.filter((x) => x.tier === t).map((x) => x.req)))]));
        loot.filter((x) => x.req > 0 && x.name).forEach((x) => opts.push(['item:' + x.name, x.name + ' · ' + compact(x.req)]));
      } else {
        if (pick !== 'all') opts.push([pick, pick.startsWith('tier:') ? tierTitle(pick.slice(5)) : pick.slice(pick.indexOf(':') + 1)]);
        if (ruleSel.value === 'loot') opts.push(['', 'Reading its loot…']);
      }
      const sig = JSON.stringify(opts) + '|' + pick;
      if (lootSel._sig === sig) return;
      lootSel._sig = sig;
      lootSel.replaceChildren(...opts.map(([v, l]) => el('option', { value: v, disabled: v === '' || null }, l)));
      lootSel.value = opts.some((o) => o[0] === pick) ? pick : 'all';
    });
  }
  const aliveOf = (key) => cards().filter((c) => norm(nameOf(c)) === key && !isDead(c));
  const isTicked = (c) => { const cb = c.querySelector('.uic-da-pick input'); return !!(cb && cb.checked); };
  function refreshMobGroupCounts() {
    kindEls.forEach(({ box, count, chip }, key) => {
      const a = aliveOf(key), n = a.filter(isTicked).length;
      const gone = a.length === 0;
      count.textContent = gone ? 'dead' : n + '/' + a.length;
      box.disabled = gone; box.checked = n > 0 && n === a.length; box.indeterminate = n > 0 && n < a.length;
      chip.classList.toggle('on', n > 0); chip.classList.toggle('gone', gone); chip.hidden = false;
    });
    if (noneEl) noneEl.hidden = [...kindEls.values()].some((k) => !k.chip.classList.contains('gone'));
  }
  function drawKinds() {
    if (!kindsEl) return;
    const groups = new Map();
    cards().forEach((c) => { const nm = nameOf(c), k = norm(nm); if (!groups.has(k)) groups.set(k, nm); });
    const saved = mobCaps(), kids = [];
    kindEls.clear();
    groups.forEach((name, k) => {
      const box = el('input', { type: 'checkbox', 'aria-label': 'Select every ' + name });
      box.addEventListener('change', () => { aliveOf(k).forEach((c) => { const cb = c.querySelector('.uic-da-pick input'); if (cb && !cb.disabled) cb.checked = box.checked; }); refreshBar(); });
      const count = el('span', { class: 'uic-da-kcount' });
      const r0 = mobRules()[k] || {}, rule0 = RULES.includes(r0.rule) ? r0.rule : 'cap';
      const saveRule = (patch) => { const all = Object.assign({}, mobRules()); all[k] = Object.assign({}, all[k], patch); S.set('mobRules', all); };
      const ruleSel = el('select', { class: 'uic-da-control uic-da-mobrule', 'aria-label': 'Stop rule for ' + name, title: 'What to stop at for ' + name }, [['cap', 'Cap'], ['exp', 'EXP cap'], ['loot', 'Loot'], ['hits', 'Hits'], ['skip', 'Skip']].map(([v, l]) => el('option', { value: v }, l)));
      ruleSel.value = rule0;
      const cap = el('input', { class: 'uic-da-control uic-da-mobcap', type: 'text', inputmode: 'numeric', placeholder: 'skip', value: num(saved[k]) ? fmt(saved[k]) : '', 'data-mob': k, 'aria-label': 'Damage cap for ' + name, title: 'Damage cap for ' + name + '. Leave blank to skip this kind.' });
      cap.addEventListener('change', () => {
        const v = num(cap.value); cap.value = v ? fmt(v) : '';
        const all = Object.assign({}, mobCaps()); if (v) all[k] = v; else delete all[k];
        S.set('mobCaps', all); schedulePlans();
      });
      const hitsIn = el('input', { class: 'uic-da-control uic-da-mobhits', type: 'text', inputmode: 'numeric', placeholder: 'hits', value: String(Math.max(1, Math.floor(Number(r0.hits) || Number(S.get('hits')) || 1))), 'aria-label': 'Hits for ' + name, title: 'Hits on each ' + name });
      hitsIn.addEventListener('change', () => { const v = Math.max(1, Math.floor(num(hitsIn.value) || 1)); hitsIn.value = String(v); saveRule({ hits: v }); schedulePlans(); });
      const lootSel = el('select', { class: 'uic-da-control uic-da-mobloot', 'aria-label': 'Loot to reach for ' + name, title: 'Stop when ' + name + ' has done the damage needed for this loot' });
      lootSel.addEventListener('change', () => { saveRule({ loot: lootSel.value }); schedulePlans(); });
      ruleSel.addEventListener('change', () => { saveRule({ rule: ruleSel.value }); chip.dataset.rule = ruleSel.value; paintKindLoot(); paintSkill(); schedulePlans(); ensureInfo(); });
      const ctl = el('span', { class: 'uic-da-mobctl' }, ruleSel, cap, hitsIn, lootSel);
      const chip = el('label', { class: 'uic-da-kind', title: 'Tick or untick every ' + name, 'data-rule': rule0 }, box, el('span', { class: 'uic-da-kname' }, name), count, ctl);
      kindEls.set(k, { box, count, chip, ruleSel, lootSel });
      kids.push(chip);
    });
    noneEl = el('div', { class: 'uic-da-muted uic-da-none' }, 'No monsters left to attack.'); noneEl.hidden = true;
    kindsEl.replaceChildren(...kids, noneEl);
    refreshMobGroupCounts(); paintKindLoot(); paintSkill();
  }
  // The attack picker is only needed by a kind on the Hits rule (every other rule picks its attack itself, Eco), so it shows only while one is.
  function paintSkill() {
    const any = [...kindEls.values()].some((e) => e.ruleSel.value === 'hits' && !e.ruleSel.disabled);
    if (skillSel) skillSel.hidden = !any;
    if (bodyEl) bodyEl.hidden = !any;
  }
  function drawBody() {
    if (!bodyEl) return;
    if (hintEl) { hintEl.textContent = 'Set a rule for each kind below. The attack is picked for you (Eco): the cheapest one that still reaches the rule.'; hintEl.title = 'Eco uses the damage it has learned for each monster, and starts with Slash on a monster it has not learned yet. A kind on the Hits rule uses the attack chosen here.'; }
    bodyEl.replaceChildren(skillSel);
    drawKinds(); schedulePlans(); ensureInfo();
  }
  function syncControls() {
    if (skillSel) skillSel.value = String(S.get('skill'));
    ['overkill', 'staminaPotion', 'hpPotion'].forEach((k) => { if (checks[k]) checks[k].input.checked = !!S.get(k); });
    paintDeadBtn(); paintGroups(); paintFold();
    drawBody();
  }

  // The name line is a full-width box that also holds the status pills: only a tap that lands on the name's own TEXT (a few px of slack) counts as a tap on the name.
  // A pill, or the empty space beside the text, is just part of the row.
  function onNameText(c, e) {
    const n = e.target.closest && e.target.closest('.uic-da-nm'); if (!n) return false;
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) {
      if (!t.nodeValue.trim() || (t.parentElement && t.parentElement.closest('.pill'))) continue;
      const rg = document.createRange(); rg.selectNodeContents(t);
      if ([...rg.getClientRects()].some((r) => e.clientX >= r.left - 8 && e.clientX <= r.right + 8 && e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6)) return true;
    }
    return false;
  }
  function setRowTitle(c) { c.title = isDead(c) ? 'Tap the picture or name to open' : 'Tap to select · tap the picture or name to open'; }
  function decorateCard(c) {
    if (c.dataset.uicDa) return;
    const mid = midOf(c); if (!mid) return;
    c.dataset.uicDa = '1'; c.dataset.uicOrd = String(++ordSeq); c.classList.add('uic-da-card');
    const dead = isDead(c);
    const cb = el('input', { type: 'checkbox', title: 'Select for Attack selected', 'aria-label': 'Select ' + nameOf(c) }); cb.disabled = dead; cb.checked = !dead && !offSet.has(mid);
    cb.addEventListener('change', () => { refreshBar(); refreshMobGroupCounts(); });
    c.insertBefore(el('label', { class: 'uic-da-pick', title: 'Select for Attack selected' }, cb), c.firstChild);
    // Tap the row = select / unselect it for Attack (works on a phone). Tap the picture or the name = open that monster (what the Fight button did).
    // A dead row cannot be selected, so only its picture / name (or the View button) opens it and the rest of the row does nothing. No modifier keys: the picture and
    // name always open. The real tick box stays for the keyboard and screen readers (Space), but is invisible.
    cb.addEventListener('focus', () => { try { if (cb.matches(':focus-visible')) c.classList.add('uic-da-focus'); } catch (_) { /* older browser: no ring */ } });
    cb.addEventListener('blur', () => c.classList.remove('uic-da-focus'));
    setRowTitle(c);
    c.addEventListener('mousedown', (e) => { if (e.detail > 1) e.preventDefault(); });                // a double / triple click must not highlight the text under it
    c.addEventListener('click', (e) => {
      if (e.target.closest('a,button,input,label,select')) return;
      const sel = window.getSelection && window.getSelection();
      if (e.detail > 1) { if (sel && !sel.isCollapsed) sel.removeAllRanges(); }                                                                  // a quick 2nd / 3rd click is another tap, never a text selection
      else if (sel && !sel.isCollapsed && c.contains(sel.anchorNode)) return;                                                                      // dragging to copy its text is not a click
      const openZone = !!e.target.closest('img') || onNameText(c, e);
      if (!openZone) { if (!cb.disabled) { cb.checked = !cb.checked; refreshBar(); refreshMobGroupCounts(); } return; }      // the body of a living row toggles; a dead row's empty space does nothing
      const go = c.querySelector('a[href*="dgmid="]'); if (go) go.click();
    });
    tidyCard(c);
    if (dead) c.classList.add('uic-da-dead');
  }
  // UI Cleanup may build its loot bar after this panel: keep the order heading, loot bar, Quick attack, monsters.
  function keepUnderLootBar() { const lb = document.getElementById('dungeon-loc-loot-bar'); if (lb && bar && lb.parentNode === bar.parentNode && lb.nextElementSibling !== bar) lb.after(bar); }
  function selectWhere(fn) { cards().forEach((c) => { const cb = c.querySelector('.uic-da-pick input'); if (cb) cb.checked = !cb.disabled && !isDead(c) && fn(c); }); refreshBar(); refreshMobGroupCounts(); }

  function build() {
    const list = cards();
    if (!list.length) return false;
    const first = list[0].closest('.panel') || list[0].parentNode;
    /* Layout, top to bottom: title + how many are ticked; the stop rule; that rule's own setting; the two potion switches with the Attack button; status.
       Nothing is hidden: the only settings besides the stop rule are the two potion switches. */
    const check = (key, text, title) => {
      const input = el('input', { type: 'checkbox' });
      input.addEventListener('change', () => { S.set(key, input.checked); schedulePlans(); });
      const label = el('label', { class: 'uic-da-check', title: title || null }, input, el('span', null, text));
      checks[key] = { input, label };
      return label;
    };
    skillSel = el('select', { class: 'uic-da-control uic-da-skill', title: 'Attack used by the kinds on the Hits rule', 'aria-label': 'Attack' }, SKILLS.map((s) => el('option', { value: String(s[0]) }, s[2] + ' · ' + s[0] + ' stamina')));
    skillSel.addEventListener('change', () => { S.set('skill', Number(skillSel.value)); schedulePlans(); });
    foldInfo = el('span', { class: 'uic-da-foldinfo' }); foldInfo.hidden = true;
    foldBtn = el('button', { class: 'uic-da-fold', type: 'button', 'aria-expanded': 'true', title: 'Fold the Quick attack panel' },
      el('i', { class: 'uic-da-chev', 'aria-hidden': 'true' }, '▸'), el('span', { class: 'uic-da-title' }, 'Quick attack'), foldInfo);
    bodyEl = el('div', { class: 'uic-da-body' });
    hintEl = el('div', { class: 'uic-da-hint' });
    attackBtn = el('button', { class: 'btn uic-da-primary', type: 'button', onclick: () => attackMonsters(picked().map(midOf)) }, 'Attack');
    stopBtn = el('button', { class: 'btn uic-da-stop', type: 'button', onclick: () => { run.stop = true; run.note = 'Stopping after this hit…'; paintStatus(); } }, 'Stop');
    statusEl = el('div', { class: 'uic-da-status', role: 'status', 'aria-live': 'polite' });
    kindsEl = el('div', { class: 'uic-da-kinds caps', role: 'group', 'aria-label': 'Monster kinds' });
    toggleBtn = el('button', { class: 'uic-da-link', type: 'button', onclick: () => { const all = picked().length === cards().filter((c) => !isDead(c)).length; selectWhere(() => !all); } }, 'Select none');
    overkillEl = check('overkill', 'Overdamage', 'Bigger hit when HP is low: when a monster has less HP left than the cap needs, use a bigger attack so the damage still reaches the cap. Works from the damage learned for that monster.');
    deadBtn = el('button', { class: 'uic-da-link', type: 'button', title: 'Hide the dead monsters from the list (they cannot be attacked). The kind boxes still show them.', onclick: () => { S.set('hideDead', !S.get('hideDead')); paintDeadBtn(); } }, 'Hide dead');
    groupBtn = el('button', { class: 'uic-da-link', type: 'button', title: 'Fold monsters of the same kind, dead ones too, into one row (living ones highest HP first). Tap the row to tick the whole kind, the arrow on it to open it.', onclick: () => { S.set('groupKinds', !S.get('groupKinds')); paintGroups(); } }, 'Group kinds');
    // The whole header row folds / opens the panel (like the folds in Automator); the links on it (Hide dead, Group kinds, Select all) do their own job and leave the fold alone.
    // The button inside is the keyboard stop: Enter / Space on it clicks it, and that click reaches the row like any other.
    headEl = el('div', { class: 'uic-da-head' }, foldBtn, el('div', { class: 'uic-da-hlinks' }, deadBtn, groupBtn, toggleBtn));
    headEl.addEventListener('click', (e) => { if (e.target.closest('.uic-da-hlinks .uic-da-link')) return; S.set('folded', !S.get('folded')); paintFold(); });
    bar = el('section', { class: 'uic-da', 'aria-label': 'Quick attack' },
      headEl,
      hintEl, bodyEl, kindsEl,
      el('div', { class: 'uic-da-drink', role: 'group', 'aria-label': 'Options' },
        overkillEl,
        check('staminaPotion', 'Stamina Pot', 'Drinks a stamina potion when empty: uses a Large Stamina Potion (sidebar first, then inventory) when no attack is affordable, then carries on.'),
        check('hpPotion', 'HP Pot', 'Drinks an HP potion when dead: uses a Full HP Potion when you die, then carries on.')),
      el('div', { class: 'uic-da-go' }, attackBtn, stopBtn),
      statusEl);
    // Same spot as the old Veyra addon: inside the Monsters panel, right under its heading (the list stays on screen).
    const host = list[0].closest('.panel'), head = host && host.querySelector(':scope > .h');
    const lootBar = document.getElementById('dungeon-loc-loot-bar');          // UI Cleanup's Total / Left / Loot All bar goes in the same spot
    if (lootBar && lootBar.parentNode === host) lootBar.after(bar); else if (head) head.after(bar); else if (host) host.prepend(bar); else first.parentNode.insertBefore(bar, first);
    list.forEach(decorateCard);
    syncControls(); refreshBar(); refreshMobGroupCounts();
    return true;
  }

  function css() {
    const s = el('style', { id: 'uic-da-css' });
    /* Tokens (the Refactoring UI rule: pick from a short scale, never ad hoc). Spacing 4 / 8 / 12 / 16, type 12 / 13 / 14, radius 8 on controls.
       Contrast measured on the game's #12162a panel: text 15.3 / 9.7 / 6.6 : 1, white on the primary blue 5.2 : 1, input borders 3.1 : 1. */
    const T = { bg: '#12162a', line: '#232a4a', card: '#0f1324', fill: '#1a2038', fillHi: '#222a4a', ctl: '#55649a', t1: '#e8edff', t2: '#b4bde6', t3: '#8f9bc8', link: '#8aa2ff', blue: '#2563eb', blueHi: '#3b74f0', blueMid: '#34508f', active: '#2c3560', tint: '#15204a', ring: '#8aa2ff', amber: '#e8be62', focus: '#8aa2ff', dim: '#7f8bb8', bad: '#ffb3bf', badLine: '#6b2f3b', ok: '#9fd5b0', okLine: '#2f6b47' };
    s.textContent = `
      .uic-da,.uic-da *{box-sizing:border-box}
      .uic-da [hidden]{display:none!important}
      /* One grid, two equal columns. Every row is either full width or two equal cells; on a phone the cells stack. */
      .uic-da{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0 0 12px;padding:0 0 12px;width:100%;max-width:100%;min-width:0;border-bottom:1px solid ${T.line};color:${T.t2};font:14px/1.4 'Segoe UI',Arial,sans-serif}
      .uic-da>*{grid-column:1/-1;min-width:0}
      .uic-da-head{display:flex;align-items:center;justify-content:space-between;gap:16px}
      .uic-da-title{font-size:16px;font-weight:700;color:${T.t1}}
      .uic-da-head{padding:2px 4px 2px 8px;border-radius:8px;cursor:pointer;-webkit-user-select:none;user-select:none;transition:background .15s}
      @media(hover:hover){.uic-da-head:hover{background:${T.fill}}}
      .uic-da-fold{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;gap:8px;min-height:32px;margin:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .uic-da-fold:focus-visible{outline:2px solid ${T.focus};outline-offset:4px;border-radius:4px}
      .uic-da-chev{font-style:normal;font-size:11px;line-height:1;width:10px;color:${T.t3};transition:transform .15s}
      .uic-da:not(.folded) .uic-da-chev{transform:rotate(90deg)}
      .uic-da-foldinfo{font-size:13px;font-weight:600;color:${T.t3}}
      .uic-da.folded>:not(.uic-da-head){display:none}
      .uic-da.folded.running>.uic-da-go{display:grid}
      .uic-da.folded.running>.uic-da-status{display:block}
      .uic-da-head{flex-wrap:wrap;gap:4px 16px}
      .uic-da-hlinks{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:0 4px}
      .uic-da-head .uic-da-link{margin:0}
      body.uic-da-nodead .mon.uic-da-dead{display:none!important}
      .mon.uic-da-gfold{display:none!important}
      .mon.uic-da-card.uic-da-gin{margin-left:12px}
      .uic-da-grp{display:flex;align-items:center;gap:10px;min-height:60px;margin:0 0 6px;padding:8px 8px 8px 12px;background:${T.card};border:1px solid ${T.line};border-radius:10px;cursor:pointer;color:${T.t2};-webkit-tap-highlight-color:transparent;transition:border-color .12s,background .12s}
      @media(hover:hover){.uic-da-grp:hover{background:${T.fill}}}
      .uic-da-grp.on{border-color:${T.ring};background:rgba(138,162,255,.08)}
      .uic-da-grp:focus-visible{outline:2px solid ${T.focus};outline-offset:2px}
      .uic-da-grp:active{transform:scale(.99)}
      .uic-da-grp{-webkit-user-select:none;user-select:none}
      .uic-da-grp[data-s=dead]{opacity:.65}
      .uic-da-grp[data-s=dead] .uic-da-gbox{border-style:dashed;opacity:.6}
      body.uic-da-nodead .uic-da-grp[data-s=dead]{display:none}
      .uic-da-gbox{flex:0 0 auto;position:relative;width:20px;height:20px;border-radius:6px;border:2px solid ${T.dim};box-sizing:border-box}
      .uic-da-grp[data-s=some] .uic-da-gbox,.uic-da-grp[data-s=all] .uic-da-gbox{background:${T.blueMid};border-color:${T.blueMid}}
      .uic-da-grp[data-s=all] .uic-da-gbox::after{content:'';position:absolute;left:5px;top:1px;width:5px;height:10px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
      .uic-da-grp[data-s=some] .uic-da-gbox::after{content:'';position:absolute;left:3px;right:3px;top:7px;height:2px;border-radius:1px;background:#fff}
      .uic-da-gimg{flex:0 0 auto;width:44px;height:44px;object-fit:cover;border-radius:6px}
      .uic-da-gtext{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
      .uic-da-gtop{display:flex;align-items:baseline;gap:6px;min-width:0;font-weight:700;color:${T.t1}}
      .uic-da-gname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .uic-da-gcount{flex:none;color:${T.link}}
      .uic-da-gsub{font-size:12px;color:${T.t3};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .uic-da-gchev{flex:0 0 auto;display:grid;place-items:center;width:40px;height:40px;margin:-4px -2px -4px 0;padding:0;background:transparent;border:0;border-radius:8px;color:${T.t2};font-size:18px;line-height:1;cursor:pointer;transition:transform .15s}
      .uic-da-gchev:hover{background:${T.fill}}
      .uic-da-grp.open .uic-da-gchev{transform:rotate(180deg)}
      .uic-da-hint{margin:0;font-size:13px;color:${T.t3}}
      .uic-da-body{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}
      .uic-da-body:empty{display:none}
      .uic-da-skill{width:100%}
      .uic-da-num{width:72px;text-align:right}
      .uic-da-unit{display:flex;align-items:center;gap:8px;margin:0;font-size:14px;color:${T.t2}}
      /* Kind cells and potion switches share one cell shape: 36px high, 8px radius, same border. */
      .uic-da-kinds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .uic-da-drink{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
      .uic-da-kind,.uic-da-check{display:flex;align-items:center;gap:8px;min-height:36px;margin:0;padding:3px 8px 3px 10px;min-width:0;background:${T.card};border:1px solid ${T.line};border-radius:8px;font-size:13px;color:${T.t2};cursor:pointer;transition:border-color .12s,background .12s}
      .uic-da-kind:hover,.uic-da-check:hover{background:${T.fill}}
      .uic-da-kind.on{border-color:${T.ring};color:${T.t1}}
      .uic-da-kname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
      .uic-da-kcount{flex:0 0 auto;font-size:12px;color:${T.t3};font-variant-numeric:tabular-nums}
      .uic-da-kind input[type=checkbox]{appearance:none;-webkit-appearance:none;position:relative;flex:0 0 auto;width:18px;height:18px;margin:0;cursor:pointer;background:${T.card};border:2px solid ${T.ctl};border-radius:5px;transition:background .12s,border-color .12s}
      .uic-da-kind input[type=checkbox]:checked,.uic-da-kind input[type=checkbox]:indeterminate{background:${T.blueMid};border-color:${T.blueMid}}
      .uic-da-kind input[type=checkbox]:checked::after{content:'';position:absolute;left:3px;top:3px;width:8px;height:4px;border:solid #fff;border-width:0 0 2px 2px;transform:rotate(-45deg)}
      .uic-da-kind input[type=checkbox]:indeterminate::after{content:'';position:absolute;left:2px;top:6px;width:10px;height:2px;background:#fff;border-radius:1px}
      .uic-da-kind input[type=checkbox]:focus-visible{outline:2px solid ${T.focus};outline-offset:2px}
      /* Per mob: one column, each kind is two lines: its name and count, then its rule (a select) and that rule's value (cap, hits, or the loot to reach) */
      .uic-da-kind .uic-da-mobctl{display:none}
      .uic-da-kinds.caps{grid-template-columns:minmax(0,1fr)}
      .uic-da-kinds.caps .uic-da-kind{flex-wrap:wrap;row-gap:6px;padding:6px 8px 6px 10px}
      .uic-da-kinds.caps .uic-da-kind .uic-da-kname{flex:1 1 0}
      .uic-da-kinds.caps .uic-da-kind .uic-da-mobctl{display:flex;flex:1 1 100%;gap:6px;min-width:0;padding-left:26px}
      .uic-da-mobctl .uic-da-control{height:30px;padding:0 8px;font-size:13px;min-width:0}
      .uic-da-mobrule{flex:0 0 104px;width:104px}
      .uic-da-mobctl select.uic-da-control{padding-right:28px}
      .uic-da-mobctl .uic-da-mobcap,.uic-da-mobctl .uic-da-mobhits,.uic-da-mobctl .uic-da-mobloot{display:none;flex:1 1 0;text-align:right}
      .uic-da-mobctl .uic-da-mobloot{text-align:left}
      .uic-da-kind[data-rule=cap] .uic-da-mobctl .uic-da-mobcap,.uic-da-kind[data-rule=hits] .uic-da-mobctl .uic-da-mobhits,.uic-da-kind[data-rule=loot] .uic-da-mobctl .uic-da-mobloot{display:block}
      .uic-da-kind:last-child:nth-child(odd){grid-column:1/-1}          /* an odd one out spans the row, so both edges stay aligned */
      .uic-da-none{grid-column:1/-1;padding:8px 0}
      .uic-da-check{gap:10px}
      .uic-da-go{display:grid;grid-template-columns:2fr 1fr;gap:8px}
      .uic-da .btn.uic-da-primary,.uic-da .btn.uic-da-stop{display:inline-flex;align-items:center;justify-content:center;width:100%;height:36px;margin:0;padding:0 16px;border-radius:8px;font:inherit;font-size:14px;font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;box-shadow:none;transition:background .15s,border-color .15s}
      .uic-da .btn.uic-da-primary{border:1px solid ${T.blue};background:${T.blue};color:#fff}
      .uic-da .btn.uic-da-stop{border:1px solid ${T.badLine};background:transparent;color:${T.bad}}
      .uic-da-title{font-size:16px;font-weight:700;color:${T.t1}}
      .uic-da-link{appearance:none;-webkit-appearance:none;margin:0;min-height:32px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:${T.link};font:inherit;font-size:13px;font-weight:600;cursor:pointer}
      .uic-da-link:hover{background:${T.fill};color:${T.t1}}
      .uic-da-link:focus-visible,.uic-da-control:focus-visible,.uic-da-check input:focus-visible,.uic-da .btn:focus-visible,.uic-da-pick input:focus-visible{outline:2px solid ${T.focus};outline-offset:2px}
      .uic-da-control{display:block;max-width:100%;min-width:0;height:36px;padding:0 12px;border:1px solid ${T.ctl};border-radius:8px;background:${T.fill};color:${T.t1};font:inherit;font-size:14px;box-shadow:none}
      .uic-da-control:hover{background:${T.fillHi}}
      select.uic-da-control{appearance:none;-webkit-appearance:none;padding-right:32px;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M2 4l4 4 4-4' fill='none' stroke='%23b4bde6' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/></svg>");background-repeat:no-repeat;background-position:right 12px center}
      .uic-da-muted{font-size:13px;color:${T.t3}}
      .uic-da .btn.uic-da-primary:hover:not(:disabled){background:${T.blueHi};border-color:${T.blueHi}}
      .uic-da .btn.uic-da-primary b{font-weight:700}
      .uic-da .btn.uic-da-stop:hover:not(:disabled){background:#2a1a22}
      .uic-da .btn:disabled{cursor:not-allowed;background:${T.fill};border-color:${T.line};color:${T.dim}}
      .uic-da-check input{appearance:none;-webkit-appearance:none;position:relative;flex:0 0 auto;width:36px;height:20px;margin:0;border-radius:999px;background:#303a60;cursor:pointer;transition:background .15s}
      .uic-da-check input::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:${T.t2};transition:transform .15s,background .15s}
      .uic-da-check input:checked{background:${T.blueMid}}
      .uic-da-check input:checked::after{transform:translateX(16px);background:#fff}
      .uic-da-status{padding:8px 12px;font-size:13px;line-height:1.4;color:${T.link};background:${T.card};border:1px solid ${T.line};border-radius:8px;overflow-wrap:anywhere}
      .uic-da-status:empty{display:none}
      .uic-da-status.ok{color:${T.ok};border-color:${T.okLine}}
      .uic-da-status.bad{color:${T.bad};border-color:${T.badLine}}
      .mon .bar{position:relative}
      .uic-da-tick{position:absolute;top:-3px;bottom:-3px;width:2px;margin-left:-1px;border-radius:1px;background:${T.t1};pointer-events:none}
      /* ---- a row IS the control: click anywhere on it (not on Fight / Hit) to select it ----
         The real tick box is kept for the keyboard and screen readers, but invisible. Hover and selection are a translucent veil + ring drawn inside the row (no tick badge),
         so they work on whatever background the game / UI Cleanup gives .mon. The padding-right is !important and two classes deep so UI Cleanup's
         .mon { padding: 8px !important } cannot take the target column's space back. */
      .uic-da-pick{position:absolute;width:1px;height:1px;margin:0;padding:0;overflow:hidden;clip:rect(0 0 0 0);opacity:0;pointer-events:none}
      .mon.uic-da-card{--veil:transparent;--ring:transparent;position:relative;padding-right:128px!important;cursor:pointer;box-shadow:inset 0 0 0 2px var(--ring),inset 0 0 0 999px var(--veil);transition:transform .08s ease-out;content-visibility:auto;contain-intrinsic-block-size:auto 76px}
      @media(hover:hover){.mon.uic-da-card:hover{--veil:rgba(255,255,255,.05)}.mon.uic-da-sel:hover{--veil:rgba(138,162,255,.2)}}
      .mon.uic-da-card:active{transform:scale(.99)}
      .mon.uic-da-card,.uic-da-grp{touch-action:manipulation}                                  /* no double-tap zoom, so a fast 2nd tap is a tap */
      @media(hover:hover){.mon.uic-da-card.uic-da-dead .uic-da-nm:hover{text-decoration:underline}}
      .mon.uic-da-card .statpill{transition:none}
      .mon.uic-da-sel{--ring:${T.ring};--veil:rgba(138,162,255,.14)}
      .mon.uic-da-focus{outline:2px solid ${T.focus};outline-offset:2px}
      /* ---- the target column, on the row's right edge: what the stop rule means for THIS monster (label, cap, attack) ---- */
      .uic-da-plan{position:absolute;right:12px;top:0;bottom:0;height:max-content;margin-block:auto!important;width:108px;display:flex;flex-direction:column;align-items:flex-end;margin-inline:0;text-align:right;line-height:1.25;font-variant-numeric:tabular-nums;pointer-events:none}
      .uic-da-pl,.uic-da-pn{font-size:11px;font-style:normal;color:${T.t3};overflow-wrap:anywhere}
      .uic-da-pv{font-size:13px;font-weight:700;color:${T.t1};overflow-wrap:anywhere}
      .uic-da-pn.over{color:${T.link}}
      .uic-da-pn.off{opacity:.75}
      .mon.uic-da-card:not(.uic-da-sel):not(.uic-da-dead) .uic-da-pv{opacity:.55}
      .uic-da-pn.warn{color:${T.amber}}
      .uic-da-dead .uic-da-pv{color:${T.t3}}
      /* Fight link hidden (the row opens the monster); the ATK / DEF / EXP row shares the line with the HP text */
      .mon .uic-da-fight{display:none!important}
      .mon.uic-da-card .uic-da-hpline{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin:4px 0 0}
      .mon.uic-da-card .uic-da-hpline>.muted,.mon.uic-da-card .uic-da-hpline>.statrow{margin:0!important}
      .mon.uic-da-card{min-height:60px}
      /* The portrait is taken out of the flow and centred on the row, so it stays centred however the game nests the card; the padding-left makes room for it. */
      .mon.uic-da-card{padding-left:64px!important}
      .mon.uic-da-card>img{position:absolute;left:8px;top:calc(50% - 22px);width:44px!important;height:44px!important;margin:0!important;object-fit:cover;border-radius:6px}
      /* ---- status pills: on the name line, right of the name. The site's own pill line (above the name) is flattened into the name box with display:contents,
         then ordered: state (joined / not joined / dead) first, loot pills (not looted / no loot) after. The site writes them in lower case; the first letter is raised. ---- */
      .mon .uic-da-nm{display:flex;align-items:center;flex-wrap:wrap;gap:3px 6px}
      .mon .uic-da-nm>.row{display:contents}
      .mon .uic-da-nm .pill{flex:none;order:1;margin:0!important;padding:1px 8px;font-size:11px;font-weight:600;line-height:1.5;white-space:nowrap}
      .mon .uic-da-nm .pill::first-letter{text-transform:uppercase}
      .mon .uic-da-nm .uic-da-p-loot{order:2}
      .mon .uic-da-nm .uic-da-p-extra,.mon.uic-da-dead .uic-da-nm .uic-da-p-state{display:none}
      .mon .uic-da-p-state{background:${T.fill};border-color:${T.line};color:${T.t3}}
      .mon .uic-da-p-state[data-state=joined]{color:${T.ok};border-color:${T.okLine}}
      .mon .uic-da-p-dead{color:${T.dim}}
      .uic-da-kind.gone .uic-da-kname,.uic-da-kind.gone .uic-da-kcount{opacity:.6}
      .uic-da-kind.gone input[type=checkbox]{opacity:.4;cursor:default}
      @media(max-width:600px){
        .mon.uic-da-card{padding-right:104px!important}
        .uic-da-plan{width:88px;right:8px}
        .uic-da-drink,.uic-da-kinds.caps{grid-template-columns:minmax(0,1fr)}
        .uic-da-kind{padding-left:8px;gap:6px}
        .uic-da-kinds:not(.caps) .uic-da-kname{white-space:normal;overflow:visible;line-height:1.2;overflow-wrap:anywhere}
      }
      @media(prefers-reduced-motion:reduce){.uic-da *,.mon.uic-da-card{transition:none!important}.mon.uic-da-card:active{transform:none!important}}
    `;
    (document.head || document.documentElement).appendChild(s);
  }

  /* ----------------------------------------------------------------- start */
  function start() {
    if (document.getElementById('uic-da-css')) return;
    css();
    if (!build()) return;
    // Rows the page adds later (or redraws) get their controls too.
    const host = cards()[0] && cards()[0].parentNode;
    if (host) (hostObs = new MutationObserver(() => { cards().forEach(decorateCard); if (!kindsEl.contains(document.activeElement)) drawKinds(); refreshBar(); schedulePlans(); ensureInfo(); keepUnderLootBar(); })).observe(host, { childList: true });
    if (hasSettings) {
      let snap = '';
      const shown = () => JSON.stringify(['skill', 'hits', 'mobCaps', 'mobRules', 'hideDead', 'folded', 'groupKinds', 'groupOpen', 'overkill', 'staminaPotion', 'hpPotion'].map((k) => S.get(k)));
      snap = shown();
      VS.onChange(ID, () => { const now = shown(); if (now === snap) return; snap = now; if (!bar.contains(document.activeElement)) syncControls(); });   // another tab changed it
    }
    keepUnderLootBar(); setTimeout(keepUnderLootBar, 1500);
    window.addEventListener('beforeunload', () => { run.stop = true; });
    window.__uicDungeonAttack = { run, get last() { return DBG.last; }, attack: attackMonsters, build, lookup, pickAttack, loadAttackHistory, damageModelOf };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();

/* ====================================================================== ARTISANS-GUILD ====================================================================== */
(function artisansGuild() {
  'use strict';

  const PATH = (location.pathname.match(/([a-z_]+)\.php/i) || [])[1] || '';
  if (!/^(blacksmith|legendary_forge|legendary_decraft)$/i.test(PATH)) return;
  if (window.__uicArtisans) return;
  if (!VS.on('artisans-guild')) return;

  /* ---------------------------------------------------------------- config */
  const CFG = {
    craftDelayMs: 150,
    upgradeDelayMs: 250,
    prefsKey: 'uic_artisans_prefs',
    gates: [                     // used only if the page's own gate menu can't be read
      { gate: '3', label: 'Grakthar' },
      { gate: '5', label: 'Olympus' },
      { gate: '0', label: 'Events' },
    ],
  };
  const URL_CRAFT = 'blacksmith.php';
  const URL_FORGE = 'legendary_forge.php';
  const URL_DECRAFT = 'legendary_decraft.php';

  /* --------------------------------------------------------------- helpers */
  const NF = new Intl.NumberFormat();
  const fmt = (n) => NF.format(Math.max(0, Math.floor(Number(n) || 0)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const num = (s) => parseInt(String(s ?? '').replace(/[^\d-]/g, ''), 10) || 0;
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  // Shorthand for big numbers: 3,000,000 -> 3M, 1,250 -> 1.3K. Below `from` the exact number is kept.
  const fmtC = (n, from = 10000) => {
    n = Math.max(0, Math.floor(Number(n) || 0));
    if (n < from || n < 1000) return NF.format(n);
    const U = ['', 'K', 'M', 'B', 'T']; let i = 0, x = n;
    while (x >= 1000 && i < 4) { x /= 1000; i++; }
    let t = x >= 100 ? Math.round(x) : Math.round(x * 10) / 10;
    if (t >= 1000 && i < 4) { t = 1; i++; }
    return (Number.isInteger(t) ? String(t) : t.toFixed(1)) + U[i];
  };
  // Native append()/replaceChildren() turn null into the text "null", so anything that can be empty goes through here.
  const put = (parent, ...kids) => { parent.append(...kids.flat(Infinity).filter((k) => k != null && k !== false)); return parent; };
  // Relics only work as a set of ten (Olympus divine shield), so decraft always leaves ten of them.
  const keepOf = (name) => (/\brelics?\b/i.test(String(name || '')) ? 10 : 1);

  function fixText(s) {
    return String(s || '')
      .replace(/â€™/g, '’').replace(/â€˜/g, '‘')
      .replace(/â€œ/g, '“').replace(/â€\u009d/g, '”')
      .replace(/â€“/g, '–').replace(/â€”/g, '—')
      .replace(/â€¦/g, '…').replace(/Â/g, '');
  }
  const txt = (el) => fixText(norm(el && el.textContent));

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }

  const prefs = (() => {
    const d = { tab: '', mode: 'upgrade', gate: '', sort: {}, only: {} };
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(CFG.prefsKey) || '{}') || {}; } catch (_) {}
    Object.assign(d, saved);
    // Older versions kept one shared sort string; sort and "only…" are now remembered per view.
    if (!d.sort || typeof d.sort !== 'object') d.sort = {};
    if (!d.only || typeof d.only !== 'object') d.only = {};
    return d;
  })();
  const viewKey = () => (S.tab === 'craft' ? 'craft' : S.mode);
  const getSort = () => prefs.sort[viewKey()] || 'default';
  const getOnly = () => !!prefs.only[viewKey()];
  const savePrefs = () => { try { localStorage.setItem(CFG.prefsKey, JSON.stringify(prefs)); } catch (_) {} };

  function toast(msg, ok = true) {
    try {
      if (typeof Core !== 'undefined' && Core.ui && Core.ui.toast) { Core.ui.toast(msg, ok, 3500); return; }
    } catch (_) {}
    const t = h('div', { class: 'uag-toast' + (ok ? '' : ' is-bad'), role: 'status', text: msg });
    document.body.append(t);
    setTimeout(() => t.remove(), 3500);
  }

  /* ----------------------------------------------------------------- state */
  const S = {
    tab: 'craft',                // craft | legendary
    mode: 'upgrade',             // upgrade | decraft (inside the Legendary tab)
    gate: '3',
    gates: CFG.gates.slice(),
    craft: {},                   // gate -> { recipes, stale }
    forge: null,                 // { items, csrf, stale }
    decraft: null,               // { items, stale }
    inv: null,                   // { counts: Map(lower-case item name -> how many you own), at } from inventory.php
    invBusy: null,
    gold: 0,
    goldExact: false,
    query: '',
    busy: false,
    err: '',
  };
  const DBG = { last: null };
  window.__uicArtisans = { S, get last() { return DBG.last; } };

  /* --------------------------------------------------------------- parsing */
  function qtyPair(s) {
    const m = /(-?[\d,]+)\s*\/\s*([\d,]+)/.exec(s || '');
    return m ? [num(m[1]), num(m[2])] : [0, 0];
  }

  function parseMats(nodes, qtySel) {
    return [...nodes].map((n) => {
      const [have, need] = qtyPair(n.querySelector(qtySel)?.textContent);
      const img = n.querySelector('img');
      return {
        name: fixText(n.getAttribute('title') || img?.getAttribute('alt') || ''),
        img: img?.getAttribute('src') || '',
        have, need,
      };
    });
  }

  const canMake = (mats) => {
    const per = mats.filter((m) => m.need > 0).map((m) => Math.floor(m.have / m.need));
    return per.length ? Math.min(...per) : 0;
  };

  function parseGates(root) {
    const tabs = [...root.querySelectorAll('.gate-menu .gate-tab')];
    const gates = tabs.map((a) => {
      const g = /[?&]gate=(\d+)/.exec(a.getAttribute('href') || '');
      return g ? { gate: g[1], label: txt(a.querySelector('span')) || 'Gate ' + g[1], count: num(a.querySelector('.gate-count')?.textContent) } : null;
    }).filter(Boolean);
    const active = tabs.find((a) => a.classList.contains('active'));
    const ag = active && /[?&]gate=(\d+)/.exec(active.getAttribute('href') || '');
    return { gates, active: ag ? ag[1] : null };
  }

  function parseCraft(root) {
    return [...root.querySelectorAll('.recipe-grid .card')].map((card) => {
      const id = card.querySelector('input[name="recipe_id"]')?.value;
      if (!id) return null;
      const info = card.querySelector('.info-btn');
      const d = (k) => fixText(info?.getAttribute('data-' + k) || '');
      const el = d('element');
      const rec = {
        id,
        name: txt(card.querySelector('.result-name')) || d('name'),
        img: card.querySelector('.result-img')?.getAttribute('src') || d('img'),
        atk: num(card.querySelector('.result-attack')?.textContent),
        def: num(card.querySelector('.result-defense')?.textContent),
        legendary: !!card.querySelector('.legendary-badge') || card.classList.contains('legendary'),
        desc: d('desc'),
        power: d('power'),
        element: el && el !== 'NONE' ? `${el}${d('elementrate') && d('elementrate') !== '0' ? ' ' + d('elementrate') + '%' : ''}` : '',
        reqs: parseMats(card.querySelectorAll('.reqs .req'), '.qty'),
      };
      rec.max = canMake(rec.reqs);
      return rec;
    }).filter(Boolean);
  }

  function parseForge(root) {
    const items = [...root.querySelectorAll('.cardWrap')].map((w, i) => {
      const card = w.querySelector('.card');
      if (!card) return null;
      const btn = w.querySelector('button.upgrade');
      const m = /upgrade\(\s*(\d+)\s*,\s*(\d+)/.exec(btn?.getAttribute('onclick') || '');
      const stats = txt(card.querySelector('.stats'));
      const badge = txt(w.querySelector('.badge'));
      const mats = parseMats(card.querySelectorAll('.matRow .mat'), '.qty');
      const goldNeed = num((/Requires:\s*([\d,]+)/i.exec(txt(card.querySelector('.gold'))) || [])[1]);
      const it = {
        key: m ? m[1] : 'x' + i,
        invId: m ? m[1] : '',
        exp: m ? m[2] : '',
        name: txt(card.querySelector('.name')),
        img: card.querySelector('.img')?.getAttribute('src') || '',
        badge: badge || 'Legendary',
        mythical: card.classList.contains('mythicalGlow') || /myth/i.test(badge),
        level: num((/Lv\s*(\d+)/i.exec(stats) || [])[1]),
        atk: num((/([\d,]+)\s*ATK/i.exec(stats) || [])[1]),
        def: num((/([\d,]+)\s*DEF/i.exec(stats) || [])[1]),
        power: txt(card.querySelector('.power')).replace(/^⚡\s*/, ''),
        nextTitle: txt(card.querySelector('.nextTitle')),
        deltas: [...card.querySelectorAll('.nextStats .delta')].map((x) => txt(x)),
        mats, goldNeed,
        canUpgrade: !!btn && !btn.disabled && !!m,
        hint: txt(card.querySelector('.hint')),
      };
      return it;
    }).filter(Boolean);

    let csrf = '';
    for (const s of root.querySelectorAll('script')) {
      const c = /UPGRADE_CSRF\s*=\s*["']([^"']+)["']/.exec(s.textContent || '');
      if (c) { csrf = c[1]; break; }
    }
    const goldEl = root.querySelector('.topbar-ctl .mini strong');
    return { items, csrf, gold: goldEl ? num(goldEl.textContent) : null };
  }

  function parseDecraft(root) {
    return [...root.querySelectorAll('.card')].map((card) => {
      const sel = card.querySelector('.decraft-qty');
      const id = sel?.getAttribute('data-item-id');
      if (!id) return null;
      const have = num(card.querySelector(`[id="have-${id}"]`)?.textContent);
      const meta = txt(card.querySelector('.meta'));
      return {
        id,
        name: txt(card.querySelector('.name')),
        img: card.querySelector('.img')?.getAttribute('src') || '',
        badge: txt(card.querySelector('.legendary-badge')) || 'Legendary',
        atk: num((/ATK:\s*([\d,]+)/i.exec(meta) || [])[1]),
        def: num((/DEF:\s*([\d,]+)/i.exec(meta) || [])[1]),
        have,
        keep: keepOf(txt(card.querySelector('.name'))),
        max: Math.max(0, have - keepOf(txt(card.querySelector('.name')))),
      };
    }).filter(Boolean);
  }

  /* ------------------------------------------------------------------- net */
  async function getDoc(url) {
    const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error(`The server replied ${res.status}.`);
    const html = await res.text();
    if (res.url && /login|signin/i.test(res.url) && !/blacksmith|legendary/i.test(res.url)) throw new Error('You are signed out. Reload the page and sign in again.');
    return new DOMParser().parseFromString(html, 'text/html');
  }

  const isLive = (path) => PATH.toLowerCase() === path;

  function applyGate(g, doc) {
    const pg = parseGates(doc);
    if (pg.gates.length) S.gates = pg.gates;
    S.craft[g] = { recipes: parseCraft(doc), stale: false };
    return S.craft[g];
  }

  async function loadGate(g, force) {
    const cur = S.craft[g];
    if (cur && !cur.stale && !force) return cur;
    const doc = (isLive('blacksmith') && !force && !cur && String(g) === liveGate()) ? document : await getDoc(`${URL_CRAFT}?gate=${g}`);
    return applyGate(g, doc);
  }

  function liveGate() {
    const a = parseGates(document).active;
    return a || CFG.gates[0].gate;
  }

  function applyForge(doc) {
    const f = parseForge(doc);
    S.forge = { items: f.items, csrf: f.csrf || (S.forge && S.forge.csrf) || '', stale: false };
    if (f.gold != null) { S.gold = f.gold; S.goldExact = true; showGold(); }
    return S.forge;
  }

  async function loadForge(force) {
    if (S.forge && !S.forge.stale && !force) return S.forge;
    return applyForge(isLive('legendary_forge') && !force && !S.forge ? document : await getDoc(URL_FORGE));
  }

  async function loadDecraft(force) {
    if (S.decraft && !S.decraft.stale && !force) return S.decraft;
    const doc = isLive('legendary_decraft') && !force && !S.decraft ? document : await getDoc(URL_DECRAFT);
    S.decraft = { items: parseDecraft(doc), stale: false };
    return S.decraft;
  }

  /* How many of each item you own, from the inventory page (equipped copies count too). Read once, kept for two minutes,
     and adjusted locally after a craft. A failure just leaves the counters blank. */
  const invKey = (name) => norm(fixText(name)).toLowerCase();
  async function loadInventory(force) {
    if (S.inv && !force && Date.now() - S.inv.at < 120000) return S.inv;
    if (S.invBusy) return S.invBusy;
    S.invBusy = (async () => {
      try {
        const doc = await getDoc('inventory.php');
        const counts = new Map();
        doc.querySelectorAll('.slot-box').forEach((b) => {
          const name = txt(b.querySelector('.equipment-item-name')) || fixText(b.querySelector('.info-btn')?.getAttribute('data-name') || '') || fixText(b.querySelector('img')?.getAttribute('alt') || '');
          if (!name) return;
          // The stack size is its own little element ("x46"); equipped copies have none and count as 1.
          let n = 1; const own = [...b.querySelectorAll('div,span')].filter((e) => !e.children.length && /^x\s*\d[\d,]*$/i.test(norm(e.textContent)));
          if (own.length) n = num(own[own.length - 1].textContent) || 1;
          const k = invKey(name); counts.set(k, (counts.get(k) || 0) + n);
        });
        if (!counts.size) throw new Error('empty inventory');
        S.inv = { counts, at: Date.now() };
        return S.inv;
      } finally { S.invBusy = null; }
    })();
    return S.invBusy;
  }
  const ownedOf = (name) => (S.inv ? (S.inv.counts.get(invKey(name)) || 0) : null);
  const bumpOwned = (name, n) => { if (S.inv && n > 0) S.inv.counts.set(invKey(name), (ownedOf(name) || 0) + n); };
  function refreshOwned() {
    document.querySelectorAll('[data-own]').forEach((e) => {
      const n = ownedOf(e.getAttribute('data-own'));
      e.textContent = n == null ? '…' : fmtC(n, 100000);
      e.title = n == null ? '' : fmt(n) + ' owned';
    });
  }
  function wantInventory() { loadInventory().then(refreshOwned, () => { document.querySelectorAll('[data-own]').forEach((e) => { e.textContent = '–'; }); }); }

  // After any successful action the other lists may be out of date. They reload when next shown.
  function markStale(except) {
    for (const k of Object.keys(S.craft)) if (k !== except) S.craft[k].stale = true;
    if (except !== 'forge' && S.forge) S.forge.stale = true;
    if (except !== 'decraft' && S.decraft) S.decraft.stale = true;
  }

  /* ------------------------------------------------------------------ gold */
  function readTopbarGold() {
    for (const stat of document.querySelectorAll('.gtb-stat')) {
      if (txt(stat.querySelector('.gtb-label')).toLowerCase() === 'gold') {
        const v = stat.querySelector('.gtb-value');
        if (!v) continue;
        const raw = v.dataset && v.dataset.value;
        if (raw && Number.isFinite(Number(raw))) return { n: Number(raw), exact: true };
        const t = norm(v.textContent);
        const m = /^([\d.,]+)\s*([kmbt]?)$/i.exec(t);
        if (m) {
          const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2].toLowerCase()] || 1;
          return { n: Math.round(parseFloat(m[1].replace(/,/g, '')) * mult), exact: !m[2] };
        }
      }
    }
    return null;
  }

  function showGold() {
    const v = fmt(S.gold);
    document.querySelectorAll('.gtb-stat').forEach((stat) => {
      if (txt(stat.querySelector('.gtb-label')).toLowerCase() === 'gold') {
        const el = stat.querySelector('.gtb-value');
        if (el) { if (el.dataset) el.dataset.value = String(S.gold); el.textContent = v; }
      }
    });
    const chip = document.getElementById('goldBalance'); if (chip) chip.textContent = v;
    const mini = document.querySelector('.topbar-ctl .mini strong'); if (mini) mini.textContent = v;
    document.querySelectorAll('.side-chip').forEach((c) => {
      if (c.textContent.includes('🪙')) { const s = c.querySelector('span:last-child'); if (s) s.textContent = v; }
    });
  }

  function spendGold(n) { S.gold = Math.max(0, S.gold - n); showGold(); }

  function initGold() {
    const t = readTopbarGold();
    if (t) { S.gold = t.n; S.goldExact = t.exact; }
    const mini = document.querySelector('.topbar-ctl .mini strong');
    if (mini) { S.gold = num(mini.textContent); S.goldExact = true; }
  }

  /* ----------------------------------------------------------- action runs */
  // Runs step(i) up to `count` times. A step returns { ok, msg, stop }.
  // The run ends when a step fails, a step asks to stop, Stop is pressed, or the count is reached.
  function runBatch({ count, delay, step, onTick }) {
    const ctl = { stop: false, done: 0, fail: '', note: '' };
    ctl.promise = (async () => {
      for (let i = 0; i < count && !ctl.stop; i++) {
        let r;
        try { r = await step(i); } catch (e) { r = { ok: false, msg: (e && e.message) || 'Network error.', stop: true }; }
        if (r.ok) ctl.done++;
        else ctl.fail = r.msg || 'The server refused that request.';
        if (r.note) ctl.note = r.note;
        if (onTick) onTick(ctl.done, count);
        if (!r.ok || r.stop) break;
        if (i < count - 1 && !ctl.stop) await sleep(delay);
      }
      return ctl;
    })();
    return ctl;
  }

  /* ----- craft */
  const findRec = (g, id) => (S.craft[g]?.recipes || []).find((r) => r.id === id);

  async function craftOnce(g, id) {
    const rec = findRec(g, id);
    if (!rec) return { ok: false, msg: 'That recipe is no longer listed.', stop: true };
    if (canMake(rec.reqs) < 1) return { ok: false, msg: 'Not enough materials for another craft.', stop: true };
    const before = rec.reqs.map((r) => r.have);

    let res, text;
    try {
      res = await fetch('craft_item.php', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ recipe_id: id }),
      });
      text = await res.text();
    } catch (_) {
      return { ok: false, msg: 'Network error. Nothing was crafted.', stop: true };
    }
    DBG.last = { action: 'craft', status: res.status, url: res.url, redirected: res.redirected, body: text.slice(0, 1500) };
    if (!res.ok) return { ok: false, msg: `The server replied ${res.status}.`, stop: true };

    const t = text.trim();
    if (t[0] === '{') {                                   // a JSON reply
      let j = null; try { j = JSON.parse(t); } catch (_) {}
      if (j) {
        const ok = j.ok === true || j.success === true || j.status === 'success';
        if (!ok) return { ok: false, msg: j.message || j.error || 'The forge refused that craft.', stop: true };
        rec.reqs.forEach((r) => { r.have = Math.max(0, r.have - r.need); });
        rec.max = canMake(rec.reqs);
        return { ok: true };
      }
    }

    // An HTML reply: the page the server sent back already shows the new materials.
    const doc = new DOMParser().parseFromString(text, 'text/html');
    if (doc.querySelector('input[type="password"]')) return { ok: false, msg: 'You are signed out. Reload the page and sign in again.', stop: true };
    const shown = parseGates(doc).active;
    if (doc.querySelector('.recipe-grid .card') && (!shown || shown === g)) applyGate(g, doc);
    else {
      if (doc.querySelector('.recipe-grid .card') && shown) applyGate(shown, doc);
      try { await loadGate(g, true); } catch (e) { return { ok: false, msg: e.message, stop: true }; }
    }
    const after = findRec(g, id);
    if (!after) return { ok: true };
    return after.reqs.some((r, i) => r.have < before[i])
      ? { ok: true }
      : { ok: false, msg: 'No materials were used, so the server did not craft it.', stop: true };
  }

  /* The server's current Forge card defines exactly one next step. Never infer later-level costs. */
  function requirementsMet(it) {
    if (!it || !it.canUpgrade) return false;
    const matsReady = (it.mats || []).every((m) => !(m.need > 0) || m.have >= m.need);
    const goldReady = !(it.goldNeed > 0) || !S.goldExact || S.gold >= it.goldNeed;
    return matsReady && goldReady;
  }

  async function upgradeOnce(key) {
    const f = S.forge;
    const it = f && f.items.find((x) => x.key === key);
    if (!it || !it.canUpgrade) return { ok: false, msg: 'This item cannot be upgraded any further.', stop: true };
    if (!requirementsMet(it)) return { ok: false, msg: 'You do not have the materials or gold for the next upgrade.', stop: true };
    if (!f.csrf) return { ok: false, msg: 'Could not read the forge security token. Reload the page.', stop: true };
    const lv = it.level, goldNeed = it.goldNeed;

    let res, text;
    try {
      res = await fetch('legendary_upgrade.php', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ inv_id: it.invId, expected_level: it.exp, csrf_token: f.csrf }),
      });
      text = await res.text();
    } catch (_) {
      return { ok: false, msg: 'Network error. Nothing was upgraded.', stop: true };
    }
    DBG.last = { action: 'upgrade', status: res.status, url: res.url, redirected: res.redirected, body: text.slice(0, 1500) };
    let j = null; try { j = JSON.parse(text); } catch (_) {}
    if (!j) return { ok: false, msg: `Unexpected reply from the forge (status ${res.status}).`, stop: true };
    if (j.status !== 'success') return { ok: false, msg: j.message || 'The upgrade was refused.', stop: true };

    if (goldNeed) spendGold(goldNeed);
    let refreshError = '';
    try { applyForge(await getDoc(URL_FORGE)); }
    catch (e) {
      refreshError = (e && e.message) || 'The forge page could not be refreshed.';
      if (S.forge) S.forge.stale = true;
    }
    markStale('forge');
    if (refreshError) {
      if (S.forge) S.forge.stale = true;
      return { ok: true, refreshError };
    }
    const next = S.forge.items.find((x) => x.key === key) || S.forge.items.find((x) => x.name === it.name && x.level > lv);
    if (!next) return { ok: true, stop: true, note: `${it.name} is now past Lv ${lv}.` };
    if (!next.canUpgrade) return { ok: true, stop: true, note: `${it.name} reached Lv ${next.level}; no further upgrade is currently offered.` };
    if (!requirementsMet(next)) return { ok: true, stop: true, note: `${it.name} is Lv ${next.level}. The refreshed next-level requirements are not met.` };
    return { ok: true, key: next.key };
  }

  /* ----- decraft */
  async function decraftOnce(id, qty) {
    let res, j = null;
    try {
      const fd = new FormData(); fd.append('item_id', id); fd.append('qty', String(qty));
      res = await fetch('decraft_item.php', { method: 'POST', credentials: 'same-origin', body: fd });
      const text = await res.text();
      DBG.last = { action: 'decraft', status: res.status, url: res.url, redirected: res.redirected, body: text.slice(0, 1500) };
      try { j = JSON.parse(text); } catch (_) {}
    } catch (_) {
      return { ok: false, msg: 'Network error. Nothing was decrafted.', stop: true };
    }
    if (!j) return { ok: false, msg: `Unexpected reply from the server (status ${res.status}).`, stop: true };
    if (!j.ok) return { ok: false, msg: j.error || 'Decraft failed.', stop: true };
    const it = (S.decraft?.items || []).find((x) => x.id === id);
    if (it) {
      const rem = Number.isFinite(Number(j.remaining_qty)) ? Number(j.remaining_qty) : it.have - qty;
      it.have = rem; it.max = Math.max(0, rem - (it.keep || 1));
    }
    markStale('decraft');
    return { ok: true, returned: j.returned_materials };
  }

  function addReturned(bag, list) {
    if (!Array.isArray(list)) return;
    for (const m of list) {
      if (m == null) continue;
      if (typeof m === 'string') { bag[m] = (bag[m] || 0) + 1; continue; }
      const name = m.name || m.item_name || m.material || m.title || m.item || '';
      const q = Number(m.qty ?? m.quantity ?? m.amount ?? m.count ?? m.returned ?? 0) || 0;
      const k = fixText(name) || 'Unnamed material';
      bag[k] = (bag[k] || 0) + q;
    }
  }
  const bagLine = (bag) => Object.entries(bag).map(([k, v]) => (v ? `${k} ×${fmtC(v, 1000)}` : k)).join(', ');

  /* ------------------------------------------------------------ UI pieces */
  function modal(extra) {
    const back = h('div', { class: 'uag-backdrop' });
    const dlg = h('div', { class: 'uag-dlg ' + (extra || ''), role: 'dialog', 'aria-modal': 'true' });
    const x = h('button', { class: 'uag-x', type: 'button', 'aria-label': 'Close', text: '×' });
    dlg.append(x); back.append(dlg);
    let closing = null;
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    function close() {
      if (!back.isConnected) return;
      back.remove(); document.body.classList.remove('uag-lock');
      document.removeEventListener('keydown', key, true);
      if (closing) closing();
    }
    x.addEventListener('click', close);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', key, true);
    document.body.classList.add('uag-lock');
    document.body.append(back);
    return { dlg, close, onClose: (fn) => { closing = fn; } };
  }

  function qtyControl({ max, value = 1, chips = [1, 5, 10, 25, 50, 100], onChange }) {
    const api = { max: Math.max(0, max), value: 1 };
    const input = h('input', { class: 'uag-qty-input', type: 'number', inputmode: 'numeric', min: '1', 'aria-label': 'Quantity' });
    const minus = h('button', { class: 'uag-step', type: 'button', 'aria-label': 'One less', text: '−' });
    const plus = h('button', { class: 'uag-step', type: 'button', 'aria-label': 'One more', text: '+' });
    const chipRow = h('div', { class: 'uag-chips' });
    const set = (n, silent) => {
      api.value = clamp(Math.floor(Number(n) || 1), 1, Math.max(1, api.max));
      input.value = String(api.value);
      minus.disabled = api.value <= 1 || api.max < 1;
      plus.disabled = api.value >= api.max;
      input.disabled = api.max < 1;
      if (!silent && onChange) onChange(api.value);
    };
    const drawChips = () => {
      chipRow.replaceChildren(
        ...chips.filter((c) => c < api.max).map((c) => h('button', { class: 'uag-chip', type: 'button', text: String(c), onclick: () => set(c) })),
        h('button', { class: 'uag-chip uag-chip-max', type: 'button', text: api.max > 0 ? `Max ${fmt(api.max)}` : 'Max', disabled: api.max < 1, onclick: () => set(api.max) }),
      );
    };
    minus.addEventListener('click', () => set(api.value - 1));
    plus.addEventListener('click', () => set(api.value + 1));
    input.addEventListener('input', () => { if (input.value !== '') set(input.value); });
    input.addEventListener('blur', () => set(input.value));
    api.setMax = (m) => { api.max = Math.max(0, m); input.max = String(api.max); drawChips(); set(api.value, true); };
    api.el = h('div', { class: 'uag-qty-row' }, h('div', { class: 'uag-qty' }, minus, input, plus), chipRow);
    api.setMax(max); set(value, true);
    return api;
  }

  function progress() {
    const bar = h('i');
    const label = h('span', { class: 'uag-prog-txt' });
    const stop = h('button', { class: 'uag-btn', type: 'button', text: 'Stop' });
    const el = h('div', { class: 'uag-prog', hidden: true }, h('span', { class: 'uag-bar' }, bar), label, stop);
    return {
      el, stop,
      set(done, total, text) { el.hidden = false; bar.style.width = (total ? (done / total) * 100 : 0) + '%'; label.textContent = text; },
      hide() { el.hidden = true; },
    };
  }

  const art = (src, cls) => h('span', { class: cls || 'uag-art' }, src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async' }) : null);
  const pill = (text, kind) => h('span', { class: 'uag-pill' + (kind ? ' uag-pill-' + kind : ''), text });

  function matRows(mats, mult) {
    return h('div', { class: 'uag-mats' }, mats.map((m) => {
      const need = m.need * mult;
      const short = m.have < need;
      return h('div', { class: 'uag-mat' + (short ? ' is-short' : '') },
        art(m.img, 'uag-mat-art'),
        h('span', { class: 'uag-mat-name', text: m.name }),
        h('span', { class: 'uag-mat-num', title: `${fmt(m.have)} owned · needs ${fmt(need)}` }, h('b', { text: fmtC(m.have, 100000) }), h('i', { text: ` needs ${fmtC(need, 100000)}` })),
      );
    }));
  }

  function bindRun({ go, qty, prog, result, label, armed }) {
    // Wires one dialog button to a batch run. Returns helpers the caller uses to start it.
    let ctl = null, confirming = false;
    const reset = () => { confirming = false; go.classList.remove('is-armed'); };
    return {
      get running() { return !!ctl; },
      get ctl() { return ctl; },
      disarm: reset,
      async start(opts) {
        if (armed && !confirming) {
          confirming = true; go.classList.add('is-armed');
          go.textContent = armed(qty.value);
          return;
        }
        reset(); result.textContent = ''; result.className = 'uag-result';
        S.busy = true; go.disabled = true; qty.el.classList.add('is-locked');
        prog.stop.onclick = () => { if (ctl) { ctl.stop = true; prog.stop.disabled = true; } };
        prog.stop.disabled = false;
        ctl = runBatch({ ...opts, onTick: (d, t) => { prog.set(d, t, opts.progressText(d, t)); } });
        prog.set(0, opts.count, opts.progressText(0, opts.count));
        const out = await ctl.promise;
        ctl = null; S.busy = false; prog.hide(); qty.el.classList.remove('is-locked');
        return out;
      },
    };
  }

  /* ------------------------------------------------------------ dialogs */
  function openCraft(g, id) {
    const get = () => findRec(g, id);
    const M = modal();
    const r0 = get();
    const qty = qtyControl({ max: r0.max, onChange: () => paint() });
    const mats = h('div');
    const result = h('div', { class: 'uag-result', role: 'status', 'aria-live': 'polite' });
    const prog = progress();
    const go = h('button', { class: 'uag-btn uag-btn-primary uag-go', type: 'button' });
    const runner = bindRun({ go, qty, prog, result });
    M.onClose(() => { if (runner.ctl) runner.ctl.stop = true; renderBody(); });

    const facts = [['Attack', fmt(r0.atk)], ['Defense', fmt(r0.def)]];
    if (r0.element) facts.push(['Element', r0.element]);
    facts.push(['Owned', ownedOf(r0.name) == null ? '…' : fmtC(ownedOf(r0.name), 100000), r0.name]);
    if (S.inv == null) wantInventory();
    put(M.dlg,
      h('div', { class: 'uag-dlg-head' }, art(r0.img, 'uag-dlg-art'),
        h('div', { class: 'uag-dlg-title' }, h('h3', { text: r0.name }),
          h('div', { class: 'uag-dlg-tags' }, r0.legendary ? pill('Legendary', 'leg') : null),
          r0.desc ? h('p', { class: 'uag-desc', text: r0.desc }) : null)),
      h('dl', { class: 'uag-facts' }, facts.map(([k, v, own]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v, 'data-own': own })))),
      r0.power ? h('p', { class: 'uag-power', text: '⚡ ' + r0.power }) : null,
      h('h4', { class: 'uag-sub', text: 'Uses per craft' }), mats,
      h('h4', { class: 'uag-sub', text: 'How many?' }), qty.el, prog.el, result, h('div', { class: 'uag-actions' }, go),
    );

    function paint() {
      const r = get(); if (!r) return;
      r.max = canMake(r.reqs);
      qty.setMax(r.max);
      mats.replaceChildren(matRows(r.reqs, qty.value));
      go.textContent = r.max < 1 ? 'Not enough materials' : `Craft ${fmt(qty.value)}`;
      go.disabled = S.busy || r.max < 1;
    }
    paint();

    go.addEventListener('click', async () => {
      const n = qty.value;
      const out = await runner.start({
        count: n, delay: CFG.craftDelayMs,
        step: () => craftOnce(g, id),
        progressText: (d, t) => `Crafting ${d} of ${t}…`,
      });
      if (!out) return;
      if (out.done) markStale(String(g));
      const used = out.done;
      result.className = 'uag-result ' + (out.fail ? 'is-bad' : 'is-ok');
      result.textContent = out.fail
        ? `${used ? `Crafted ${fmt(used)} of ${fmt(n)}. ` : ''}${out.fail}`
        : `Crafted ${fmt(used)} × ${get()?.name || r0.name}.`;
      if (used) { bumpOwned(r0.name, used); refreshOwned(); toast(`Crafted ${fmt(used)} × ${r0.name}`); }
      paint(); renderBody();
    });
  }

  function openUpgrade(key) {
    let cur = key;
    const get = () => S.forge && S.forge.items.find((x) => x.key === cur);
    const it0 = get();
    if (!it0) return;
    const M = modal();
    const body = h('div');
    const result = h('div', { class: 'uag-result', role: 'status', 'aria-live': 'polite' });
    const go = h('button', { class: 'uag-btn uag-btn-primary uag-go', type: 'button', text: 'Upgrade' });
    const retry = h('button', { class: 'uag-btn', type: 'button', text: 'Retry forge refresh', hidden: true });
    M.onClose(() => renderBody());
    M.dlg.append(body, result, h('div', { class: 'uag-actions' }, go), retry);

    function paint() {
      const it = get() || it0;
      const goldShort = !!(it.goldNeed && S.goldExact && S.gold < it.goldNeed);
      body.replaceChildren(
        h('div', { class: 'uag-dlg-head' }, art(it.img, 'uag-dlg-art'),
          h('div', { class: 'uag-dlg-title' }, h('h3', { text: it.name }),
            h('div', { class: 'uag-dlg-tags' }, pill(it.badge, it.mythical ? 'myth' : 'leg'), pill('Lv ' + it.level)),
            it.power ? h('p', { class: 'uag-desc', text: '⚡ ' + it.power }) : null)),
        h('dl', { class: 'uag-facts' },
          h('div', {}, h('dt', { text: 'Attack' }), h('dd', { text: fmt(it.atk) })),
          h('div', {}, h('dt', { text: 'Defense' }), h('dd', { text: fmt(it.def) })),
          h('div', {}, h('dt', { text: it.nextTitle ? it.nextTitle.replace(/^Next Level\s*·\s*/i, 'Next: ') : 'Next level' }),
            h('dd', { text: it.deltas.length ? it.deltas.join(' · ') : '—' }))),
        it.canUpgrade
          ? h('div', {}, h('h4', { class: 'uag-sub', text: 'Uses for the next level' }),
            it.mats.length ? matRows(it.mats, 1) : h('p', { class: 'uag-hint', text: 'No additional materials are listed for this upgrade.' }),
            it.goldNeed ? h('div', { class: 'uag-gold' + (goldShort ? ' is-short' : ''), title: `${fmt(it.goldNeed)} gold needed` }, '🪙 ', h('b', { text: fmtC(it.goldNeed, 1000) }), ` gold · you have ${S.goldExact ? fmtC(S.gold, 1000) : 'about ' + fmtC(S.gold, 1000)}`) : null)
          : h('p', { class: 'uag-hint', text: it.hint || 'Max level reached.' }));
      const ready = requirementsMet(it);
      go.textContent = !it.canUpgrade ? 'No next upgrade' : ready ? 'Upgrade' : 'Missing materials';
      go.disabled = S.busy || !ready || !!(S.forge && S.forge.stale);
      retry.hidden = !(S.forge && S.forge.stale);
    }

    async function refreshForge() {
      if (S.busy) return;
      S.busy = true; retry.disabled = true; retry.textContent = 'Refreshing…';
      try {
        await loadForge(true);
        const refreshed = S.forge.items.find((x) => x.key === cur) || S.forge.items.find((x) => x.name === it0.name);
        if (refreshed) cur = refreshed.key;
        result.className = 'uag-result is-ok';
        result.textContent = 'Forge data refreshed. Requirements below are current.';
      } catch (e) {
        result.className = 'uag-result is-bad';
        result.textContent = 'Could not refresh the forge: ' + ((e && e.message) || 'unknown error');
      } finally {
        S.busy = false; retry.disabled = false; retry.textContent = 'Retry forge refresh';
        paint(); renderBody();
      }
    }

    retry.addEventListener('click', refreshForge);
    paint();
    go.addEventListener('click', async () => {
      const before = get() || it0;
      if (S.busy || go.disabled || !before.canUpgrade) return;
      const from = before.level;
      S.busy = true; go.disabled = true; go.textContent = 'Upgrading…';
      result.className = 'uag-result'; result.textContent = '';
      let out;
      try { out = await upgradeOnce(cur); }
      catch (e) { out = { ok: false, msg: (e && e.message) || 'Upgrade failed.' }; }
      S.busy = false;
      if (!M.dlg.isConnected) { renderBody(); return; }
      if (out && out.key) cur = out.key;
      if (!out || !out.ok) {
        result.className = 'uag-result is-bad';
        result.textContent = (out && out.msg) || 'The upgrade failed.';
      } else if (out.refreshError) {
        result.className = 'uag-result is-bad';
        result.textContent = `Upgraded once from Lv ${from}, but the forge could not refresh (${out.refreshError}). Retry the refresh before upgrading again.`;
      } else {
        const after = get();
        result.className = 'uag-result is-ok';
        result.textContent = `Upgraded one level: Lv ${from}${after ? ' → Lv ' + after.level : ''}.` + (out.note ? ' ' + out.note : '');
        toast(`${before.name} upgraded once`);
      }
      paint();
      renderBody();
    });
  }

  function openDecraft(id) {
    const get = () => S.decraft.items.find((x) => x.id === id);
    const it0 = get();
    const M = modal();
    const qty = qtyControl({ max: it0.max, chips: [1, 5, 10, 25, 50, 100], onChange: () => { runner.disarm(); paint(); } });
    const info = h('div');
    const result = h('div', { class: 'uag-result', role: 'status', 'aria-live': 'polite' });
    const prog = progress();
    const go = h('button', { class: 'uag-btn uag-btn-danger uag-go', type: 'button' });
    const runner = bindRun({ go, qty, prog, result, armed: (n) => `Destroy ${fmt(n)} — press again to confirm` });
    let out_returned = null;
    M.onClose(() => renderBody());
    M.dlg.append(info, h('h4', { class: 'uag-sub', text: 'How many to decraft?' }), qty.el, prog.el, result, h('div', { class: 'uag-actions' }, go));

    function paint() {
      const it = get() || it0;
      qty.setMax(it.max);
      info.replaceChildren(
        h('div', { class: 'uag-dlg-head' }, art(it.img, 'uag-dlg-art'),
          h('div', { class: 'uag-dlg-title' }, h('h3', { text: it.name }),
            h('div', { class: 'uag-dlg-tags' }, pill(it.badge, 'leg')),
            h('p', { class: 'uag-desc', text: `You have ${fmt(it.have)}. You always keep ${fmt(it.keep || 1)}${it.keep > 1 ? ' (relics only work as a full set)' : ''}, so you can decraft up to ${fmt(it.max)}. This destroys the items and returns their crafting materials.` }))),
        h('dl', { class: 'uag-facts' },
          h('div', {}, h('dt', { text: 'Attack' }), h('dd', { text: fmt(it.atk) })),
          h('div', {}, h('dt', { text: 'Defense' }), h('dd', { text: fmt(it.def) })),
          h('div', {}, h('dt', { text: 'You keep' }), h('dd', { text: fmt(it.have - qty.value) }))));
      go.textContent = it.max < 1 ? `Need ${fmt((it.keep || 1) + 1)} copies` : `Decraft ${fmt(qty.value)}`;
      go.disabled = S.busy || it.max < 1;
    }
    paint();

    go.addEventListener('click', async () => {
      const n = qty.value;
      const out = await runner.start({
        count: 1, delay: 0,
        step: async () => { const r = await decraftOnce(id, n); if (r.ok) { out_returned = r.returned; } return r; },
        progressText: () => 'Decrafting…',
      });
      if (!out) return;
      result.className = 'uag-result ' + (out.fail ? 'is-bad' : 'is-ok');
      if (out.fail) result.textContent = out.fail;
      else {
        const bag = {}; addReturned(bag, out_returned);
        result.textContent = `Decrafted ${fmt(n)}. ${Object.keys(bag).length ? 'Returned: ' + bagLine(bag) + '.' : ''} ${fmt(get()?.have)} left.`.replace(/\s+/g, ' ');
        toast(`Decrafted ${fmt(n)} × ${it0.name}`);
      }
      paint(); renderBody();
    });
  }

  function openDecraftAll() {
    const items = S.decraft.items.filter((x) => x.max > 0);
    const M = modal('uag-dlg-wide');
    const picked = new Set();
    const list = h('div', { class: 'uag-pick' });
    const summary = h('div', { class: 'uag-hint' });
    const result = h('div', { class: 'uag-result', role: 'status', 'aria-live': 'polite' });
    const prog = progress();
    const go = h('button', { class: 'uag-btn uag-btn-danger uag-go', type: 'button' });
    let armed = false, running = false;
    M.onClose(() => { running = false; ctlStop = true; renderBody(); });
    let ctlStop = false;

    const total = () => items.filter((x) => picked.has(x.id)).reduce((s, x) => s + x.max, 0);
    function paint() {
      armed = false; go.classList.remove('is-armed');
      list.replaceChildren(...items.map((x) => {
        const cb = h('input', { type: 'checkbox', checked: picked.has(x.id), onchange: (e) => { e.target.checked ? picked.add(x.id) : picked.delete(x.id); paint(); } });
        return h('label', { class: 'uag-pick-row' + (picked.has(x.id) ? ' is-on' : '') }, cb, art(x.img, 'uag-mat-art'),
          h('span', { class: 'uag-mat-name', text: x.name }),
          h('span', { class: 'uag-mat-num' }, h('b', { text: '×' + fmtC(x.max) }), h('i', { text: ` keeps ${fmt(x.keep || 1)} of ${fmtC(x.have)}` })));
      }));
      summary.textContent = picked.size ? `${picked.size} item type${picked.size > 1 ? 's' : ''} selected · ${fmt(total())} copies will be destroyed.` : 'Tick what you want to decraft. Nothing is selected yet.';
      go.textContent = picked.size ? `Decraft ${fmt(total())} copies` : 'Select items first';
      go.disabled = running || !picked.size;
    }

    M.dlg.append(
      h('h3', { class: 'uag-ba-title', text: 'Decraft spares' }),
      h('p', { class: 'uag-desc', text: 'Each ticked item is decrafted down to 1 copy (relics keep 10). You get the crafting materials back.' }),
      h('div', { class: 'uag-pick-tools' },
        h('button', { class: 'uag-link', type: 'button', text: 'Select all', onclick: () => { items.forEach((x) => picked.add(x.id)); paint(); } }),
        h('button', { class: 'uag-link', type: 'button', text: 'Clear', onclick: () => { picked.clear(); paint(); } })),
      list, summary, prog.el, result, h('div', { class: 'uag-actions' }, go));
    paint();

    go.addEventListener('click', async () => {
      if (!armed) { armed = true; go.classList.add('is-armed'); go.textContent = `Destroy ${fmt(total())} — press again to confirm`; return; }
      const queue = items.filter((x) => picked.has(x.id));
      const bag = {}; let destroyed = 0, failed = '';
      running = true; ctlStop = false; go.disabled = true; result.textContent = ''; result.className = 'uag-result';
      prog.stop.disabled = false; prog.stop.onclick = () => { ctlStop = true; prog.stop.disabled = true; };
      for (let i = 0; i < queue.length && !ctlStop; i++) {
        const x = queue[i]; const n = x.max;
        prog.set(i, queue.length, `Decrafting ${x.name} (${i + 1} of ${queue.length})…`);
        const r = await decraftOnce(x.id, n);
        if (!r.ok) { failed = `${x.name}: ${r.msg}`; break; }
        destroyed += n; picked.delete(x.id); addReturned(bag, r.returned);
        await sleep(150);
      }
      running = false; prog.hide();
      result.className = 'uag-result ' + (failed ? 'is-bad' : 'is-ok');
      result.textContent = `Decrafted ${fmt(destroyed)} copies. ${Object.keys(bag).length ? 'Returned: ' + bagLine(bag) + '.' : ''} ${failed}`.replace(/\s+/g, ' ').trim();
      if (destroyed) toast(`Decrafted ${fmt(destroyed)} copies`);
      for (let i = items.length - 1; i >= 0; i--) if (items[i].max < 1) items.splice(i, 1);
      paint(); renderBody();
    });
  }

  /* --------------------------------------------------------------- the page */
  let root, panel, tabEls = {};

  const TABS = [
    { id: 'craft', ico: '🔨', label: 'Craft' },
    { id: 'legendary', ico: '✨', label: 'Legendary' },
  ];

  function tabInfo(id) {
    if (id === 'craft') {
      const c = S.craft[S.gate];
      if (!c) return 'Blacksmith recipes';
      return `${c.recipes.filter((r) => r.max > 0).length} of ${c.recipes.length} ready`;
    }
    const bits = [];
    if (S.forge) bits.push(`${S.forge.items.filter((x) => requirementsMet(x)).length} upgradable`);
    if (S.decraft) bits.push(`${S.decraft.items.filter((x) => x.max > 0).length} with spares`);
    return bits.join(' · ') || 'Upgrade and decraft';
  }

  function build() {
    const container = document.querySelector('.container') || document.body;
    const natives = [...container.children].filter((c) => c.matches('.gate-menu, .gate-selection, .recipe-grid, .grid, .note'));
    natives.forEach((c) => c.classList.add('uag-native'));
    let classic = false;
    // The toggle lives OUTSIDE .uag: classic view hides the redesigned panel, so a toggle inside it would vanish and leave no way back.
    const switchbar = h('div', { class: 'uag-switchbar' },
      h('button', { class: 'uag-link', type: 'button', text: 'Show classic view', 'aria-pressed': 'false', onclick: (e) => {
        classic = !classic;
        document.body.classList.toggle('uag-classic', classic);
        natives.forEach((c) => c.classList.toggle('uag-native', !classic));   // the page's own panels go back exactly as the site draws them
        e.currentTarget.textContent = classic ? 'Show new view' : 'Show classic view';
        e.currentTarget.setAttribute('aria-pressed', String(classic));
      } }));
    const tabs = h('div', { class: 'uag-tabs', role: 'tablist' }, TABS.map((t) => {
      const b = h('button', { class: 'uag-tab', type: 'button', role: 'tab', 'data-tab': t.id, onclick: () => selectTab(t.id) },
        h('span', { class: 'uag-tab-ico', text: t.ico }),
        h('span', { class: 'uag-tab-main' }, h('b', { text: t.label }), h('small', { class: 'uag-tab-sub' })));
      tabEls[t.id] = b; return b;
    }));
    panel = h('div', { class: 'uag-panel' });
    root = h('section', { class: 'uag', 'data-tab': S.tab }, tabs, panel);
    const anchor = container.querySelector('.topbar');
    if (anchor) anchor.after(switchbar, root); else container.prepend(switchbar, root);
  }

  function routeUrl() {
    if (S.tab === 'craft') return '/' + URL_CRAFT + '?gate=' + encodeURIComponent(S.gate || liveGate());
    return '/' + (S.mode === 'decraft' ? URL_DECRAFT : URL_FORGE);
  }

  function syncAddress() {
    const next = routeUrl();
    const current = location.pathname + location.search;
    if (current !== next) {
      try { history.pushState({ uicArtisans: true, tab: S.tab, mode: S.mode, gate: S.gate }, '', next); }
      catch (_) { /* The panel still works if the host blocks History API writes. */ }
    }
    window.dispatchEvent(new Event('uic:routechange'));
  }

  function applyAddress() {
    const path = location.pathname.toLowerCase();
    const q = new URLSearchParams(location.search);
    if (path.endsWith('/blacksmith.php')) {
      S.tab = 'craft';
      const gate = q.get('gate');
      if (gate) { S.gate = gate; prefs.gate = gate; }
    } else if (path.endsWith('/legendary_decraft.php')) {
      S.tab = 'legendary'; S.mode = 'decraft';
    } else if (path.endsWith('/legendary_forge.php')) {
      S.tab = 'legendary'; S.mode = 'upgrade';
    } else return;
    prefs.tab = S.tab; prefs.mode = S.mode; savePrefs();
    S.query = '';
    renderBody();
    window.dispatchEvent(new Event('uic:routechange'));
  }

  function selectTab(id) {
    if (id !== 'craft' && id !== 'legendary') return;
    S.tab = id; prefs.tab = id; savePrefs();
    S.query = '';
    syncAddress();
    renderBody();
  }

  const loading = (msg) => h('div', { class: 'uag-empty' }, msg);

  async function renderBody() {
    if (!root) return;
    root.dataset.tab = S.tab;
    for (const t of TABS) {
      tabEls[t.id].setAttribute('aria-selected', String(t.id === S.tab));
      tabEls[t.id].querySelector('.uag-tab-sub').textContent = tabInfo(t.id);
    }
    const mine = ++renderBody.n;
    try {
      if (S.tab === 'craft') {
        const c = S.craft[S.gate];
        if (!c || c.stale) panel.replaceChildren(loading('Loading recipes…'));
        await loadGate(S.gate);
        if (mine !== renderBody.n) return;
        paintCraft();
      } else if (S.mode === 'upgrade') {
        if (!S.forge || S.forge.stale) panel.replaceChildren(loading('Loading the Legendary Forge…'));
        await loadForge();
        if (mine !== renderBody.n) return;
        paintUpgrade();
      } else {
        if (!S.decraft || S.decraft.stale) panel.replaceChildren(loading('Loading decraftable items…'));
        await loadDecraft();
        if (mine !== renderBody.n) return;
        paintDecraft();
      }
    } catch (e) {
      if (mine !== renderBody.n) return;
      panel.replaceChildren(h('div', { class: 'uag-empty' }, h('p', { text: (e && e.message) || 'Could not load this list.' }),
        h('button', { class: 'uag-btn', type: 'button', text: 'Try again', onclick: () => {
          if (S.tab === 'craft') delete S.craft[S.gate]; else if (S.mode === 'upgrade') S.forge = null; else S.decraft = null;
          renderBody();
        } })));
    }
    for (const t of TABS) tabEls[t.id].querySelector('.uag-tab-sub').textContent = tabInfo(t.id);
  }
  renderBody.n = 0;

  function toolbar({ sorts, readyLabel, extra }) {
    const search = h('input', { class: 'uag-search', type: 'search', placeholder: 'Search…', value: S.query, 'aria-label': 'Search' });
    let typing = 0; search.addEventListener('input', () => { S.query = search.value; clearTimeout(typing); typing = setTimeout(() => paintList(), 140); });
    const sort = h('select', { class: 'uag-select', 'aria-label': 'Sort' }, sorts.map(([v, l]) => h('option', { value: v, text: l, selected: getSort() === v })));
    sort.addEventListener('change', () => { prefs.sort[viewKey()] = sort.value; savePrefs(); paintList(); });
    const cb = h('input', { type: 'checkbox', checked: getOnly() });
    cb.addEventListener('change', () => { prefs.only[viewKey()] = cb.checked; savePrefs(); paintList(); });
    return h('div', { class: 'uag-toolbar' }, search, sort, h('label', { class: 'uag-check' }, cb, readyLabel), h('span', { class: 'uag-grow' }), extra);
  }

  let paintList = () => {};

  function shell(...kids) {
    panel.replaceChildren(...kids);
  }

  function tile({ item, img, pillText, pillKind, name, lines, foot, disabled, onClick, bad, action }) {
    return h('article', { class: 'uag-tile' + (disabled ? ' is-off' : '') + (bad ? ' is-poor' : ''), tabindex: '0', role: 'button', 'aria-label': name + ' details', onclick: (e) => { if (e.target.closest('.uag-card-action')) return; onClick && onClick(); }, onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onClick && onClick(); } } },
      h('span', { class: 'uag-art' }, img ? h('img', { src: img, alt: '', loading: 'lazy', decoding: 'async' }) : null,
        pillText ? h('span', { class: 'uag-pill uag-pill-' + (pillKind || 'leg') + ' uag-pill-abs', text: pillText }) : null),
      h('span', { class: 'uag-name', text: name }),
      h('span', { class: 'uag-lines' }, lines),
      foot,
      action || null);
  }

  /* Big lists (a gate can hold well over a hundred recipes, each with several images) are drawn in slices, so the page stays
     responsive while it fills in; a newer draw cancels an older one that is still running. */
  const later = (fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 250 }) : setTimeout(fn, 16));
  let fillToken = 0;
  function fillGrid(grid, list, mk, emptyText) {
    const token = ++fillToken;
    if (!list.length) { grid.replaceChildren(h('div', { class: 'uag-empty', text: emptyText })); return; }
    const FIRST = 30, STEP = 40;
    const first = document.createDocumentFragment();
    list.slice(0, FIRST).forEach((x) => first.append(mk(x)));
    grid.replaceChildren(first);
    let i = FIRST;
    const more = () => {
      if (token !== fillToken || !grid.isConnected) return;
      const frag = document.createDocumentFragment();
      list.slice(i, i + STEP).forEach((x) => frag.append(mk(x)));
      grid.append(frag); i += STEP;
      if (i < list.length) later(more);
    };
    if (i < list.length) later(more);
  }

  function sortBy(list, mode, getters) {
    const out = list.slice();
    const g = getters[mode];
    if (g) out.sort(g);
    return out;
  }

  /* ----- craft view */
  function paintCraft() {
    const c = S.craft[S.gate]; if (!c) return;
    const gateBar = h('div', { class: 'uag-gates', role: 'group', 'aria-label': 'Recipe gate' }, S.gates.map((g) =>
      h('button', { class: 'uag-gate', type: 'button', 'aria-pressed': String(g.gate === S.gate), onclick: () => { S.gate = g.gate; prefs.gate = g.gate; savePrefs(); S.query = ''; syncAddress(); renderBody(); } },
        g.label, g.count != null ? h('small', { text: String(g.count) }) : null)));
    const grid = h('div', { class: 'uag-grid' });
    const tb = toolbar({
      sorts: [['default', 'Page order'], ['ready', 'Most craftable'], ['name', 'Name']],
      readyLabel: 'Only what I can craft',
    });
    shell(gateBar, tb, grid, h('p', { class: 'uag-hint', text: 'Search also matches material names, so you can find everything a material is used in.' }));
    paintList = () => {
      const q = S.query.trim().toLowerCase();
      let list = c.recipes.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.reqs.some((m) => m.name.toLowerCase().includes(q))) && (!getOnly() || r.max > 0));
      list = sortBy(list, getSort(), { ready: (a, b) => b.max - a.max, name: (a, b) => a.name.localeCompare(b.name) });
      fillGrid(grid, list, (r) => tile({
        img: r.img, pillText: r.legendary ? 'Legendary' : '', name: r.name,
        lines: [`🔪 ${fmtC(r.atk)} · 🛡️ ${fmtC(r.def)}`],
        bad: r.max < 1, disabled: r.max < 1,
        foot: h('span', { class: 'uag-stock' },
          h('span', { class: 'uag-minimats' }, r.reqs.map((m) => h('span', { class: 'uag-mini' + (m.have < m.need ? ' is-short' : ''), title: `${m.name}: ${fmt(m.have)} / ${fmt(m.need)}` }, art(m.img, 'uag-mini-art'), h('b', { text: fmtC(m.need, 100000) })))),
          h('span', { class: 'uag-counts' },
            h('span', { class: 'uag-count uag-count-can' + (r.max < 1 ? ' is-zero' : ''), title: r.max > 0 ? `You have the materials for ${fmt(r.max)} more` : 'Not enough materials' }, '🔨 ', h('b', { text: '×' + fmtC(r.max, 100000) }), ' craftable'),
            h('span', { class: 'uag-count uag-count-own', title: 'How many you already own (from your inventory)' }, '🎒 ', h('b', { 'data-own': r.name, text: ownedOf(r.name) == null ? '…' : fmtC(ownedOf(r.name), 100000) }), ' owned'))),
        onClick: () => openCraft(S.gate, r.id),
      }), 'No recipes match.');
    };
    paintList();
    wantInventory();
  }

  /* ----- upgrade view */
  function segmented() {
    return h('div', { class: 'uag-seg', role: 'group', 'aria-label': 'Legendary section' },
      [['upgrade', 'Upgrade'], ['decraft', 'Decraft']].map(([id, label]) =>
        h('button', { class: 'uag-segbtn', type: 'button', 'aria-pressed': String(S.mode === id), text: label,
          onclick: () => { S.mode = id; prefs.mode = id; savePrefs(); S.query = ''; syncAddress(); renderBody(); } })));
  }

  function paintUpgrade() {
    const f = S.forge;
    const grid = h('div', { class: 'uag-grid' });
    const goldChip = h('span', { class: 'uag-goldchip', title: S.goldExact ? '' : 'Read from the top bar, so it may be rounded' }, '🪙 ', h('b', { title: fmt(S.gold), text: (S.goldExact ? '' : '≈ ') + fmtC(S.gold, 1000) }));
    const tb = toolbar({
      sorts: [['default', 'Page order'], ['ready', 'Upgradable first'], ['level', 'Highest level'], ['name', 'Name']],
      readyLabel: 'Only upgradable now', extra: goldChip,
    });
    shell(segmented(), tb, grid);
    paintList = () => {
      const q = S.query.trim().toLowerCase();
      let list = f.items.filter((x) => (!q || x.name.toLowerCase().includes(q)) && (!getOnly() || requirementsMet(x)));
      list = sortBy(list, getSort(), {
        ready: (a, b) => Number(requirementsMet(b)) - Number(requirementsMet(a)),
        level: (a, b) => b.level - a.level,
        name: (a, b) => a.name.localeCompare(b.name),
      });
      fillGrid(grid, list, (x) => {
        const ready = requirementsMet(x);
        return tile({
          img: x.img, pillText: x.badge, pillKind: x.mythical ? 'myth' : 'leg', name: x.name,
          lines: [`Lv ${x.level} · 🔪 ${fmtC(x.atk)} · 🛡️ ${fmtC(x.def)}`],
          bad: !ready, disabled: !x.canUpgrade,
          foot: h('span', { class: 'uag-stock' },
            x.canUpgrade && x.deltas.length ? h('span', { class: 'uag-deltas', text: x.deltas.join(' · ') }) : null,
            x.canUpgrade && (x.mats.some((m) => m.need > 0) || x.goldNeed > 0)
              ? h('span', { class: 'uag-minimats' },
                x.mats.filter((m) => m.need > 0).map((m) => h('span', { class: 'uag-mini' + (m.have < m.need ? ' is-short' : ''), title: `${m.name}: ${fmt(m.have)} / ${fmt(m.need)}` }, art(m.img, 'uag-mini-art'), h('b', { text: fmtC(m.need) }))),
                x.goldNeed ? h('span', { class: 'uag-mini uag-mini-gold' + (S.goldExact && S.gold < x.goldNeed ? ' is-short' : ''), title: `Gold: ${fmt(S.gold)} / ${fmt(x.goldNeed)}` }, '🪙 ', h('b', { text: fmtC(x.goldNeed, 1000) })) : null)
              : null,
            null),
          action: h('button', { class: 'uag-card-action', type: 'button', text: 'Upgrade', disabled: !ready || S.busy, onclick: async (e) => {
            e.stopPropagation(); if (S.busy || !requirementsMet(x)) return; S.busy = true;
            const before = x.level; let out;
            try { out = await upgradeOnce(x.key); } catch (err) { out = { ok: false, msg: err.message || 'Upgrade failed.' }; }
            S.busy = false;
            if (out && out.ok && !out.refreshError) { toast(`${x.name} upgraded${S.forge.items.find((a) => a.key === x.key) ? '' : ''}`); }
            else toast((out && (out.msg || out.refreshError)) || 'Upgrade failed. Refresh the Forge before trying again.', false);
            renderBody();
          } }),
          onClick: () => openUpgrade(x.key),
        });
      }, 'No items match.');
    };
    paintList();
  }

  /* ----- decraft view */
  function paintDecraft() {
    const d = S.decraft;
    const grid = h('div', { class: 'uag-grid' });
    const spares = d.items.filter((x) => x.max > 0).length;
    const bulk = h('button', { class: 'uag-btn', type: 'button', text: 'Decraft spares…', disabled: !spares, onclick: () => openDecraftAll() });
    const tb = toolbar({
      sorts: [['default', 'Page order'], ['ready', 'Most spares'], ['name', 'Name']],
      readyLabel: 'Only with spares', extra: bulk,
    });
    shell(segmented(), tb, grid);
    paintList = () => {
      const q = S.query.trim().toLowerCase();
      let list = d.items.filter((x) => (!q || x.name.toLowerCase().includes(q)) && (!getOnly() || x.max > 0));
      list = sortBy(list, getSort(), { ready: (a, b) => b.max - a.max, name: (a, b) => a.name.localeCompare(b.name) });
      fillGrid(grid, list, (x) => tile({
        img: x.img, pillText: x.badge, name: x.name,
        lines: [`🔪 ${fmtC(x.atk)} · 🛡️ ${fmtC(x.def)}`],
        bad: x.max < 1, disabled: x.max < 1,
        foot: h('span', { class: 'uag-stock' }, h('span', { class: 'uag-stock-txt', title: x.keep > 1 ? `Always keeps ${x.keep}: relics only work as a set of ${x.keep}.` : `${fmt(x.have)} owned`, text: x.max > 0 ? `${fmtC(x.have)} owned · ${fmtC(x.max)} spare` : `${fmtC(x.have)} owned · need ${fmt(x.keep + 1)} to decraft` })),
        onClick: () => openDecraft(x.id),
      }), 'No items match.');
    };
    paintList();
  }

  /* ------------------------------------------------------------------- CSS */
  const CSS = `
.uag{--acc:#FF9F43;--ink:#2a1500;margin:16px 0;color:#E0E0E0}
.uag[data-tab="legendary"],.uag-dlg{--acc:#FFD369;--ink:#241a00}
.uag *,.uag-dlg *{box-sizing:border-box}
.uag-native{display:none!important}
body.uag-classic .uag{display:none!important}
body.uag-lock{overflow:hidden}
.uag-switchbar{display:flex;justify-content:flex-end;margin:8px 0 0}
.uag-link{background:none;border:0;color:#9aa0b8;font:inherit;font-size:12px;cursor:pointer;padding:4px 2px;text-decoration:underline}
.uag-link:hover{color:#EDEFF6}
.uag-tabs{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.uag-tab{--t:#FF9F43;appearance:none;font:inherit;color:#B9BBD1;cursor:pointer;text-align:left;display:flex;align-items:center;gap:12px;padding:12px 16px;background:#171923;border:1px solid #232437;border-radius:12px;transition:border-color .15s,background .15s,color .15s}
.uag-tab[data-tab="legendary"]{--t:#FFD369}
.uag-tab:hover{background:#1c1e2b;color:#EDEFF6}
.uag-tab[aria-selected="true"]{color:#F1F2FA;border-color:var(--t);background:linear-gradient(180deg,color-mix(in srgb,var(--t) 13%,#1A1B25),#1A1B25)}
.uag-tab-ico{font-size:24px;line-height:1}
.uag-tab-main{display:flex;flex-direction:column;min-width:0}
.uag-tab-main b{font-size:15px}
.uag-tab-main small{font-size:12px;color:#9aa0b8}
.uag-panel{background:#1A1B25;border:1px solid #232437;border-radius:12px;padding:14px;margin-top:10px;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.uag-gates,.uag-seg{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.uag-gate,.uag-segbtn{appearance:none;font:inherit;font-size:13px;font-weight:600;color:#B9BBD1;background:#171923;border:1px solid #2B2D44;border-radius:999px;padding:7px 14px;cursor:pointer;display:inline-flex;align-items:center;gap:8px}
.uag-gate small{font-size:11px;color:#8d93ad;font-weight:500}
.uag-gate:hover,.uag-segbtn:hover{color:#EDEFF6;background:#1c1e2b}
.uag-gate[aria-pressed="true"],.uag-segbtn[aria-pressed="true"]{color:var(--ink);background:var(--acc);border-color:var(--acc)}
.uag-gate[aria-pressed="true"] small{color:var(--ink);opacity:.75}
.uag-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:14px}
.uag-grow{flex:1}
.uag-search,.uag-select{font:inherit;font-size:13px;color:#EDEFF6;background:#12131A;border:1px solid #2B2D44;border-radius:8px;padding:8px 10px;min-width:0}
.uag-search{width:200px}
.uag-search:focus,.uag-select:focus,.uag-qty-input:focus{outline:2px solid var(--acc);outline-offset:1px}
.uag-check{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#B9BBD1;cursor:pointer;user-select:none}
.uag-check input,.uag-pick-row input{accent-color:var(--acc)}
.uag-goldchip{font-size:13px;color:#B9BBD1}
.uag-goldchip b{color:#FFD369;font-variant-numeric:tabular-nums}
.uag-btn{appearance:none;font:inherit;font-size:13px;font-weight:600;color:#EDEFF6;background:#2A2B3A;border:1px solid #2B2D44;border-radius:8px;padding:9px 14px;cursor:pointer;transition:background .15s,transform .1s}
.uag-btn:hover:not(:disabled){background:#34364A}
.uag-btn:active:not(:disabled){transform:translateY(1px)}
.uag-btn:disabled{opacity:.5;cursor:not-allowed}
.uag-btn-primary{background:var(--acc);border-color:var(--acc);color:var(--ink)}
.uag-btn-primary:hover:not(:disabled){background:var(--acc);filter:brightness(1.08)}
.uag-btn-danger{background:#3a1f26;border-color:#6b2f3b;color:#ffb3bf}
.uag-btn-danger:hover:not(:disabled){background:#4a2630}
.uag-btn-danger.is-armed{background:#c0394f;border-color:#c0394f;color:#fff}
.uag-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:12px}
.uag-empty{grid-column:1/-1;padding:28px 0;text-align:center;color:#9aa0b8}
.uag-empty p{margin:0 0 10px}
.uag-hint{margin:14px 0 0;font-size:12px;color:#7f869f}
.uag-tile{content-visibility:auto;contain-intrinsic-size:auto 250px;appearance:none;font:inherit;color:inherit;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:7px;padding:9px;background:#171923;border:1px solid #2B2D44;border-radius:12px;min-width:0;transition:border-color .15s,transform .12s,background .15s}
.uag-tile:hover{border-color:var(--acc);background:#1b1d29;transform:translateY(-2px)}
.uag-tile:active{transform:translateY(0)}
.uag-tile:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.uag-tile.is-off{border-style:dashed}
.uag-tile.is-off .uag-art img{filter:grayscale(.7);opacity:.6}
.uag-tile.is-off .uag-name{color:#8d93ad}
.uag-art{position:relative;display:block;aspect-ratio:1;border-radius:9px;overflow:hidden;background:#20212E}
.uag-art img{width:100%;height:100%;object-fit:cover;display:block}
.uag-pill{font-size:10.5px;font-weight:700;line-height:1;padding:4px 7px;border-radius:999px;background:rgba(18,19,26,.82);border:1px solid #3a3d5a;color:#cfd4ff;display:inline-block}
.uag-pill-abs{position:absolute;top:6px;left:6px}
.uag-pill-leg{border-color:#7a6320;color:#ffe08a}
.uag-pill-myth{border-color:#426fd1;color:#a9c4ff}
.uag-name{font-weight:600;font-size:13.5px;color:#F1F2FA;line-height:1.25;min-height:2.5em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.uag-lines{font-size:12.5px;color:#B9BBD1;font-variant-numeric:tabular-nums}
.uag-stock{display:flex;flex-direction:column;gap:6px;margin-top:auto}
.uag-stock-txt{font-size:10.5px;color:#9aa0b8}.uag-card-action{appearance:none;width:100%;border:1px solid var(--acc);background:var(--acc);color:var(--ink);font:700 12px 'Segoe UI',Arial,sans-serif;border-radius:8px;padding:7px 9px;cursor:pointer}.uag-card-action:hover:not(:disabled){filter:brightness(1.08)}.uag-card-action:disabled{opacity:.45;cursor:not-allowed}
.uag-tile:not(.is-poor) .uag-stock-txt{color:var(--acc)}
.uag-deltas{font-size:11.5px;color:#9fd5b0;line-height:1.3}
.uag-minimats{display:flex;flex-wrap:wrap;gap:4px}
.uag-counts{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}
.uag-count{display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:1;padding:5px 7px;border-radius:7px;background:#12131A;border:1px solid #2B2D44;color:#9aa0b8;white-space:nowrap}
.uag-count b{font-variant-numeric:tabular-nums;color:#F1F2FA;font-weight:700}
.uag-count-can{color:var(--acc);border-color:color-mix(in srgb,var(--acc) 40%,#2B2D44)}
.uag-count-can b{color:var(--acc)}
.uag-count-can.is-zero{color:#7f869f;border-color:#2B2D44}
.uag-count-can.is-zero b{color:#7f869f}
.uag-mini{display:inline-flex;align-items:center;gap:3px;background:#12131A;border:1px solid #2B2D44;border-radius:6px;padding:2px 5px 2px 2px;font-size:11px;color:#9fd5b0}
.uag-mini.is-short{color:#f08a8a;border-color:#5a2f37}
.uag-mini-art,.uag-mat-art{display:block;width:22px;height:22px;border-radius:5px;overflow:hidden;background:#20212E;flex-shrink:0}
.uag-mini-gold{color:#ffd369;border-color:#66522a;padding:3px 6px}
.uag-mini-art img,.uag-mat-art img{width:100%;height:100%;object-fit:cover;display:block}
.uag-mat-art{width:30px;height:30px}
/* dialog */
.uag-backdrop{position:fixed;inset:0;z-index:10100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.68)}
.uag-dlg{position:relative;width:min(460px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:#1A1B25;color:#E0E0E0;border:1px solid #2B2D44;border-radius:14px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,.55);font-family:'Segoe UI',Arial,sans-serif}
.uag-dlg-wide{width:min(580px,100%)}
.uag-x{position:absolute;top:8px;right:10px;background:none;border:0;color:#9aa0b8;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px}
.uag-x:hover{color:#fff}
.uag-dlg-head{display:flex;gap:14px;margin-right:18px}
.uag-dlg-art{display:block;width:92px;height:92px;flex-shrink:0;border-radius:10px;overflow:hidden;background:#20212E}
.uag-dlg-art img{width:100%;height:100%;object-fit:cover;display:block}
.uag-dlg-title{min-width:0}
.uag-dlg-title h3,.uag-ba-title{margin:0 0 6px;font-size:18px;color:#F1F2FA}
.uag-dlg-tags{display:flex;gap:6px;margin-bottom:6px}
.uag-dlg-tags:empty{display:none}
.uag-desc{margin:0;font-size:13px;line-height:1.45;color:#B9BBD1;max-height:8em;overflow:auto}
.uag-power{margin:10px 0 0;font-size:12.5px;line-height:1.4;color:#cbd1ff}
.uag-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:8px;margin:16px 0 10px}
.uag-facts div{background:#171923;border:1px solid #2B2D44;border-radius:9px;padding:8px 10px;min-width:0}
.uag-facts dt{font-size:11.5px;color:#9aa0b8;margin-bottom:2px}
.uag-facts dd{margin:0;font-size:13px;font-weight:600;color:#F1F2FA;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.uag-sub{margin:14px 0 8px;font-size:13px;font-weight:600;color:#B9BBD1}
.uag-mats{display:flex;flex-direction:column;gap:6px}
.uag-mat,.uag-pick-row{display:flex;align-items:center;gap:10px;background:#171923;border:1px solid #2B2D44;border-radius:9px;padding:6px 10px 6px 6px}
.uag-mat-name{flex:1;min-width:0;font-size:13px;color:#E0E0E0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.uag-mat-num{font-size:12.5px;color:#9aa0b8;font-variant-numeric:tabular-nums;white-space:nowrap}
.uag-mat-num b{color:#9fd5b0}
.uag-mat.is-short{border-color:#5a2f37}
.uag-mat.is-short .uag-mat-num b,.uag-mat.is-short .uag-mat-num i{color:#f08a8a}
.uag-gold{margin-top:8px;font-size:13px;color:#B9BBD1}
.uag-gold b{color:#FFD369;font-variant-numeric:tabular-nums}
.uag-gold.is-short b{color:#f08a8a}
.uag-qty-row{display:flex;flex-direction:column;gap:10px}
.uag-qty-row.is-locked{opacity:.55;pointer-events:none}
.uag-qty{display:inline-flex;align-self:flex-start;align-items:center;background:#12131A;border:1px solid #2B2D44;border-radius:10px;padding:3px}
.uag-step{width:36px;height:36px;border-radius:8px;border:0;background:#232433;color:#EDEFF6;font-size:18px;font-weight:700;cursor:pointer}
.uag-step:hover:not(:disabled){background:#2e3047}
.uag-step:disabled{opacity:.4;cursor:not-allowed}
.uag-qty-input{width:84px;text-align:center;font:inherit;font-size:15px;font-weight:600;color:#F1F2FA;background:transparent;border:0;-moz-appearance:textfield;font-variant-numeric:tabular-nums}
.uag-qty-input::-webkit-outer-spin-button,.uag-qty-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.uag-chips{display:flex;flex-wrap:wrap;gap:6px}
.uag-chip{appearance:none;font:inherit;font-size:12px;font-weight:600;color:#B9BBD1;background:#171923;border:1px solid #2B2D44;border-radius:999px;padding:5px 11px;cursor:pointer}
.uag-chip:hover:not(:disabled){color:#fff;border-color:var(--acc)}
.uag-chip-max{color:var(--acc);border-color:color-mix(in srgb,var(--acc) 45%,#2B2D44)}
.uag-chip:disabled{opacity:.4;cursor:not-allowed}
.uag-prog{display:flex;align-items:center;gap:10px;margin-top:14px}
.uag-prog[hidden]{display:none}
.uag-bar{flex:0 0 90px;height:6px;border-radius:999px;background:#2a2b3a;overflow:hidden}
.uag-bar i{display:block;height:100%;width:0;background:var(--acc);border-radius:999px;transition:width .15s}
.uag-prog-txt{flex:1;font-size:12.5px;color:#B9BBD1;min-width:0}
.uag-result{margin-top:12px;font-size:13px;line-height:1.45;color:#B9BBD1}
.uag-result:empty{display:none}
.uag-result.is-ok{color:#9fd5b0}
.uag-result.is-bad{color:#f4a3ae}
.uag-actions{display:flex;margin-top:16px}
.uag-go{flex:1;padding:12px 14px;font-size:14px}
.uag-pick{display:flex;flex-direction:column;gap:6px;max-height:min(46dvh,380px);overflow:auto;margin-top:8px}
.uag-pick-row{cursor:pointer}
.uag-pick-row.is-on{border-color:#6b2f3b;background:#201820}
.uag-pick-tools{display:flex;gap:14px;margin-top:10px}
.uag-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:10200;background:#1A1B25;color:#EDEFF6;border:1px solid #2B2D44;border-radius:10px;padding:10px 16px;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.uag-toast.is-bad{border-color:#6b2f3b;color:#ffb3bf}
@media (max-width:560px){
  .uag-tabs{grid-template-columns:1fr 1fr;gap:8px}.uag-tab{padding:10px 12px}
  .uag-search{width:100%;flex:1 1 100%}
  .uag-grid{grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
  .uag-backdrop{align-items:flex-end;padding:0}
  .uag-dlg{width:100%;max-height:92dvh;border-radius:16px 16px 0 0}
  .uag-facts{grid-template-columns:1fr 1fr}
}
@media (prefers-reduced-motion:reduce){.uag *,.uag-dlg *{transition:none!important}}
`;

  /* ------------------------------------------------------------------ start */
  function start() {
    if (!document.body) return false;
    if (!document.querySelector('.container')) return false;
    document.head.append(h('style', { id: 'uag-css', text: CSS }));

    // The page opened by the user is authoritative. Preferences only restore the last
    // selected tab on non-canonical entry points; they never hijack these three URLs.
    if (PATH === 'blacksmith') { S.tab = 'craft'; S.mode = 'upgrade'; }
    else if (PATH === 'legendary_decraft') { S.tab = 'legendary'; S.mode = 'decraft'; }
    else if (PATH === 'legendary_forge') { S.tab = 'legendary'; S.mode = 'upgrade'; }
    else { S.tab = prefs.tab === 'legendary' ? 'legendary' : 'craft'; S.mode = prefs.mode === 'decraft' ? 'decraft' : 'upgrade'; }
    if (!['upgrade', 'decraft'].includes(S.mode)) S.mode = 'upgrade';

    if (PATH === 'blacksmith') {
      const pg = parseGates(document);
      if (pg.gates.length) S.gates = pg.gates;
      // A ?gate= in the address wins. Otherwise reopen the gate you used last, if it still exists.
      const urlGate = /[?&]gate=(\d+)/.exec(location.search);
      const want = urlGate ? urlGate[1] : (S.gates.some((g) => g.gate === prefs.gate) ? prefs.gate : '');
      S.gate = want || pg.active || S.gates[0].gate;
      if (S.gate === pg.active) S.craft[S.gate] = { recipes: parseCraft(document), stale: false };
    } else {
      S.gate = prefs.gate || S.gates[0].gate;
    }
    initGold();
    if (PATH === 'legendary_forge') applyForge(document);
    if (PATH === 'legendary_decraft') S.decraft = { items: parseDecraft(document), stale: false };

    build();
    renderBody();
    window.addEventListener('popstate', applyAddress);
    // Fill in the other tab's counts quietly once the page is idle.
    setTimeout(() => {
      Promise.allSettled([loadForge(), loadDecraft()]).then(() => { if (!S.busy) for (const t of TABS) tabEls[t.id].querySelector('.uag-tab-sub').textContent = tabInfo(t.id); });
    }, 800);
    return true;
  }

  function boot() {
    let done = false;
    const tryStart = () => {
      if (done) return;
      try { done = start(); } catch (err) { console.error('[Artisans Guild] failed to start:', err); done = true; }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryStart, { once: true });
    else tryStart();
    if (!done) {
      const mo = new MutationObserver(() => { tryStart(); if (done) mo.disconnect(); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => mo.disconnect(), 15000);
    }
  }
  boot();
})();

/* ====================================================================== BLACK-MERCHANT ====================================================================== */
(function blackMerchant() {
  'use strict';

  if (!/\/black_merchant\.php/i.test(location.pathname)) return;
  if (window.__uicBlackMerchant) return;
  if (!VS.on('black-merchant')) return;

  /* ---------------------------------------------------------------- config */
  const CFG = { prefsKey: 'uic_blackmerchant_prefs', maxPerBuy: 100000 };

  /* --------------------------------------------------------------- helpers */
  const NF = new Intl.NumberFormat();
  const fmt = (n) => NF.format(Math.max(0, Math.floor(Number(n) || 0)));
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const num = (s) => parseInt(String(s ?? '').replace(/[^\d-]/g, ''), 10) || 0;
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const fixText = (s) => String(s || '')
    .replace(/â€™/g, '’').replace(/â€˜/g, '‘').replace(/â€œ/g, '“').replace(/â€\u009d/g, '”')
    .replace(/â€“/g, '–').replace(/â€”/g, '—').replace(/â€¦/g, '…').replace(/Â/g, '');
  const txt = (el) => fixText(norm(el && el.textContent));

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }

  const prefs = (() => {
    const d = { store: '', sort: 'default', hideSold: false };
    try { return Object.assign(d, JSON.parse(localStorage.getItem(CFG.prefsKey) || '{}')); } catch (_) { return d; }
  })();
  const savePrefs = () => { try { localStorage.setItem(CFG.prefsKey, JSON.stringify(prefs)); } catch (_) {} };

  function toast(msg, ok = true) {
    try { if (typeof Core !== 'undefined' && Core.ui && Core.ui.toast) { Core.ui.toast(msg, ok, 3500); return; } } catch (_) {}
    const t = h('div', { class: 'ubm-toast' + (ok ? '' : ' is-bad'), role: 'status', text: msg });
    document.body.append(t); setTimeout(() => t.remove(), 3500);
  }

  /* ----------------------------------------------------------------- state */
  const S = { stores: [], active: '', query: '', busy: false };
  const DBG = { last: null };
  window.__uicBlackMerchant = { S, get last() { return DBG.last; } };

  /* --------------------------------------------------------------- parsing */
  function parseStores(root) {
    return [...root.querySelectorAll('.storePanel')].map((panel, si) => {
      const cur = panel.getAttribute('data-currency-item') || '';
      const box = panel.querySelector('.currencyBox');
      const store = {
        id: panel.getAttribute('data-store') || String(si),
        name: txt(panel.querySelector('.storeName')).replace(/^[^\p{L}\p{N}]+/u, '') || 'Store ' + (si + 1),
        desc: txt(panel.querySelector('.storeDesc')),
        cur,
        curName: txt(box && box.querySelector('span[style*="800"]')) || 'Currency',
        curImg: box?.querySelector('.curImg')?.getAttribute('src') || '',
        balance: num(panel.querySelector('.curBal')?.textContent),
        offers: [],
      };
      store.offers = [...panel.querySelectorAll('.offerCard')].map((c, oi) => {
        const max = num(c.getAttribute('data-max'));
        const lim = /(\d+)\s*\/\s*(\d+)/.exec(txt(c.querySelector('.limitText')));
        const bought = num(c.getAttribute('data-bought'));
        return {
          id: c.getAttribute('data-offer'),
          name: txt(c.querySelector('.name')) || 'Offer ' + (oi + 1),
          img: c.querySelector('.img')?.getAttribute('src') || '',
          price: num(c.getAttribute('data-price')),
          cur: c.getAttribute('data-currency') || cur,
          max,
          // "3 / 5 left for you" is what the server last said; fall back to max - bought; max 0 means no limit
          left: max <= 0 ? Infinity : lim ? num(lim[1]) : Math.max(0, max - bought),
          order: oi,
        };
      });
      return store;
    });
  }

  const canBuy = (st, o) => Math.min(o.left, o.price > 0 ? Math.floor(st.balance / o.price) : o.left, CFG.maxPerBuy);
  const limited = (o) => Number.isFinite(o.left);

  /* ------------------------------------------------------------------- buy */
  async function buy(st, o, qty) {
    let res, text, j = null;
    try {
      res = await fetch('black_buy.php', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ bmitem: o.id, qty: String(qty) }),
      });
      text = await res.text();
      DBG.last = { status: res.status, url: res.url, body: text.slice(0, 1500) };
      try { j = JSON.parse(text); } catch (_) {}
    } catch (_) {
      return { ok: false, msg: 'Network error. Nothing was bought.' };
    }
    if (!j) return { ok: false, msg: `Unexpected reply from the server (status ${res.status}).` };
    if (j.status !== 'success') return { ok: false, msg: j.message || 'Purchase failed.' };

    // Currency balance: use the server's number, otherwise subtract the cost. Every store sharing this currency follows.
    const newBal = j.new_balance && j.new_balance.count != null ? Number(j.new_balance.count) : null;
    for (const s of S.stores) if (s.cur === o.cur) s.balance = newBal != null && Number.isFinite(newBal) ? newBal : Math.max(0, s.balance - o.price * qty);
    // What is left for you
    if (j.left_for_you != null && Number.isFinite(parseInt(j.left_for_you, 10))) o.left = parseInt(j.left_for_you, 10);
    else if (limited(o)) o.left = Math.max(0, o.left - qty);
    return { ok: true, msg: j.message || 'Purchased.' };
  }

  /* ------------------------------------------------------------ UI pieces */
  function modal() {
    const back = h('div', { class: 'ubm-backdrop' });
    const dlg = h('div', { class: 'ubm-dlg', role: 'dialog', 'aria-modal': 'true' });
    const x = h('button', { class: 'ubm-x', type: 'button', 'aria-label': 'Close', text: '×' });
    dlg.append(x); back.append(dlg);
    let closing = null;
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    function close() {
      if (!back.isConnected) return;
      back.remove(); document.body.classList.remove('ubm-lock'); document.removeEventListener('keydown', key, true);
      if (closing) closing();
    }
    x.addEventListener('click', close);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', key, true);
    document.body.classList.add('ubm-lock'); document.body.append(back);
    return { dlg, close, onClose: (fn) => { closing = fn; } };
  }

  function qtyControl({ max, onChange, chips = [1, 5, 10, 25, 50, 100] }) {
    const api = { max: Math.max(0, max), value: 1 };
    const input = h('input', { class: 'ubm-qty-input', type: 'number', inputmode: 'numeric', min: '1', 'aria-label': 'Quantity' });
    const minus = h('button', { class: 'ubm-step', type: 'button', 'aria-label': 'One less', text: '−' });
    const plus = h('button', { class: 'ubm-step', type: 'button', 'aria-label': 'One more', text: '+' });
    const chipRow = h('div', { class: 'ubm-chips' });
    const set = (n, silent) => {
      api.value = clamp(Math.floor(Number(n) || 1), 1, Math.max(1, api.max));
      input.value = String(api.value);
      minus.disabled = api.value <= 1 || api.max < 1; plus.disabled = api.value >= api.max; input.disabled = api.max < 1;
      if (!silent && onChange) onChange(api.value);
    };
    const drawChips = () => chipRow.replaceChildren(
      ...chips.filter((c) => c < api.max).map((c) => h('button', { class: 'ubm-chip', type: 'button', text: String(c), onclick: () => set(c) })),
      h('button', { class: 'ubm-chip ubm-chip-max', type: 'button', text: api.max > 0 ? `Max ${fmt(api.max)}` : 'Max', disabled: api.max < 1, onclick: () => set(api.max) }));
    minus.addEventListener('click', () => set(api.value - 1));
    plus.addEventListener('click', () => set(api.value + 1));
    input.addEventListener('input', () => { if (input.value !== '') set(input.value); });
    input.addEventListener('blur', () => set(input.value));
    api.setMax = (m) => { api.max = Math.max(0, m); input.max = String(api.max); drawChips(); set(api.value, true); };
    api.el = h('div', { class: 'ubm-qty-row' }, h('div', { class: 'ubm-qty' }, minus, input, plus), chipRow);
    api.setMax(max); set(1, true);
    return api;
  }

  const art = (src, cls) => h('span', { class: cls || 'ubm-art' }, src ? h('img', { src, alt: '', loading: 'lazy' }) : null);

  function openBuy(storeId, offerId) {
    const getStore = () => S.stores.find((s) => s.id === storeId);
    const getOffer = () => getStore()?.offers.find((o) => o.id === offerId);
    const st0 = getStore(), o0 = getOffer();
    const M = modal();
    const qty = qtyControl({ max: canBuy(st0, o0), onChange: () => paint() });
    const info = h('div');
    const result = h('div', { class: 'ubm-result', role: 'status', 'aria-live': 'polite' });
    const go = h('button', { class: 'ubm-btn ubm-btn-primary ubm-go', type: 'button' });
    M.onClose(() => renderBody());
    M.dlg.append(info, h('h4', { class: 'ubm-sub', text: 'How many?' }), qty.el, result, h('div', { class: 'ubm-actions' }, go));

    function paint() {
      const st = getStore(), o = getOffer(); if (!st || !o) return;
      const max = canBuy(st, o);
      qty.setMax(max);
      const total = o.price * qty.value;
      info.replaceChildren(
        h('div', { class: 'ubm-dlg-head' }, art(o.img, 'ubm-dlg-art'),
          h('div', { class: 'ubm-dlg-title' }, h('h3', { text: o.name }),
            h('div', { class: 'ubm-dlg-tags' }, h('span', { class: 'ubm-pill', text: st.name })),
            h('p', { class: 'ubm-desc', text: limited(o) ? `${fmt(o.left)} of ${fmt(o.max)} left for you.` : 'No purchase limit.' }))),
        h('dl', { class: 'ubm-facts' },
          h('div', {}, h('dt', { text: 'Price each' }), h('dd', {}, art(st.curImg, 'ubm-cur'), fmt(o.price))),
          h('div', {}, h('dt', { text: `You have` }), h('dd', { text: fmt(st.balance) })),
          h('div', {}, h('dt', { text: 'After buying' }), h('dd', { class: total > st.balance ? 'is-bad' : '', text: fmt(Math.max(0, st.balance - total)) }))),
        h('p', { class: 'ubm-total' }, 'Total: ', h('b', { text: fmt(total) }), ` ${st.curName}`));
      go.textContent = max < 1 ? (limited(o) && o.left < 1 ? 'Sold out' : `Not enough ${st.curName}`) : `Buy ${fmt(qty.value)}`;
      go.disabled = S.busy || max < 1;
    }
    paint();

    go.addEventListener('click', async () => {
      const st = getStore(), o = getOffer(), n = qty.value;
      S.busy = true; go.disabled = true; go.textContent = 'Buying…'; qty.el.classList.add('is-locked');
      const r = await buy(st, o, n);
      S.busy = false; qty.el.classList.remove('is-locked');
      result.className = 'ubm-result ' + (r.ok ? 'is-ok' : 'is-bad');
      result.textContent = r.ok ? `${r.msg} (${fmt(n)} × ${o.name})` : r.msg;
      if (r.ok) toast(`Bought ${fmt(n)} × ${o.name}`);
      paint(); renderBody();
    });
  }

  /* --------------------------------------------------------------- the page */
  let root, tabsEl, panel;

  function build() {
    const container = document.querySelector('.container') || document.body;
    // Avoid :scope selectors here: the game's classic panels must also be found in JSDOM.
    const nativePanels = Array.from(container.children || []).filter((p) => p.classList && p.classList.contains('storePanel'));
    nativePanels.forEach((p) => p.classList.add('ubm-native'));
    let classic = false;
    const switchbar = h('div', { class: 'ubm-switchbar' },
      h('button', { class: 'ubm-link', type: 'button', text: 'Show classic view', 'aria-pressed': 'false', onclick: (e) => {
        classic = !classic;
        document.body.classList.toggle('ubm-classic', classic);
        nativePanels.forEach((p) => p.classList.toggle('ubm-native', !classic));
        e.currentTarget.textContent = classic ? 'Show new view' : 'Show classic view';
        e.currentTarget.setAttribute('aria-pressed', String(classic));
      } }));
    tabsEl = h('div', { class: 'ubm-tabs', role: 'tablist' });
    panel = h('div', { class: 'ubm-panel' });
    // Keep the view toggle OUTSIDE .ubm: classic mode hides the redesigned panel,
    // so a toggle nested inside it would disappear and leave no way back.
    root = h('section', { class: 'ubm', 'aria-label': 'Black Merchant' }, tabsEl, panel);
    const anchor = container.querySelector('.topbar');
    if (anchor) anchor.after(switchbar, root); else container.prepend(switchbar, root);
  }

  const storeStock = (st) => st.offers.filter((o) => canBuy(st, o) > 0).length;

  function renderTabs() {
    tabsEl.style.setProperty('--n', String(Math.max(1, S.stores.length)));
    tabsEl.replaceChildren(...S.stores.map((st) =>
      h('button', { class: 'ubm-tab', type: 'button', role: 'tab', 'aria-selected': String(st.id === S.active), onclick: () => { S.active = st.id; prefs.store = st.id; savePrefs(); S.query = ''; renderBody(); } },
        art(st.curImg, 'ubm-tab-ico'),
        h('span', { class: 'ubm-tab-main' }, h('b', { text: st.name }), h('small', { text: `${storeStock(st)} of ${st.offers.length} you can buy now` })),
        h('span', { class: 'ubm-tab-bal', title: st.curName, text: fmt(st.balance) }))));
  }

  function renderBody() {
    if (!root) return;
    renderTabs();
    const st = S.stores.find((s) => s.id === S.active);
    if (!st) { panel.replaceChildren(h('div', { class: 'ubm-empty', text: 'No stores found on this page.' })); return; }

    const search = h('input', { class: 'ubm-search', type: 'search', placeholder: 'Search…', value: S.query, 'aria-label': 'Search' });
    search.addEventListener('input', () => { S.query = search.value; paintList(); });
    const sort = h('select', { class: 'ubm-select', 'aria-label': 'Sort' }, [['default', 'Page order'], ['price', 'Price, low to high'], ['name', 'Name'], ['afford', 'Affordable first']]
      .map(([v, l]) => h('option', { value: v, text: l, selected: prefs.sort === v })));
    sort.addEventListener('change', () => { prefs.sort = sort.value; savePrefs(); paintList(); });
    const cb = h('input', { type: 'checkbox', checked: prefs.hideSold });
    cb.addEventListener('change', () => { prefs.hideSold = cb.checked; savePrefs(); paintList(); });
    const grid = h('div', { class: 'ubm-grid' });
    panel.replaceChildren(
      st.desc ? h('p', { class: 'ubm-store-desc', text: st.desc }) : null,
      h('div', { class: 'ubm-toolbar' }, search, sort, h('label', { class: 'ubm-check' }, cb, 'Hide sold out')),
      grid);

    function paintList() {
      const q = S.query.trim().toLowerCase();
      let list = st.offers.filter((o) => (!q || o.name.toLowerCase().includes(q)) && !(prefs.hideSold && limited(o) && o.left < 1));
      const sorters = {
        price: (a, b) => a.price - b.price || a.order - b.order,
        name: (a, b) => a.name.localeCompare(b.name),
        afford: (a, b) => (canBuy(st, b) > 0) - (canBuy(st, a) > 0) || a.order - b.order,
      };
      list = list.slice().sort(sorters[prefs.sort] || ((a, b) => a.order - b.order));
      // Sold-out items always sink to the end, whatever the sort.
      list.sort((a, b) => (limited(a) && a.left < 1) - (limited(b) && b.left < 1));
      grid.replaceChildren(...(list.length ? list.map((o) => {
        const sold = limited(o) && o.left < 1, can = canBuy(st, o) > 0;
        return h('button', { class: 'ubm-tile' + (sold ? ' is-sold' : '') + (!can && !sold ? ' is-poor' : ''), type: 'button', onclick: () => openBuy(st.id, o.id) },
          h('span', { class: 'ubm-art' }, o.img ? h('img', { src: o.img, alt: '', loading: 'lazy' }) : null, sold ? h('span', { class: 'ubm-sold', text: 'Sold out' }) : null),
          h('span', { class: 'ubm-name', text: o.name }),
          h('span', { class: 'ubm-price' }, art(st.curImg, 'ubm-cur'), h('b', { text: fmt(o.price) })),
          h('span', { class: 'ubm-stock' },
            limited(o) ? h('span', { class: 'ubm-bar' }, h('i', { style: `width:${o.max > 0 ? clamp((o.left / o.max) * 100, 0, 100) : 0}%` })) : null,
            h('span', { class: 'ubm-stock-txt', text: limited(o) ? `${fmt(o.left)} / ${fmt(o.max)} left` : 'No limit' })));
      }) : [h('div', { class: 'ubm-empty', text: 'Nothing matches.' })]));
    }
    paintList();
  }

  /* ------------------------------------------------------------------- CSS */
  const CSS = `
.ubm,.ubm-dlg{--acc:#9b8cff;--ink:#12102a}
.ubm{margin:16px 0;color:#E0E0E0}
.ubm *,.ubm-dlg *{box-sizing:border-box}
.ubm-native{display:none!important}
body.ubm-classic .ubm-native{display:block!important}
body.ubm-classic .ubm{display:none!important}
body.ubm-lock{overflow:hidden}
.ubm-switchbar{display:flex;justify-content:flex-end;margin:-4px 0 -8px}
.ubm-link{background:none;border:0;color:#9aa0b8;font:inherit;font-size:12px;cursor:pointer;padding:4px 2px;text-decoration:underline}
.ubm-link:hover{color:#EDEFF6}
.ubm-tabs{display:grid;grid-template-columns:repeat(var(--n,2),minmax(0,1fr));gap:10px}
.ubm-tab{appearance:none;font:inherit;color:#B9BBD1;cursor:pointer;text-align:left;display:flex;align-items:center;gap:12px;padding:12px 16px;background:#171923;border:1px solid #232437;border-radius:12px;min-width:0;transition:border-color .15s,background .15s,color .15s}
.ubm-tab:hover{background:#1c1e2b;color:#EDEFF6}
.ubm-tab[aria-selected="true"]{color:#F1F2FA;border-color:var(--acc);background:linear-gradient(180deg,color-mix(in srgb,var(--acc) 14%,#1A1B25),#1A1B25)}
.ubm-tab-ico{display:block;width:34px;height:34px;flex-shrink:0;border-radius:9px;overflow:hidden;background:#20212E}
.ubm-tab-ico img{width:100%;height:100%;object-fit:cover;display:block}
.ubm-tab-main{display:flex;flex-direction:column;min-width:0;flex:1}
.ubm-tab-main b{font-size:15px}
.ubm-tab-main small{font-size:12px;color:#9aa0b8}
.ubm-tab-bal{font-weight:700;font-size:15px;color:var(--acc);font-variant-numeric:tabular-nums}
.ubm-panel{background:#1A1B25;border:1px solid #232437;border-radius:12px;padding:14px;margin-top:10px;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.ubm-store-desc{margin:0 0 12px;font-size:13px;line-height:1.45;color:#9aa0b8;max-width:72ch}
.ubm-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:14px}
.ubm-search,.ubm-select{font:inherit;font-size:13px;color:#EDEFF6;background:#12131A;border:1px solid #2B2D44;border-radius:8px;padding:8px 10px;min-width:0}
.ubm-search{width:200px}
.ubm-search:focus,.ubm-select:focus,.ubm-qty-input:focus{outline:2px solid var(--acc);outline-offset:1px}
.ubm-check{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#B9BBD1;cursor:pointer;user-select:none}
.ubm-check input{accent-color:var(--acc)}
.ubm-btn{appearance:none;font:inherit;font-size:13px;font-weight:600;color:#EDEFF6;background:#2A2B3A;border:1px solid #2B2D44;border-radius:8px;padding:9px 14px;cursor:pointer;transition:background .15s,transform .1s}
.ubm-btn:hover:not(:disabled){background:#34364A}
.ubm-btn:disabled{opacity:.5;cursor:not-allowed}
.ubm-btn-primary{background:var(--acc);border-color:var(--acc);color:var(--ink)}
.ubm-btn-primary:hover:not(:disabled){background:var(--acc);filter:brightness(1.08)}
.ubm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:12px}
.ubm-empty{grid-column:1/-1;padding:28px 0;text-align:center;color:#9aa0b8}
.ubm-tile{appearance:none;font:inherit;color:inherit;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:7px;padding:9px;background:#171923;border:1px solid #2B2D44;border-radius:12px;min-width:0;transition:border-color .15s,transform .12s,background .15s}
.ubm-tile:hover{border-color:var(--acc);background:#1b1d29;transform:translateY(-2px)}
.ubm-tile:active{transform:translateY(0)}
.ubm-tile:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.ubm-art{position:relative;display:block;aspect-ratio:1;border-radius:9px;overflow:hidden;background:#20212E}
.ubm-art img{width:100%;height:100%;object-fit:cover;display:block}
.ubm-sold{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(12,13,19,.62);font-weight:700;font-size:13px;color:#d6d9ee}
.ubm-tile.is-sold .ubm-art img{filter:grayscale(.85);opacity:.55}
.ubm-tile.is-sold .ubm-name,.ubm-tile.is-sold .ubm-price{color:#7f869f}
.ubm-tile.is-sold{border-style:dashed}
.ubm-name{font-weight:600;font-size:13.5px;color:#F1F2FA;line-height:1.25;min-height:2.5em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ubm-price{display:flex;align-items:center;gap:6px;font-size:14px}
.ubm-price b{color:var(--acc);font-variant-numeric:tabular-nums}
.ubm-tile.is-poor .ubm-price b{color:#f08a8a}
.ubm-cur{display:inline-block;vertical-align:middle;width:18px;height:18px;border-radius:5px;overflow:hidden;background:#20212E;margin-right:6px;flex-shrink:0}
.ubm-price .ubm-cur{margin-right:0}
.ubm-cur img{width:100%;height:100%;object-fit:cover;display:block}
.ubm-stock{display:flex;flex-direction:column;gap:4px;margin-top:auto}
.ubm-bar{display:block;height:5px;border-radius:999px;background:#2a2b3a;overflow:hidden}
.ubm-bar i{display:block;height:100%;background:var(--acc);border-radius:999px}
.ubm-stock-txt{font-size:11.5px;color:#9aa0b8}
.ubm-backdrop{position:fixed;inset:0;z-index:10100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.68)}
.ubm-dlg{position:relative;width:min(440px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:#1A1B25;color:#E0E0E0;border:1px solid #2B2D44;border-radius:14px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,.55);font-family:'Segoe UI',Arial,sans-serif}
.ubm-x{position:absolute;top:8px;right:10px;background:none;border:0;color:#9aa0b8;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px}
.ubm-x:hover{color:#fff}
.ubm-dlg-head{display:flex;gap:14px;margin-right:18px}
.ubm-dlg-art{display:block;width:92px;height:92px;flex-shrink:0;border-radius:10px;overflow:hidden;background:#20212E}
.ubm-dlg-art img{width:100%;height:100%;object-fit:cover;display:block}
.ubm-dlg-title{min-width:0}
.ubm-dlg-title h3{margin:0 0 6px;font-size:18px;color:#F1F2FA}
.ubm-dlg-tags{display:flex;gap:6px;margin-bottom:6px}
.ubm-pill{font-size:10.5px;font-weight:700;line-height:1;padding:4px 7px;border-radius:999px;background:rgba(18,19,26,.82);border:1px solid #4a4580;color:#cfc9ff}
.ubm-desc{margin:0;font-size:13px;line-height:1.45;color:#B9BBD1}
.ubm-facts{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:16px 0 10px}
.ubm-facts div{background:#171923;border:1px solid #2B2D44;border-radius:9px;padding:8px 10px;min-width:0}
.ubm-facts dt{font-size:11.5px;color:#9aa0b8;margin-bottom:2px}
.ubm-facts dd{margin:0;font-size:13px;font-weight:600;color:#F1F2FA;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;display:flex;align-items:center}
.ubm-facts dd.is-bad{color:#f08a8a}
.ubm-total{margin:6px 0 0;font-size:13px;color:#B9BBD1}
.ubm-total b{color:var(--acc);font-variant-numeric:tabular-nums}
.ubm-sub{margin:14px 0 8px;font-size:13px;font-weight:600;color:#B9BBD1}
.ubm-qty-row{display:flex;flex-direction:column;gap:10px}
.ubm-qty-row.is-locked{opacity:.55;pointer-events:none}
.ubm-qty{display:inline-flex;align-self:flex-start;align-items:center;background:#12131A;border:1px solid #2B2D44;border-radius:10px;padding:3px}
.ubm-step{width:36px;height:36px;border-radius:8px;border:0;background:#232433;color:#EDEFF6;font-size:18px;font-weight:700;cursor:pointer}
.ubm-step:hover:not(:disabled){background:#2e3047}
.ubm-step:disabled{opacity:.4;cursor:not-allowed}
.ubm-qty-input{width:84px;text-align:center;font:inherit;font-size:15px;font-weight:600;color:#F1F2FA;background:transparent;border:0;-moz-appearance:textfield;font-variant-numeric:tabular-nums}
.ubm-qty-input::-webkit-outer-spin-button,.ubm-qty-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.ubm-chips{display:flex;flex-wrap:wrap;gap:6px}
.ubm-chip{appearance:none;font:inherit;font-size:12px;font-weight:600;color:#B9BBD1;background:#171923;border:1px solid #2B2D44;border-radius:999px;padding:5px 11px;cursor:pointer}
.ubm-chip:hover:not(:disabled){color:#fff;border-color:var(--acc)}
.ubm-chip-max{color:var(--acc);border-color:color-mix(in srgb,var(--acc) 45%,#2B2D44)}
.ubm-chip:disabled{opacity:.4;cursor:not-allowed}
.ubm-result{margin-top:12px;font-size:13px;line-height:1.45;color:#B9BBD1}
.ubm-result:empty{display:none}
.ubm-result.is-ok{color:#9fd5b0}
.ubm-result.is-bad{color:#f4a3ae}
.ubm-actions{display:flex;margin-top:16px}
.ubm-go{flex:1;padding:12px 14px;font-size:14px}
.ubm-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:10200;background:#1A1B25;color:#EDEFF6;border:1px solid #2B2D44;border-radius:10px;padding:10px 16px;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.ubm-toast.is-bad{border-color:#6b2f3b;color:#ffb3bf}
@media (max-width:560px){
  .ubm-tabs{grid-template-columns:1fr}
  .ubm-search{width:100%;flex:1 1 100%}
  .ubm-grid{grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
  .ubm-backdrop{align-items:flex-end;padding:0}
  .ubm-dlg{width:100%;max-height:92dvh;border-radius:16px 16px 0 0}
}
@media (prefers-reduced-motion:reduce){.ubm *,.ubm-dlg *{transition:none!important}}
`;

  /* ------------------------------------------------------------------ start */
  function start() {
    if (!document.body || !document.querySelector('.container .storePanel')) return false;
    document.head.append(h('style', { id: 'ubm-css', text: CSS }));
    S.stores = parseStores(document);
    S.active = S.stores.some((s) => s.id === prefs.store) ? prefs.store : (S.stores[0] && S.stores[0].id) || '';
    build();
    renderBody();
    return true;
  }

  function boot() {
    let done = false;
    const tryStart = () => {
      if (done) return;
      try { done = start(); } catch (err) { console.error('[Black Merchant] failed to start:', err); done = true; }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryStart, { once: true });
    else tryStart();
    if (!done) {
      const mo = new MutationObserver(() => { tryStart(); if (done) mo.disconnect(); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => mo.disconnect(), 15000);
    }
  }
  boot();
})();

/* ====================================================================== */
VS.finish();
