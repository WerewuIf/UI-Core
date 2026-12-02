/* Crystal Presets — Core addon (migrated from the standalone userscript).
 * Loaded by core.user.js; `Core` is in scope. No @require / header needed.
 * Floating 💎 button + panel; toasts via Core.ui.toast; power_crystals.php reads via Core.net (shared cache).
 */

(function () {
  'use strict';

  /* ---------------------------------------------------------------------
   * WHAT THIS DOES
   *
   * Adds a "Crystal Presets" panel: capture the crystals currently linked
   * to your gear as a named preset, restore one at will, and edit presets
   * in a virtual grid that never touches the server until you save.
   *
   * A few things about the underlying page shape this in:
   *
   * - Crystals are linked to EQUIPMENT SLOTS (Weapon, Helmet, Armor, ... Ring 2, Class Weapon), not to the item that happens to
   *   sit in a slot, so gear can be swapped without touching them. The slot is therefore the identity of a card ("slot:weapon");
   *   the item's icon is only kept for display. (Presets saved by the older icon-based version are matched to a slot the first
   *   time the panel opens, wherever that icon is still sitting.) The slot id the server wants is only visible on an EMPTY
   *   position's onclick="openPickerModal(slotId, position)", so it is read live right when it's needed.
   *
   * - A crystal can't be equipped anywhere while it's still linked
   *   elsewhere, and equip/unequip don't take a slot index (the server
   *   auto-fills whichever slot is open). So restoring a preset is a
   *   two-phase unequip-then-equip: first free every crystal that's in
   *   the wrong place (which also reveals empty-slot buttons — and thus
   *   ids — on any card that was fully filled), then place every crystal
   *   that's missing, re-checking each target card's open-slot id right
   *   before each individual equip call.
   *
   * - Presets live in localStorage, namespaced by the player id pulled
   *   from the sidebar profile link, so they're per-account and persist
   *   across sessions without any server involvement.
   *
   * - Off the crystals page, equipment/crystal state doesn't exist in the
   *   live DOM at all, so every read goes through getContextDoc(), which
   *   lazily fetches and parses power_crystals.php and caches the result
   *   in pcpContextDoc. That cache is kept fresh automatically after any
   *   equip/unequip this script performs, but it can go stale if you
   *   change equipment some other way (e.g. a second tab) — the ⟳
   *   Refresh button in the presets panel forces a re-fetch.
   *
   * This is self-contained — it doesn't require the AJAX helper script,
   * though the two are meant to sit side by side. This one never touches
   * pickCrystal/submitUnequipCrystal/submitUpgradeCrystal; it does its
   * own equip/unequip calls directly.
   * --------------------------------------------------------------------- */

  // Module B (the presets UI: trigger button, modal, capture/restore/edit)
  // now runs on every page of the site. Module A (the live equip/unequip/
  // upgrade/activate AJAX overrides) still only makes sense on
  // power_crystals.php, since that's the only page with those forms and
  // modals — it's gated separately, further down, with onCrystalsPage().

  // Option (Addons panel > Crystal Presets > Options): Capture skips the "which quickset?" screen and uses the one being viewed. Off by default.
  try {
    if (Core.settings && Core.settings.define) Core.settings.define('crystal-presets', { title: 'Crystal Presets', icon: '💎', fields: [
      { key: 'captureViewed', type: 'bool', default: false, label: 'Capture the quickset I am viewing', help: 'Capture saves the quickset you are looking at straight away, instead of asking which one. Off by default.' },
    ] });
  } catch (e) { console.warn('[crystal-presets] options not registered', e); }
  const captureViewedOn = () => { try { return !!(Core.settings && Core.settings.get && Core.settings.get('crystal-presets', 'captureViewed')); } catch (_) { return false; } };

  const CRYSTALS_PATH = '/power_crystals.php';
  const CRYSTALS_URL = new URL(CRYSTALS_PATH, location.origin).href;
  // The page has three quicksets (?build=pve | attack | defense): linking / unlinking in one never changes the other two, so every read and write names its build.
  // On the page itself the build is the one that is open; elsewhere it is PvE unless an older version saved another choice. A preset remembers the build it was captured from; Restore can target any build.
  const BUILD_IDS = ['pve', 'attack', 'defense'];
  const BUILD_LABEL = { pve: 'PvE', attack: 'PvP attack', defense: 'PvP defense' };
  const crystalsUrl = (b) => CRYSTALS_URL + '?build=' + (BUILD_IDS.includes(b) ? b : 'pve');

  function onCrystalsPage() {
    return !!document.querySelector('.equipment-grid');
  }
  function pageBuild() {
    const el = document.querySelector('input[name="crystal_build"]');
    const v = (el && el.value) || new URLSearchParams(location.search).get('build');
    return BUILD_IDS.includes(v) ? v : 'pve';
  }
  const buildPrefKey = () => 'pcBuild_' + Core.player.id();
  function buildPref() { try { const v = localStorage.getItem(buildPrefKey()); return BUILD_IDS.includes(v) ? v : 'pve'; } catch (_) { return 'pve'; } }
  const currentBuild = () => (onCrystalsPage() ? pageBuild() : buildPref());
  const isPageBuild = (b) => onCrystalsPage() && b === pageBuild();

  let pcpPostBusy = false;      // guards an individual preset fetch
  let presetOpBusy = false;     // guards a whole capture/restore operation
  let crystalActionBusy = false; // guards Equip/Unequip/Upgrade buttons (Module 2)

  // When we're not sitting on power_crystals.php, equipment/crystal state
  // has to come from a fetched-and-parsed copy of that page instead of the
  // live DOM. This holds the most recent one (kept fresh after every
  // equip/unequip POST); getContextDoc() populates/refreshes it lazily.
  const pcpDocs = {};   // build -> parsed copy of that build's page (the live document is used for the build that is open)

    // Every crystal form now requires this hidden token.
  let pcpIntent = '';
  function readIntent(root) {
    const el = root && root.querySelector('input[name="crystal_intent"]');
    return el ? el.value : '';
  }
  function setIntent(value) {
    if (!value) return;
    pcpIntent = value;
    // keep the page's own hidden forms (outside .page-wrap) in sync
    document.querySelectorAll('input[name="crystal_intent"]').forEach((i) => { i.value = value; });
  }

  // ---------- small shared utilities ----------

  function notify(msg, ok = true) {
    if (typeof window.showNotification === 'function') {
      window.showNotification(msg, ok ? 'success' : 'error');
      return;
    }
    Core.ui.toast(msg, ok, 3000);
  }

  // ---------- apply progress: ONE toast line + Cancel ----------
  let cancelRun = false;      // set by Cancel while a preset is applying; checked before every request
  let runToastTimer = null;
  let runPresetId = null;
  const requestCancel = () => { cancelRun = true; syncRunButtons(); showRunToast('Cancelling after this step\u2026', true, 0); };
  // The Apply button of the preset being applied turns into a red Cancel until the run ends.
  function syncRunButtons() {
    document.querySelectorAll('#pcpList .pcp-row[data-preset-id]').forEach((row) => {
      const b = row.querySelector('[data-run-btn]');
      if (!b) return;
      const on = presetOpBusy && row.getAttribute('data-preset-id') === runPresetId;
      b.className = 'pcp-btn ' + (on ? 'pcp-btn-cancel' : 'pcp-btn-success');
      b.textContent = on ? (cancelRun ? 'Cancelling\u2026' : '\u2716 Cancel') : '\u25b6 Restore';
      b.disabled = on && cancelRun;
    });
  }

  function runToastEl() {
    let el = document.getElementById('notification') || document.getElementById('pcp-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pcp-toast';
      el.style.cssText = 'position:fixed;top:20px;right:20px;z-index:2147483001;padding:12px 20px;' +
        'border-radius:10px;color:#fff;font:600 15px Arial,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.4);';
      document.body.appendChild(el);
    }
    return el;
  }
  function hideRunToast() {
    clearTimeout(runToastTimer);
    const el = runToastEl();
    el.style.display = 'none'; el.style.whiteSpace = ''; el.style.maxWidth = ''; el.style.cursor = ''; el.onclick = null;
  }
  // holdMs 0 = stay until the next update.
  function showRunToast(msg, ok, holdMs) {
    const el = runToastEl();
    clearTimeout(runToastTimer);
    el.textContent = msg;
    el.style.background = ok ? '#2ecc71' : '#e74c3c';
    el.style.whiteSpace = 'normal'; el.style.maxWidth = '460px'; el.style.cursor = 'pointer'; el.style.display = 'block';
    el.onclick = hideRunToast;
    if (holdMs) runToastTimer = setTimeout(hideRunToast, holdMs);
  }
  let lastSay = null;   // last message shown, so apply() below can report ok / failed to other addons
  const say = (msg, ok = true) => { lastSay = { msg, ok }; showRunToast(msg, ok, ok ? 10000 : 20000); };

  function escapeHtmlLocal(str) {
    return String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  // ---- same "const NAME = <json>;" slicer as the AJAX helper, so this
  //      script's own actions keep availableCrystals/levelUpgradeData/
  //      starUpgradeData in sync too, if that script happens to be
  //      installed alongside this one ----
  function sliceDecl(text, name, nextName) {
    const startRe = new RegExp('const\\s+' + name + '\\s*=\\s*');
    const sm = startRe.exec(text);
    if (!sm) return null;
    const from = sm.index + sm[0].length;
    const rest = text.slice(from);
    const endRe = nextName
      ? new RegExp(';\\s*const\\s+' + nextName)
      : /;\s*let\s+pickerEquipmentId/;
    const em = endRe.exec(rest);
    return em ? rest.slice(0, em.index) : rest;
  }

  function syncCrystalData(doc) {
    const script = Array.from(doc.querySelectorAll('script'))
      .find((s) => s.textContent.includes('const availableCrystals'));
    if (!script) return;
    const text = script.textContent;

    try {
      const raw = sliceDecl(text, 'availableCrystals', 'levelUpgradeData');
      if (raw != null && typeof availableCrystals !== 'undefined') {
        const parsed = JSON.parse(raw.trim());
        availableCrystals.length = 0;
        availableCrystals.push(...parsed);
      }
    } catch (_) { /* best-effort */ }

    try {
      const raw = sliceDecl(text, 'levelUpgradeData', 'starUpgradeData');
      if (raw != null && typeof levelUpgradeData !== 'undefined') {
        const parsed = JSON.parse(raw.trim());
        Object.keys(levelUpgradeData).forEach((k) => delete levelUpgradeData[k]);
        Object.assign(levelUpgradeData, parsed);
      }
    } catch (_) { /* ditto */ }

    try {
      const raw = sliceDecl(text, 'starUpgradeData', null);
      if (raw != null && typeof starUpgradeData !== 'undefined') {
        const parsed = JSON.parse(raw.trim());
        Object.keys(starUpgradeData).forEach((k) => delete starUpgradeData[k]);
        Object.assign(starUpgradeData, parsed);
      }
    } catch (_) { /* ditto */ }
  }

  function applyFreshHtml(html, build) {
    const live = isPageBuild(build || pageBuild());                 // only the build that is open may touch the live page (and its data)
    const doc = new DOMParser().parseFromString(html, 'text/html');
    setIntent(readIntent(doc));   // must happen before replaceWith moves nodes out of doc
    const freshWrap = doc.querySelector('.page-wrap');
    if (!freshWrap) return { ok: false, flash: null, doc: null };

    // Only splice the fresh markup into the live page when we're actually
    // on power_crystals.php. On any other page there's no .page-wrap of
    // ours to replace — we just want the parsed doc for its data. (Note:
    // replaceWith() moves freshWrap out of `doc` and into the live
    // document, so after this branch runs, `doc` itself is used only for
    // syncCrystalData below — reads should go through `document` instead.)
    if (live) {
      const liveWrap = document.querySelector('.page-wrap');
      if (liveWrap) liveWrap.replaceWith(freshWrap);
    }

    if (live || !onCrystalsPage()) syncCrystalData(doc);
    return { ok: true, flash: freshWrap.querySelector('.flash'), doc };
  }

  // ---------- presets fetch helpers ----------

  async function ensureIntent(build) {
    if (pcpIntent) return pcpIntent;
    setIntent(readIntent(await getContextDoc(false, build)));
    return pcpIntent;
  }

  async function postAction(fields, build) {
    build = BUILD_IDS.includes(build) ? build : currentBuild();
    if (pcpPostBusy) return { ok: false, error: 'busy' };
    pcpPostBusy = true;
    try {
      const intent = await ensureIntent(build);
      if (!intent) return { ok: false, error: 'no crystal_intent token found on the page' };

      const body = new URLSearchParams(Object.assign({ crystal_intent: intent, crystal_build: build }, fields));
      const res = await fetch(crystalsUrl(build), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        credentials: 'include',
      });
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      const html = await res.text();
      const result = applyFreshHtml(html, build);
      if (!result.ok) return { ok: false, error: 'bad response' };
      pcpDocs[build] = isPageBuild(build) ? document : result.doc;

      // A rejected action still returns a full page, just with an error flash.
      if (result.flash && result.flash.classList.contains('err')) {
        return { ok: false, error: result.flash.textContent.trim() || 'rejected by server' };
      }
      return { ok: true, flash: result.flash, doc: pcpDocs[build] };
    } catch (err) {
      return { ok: false, error: String(err) };
    } finally {
      pcpPostBusy = false;
    }
  }

  // slot_id = the equipment's id, position_no = which of its four positions (1-4, powered ones are the first ones: the gear powers them from left to right)
  function equipCrystal(crystalId, equipmentInvId, position, build) {
    return postAction({
      action: 'equip_crystal',
      crystal_id: String(crystalId),
      slot_id: String(equipmentInvId),
      position_no: String(position || 1)
    }, build);
  }

  function unequipCrystal(crystalId, build) {
    return postAction({ action: 'unequip_crystal', crystal_id: String(crystalId) }, build);
  }

  // ---------- reading the page ----------

  function getPlayerId() { return Core.player.id(); }

  function findPanelByHeading(root, text) {
    return Array.from(root.querySelectorAll('.panel')).find((p) => {
      const h2 = p.querySelector('.panel-head h2');
      return h2 && h2.textContent.trim().toLowerCase().startsWith(text.toLowerCase());   // ("Equipment" is "Equipment slots" now)
    }) || null;
  }

  // Resolves to the document we should read equipment/crystal state from:
  // the live document when on power_crystals.php, otherwise a fetched and
  // parsed copy of it (cached in pcpContextDoc, refreshed after every
  // equip/unequip action by postAction). Pass forceRefresh to re-fetch.
  async function getContextDoc(forceRefresh = false, build) {
    build = BUILD_IDS.includes(build) ? build : currentBuild();
    if (isPageBuild(build)) return document;
    if (!pcpDocs[build] || forceRefresh) {
      const html = await Core.net.fetchText(crystalsUrl(build), forceRefresh ? { force: true } : {});
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (build === currentBuild()) syncCrystalData(doc);
      setIntent(readIntent(doc));
      pcpDocs[build] = doc;
    }
    return pcpDocs[build];
  }

  // crystal_id -> { name, image }, sourced from the Activated Crystals
  // panel, which lists every activated crystal whether linked or not.
  function scanCrystalCatalog(root) {
    root = root || document;
    const catalog = {};
    const panel = findPanelByHeading(root, 'Activated Crystals');
    if (!panel) return catalog;
    panel.querySelectorAll('.crystal-card').forEach((card) => {
      const imgBtn = card.querySelector('button.crystal-image');
      const upBtn = card.querySelector('[onclick^="openUpgradeModal"]');
      if (!imgBtn || !upBtn) return;
      const idMatch = /openUpgradeModal\('(?:level|star)'\s*,\s*(\d+)\)/.exec(upBtn.getAttribute('onclick') || '');
      if (!idMatch) return;
      const id = idMatch[1];
      const nameMatch = /openInfoFromData\(this,\s*'([^']*)'\)/.exec(imgBtn.getAttribute('onclick') || '');
      const img = imgBtn.querySelector('img');
      const starBadge = imgBtn.querySelector('.star-badge');
      const levelSpan = card.querySelector('.level-line span:first-child');
      const infoHtml = imgBtn.getAttribute('data-info') || '';
      catalog[id] = {
        name: nameMatch ? nameMatch[1] : ('Crystal #' + id),
        image: img ? img.src : '',
        level: levelSpan ? levelSpan.textContent.trim() : '',
        stars: starBadge ? starBadge.textContent.trim() : '',
        infoHtml,
      };
    });
    return catalog;
  }

  // one entry per equipment card: icon key, its four positions (powered = the gear powers it; the first ones), currently
  // linked crystal ids, and (if any position is open) that equipment's id with the open positions.
  function scanEquipmentSnapshot(root) {
    root = root || document;
    const panel = findPanelByHeading(root, 'Equipment');
    if (!panel) return [];
    return Array.from(panel.querySelectorAll('.equipment-card')).map((card) => {
      const artImg = card.querySelector('.art-frame img');
      const icon = artImg ? artImg.src : null;
      const slotBtns = Array.from(card.querySelectorAll('.slot-row .slot-btn'));
      // A card is an equipment SLOT: its heading ("Weapon", "Ring 2", ...) is the stable identity; the item in it is not.
      const info = Array.from(card.children).find((c) => !c.classList.contains('equip-left'));
      let label = ((info && info.querySelector('strong')) || {}).textContent || '';
      if (!label.trim()) {
        const al = slotBtns.map((b) => b.getAttribute('aria-label') || '').find((a) => / position \d/i.test(a));
        if (al) label = al.replace(/ position \d.*$/i, '');
      }
      label = label.trim();
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const key = slug ? 'slot:' + slug : icon;   // (no heading at all: fall back to the icon, as before)
      const crystalIds = [], crystals = [], openSlots = [];
      let emptyEquipmentInvId = null;
      slotBtns.forEach((btn, i) => {
        const onclick = btn.getAttribute('onclick') || '';
        const um = /openConfirmUnequip\((\d+)\)/.exec(onclick);
        if (um) {
          crystalIds.push(um[1]);
          const im = btn.querySelector('img');
          const am = /position \d+:\s*(.+?),\s*(?:powered|dormant)\s*$/i.exec(btn.getAttribute('aria-label') || '');
          crystals.push({ id: um[1], pos: i + 1, image: im ? im.src : '', name: (im && (im.alt || im.title)) || (am ? am[1] : ''), powered: !btn.classList.contains('standby') });
        } else if (!btn.classList.contains('filled')) {
          const m = /openPickerModal\((\d+)(?:\s*,\s*(\d+))?\)/.exec(onclick);
          if (m) {
            if (emptyEquipmentInvId == null) emptyEquipmentInvId = m[1];
            openSlots.push({ pos: m[2] ? parseInt(m[2], 10) : i + 1, powered: !btn.classList.contains('standby') });
          }
        }
      });
      const poweredCount = slotBtns.filter((b) => !b.classList.contains('standby')).length;
      return { key, icon, label, slotCount: slotBtns.length, poweredCount: poweredCount || slotBtns.length, crystalIds, crystals, equipmentInvId: emptyEquipmentInvId, openSlots };
    }).filter((e) => e.key);
  }
  const slotLabelOf = (item) => item.label || (String(item.key).indexOf('slot:') === 0
    ? String(item.key).slice(5).replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Equipment');
  const itemIcon = (item, snap) => {
    const e = (snap || []).find((x) => x.key === item.key);
    return (e && e.icon) || item.icon || (String(item.key).indexOf('slot:') === 0 ? '' : item.key);
  };
  // the open position a crystal should go to: a powered one first (the leftmost), else any open one
  const pickOpenSlot = (eq) => (eq && eq.openSlots && (eq.openSlots.find((o) => o.powered) || eq.openSlots[0])) || null;

  // ---------- what a preset says, set against what is on the page ----------
  // A preset item is one equipment SLOT: { key:'slot:ring', crystalIds:[...in position order], positions:[1,2,...] }.
  // `positions` (written by Capture) says which of the slot's four positions each crystal sits in. Presets made before that, or
  // edited by hand in the editor, don't have it: their crystals fill the slot left to right in the saved order.
  function resolvePreset(preset, snap) {
    const bySlot = {};
    snap.forEach((e) => { bySlot[e.key] = e; });
    const wants = [], seen = new Set();   // in preset order (an array on purpose: crystal ids are numbers, and object keys would be re-sorted)
    let unresolved = 0;
    (preset.items || []).forEach((item) => {
      if (!item.crystalIds || !item.crystalIds.length) return;
      const card = bySlot[item.key];
      if (!card) { unresolved++; return; }
      const exact = Array.isArray(item.positions) && item.positions.length === item.crystalIds.length;
      item.crystalIds.forEach((id, i) => {
        id = String(id);
        if (seen.has(id)) return;   // a crystal can only be in one place in a quickset
        seen.add(id);
        wants.push({ id, key: item.key, label: card.label, pos: exact ? (parseInt(item.positions[i], 10) || 0) : 0 });   // pos 0 = first free position
      });
    });
    return { wants, unresolved };
  }
  // What has to change to get from the snapshot to the wanted layout: unlink everything that is in the way, then link what is missing.
  function planRestore(wants, snap) {
    const at = {};   // crystal id -> where it sits now
    snap.forEach((e) => e.crystals.forEach((c) => { at[c.id] = { key: e.key, pos: c.pos }; }));
    const right = (w) => !!at[w.id] && at[w.id].key === w.key && (!w.pos || at[w.id].pos === w.pos);
    const wanted = {};
    wants.forEach((w) => { wanted[w.id] = w; });
    const unequip = Object.keys(at).filter((id) => !wanted[id] || !right(wanted[id]));
    const equip = wants.filter((w) => !right(w));
    return { unequip, equip };
  }
  // The preset items for a snapshot: every slot that holds crystals, each crystal with the position it sits in.
  const snapToItems = (snap) => snap.filter((e) => e.crystals.length).map((e) => ({
    key: e.key, icon: e.icon, label: e.label,
    crystalIds: e.crystals.map((c) => c.id), positions: e.crystals.map((c) => c.pos),
  }));

  // ---------- storage ----------

  const STORAGE_KEY = 'pcPresets_' + getPlayerId();

  function loadPresets() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); }
    catch (_) { return []; }
  }

  function savePresets(list) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch (_) { /* ignore */ }
  }

  function makePresetId() {
    return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ---------- capture / restore ----------

  async function captureCurrent(build) {
    build = BUILD_IDS.includes(build) ? build : currentBuild();
    const name = prompt('Name this preset (captured from ' + BUILD_LABEL[build] + '):', 'Preset ' + (loadPresets().length + 1));
    if (name == null) return;
    let snap;
    try {
      snap = scanEquipmentSnapshot(await getContextDoc(true, build));
    } catch (err) {
      notify('Could not reach power_crystals.php to read current equipment.', false);
      return;
    }
    const items = snapToItems(snap);
    if (!items.length) {
      notify('Nothing is currently linked in ' + BUILD_LABEL[build] + ' — nothing to capture.', false);
      return;
    }
    const preset = { id: makePresetId(), name: name.trim() || 'Untitled preset', build, items, updatedAt: Date.now() };
    const list = loadPresets();
    list.push(preset);
    savePresets(list);
    renderPresetList();
    notify('Saved preset "' + preset.name + '".', true);
  }

  // Restoring makes ONE quickset match the preset. It is a plan first and changes second, so a preset that can't be read can never
  // leave a quickset empty:
  //   - a preset that resolves to nothing changes nothing;
  //   - a preset that is only partly readable asks first (and an API call, which can't ask, refuses).
  // Restore never writes to the saved presets: it only changes the quickset.
  // opts: { target: 'pve'|'attack'|'defense', silent: API call (never asks, refuses on doubt), confirmed: the user already picked the quickset }
  async function restorePreset(preset, opts) {
    opts = opts || {};
    if (presetOpBusy) { if (runPresetId === preset.id) requestCancel(); else say('Please wait for the current action to finish.', false); return; }
    // Where it goes: the quickset asked for (restore prompt / API `target`), else the one the preset was captured from.
    // (presets saved before the quicksets existed are PvE)
    const build = BUILD_IDS.includes(opts.target) ? opts.target : (BUILD_IDS.includes(preset.build) ? preset.build : 'pve');
    const where = BUILD_LABEL[build];
    if (!opts.silent && !opts.confirmed && !confirm('Restore preset "' + preset.name + '" to ' + where + '? This re-equips crystals there to match the saved layout.')) return;

    presetOpBusy = true; cancelRun = false; runPresetId = preset.id; syncRunButtons();

    try {
      // ---- read, always fresh: this is about to change things
      let snap, catalog;
      try {
        const doc = await getContextDoc(true, build);
        snap = scanEquipmentSnapshot(doc);
        catalog = scanCrystalCatalog(doc);
      } catch (err) {
        say('Could not reach power_crystals.php to read current equipment (' + where + '). Nothing changed.', false);
        return;
      }

      // ---- plan
      const resolved = resolvePreset(preset, snap);
      const known = Object.keys(catalog).length > 0;                       // (if the crystal list couldn't be read, don't second-guess)
      const wants = known ? resolved.wants.filter((w) => catalog[w.id]) : resolved.wants;
      const missing = resolved.wants.length - wants.length;
      const hasCrystals = (preset.items || []).some((i) => i.crystalIds && i.crystalIds.length);
      const refuse = (why) => { say('Nothing changed: ' + why, false); };

      if (hasCrystals && !wants.length) { refuse('none of this preset\u2019s ' + (resolved.unresolved ? 'slots could be matched to a slot on this page' : 'crystals exist any more') + '.'); return; }
      const doubts = [];
      if (resolved.unresolved) doubts.push(resolved.unresolved + ' saved slot(s) can\u2019t be matched to a slot on this page');
      if (missing) doubts.push(missing + ' saved crystal(s) no longer exist');
      if (doubts.length) {
        const text = doubts.join(' and ') + '.';
        if (opts.silent) { refuse(text); return; }
        if (!confirm(text + '\n\nRestore the rest to ' + where + ' anyway? Those are skipped, and crystals that are not in this preset get unlinked.')) { say('Cancelled \u2014 nothing changed.', true); return; }
      }
      if (!hasCrystals) {
        if (opts.silent) { refuse('this preset has no crystals.'); return; }
        if (!confirm('This preset has no crystals, so restoring it unlinks every crystal in ' + where + '. Continue?')) { say('Cancelled \u2014 nothing changed.', true); return; }
      }

      const plan = planRestore(wants, snap);
      const total = plan.unequip.length + plan.equip.length;
      if (!total) { say(doubts.length ? 'Already matches (apart from what was skipped).' : 'Already matches this preset.', true); return; }

      let done = 0;
      const progress = () => showRunToast('Restoring "' + preset.name + '" to ' + where + '\u2026 (' + done + '/' + total + ')', true, 0);
      const cancelled = () => {
        if (!cancelRun) return false;
        say('Cancelled "' + preset.name + '" \u2014 ' + where + ' may be part-way (' + done + '/' + total + ' steps done).');
        return true;
      };
      progress();

      // ---- 1. unlink what is in the way
      for (const crystalId of plan.unequip) {
        if (cancelled()) return;
        const r = await unequipCrystal(crystalId, build);
        if (!r.ok) { say('Stopped: failed to unequip crystal #' + crystalId + (r.error ? ' \u2014 ' + r.error : '.'), false); return; }
        done++;
        progress();
      }

      // ---- 2. link what is missing, in preset order, each into its saved position
      let skipped = 0;
      for (const w of plan.equip) {
        if (cancelled()) return;
        const card = scanEquipmentSnapshot(await getContextDoc(false, build)).find((e) => e.key === w.key);
        const slot = card && ((w.pos && card.openSlots.find((o) => o.pos === w.pos)) || pickOpenSlot(card));
        if (!card || !card.equipmentInvId || !slot) { skipped++; say('Skipped crystal #' + w.id + ' \u2014 no open position in ' + (w.label || 'that slot') + '.', false); continue; }
        const r = await equipCrystal(w.id, card.equipmentInvId, slot.pos, build);
        if (!r.ok) { say('Stopped: failed to equip crystal #' + w.id + (r.error ? ' \u2014 ' + r.error : '.'), false); return; }
        done++;
        progress();
      }

      // ---- check the result rather than assume it
      let off = skipped;
      try { off = planRestore(wants, scanEquipmentSnapshot(await getContextDoc(false, build))).equip.length; } catch (_) { /* best effort */ }
      if (off) { say('Restored, but ' + off + ' crystal(s) did not end up where the preset has them.', false); return; }
      say('Preset "' + preset.name + '" restored to ' + where + (doubts.length ? ' (some parts skipped).' : '.'), true);
    } finally {
      presetOpBusy = false; cancelRun = false; runPresetId = null; syncRunButtons();
    }
  }

  function parseCrystalEffect(infoHtml) {
    if (!infoHtml) return { type: 'unknown', value: 0 };
    const atk = /<span>Attack<\/span>\s*<strong>(\d+)<\/strong>/.exec(infoHtml);
    if (atk) return { type: 'attack', value: parseInt(atk[1], 10) || 0 };
    const def = /<span>Defense<\/span>\s*<strong>(\d+)<\/strong>/.exec(infoHtml);
    if (def) return { type: 'defense', value: parseInt(def[1], 10) || 0 };
    return { type: 'unknown', value: 0 };
  }

  // A slot holds ONE crystal per type (the page says so: "Each slot saves four crystals, one per type"). A crystal's type is what its Effects box lists:
  // "attack", "defense", or the effect of another type (a Void Orb, ...). Auto-assign Best fills attack and defense, so the remaining positions are for the OTHER
  // types: the picker (opened on every empty position, like the game's own) never lists a crystal of a type the slot already has. '' = not readable: never restricted.
  function crystalTypeOf(c) {
    const m = /<h4>\s*Effects\s*<\/h4>([\s\S]*?)(?:<h4>|$)/i.exec((c && c.infoHtml) || '');
    const labels = m ? Array.from(m[1].matchAll(/<span>([^<]+)<\/span>\s*<strong>/g)).map((x) => x[1].trim().toLowerCase()) : [];
    return labels.sort().join('+');
  }
  const closedTypesOf = (ids, catalog) => new Set((ids || []).map((id) => crystalTypeOf(catalog[id])).filter(Boolean));
  const allowedForSlot = (catalog, usedIds, closedTypes) => Object.keys(catalog).filter((id) => !usedIds.has(id) && !closedTypes.has(crystalTypeOf(catalog[id])));

  function computeBestAssignmentForCards(workingItems, currentSnap, catalog, selectedKeys) {
    // Free whatever the selected cards currently hold — those crystals go back into the pool.
    selectedKeys.forEach((key) => {
      const idx = workingItems.findIndex((i) => i.key === key);
      if (idx >= 0) workingItems.splice(idx, 1);
    });

    // Track which remaining (non-selected) item currently holds each crystal, so we can
    // pull it off that card if auto-assign decides to reuse it on a selected card instead.
    const holderOf = {}; // crystalId -> workingItems entry
    workingItems.forEach((item) => {
      item.crystalIds.forEach((id) => { holderOf[id] = item; });
    });

    // Every activated crystal is a candidate now, including ones currently equipped
    // on non-selected cards — taking one just unequips it from that card in the preset.
    const candidates = Object.keys(catalog)
      .map((id) => {
        const c = catalog[id];
        const eff = parseCrystalEffect(c.infoHtml);
        return { id, type: eff.type, value: eff.value, level: parseInt((c.level || '').replace(/\D/g, ''), 10) || 0 };
      });

    const byBest = (a, b) => (b.value - a.value) || (b.level - a.level);
    const attackPool = candidates.filter((c) => c.type === 'attack').sort(byBest);
    const defensePool = candidates.filter((c) => c.type === 'defense').sort(byBest);
    const otherPool = candidates.filter((c) => c.type !== 'attack' && c.type !== 'defense').sort(byBest);

    function takeFrom(pool) {
      if (!pool.length) return null;
      const picked = pool.shift();
      const holder = holderOf[picked.id];
      if (holder) {
        holder.crystalIds = holder.crystalIds.filter((cid) => cid !== picked.id);
        if (!holder.crystalIds.length) {
          const idx = workingItems.indexOf(holder);
          if (idx >= 0) workingItems.splice(idx, 1);
        }
        delete holderOf[picked.id];
      }
      return picked.id;
    }

    // Now type-aware: won't offer a type that's already on this card.
    function bestRemainingType(usedTypes) {
      const opts = [];
      if (!usedTypes.has('attack') && attackPool.length) opts.push(['attack', attackPool[0]]);
      if (!usedTypes.has('defense') && defensePool.length) opts.push(['defense', defensePool[0]]);
      if (!usedTypes.has('other') && otherPool.length) opts.push(['other', otherPool[0]]);
      if (!opts.length) return null;
      opts.sort((a, b) => byBest(a[1], b[1]));
      return opts[0][0];
    }

    let assignedCount = 0;
    currentSnap.forEach((eq) => {
      if (!selectedKeys.has(eq.key)) return;
      const ids = [];
      const usedTypes = new Set(); // per-card type tracker

      const atkId = takeFrom(attackPool);
      if (atkId) { ids.push(atkId); usedTypes.add('attack'); }
      const defId = takeFrom(defensePool);
      if (defId) { ids.push(defId); usedTypes.add('defense'); }

      while (ids.length < (eq.poweredCount || eq.slotCount)) {
        const type = bestRemainingType(usedTypes);
        if (!type) break;
        const id = type === 'attack' ? takeFrom(attackPool) : type === 'defense' ? takeFrom(defensePool) : takeFrom(otherPool);
        if (!id) break;
        ids.push(id);
        usedTypes.add(type);
      }

      if (ids.length) {
        workingItems.push({ key: eq.key, icon: eq.icon, label: eq.label, crystalIds: ids });
        assignedCount++;
      }
    });

    return { assignedCount };
  }

  // ---------- Module A: Crystal AJAX Helper ----------

  async function runCrystalAction(form, successMsg) {
    if (crystalActionBusy) return false;
    crystalActionBusy = true;
    try {
      const body = new URLSearchParams(new FormData(form));
      const res = await fetch(location.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        credentials: 'include',
      });
      if (!res.ok) {
        notify('Action failed (' + res.status + ').', false);
        return false;
      }
      const html = await res.text();
      const { ok, flash } = applyFreshHtml(html, pageBuild());
      if (!ok) {
        notify('Unexpected response from server.', false);
        return false;
      }
      if (flash) {
        notify(flash.textContent.trim(), !flash.classList.contains('err'));
      } else {
        notify(successMsg, true);
      }
      return true;
    } catch (err) {
      notify('Server error.', false);
      return false;
    } finally {
      crystalActionBusy = false;
    }
  }

  // Everything below only applies on power_crystals.php itself — the
  // forms, modals, and globals (pickerEquipmentId, pendingUnequipCrystalId,
  // etc.) it references only exist on that page.
  if (onCrystalsPage()) {

    // ---- Equip: overrides the page's own pickCrystal(), which normally
    //      hard-submits #equipCrystalForm ----
    window.pickCrystal = async function (crystalId) {
      document.getElementById('equipCrystalId').value = crystalId;
      document.getElementById('equipEquipmentId').value = pickerEquipmentId;
      const form = document.getElementById('equipCrystalForm');
      if (await runCrystalAction(form, 'Crystal equipped.')) {
        pickerEquipmentId = 0;
      }
      if (typeof closeModal === 'function') closeModal('pickerModal');
    };

    // ---- Unequip: overrides submitUnequipCrystal() ----
    window.submitUnequipCrystal = async function () {
      if (!pendingUnequipCrystalId) return;
      document.getElementById('unequipCrystalId').value = pendingUnequipCrystalId;
      const form = document.getElementById('unequipCrystalForm');
      if (await runCrystalAction(form, 'Crystal removed.')) {
        pendingUnequipCrystalId = 0;
      }
      if (typeof closeModal === 'function') closeModal('confirmModal');
    };

    // ---- Level Up / Star Up: overrides submitUpgradeCrystal() ----
    window.submitUpgradeCrystal = async function () {
      if (!pendingUpgradeAction || !pendingUpgradeCrystalId) return;
      document.getElementById('upgradeCrystalAction').value = pendingUpgradeAction;
      document.getElementById('upgradeCrystalId').value = pendingUpgradeCrystalId;
      const form = document.getElementById('upgradeCrystalForm');
      if (await runCrystalAction(form, 'Crystal upgraded.')) {
        pendingUpgradeAction = '';
        pendingUpgradeCrystalId = 0;
      }
      if (typeof closeModal === 'function') closeModal('upgradeModal');
    };

    // ---- Activate: a real <form> with a real submit button, so (unlike
    //      the three above) this DOES fire a `submit` event — caught here
    //      in the capture phase, ahead of the form's own
    //      onsubmit="return confirm(...)" attribute. ----
    document.addEventListener('submit', function (e) {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      const actionField = form.querySelector('input[name="action"]');
      if (!actionField || actionField.value !== 'activate_crystal') return;

      e.preventDefault();
      e.stopPropagation();

      if (!confirm('Activate this crystal? Once activated, it can no longer be used as fodder.')) {
        return;
      }
      runCrystalAction(form, 'Crystal activated.');
    }, true);

  }

  // ---------- UI ----------

  function injectStyles() {
    const style = document.createElement('style');
    style.textContent = `

      .pcp-current { padding:12px; margin-bottom:14px; border-radius:16px;
        background:linear-gradient(180deg,#1b2848,#121b33); border:1px solid rgba(110,168,255,.45);
        box-shadow:0 10px 24px rgba(0,0,0,.4), inset 0 0 0 1px rgba(110,168,255,.10); }
      .pcp-current-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px; }
      .pcp-current-badge { font-size:10px; font-weight:800; letter-spacing:.06em; text-transform:uppercase;
        color:#cfe0ff; background:rgba(110,168,255,.18); border:1px solid rgba(110,168,255,.5);
        border-radius:999px; padding:2px 9px; }
      .pcp-current-sub { font-size:12px; color:#9caad0; }
      .pcp-current-tabs { display:flex; gap:4px; padding:3px; margin-bottom:10px; border-radius:12px;
        background:rgba(8,12,24,.55); border:1px solid rgba(255,255,255,.07); }
      .pcp-current-tab { flex:1 1 0; min-width:0; display:flex; align-items:center; justify-content:center; gap:6px;
        padding:7px 6px; border:0; border-radius:9px; background:transparent; color:#9caad0; cursor:pointer;
        font-family:inherit; font-size:12px; font-weight:700; white-space:nowrap; }
      .pcp-current-tab:hover { color:#e6ecff; background:rgba(255,255,255,.05); }
      .pcp-current-tab.sel { background:rgba(110,168,255,.22); color:#fff; box-shadow:inset 0 0 0 1px rgba(110,168,255,.55); }
      .pcp-current-tabname { min-width:0; overflow:hidden; text-overflow:ellipsis; }
      .pcp-current-n { flex:0 0 auto; font-size:10px; font-weight:800; padding:1px 6px; border-radius:999px; background:rgba(255,255,255,.10); }
      .pcp-current-dot { flex:0 0 auto; width:7px; height:7px; border-radius:50%; background:#2ecc71; box-shadow:0 0 0 2px rgba(46,204,113,.25); }
      .pcp-current-none { font-size:12px; color:#7d8bb0; padding:10px 4px; }
      .pcp-cur-slots { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:8px; }   /* three cards a row: nine slots = three even rows */
      .pcp-cur-slot { min-width:0; padding:8px; border-radius:12px; background:rgba(8,12,24,.45); border:1px solid rgba(255,255,255,.06); }
      .pcp-cur-slot.empty { opacity:.55; }
      .pcp-cur-slot-head { display:flex; align-items:center; gap:6px; margin-bottom:6px; min-height:20px; }
      .pcp-cur-item { width:20px; height:20px; border-radius:6px; object-fit:cover; flex:0 0 auto; border:1px solid rgba(255,255,255,.10); background:#0d1322; }
      .pcp-cur-slot-name { flex:1 1 auto; min-width:0; font-size:11px; font-weight:700; color:#cfd8f7; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .pcp-cur-cells { display:grid; gap:4px; }   /* columns are set per card: at least four, each cell square and no bigger than 30px */
      .pcp-cur-cell { width:100%; aspect-ratio:1/1; border-radius:8px; overflow:hidden; border:1px solid rgba(255,255,255,.14); background:#0d1322; }
      .pcp-cur-cell img { display:block; width:100%; height:100%; object-fit:cover; }
      .pcp-cur-cell.open { border-style:dashed; border-color:rgba(255,255,255,.18); background:transparent; }
      .pcp-cur-cell.open.off { opacity:.45; }
      .pcp-cur-cell.dorm { border-style:dashed; }
      .pcp-cur-cell.dorm img { opacity:.45; filter:grayscale(.7); }
      .pcp-set-choice { display:grid; gap:10px; }
      .pcp-set-choice .pcp-btn { width:100%; padding:12px; font-size:14px; }
      .pcp-modal-sub { color:#9caad0; font-size:13px; margin-bottom:14px; }
      .pcp-row { display:flex; justify-content:space-between; align-items:center; gap:12px;
        padding:12px; background:#11192d; border:1px solid rgba(255,255,255,.06);
        border-radius:14px; margin-bottom:10px; flex-wrap:wrap; }
      .pcp-row-name { font-weight:800; }
      .pcp-row-meta { color:#9caad0; font-size:12px; margin-top:2px; }
      .pcp-equipped-badge{
        display:inline-block; font-size:10px; font-weight:800; letter-spacing:.03em;
        text-transform:uppercase; color:#8ee6a8; background:rgba(46,204,113,.12);
        border:1px solid rgba(46,204,113,.35); border-radius:999px; padding:2px 7px;
        vertical-align:middle; margin-left:6px;
      }
      .pcp-row-icons { display:flex; flex-wrap:wrap; gap:4px; margin-top:6px; align-items:center; }
      .pcp-row-icons img { width:24px; height:24px; border-radius:6px; object-fit:cover;
        border:1px solid rgba(255,255,255,.08); background:#0d1322; }
      .pcp-row-icons span { font-size:11px; color:#9caad0; }
      .pcp-row-actions { display:flex; gap:6px; flex-wrap:wrap; }
      .pcp-row-actions .pcp-btn { padding:6px 10px; font-size:12px; }
      .pcp-editor-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));
        gap:14px; max-height:50vh; overflow:auto; padding-right:4px; }
      .pcp-eq-card { background:#11192d; border:1px solid rgba(255,255,255,.06); border-radius:16px;
        padding:14px; display:flex; gap:12px; align-items:center; }
      .pcp-eq-icon { width:56px; height:56px; border-radius:12px; overflow:hidden; background:#0d1322;
        border:1px solid rgba(255,255,255,.08); flex-shrink:0; }
      .pcp-eq-icon img { width:100%; height:100%; object-fit:cover; display:block; }
      .pcp-orphan-row { display:flex; align-items:center; gap:10px; background:#11192d;
        border:1px solid rgba(255,255,255,.06); border-radius:12px; padding:8px 10px; margin-top:8px; }
      .pcp-orphan-row img { width:32px; height:32px; border-radius:8px; object-fit:cover; }
      .pcp-orphan-row span { flex:1; color:#9caad0; font-size:13px; }

      .pcp-menu-btn{ width:34px; height:34px; padding:0; display:inline-flex; align-items:center;
        justify-content:center; font-size:18px; line-height:1; border-radius:10px; }
      .pcp-menu-dropdown{ position:fixed; z-index:300050;
        background:#171e33; border:1px solid rgba(255,255,255,.1); border-radius:12px;
        box-shadow:0 12px 28px rgba(0,0,0,.45); min-width:150px; padding:6px; display:none; }
      .pcp-menu-dropdown.open{ display:block; }
      .pcp-menu-item{ display:block; width:100%; text-align:left; background:none; border:none;
        color:#e7ecff; padding:8px 10px; border-radius:8px; font-size:13px; cursor:pointer;
        font-family:Arial,sans-serif; }
      .pcp-menu-item:hover{ background:rgba(255,255,255,.06); }
      .pcp-menu-item.danger{ color:#ff8a97; }

      .pcp-slot-remove{
        position:absolute; top:2px; right:2px; width:16px; height:16px;
        border-radius:50%; border:none; background:rgba(10,15,28,.85);
        color:#fff; font-size:12px; line-height:16px; padding:0; cursor:pointer;
        display:flex; align-items:center; justify-content:center;
      }
      .pcp-slot-remove:hover{ background:rgba(255,107,122,.9); }

      .pcp-eq-card{
        cursor:pointer;
        position:relative;
        transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease, background .15s ease;
      }
      .pcp-eq-card:hover{
        transform: translateY(-2px);
        border-color: rgba(110,168,255,.3);
        box-shadow: 0 8px 20px rgba(0,0,0,.35);
        background:#141d38;
      }
      .pcp-eq-card.pcp-selected{
        border-color: rgba(110,168,255,.35);
        background: rgba(110,168,255,.05);
        box-shadow: inset 3px 0 0 #6ea8ff;
      }
      .pcp-eq-card.pcp-selected:hover{
        transform: translateY(-2px);
        box-shadow: 0 0 0 2px rgba(110,168,255,.45) inset, 0 10px 24px rgba(110,168,255,.22);
      }

      .pcp-slot-stars{
        position:absolute; left:2px; bottom:2px;
        font-size:9px; font-weight:800;
        background:rgba(10,15,28,.85);
        border-radius:999px; padding:1px 4px;
        color:#ffd978;
        pointer-events:none;
      }

      #pcpModal.show, #pcpEditorModal.show, #pcpPickerModal.show, #pcpDetailModal.show {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      #pcpModal.show::before, #pcpEditorModal.show::before,
      #pcpPickerModal.show::before, #pcpDetailModal.show::before {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }

      .pcp-free-counter{
        color:#9caad0; font-size:13px; font-weight:600; margin-bottom:10px;
      }

      /* =====================================================================
         Self-contained replacements for classes this UI used to borrow from
         power_crystals.php's own <head> stylesheet (.modal, .btn*, .picker-*,
         .crystal-image, .star-badge, .slot-row/.slot-btn, .confirm-actions,
         .empty-state). That stylesheet only loads on power_crystals.php, so
         elsewhere those classes had no rules — .modal in particular has no
         default display:none off that page, so the modals sat visible and
         unstyled instead of just looking wrong.
         ===================================================================== */

      .pcp-modal{
        position:fixed;
        inset:0;
        background:rgba(6,10,18,.74);
        display:none;
        align-items:center;
        justify-content:center;
        padding:20px;
        z-index:300000;
        backdrop-filter:blur(7px);
      }
      .pcp-modal.show{ display:flex; }
      /* scrolls, but no visible scrollbar */
      .pcp-modal-card, .pcp-editor-grid, .pcp-picker-grid{ scrollbar-width:none; -ms-overflow-style:none; }
      .pcp-modal-card::-webkit-scrollbar, .pcp-editor-grid::-webkit-scrollbar, .pcp-picker-grid::-webkit-scrollbar{ display:none; width:0; height:0; }

      .pcp-modal-card{
        width:min(780px, 100%);
        max-height:90vh;
        overflow:auto;
        background:linear-gradient(180deg, rgba(24,34,56,.98), rgba(14,20,34,.98));
        border:1px solid rgba(255,255,255,.08);
        border-radius:24px;
        box-shadow:0 26px 60px rgba(0,0,0,.38);
        padding:22px;
        color:#eef3ff;
        font-family:Arial,sans-serif;
      }

      .pcp-modal-head{
        display:flex;
        justify-content:space-between;
        align-items:center;
        gap:12px;
        margin-bottom:16px;
      }
      .pcp-modal-title{ margin:0; font-size:24px; }
      .pcp-close-btn{
        width:40px; height:40px; border-radius:12px; border:none;
        background:#18223a; color:#fff; font-size:22px; cursor:pointer;
      }

      .pcp-btn{
        border:none; cursor:pointer; text-decoration:none; color:#fff;
        background:linear-gradient(135deg, #3657a7, #4b6dd0);
        padding:10px 14px; border-radius:12px; font-weight:700;
        font-family:Arial,sans-serif; font-size:14px;
        box-shadow:0 8px 18px rgba(41,72,155,.28); transition:.18s ease;
      }
      .pcp-btn:hover{ transform:translateY(-1px); filter:brightness(1.05); }
      .pcp-btn-soft{ background:linear-gradient(135deg, #222d49, #2b3859); box-shadow:none; }
      .pcp-btn-danger{ background:linear-gradient(135deg, #7b3040, #b4465c); }
      .pcp-btn-success{ background:linear-gradient(135deg, #217f5b, #33b57f); }
      .pcp-btn-cancel{ background:linear-gradient(135deg,#a8283a,#e74c3c); }
      .pcp-btn:disabled{
        opacity:.45; cursor:not-allowed; transform:none !important;
        filter:none !important; box-shadow:none;
      }

      .pcp-picker-grid{
        display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:14px;
      }
      /* The whole card is the button (no "Choose" button): same hover feel as .pcp-eq-card, click picks. */
      .pcp-picker-card{
        background:#10182a; border:1px solid rgba(255,255,255,.06);
        border-radius:18px; padding:14px; text-align:center;
        cursor:pointer; position:relative; outline:none;
        transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease, background .15s ease;
      }
      .pcp-picker-card:hover, .pcp-picker-card:focus-visible{
        transform: translateY(-2px);
        border-color: rgba(110,168,255,.3);
        box-shadow: 0 8px 20px rgba(0,0,0,.35);
        background:#141d38;
      }
      .pcp-picker-card:focus-visible{ box-shadow: 0 0 0 2px rgba(110,168,255,.45) inset, 0 8px 20px rgba(0,0,0,.35); }
      .pcp-picker-card:active{ transform: translateY(0); }
      .pcp-picker-card:hover .pcp-crystal-image img{ transform:scale(1.05); }
      .pcp-picker-card .pcp-crystal-image{ width:138px; height:138px; border-radius:18px; }
      .pcp-picker-meta{ color:#9caad0; font-size:12px; margin-top:10px; text-align:center; }

      .pcp-crystal-image{
        position:relative; width:138px; height:138px; border:none; padding:0;
        border-radius:22px; overflow:hidden; background:#0d1322; cursor:pointer;
        box-shadow:0 14px 28px rgba(0,0,0,.22); display:block; margin:0 auto;
      }
      .pcp-crystal-image img{
        width:100%; height:100%; object-fit:cover; display:block; transition:transform .2s ease;
      }
      .pcp-crystal-image:hover img{ transform:scale(1.05); }

      .pcp-star-badge{
        position:absolute; top:8px; right:8px; min-width:34px; text-align:center;
        background:rgba(8,12,22,.82); border:1px solid rgba(255,255,255,.1); color:#ffd978;
        border-radius:999px; padding:5px 8px; font-size:12px; font-weight:800;
        backdrop-filter:blur(8px);
      }

      .pcp-slot-row{ display:flex; gap:10px; flex-wrap:wrap; }
      .pcp-slot-btn{
        width:48px; height:48px; border-radius:14px; border:1px dashed rgba(255,255,255,.16);
        background:#10182a; cursor:pointer; position:relative; overflow:hidden;
        transition: transform .12s ease, box-shadow .12s ease, background .12s ease, border-color .12s ease;
      }
      .pcp-slot-btn:hover{ transform:scale(1.07); box-shadow:0 4px 10px rgba(0,0,0,.35); z-index:1; }
      .pcp-slot-btn.empty::before{ content:"+"; color:#8ea1d9; font-size:22px; font-weight:700; }
      .pcp-slot-btn.standby{ opacity:.5; border-style:dashed; }
      .pcp-slot-btn.filled{ border-style:solid; border-color:rgba(110,168,255,.35); background:#0f1628; }
      .pcp-slot-btn.filled img{ width:100%; height:100%; object-fit:cover; display:block; }
      /* No ::after "×" here (unlike the page's native .slot-btn.filled) —
         .pcp-slot-remove already supplies a real, clickable remove button in
         the same corner, so there's nothing to hide. */

      .pcp-confirm-actions{ display:flex; justify-content:flex-end; gap:10px; flex-wrap:wrap; }

      .pcp-empty-state{
        padding:34px 18px; text-align:center; color:#9caad0;
        background:rgba(255,255,255,.02); border:1px dashed rgba(255,255,255,.08); border-radius:18px;
      }

      /* info-stack / info-box / info-line / info-empty stay UNPREFIXED: this
         markup is server-supplied verbatim via each crystal's data-info
         attribute (see scanCrystalCatalog's infoHtml), so we can't rename
         classes we didn't generate. This just duplicates the CSS, since the
         page's own copy only loads on power_crystals.php. */
      .info-stack{ display:grid; gap:12px; }
      .info-box{ background:#11192d; border:1px solid rgba(255,255,255,.06); border-radius:16px; padding:14px; }
      .info-box h4{ margin:0 0 10px; font-size:14px; color:#cfd8f7; }
      .info-line{
        display:flex; justify-content:space-between; gap:16px; padding:7px 0;
        border-bottom:1px solid rgba(255,255,255,.05); font-size:14px; color:#eef3ff;
      }
      .info-line:last-child{ border-bottom:none; }
      .info-empty{ color:#9caad0; font-size:14px; }
    `;
    document.head.appendChild(style);
  }

  function closePcpModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('show');
  }

  // One shared dropdown attached to <body>, positioned via JS. Keeps it out of
  // any scrollable ancestor so it can't grow a modal's scroll area anymore.
  let presetMenuMountedFor = null;
  function getPresetMenuEl() {
    let el = document.getElementById('pcpSharedMenu');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pcpSharedMenu';
      el.className = 'pcp-menu-dropdown';
      document.body.appendChild(el);
    }
    return el;
  }

  // Mouse hover opens the preset menu (touch screens keep tap-to-open). It closes shortly after the
  // pointer leaves both the button and the menu, so the cursor can travel from one to the other.
  const HOVER_OK = !!(window.matchMedia && window.matchMedia('(hover: hover)').matches);
  function attachHoverMenu(btn, preset) {
    if (!HOVER_OK) return;
    const menu = getPresetMenuEl();
    const stillHot = () => btn.matches(':hover') || menu.matches(':hover');
    let timer = null;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { if (!stillHot()) { menu.classList.remove('open'); presetMenuMountedFor = null; } }, 220); };
    btn.addEventListener('mouseenter', () => { clearTimeout(timer); togglePresetMenu(btn, preset, true); });
    btn.addEventListener('mouseleave', arm);
    if (!menu.dataset.hoverBound) {
      menu.dataset.hoverBound = '1';
      menu.addEventListener('mouseleave', () => setTimeout(() => {
        if (!menu.matches(':hover') && !document.querySelector('.pcp-menu-btn:hover')) { menu.classList.remove('open'); presetMenuMountedFor = null; }
      }, 220));
    }
  }

  function togglePresetMenu(anchorBtn, preset, keepOpen) {
    const menu = getPresetMenuEl();
    const isOpenForThis = menu.classList.contains('open') && presetMenuMountedFor === preset.id;
    if (isOpenForThis && keepOpen) return;   // hover already opened it: a click leaves it open
    menu.classList.remove('open');
    if (isOpenForThis) { presetMenuMountedFor = null; return; }

    menu.innerHTML = '';
    [
      ['Edit', () => openEditor(preset)],
      ['Rename', () => renamePreset(preset)],
      ['Duplicate', () => duplicatePreset(preset)],
      ['Delete', () => deletePreset(preset), true],
    ].forEach(([label, fn, danger]) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'pcp-menu-item' + (danger ? ' danger' : '');
      item.textContent = label;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.remove('open');
        presetMenuMountedFor = null;
        fn();
      });
      menu.appendChild(item);
    });

    const rect = anchorBtn.getBoundingClientRect();
    menu.style.top = (rect.bottom + 6) + 'px';
    menu.style.left = 'auto';
    menu.style.right = (window.innerWidth - rect.right) + 'px';
    menu.classList.add('open');
    presetMenuMountedFor = preset.id;
  }

  function mkBtn(cls, label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pcp-btn ' + cls;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }


  // ---------- "Current" card: what is linked to your equipment slots right now, shown full size one set at a time (the tabs switch between sets) ----------
  let currentRun = 0, curData = null, curSel = null;
  const CUR_SEL_KEY = 'pcpCurSel';
  function selectedSet() {
    let saved = null;
    try { const v = localStorage.getItem(CUR_SEL_KEY); if (BUILD_IDS.includes(v)) saved = v; } catch (_) {}
    return curSel || (onCrystalsPage() ? pageBuild() : null) || saved || 'pve';   // a tab you clicked, else the set that is open on this page, else the last one you looked at
  }
  function curEl(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  async function loadCurrentFor(build, force) {
    const doc = await getContextDoc(force, build);
    const slots = scanEquipmentSnapshot(doc);
    return { slots, catalog: scanCrystalCatalog(doc), count: slots.reduce((n, e) => n + e.crystals.length, 0) };
  }
  function paintCurrentBody(body, d, build) {
    if (!d.count) { body.appendChild(curEl('div', 'pcp-current-none', 'Nothing linked in ' + BUILD_LABEL[build] + '.')); return; }
    const grid = curEl('div', 'pcp-cur-slots');
    d.slots.forEach((eq) => {                                     // one card per equipment slot, in the page's order
      const slot = curEl('div', 'pcp-cur-slot' + (eq.crystals.length ? '' : ' empty'));
      const sh = curEl('div', 'pcp-cur-slot-head');
      if (eq.icon) { const ic = curEl('img', 'pcp-cur-item'); ic.src = eq.icon; ic.alt = ''; sh.appendChild(ic); }
      sh.appendChild(curEl('span', 'pcp-cur-slot-name', slotLabelOf(eq)));
      const cells = curEl('div', 'pcp-cur-cells');
      const byPos = {}, openBy = {};
      eq.crystals.forEach((c) => { byPos[c.pos] = c; });
      eq.openSlots.forEach((o) => { openBy[o.pos] = o; });
      const total = Math.max(eq.slotCount, ...eq.crystals.map((c) => c.pos));
      cells.style.gridTemplateColumns = 'repeat(' + Math.max(4, total) + ', minmax(0, 30px))';
      for (let pos = 1; pos <= total; pos++) {                    // every position, left to right, filled or not
        const cr = byPos[pos];
        const cell = curEl('div', 'pcp-cur-cell');
        if (cr) {
          const c = d.catalog[cr.id];
          const name = (c && c.name) || cr.name || ('Crystal #' + cr.id);
          const img = document.createElement('img');
          img.src = cr.image || (c && c.image) || eq.icon || '';
          img.alt = '';
          cell.appendChild(img);
          if (!cr.powered) cell.classList.add('dorm');
          cell.title = slotLabelOf(eq) + ' \u00b7 position ' + pos + ' \u2014 ' + name + (cr.powered ? '' : ' (saved, not active: the equipped item has fewer sockets)');
        } else {
          cell.classList.add('open');
          const o = openBy[pos];
          if (o && !o.powered) cell.classList.add('off');
          cell.title = slotLabelOf(eq) + ' \u00b7 position ' + pos + ' \u2014 empty';
        }
        cells.appendChild(cell);
      }
      slot.append(sh, cells);
      grid.appendChild(slot);
    });
    body.appendChild(grid);
  }
  function paintCurrentCard() {
    const box = document.getElementById('pcpCurrent');
    if (!box) return;
    const openHere = (onCrystalsPage() ? pageBuild() : null);
    const sel = selectedSet();
    const card = curEl('div', 'pcp-current');
    const head = curEl('div', 'pcp-current-head');
    head.append(curEl('span', 'pcp-current-badge', 'Current'), curEl('span', 'pcp-current-sub', 'crystals on your equipment slots'));
    const tabs = curEl('div', 'pcp-current-tabs');
    tabs.setAttribute('role', 'tablist');
    BUILD_IDS.forEach((k) => {
      const d = curData && curData[k];
      const tab = curEl('button', 'pcp-current-tab' + (k === sel ? ' sel' : ''));
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', k === sel ? 'true' : 'false');
      if (k === openHere) { const dot = curEl('span', 'pcp-current-dot'); dot.title = 'Open on this page'; tab.appendChild(dot); }
      tab.appendChild(curEl('span', 'pcp-current-tabname', BUILD_LABEL[k]));
      if (d && d.count) tab.appendChild(curEl('span', 'pcp-current-n', String(d.count)));
      tab.addEventListener('click', () => {
        curSel = k;
        try { localStorage.setItem(CUR_SEL_KEY, k); } catch (_) {}
        paintCurrentCard();   // from the data already loaded: no refetch
      });
      tabs.appendChild(tab);
    });
    const body = curEl('div', 'pcp-current-body');
    if (!curData) body.appendChild(curEl('div', 'pcp-current-none', 'Loading\u2026'));
    else if (!curData[sel]) body.appendChild(curEl('div', 'pcp-current-none', 'Could not load.'));
    else paintCurrentBody(body, curData[sel], sel);
    card.append(head, tabs, body);
    box.replaceChildren(card);
  }
  async function renderCurrentCard(force) {
    const run = ++currentRun;
    if (!curData) paintCurrentCard();   // first paint: header and tabs while the three sets load
    const results = await Promise.all(BUILD_IDS.map((k) => loadCurrentFor(k, !!force).catch(() => null)));
    if (run !== currentRun) return;   // a newer render is in charge
    curData = {};
    BUILD_IDS.forEach((k, i) => { curData[k] = results[i]; });
    paintCurrentCard();
  }

  // ---------- restore target prompt (same idea as Gear's Apply and Pets' Apply) ----------
  let activeRestorePreset = null;
  function openRestoreModal(preset) {
    activeRestorePreset = preset;
    const own = BUILD_IDS.includes(preset.build) ? preset.build : 'pve';
    document.getElementById('pcpRestoreTitle').textContent = 'Restore "' + preset.name + '" to:';
    document.querySelectorAll('#pcpRestoreModal [data-restore-build]').forEach((btn) => {
      const b = btn.getAttribute('data-restore-build');
      btn.textContent = BUILD_LABEL[b];
      btn.className = 'pcp-btn' + (b === own ? ' pcp-btn-success' : '');
    });
    document.getElementById('pcpRestoreModal').classList.add('show');
  }

  // Presets saved before crystals moved onto equipment slots identify a piece by its icon. Where that icon is still sitting in a slot
  // (the preset's own quickset first), rewrite the item to that slot. Whatever can't be matched is left alone: it simply shows up as
  // "saved for a slot that was not found" and is skipped on restore, exactly as before.
  function migrateLegacyPresets(presets, snaps, buildOf) {
    let changed = false;
    presets.forEach((p) => {
      const order = [buildOf(p)].concat(BUILD_IDS);
      p.items.forEach((item) => {
        if (typeof item.key !== 'string' || item.key.indexOf('slot:') === 0) return;
        for (const b of order) {
          const e = (snaps[b] || []).find((x) => x.icon === item.key && String(x.key).indexOf('slot:') === 0);
          if (e && !p.items.some((o) => o !== item && o.key === e.key)) { item.icon = item.key; item.key = e.key; item.label = e.label; changed = true; return; }
        }
      });
    });
    if (changed) savePresets(presets);
    return changed;
  }

  // NOTE: async now — off the crystals page there's no live DOM to read
  // equipment/crystal state from, so this has to fetch (or reuse a cached
  // fetch of) power_crystals.php via getContextDoc() before it can render
  // anything meaningful. Pass forceRefresh=true to bypass the cache (used
  // by the ⟳ Refresh button).
  async function renderPresetList(forceRefresh = false) {
    renderCurrentCard(forceRefresh);   // independent of the list below (also shown when there are no presets)
    const wrap = document.getElementById('pcpList');
    const presets = loadPresets();
    if (!presets.length) {
      wrap.innerHTML = '<div class="pcp-empty-state">No saved presets yet. Capture your current setup or start a blank one.</div>';
      return;
    }

    wrap.innerHTML = '<div class="pcp-empty-state">Loading current equipment…</div>';

    const buildOf = (p) => (BUILD_IDS.includes(p.build) ? p.build : 'pve');
    const snaps = {};                                                       // what is linked right now, per quickset
    let reached = 0;
    for (const b of BUILD_IDS) {
      try { snaps[b] = scanEquipmentSnapshot(await getContextDoc(forceRefresh, b)); reached++; } catch (_) { snaps[b] = null; }
    }
    if (!reached) {
      wrap.innerHTML = '<div class="pcp-empty-state">Could not reach the Power Crystals page to read current equipment. Check your connection and try again.</div>';
      return;
    }
    migrateLegacyPresets(presets, snaps, buildOf);
    wrap.innerHTML = '';
    presets.forEach((preset) => {
      const row = document.createElement('div');
      row.className = 'pcp-row';
      row.setAttribute('data-preset-id', preset.id);

      const info = document.createElement('div');
      const totalCrystals = preset.items.reduce((n, i) => n + i.crystalIds.length, 0);
      const equippedIn = BUILD_IDS.filter((b) => snaps[b] && presetMatchesCurrent(preset, snaps[b]));
      const badges = equippedIn.map((b) => ' <span class="pcp-equipped-badge">Equipped \u00b7 ' + BUILD_LABEL[b] + '</span>').join('');
      info.innerHTML = `<div class="pcp-row-name">${escapeHtmlLocal(preset.name)}${badges}</div>
        <div class="pcp-row-meta">from ${BUILD_LABEL[buildOf(preset)]} · ${preset.items.length} equipment piece(s) · ${totalCrystals} crystal(s)</div>`;

      const icons = document.createElement('div');
      icons.className = 'pcp-row-icons';
      // Every piece is shown (no "+N" cut-off); the strip wraps onto more lines if needed.
      preset.items.forEach((item) => {
        const src = itemIcon(item, snaps[buildOf(preset)]);
        if (!src) {
          const chip = document.createElement('span');
          chip.textContent = slotLabelOf(item) + ' \u00d7' + item.crystalIds.length;
          icons.appendChild(chip);
          return;
        }
        const img = document.createElement('img');
        img.src = src;
        img.title = slotLabelOf(item) + ': ' + item.crystalIds.length + ' crystal(s)';
        icons.appendChild(img);
      });
      info.appendChild(icons);
      row.appendChild(info);

      const actions = document.createElement('div');
      actions.className = 'pcp-row-actions';
      // Like Gear and Pets: clicking Restore asks which quickset to put it on. (While this preset is running the same button is Cancel.)
      actions.appendChild(mkBtn('pcp-btn-success', '▶ Restore', () => (presetOpBusy ? restorePreset(preset) : openRestoreModal(preset))));
      actions.lastChild.setAttribute('data-run-btn', '');
      const menuBtn = mkBtn('pcp-btn-soft pcp-menu-btn', '⋯', (e) => {
        e.stopPropagation();
        togglePresetMenu(menuBtn, preset, HOVER_OK);
      });
      attachHoverMenu(menuBtn, preset);
      actions.appendChild(menuBtn);
      row.appendChild(actions);

      wrap.appendChild(row);
    });
    syncRunButtons();
  }

    function presetMatchesCurrent(preset, currentSnap) {
    const plan = planRestore(resolvePreset(preset, currentSnap).wants, currentSnap);
    return !plan.unequip.length && !plan.equip.length;
  }

  function renamePreset(preset) {
    const name = prompt('Rename preset:', preset.name);
    if (name == null) return;
    const list = loadPresets();
    const target = list.find((p) => p.id === preset.id);
    if (!target) return;
    target.name = name.trim() || target.name;
    target.updatedAt = Date.now();
    savePresets(list);
    renderPresetList();
  }

  function duplicatePreset(preset) {
    const copy = JSON.parse(JSON.stringify(preset));
    copy.id = makePresetId();
    copy.name = preset.name + ' (copy)';
    copy.updatedAt = Date.now();
    const list = loadPresets();
    list.push(copy);
    savePresets(list);
    renderPresetList();
  }

  function deletePreset(preset) {
    if (!confirm('Delete preset "' + preset.name + '"? This cannot be undone.')) return;
    savePresets(loadPresets().filter((p) => p.id !== preset.id));
    renderPresetList();
  }

  function setSlot(workingItems, key, index, crystalIdOrNull) {
    let item = workingItems.find((i) => i.key === key);
    if (!item) {
      if (crystalIdOrNull == null) return;
      item = { key, crystalIds: [] };
      workingItems.push(item);
    }
    if (crystalIdOrNull == null) {
      item.crystalIds.splice(index, 1);
    } else {
      item.crystalIds[index] = crystalIdOrNull;
    }
    item.crystalIds = item.crystalIds.filter(Boolean);
    if (!item.crystalIds.length) {
      const idx = workingItems.indexOf(item);
      if (idx >= 0) workingItems.splice(idx, 1);
    }
  }

  function openCrystalPicker(catalog, usedIds, onPick, closedTypes) {
    const body = document.getElementById('pcpPickerBody');
    const unused = Object.keys(catalog).filter((id) => !usedIds.has(id));
    const available = allowedForSlot(catalog, usedIds, closedTypes || new Set());
    if (!available.length) {
      body.innerHTML = '<div class="pcp-empty-state">No unlinked active crystals are available.' + (unused.length
        ? '<div style="margin-top:8px;font-size:12px;opacity:.8">One crystal per type: this slot already has ' + Array.from(closedTypes).join(' and ') + ', so the rest fit other positions.</div>' : '') + '</div>';
    } else {
      body.innerHTML = '<div class="pcp-picker-grid"></div>';
      const grid = body.querySelector('.pcp-picker-grid');
      available.forEach((id) => {
        const c = catalog[id];
        const card = document.createElement('div');
        card.className = 'pcp-picker-card';
        card.setAttribute('role', 'button');
        card.tabIndex = 0;
        card.title = 'Select this crystal';
        card.innerHTML = `
          <div class="pcp-crystal-image">
            <img src="${c.image}">
            ${c.stars ? `<div class="pcp-star-badge">${escapeHtmlLocal(c.stars)}</div>` : ''}
          </div>
          <div class="pcp-picker-meta">${escapeHtmlLocal(c.name)}${c.level ? ' · ' + escapeHtmlLocal(c.level) : ''}</div>
        `;
        const pick = () => {
          closePcpModal('pcpPickerModal');
          onPick(id);
        };
        card.addEventListener('click', pick);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
        });
        grid.appendChild(card);
      });
    }
    document.getElementById('pcpPickerModal').classList.add('show');
  }

  function openCrystalDetailModal(c, crystalId, onRemove) {
    document.getElementById('pcpDetailTitle').textContent = c ? c.name : ('Crystal #' + crystalId);
    document.getElementById('pcpDetailBody').innerHTML =
      (c && c.infoHtml) ? c.infoHtml : '<div class="info-empty">No details available.</div>';
    const removeBtn = document.getElementById('pcpDetailRemoveBtn');
    removeBtn.onclick = () => {
      closePcpModal('pcpDetailModal');
      onRemove();
    };
    document.getElementById('pcpDetailModal').classList.add('show');
  }

  function renderEditorGrid(workingItems, currentSnap, catalog, selectedKeys) {
    const grid = document.getElementById('pcpEditorGrid');
    const usedIds = new Set(workingItems.flatMap((i) => i.crystalIds));

    const freeCount = Object.keys(catalog).length - usedIds.size;
    const counterEl = document.getElementById('pcpFreeCounter');
    if (counterEl) counterEl.textContent = freeCount + ' crystal(s) free';

    grid.innerHTML = '';

    currentSnap.forEach((eq) => {
      const item = workingItems.find((i) => i.key === eq.key);
      const ids = item ? item.crystalIds : [];

      const card = document.createElement('div');
      card.className = 'pcp-eq-card' + (selectedKeys.has(eq.key) ? ' pcp-selected' : '');
      card.title = 'Click to include/exclude from Auto-assign Best';
      card.addEventListener('click', (e) => {
        if (e.target.closest('.slot-btn')) return; // let slot buttons handle their own clicks
        const nowSelected = !selectedKeys.has(eq.key);
        if (nowSelected) selectedKeys.add(eq.key); else selectedKeys.delete(eq.key);
        card.classList.toggle('pcp-selected', nowSelected);
      });

      const iconWrap = document.createElement('div');
      iconWrap.className = 'pcp-eq-icon';
      const iconImg = document.createElement('img');
      iconImg.src = eq.icon || '';
      iconImg.title = eq.label || '';
      iconWrap.appendChild(iconImg);
      card.appendChild(iconWrap);

      const slotsWrap = document.createElement('div');
      slotsWrap.className = 'pcp-slot-row';
      for (let i = 0; i < eq.slotCount; i++) {
        const crystalId = ids[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        if (crystalId) {
          btn.className = 'pcp-slot-btn filled' + (i >= (eq.poweredCount || eq.slotCount) ? ' standby' : '');
          const c = catalog[crystalId];
          const img = document.createElement('img');
          if (c && c.image) img.src = c.image;
          img.title = c ? c.name : ('Crystal #' + crystalId);
          btn.appendChild(img);

          if (c && c.stars) {
            const starsEl = document.createElement('span');
            starsEl.className = 'pcp-slot-stars';
            starsEl.textContent = c.stars;
            btn.appendChild(starsEl);
          }

          btn.addEventListener('click', () => {
            openCrystalDetailModal(c, crystalId, () => {
              setSlot(workingItems, eq.key, i, null);
              renderEditorGrid(workingItems, currentSnap, catalog, selectedKeys);
            });
          });

          const removeBtn = document.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'pcp-slot-remove';
          removeBtn.title = 'Remove from slot';
          removeBtn.textContent = '×';
          removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setSlot(workingItems, eq.key, i, null);
            renderEditorGrid(workingItems, currentSnap, catalog, selectedKeys);
          });
          btn.appendChild(removeBtn);
        } else {
          btn.className = 'pcp-slot-btn empty' + (i >= (eq.poweredCount || eq.slotCount) ? ' standby' : '');
          if (i >= (eq.poweredCount || eq.slotCount)) btn.title = 'Dormant: this gear does not power this position yet';
          btn.addEventListener('click', () => {
            openCrystalPicker(catalog, usedIds, (chosenId) => {
              setSlot(workingItems, eq.key, i, chosenId);
              renderEditorGrid(workingItems, currentSnap, catalog, selectedKeys);
            }, closedTypesOf(ids, catalog));      // what the slot can still take: the same list the game's own picker would give it
          });
        }
        slotsWrap.appendChild(btn);
      }
      card.appendChild(slotsWrap);
      grid.appendChild(card);
    });

    const orphanWrap = document.getElementById('pcpOrphanSection');
    const currentKeys = new Set(currentSnap.map((e) => e.key));
    const orphans = workingItems.filter((i) => !currentKeys.has(i.key) && i.crystalIds.length);
    orphanWrap.innerHTML = '';
    if (orphans.length) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'margin-top:16px; color:var(--muted); font-size:13px;';
      hdr.textContent = 'Saved for a slot that was not found (an old icon-based preset, or a slot the game removed). Kept as-is; remove if you no longer want them:';
      orphanWrap.appendChild(hdr);
      orphans.forEach((o) => {
        const row = document.createElement('div');
        row.className = 'pcp-orphan-row';
        const img = document.createElement('img');
        img.src = o.icon || (String(o.key).indexOf('slot:') === 0 ? '' : o.key);
        const label = document.createElement('span');
        label.textContent = slotLabelOf(o) + ': ' + o.crystalIds.length + ' crystal(s)';
        const rm = mkBtn('pcp-btn-danger', 'Remove', () => {
          const idx = workingItems.indexOf(o);
          if (idx >= 0) workingItems.splice(idx, 1);
          renderEditorGrid(workingItems, currentSnap, catalog, selectedKeys);
        });
        row.appendChild(img);
        row.appendChild(label);
        row.appendChild(rm);
        orphanWrap.appendChild(row);
      });
    }
  }

  // NOTE: async now, same reason as renderPresetList — needs a context doc
  // before it has any equipment/catalog data to build the grid from. The
  // modal is shown immediately with a loading placeholder so it doesn't
  // feel unresponsive while the fetch is in flight.
  async function openEditor(preset) {
    const modal = document.getElementById('pcpEditorModal');
    document.getElementById('pcpEditorName').textContent = preset.name;
    document.getElementById('pcpFreeCounter').textContent = '';
    document.getElementById('pcpEditorGrid').innerHTML = '<div class="empty-state">Loading current equipment…</div>';
    document.getElementById('pcpOrphanSection').innerHTML = '';
    modal.classList.add('show');

    const working = JSON.parse(JSON.stringify(preset));

    let ctxDoc;
    try {
      ctxDoc = await getContextDoc(false, BUILD_IDS.includes(working.build) ? working.build : 'pve');
    } catch (err) {
      document.getElementById('pcpEditorGrid').innerHTML =
        '<div class="empty-state">Could not reach the Power Crystals page to read current equipment. Check your connection and try again.</div>';
      return;
    }

    const currentSnap = scanEquipmentSnapshot(ctxDoc);
    const catalog = scanCrystalCatalog(ctxDoc);

    const selectedKeys = new Set(
      Array.isArray(working.selectedKeys)
        ? working.selectedKeys.filter((key) => currentSnap.some((eq) => eq.key === key))
        : currentSnap
            .filter((eq) => {
              const item = working.items.find((i) => i.key === eq.key);
              return item && item.crystalIds.length > 0;
            })
            .map((eq) => eq.key)
    );

    document.getElementById('pcpEditorName').textContent = working.name;
    renderEditorGrid(working.items, currentSnap, catalog, selectedKeys);

    document.getElementById('pcpEditorAutoAssign').onclick = () => {
      if (!selectedKeys.size) { notify('Select at least one equipment piece first.', false); return; }
      const result = computeBestAssignmentForCards(working.items, currentSnap, catalog, selectedKeys);
      renderEditorGrid(working.items, currentSnap, catalog, selectedKeys);
      notify(
        result.assignedCount
          ? 'Auto-assigned best crystals to ' + result.assignedCount + ' item(s).'
          : 'No crystals were available to assign.',
        !!result.assignedCount
      );
    };

    document.getElementById('pcpEditorSave').onclick = () => {
      working.selectedKeys = Array.from(selectedKeys);
      working.updatedAt = Date.now();
      const list = loadPresets();
      working.items.forEach((it) => {   // positions describe the crystals as captured: once a slot is edited they no longer do
        const was = (preset.items || []).find((o) => o.key === it.key);
        if (it.positions && !(was && JSON.stringify(was.crystalIds) === JSON.stringify(it.crystalIds))) delete it.positions;
      });
      const idx = list.findIndex((p) => p.id === working.id);
      if (idx >= 0) list[idx] = working; else list.push(working);
      savePresets(list);
      renderPresetList();
      closePcpModal('pcpEditorModal');
      notify('Saved preset "' + working.name + '".', true);
    };
  }

  let pcpPanel = null, pcpHome = null;

  function buildUI() {
    injectStyles();

    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="pcp-modal" id="pcpModal">
        <div class="pcp-modal-card" style="max-width:640px;">
          <div class="pcp-modal-head">
            <h3 class="pcp-modal-title">Crystal Presets</h3>
            <button type="button" class="pcp-close-btn" data-pcp-close="pcpModal">&times;</button>
          </div>
          <div id="pcpCurrent"></div>
          <div id="pcpList"></div>
          <div class="pcp-confirm-actions" style="margin-top:16px;">
            <button type="button" class="pcp-btn pcp-btn-soft" id="pcpRefreshBtn" title="Re-fetch current equipment from the Power Crystals page">⟳ Refresh</button>
            <div style="flex:1 1 auto;"></div>
            <button type="button" class="pcp-btn pcp-btn-soft" id="pcpNewBlank">+ New Preset</button>
            <button type="button" class="pcp-btn pcp-btn-success" id="pcpCaptureBtn" title="Save the crystals linked right now as a preset">Capture</button>
          </div>
        </div>
      </div>

      <div class="pcp-modal" id="pcpEditorModal">
        <div class="pcp-modal-card" style="max-width:820px;">
          <div class="pcp-modal-head">
            <h3 class="pcp-modal-title">Edit Preset — <span id="pcpEditorName"></span></h3>
            <button type="button" class="pcp-close-btn" data-pcp-close="pcpEditorModal">&times;</button>
          </div>
          <div id="pcpFreeCounter" class="pcp-free-counter"></div>
          <div id="pcpEditorGrid" class="pcp-editor-grid"></div>
          <div id="pcpOrphanSection"></div>
          <div class="pcp-confirm-actions" style="margin-top:16px;">
            <button type="button" class="pcp-btn pcp-btn-soft" id="pcpEditorAutoAssign">⚡ Auto-assign Best (Selected)</button>
            <div style="flex:1 1 auto;"></div>
            <button type="button" class="pcp-btn pcp-btn-soft" data-pcp-close="pcpEditorModal">Cancel</button>
            <button type="button" class="pcp-btn pcp-btn-success" id="pcpEditorSave">Save Preset</button>
          </div>
        </div>
      </div>

      <div class="pcp-modal" id="pcpCaptureModal">
        <div class="pcp-modal-card" style="max-width:420px;">
          <div class="pcp-modal-head">
            <h3 class="pcp-modal-title" style="font-size:20px;">Capture Current Crystals</h3>
            <button type="button" class="pcp-close-btn" data-pcp-close="pcpCaptureModal">&times;</button>
          </div>
          <div class="pcp-modal-sub">Which quickset's crystals do you want to save? Every slot is saved with each crystal in its position.</div>
          <div class="pcp-set-choice">
            <button type="button" class="pcp-btn" data-capture-build="pve"></button>
            <button type="button" class="pcp-btn" data-capture-build="attack"></button>
            <button type="button" class="pcp-btn" data-capture-build="defense"></button>
          </div>
        </div>
      </div>

      <div class="pcp-modal" id="pcpRestoreModal">
        <div class="pcp-modal-card" style="max-width:420px;">
          <div class="pcp-modal-head">
            <h3 class="pcp-modal-title" id="pcpRestoreTitle" style="font-size:20px;">Restore preset to:</h3>
            <button type="button" class="pcp-close-btn" data-pcp-close="pcpRestoreModal">&times;</button>
          </div>
          <div class="pcp-modal-sub">Crystals stay on equipment slots, so the gear in them doesn't matter. That quickset is made to match the preset: crystals that aren't in it get unlinked, and the other two quicksets are not touched.</div>
          <div class="pcp-set-choice">
            <button type="button" class="pcp-btn" data-restore-build="pve"></button>
            <button type="button" class="pcp-btn" data-restore-build="attack"></button>
            <button type="button" class="pcp-btn" data-restore-build="defense"></button>
          </div>
        </div>
      </div>

      <div class="pcp-modal" id="pcpPickerModal">
        <div class="pcp-modal-card">
          <div class="pcp-modal-head">
            <h3 class="pcp-modal-title">Choose a Crystal</h3>
            <button type="button" class="pcp-close-btn" data-pcp-close="pcpPickerModal">&times;</button>
          </div>
          <div id="pcpPickerBody"></div>
        </div>
      </div>

      <div class="pcp-modal" id="pcpDetailModal">
        <div class="pcp-modal-card" style="max-width:520px;">
          <div class="pcp-modal-head">
            <h3 class="pcp-modal-title" id="pcpDetailTitle">Crystal</h3>
            <button type="button" class="pcp-close-btn" data-pcp-close="pcpDetailModal">&times;</button>
          </div>
          <div id="pcpDetailBody"></div>
          <div class="pcp-confirm-actions" style="margin-top:16px;">
            <button type="button" class="pcp-btn pcp-btn-soft" data-pcp-close="pcpDetailModal">Close</button>
            <button type="button" class="pcp-btn pcp-btn-danger" id="pcpDetailRemoveBtn">Remove from Slot</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);

    // The main presets panel is shown by Core's floating-button system (the 💎 button) instead of
    // its own modal. It's built here, parked in a hidden holder so getElementById() keeps
    // working, and moved into Core's panel when the button is clicked.
    const mainModal = wrap.querySelector('#pcpModal');
    pcpPanel = document.createElement('div');
    pcpPanel.id = 'pcpPanel';
    mainModal.querySelectorAll('.pcp-modal-card > :not(.pcp-modal-head)').forEach((n) => pcpPanel.appendChild(n));
    mainModal.remove();
    pcpHome = document.createElement('div');
    pcpHome.style.display = 'none';
    pcpHome.appendChild(pcpPanel);
    document.body.appendChild(pcpHome);

    document.body.addEventListener('click', (e) => {
      const restoreBtn = e.target.closest('[data-restore-build]');
      if (restoreBtn && activeRestorePreset) {
        const p = activeRestorePreset; activeRestorePreset = null;
        closePcpModal('pcpRestoreModal');
        restorePreset(p, { target: restoreBtn.getAttribute('data-restore-build'), confirmed: true });   // picking the quickset IS the confirmation (it still asks if the preset is only partly readable)
        return;
      }
      const capBtn = e.target.closest('[data-capture-build]');
      if (capBtn) { closePcpModal('pcpCaptureModal'); captureCurrent(capBtn.getAttribute('data-capture-build')); return; }
      const closeBtn = e.target.closest('[data-pcp-close]');
      if (closeBtn) closePcpModal(closeBtn.getAttribute('data-pcp-close'));
      if (!e.target.closest('.pcp-menu-dropdown') && !e.target.closest('.pcp-menu-btn')) {
        const menu = document.getElementById('pcpSharedMenu');
        if (menu) menu.classList.remove('open');
        presetMenuMountedFor = null;
      }
    });

    ['pcpEditorModal', 'pcpPickerModal', 'pcpDetailModal', 'pcpRestoreModal', 'pcpCaptureModal'].forEach((id) => {
      document.getElementById(id).addEventListener('click', (e) => {
        if (e.target.id === id) closePcpModal(id);
      });
    });

    document.getElementById('pcpRefreshBtn').addEventListener('click', () => renderPresetList(true));
    document.getElementById('pcpCaptureBtn').addEventListener('click', () => {
      if (captureViewedOn()) { captureCurrent(selectedSet()); return; }
      const pick = selectedSet();   // the tab you are looking at in the Current card is the one offered first
      document.querySelectorAll('#pcpCaptureModal [data-capture-build]').forEach((btn) => {
        const b = btn.getAttribute('data-capture-build');
        const n = curData && curData[b] ? curData[b].count : null;
        btn.textContent = BUILD_LABEL[b] + (n != null ? '  \u00b7  ' + n + ' crystal' + (n === 1 ? '' : 's') : '');
        btn.className = 'pcp-btn' + (b === pick ? ' pcp-btn-success' : '');
      });
      document.getElementById('pcpCaptureModal').classList.add('show');
    });

    document.getElementById('pcpNewBlank').addEventListener('click', () => {
      const name = prompt('Name this new preset:', 'Preset ' + (loadPresets().length + 1));
      if (name == null) return;
      openEditor({ id: makePresetId(), name: name.trim() || 'Untitled preset', build: selectedSet(), items: [], updatedAt: Date.now() });
    });

  }

  buildUI();

  // Register the floating 💎 button + panel with Core.
  Core.float.add({
    id: 'crystal-presets', title: 'Crystal Presets', icon: '💎', order: 10,
    render(el) { el.replaceChildren(pcpPanel); },
    onShow() { document.dispatchEvent(new Event('pcp:show')); renderPresetList(); },
    onHide() { if (pcpHome && pcpPanel) pcpHome.appendChild(pcpPanel); },
  });

  // ---- Public API for other addons ---------------------------------------------------------------------------------------
  // Offered through Core capabilities (see guides/REFERENCE.md §9, "Capabilities"). The SAME contract for every preset addon (gear, crystal, pet):
  //   Core.call('preset.crystal.list')                          -> [{ id, name }]   (cheap and synchronous: Core.cap('preset.crystal.list')())
  //   Core.call('preset.crystal.apply', id, { silent, target }) -> Promise<{ ok, message }>   re-equips the crystals; never asks for confirmation
  //   apply never throws: a problem comes back as { ok: false, message }.
  // The older way keeps working: Core.get('crystal-presets').list() / .apply(id, opts) is the same object.
  const crystalApi = {
    list: () => loadPresets().map((p) => ({ id: p.id, name: p.name })),
    async apply(id, o) {
      const p = loadPresets().find((x) => String(x.id) === String(id));
      if (!p) return { ok: false, message: 'preset not found' };
      lastSay = null;
      try { await restorePreset(p, Object.assign({}, o, { silent: true })); }
      catch (e) { return { ok: false, message: 'failed: ' + ((e && e.message) || e) }; }
      const s = lastSay;
      return s ? { ok: s.ok !== false, message: s.msg } : { ok: false, message: 'no result' };
    },
  };
  Core.module({
    id: 'crystal-presets', name: 'Crystal Presets',
    provides: {
      'preset.crystal.list':  { fn: crystalApi.list,  doc: 'saved crystal presets', returns: '[{ id, name }]' },
      'preset.crystal.apply': { fn: crystalApi.apply, doc: 'equip a crystal preset (no confirm dialog)', args: '(id)', returns: 'Promise<{ ok, message }>' },
    },
    init() { return crystalApi; },
  });
})();
