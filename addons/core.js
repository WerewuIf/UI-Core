/* core.js - the Core loader itself. NOT a userscript: the tiny core.user.js in Tampermonkey downloads this file,
 * caches it, runs it, and swaps in new versions on the next page load (exactly like the addons). */

/* =============================================================================
 * Core — the ONLY userscript you install.
 *
 *  1. Set CONFIG.manifest below to the raw URL of your addons.json.
 *  2. Open the site: every addon that has a panel gets its OWN floating button
 *     (💎 Crystals, ⚔️ Gear, 🐾 Pets, …) and a ⚙️ button manages the addon list.
 *  3. Addons are plain .js files at URLs, listed in addons.json (or added with the
 *     ⚙️ button). No separate userscripts to install.
 *
 * Addon file API (everything hangs off the global `Core`, which is in scope in addon code):
 *   Core.float.add({ id, title, icon, order, width, render(el, Core, api), onShow, onHide })
 *                                  -> floating button + panel.   (or { id, icon, title, onClick } = button only)
 *   Core.float.open(id) · close(id) · closeAll() · refresh(id) · remove(id)
 *   Core.module({ id, name, icon, version, match, deps, early, float, init(Core, ctx) { return api } })
 *   Core.net.{fetchText,fetchDoc,fetchJson,post,invalidate,invalidateOn,watch}
 *   Core.model.{define,get,peek,feed,stale,snapshot,watch,writes,status}   (api 6) one parsed, versioned copy of each page, shared by every addon and tab
 *   Core.tx.{run,busy,idle,recovery,recover,orphan,dismiss,cancel,autoRecover,status}   (api 6) one locked, journaled write lane per domain ('loadout')
 *   Core.pages.{inventory,pets,crystals,stats,pvp,quests,battlePass,dungeons,define}
 *   Core.cookies.withMode · Core.player.id() · Core.state · Core.store · Core.on/once/emit
 *   Core.dom.{watch,when,ready} · Core.ui.{toast,modal,menu,h,btn,css}
 *   Core.potions.{stamina,hp,use,find}  (one shared, coordinated potion user: sidebar first, inventory as fallback)
 *   Core.me.get() (stamina, gold, gems, level, exp, server clock) · Core.me.apply / addExp / fromAttack / ingest / sync (feed it newer numbers) · Core.clock (server time zone: weekday, is('mon'), isAfter('14:30'), at(...))
 *   Core.auth.{check,pageState,isSignedOut,ensure,login,register,setCredentials,status}  session check + automatic sign-back-in
 *   Core.compact(n) -> "3.3B" · Core.parseNum("3.3B") -> 3300000000
 * Full reference with examples: REFERENCE.md in the repo.
 * ========================================================================== */
(function (root) {
  'use strict';

  // >>> Raw URL of addons.json
  const CONFIG = { manifest: 'https://raw.githubusercontent.com/WerewuIf/UI-Core/main/addons.json' };

  const API = 7;   // 7: Core.realm (one account per runner tab: per-account locks / buses / keys), Core.runners, Core.store.at.  6: Core.model (shared parsed page data) + Core.tx (cross-tab locked, journaled write lane).  5: capabilities (Core.call / cap / caps / has / when, `provides`).  4: Core.auth.  3: Core.potions, Core.me.apply / addExp / fromAttack / ingest / sync
  if (root.Core && root.Core.__isCore) {
    if (root.Core.apiLevel < API) console.warn('[Core] an older core (api ' + root.Core.apiLevel + ') is already loaded; this script wants ' + API + '.');
    return;
  }

  // Core only ever starts in a real page of the game. A document that is not http(s) (the empty about:blank a frame has before it navigates, srcdoc, blob:) is not
  // one, and neither is a frame that Core.runners made for ANOTHER account but that was not asked to be a runner (no core_profile in its address): started there, Core
  // would act as the user's own account inside a frame meant for someone else, and the real runner start would never run. This holds whichever loader version started us.
  try {
    const proto = root.location && root.location.protocol, fe = root.frameElement;
    const runnerFrame = !!(fe && /^core-runner-/.test(String(fe.id || ''))), asked = !!new URLSearchParams(root.location.search).get('core_profile');
    if ((proto !== 'http:' && proto !== 'https:') || (runnerFrame && !asked)) {
      try { console.warn('[Core] not starting in this document (' + (proto !== 'http:' && proto !== 'https:' ? 'it is not an http(s) page' : 'a runner frame without core_profile') + ')'); } catch (_) { /* */ }
      return;
    }
  } catch (_) { /* a frame we cannot even look at is not ours either way */ }

  const TAB = Math.random().toString(36).slice(2);

  // ---- realm: one account's RUNNER tab is  <any page>?core_profile=<pid>  (see GOALS.md) -----------------------------------------------
  // Everything the browser shares between tabs by NAME (Web Locks, BroadcastChannel buses, the two single-account storage keys) is
  // suffixed with "@<pid>" in a runner, so two accounts' tabs in one browser never elect, hear or overwrite each other. Without the
  // parameter nothing changes: rn(x) === x, and no lock is touched.
  const REALM = (() => { try { return new URLSearchParams(root.location.search).get('core_profile') || ''; } catch (_) { return ''; } })();
  const rn = (name) => (REALM ? name + '@' + REALM : name);
  if (REALM && root.navigator && root.navigator.locks && !root.navigator.locks.__coreRealm) {
    // ONE place covers Core.lock, Core.tab, Core.auth, Core.cookies, Core.potions, Core.tx and any addon's raw navigator.locks.request.
    const L = root.navigator.locks, orig = L.request.bind(L);
    try {
      Object.defineProperty(L, 'request', { configurable: true, value: function (name, ...rest) { return orig(rn(String(name)), ...rest); } });
      Object.defineProperty(L, '__coreRealm', { configurable: true, value: REALM });
    } catch (_) { /* a browser that will not let us: the realm's locks stay shared, and Core.realm.probe() says so */ }
  }
  const warn = (...a) => console.warn('[Core]', ...a);
  const dlog = (...a) => { if (Core.debug) console.log('[Core]', ...a); };

  // Turns a ".../main/..." raw.githubusercontent.com URL into the newest commit's immutable URL, so GitHub's CDN
  // (cache-control: max-age=300; a ?query does NOT bypass it) cannot answer with an old copy. It costs one GitHub API
  // call (60 per hour per IP when not logged in), so only a manual "Check for updates" asks for it (fresh = true);
  // automatic checks keep the plain branch URL (at most ~5 minutes old). If the lookup fails, the plain URL is used and
  // window.__coreShaError says why, so the update check can report it instead of claiming "up to date".
  let shaJob = null, shaAt = 0;
  function latestSha() {
    if (shaJob && Date.now() - shaAt < 10000) return shaJob;   // one lookup is shared by everything in the same check
    shaAt = Date.now();
    const job = root.fetch('https://api.github.com/repos/WerewuIf/UI-Core/commits/main', { headers: { Accept: 'application/vnd.github.sha' }, cache: 'no-cache' })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is rate-limiting update lookups (60 per hour per IP)' : 'GitHub API HTTP ' + r.status);
        const sha = (await r.text()).trim();
        if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('unexpected reply from the GitHub API');
        return sha;
      });
    job.catch(() => { if (shaJob === job) shaJob = null; });   // a failed lookup is never reused
    return (shaJob = job);
  }
  async function pinned(url, fresh) {
    if (!fresh) return url;
    try {
      const sha = await latestSha();
      root.__coreShaError = null;
      return url.replace(/(raw\.githubusercontent\.com\/WerewuIf\/UI-Core\/)(?:refs\/heads\/)?main\//, '$1' + sha + '/');
    } catch (err) { root.__coreShaError = String((err && err.message) || err); return url; }
  }

  /* ------------------------------------------------------------- utils --- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const fmt = (n) => Number(n || 0).toLocaleString();
  const int = (s) => parseInt(String(s ?? '').replace(/[^\d-]/g, ''), 10) || 0;
  // Short number: 3303348038 -> "3.3B", 3100000 -> "3.1M", 12345 -> "12.3K". Max 3 significant digits
  // (2 decimals under 10, 1 under 100, none from 100), trailing zeros dropped, K/M/B/T.
  //   o.min  smallest size that gets abbreviated (default 1e3). Below it you get the plain rounded number with
  //          thousands separators, e.g. compact(2279, { min: 1e6 }) -> "2,279".
  // Rounding that reaches the next unit moves up to it: 999950 -> "1M" (not "1000K").
  const SUFFIXES = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  function compact(n, o) {
    n = Number(n) || 0;
    if (!isFinite(n)) return String(n);
    const a = Math.abs(n), min = o && o.min != null ? o.min : 1e3;
    if (a < 1e3 || a < min) return Math.round(n).toLocaleString();
    const scale = (lim) => { const v = a / lim; return Number(v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)); };
    for (let i = 0; i < SUFFIXES.length; i++) {
      if (a < SUFFIXES[i][0]) continue;
      let r = scale(SUFFIXES[i][0]), s = SUFFIXES[i][1];
      if (r >= 1000 && i > 0) { r = scale(SUFFIXES[i - 1][0]); s = SUFFIXES[i - 1][1]; }
      return (n < 0 ? '-' : '') + r + s;
    }
    return String(Math.round(n));
  }
  // The reverse: "3303348.038K" -> 3303348038, "3.3B" -> 3300000000, "2,345" -> 2345. 0 when there is no number.
  // A suffix only counts when it is not the start of a word ("5 bars" is 5, not 5B).
  const PARSE_MULT = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
  function parseNum(x) {
    const m = /(\d[\d.,]*|\.\d+)\s*([KMBT])?(?![A-Za-z])/i.exec(String(x ?? ''));
    return m ? (Math.round(parseFloat(m[1].replace(/,/g, '')) * (PARSE_MULT[(m[2] || '').toUpperCase()] || 1)) || 0) : 0;
  }
  function parseJson(raw) {
    const t = String(raw ?? '').replace(/^\uFEFF/, '').trim();
    try { return JSON.parse(t); } catch (_) { /* fall through */ }
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (_) { /* ignore */ } }
    return null;
  }
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach((c) => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return el;
  }

  /* --------------------------------------------------------- event bus --- */
  const handlers = new Map();
  const bc = root.BroadcastChannel ? new root.BroadcastChannel(rn('core-bus')) : null;
  function dispatch(evt, data) {
    const set = handlers.get(evt);
    if (set) [...set].forEach((fn) => { try { fn(data, evt); } catch (e) { warn('handler for "' + evt + '" threw', e); } });
  }
  function on(evt, fn) { let s = handlers.get(evt); if (!s) handlers.set(evt, s = new Set()); s.add(fn); return () => s.delete(fn); }
  function off(evt, fn) { const s = handlers.get(evt); if (s) s.delete(fn); }
  function once(evt, fn) { const un = on(evt, (d, e) => { un(); fn(d, e); }); return un; }
  function emit(evt, data, o) {
    dispatch(evt, data);
    if (o && o.shared && bc) { try { bc.postMessage({ evt, data, from: TAB }); } catch (_) { /* not cloneable */ } }
  }
  if (bc) bc.onmessage = (e) => { const m = e.data; if (m && m.from !== TAB) dispatch(m.evt, m.data); };

  /* ------------------------------------------------------------ player --- */
  let pidCache = null;
  // Player id, from the most to least reliable place. Pages differ: most have the sidebar link,
  // but e.g. the event map has no sidebar and only exposes the id in its #ecConfig JSON.
  const player = {
    id() {
      if (REALM) return REALM;                 // a runner IS this account, whatever the written page says
      if (pidCache) return pidCache;
      let pid = null;
      try {
        const link = document.querySelector('.side-drawer a[href*="player.php?pid="]');
        const m = link && /pid=(\d+)/.exec(link.getAttribute('href') || '');
        if (m) pid = m[1];
        if (!pid && root.expPotionSettings && root.expPotionSettings.userId) pid = String(root.expPotionSettings.userId);
        if (!pid) {
          const ec = document.getElementById('ecConfig');
          const u = ec && JSON.parse(ec.textContent || '{}').userId;
          if (u) pid = String(u);
        }
      } catch (_) { /* fall through to the remembered id */ }
      if (pid) { pidCache = pid; try { localStorage.setItem(rn('core:lastPid'), pid); } catch (_) { /* */ } return pid; }
      try { return localStorage.getItem(rn('core:lastPid')) || 'default'; } catch (_) { return 'default'; }
    },
    // Who am I: { id, name, level, avatar } read from the sidebar block (.small-user); level falls back to the top bar.
    // id is null when unknown; name / level / avatar are null on pages without the sidebar. avatar is an absolute URL.
    info() {
      const box = document.querySelector('.side-drawer .small-user');
      const txt = (sel) => { const e = box && box.querySelector(sel); return e ? e.textContent.trim() : ''; };
      const lv = parseInt((txt('.small-level') || (document.querySelector('.gtb-level') || {}).textContent || '').replace(/[^\d]/g, ''), 10);
      const img = box && box.querySelector('.small-ava img');
      const id = player.id();
      return { id: id === 'default' ? null : id, name: txt('.small-name') || null, level: lv || null, avatar: (img && img.src) || null };
    },
  };

  /* ------------------------------------------------------------- state --- */
  const stateData = {};
  const state = {
    get: (k, d) => (k in stateData ? stateData[k] : d),
    set(k, v) { const old = stateData[k]; if (old === v) return v; stateData[k] = v; dispatch('state:' + k, { value: v, old }); return v; },
    update(k, fn) { return state.set(k, fn(stateData[k])); },
    watch(k, cb) { return on('state:' + k, (p) => cb(p.value, p.old)); },
  };

  /* ----------------------------------------------------------- storage --- */
  // localStorage is small (about 5 MB for the WHOLE site, shared by every script on it) and it fills up: the saved copies of Core and
  // of every addon (hundreds of KB each) sit next to presets, journals and settings. When a write did not fit, the page used to carry on
  // with the OLD value and an update "saved" nowhere, with no word about why. So, for every script on the page:
  //   1. A write that does not fit first clears what can simply be downloaded again (a Core copy known to crash, the last-good Core copy,
  //      saved addon code, the addon list), least harm first, then tries once more. Presets, journals, settings and logins are NEVER touched.
  //   2. Core.store values that still do not fit are kept in IndexedDB (far more room) and read back from there on every load.
  //   3. Core.storage.report() / describe() say how full it is and what fills it, so a "storage full" message can name the cause.
  // Switch the automatic clean-up off with localStorage['core:nopatch'] = '1'.
  const storage = (() => {
    const ls = (() => { try { return root.localStorage; } catch (_) { return null; } })();
    const proto = root.Storage && root.Storage.prototype;
    const rawSet = proto && proto.setItem, rawRemove = proto && proto.removeItem;
    let noPatch = false; try { noPatch = !!(ls && ls.getItem('core:nopatch')); } catch (_) { /* storage blocked */ }
    const isQuota = (e) => !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
    const sizeOf = (k, v) => String(k).length + String(v == null ? '' : v).length;
    const kb = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
    const api = { runsHere: () => false };   // the addon loader sets this: does that addon run on this page?
    let last = null, noticeAt = 0;
    const cleared = [];

    // What a key is, and how safe it is to delete. tier < 0 = never deleted; a lower tier goes first.
    function kindOf(k) {
      let m;
      if (k === 'coreboot:bad') return { tier: 0, what: 'Core copy that crashed', who: '' };
      if (k === 'coreboot:good') return { tier: 1, what: 'Core last-good copy', who: '' };
      if (k === 'coreboot:code') return { tier: -1, what: 'Core saved copy', who: '' };
      if ((m = /^core:code:(.+)$/.exec(k))) return { tier: api.runsHere(m[1]) ? 4 : 2, what: 'addon code', who: m[1] };
      if (k === 'core:manifest') return { tier: 3, what: 'addon list', who: '' };
      if (/^core:/.test(k)) return { tier: -1, what: 'Core data', who: k.replace(/^core:(\d+:)?/, '') };
      return { tier: -1, what: 'saved data', who: k.length > 30 ? k.slice(0, 30) + '\u2026' : k };
    }
    const label = (x) => x.who ? x.what + ' \u00b7 ' + x.who : x.what;

    function notice(msg, kind) {
      warn(msg);
      if (Date.now() - noticeAt < 300000) return;
      noticeAt = Date.now();
      try { ready.then(() => ui.toast(msg, kind === 'ok', 9000)); } catch (_) { /* no UI yet: the console line is enough */ }
    }

    // Frees at least `need` characters from what can be downloaded again. Returns how many were freed.
    function reclaim(need, protect) {
      if (!ls || !rawRemove) return 0;
      const c = [];
      try {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i); if (k === protect) continue;
          const t = kindOf(k); if (t.tier < 0) continue;
          c.push({ k, t, n: sizeOf(k, ls.getItem(k)) });
        }
      } catch (_) { return 0; }
      c.sort((a, b) => a.t.tier - b.t.tier || b.n - a.n);
      let freed = 0; const gone = [];
      for (const x of c) {
        if (freed >= need) break;
        try { rawRemove.call(ls, x.k); freed += x.n; gone.push(x); } catch (_) { /* leave it */ }
      }
      if (gone.length) {
        gone.forEach((x) => cleared.push({ key: x.k, chars: x.n, at: Date.now() }));
        if (cleared.length > 40) cleared.splice(0, cleared.length - 40);
        const names = gone.map(label).join(', ');
        notice('Browser storage was full \u2014 cleared ' + kb(freed) + ' of saved copies that download again when needed (' + names + ').', 'ok');
      }
      return freed;
    }

    // Every localStorage.setItem on the page, by any script, now clears space and retries once when the quota is hit.
    if (proto && rawSet && !noPatch) {
      proto.setItem = function (k, v) {
        try { const r = rawSet.call(this, k, v); if (this === ls) forgetOverflow(k); return r; } catch (err) {
          if (this !== ls || !isQuota(err)) throw err;
          let old = 0; try { old = sizeOf(k, ls.getItem(k)); } catch (_) { /* */ }
          last = { key: String(k), chars: sizeOf(k, v), at: Date.now() };
          if (reclaim(Math.max(0, sizeOf(k, v) - old) + 1024, String(k)) > 0) {
            try { const r = rawSet.call(this, k, v); forgetOverflow(k); return r; } catch (e2) { err = e2; }
          }
          last.stillFull = true;
          notice('Browser storage is full and could not save \u201c' + label(kindOf(String(k))) + '\u201d. ' + describe(3));
          throw err;
        }
      };
    }

    // A value that anything writes straight into localStorage, or removes from it, is the newer truth: an older overflow copy of the same key
    // must not keep shadowing it (read() prefers the overflow copy), or a removed value would come back and an updated one would revert.
    // Never throws: it runs right after a write that already succeeded.
    function forgetOverflow(k) {
      try { k = String(k); if (ovf.size && ovf.has(k)) { ovf.delete(k); idbDel(k); tell(k, null); } } catch (_) { /* */ }
    }
    if (proto && rawRemove && !noPatch) {
      proto.removeItem = function (k) { const r = rawRemove.call(this, k); if (this === ls) forgetOverflow(k); return r; };
    }
    const rawClear = proto && proto.clear;
    if (proto && rawClear && !noPatch) {
      proto.clear = function () { const r = rawClear.call(this); if (this === ls) { try { [...ovf.keys()].forEach(forgetOverflow); } catch (_) { /* */ } } return r; };
    }

    function report() {
      const items = []; let total = 0;
      try {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i), n = sizeOf(k, ls.getItem(k)), t = kindOf(k); total += n;
          items.push({ key: k, chars: n, what: t.what, who: t.who, reclaimable: t.tier >= 0 });
        }
      } catch (_) { /* storage blocked */ }
      items.sort((a, b) => b.chars - a.chars);
      const byKind = {}; items.forEach((x) => { byKind[x.what] = (byKind[x.what] || 0) + x.chars; });
      return { chars: total, size: kb(total), items, byKind, overflow: [...ovf.keys()], overflowChars: [...ovf.values()].reduce((n, v) => n + String(v == null ? '' : v).length, 0), code: code.stats(), lastFailure: last, cleared: cleared.slice() };
    }
    function describe(n) {
      const r = report();
      return 'This site\u2019s browser storage holds about ' + r.size + ' (browsers allow around 5 MB). Biggest: '
        + r.items.slice(0, n || 4).map((x) => label(x) + ' ' + kb(x.chars)).join('; ') + '.';
    }

    /* Overflow: Core.store values that do not fit in localStorage live in IndexedDB. They are loaded into memory before any
       addon runs (see startAddons), so Core.store.get() stays synchronous. */
    const ovf = new Map();                       // full key -> JSON text
    let idbWarned = false;
    const hasIdb = () => { try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch (_) { return false; } };
    const dbs = new Map();                      // database name -> Promise<IDBDatabase>
    function idbOpen(name, store) {
      name = name || 'core-storage'; store = store || 'kv';
      const hit = dbs.get(name); if (hit) return hit;
      const pr = new Promise((res, rej) => {
        let r; try { r = indexedDB.open(name, 1); } catch (e) { rej(e); return; }
        r.onupgradeneeded = () => { try { r.result.createObjectStore(store); } catch (_) { /* exists */ } };
        r.onsuccess = () => {
          const db = r.result;
          db.onversionchange = () => { try { db.close(); } catch (_) { /* */ } dbs.delete(name); };   // never block another tab's upgrade
          db.onclose = () => dbs.delete(name);
          res(db);
        };
        r.onerror = () => rej(r.error || new Error('indexedDB open failed'));
        r.onblocked = () => rej(new Error('indexedDB blocked'));
      }).catch((e) => { dbs.delete(name); throw e; });
      dbs.set(name, pr); return pr;
    }
    function idbRun(mode, fn, name, store) {
      store = store || 'kv';
      return idbOpen(name, store).then((db) => new Promise((res, rej) => {
        let out; const t = db.transaction(store, mode);
        t.oncomplete = () => res(out);
        t.onerror = t.onabort = () => rej(t.error || new Error('indexedDB transaction failed'));
        out = fn(t.objectStore(store));
      }));
    }
    const idbFail = (what, e) => { if (!idbWarned) { idbWarned = true; warn('IndexedDB ' + what + ' failed; overflow data is kept in memory for this page only', e); } };
    const idbPut = (k, raw) => (hasIdb() ? idbRun('readwrite', (st) => { st.put(raw, k); }).catch((e) => idbFail('write', e)) : Promise.resolve());
    const idbDel = (k) => (hasIdb() ? idbRun('readwrite', (st) => { st.delete(k); }).catch((e) => idbFail('delete', e)) : Promise.resolve());

    const loaded = (async () => {
      if (!hasIdb()) return;
      try {
        const rk = {};
        await idbRun('readonly', (st) => { rk.k = st.getAllKeys(); });
        const want = (rk.k.result || []).filter((k) => !/^big:/.test(k));      // (the big: values are read on demand, not here)
        if (want.length) {
          const rv = {};
          await idbRun('readonly', (st) => { want.forEach((k) => { rv[k] = st.get(k); }); });
          want.forEach((k) => { if (!ovf.has(k) && rv[k].result != null) ovf.set(k, rv[k].result); });   // a value saved since start is newer: keep it
        }
      } catch (e) { idbFail('read', e); }
    })();

    /* The saved copy of every addon (about 2.2 MB of text, more than half of what localStorage allows for the whole site) lives in its own
       IndexedDB database instead. Records are kept as plain objects (no JSON round trip of a 600 KB string) and read into memory once
       at start, so Core's loader still reads them synchronously. If IndexedDB is not available, the old localStorage copy is used as before.
       Copies that older versions left in localStorage are moved across the first time (the newer of the two wins), freeing that space. */
    const CODE_DB = 'core-code', mem = new Map();
    let codeOk = false;
    const lsCode = (id) => { try { return JSON.parse(ls.getItem('core:code:' + id) || 'null'); } catch (_) { return null; } };
    const lsCodeIds = () => { const ids = []; try { for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.indexOf('core:code:') === 0) ids.push(k.slice(10)); } } catch (_) { /* */ } return ids; };
    const rmLs = (id) => { try { (rawRemove ? rawRemove.call(ls, 'core:code:' + id) : ls.removeItem('core:code:' + id)); } catch (_) { /* */ } };
    const codeLoaded = (async () => {
      if (!hasIdb()) return;
      try {
        const rq = {};
        await idbRun('readonly', (st) => { rq.k = st.getAllKeys(); rq.v = st.getAll(); }, CODE_DB, 'code');
        (rq.k.result || []).forEach((k, i) => { const v = rq.v.result[i]; if (v && typeof v === 'object' && v.code) mem.set(String(k), v); });
        codeOk = true;
      } catch (e) { idbFail('code read', e); return; }
      for (const id of lsCodeIds()) {                       // one-time move of the old localStorage copies
        const old = lsCode(id), cur = mem.get(id);
        try {
          if (old && old.code && (!cur || (old.ts || 0) > (cur.ts || 0))) {
            await idbRun('readwrite', (st) => { st.put(old, id); }, CODE_DB, 'code');
            mem.set(id, old);
          }
          rmLs(id);                                         // only after the copy is safely in IndexedDB (or a newer one already was)
        } catch (e) { idbFail('code migration', e); break; }
      }
    })();
    const code = {
      peek: (id) => mem.get(String(id)) || null,           // synchronous: what was read at start or saved since
      saved: () => codeOk,
      // Resolves true once the copy is saved somewhere that survives a reload. Never rejects.
      async put(id, rec) {
        id = String(id);
        if (codeOk) {
          try { await idbRun('readwrite', (st) => { st.put(rec, id); }, CODE_DB, 'code'); mem.set(id, rec); rmLs(id); return true; }
          catch (e) { idbFail('code write', e); }
        }
        try { ls.setItem('core:code:' + id, JSON.stringify(rec)); mem.set(id, rec); return true; } catch (_) { return false; }
      },
      async del(id) {
        id = String(id); mem.delete(id); rmLs(id);
        if (codeOk) { try { await idbRun('readwrite', (st) => { st.delete(id); }, CODE_DB, 'code'); } catch (e) { idbFail('code delete', e); } }
      },
      // A runner tab does not need the saved source text once its addons have started (measured: ~4 MB of a ~10.5 MB heap per runner). The record
      // stays (url / version / time) but its `code` is emptied, so every reader treats it as "nothing saved here": no refresh is started from it and a
      // late start of an addon fetches again. Nothing is written to IndexedDB: the copies there are shared and stay as they are.
      release() { mem.forEach((v, k) => { if (v && v.code) mem.set(k, Object.assign({}, v, { code: '' })); }); },
      legacy: (id) => lsCode(id),                          // a copy still in localStorage (IndexedDB unavailable or not read yet)
      ids: () => [...new Set([...mem.keys(), ...lsCodeIds()])],   // every addon that has a saved copy, wherever it is kept
      stats() { let chars = 0; mem.forEach((v) => { chars += (v.code || '').length; }); return { where: codeOk ? 'IndexedDB' : 'localStorage', count: mem.size, chars }; },
    };

    const bc = (() => { try { return typeof BroadcastChannel === 'function' ? new BroadcastChannel('core:storage') : null; } catch (_) { return null; } })();
    if (bc) bc.onmessage = (ev) => {
      const m = ev && ev.data; if (!m || typeof m.key !== 'string') return;
      if (m.raw == null) ovf.delete(m.key); else ovf.set(m.key, m.raw);
      if (api.onExternal) api.onExternal(m.key, m.raw == null ? (ls ? ls.getItem(m.key) : null) : m.raw);
    };
    const tell = (key, raw) => { try { if (bc) bc.postMessage({ key, raw }); } catch (_) { /* */ } };

    // The text last saved under `key`: the overflow copy when there is one (it is always the newer), else localStorage.
    function read(key) { if (ovf.has(key)) return ovf.get(key); try { return ls.getItem(key); } catch (_) { return null; } }
    // Saves `raw`. Returns 'local' (normal), 'overflow' (IndexedDB) or 'memory' (nowhere to put it: kept for this page only).
    function save(key, raw) {
      try {
        ls.setItem(key, raw);
        if (ovf.has(key)) { ovf.delete(key); idbDel(key); tell(key, null); }
        return 'local';
      } catch (_) { /* did not fit even after clearing: IndexedDB below */ }
      ovf.set(key, raw);
      tell(key, raw);
      idbPut(key, raw);
      if (!hasIdb()) notice('Browser storage is full and IndexedDB is not available, so \u201c' + label(kindOf(key)) + '\u201d is only kept until this page closes. ' + describe(3));
      return hasIdb() ? 'overflow' : 'memory';
    }

    // Plain async key/value for big things an addon would rather not put in localStorage at all (a journal, a cache).
    const idb = {
      async get(k) { if (!hasIdb()) return undefined; const rq = {}; await idbRun('readonly', (st) => { rq.r = st.get('big:' + k); }); const v = rq.r.result; return v == null ? undefined : JSON.parse(v); },
      async set(k, v) { if (!hasIdb()) throw new Error('IndexedDB is not available'); const raw = JSON.stringify(v); await idbRun('readwrite', (st) => { st.put(raw, 'big:' + k); }); return v; },
      async del(k) { if (hasIdb()) await idbRun('readwrite', (st) => { st.delete('big:' + k); }); },
      async keys() { if (!hasIdb()) return []; const rq = {}; await idbRun('readonly', (st) => { rq.r = st.getAllKeys(); }); return (rq.r.result || []).filter((k) => /^big:/.test(k)).map((k) => k.slice(4)); },
    };

    async function estimate() {   // what the browser itself says: whole-origin usage (localStorage + IndexedDB) and whether it may evict
      const n = root.navigator && root.navigator.storage, out = {};
      try { if (n && n.estimate) { const e = await n.estimate(); out.usage = e.usage; out.quota = e.quota; } } catch (_) { /* */ }
      try { if (n && n.persisted) out.persistent = await n.persisted(); } catch (_) { /* */ }
      return out;
    }
    return Object.assign(api, { ready: Promise.all([loaded, codeLoaded]).then(() => {}), read, save, reclaim, report, describe, idb, isQuota, code, estimate });
  })();

  /* ------------------------------------------------------------- store --- */
  // One JSON blob per namespace. opts.key lets you keep an existing localStorage
  // key (string or () => string) so current presets keep working untouched.
  const storeKeys = new Map();
  function store(ns, o = {}) {
    const keyOf = () => (o.key ? (typeof o.key === 'function' ? o.key() : o.key) : 'core:' + player.id() + ':' + ns);
    const fresh = () => (o.def === undefined ? undefined : JSON.parse(JSON.stringify(o.def)));
    const api = {
      get() { try { const raw = storage.read(keyOf()); return raw == null ? fresh() : JSON.parse(raw); } catch (_) { return fresh(); } },
      // Saved in localStorage; if that is full (after clearing what can be downloaded again) it goes to IndexedDB instead, and get() reads it from there.
      set(v) { try { storage.save(keyOf(), JSON.stringify(v)); } catch (e) { warn('store write failed', ns, e); } dispatch('store:' + ns, v); return v; },
      update(fn) { const cur = api.get(); const r = fn(cur); return api.set(r === undefined ? cur : r); },
      watch: (cb) => on('store:' + ns, cb),
    };
    storeKeys.set(ns, keyOf);
    return api;
  }
  const atWatch = new Map();   // key -> Set(cb): watchers made by store.at()
  const fireStore = (key, text) => {
    storeKeys.forEach((keyOf, ns) => {
      if (keyOf() !== key) return;
      let v; try { v = text == null ? undefined : JSON.parse(text); } catch (_) { return; }
      dispatch('store:' + ns, v);
    });
    const w = atWatch.get(key);
    if (w && w.size) { let v; try { v = text == null ? undefined : JSON.parse(text); } catch (_) { return; } [...w].forEach((cb) => { try { cb(v); } catch (e) { warn('store.at watcher threw', e); } }); }
  };
  root.addEventListener('storage', (e) => fireStore(e.key, storage.read(e.key) != null && e.newValue != null ? storage.read(e.key) : e.newValue));
  // Core.store.at(pid, ns, { def })  another account's store: the SAME blob Core.store(ns) keeps for that player ('core:<pid>:<ns>').
  // This is how an account's tab reads or changes another account's settings (copy / send, the Auto flag, the master log). A write made
  // here reaches that account's runner through the browser's own `storage` event, so its Core.store(ns).watch fires with no extra channel.
  //   get() · set(v) · update(fn) · watch(cb) -> unsubscribe     (watch also fires for writes made in this tab)
  store.at = function (pid, ns, o = {}) {
    const key = 'core:' + pid + ':' + ns;
    const fresh = () => (o.def === undefined ? undefined : JSON.parse(JSON.stringify(o.def)));
    const api = {
      key,
      get() { try { const raw = storage.read(key); return raw == null ? fresh() : JSON.parse(raw); } catch (_) { return fresh(); } },
      set(v) { const text = JSON.stringify(v); try { storage.save(key, text); } catch (e) { warn('store.at write failed', key, e); } fireStore(key, text); return v; },
      update(fn) { const cur = api.get(); const r = fn(cur); return api.set(r === undefined ? cur : r); },
      watch(cb) { let w = atWatch.get(key); if (!w) atWatch.set(key, w = new Set()); w.add(cb); return () => w.delete(cb); },
    };
    return api;
  };
  storage.onExternal = fireStore;      // another tab moved a value to / from IndexedDB

  /* --------------------------------------------------------------- net --- */
  const net = (() => {
    const cache = new Map();   // key -> { ts, p, href }
    const rules = [];          // { when, body, drop[] }
    const watchers = [];       // { re, method, cb }
    const abs = (u) => new URL(u, root.location.origin).href;

    // The cache holds whole pages as text, and a long session meets thousands of different URLs (one per corpse, wave, mob...). Over CACHE_MAX
    // entries the finished ones older than 5 minutes go, then the least recently used finished ones; a request still in flight is never dropped.
    const CACHE_MAX = 150;
    function sweep() {
      const t = Date.now();
      for (const [k, e] of cache) if (e.settled && t - e.ts > 300000) cache.delete(k);
      for (const [k, e] of cache) { if (cache.size <= CACHE_MAX) break; if (e.settled) cache.delete(k); }
    }
    // Cached, de-duplicated GET. Same URL in flight = same promise, no 2nd request.
    //   ttl   ms to reuse (default 30s)   force  skip cache
    //   key   custom cache key (use when `via` changes what the server returns)
    //   via   fn(run) => Promise   wrap the request (e.g. Core.cookies.withMode)
    function fetchText(url, o = {}) {
      const href = abs(url);
      const key = o.key || href;
      const hit = cache.get(key);
      if (!o.force && hit && Date.now() - hit.ts < (o.ttl ?? 30000)) return hit.p;
      const run = () => root.fetch(href, { credentials: 'include', cache: 'no-store' })
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
      const entry = { ts: Date.now(), href, p: o.via ? o.via(run) : run(), settled: false };
      cache.delete(key); cache.set(key, entry);                 // (re-inserted: the Map's order is then oldest-used first)
      if (cache.size > CACHE_MAX) sweep();
      entry.p.then((text) => { entry.settled = true; textHooks.forEach((fn) => { try { fn(href, text, entry.ts); } catch (e) { warn('onText hook threw', e); } }); }, () => { entry.settled = true; if (cache.get(key) === entry) cache.delete(key); });
      return entry.p;
    }
    // Everything fetched for real over the network (never a cache hit) is shown to these listeners: fn(href, text, startedAtMs).
    // Core.me uses it to learn the player's numbers from any page that was just fetched, so a fresh fetch beats a stale page.
    const textHooks = [];
    const onText = (fn) => { textHooks.push(fn); return () => { const i = textHooks.indexOf(fn); if (i >= 0) textHooks.splice(i, 1); }; };
    // A fresh Document per call (parsing is cheap, the network round trip isn't),
    // so one addon mutating its copy can't corrupt another's.
    const fetchDoc = (url, o) => fetchText(url, o).then((html) => new DOMParser().parseFromString(html, 'text/html'));
    const fetchJson = (url, o) => fetchText(url, o).then(parseJson);

    // Form POST. Goes through the hooked fetch, so cache invalidation rules fire.
    async function post(url, params, o = {}) {
      const body = params instanceof URLSearchParams ? params : new URLSearchParams(params || {});
      const res = await root.fetch(abs(url), {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, o.json ? { Accept: 'application/json' } : {}),
        body: body.toString(),
        credentials: 'include',
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text, json: parseJson(text) };
    }

    function dropLocal(spec) {
      if (!spec) return;
      if (spec.all) { cache.clear(); return; }
      const re = spec.re ? new RegExp(spec.re, spec.f || '') : null;
      for (const [k, e] of cache) {
        if (re ? (re.test(k) || re.test(e.href)) : (k.includes(spec.s) || e.href.includes(spec.s))) cache.delete(k);
      }
    }
    on('net:invalidate', dropLocal);
    // Drops matching entries in this tab AND every other tab.
    function invalidate(p) {
      const spec = p == null ? { all: true } : typeof p === 'string' ? { s: p } : { re: p.source, f: p.flags.replace(/[gy]/g, '') };
      emit('net:invalidate', spec, { shared: true });
    }

    // "when a POST hits `when`, forget cached pages matching `drop`"
    function invalidateOn(when, drop, bodyMatch) { rules.push({ when, body: bodyMatch || null, drop: [].concat(drop) }); }
    invalidateOn(/\/inventory_ajax\.php/, [/\/inventory\.php/, /\/pets\.php/]);
    invalidateOn(/\/use_item\.php|\/user_heal_potion\.php/, [/\/inventory\.php/, /\/stats\.php/]);
    invalidateOn(/\/power_crystals\.php/, /\/power_crystals\.php/);
    invalidateOn(/\/pet_link_action\.php|\/pet_sigil_action\.php/, /\/pets\.php/);
    invalidateOn(/\/adventurers_(accept|finish|giveup|donate)/, /\/adventurers_guild\.php/);

    // Read responses of matching requests without touching what the page receives.
    function watch(re, cb, o = {}) { const w = { re, cb, method: o.method && o.method.toUpperCase() }; watchers.push(w); return () => { const i = watchers.indexOf(w); if (i >= 0) watchers.splice(i, 1); }; }

    function onResponse(url, method, body, res) {
      let href; try { href = abs(url); } catch (_) { return; }
      if (method !== 'GET' && method !== 'HEAD') {
        rules.forEach((r) => { if (r.when.test(href) && (!r.body || r.body.test(body || ''))) r.drop.forEach(invalidate); });
      }
      dispatch('net:response', { url: href, method, body, status: res.status, ok: res.ok });
      watchers.forEach((w) => {
        if (!w.re.test(href) || (w.method && w.method !== method)) return;
        res.clone().text().then((text) => w.cb({ url: href, method, body, status: res.status, ok: res.ok, text, json: parseJson(text) })).catch(() => {});
      });
    }

    // The ONE global Core touches: window.fetch, so it can see the SITE's own POSTs (to forget stale cached pages and to learn new
    // stamina). It is a Proxy, so the function still looks and behaves like the browser's (name, length, toString, `this`), the
    // request itself is passed through untouched (same headers, referrer, credentials, mode) and the page gets the very same promise back.
    // Nothing is looked at unless the request is to THIS site AND matches a watch() / invalidateOn() pattern: another userscript's
    // traffic, third-party calls and everything else never has its URL kept, its body read or an event fired for it.
    // Honest limit: any wrapper shows up as the "initiator" frame in DevTools' Network tab for every fetch; to avoid even that,
    // set localStorage['core:nohook'] = '1' (then watch / invalidateOn rules stay silent and Core.me relies on its own fetches).
    const interested = (href) => rules.some((r) => r.when.test(href)) || watchers.some((w) => w.re.test(href));
    function observe(input, init, p) {
      let url = typeof input === 'string' ? input : (input && input.url) || String(input), u;
      try { u = new URL(url, root.location.href); } catch (_) { return; }
      if (u.origin !== root.location.origin || !interested(u.href)) return;
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const body = init && typeof init.body === 'string' ? init.body : null;
      p.then((res) => { try { onResponse(u.href, method, body, res); } catch (e) { warn(e); } }, () => {});
    }
    let noHook = false; try { noHook = !!root.localStorage.getItem('core:nohook'); } catch (_) { /* storage blocked: hook as usual */ }
    if (root.fetch && !root.__coreFetchHooked && !noHook) {
      root.__coreFetchHooked = true;
      root.fetch = new Proxy(root.fetch, {
        apply(target, thisArg, args) {
          const p = Reflect.apply(target, thisArg, args);   // exactly what the page asked for, returned as-is
          try { observe(args[0], args[1], p); } catch (_) { /* never break anyone's own fetch */ }
          return p;
        },
      });
    }

    return { fetchText, fetchDoc, fetchJson, post, invalidate, invalidateOn, watch, onText, parseJson, get cacheSize() { return cache.size; } };
  })();

  /* ------------------------------------------------------------- pages --- */
  // Returns the LIVE document when you're already on that page, otherwise a
  // cached fetched copy. Pass {fetch:true} to force the fetched copy, {force:true} to bypass cache.
  const samePath = (p) => root.location.pathname.replace(/\/+$/, '') === p;
  function pageFn(path, param, dflt) {
    if (!param) return (o = {}) => (samePath(path) && !o.fetch ? Promise.resolve(document) : net.fetchDoc(path, o));
    return (val = dflt, o = {}) => {
      const onIt = samePath(path) && (new URLSearchParams(root.location.search).get(param) || dflt) === val;
      return onIt && !o.fetch ? Promise.resolve(document) : net.fetchDoc(path + '?' + param + '=' + encodeURIComponent(val), o);
    };
  }
  const pages = {
    inventory: pageFn('/inventory.php', 'set', 'attack'),   // set: attack | pvp_attack | defense
    pets: pageFn('/pets.php', 'team', 'attack'),            // team: attack | pvp_attack | defense
    crystals: pageFn('/power_crystals.php'),
    stats: pageFn('/stats.php'),
    pvp: pageFn('/pvp.php'),
    quests: pageFn('/adventurers_guild.php'),
    battlePass: pageFn('/battle_pass.php'),
    dungeons: pageFn('/guild_dungeon.php'),
    define: pageFn,
  };

  /* --------------------------------------------------------------- dom --- */
  let domReady = false;
  const ready = new Promise((r) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r, { once: true }) : r()));
  const dom = (() => {
    const subs = new Set();
    let mo = null, timer = null;
    function flush() {
      subs.forEach((s) => {
        if (s.until && Date.now() > s.until) { subs.delete(s); return; }
        try { s.fn(); } catch (e) { warn('dom.watch callback threw', e); }
      });
      if (!subs.size && mo) { mo.disconnect(); mo = null; }
    }
    function start() {
      if (mo) return;
      mo = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(flush, 50); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
    // fn must be idempotent. Runs once now, then debounced after any DOM change.
    // opts: { for: ms to stop watching, immediate: false }
    function watch(fn, o = {}) {
      const s = { fn, until: o.for ? Date.now() + o.for : 0 };
      subs.add(s); start();
      if (o.immediate !== false) { try { fn(); } catch (e) { warn(e); } }
      return () => subs.delete(s);
    }
    function when(sel, timeout = 15000) {
      return new Promise((res) => {
        const found = document.querySelector(sel);
        if (found) return res(found);
        const t = setTimeout(() => { un(); res(null); }, timeout);
        const un = watch(() => { const e = document.querySelector(sel); if (e) { clearTimeout(t); un(); res(e); } }, { immediate: false });
      });
    }
    return { watch, when, ready };
  })();

  /* ----------------------------------------------------------- cookies --- */
  // hide_dead_monsters / show_dead_bosses_only are browser-wide; swapping them for a
  // fetch must be serialized across ALL tabs and restored even if a tab dies mid-fetch.
  const cookies = (() => {
    const LOCK = 'guild-suite-monster-cookies', BACKUP = rn('guildSuiteCookieBackup');
    const NAMES = ['hide_dead_monsters', 'show_dead_bosses_only'];
    const MODES = { alive: { hide_dead_monsters: '1', show_dead_bosses_only: '0' }, dead: { hide_dead_monsters: '0', show_dead_bosses_only: '1' }, all: { hide_dead_monsters: '0', show_dead_bosses_only: '0' } };
    const get = (n) => { const m = document.cookie.match(new RegExp('(^|;\\s*)' + n + '\\s*=\\s*([^;]+)')); return m ? m[2] : null; };
    const set = (n, v) => { document.cookie = n + '=' + v + '; Path=/; SameSite=Lax'; };
    const restore = (snap) => NAMES.forEach((n) => set(n, snap[n] == null ? '0' : snap[n]));
    const recoverStale = () => {
      try { const raw = localStorage.getItem(BACKUP); if (raw) restore(JSON.parse(raw)); } catch (_) { /* */ }
      try { localStorage.removeItem(BACKUP); } catch (_) { /* */ }
    };
    const locked = (fn) => (navigator.locks && navigator.locks.request ? navigator.locks.request(LOCK, fn) : fn());
    function withMode(mode, fn) {
      return locked(async () => {
        recoverStale();
        const snap = {}; NAMES.forEach((n) => { snap[n] = get(n); });
        try { localStorage.setItem(BACKUP, JSON.stringify(snap)); } catch (_) { /* */ }
        const want = MODES[mode] || MODES.alive;
        NAMES.forEach((n) => set(n, want[n]));
        try { return await fn(); } finally { restore(snap); try { localStorage.removeItem(BACKUP); } catch (_) { /* */ } }
      });
    }
    const recover = () => locked(async () => recoverStale());
    recover().catch(() => {});
    return { withMode, recover };
  })();
  if (!root.__gsCookies) root.__gsCookies = cookies; // legacy name some old scripts check

  /* ---------------------------------------------------------------- ui --- */
  const ui = (() => {
    const CSS = `
      .core-modal{position:fixed;inset:0;background:rgba(6,10,18,.86);display:none;align-items:center;justify-content:center;padding:20px}
      .core-modal.show{display:flex}
      .core-modal-card{width:100%;max-height:90vh;overflow:auto;scrollbar-width:none;-ms-overflow-style:none;box-sizing:border-box;background:linear-gradient(180deg,rgba(24,34,56,.98),rgba(14,20,34,.98));border:1px solid rgba(255,255,255,.08);border-radius:22px;box-shadow:0 26px 60px rgba(0,0,0,.38);padding:22px;color:#eef3ff;font-family:Arial,sans-serif}
      .core-modal-card::-webkit-scrollbar{display:none;width:0;height:0}
      /* While any modal is open the page behind it must not scroll (and its scrollbar must not show beside the modal). */
      html:has(.core-modal.show,.pcp-modal.show,.gp-modal.show,.pp-modal.show),
      html:has(.core-modal.show,.pcp-modal.show,.gp-modal.show,.pp-modal.show) body{overflow:hidden !important}
      .core-modal-card,.pcp-modal-card,.gp-modal-card,.pp-modal-card,.pcp-editor-grid,.pcp-picker-grid,.gp-picker-grid,.pp-picker-grid{overscroll-behavior:contain}
      .core-modal-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}
      .core-modal-title{margin:0;font-size:22px}
      .core-close{width:38px;height:38px;border-radius:12px;border:none;background:#18223a;color:#fff;font-size:20px;cursor:pointer}
      .core-footer{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;align-items:center}
      .core-footer:empty{display:none}
      .core-spacer{flex:1 1 auto}
      .core-btn{border:none;cursor:pointer;color:#fff;background:linear-gradient(135deg,#3657a7,#4b6dd0);padding:9px 14px;border-radius:12px;font:700 13px Arial,sans-serif;box-shadow:0 8px 18px rgba(41,72,155,.28)}
      .core-btn:hover{filter:brightness(1.06)}
      .core-btn:disabled{opacity:.5;cursor:not-allowed}
      .core-btn-soft{background:linear-gradient(135deg,#222d49,#2b3859);box-shadow:none}
      .core-btn-success{background:linear-gradient(135deg,#217f5b,#33b57f)}
      .core-btn-danger{background:linear-gradient(135deg,#7b3040,#b4465c)}
      .core-empty{padding:30px 18px;text-align:center;color:#9caad0;background:rgba(255,255,255,.02);border:1px dashed rgba(255,255,255,.08);border-radius:16px}
      .core-menu{position:fixed;z-index:2147483000;background:#171e33;border:1px solid rgba(255,255,255,.1);border-radius:12px;box-shadow:0 12px 28px rgba(0,0,0,.45);min-width:150px;padding:6px;display:none}
      .core-menu.open{display:block}
      .core-menu-item{display:block;width:100%;text-align:left;background:none;border:none;color:#e7ecff;padding:8px 10px;border-radius:8px;font:13px Arial,sans-serif;cursor:pointer}
      .core-menu-item:hover{background:rgba(255,255,255,.06)}
      .core-menu-item.danger{color:#ff8a97}
      #core-toast{position:fixed;top:20px;right:20px;z-index:2147483001;max-width:420px;padding:12px 20px;border-radius:10px;color:#fff;font:600 14px Arial,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.4);white-space:pre-line;display:none;cursor:pointer}
      #core-dock{position:fixed;z-index:99990;display:flex;gap:10px;flex-direction:row-reverse}
      /* The floating buttons that open each panel: an exact copy of the game's own
         .quickset-drawer-trigger / .battle-drawer-trigger buttons (the rounded ⚔️ and 🧪 ones). */
      .core-dock-btn,.core-btn,.core-close,.core-menu-item{margin:0}
.core-dock-btn{display:flex;align-items:center;justify-content:center;gap:6px;background:#24263a;border:1px solid #2f324d;box-shadow:0 10px 24px rgba(0,0,0,.6);border-radius:12px;color:#fff;cursor:pointer;font-weight:700;font-size:14px;line-height:1.2;padding:10px 12px}
      .core-dock-btn:active{transform:scale(.97)}
      .core-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
      .core-input{box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid #2b3859;background:#0d1322;color:#eef3ff;font:13px Arial,sans-serif}
      .core-dim{color:#9caad0;font-size:12px;overflow-wrap:anywhere}
      /* Building blocks for an addon's OWN panel on a game page (3.20): same look as Core's windows. */
      .core-card{box-sizing:border-box;background:linear-gradient(180deg,rgba(24,34,56,.98),rgba(14,20,34,.98));border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:12px 14px;color:#eef3ff;font:13px Arial,sans-serif;box-shadow:0 10px 26px rgba(0,0,0,.28)}
      .core-card-h{display:flex;align-items:center;gap:8px;font-weight:800;font-size:14px}
      .core-seg{display:inline-flex;flex-wrap:wrap;gap:3px;padding:3px;background:#0d1322;border:1px solid #2b3859;border-radius:12px}
      .core-seg button{border:none;background:none;color:#9caad0;font:700 12px Arial,sans-serif;padding:6px 10px;border-radius:9px;cursor:pointer;margin:0}
      .core-seg button:hover{color:#fff}
      .core-seg button[aria-pressed="true"]{background:linear-gradient(135deg,#3657a7,#4b6dd0);color:#fff}
      .core-check{display:inline-flex;align-items:center;gap:6px;font:13px Arial,sans-serif;color:#eef3ff;cursor:pointer;margin:0}
      .core-check input{width:16px;height:16px;margin:0;accent-color:#5b7cff;cursor:pointer}
      .core-field{display:flex;flex-direction:column;gap:3px;min-width:0}
      .core-field>label{font-size:11px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:#9caad0}
      .core-link{background:none;border:none;color:#8fa6ff;cursor:pointer;font:700 12px Arial,sans-serif;padding:2px 4px}
      .core-link:hover{text-decoration:underline}
      .core-err{color:#ff8a97;font-size:12px;margin-top:3px}
      .core-pill{font:800 10px Arial,sans-serif;letter-spacing:.03em;text-transform:uppercase;border-radius:999px;padding:2px 8px;border:1px solid rgba(255,255,255,.15);color:#9caad0}
      .core-pill-ok{color:#8ee6a8;border-color:rgba(46,204,113,.4);background:rgba(46,204,113,.1)}
      .core-pill-error{color:#ff8a97;border-color:rgba(255,107,122,.4);background:rgba(255,107,122,.1)}
      .core-pill-loading{color:#ffd978;border-color:rgba(255,217,120,.4)}
      /* NO scrollbar here: the modal card is the one and only scroller (like the original modals). */
      .core-float-pane{min-width:0}
      .core-addon{display:grid;grid-template-columns:32px 16px minmax(0,1fr) 104px 92px;gap:7px;align-items:center;padding:7px 8px;background:#11192d;border:1px solid rgba(255,255,255,.06);border-radius:10px;margin-bottom:5px;min-width:0;box-sizing:border-box}
      .core-addon-main{min-width:0;overflow-wrap:anywhere;line-height:1.25}
      .core-addon-name{font-weight:800;line-height:1.25;font-size:12.5px}
      .core-addon-meta{display:flex;flex-direction:column;align-items:flex-end;justify-content:center;gap:3px;min-width:0;width:104px;box-sizing:border-box}
      .core-addon-meta .core-pill{white-space:nowrap;min-width:64px;text-align:center;box-sizing:border-box}
      .core-addon-actions{display:grid;grid-template-columns:30px 28px 28px;gap:3px;align-items:center;justify-content:end;min-width:0}
      .core-addon-actions>.core-btn{width:100%;min-width:0;box-sizing:border-box;white-space:nowrap;padding:0}
      .core-addon-settings{width:30px;min-width:30px;height:28px;display:flex;align-items:center;justify-content:center;font-size:16px;line-height:1;border-radius:8px;box-shadow:none!important}
      .core-addon-actions>.core-btn.core-addon-settings{background:#222d49;border:1px solid #344467}
      .core-addon-slot{display:block;width:100%;height:28px;box-sizing:border-box}
      .core-addon-slot.option{width:30px}
      .core-addon-slot.delete{width:28px}
      .core-addon-actions .core-grip{width:28px;height:28px}
      .core-addon.core-placeholder{opacity:.35;border-style:dashed;border-color:rgba(110,168,255,.6)}
      .core-ghost{position:fixed;z-index:2147483002;margin:0 !important;box-sizing:border-box;pointer-events:none;will-change:transform;transform:scale(1.015);
        background:#17213a;border-color:rgba(110,168,255,.55);box-shadow:0 16px 34px rgba(0,0,0,.55)}
      html.core-dragging .core-modal,html.core-dragging .core-modal *{cursor:grabbing !important;user-select:none !important;-webkit-user-select:none !important}
      .core-addon-ico{flex:0 0 auto;width:32px;height:32px;display:flex;align-items:center;justify-content:center;font-size:16px;
        background:#24263a;border:1px solid #2f324d;border-radius:9px}
      .core-addon-ico.none{background:none;border:1px dashed rgba(255,255,255,.18);color:#6d7aa3;font-size:13px}
      .core-addon-main>.core-dim{font-size:10px;line-height:1.2;margin-top:2px}
      @media(max-width:720px){.core-addon{grid-template-columns:30px 16px minmax(0,1fr) 96px;gap:6px;padding:7px}.core-addon-main{grid-column:3;grid-row:1}.core-addon-meta{grid-column:3;grid-row:2;width:auto;flex-direction:row;align-items:center;justify-content:flex-start;flex-wrap:wrap}.core-addon-actions{grid-column:4;grid-row:1 / span 2;grid-template-columns:28px 26px 26px;gap:2px}.core-addon-slot.option{width:28px}.core-addon-slot.delete{width:26px}.core-addon-ico{width:30px;height:30px}}
      @media(max-width:430px){.core-addon{grid-template-columns:26px 15px minmax(0,1fr) 57px;gap:5px;padding:6px}.core-addon-actions{grid-column:4;grid-row:1 / span 2;grid-template-columns:28px 26px;gap:2px}.core-addon-actions>.core-btn.core-btn-danger,.core-addon-actions>.core-addon-slot.delete{display:none}.core-addon-meta{font-size:10px}.core-addon-meta .core-pill{min-width:58px}.core-addon-ico{width:26px;height:26px}.core-addon-main>.core-dim{display:none}}
      .core-grip{flex:0 0 auto;width:32px;height:36px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;
        border-radius:9px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;outline:none}
      .core-grip i{display:block;width:16px;height:2px;border-radius:2px;background:#7f8ab8;transition:background .12s}
      .core-grip:hover{background:rgba(255,255,255,.07)}
      .core-grip:hover i,.core-grip:focus-visible i{background:#fff}
      .core-grip:focus-visible{box-shadow:0 0 0 2px rgba(110,168,255,.55)}
      .core-order{margin:0 0 16px}
      .core-order-btns{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}
      .core-order-chip{display:inline-flex;align-items:center;justify-content:center;min-width:40px;padding:8px 10px;background:#24263a;border:1px solid #2f324d;border-radius:12px;box-shadow:0 4px 10px rgba(0,0,0,.35);font-size:16px;line-height:1.2;cursor:default;transition:transform .12s}
      .core-order-chip:hover{transform:translateY(-1px)}
    `;
    let baseDone = false;
    const modals = new Map(), openStack = [];
    let z = 100000;

    function css(id, text) {
      const sid = 'core-css-' + id;
      const host = document.head || document.documentElement;
      if (!host) { ready.then(() => css(id, text)); return; }   // earlier than <html> exists: wait
      if (document.getElementById(sid)) return;
      host.appendChild(h('style', { id: sid }, text));
    }
    function base() {
      if (baseDone) return; baseDone = true;
      css('base', CSS);
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openStack.length) openStack[openStack.length - 1].close(); }, true);
      document.addEventListener('click', (e) => { if (!e.target.closest('.core-menu') && !e.target.closest('[data-core-menu-anchor]')) closeMenu(); }, true);
    }

    const btn = (label, kind, onClick) => h('button', { class: 'core-btn' + (kind ? ' core-btn-' + kind : ''), type: 'button', onclick: onClick }, label);

    // ui.toast(msg, ok = true, ms = 3000). Safe to call before <body> exists.
    function toast(msg, ok = true, ms = 3000, onClick = null) {
      if (!document.body) { ready.then(() => toast(msg, ok, ms, onClick)); return; }
      base();
      let el = document.getElementById('core-toast');
      if (!el) { el = h('div', { id: 'core-toast' }); document.body.appendChild(el); }
      el.onclick = () => { el.style.display = 'none'; if (onClick) onClick(); };
      el.textContent = msg;
      el.style.background = ok ? '#2ecc71' : '#e74c3c';
      el.style.display = 'block';
      clearTimeout(el._t);
      if (ms) el._t = setTimeout(() => { el.style.display = 'none'; }, ms);
    }

    // ui.modal({ id, title, width, body: Node|string, actions:[{label,kind,onClick,close}], onClose })
    // Calling it again with the same id returns the same instance. Later opens stack on top.
    function modal(o = {}) {
      if (o.id && modals.has(o.id)) return modals.get(o.id);
      base();
      const titleEl = h('h3', { class: 'core-modal-title' }, o.title || '');
      const body = h('div', { class: 'core-modal-body' });
      const foot = h('div', { class: 'core-footer' });
      const el = h('div', { class: 'core-modal' },
        h('div', { class: 'core-modal-card', style: { maxWidth: (o.width || 760) + 'px' } },
          h('div', { class: 'core-modal-head' }, titleEl, h('button', { class: 'core-close', type: 'button', onclick: () => m.close() }, '\u00d7')),
          body, foot));
      // Click-outside closes only if the press STARTED on the backdrop too. Selecting text by dragging out of a field
      // and releasing over the backdrop fires a click on the backdrop (common ancestor) and used to close the dialog.
      let downOnBackdrop = false;
      el.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === el; });
      el.addEventListener('click', (e) => { if (e.target === el && downOnBackdrop) m.close(); });
      const m = {
        el, body, foot,
        setTitle: (t) => { titleEl.textContent = t; },
        setBody(b) { body.replaceChildren(); if (typeof b === 'string') body.innerHTML = b; else if (b) body.append(b); },
        setActions(list) {
          foot.replaceChildren(...(list || []).map((a) => a.spacer ? h('div', { class: 'core-spacer' }) : btn(a.label, a.kind, async (e) => { if (a.onClick) await a.onClick(e, m); if (a.close) m.close(); })));
        },
        get isOpen() { return el.classList.contains('show'); },
        open() {
          // Attach SYNCHRONOUSLY when <body> exists: addons render into the modal right after
          // open(), and document.getElementById() can't see nodes in a detached subtree.
          const go = () => {
            if (!el.isConnected) document.body.appendChild(el);
            el.style.zIndex = ++z; el.classList.add('show');
            if (!openStack.includes(m)) openStack.push(m);
            if (o.onOpen) o.onOpen(m);
          };
          if (document.body) go(); else ready.then(go);
          return m;
        },
        close() {
          if (!m.isOpen) return;
          el.classList.remove('show');
          const i = openStack.indexOf(m); if (i >= 0) openStack.splice(i, 1);
          if (o.onClose) o.onClose(m);
        },
      };
      if (o.body) m.setBody(o.body);
      m.setActions(o.actions);
      if (o.id) modals.set(o.id, m);
      return m;
    }

    let menuEl = null, menuFor = null, menuPinned = false, menuHideT = 0;
    function closeMenu() {
      clearTimeout(menuHideT); menuPinned = false;
      if (menuEl) menuEl.classList.remove('open');
      if (menuFor) menuFor.removeAttribute('data-core-menu-anchor');
      menuFor = null;
    }
    function showMenu(anchor, items) {
      if (!menuEl) {
        menuEl = h('div', { class: 'core-menu' }); document.body.appendChild(menuEl);
        // hover menus: the pointer can travel from the anchor onto the menu without it closing
        menuEl.addEventListener('mouseenter', () => clearTimeout(menuHideT));
        menuEl.addEventListener('mouseleave', () => armMenuHide());
      }
      menuFor = anchor; anchor.setAttribute('data-core-menu-anchor', '');
      menuEl.replaceChildren(...items.map((it) => h('button', { class: 'core-menu-item' + (it.danger ? ' danger' : ''), type: 'button', onclick: (e) => { e.stopPropagation(); closeMenu(); it.onClick(); } }, it.label)));
      const r = anchor.getBoundingClientRect();
      Object.assign(menuEl.style, { top: (r.bottom + 6) + 'px', right: (root.innerWidth - r.right) + 'px', left: 'auto' });
      menuEl.classList.add('open');
    }
    // ui.menu(anchorEl, [{label, onClick, danger}]) — toggles a dropdown under anchorEl.
    function menu(anchor, items) {
      base();
      const same = menuEl && menuEl.classList.contains('open') && menuFor === anchor;
      closeMenu();
      if (same) return;
      showMenu(anchor, items);
    }
    // Closes shortly after the pointer has left both the anchor and the menu. A menu opened by a click stays until
    // you pick, click away or press Esc.
    function armMenuHide() {
      clearTimeout(menuHideT);
      menuHideT = setTimeout(() => {
        if (menuPinned || !menuEl || !menuFor) return;
        if (menuFor.matches(':hover') || menuEl.matches(':hover')) return;
        closeMenu();
      }, 220);
    }
    // ui.hoverMenu(anchorEl, items | () => items) — like ui.menu, but a mouse only has to hover the anchor to open it.
    // A click (the way touch screens use it) opens it and keeps it open; clicking again closes it.
    function hoverMenu(anchor, items) {
      const get = () => (typeof items === 'function' ? items() : items);
      const isOpen = () => !!(menuEl && menuEl.classList.contains('open') && menuFor === anchor);
      if (root.matchMedia && root.matchMedia('(hover: hover)').matches) {
        anchor.addEventListener('mouseenter', () => { clearTimeout(menuHideT); if (!isOpen()) { base(); closeMenu(); showMenu(anchor, get()); } });
        anchor.addEventListener('mouseleave', () => armMenuHide());
      }
      anchor.addEventListener('click', (e) => {
        e.stopPropagation(); base();
        if (isOpen() && menuPinned) { closeMenu(); return; }
        if (!isOpen()) { closeMenu(); showMenu(anchor, get()); }
        menuPinned = true;
      });
    }

    // ONE floating button row for every addon, kept clear of the site's own fixed buttons.
    const dockItems = [];
    let dockEl = null;
    function fixedRects(skip) {
      const out = [];
      const near = (r) => { const fb = root.innerHeight - r.bottom; return fb >= -20 && fb <= 420; };   // covers the stacked-row fallback
      document.querySelectorAll('body *').forEach((el) => {
        if (skip.contains(el) || el.closest('.core-modal,.core-menu,#core-toast')) return;
        const s = getComputedStyle(el);
        if (s.position !== 'fixed' || s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) return;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        if (r.width <= 220 && r.height <= 140) { if (near(r)) out.push(r); return; }
        // Bigger than a button. A full-screen overlay / drawer is ignored, but a small fixed GROUP of
        // buttons (e.g. a column of zoom controls) is avoided by looking at the buttons inside it.
        if (r.width >= root.innerWidth * 0.6 || r.height >= root.innerHeight * 0.6) return;
        el.querySelectorAll('button,a,input,select,[role="button"]').forEach((c) => {
          const cr = c.getBoundingClientRect();
          if (cr.width && cr.height && cr.width <= 220 && cr.height <= 140 && near(cr)) out.push(cr);
        });
      });
      return out;
    }
    const placeDock = debounce(() => {
      if (!dockEl) return;
      const BOTTOM = 17, GAP = 8, EDGE = 8;           // BOTTOM matches the site's own round/rounded buttons
      const w = dockEl.offsetWidth || 45, hh = dockEl.offsetHeight || 40;
      const others = fixedRects(dockEl);
      const clear = (right, bottom) => {
        const left = root.innerWidth - right - w, top = root.innerHeight - bottom - hh, bot = root.innerHeight - bottom;
        return left >= EDGE && !others.some((r) => !(left > r.right + GAP || left + w < r.left - GAP || top > r.bottom + GAP || bot < r.top - GAP));
      };
      // Lowest row first (level with the site's own buttons), sliding left within each row until it
      // clears them and is fully on screen; if a row has no room (phones), try the next row up.
      let right = 14, bottom = BOTTOM;
      search: for (let b = BOTTOM; b < BOTTOM + 300; b += 4) {
        for (let r = 14; root.innerWidth - r - w >= EDGE; r += 4) {
          if (clear(r, b)) { right = r; bottom = b; break search; }
        }
      }
      dockEl.style.right = right + 'px';
      dockEl.style.bottom = bottom + 'px';
    }, 120);
    // Position in the row = rank, lower = closer to the corner (the row is drawn right-to-left). By default the rank
    // is the button's own `order`; setRank(fn(id, order) -> number) lets the user's saved arrangement override it.
    let rankFn = null;
    const rankOf = (i) => (rankFn ? rankFn(i.id, i.order) : i.order);
    const dockSorted = () => { const r = new Map(dockItems.map((i) => [i, rankOf(i)])); return dockItems.slice().sort((a, c) => r.get(a) - r.get(c)); };
    const dock = {
      // ui.dock.add({ id, icon, title, onClick, order }) -> button element
      add(o) {
        base();
        const b = h('button', { class: 'core-dock-btn', type: 'button', title: o.title || '', 'data-dock-id': o.id, onclick: o.onClick }, o.icon || '\u2022');
        dockItems.push({ id: o.id, order: o.order ?? 100, icon: o.icon || '\u2022', title: o.title || o.id, el: b });
        ready.then(() => {
          if (!dockEl) { dockEl = h('div', { id: 'core-dock' }); document.body.appendChild(dockEl); root.addEventListener('resize', placeDock); }
          dockEl.replaceChildren(...dockSorted().map((i) => i.el));
          placeDock();
        });
        return b;
      },
      remove(id) {
        const i = dockItems.findIndex((x) => x.id === id);
        if (i < 0) return;
        dockItems[i].el.remove(); dockItems.splice(i, 1);
        if (dockEl) placeDock();
      },
      // Re-sort the row after the arrangement changed.
      refresh() {
        if (!dockEl) return;
        dockEl.replaceChildren(...dockSorted().map((i) => i.el));
        placeDock();
      },
      setRank(fn) { rankFn = typeof fn === 'function' ? fn : null; dock.refresh(); },
      // The buttons now in the row, in on-screen order, LEFT to RIGHT: [{ id, icon, title, el }]
      items() { return dockSorted().reverse().map((i) => ({ id: i.id, icon: i.icon, title: i.title, el: i.el })); },
    };

    return { css, h, btn, toast, modal, menu, hoverMenu, dock };
  })();

  /* ----------------------------------------------------------- modules --- */
  // Core.module({ id, match, deps, early, float, provides, init(Core, ctx) })   (optional: plain-script addons don't need it)
  //   provides  named functions other addons can call WITHOUT knowing who offers them (see the capabilities block below):
  //             { 'preset.gear.list': fn, 'preset.gear.apply': { fn, doc, args, returns } }   or   (api, ctx) => ({ ... })
  //   match  RegExp (tested on path+query) | string | string[] | fn(location); default: everywhere
  //   deps   module ids that must be READY before init (hard dependency)
  //   early  run at load time instead of waiting for DOMContentLoaded
  //   init   may be async; whatever it returns becomes the module's public api (Core.use / Core.get)
  const mods = new Map();   // id -> { def, state, api, waiters }
  // Shared by the module system and the addon loader: user addons and disabled ids.
  // order: the ids in the order the user arranged them in the Addons panel, top to bottom = the dock's buttons left to right (orderV 2).
  const cfg = store('addons', { def: { custom: [], off: [], order: [], orderV: 2 }, key: 'core:addons' });
  // Which addons have a dock button, and what it looks like, remembered across pages. An addon that is SKIPPED on this page never runs
  // here, so it cannot show its button; without this its place in the list moved from page to page. An addon is known to have a button when
  //   1. its button is on the dock right now, or
  //   2. its entry says so: "button": true | false in addons.json (the author knows; this is the only source for an addon Core never ran), or
  //   3. its button was seen on an earlier page (remembered here, with its icon, title and order).
  // Anything else is treated as "no button" (listed last) until its button is seen once.
  const btnMemo = store('addon-btn', { def: {}, key: 'core:addon-btn' });
  function learnButton(def) {
    if (!def || !def.id || def.id === 'addons') return;
    const m = btnMemo.get() || {}, icon = typeof def.icon === 'string' ? def.icon : '', title = def.title || def.id, order = typeof def.order === 'number' ? def.order : 100, c = m[def.id];
    if (c && c.icon === icon && c.title === title && c.order === order) return;
    m[def.id] = { icon, title, order }; btnMemo.set(m);
  }

  function matches(def) {
    const t = def.match, p = root.location.pathname + root.location.search;
    if (!t) return true;
    if (typeof t === 'function') return !!t(root.location);
    if (t instanceof RegExp) return t.test(p);
    return [].concat(t).some((x) => (x instanceof RegExp ? x.test(p) : p.includes(x)));
  }
  function settle(m) { const v = m.state === 'ready' ? m.api : null; m.waiters.splice(0).forEach((w) => w(v)); }
  function slot(id) { let m = mods.get(id); if (!m) mods.set(id, m = { def: null, state: 'absent', api: null, waiters: [] }); return m; }

  function pump() {
    let changed;
    do {
      changed = false;
      for (const m of mods.values()) {
        if (m.state !== 'pending') continue;
        const d = m.def;
        if (!d.early && !domReady) continue;
        const deps = (d.deps || []).map((id) => mods.get(id));
        if (deps.some((x) => x && (x.state === 'skipped' || x.state === 'failed'))) {
          m.state = 'skipped'; warn('module "' + d.id + '" skipped: a dependency did not load'); settle(m); changed = true; continue;
        }
        if (deps.some((x) => !x || x.state !== 'ready')) continue;
        m.state = 'running';
        Promise.resolve().then(() => d.init(Core, ctxFor(d))).then(
          (api) => {
            m.api = api || {}; m.state = 'ready'; dlog('ready', d.id);
            try { flushCaps(d, m); } catch (e) { warn('module "' + d.id + '" could not register its capabilities', e); }
            if (d.float) float.add(Object.assign({ id: d.id, title: d.name || d.id, icon: d.icon, api: m.api }, typeof d.float === 'function' ? { render: d.float } : d.float));
          },
          (err) => { m.state = 'failed'; warn('module "' + d.id + '" failed in init', err); }
        ).then(() => { settle(m); dispatch('module:ready', { id: d.id, state: m.state }); pump(); });
      }
    } while (changed);
  }

  function module_(def) {
    if (!def || !def.id || typeof def.init !== 'function') { warn('Core.module needs { id, init }'); return; }
    const m = slot(def.id);
    if (m.def) { warn('duplicate module id "' + def.id + '" ignored'); return; }
    m.def = def;
    if (cfg.get().off.includes(def.id)) { m.state = 'skipped'; dlog('disabled', def.id); settle(m); pump(); return; }
    if (!matches(def)) { m.state = 'skipped'; settle(m); pump(); return; }
    m.state = 'pending';
    pump();
  }
  const use = (id) => new Promise((res) => {
    const m = slot(id);
    if (m.state === 'ready') return res(m.api);
    if (m.state === 'skipped' || m.state === 'failed') return res(null);
    m.waiters.push(res);
  });
  const get = (id) => { const m = mods.get(id); return m && m.state === 'ready' ? m.api : undefined; };
  // Per-module helpers handed to init(Core, ctx): namespaced storage, floating-button registration, tagged logging.
  function ctxFor(d) {
    return {
      id: d.id,
      store: (ns, o) => store(d.id + ':' + ns, o),
      float: (def) => float.add(Object.assign({ id: d.id, title: d.name || d.id, icon: d.icon }, def)),
      log: (...a) => console.log('[' + d.id + ']', ...a),
      provide: (name, fn, meta) => provideCap(d.id, name, fn, meta),
    };
  }
  function status() {
    const rows = [...mods.entries()].map(([id, m]) => ({ id, state: m.state, deps: ((m.def && m.def.deps) || []).join(', ') }));
    console.table(rows); return rows;
  }

  /* ------------------------------------------------------ capabilities --- */
  // Addons publish NAMED FUNCTIONS; any other addon calls them by name and never needs to know who offers them.
  // Core only keeps the table: it never interprets a name, so it knows nothing about gear, crystals or pets.
  //   offer   Core.module({ id, provides: { 'preset.crystal.list': fn, 'preset.crystal.apply': { fn, doc, args, returns } }, init })
  //           (or provides: (api, ctx) => ({ ... }) to reuse the module's own api, or ctx.provide(name, fn, meta) inside init)
  //   use     Core.call('preset.crystal.apply', id, opts)  -> Promise (rejects with err.code === 'NO_CAP' if nobody offers it)
  //           Core.cap(name) -> the function itself or null (for cheap, synchronous reads)       Core.has(name) -> boolean
  //           Core.caps(prefix?) -> [{ cap, by, doc, args, returns }] sorted by name              Core.when(name, { timeout }) -> Promise<boolean>
  //           Core.on('caps:changed', ({ by, added }) => ...)   an addon loaded late: refresh your lists
  // Names: lowercase dotted, at least two parts, e.g. 'preset.gear.apply'.  First provider of a name wins; a duplicate is ignored with a warning.
  // A module offers its capabilities only once its init succeeded, so a skipped, disabled or failed addon offers nothing.
  const capReg = new Map();   // name -> { fn, by, doc, args, returns }
  const CAP_NAME = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;
  function addCap(by, name, spec) {
    if (typeof name !== 'string' || !CAP_NAME.test(name)) { warn('"' + by + '" offers a capability with an invalid name "' + name + '" (use lowercase dotted, e.g. preset.gear.apply)'); return null; }
    const o = typeof spec === 'function' ? { fn: spec } : spec;
    if (!o || typeof o.fn !== 'function') { warn('"' + by + '" capability "' + name + '" is not a function'); return null; }
    const have = capReg.get(name);
    if (have) { warn('capability "' + name + '" is already provided by "' + have.by + '"; ignoring the one from "' + by + '"'); return null; }
    capReg.set(name, { fn: o.fn, by, doc: o.doc || '', args: o.args || '', returns: o.returns || '' });
    return name;
  }
  function announceCaps(by, added) { if (added.length) dispatch('caps:changed', { by, added }); }
  function flushCaps(d, m) {
    let t = d.provides;
    if (typeof t === 'function') t = t(m.api, ctxFor(d));
    const added = [];
    if (t && typeof t === 'object') for (const [name, spec] of Object.entries(t)) { const n = addCap(d.id, name, spec); if (n) added.push(n); }
    for (const q of (m.queue || []).splice(0)) { const n = addCap(d.id, q.name, q.spec); if (n) added.push(n); }
    announceCaps(d.id, added);
  }
  function provideCap(id, name, fn, meta) {
    const m = slot(id), spec = Object.assign({}, meta, { fn });
    if (m.state === 'ready') { announceCaps(id, [addCap(id, name, spec)].filter(Boolean)); return; }   // offered after init: register now
    (m.queue || (m.queue = [])).push({ name, spec });                                                  // offered during init: kept until init succeeds
  }
  const caps = (prefix) => [...capReg.entries()].filter(([n]) => !prefix || n.startsWith(prefix)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([n, c]) => ({ cap: n, by: c.by, doc: c.doc, args: c.args, returns: c.returns }));
  const has = (name) => capReg.has(name);
  const cap = (name) => { const c = capReg.get(name); return c ? c.fn : null; };
  async function call(name, ...args) {
    const c = capReg.get(name);
    if (!c) { const e = new Error('no addon offers "' + name + '"'); e.code = 'NO_CAP'; e.cap = name; throw e; }
    try { return await c.fn(...args); }
    catch (e) { warn('capability "' + name + '" (' + c.by + ') threw', e); throw e; }
  }
  function when(name, o) {
    if (capReg.has(name)) return Promise.resolve(true);
    const ms = o && typeof o.timeout === 'number' ? o.timeout : 10000;
    return new Promise((res) => {
      let un = null; const t = setTimeout(() => { if (un) un(); res(false); }, ms);
      un = on('caps:changed', () => { if (capReg.has(name)) { clearTimeout(t); un(); res(true); } });
    });
  }

  ready.then(() => { domReady = true; pump(); });
  setTimeout(() => {
    const stuck = [...mods.entries()].filter(([, m]) => m.state === 'pending' || (m.state === 'absent' && m.waiters.length));
    if (stuck.length) warn('still waiting after 10s:', stuck.map(([id, m]) => id + (m.def && m.def.deps ? ' (needs ' + m.def.deps.join(', ') + ')' : '')).join('; '));
  }, 10000);

  /* ---------------------------------------------------------- floating --- */
  // THE one place floating buttons come from. Every addon that wants a button + panel calls
  // Core.float.add(). Core draws the button in the shared dock (auto-spaced, kept clear of the
  // site's own fixed buttons), owns the modal, and calls render()/onShow()/onHide() for you.
  //
  //   Core.float.add({
  //     id, title, icon, order,          identity + dock position (lower = further right)
  //     width,                           panel width in px (default 860)
  //     render(el, Core, api),           fill `el` with your UI. Runs every time the panel opens
  //     onShow(el), onHide(),            after render / when the panel closes
  //     onClick(),                       instead of render: a plain button with no panel
  //   }) -> { id, button, open, close, refresh, remove }
  const float = (() => {
    const items = new Map();   // id -> { def, modal, pane, ctl }

    function add(def) {
      if (!def || !def.id || (typeof def.render !== 'function' && typeof def.onClick !== 'function')) {
        warn('float.add needs { id, render } or { id, onClick }'); return null;
      }
      if (items.has(def.id)) { warn('duplicate float id "' + def.id + '" ignored'); return items.get(def.id).ctl; }
      const it = { def: Object.assign({ title: def.id, order: 100 }, def), modal: null, pane: null, ctl: null };
      const hasPanel = typeof def.render === 'function';

      function paint() {
        it.pane.replaceChildren();
        try { it.def.render(it.pane, Core, it.def.api); }
        catch (e) { it.pane.replaceChildren(h('div', { class: 'core-empty' }, '"' + it.def.title + '" failed: ' + e.message)); warn(e); }
        if (it.def.onShow) try { it.def.onShow(it.pane); } catch (e) { warn(e); }
      }
      function open() {
        if (!hasPanel) { it.def.onClick(); return null; }
        if (!it.modal) {
          it.pane = h('div', { class: 'core-float-pane' });
          it.modal = ui.modal({
            id: 'float:' + def.id, title: (it.def.icon ? it.def.icon + ' ' : '') + it.def.title, width: it.def.width || 860, body: it.pane,
            onOpen: paint,
            onClose: () => { if (it.def.onHide) try { it.def.onHide(); } catch (e) { warn(e); } },
          });
        }
        return it.modal.open();
      }
      const ctl = it.ctl = {
        id: def.id,
        button: ui.dock.add({ id: def.id, icon: it.def.icon, title: it.def.title, order: it.def.order, onClick: open }),
        open,
        close() { if (it.modal) it.modal.close(); },
        refresh() { if (it.modal && it.modal.isOpen) paint(); },
        remove() { if (it.modal) { it.modal.close(); it.modal.el.remove(); } ui.dock.remove(def.id); items.delete(def.id); },
      };
      items.set(def.id, it);
      learnButton(it.def);
      return ctl;
    }
    const call = (id, fn) => { const it = items.get(id); if (it) return it.ctl[fn](); warn('no floating item "' + id + '"'); return null; };
    return {
      add,
      open: (id) => call(id, 'open'),
      close: (id) => call(id, 'close'),
      refresh: (id) => { const it = items.get(id); if (it) it.ctl.refresh(); },
      remove: (id) => { const it = items.get(id); if (it) it.ctl.remove(); },
      closeAll: () => items.forEach((it) => it.ctl.close()),
      get: (id) => (items.get(id) ? items.get(id).ctl : undefined),
      list: () => [...items.keys()],
    };
  })();

  /* ------------------------------------------------------ addon loader --- */
  // Addons are plain .js files at URLs. Sources: the manifest (CONFIG.manifest) plus
  // URLs added in the Addons tab. Code is cached in localStorage and run immediately from
  // cache; a background check refreshes it for next load (stale-while-revalidate).
  const rt = new Map();                         // id -> { state, from, bytes, err, update }
  const rstat = (id) => { let s = rt.get(id); if (!s) rt.set(id, s = { state: 'idle' }); return s; };
  const ck = (id) => 'core:code:' + id;

  // GitHub's "Copy raw file" button and the browser address bar for a file often give
  //   https://github.com/<user>/<repo>/raw/refs/heads/<branch>/<path>   (or /blob/<branch>/<path>)
  // Those are REDIRECTS, and the browser blocks them from another site (CORS). The real file host is
  //   https://raw.githubusercontent.com/<user>/<repo>/<branch>/<path>
  // so any github.com file link is rewritten to that form, wherever it is used.
  function normalizeUrl(u) {
    u = String(u || '').trim();
    const m = /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/(?:raw|blob)\/([^?#]+)(?:[?#].*)?$/i.exec(u);
    return m ? 'https://raw.githubusercontent.com/' + m[1] + '/' + m[2] + '/' + m[3].replace(/^refs\/heads\//, '') : u;
  }
  const MANIFEST = normalizeUrl(CONFIG.manifest);
  let manifestEntries = [];

  const sha256hex = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');

  async function fetchCode(e, fresh) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await root.fetch(await pinned(e.url, fresh), { cache: 'no-cache', signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (e.sha256 && (await sha256hex(text)) !== String(e.sha256).toLowerCase()) throw new Error('sha256 mismatch \u2014 refusing to run');
      return text;
    } finally { clearTimeout(timer); }
  }
  // The saved copies live in IndexedDB and are read into memory before addons start (storage.code); a copy that is still in localStorage
  // (IndexedDB unavailable, or not moved across yet) is found as before.
  function readAnyCode(e) { return storage.code.peek(e.id) || storage.code.legacy(e.id); }
  function readCode(e) { const r = readAnyCode(e); return r && r.url === e.url ? r : null; }
  // true when the copy was really saved. (A failed write used to be swallowed: the "updated" toast fired anyway, the reload ran the
  // old code again, and nothing said why.) `ver` is the label shown in the Addons panel; it is the manifest's version unless told otherwise.
  async function writeCode(e, code, ver) {
    const rec = { url: e.url, ver: ver !== undefined ? ver : (e.version || ''), code, ts: Date.now(), checked: Date.now() };
    if (await storage.code.put(e.id, rec)) return true;
    warn('could not cache "' + e.id + '": neither IndexedDB nor localStorage had room, so the update is NOT saved'); return false;
  }
  // Identifies exactly which text is RUNNING right now (the saved copy can already be newer than that).
  function codeHash(t) { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16) + ':' + t.length; }

  function entries() {
    const byId = new Map();
    manifestEntries.forEach((e) => byId.set(e.id, Object.assign({ source: 'manifest' }, e)));
    cfg.get().custom.forEach((e) => byId.set(e.id, Object.assign({ source: 'custom' }, e, { url: normalizeUrl(e.url) })));   // custom id wins = override
    return [...byId.values()];
  }
  function entryMatches(e) {
    if (REALM && e.realm === false) return false;         // "realm": false in addons.json = never runs in a runner tab (page-restructuring / single-account addons)
    if (!pageAllowed(e.id)) return false;                 // the user switched this page off for this addon (Options > Pages)
    if (!e.match) return true;
    const p = root.location.pathname + root.location.search;
    try { return [].concat(e.match).some((x) => new RegExp(x).test(p)); } catch (_) { return true; }
  }

  const updatedToast = (e) => ready.then(() => ui.toast('"' + (e.name || e.id) + '" updated \u2014 click here to reload', true, 12000, () => root.location.reload()));
  // Fetch the newest code in the background. It is saved for the NEXT load; the page keeps running what it has.
  // FIX: a second ask for the same addon used to be DROPPED while the first was still downloading. That lost the one that
  // mattered: the load starts a plain check using the OLD saved manifest entry, then the new manifest arrives (version bumped)
  // and asks again, but that ask was thrown away, so the update only turned up one or two reloads later. It now waits its turn.
  const inflight = new Set(), queued = new Map();
  // An addon that is SKIPPED on this page is refreshed the same way, but quietly: nothing is running it, so there is nothing to reload.
  // It is saved so that the page it belongs to starts on the newest copy, and the Addons panel shows the saved version.
  function refreshInBackground(e, rec) {
    if (inflight.has(e.id)) { queued.set(e.id, e); return Promise.resolve(); }
    inflight.add(e.id);
    const s = rstat(e.id), quiet = !entryMatches(e);
    if (REALM && quiet) { inflight.delete(e.id); return Promise.resolve(); }   // a runner never refreshes copies it does not run: the main tab does that
    return fetchCode(e).then(async (t) => {
      let ver = e.version || '';
      // The manifest names a newer version but the file came back unchanged: GitHub's CDN copy (up to 5 min old) is the usual reason.
      // Ask for the newest commit's own URL before believing it, and do not label the old code with the new version meanwhile.
      if (rec && rec.code === t && e.version && rec.ver !== e.version) {
        try { t = await fetchCode(e, true); } catch (_) { /* keep t */ }
        if (rec.code === t && root.__coreShaError) ver = rec.ver;   // could not confirm: stay honest, ask again next load
      }
      const differs = s.ran ? codeHash(t) !== s.ran : !!(!rec || t !== rec.code);
      const saved = await writeCode(e, t, ver);
      if (quiet) { if (saved) { s.from = 'cache'; s.bytes = t.length; s.ver = ver; } return; }
      if (differs && saved) { s.update = true; updatedToast(e); }
      else if (differs) ready.then(() => ui.toast('"' + (e.name || e.id) + '" has an update, but this site\u2019s browser storage is full, so it could not be saved', false, 12000));
    }).catch((err) => { warn('background update of "' + e.id + '" failed:', (err && err.message) || err); }).finally(() => {
      inflight.delete(e.id);
      const q = queued.get(e.id);
      if (q) { queued.delete(e.id); refreshInBackground(q, readAnyCode(q)); }   // runs with the copy the first one just saved
    });
  }
  async function prepare(e) {
    const s = rstat(e.id);
    // ANY saved copy (even one saved under a different URL) starts instantly: the page never waits on GitHub.
    const rec = readCode(e) || readAnyCode(e);
    if (rec && rec.code) {
      s.from = 'cache'; s.bytes = rec.code.length; s.ver = rec.ver || '';
      const stale = rec.url !== e.url || (e.version && rec.ver !== e.version) || Date.now() - (rec.checked || 0) > 60 * 1000;   // re-check on (almost) every load: a changed file is picked up without bumping the manifest version
      if (stale) refreshInBackground(e, rec);
      return rec.code;
    }
    s.from = 'net'; s.ver = e.version || '';
    const t = await fetchCode(e);          // nothing saved yet: the only case that has to wait
    s.bytes = t.length; writeCode(e, t);
    return t;
  }

  // The addon runs in page-global scope with `Core` in scope, so bare references to the
  // site's own globals (BATTLE_CFG, CURRENT_TEAM, PET_SIGIL_CSRF, ...) keep working.
  function runCode(code, e) {
    const body = code + '\n//# sourceURL=' + e.url;
    let fn = null;
    try { fn = new Function('Core', body); } catch (err) { if (err instanceof SyntaxError) throw err; /* CSP blocks eval -> inline fallback */ }
    if (fn) { fn(Core); return; }
    const s = document.createElement('script');
    s.textContent = '(function(Core){' + body + '\n})(window.Core);';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  }
  function exec(e, code) {
    const s = rstat(e.id);
    s.ran = codeHash(code);
    try { runCode(code, e); s.state = 'ok'; s.err = null; }
    catch (err) { s.state = 'error'; s.err = String((err && err.message) || err); warn('addon "' + e.id + '" threw', err); }
  }

  // Entry urls may be relative ("addons/x.js"): they resolve against the manifest's own URL.
  const resolveEntries = (j) => ((j && j.addons) || []).map((e) => Object.assign({}, e, { url: normalizeUrl(new URL(e.url, MANIFEST).href) }));

  // Saved copies of addons that the manifest no longer lists (renamed, dropped) and that are not custom ones would stay in IndexedDB for good.
  // Only ever called with a manifest that was just downloaded: offline, or with an empty list, nothing is removed.
  function pruneCode(j) {
    try {
      if (!j || !Array.isArray(j.addons) || !j.addons.length) return;
      const keep = new Set(j.addons.map((x) => x && x.id).filter(Boolean));
      (cfg.get().custom || []).forEach((x) => keep.add(x.id));
      storage.code.ids().forEach((id) => { if (!keep.has(id)) storage.code.del(id); });
    } catch (_) { /* a clean-up must never get in the way of loading */ }
  }
  async function loadManifest() {
    if (!MANIFEST || /YOU\/REPO/.test(MANIFEST)) return;
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem('core:manifest') || 'null'); } catch (_) { /* */ }
    const mctl = new AbortController(); setTimeout(() => mctl.abort(), 8000);
    const refresh = pinned(MANIFEST).then((u) => root.fetch(u, { cache: 'no-cache', signal: mctl.signal })).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then((j) => { try { localStorage.setItem('core:manifest', JSON.stringify(j)); } catch (_) { /* */ } pruneCode(j); return j; });
    // Entry urls may be relative ("addons/x.js"): they resolve against the manifest's own URL,
    // so moving the repo means editing CONFIG.manifest only.
    const resolve = resolveEntries;
    if (cached) {
      manifestEntries = resolve(cached);
      refresh.then((j) => {
        // FIX: only a real change to the list (added / removed / renamed / moved / re-matched) says "reload to apply". A version bump
        // alone used to trigger it too, which sent people to reload before anything had been downloaded.
        const shape = (a) => JSON.stringify((a || []).map((x) => { const c = Object.assign({}, x); delete c.version; delete c.button; return c; }));
        if (shape(j.addons) !== shape(cached.addons)) ready.then(() => ui.toast('Addon list changed \u2014 reload to apply'));
        // A newer addon version in the manifest is fetched right now (no waiting for the 10-minute check).
        const off = new Set(cfg.get().off);
        resolve(j).forEach((e) => {
          const rec = readAnyCode(e);
          if (off.has(e.id)) return;
          // running here: refresh on any doubt. Skipped here: only when the manifest names a different version or URL than the saved copy has
          // (the age-based re-check of skipped addons is keepSkippedFresh).
          const doubt = rec && rec.code && (rec.url !== e.url || (e.version ? rec.ver !== e.version : entryMatches(e)));
          if (doubt) refreshInBackground(e, rec);
        });
      }).catch(() => {});
    } else {
      manifestEntries = resolve(await refresh);
    }
  }

  // What the Addons panel shows for an addon that is not running on this page: the copy that is saved for the page it belongs to.
  function noteSaved(e) {
    const s = rstat(e.id), rec = readAnyCode(e);
    if (rec && rec.code) { s.from = 'cache'; s.bytes = rec.code.length; s.ver = rec.ver || ''; }
    else { s.from = 'not saved yet'; s.bytes = 0; }
  }
  // Skipped addons are never run or downloaded for nothing, but one that has been saved before is kept current: a new version in the
  // manifest refreshes it at once, and otherwise it is re-checked at most every 30 minutes. So the page it belongs to starts on the
  // newest copy instead of toasting "updated" right after it opens.
  const SKIP_RECHECK = 30 * 60 * 1000;
  function keepSkippedFresh(list) {
    const off = new Set(cfg.get().off);
    list.forEach((e) => {
      if (off.has(e.id) || entryMatches(e)) return;
      const rec = readAnyCode(e);
      if (!rec || !rec.code) return;                          // never used in this browser: nothing to keep current
      if (rec.url !== e.url || (e.version && rec.ver !== e.version) || Date.now() - (rec.checked || 0) > SKIP_RECHECK) refreshInBackground(e, rec);
    });
  }
  async function startOne(e) {
    const s = rstat(e.id);
    if (!entryMatches(e)) { s.state = 'skipped'; noteSaved(e); return; }
    s.state = 'loading';
    try { exec(e, await prepare(e)); } catch (err) { s.state = 'error'; s.err = String((err && err.message) || err); }
  }
  async function startAddons() {
    // Values that live in IndexedDB (storage was full) must be in memory before any addon reads its saved data. Bounded: a slow disk must not hold the addons back.
    try { await Promise.race([storage.ready, sleep(1500)]); } catch (_) { /* */ }
    try { await loadManifest(); } catch (err) { warn('manifest failed', err); }
    const list = entries(), off = new Set(cfg.get().off);
    storage.runsHere = (id) => { const e = list.find((x) => x.id === id); return !!e && !off.has(id) && entryMatches(e); };   // clean-up leaves the code of addons running here for last
    const jobs = list.map((e) => {
      const s = rstat(e.id);
      if (off.has(e.id)) { s.state = 'off'; return null; }
      if (!entryMatches(e)) { s.state = 'skipped'; noteSaved(e); return null; }
      s.state = 'loading';
      return prepare(e).catch((err) => { s.state = 'error'; s.err = String((err && err.message) || err); return null; });
    });
    keepSkippedFresh(list);
    for (let i = 0; i < list.length; i++) {      // fetch in parallel, execute in manifest order
      const code = jobs[i] ? await jobs[i] : null;
      if (code == null) continue;
      if (!list[i].early) await ready;
      exec(list[i], code);
    }
    if (REALM) setTimeout(() => storage.code.release(), 20000);   // after the first background refreshes had their chance: a runner keeps no addon source in memory
  }

  function addCustom(url) {
    url = normalizeUrl(url);
    if (!/^https?:\/\//i.test(url)) { ui.toast('Enter a full http(s) URL', false); return; }
    const id = url.split(/[?#]/)[0].split('/').pop().replace(/\.js$/i, '') || 'addon';
    const e = { id, name: id, url };
    cfg.update((c) => { c.custom = c.custom.filter((x) => x.id !== id); c.custom.push(e); c.off = c.off.filter((x) => x !== id); });
    startOne(Object.assign({ source: 'custom' }, e)).then(() => float.refresh('addons'));
    ui.toast('Added "' + id + '"');
    float.refresh('addons');
  }
  function removeCustom(id) {
    cfg.update((c) => { c.custom = c.custom.filter((x) => x.id !== id); });
    try { localStorage.removeItem(ck(id)); } catch (_) { /* */ }
    storage.code.del(id);
    ui.toast('Removed "' + id + '" \u2014 reload to unload it');
    float.refresh('addons');
  }
  function setEnabled(id, on) {
    cfg.update((c) => { c.off = c.off.filter((x) => x !== id); if (!on) c.off.push(id); });
    const e = entries().find((x) => x.id === id), s = rstat(id);
    if (on && e && s.state === 'off') startOne(e).then(() => float.refresh('addons'));
    if (!on) ui.toast('"' + id + '" disabled \u2014 reload to fully unload it');
    float.refresh('addons');
  }
  // The automatic check that runs on every page load, on demand. Re-reads the manifest, fetches each
  // enabled addon and compares it with the saved copy: only a real difference counts as an update.
  // Updates are saved for the next load, exactly like the automatic ones. There is no separate
  // "clear cache": this does the same job and never says "update" when nothing changed.
  let checking = false;
  async function checkForUpdates() {
    if (checking) return;
    checking = true;
    ui.toast('Checking for updates\u2026', true, 1500);
    try {
      if (MANIFEST && !/YOU\/REPO/.test(MANIFEST)) {
        try {
          const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
          let j;
          try {
            const r = await root.fetch(await pinned(MANIFEST, true), { cache: 'no-cache', signal: ctl.signal });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            j = await r.json();
          } finally { clearTimeout(timer); }
          try { localStorage.setItem('core:manifest', JSON.stringify(j)); } catch (_) { /* */ }
          manifestEntries = resolveEntries(j); pruneCode(j);
        } catch (err) { ui.toast('Could not reach the update list: ' + ((err && err.message) || err), false); return; }
      }
      const off = new Set(cfg.get().off);
      // Same scope as the automatic check: only enabled addons that apply to THIS page. One that doesn't match
      // here was never downloaded, so it can't be "updated" (it is refreshed on a page where it matches).
      const all = entries().filter((e) => !off.has(e.id)), list = all.filter(entryMatches);
      // Addons that belong to other pages are checked too (only if a copy is saved; one never used here is not downloaded for nothing).
      // They are refreshed quietly: nothing is running them, so they never ask for a reload.
      const others = all.filter((e) => !entryMatches(e) && (readAnyCode(e) || {}).code);
      let failed = 0, unsaved = 0;
      const refreshedOthers = [];
      await Promise.all(others.map(async (e) => {
        try {
          const rec = readAnyCode(e), t = await fetchCode(e, true), s = rstat(e.id);
          if (await writeCode(e, t)) { s.from = 'cache'; s.bytes = t.length; s.ver = e.version || ''; if (!rec || rec.code !== t) refreshedOthers.push(e.name || e.id); }
          else unsaved++;
        } catch (err) { failed++; warn('update check of "' + e.id + '" failed:', (err && err.message) || err); }
      }));
      await Promise.all(list.map(async (e) => {
        try {
          const rec = readAnyCode(e), s = rstat(e.id), t = await fetchCode(e, true);
          // "ready" = what is RUNNING differs from the newest file. (Comparing with the saved copy said "up to date" while the page
          // still ran old code whenever a background refresh had already saved the new file.) No saved copy and nothing running = nothing to update.
          if (s.ran ? codeHash(t) !== s.ran : !!(rec && rec.code && rec.code !== t)) s.update = true;
          if (!(await writeCode(e, t))) unsaved++;
        } catch (err) { failed++; warn('update check of "' + e.id + '" failed:', (err && err.message) || err); }
      }));
      // Core itself: the bootstrap saves a newer core.js for the next load, same as an addon.
      const boot = root.__coreBoot;
      if (boot) { try { const r = await boot.check(true); if (r && r.unsaved) unsaved++; } catch (_) { failed++; } }
      const ready = [].concat(boot && boot.pending() ? ['Core'] : [], list.filter((e) => rstat(e.id).update).map((e) => e.name || e.id));
      const note = (failed ? ' (' + failed + ' could not be checked)' : '') + (unsaved ? ' (' + unsaved + ' could not be saved: this site\u2019s browser storage is full)' : '')
        + (refreshedOthers.length ? ' \u2014 ' + refreshedOthers.join(', ') + ' refreshed for ' + (refreshedOthers.length > 1 ? 'their own pages' : 'its own page') : '');
      // If GitHub would not name the newest commit, what was fetched may be a CDN copy up to 5 minutes old: say so.
      const lag = root.__coreShaError ? ' \u2014 ' + root.__coreShaError + ', so this may be up to 5 minutes behind' : '';
      if (ready.length) ui.toast('Update ready: ' + ready.join(', ') + ' \u2014 click here to reload' + note + lag, true, 12000, () => root.location.reload());
      else if (lag) ui.toast('Could not confirm you are up to date' + lag + note, false, 12000);
      else ui.toast('Everything is up to date' + note, !failed && !unsaved);
    } finally { checking = false; float.refresh('addons'); }
  }

  // ---- order ----
  // The Addons panel lists addons in the order of the buttons on screen: the TOP of the list is the LEFT-most button.
  // The Addons button (\u2699\ufe0f) always stays at the far left, ahead of the list. cfg.order holds the ids in list order
  // (cfg.orderV = 2). Orders saved by an earlier version (top = nearest the right corner, no orderV) are read back reversed,
  // so nothing moves on screen.
  const savedOrder = () => { const c = cfg.get(), o = Array.isArray(c.order) ? c.order : []; return c.orderV === 2 ? o : o.slice().reverse(); };
  const declared = (e) => (typeof e.button === 'boolean' ? e.button : null);
  const buttonMemo = (e) => (btnMemo.get() || {})[e.id] || null;
  function hasButton(e) {
    if (ui.dock.items().some((b) => b.id === e.id)) return true;
    const d = declared(e);
    return d != null ? d : !!buttonMemo(e);
  }
  function orderedEntries() {
    const es = entries(), byId = new Map(es.map((e) => [e.id, e]));
    const out = savedOrder().filter((id) => byId.has(id)).map((id) => byId.get(id)), seen = new Set(out.map((e) => e.id));
    // not arranged yet: addons with a button follow the dock's built-in order (higher `order` = further left = higher in the list),
    // which every page agrees on because it comes from what was remembered, not from what happens to be running here; then the rest as listed
    const rest = es.filter((e) => !seen.has(e.id));
    // Its remembered order; else the "order" the manifest entry gives (the same number the addon passes to Core.float.add); else last among
    // the button addons until its button has been seen once (so a brand-new button addon never jumps in front of the ones you arranged).
    const ord = (e) => { const m = buttonMemo(e); return m && typeof m.order === 'number' ? m.order : typeof e.order === 'number' ? e.order : -Infinity; };
    const all = out.concat(rest.filter(hasButton).sort((a, c) => ord(c) - ord(a)), rest.filter((e) => !hasButton(e)));
    // An addon with NO button has no place in the dock to arrange, so it is listed after every addon that has one (new or old, arranged or
    // not), whether it is running, skipped on this page, off or still loading. Only whether it HAS a button decides.
    return all.filter(hasButton).concat(all.filter((e) => !hasButton(e)));
  }
  // How a dock button REALLY looks right now, as copies of what is inside it. Most are just an emoji, but some put something live in
  // their button (the Stat Builder shows its unspent-points badge), which used to be listed as the placeholder "\u2022". Ids are
  // stripped from the copies so the page never gets a duplicate id.
  function dockIcon(b) {
    const kids = [...b.el.childNodes].map((n) => {
      const c = n.cloneNode(true);
      if (c.nodeType === 1) [c, ...c.querySelectorAll('[id]')].forEach((x) => x.removeAttribute('id'));
      return c;
    });
    return kids.length ? kids : [b.icon];
  }
  function saveOrder(ids) { cfg.update((c) => { c.order = ids; c.orderV = 2; }); float.refresh('addons'); }
  function nudgeAddon(id, d) {
    const ids = orderedEntries().map((e) => e.id), i = ids.indexOf(id), j = i + d;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]);
    saveOrder(ids);
  }
  // Dock rank of a button (lower = nearer the corner, i.e. further right). Arranged buttons: first in the list = highest
  // rank = left-most. Buttons not arranged yet keep their built-in rank, which is lower than any arranged one, so they sit to
  // the right of them. The Addons button is always left-most.
  const dockRank = (id, dflt) => {
    if (id === 'addons') return 1e9;
    const k = savedOrder().indexOf(id);
    return k >= 0 ? 1e6 - k : dflt;
  };
  ui.dock.setRank(dockRank);
  cfg.watch(() => ui.dock.refresh());   // also fires when another tab rearranges

  // Drag a row by its grip (two bars, right side). A ghost copy follows the pointer while the real row stays behind as
  // a dashed placeholder that slides to where it would land; letting go drops it there. Works with mouse, pen and
  // touch (pointer events). Esc cancels. The grip also takes the Up / Down arrow keys.
  function startRowDrag(ev, row, pane, opt) {
    opt = opt || {};   // { sel, idAttr, onCommit } : which rows, which attribute holds the id, what to do with the new order
    const SEL = opt.sel || '.core-addon', ID_ATTR = opt.idAttr || 'data-id', COMMIT = opt.onCommit || saveOrder;
    const rows = () => [...pane.querySelectorAll(SEL)];
    const startIds = rows().map((r) => r.getAttribute(ID_ATTR));
    const rect = row.getBoundingClientRect(), grab = ev.clientY - rect.top;
    const scroller = row.closest('.core-modal-card');
    const ghost = row.cloneNode(true);
    ghost.classList.add('core-ghost');
    ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    Object.assign(ghost.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
    document.body.appendChild(ghost);
    row.classList.add('core-placeholder');
    document.documentElement.classList.add('core-dragging');
    let y = ev.clientY, scrollV = 0, ended = false;

    // slide the other rows smoothly to their new places when the placeholder moves
    function flip(move) {
      const others = rows().filter((r) => r !== row), before = others.map((r) => r.getBoundingClientRect().top);
      move();
      const d = others.map((r, i) => before[i] - r.getBoundingClientRect().top);
      others.forEach((r, i) => { if (d[i]) { r.style.transition = 'none'; r.style.transform = 'translateY(' + d[i] + 'px)'; } });
      void pane.offsetHeight;
      others.forEach((r, i) => { if (d[i]) { r.style.transition = 'transform .16s ease'; r.style.transform = ''; } });
    }
    function place() {
      ghost.style.transform = 'translate3d(0,' + (y - grab - rect.top) + 'px,0) scale(1.015)';
      const centre = y - grab + rect.height / 2;
      for (let guard = 0; guard < 50; guard++) {          // can cross several rows in one move
        const next = row.nextElementSibling, prev = row.previousElementSibling;
        const mid = (r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; };
        if (next && next.matches(SEL) && centre > mid(next)) flip(() => next.after(row));
        else if (prev && prev.matches(SEL) && centre < mid(prev)) flip(() => prev.before(row));
        else break;
      }
    }
    function edgeScroll() {                                // near the top / bottom of the panel: keep scrolling
      if (!scroller) return;
      const b = scroller.getBoundingClientRect(), edge = 56;
      scrollV = y < b.top + edge ? -Math.ceil((b.top + edge - y) / 4) : y > b.bottom - edge ? Math.ceil((y - (b.bottom - edge)) / 4) : 0;
    }
    const tick = setInterval(() => { if (scrollV && scroller) { scroller.scrollTop += scrollV; place(); } }, 16);
    let raf = 0;
    const onMove = (e) => { y = e.clientY; raf = raf || requestAnimationFrame(() => { raf = 0; if (!ended) { edgeScroll(); place(); } }); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); } };   // on window, so it runs before the panel's own Esc-closes-it handler
    const onUp = () => finish(true);
    function finish(commit) {
      if (ended) return; ended = true;
      clearInterval(tick); cancelAnimationFrame(raf);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('keydown', onKey, true);
      document.documentElement.classList.remove('core-dragging');
      const done = () => {
        ghost.remove(); row.classList.remove('core-placeholder');
        rows().forEach((r) => { r.style.transition = ''; r.style.transform = ''; });
        if (!row.isConnected) return;                      // the panel was redrawn meanwhile
        const ids = rows().map((r) => r.getAttribute(ID_ATTR));
        if (commit && ids.join('|') !== startIds.join('|')) COMMIT(ids);
      };
      if (!row.isConnected) { done(); return; }
      if (!commit) {                                       // put it back where it was
        const at = startIds.indexOf(row.getAttribute(ID_ATTR)), others = rows().filter((r) => r !== row);
        if (others[at]) others[at].before(row); else if (others.length) others[others.length - 1].after(row);
      }
      const to = row.getBoundingClientRect();              // the ghost settles into the slot, then the real row takes over
      ghost.style.transition = 'transform .14s ease, box-shadow .14s ease';
      ghost.style.transform = 'translate3d(0,' + (to.top - rect.top) + 'px,0)'; ghost.style.boxShadow = 'none';
      setTimeout(done, 150);
    }
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    window.addEventListener('keydown', onKey, true);
    place();
  }

  function renderAddonsTab(el) {
    const c = cfg.get();
    const list = orderedEntries();
    const buttons = new Map(ui.dock.items().map((b) => [b.id, b]));   // which addons really have a button (and its icon)
    const rows = list.map((e) => {
      const s = rstat(e.id);
      const cb = h('input', { type: 'checkbox', onchange: (ev) => setEnabled(e.id, ev.target.checked) });
      cb.checked = !c.off.includes(e.id);
      const btn = buttons.get(e.id), mem = buttonMemo(e), has = hasButton(e);
      // It runs, has no button, and nobody says it should: forget an old memory of one (an addon that dropped its button).
      if (s.state === 'ok' && !btn && mem && declared(e) !== true && performance.now() > 15000) { const m = btnMemo.get() || {}; delete m[e.id]; btnMemo.set(m); }
      // The icon of this addon's button, so each row says which button it is. No icon = it works in the background.
      // An addon that is not running here shows the icon it was last seen with (or a plain box when only the author said "button": true),
      // so skipped rows look like the rest.
      const ico = btn
        ? h('div', { class: 'core-addon-ico', title: 'Button: ' + btn.title }, dockIcon(btn))
        : has
          ? h('div', { class: 'core-addon-ico', title: 'Button' + (mem ? ': ' + mem.title : '') + ' (shown on the pages where this addon runs)' }, (mem && mem.icon) || '◻')
          : h('div', { class: 'core-addon-ico none', title: s.state === 'ok' || declared(e) === false ? 'No button: this addon works in the background' : 'No button known yet (' + s.state + ')' }, '—');
      const noBtn = !has && (declared(e) === false || s.state === 'ok') ? ' · no button' : '';
      const grip = h('div', { class: 'core-grip', tabindex: '0', role: 'button', title: 'Drag to rearrange', 'aria-label': 'Rearrange ' + (e.name || e.id) + ': drag, or press Up / Down', 'data-grip': e.id },
        h('i'), h('i'));
      const canOptions = !!(schemaOf(e.id) || declaredPages(e.id).length > 1);
      const optionControl = canOptions ? h('button', { class: 'core-btn core-btn-soft core-addon-settings', type: 'button', title: 'Settings', 'aria-label': 'Settings for ' + (e.name || e.id), onclick: () => openOptions(e.id) }, '⚙️') : h('span', { class: 'core-addon-slot option', 'aria-hidden': 'true' });
      const deleteControl = e.source === 'custom' ? ui.btn('🗑', 'danger', () => removeCustom(e.id)) : h('span', { class: 'core-addon-slot delete', 'aria-hidden': 'true' });
      const actions = h('div', { class: 'core-addon-actions' }, optionControl, deleteControl, grip);
      const row = h('div', { class: 'core-addon', 'data-id': e.id }, ico, cb,
        h('div', { class: 'core-addon-main' },
          h('div', { class: 'core-addon-name' }, e.name || e.id, h('span', { class: 'core-dim' }, '  ' + e.id + ((s.ver || e.version) ? ' v' + (s.ver || e.version) + (s.ver && e.version && s.ver !== e.version ? ' (v' + e.version + ' ready)' : '') : '') + ' · ' + e.source + noBtn)),
          h('div', { class: 'core-dim' }, e.url),
          s.err ? h('div', { class: 'core-err' }, s.err) : null),
        h('div', { class: 'core-addon-meta' },
          h('span', { class: 'core-pill core-pill-' + s.state }, s.state + (s.update ? ' · update ready' : '')),
          s.from ? h('span', { class: 'core-dim' }, s.from + (s.bytes ? ' · ' + Math.round(s.bytes / 1024) + ' KB' : '')) : null),
        actions);
      if (!has) {   // no button = nothing to arrange: keep the row's layout, drop the handle
        grip.style.visibility = 'hidden'; grip.removeAttribute('tabindex'); grip.removeAttribute('role'); grip.setAttribute('aria-hidden', 'true');
        return row;
      }
      grip.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        ev.preventDefault();
        startRowDrag(ev, row, el);
      });
      grip.addEventListener('keydown', (ev) => {
        const d = ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : 0;
        if (!d) return;
        ev.preventDefault();
        nudgeAddon(e.id, d);
        const again = el.querySelector('[data-grip="' + e.id + '"]'); if (again) again.focus();
      });
      return row;
    });
    // What the dock really looks like right now, left to right, so the arrangement above can be checked at a glance.
    const shown = ui.dock.items();
    const orderHint = h('div', { class: 'core-order' },
      shown.length ? h('div', { class: 'core-order-btns', title: 'Your buttons, left to right' }, shown.map((b) => h('span', { class: 'core-order-chip', title: b.title }, dockIcon(b)))) : null,
      h('div', { class: 'core-dim' }, 'Drag the bars on the right of a row to rearrange. The top of the list is the left-most button; \u2699\ufe0f stays at the far left.'));
    const url = h('input', { class: 'core-input', placeholder: 'Addon URL (.js)', title: 'e.g. https://raw.githubusercontent.com/you/repo/main/addons/x.js', style: { flex: '1 1 240px', minWidth: '120px' } });
    el.replaceChildren(
      h('div', { class: 'core-dim', style: { marginBottom: '12px' } }, 'Core v' + Core.version + (root.__coreBoot && root.__coreBoot.pending() && root.__coreBoot.readyVersion() ? ' (v' + root.__coreBoot.readyVersion() + ' ready)' : '') + '  \u00b7  Manifest: ' + (MANIFEST || '(none)')),
      orderHint,
      ...rows.length ? rows : [h('div', { class: 'core-empty' }, 'No addons yet. Add a URL below or set CONFIG.manifest.')],
      h('div', { class: 'core-row', style: { marginTop: '16px' } }, url,
        ui.btn('Add by URL', 'success', () => { addCustom(url.value); url.value = ''; }),
        ui.btn('Check for updates', 'soft', checkForUpdates)));
  }
  // The addon manager is just another floating item - same system every addon uses.
  float.add({ id: 'addons', title: 'Addons', icon: '\u2699\ufe0f', order: 900, width: 900, render: renderAddonsTab });


  /* ---------------------------------------------------------------- me --- */
  // The player's own numbers, read once here so no addon re-implements it: stamina (+ regen and next tick),
  // level, exp, gold, gems, the server clock, and the player id. Source: the site's top bar (.gtb-inner). On pages
  // without that bar (event map, fetched documents) get() returns the last values seen, marked stale.
  //
  // The bar is live. The site's own scripts tick #stamina_timer and #server_time every second, and add the hourly
  // stamina to #stamina_span when the timer reaches 0 (the server already did it at HH:00:00). Core.dom.watch re-reads
  // the bar after every DOM change, so get() and 'me:update' follow those updates with no polling of their own.
  //
  // Big gold / gems are shown in short form in the bar ("3303348.038K" -> "3.3B"; see shortenBar). The exact value
  // is kept in data-core-raw and that is what get() returns, so shortening never costs precision. EXP, level and
  // stamina are left exactly as the site draws them.
  const me = (() => {
    const saved = store('me', { def: {} });
    const srvStore = store('server', { def: null, key: 'core:server' });   // server clock offset, shared by every player
    const DEFAULT_TZ = 19800;        // the game's server is on India time (UTC+5:30) until a page says otherwise
    const nint = (x) => parseInt(String(x == null ? '' : x).replace(/[^\d-]/g, ''), 10) || 0;
    const stat = (bar, label) => {
      const el = Array.from(bar.querySelectorAll('.gtb-stat')).find((e) => {
        const l = e.querySelector('.gtb-label'); return l && l.textContent.trim().toLowerCase() === label;
      });
      return el ? el.querySelector('.gtb-value') : null;
    };

    // ---- short form for the big numbers in the bar ----
    const SHORT_STATS = ['gold', 'gems'];
    const SHORT_MIN = 1e6;           // under this the site's own text ("2.279K") is already short
    function statNum(v) {            // exact value of a gold/gems element, whether or not we shortened it
      const t = v.textContent.trim(), raw = v.getAttribute('data-core-raw');
      return raw && v.getAttribute('data-core-short') === t ? +raw : parseNum(t);
    }
    function shortenBar(bar) {
      SHORT_STATS.forEach((label) => {
        const v = stat(bar, label);
        if (!v) return;
        const t = v.textContent.trim();
        if (v.getAttribute('data-core-short') === t) return;             // still the text we wrote
        const n = parseNum(t);
        if (Math.abs(n) >= SHORT_MIN) {
          const s = compact(n, { min: SHORT_MIN });
          v.setAttribute('data-core-raw', String(n)); v.setAttribute('data-core-short', s);
          v.title = n.toLocaleString();                                   // hover for the exact number
          v.textContent = s;
        } else if (v.hasAttribute('data-core-short')) {                  // the site rewrote it to something small
          v.removeAttribute('data-core-raw'); v.removeAttribute('data-core-short'); v.removeAttribute('title');
        }
      });
    }

    // ---- server clock ----
    // The page's #server_time holds data-epoch (server seconds at the moment it rendered the page) and data-tzoff
    // (seconds east of UTC). skew = server clock minus this browser's clock, measured once per page and remembered
    // (core:server) so pages without a top bar still know the server's time. The site's own text clock only counts
    // seconds from that epoch (and stalls in background tabs), so Core never reads the displayed text.
    let srv = null;                  // { tzoff, skew, known } measured on THIS page
    let fb = null, fbAt = 0;         // last remembered value, re-read at most every 5 s
    const renderedAt = () => {       // when the server rendered this page, on the browser's clock (about); null = can't tell
      try {
        const n = performance.getEntriesByType('navigation')[0];
        // A back/forward load can come straight from cache with an old epoch, and a page that has been open a while
        // is too late to measure from: neither tells us anything about the clock.
        if (n && n.responseStart > 0 && n.type !== 'back_forward' && performance.now() < 20000) return performance.timeOrigin + n.responseStart;
      } catch (_) { /* fall through */ }
      return null;
    };
    function measure(st) {
      const prior = srvStore.get(), at = renderedAt(), attr = st.getAttribute('data-tzoff');
      const tzoff = attr != null && attr !== '' && isFinite(+attr) ? +attr : (prior && prior.tzoff != null ? prior.tzoff : DEFAULT_TZ);
      const epochMs = (+st.getAttribute('data-epoch')) * 1000;
      let skew;
      if (at != null) skew = epochMs - at;
      else if (prior && isFinite(prior.skew)) skew = prior.skew;         // old/cached page: its epoch is stale, trust the last good measurement
      else skew = epochMs - Date.now();                                  // nothing better: assume the page is fresh
      if (at != null || !prior) srvStore.set({ tzoff, skew, ts: Date.now() });
      return { tzoff, skew, known: true };
    }
    // { tzoff, skew, known }. known:false = never seen a top bar, so this is the India-time default with no skew.
    function server() {
      if (srv) return Object.assign({}, srv);
      const t = Date.now();
      if (t - fbAt > 5000) { fbAt = t; fb = srvStore.get() || (saved.get() || {}).server || null; }
      return fb && isFinite(fb.skew) ? { tzoff: fb.tzoff == null ? DEFAULT_TZ : fb.tzoff, skew: fb.skew, known: true } : { tzoff: DEFAULT_TZ, skew: 0, known: false };
    }

    // doc = the live page (default) or any fetched Document that has the top bar. Only the live page can tell who the player is,
    // show their avatar, or measure the server clock.
    function readBar(doc) {
      const isLive = !doc || doc === document;
      const bar = (doc || document).querySelector('.gtb-inner');
      if (!bar) return null;
      const out = { pid: player.id() };
      const sp = bar.querySelector('#stamina_span');
      if (sp) {
        const box = sp.closest('.gtb-value'), mm = box && /([\d,]+)\s*\/\s*([\d,]+)/.exec(box.textContent);
        const tm = bar.querySelector('#stamina_timer');
        const regen = tm && /\+\s*([\d,]+)/.exec(tm.getAttribute('title') || '');
        const t = tm && /(\d+):(\d+)(?::(\d+))?/.exec(tm.textContent || '');
        const secs = t ? (t[3] != null ? (+t[1]) * 3600 + (+t[2]) * 60 + (+t[3]) : (+t[1]) * 60 + (+t[2])) : null;
        out.stamina = { cur: nint(sp.textContent), max: mm ? nint(mm[2]) : 0, regen: regen ? nint(regen[1]) : 0, nextTickAt: secs == null ? 0 : Date.now() + secs * 1000 };
      }
      const g = stat(bar, 'gold'); if (g) out.gold = statNum(g);
      const gm = stat(bar, 'gems'); if (gm) out.gems = statNum(gm);
      const lv = bar.querySelector('.gtb-level'); if (lv) out.level = nint(lv.textContent);
      if (isLive) { const who = player.info(); if (who.name) out.name = who.name; if (who.avatar) out.avatar = who.avatar; }
      const ex = bar.querySelector('.gtb-exp-top');
      if (ex) {
        const spans = ex.querySelectorAll('span'), mm = /([\d,]+)\s*\/\s*([\d,]+)/.exec(spans.length ? spans[spans.length - 1].textContent : ex.textContent);
        const fill = bar.querySelector('.gtb-exp-fill'), w = fill && /([\d.]+)\s*%/.exec(fill.getAttribute('style') || '');
        if (mm) out.exp = { cur: nint(mm[1]), max: nint(mm[2]), pct: w ? parseFloat(w[1]) : (nint(mm[2]) ? Math.round(nint(mm[1]) / nint(mm[2]) * 1000) / 10 : 0) };
      }
      const st = isLive && bar.querySelector('#server_time');
      if (st && st.getAttribute('data-epoch')) { if (!srv) srv = measure(st); out.server = Object.assign({}, srv); }
      return out;
    }

    // ---- what is known, and who is newest ----
    // The bar on the page is only a COPY of the player's numbers, and often an old one: a page can be hours old, a background tab's
    // timers are throttled, another tab may have used a potion since. So the bar is one witness among several, and every witness is
    // stamped with WHEN it saw the numbers:
    //   - the bar changing (the site's own script moved it)        stamped when Core noticed
    //   - a response or page that was fetched (attack, game_dash)  stamped when that REQUEST STARTED, so it can never beat a change
    //                                                              seen after it was already on its way
    //   - another tab's snapshot (core:<pid>:me)                   stamped by that tab
    // The newest witness wins. When it beats the bar, the bar is rewritten to match (stamina, exp, level); gold and gems are tracked
    // but never rewritten. A fetched value therefore always beats a stale bar, and a bar the site just changed beats an older fetch.
    const GROUPS = ['stamina', 'exp', 'level', 'gold', 'gems'];
    const WRITE = { stamina: true, exp: true, level: true };
    const known = {};     // group -> { v, at, src }    the best value we have
    const seenDom = {};   // group -> signature of what the bar showed when Core last looked at it or wrote it (tells the site's change from ours)
    const gsig = (g, v) => JSON.stringify(g === 'stamina' || g === 'exp' ? [v && v.cur, v && v.max] : v);
    const fin = (x) => (x != null && x !== '' && isFinite(+x) ? +x : null);
    const atMap = () => { const m = {}; GROUPS.forEach((g) => { if (known[g]) m[g] = known[g].at; }); return m; };
    const newestAt = () => Math.max(0, ...GROUPS.map((g) => (known[g] ? known[g].at : 0)));
    // A page restored from the browser's back/forward cache shows the numbers it had when it was left: unknown age, so it never beats anything.
    const firstAt = () => (renderedAt() != null ? Date.now() : 0);

    function writeDom(g, v) {
      const bar = document.querySelector('.gtb-inner');
      if (!bar || !WRITE[g] || v == null) return;
      try {
        if (g === 'stamina') {
          const sp = bar.querySelector('#stamina_span');
          if (sp && nint(sp.textContent) !== v.cur) sp.textContent = fmt(v.cur);
        } else if (g === 'exp') {
          const top = bar.querySelector('.gtb-exp-top span:last-child'), fill = bar.querySelector('.gtb-exp-fill');
          if (v.max > 0) {
            if (top) top.textContent = fmt(v.cur) + ' / ' + fmt(v.max);
            if (fill) fill.style.width = Math.min(100, v.cur / v.max * 100) + '%';
          }
        } else if (g === 'level') {
          const lv = bar.querySelector('.gtb-level');
          if (lv && nint(lv.textContent) !== v) lv.textContent = /\d/.test(lv.textContent) ? lv.textContent.replace(/\d[\d,]*/, String(v)) : 'LV ' + v;
        }
      } catch (e) { warn('could not update the top bar', e); }
      const now = readBar();
      if (now && now[g] != null) seenDom[g] = gsig(g, now[g]);   // remember it as ours, so it is not mistaken for the site's change
    }
    // Looks at the bar. A group whose numbers differ from what we last saw there was changed by the site just now: that is the
    // newest news, unless something fetched is already newer, in which case the bar is put right.
    function observeDom() {
      const live = readBar();
      if (!live) return null;
      const now = Date.now();
      GROUPS.forEach((g) => {
        if (live[g] == null) return;
        const sig = gsig(g, live[g]);
        if (seenDom[g] === sig) return;
        const first = seenDom[g] === undefined, at = first ? firstAt() : now, k = known[g];
        seenDom[g] = sig;
        if (!k || at >= k.at) known[g] = { v: live[g], at, src: 'page' };
        else if (gsig(g, k.v) !== sig) writeDom(g, k.v);
      });
      return live;
    }
    function merge(g, prev, raw) {
      if (g === 'stamina') return Object.assign({ cur: 0, max: 0, regen: 0, nextTickAt: 0 }, prev, raw);
      if (g === 'exp') { const e = Object.assign({ cur: 0, max: 0, pct: 0 }, prev, raw); e.pct = e.max ? Math.round(e.cur / e.max * 1000) / 10 : e.pct; return e; }
      return raw;
    }
    function norm(p) {
      const out = {};
      ['stamina', 'exp'].forEach((g) => {
        const x = p[g]; if (x == null) return;
        const o = typeof x === 'object' ? x : { cur: x };
        if (fin(o.cur) == null) return;
        const v = { cur: fin(o.cur) };
        ['max', 'regen', 'nextTickAt'].forEach((f) => { if (fin(o[f]) != null) v[f] = fin(o[f]); });
        out[g] = v;
      });
      ['level', 'gold', 'gems'].forEach((g) => { if (fin(p[g]) != null) out[g] = fin(p[g]); });
      return out;
    }
    // true when the value really changed. The same value from a newer witness only refreshes its timestamp.
    function put(g, raw, at, src) {
      const k = known[g];
      if (k && k.at > at) return false;                       // something newer is already known
      const v = merge(g, k && k.v, raw);
      if (k && gsig(g, k.v) === gsig(g, v)) { known[g] = { v: k.v, at, src }; return false; }
      known[g] = { v, at, src };
      writeDom(g, v);
      return true;
    }

    function merged(live) {
      const sv = live ? null : (saved.get() || {});
      const out = Object.assign({}, live || Object.assign({ pid: player.id() }, sv));
      GROUPS.forEach((g) => {
        const k = known[g];
        if (k && (live || !(sv.at && sv.at[g] > k.at))) out[g] = k.v;
      });
      if (live && live.stamina && out.stamina) out.stamina = Object.assign({}, out.stamina, { regen: live.stamina.regen || out.stamina.regen, nextTickAt: live.stamina.nextTickAt || out.stamina.nextTickAt });
      return out;
    }
    // Change detector: ignores the ticking timer/clock so 'me:update' only fires when a real value moved.
    const sigOf = (v) => JSON.stringify([v.stamina && [v.stamina.cur, v.stamina.max, v.stamina.regen], v.gold, v.gems, v.level, v.exp && [v.exp.cur, v.exp.max]]);
    let lastSig = '', lastSave = 0;
    function publish() {
      const live = observeDom(), cur = merged(live), now = Date.now();
      const sig = sigOf(cur), changed = sig !== lastSig;
      if (cur.pid !== 'default' && (changed || now - lastSave > 30000)) { lastSave = now; saved.set(Object.assign({}, cur, { ts: now, at: atMap() })); }
      if (changed) { lastSig = sig; emit('me:update', Object.assign({ stale: false, ageMs: 0 }, cur)); }
      return live;
    }
    function refresh() {
      const bar = document.querySelector('.gtb-inner');
      if (!bar) return null;
      shortenBar(bar);
      return publish();
    }
    function get() {
      const live = observeDom(), out = merged(live), ts = Date.now();
      if (live) return Object.assign({ stale: false, ageMs: 0, ts }, out, { server: live.server || server(), at: atMap() });
      const c = saved.get() || {}, newest = Math.max(newestAt(), c.ts || 0), at = Object.assign({}, c.at);
      GROUPS.forEach((g) => { if (known[g] && known[g].at > (at[g] || 0)) at[g] = known[g].at; });
      // no top bar here: what this tab was told, or the last snapshot any tab saved
      return Object.assign(out, { server: server(), stale: !(newestAt() && ts - newestAt() < 60000), ageMs: newest ? ts - newest : null, at });
    }

    // ---- telling Core.me something newer ----
    // apply({ stamina: 812, exp: { cur, max }, level: 41, gold, gems }, { at?, src? })
    //   Absolute numbers (never "add 5"). Every field is optional. stamina / exp may be a plain number (keeps the known max) or an object.
    //   at = when YOU saw these numbers (ms since epoch, default now). Anything already known that is newer is kept. Returns true if a number changed.
    function apply(patch, o = {}) {
      if (!patch || typeof patch !== 'object') return false;
      const at = o.at != null ? o.at : Date.now(), src = o.src || 'api', p = norm(patch);
      observeDom();                                          // learn what the page itself changed first, so it is not overwritten blindly
      let changed = false;
      Object.keys(p).forEach((g) => { if (put(g, p[g], at, src)) changed = true; });
      if (changed) publish();
      return changed;
    }
    // The one place that turns "I earned this much exp" into the bar: adds to the known exp, rolls over into the next level with the
    // game's formula, and (on a level-up, which refills stamina) asks the server for the real numbers.
    // Returns true when it took care of the exp, false when it could not (no exp known yet, e.g. no top bar was ever seen): only then should
    // a caller do its own bar update.
    const expRequired = (level) => Math.round(100 + Math.pow(2.5 * (level + 1), 2));
    function addExp(delta, o = {}) {
      delta = fin(delta);
      if (!(delta > 0)) return false;
      observeDom();
      const e = known.exp && known.exp.v, l = known.level ? known.level.v : null;
      if (!e || !(e.max > 0)) return false;
      let cur = e.cur + delta, max = e.max, level = l;
      for (let n = 0; cur >= max && n < 1000; n++) {
        if (level == null) return false;                     // would level up but the level is unknown: do not guess
        cur -= max; level += 1; max = expRequired(level);
      }
      const up = level !== l;
      const patch = { exp: { cur, max } }; if (level != null) patch.level = level;
      apply(patch, { at: o.at, src: o.src || 'attack' });
      if (up) syncSoon();
      return true;                                           // handled (even if a newer number made apply keep its own): callers must not add it a second time
    }
    // Hand it an attack response ({ stamina, xp_delta, ... }) and it does the rest. opts.expDefault = exp to add when the response has none.
    function fromAttack(d, o = {}) {
      if (!d || typeof d !== 'object') return false;
      let changed = false;
      if (fin(d.stamina) != null && apply({ stamina: fin(d.stamina) }, { at: o.at, src: 'attack' })) changed = true;
      const xp = d.xp_delta != null ? fin(d.xp_delta) : (o.expDefault != null ? fin(o.expDefault) : null);
      if (xp != null && addExp(xp, { at: o.at, src: 'attack' })) changed = true;
      return changed;
    }
    // Reads the top bar of a FETCHED page (a Document, or its HTML) and applies it. This is what makes a fresh fetch beat a stale page.
    function ingest(src, o = {}) {
      let doc = src;
      try { if (typeof src === 'string') doc = new DOMParser().parseFromString(src, 'text/html'); } catch (_) { return false; }
      if (!doc || !doc.querySelector || doc === document) return false;
      const r = readBar(doc);
      if (!r) return false;
      const patch = {}; GROUPS.forEach((g) => { if (r[g] != null) patch[g] = r[g]; });
      syncedAt = Date.now();
      return apply(patch, { at: o.at, src: o.src || 'fetch' });
    }
    // Fetches a light page that carries the top bar and applies it: the real numbers, right now. Several callers share one request.
    const SYNC_URL = '/game_dash.php';
    let syncJob = null, syncedAt = 0, hiddenAt = 0;
    function sync() {
      if (syncJob) return syncJob;
      const before = newestAt();
      const job = net.fetchText(SYNC_URL, { force: true }).catch(() => null)
        .then(() => Object.assign(get(), { synced: newestAt() > before }))
        .finally(() => { if (syncJob === job) syncJob = null; });
      return (syncJob = job);
    }
    const syncSoon = debounce(() => { sync(); }, 600);

    // Pages fetched by Core (and anything handed to ingest) carry numbers: take them.
    net.onText((href, text, at) => { if (text && /id=["']stamina_span["']/.test(text)) ingest(text, { at, src: 'fetch' }); });
    // Any attack response says exactly how much stamina is left (a plain number, so taking it can never double-count).
    // Exp is NOT taken from here: the page's own script already adds it to the bar for its own attacks, and an "add" would count twice.
    net.watch(/\/damage\.php/, (r) => { if (r.json && fin(r.json.stamina) != null) apply({ stamina: fin(r.json.stamina) }, { src: 'attack' }); }, { method: 'POST' });
    // After any potion (stamina, hp, ...) the numbers moved and no response says how: ask the server.
    net.watch(/\/use_item\.php|\/user_heal_potion\.php/, () => syncSoon(), { method: 'POST' });
    // A tab that was hidden for a while (its timers are throttled) shows old numbers: when it comes back, fetch the real ones.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 60000 && Date.now() - syncedAt > 60000 && document.querySelector('.gtb-inner')) syncSoon();
    });
    // Another tab of the same player saved newer numbers: take whatever is newer than what this tab knows.
    saved.watch((v) => {
      if (!v || !v.at || (v.pid && v.pid !== player.id())) return;
      let changed = false;
      observeDom();
      GROUPS.forEach((g) => { const t = v.at[g]; if (v[g] != null && t > ((known[g] && known[g].at) || 0) && put(g, v[g], t, 'tab')) changed = true; });
      if (changed) publish();
    });

    // Stamina now. When the numbers are old (stale snapshot) this adds the hourly regen that must have happened since.
    function staminaEstimate(now = Date.now()) {
      const s = get().stamina;
      if (!s) return null;
      if (!s.regen || !s.nextTickAt || now < s.nextTickAt) return s.cur;
      return Math.min(s.max || Infinity, s.cur + (Math.floor((now - s.nextTickAt) / 3600000) + 1) * s.regen);
    }
    // The server's clock (ms since epoch). Uses the offset measured on the last page that had the top bar.
    function serverNow() { return Date.now() + server().skew; }
    // Seconds until the next top of the hour on the SERVER's local clock (when stamina ticks).
    function secondsToTick(now = serverNow()) { return 3600 - (Math.floor(now / 1000) + server().tzoff) % 3600; }
    const watch = (cb) => on('me:update', cb);
    dom.watch(refresh);
    return { get, refresh, staminaEstimate, serverNow, secondsToTick, server, watch, apply, addExp, fromAttack, ingest, sync, expRequired };
  })();

  /* ------------------------------------------------------------- clock --- */
  // The game's clock, on the SERVER's time zone (India, UTC+5:30, no daylight saving), not the player's. The game's
  // "Monday" starts at 00:00 there, and stamina ticks on its hour, so "only on Mondays" or "after 14:30" has to be
  // asked of THIS clock. It also puts the weekday next to the time in the top bar ("🕒 Server Thu 4:10:43 AM").
  //
  //   Core.clock.now()                 server time as epoch ms (same scale as Date.now(); only the offset is measured)
  //   Core.clock.parts(ms?)            { year, month 1-12, date, hour, minute, second, dow, isoDow, dayName, dayShort,
  //                                      secOfDay, ymd 'YYYY-MM-DD', hms 'HH:MM:SS', iso '...+05:30', offset '+05:30',
  //                                      tzoff (seconds), epoch, known }     dow: 0 = Sunday .. 6 = Saturday (JS getDay)
  //                                                                          isoDow: 1 = Monday .. 7 = Sunday
  //   Core.clock.dow() · isoDow() · dayName(short?)     today's weekday as a number / name
  //   Core.clock.dayIndex(d)           'mon' | 'Monday' | 1 -> 1 (0 and 7 both mean Sunday); -1 if it isn't a day
  //   Core.clock.is('mon') · is('sat', 'sun') · is(['sat', 'sun'])      is it one of these days (server time)
  //   Core.clock.isAfter('14:30', day?) · isBefore('18:00', day?)      time of day, 'HH:MM[:SS]' or '2:30 pm'; day optional
  //   Core.clock.between('09:00', '17:00')                             may wrap midnight: between('22:00', '02:00')
  //   Core.clock.matches({ day, after, before })   all given parts must hold: matches({ day: ['sat', 'sun'], after: '14:00' })
  //   Core.clock.when(spec, fn)        runs fn(parts) only if matches(spec); returns whether it ran
  //   Core.clock.next(day, time, from?) -> epoch ms of the next time it is that day + time (day null/'*' = any day)
  //   Core.clock.until(day, time)      ms from now to that moment
  //   Core.clock.at(day, time, fn, { repeat = true, grace = 300000 }) -> cancel()   call fn(parts) at that moment, every
  //                                    week (or every day when day is null). A moment missed by more than `grace` ms
  //                                    (computer asleep, tab frozen) is skipped.
  //   Core.clock.onDay(cb) · onTick(cb) -> unsubscribe   server date rolled over / every second; also on the bus as
  //                                    'clock:day' and 'clock:tick' once either is subscribed.
  //   Core.clock.known                 false until a page with the top bar has been seen (then it is the India default)
  const clock = (() => {
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const DAY_MS = 864e5;
    const p2 = (n) => (n < 10 ? '0' : '') + n;

    function dayIndex(d) {
      if (typeof d === 'number') return Number.isInteger(d) && d >= 0 && d <= 7 ? d % 7 : -1;
      const s = String(d == null ? '' : d).trim().toLowerCase();
      if (/^\d$/.test(s)) return dayIndex(+s);
      return s.length >= 3 ? DAYS.findIndex((n) => n.toLowerCase().startsWith(s)) : -1;
    }
    function dayList(args) {
      const out = [];
      [].concat(args).flat(Infinity).forEach((d) => { const i = dayIndex(d); if (i < 0) warn('clock: "' + d + '" is not a day of the week'); else out.push(i); });
      return out;
    }
    function timeSecs(t) {                 // 'HH:MM', 'HH:MM:SS', '2:30 pm', or seconds since midnight -> seconds, -1 if invalid
      if (typeof t === 'number') return t >= 0 && t < 86400 ? Math.floor(t) : -1;
      const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?\s*$/i.exec(String(t == null ? '' : t));
      if (!m) { warn('clock: "' + t + '" is not a time (use HH:MM)'); return -1; }
      let h = +m[1]; const mi = +m[2], s = +(m[3] || 0), ap = (m[4] || '').toLowerCase();
      if (ap) { if (h < 1 || h > 12) return -1; h = (h % 12) + (ap === 'pm' ? 12 : 0); }
      return h > 23 || mi > 59 || s > 59 ? -1 : h * 3600 + mi * 60 + s;
    }

    const now = () => Date.now() + me.server().skew;
    function parts(ms) {
      const sv = me.server(), t = ms == null ? Date.now() + sv.skew : +ms;
      const d = new Date(t + sv.tzoff * 1000);                 // shifted, so the UTC getters read the SERVER's wall clock
      const dow = d.getUTCDay(), hour = d.getUTCHours(), minute = d.getUTCMinutes(), second = d.getUTCSeconds();
      const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1, date = d.getUTCDate();
      const a = Math.abs(sv.tzoff), offset = (sv.tzoff < 0 ? '-' : '+') + p2(Math.floor(a / 3600)) + ':' + p2(Math.floor((a % 3600) / 60));
      const ymd = year + '-' + p2(month) + '-' + p2(date), hms = p2(hour) + ':' + p2(minute) + ':' + p2(second);
      return {
        epoch: t, tzoff: sv.tzoff, offset, known: sv.known,
        year, month, date, hour, minute, second,
        dow, isoDow: dow || 7, dayName: DAYS[dow], dayShort: DAYS[dow].slice(0, 3),
        secOfDay: hour * 3600 + minute * 60 + second, ymd, hms, iso: ymd + 'T' + hms + offset,
      };
    }

    const dow = () => parts().dow;
    const isoDow = () => parts().isoDow;
    const dayName = (short) => (short ? parts().dayShort : parts().dayName);
    const is = (...days) => dayList(days).includes(parts().dow);
    function isAfter(time, day) {
      const s = timeSecs(time); if (s < 0) return false;
      const p = parts(); return (day == null || dayList([day]).includes(p.dow)) && p.secOfDay >= s;
    }
    function isBefore(time, day) {
      const s = timeSecs(time); if (s < 0) return false;
      const p = parts(); return (day == null || dayList([day]).includes(p.dow)) && p.secOfDay < s;
    }
    function between(from, to) {
      const a = timeSecs(from), b = timeSecs(to); if (a < 0 || b < 0) return false;
      const s = parts().secOfDay; return a <= b ? s >= a && s < b : s >= a || s < b;
    }
    function matches(spec) {
      if (spec == null) return true;
      if (typeof spec !== 'object' || Array.isArray(spec)) spec = { day: spec };
      const p = parts();
      if (spec.day != null && !dayList([spec.day]).includes(p.dow)) return false;
      if (spec.after != null) { const s = timeSecs(spec.after); if (s < 0 || p.secOfDay < s) return false; }
      if (spec.before != null) { const s = timeSecs(spec.before); if (s < 0 || p.secOfDay >= s) return false; }
      return true;
    }
    function when(spec, fn) { if (!matches(spec)) return false; fn(parts()); return true; }

    // Next moment (epoch ms) at or after `from` (default now) that is one of `day` at `time`. Null if the arguments are invalid.
    function next(day, time, from) {
      const secs = time == null ? 0 : timeSecs(time); if (secs < 0) return null;
      const set = day == null || day === '*' ? null : dayList([day]);
      if (set && !set.length) return null;
      const off = me.server().tzoff * 1000, f = (from == null ? now() : +from) + off;   // server wall clock, as if it were UTC
      const midnight = f - (((f % DAY_MS) + DAY_MS) % DAY_MS);
      for (let k = 0; k < 8; k++) {
        const t = midnight + k * DAY_MS + secs * 1000;
        if (t >= f && (!set || set.includes(new Date(t).getUTCDay()))) return t - off;
      }
      return null;
    }
    const until = (day, time) => { const t = next(day, time); return t == null ? null : Math.max(0, t - now()); };

    // One shared 1 s ticker, started by the first at / onDay / onTick. Jobs compare against the clock instead of
    // using one long setTimeout, so a sleeping computer or a throttled background tab can't make them drift.
    const jobs = new Set();
    let timer = null, lastYmd = null;
    function tick() {
      const t = now();
      jobs.forEach((j) => {
        if (t < j.target) return;
        const late = t - j.target;
        if (j.repeat) j.target = next(j.day, j.time, Math.max(t, j.target) + 1000); else jobs.delete(j);
        if (late <= j.grace) { try { j.fn(parts(t)); } catch (e) { warn('clock.at callback threw', e); } }
      });
      const p = parts(t);
      if (lastYmd !== null && p.ymd !== lastYmd) emit('clock:day', p);
      lastYmd = p.ymd;
      emit('clock:tick', p);
    }
    const ensureTicker = () => { if (!timer) { lastYmd = parts().ymd; timer = setInterval(tick, 1000); } };
    function at(day, time, fn, o = {}) {
      const target = next(day, time);
      if (target == null || typeof fn !== 'function') return () => {};
      const job = { day, time, fn, target, repeat: o.repeat !== false, grace: o.grace == null ? 300000 : o.grace };
      jobs.add(job); ensureTicker();
      return () => jobs.delete(job);
    }
    const onDay = (cb) => { ensureTicker(); return on('clock:day', cb); };
    const onTick = (cb) => { ensureTicker(); return on('clock:tick', cb); };

    // The weekday beside the server time in the top bar. It is its own element: the site's script rewrites the
    // text of #server_time every second, so anything put inside it would be erased. Idempotent (dom.watch).
    ui.css('clock', '.gtb-day{font-weight:700;color:#ffd166;margin-right:4px}'
      + '.gtb-stat.time-chip .gtb-label{display:none}');   // the 🕒 already says "server"; frees room for the weekday and the buttons beside the level
    function paintDay() {
      const st = document.getElementById('server_time'), chip = st && st.closest('.gtb-stat');
      if (!chip) return;
      let el = chip.querySelector('.gtb-day');
      if (!el) { el = h('span', { class: 'gtb-day' }); st.before(el); }
      const p = parts(), tip = p.dayName + ', ' + p.date + ' ' + MONTHS[p.month - 1] + ' ' + p.year + ' · server time (UTC' + p.offset + ')';
      if (el.textContent !== p.dayShort) el.textContent = p.dayShort;
      if (el.title !== tip) el.title = tip;
    }
    dom.watch(paintDay);

    return {
      now, parts, dow, isoDow, dayName, dayIndex, is, isAfter, isBefore, between, matches, when, next, until, at, onDay, onTick,
      get known() { return me.server().known; },
    };
  })();


  /* -------------------------------------------------------------- csrf --- */
  // One registry for the site's CSRF tokens, so a later site change that adds a token to more endpoints is one
  // register() call, not a hunt through every addon.
  //   Core.csrf.register(name, { get, page, re, field, expired })
  //     get      () => token | null     read it from the current page (a page global)
  //     page     '/pets.php'            a page that carries the token ...
  //     re       /const X = "(...)"/    ... and the regex whose group 1 is the token (used by refresh)
  //     field    'csrf_token'           form field name POSTs send it under (null = read-only)
  //     expired  /regex/                tells an "expired" reply apart (also matches json.code === 'csrf_expired')
  //   Core.csrf.get(name) · set(name, token) · refresh(name) -> Promise<token|null> · post(name, url, params)
  // post() adds the token, and if the reply says it expired, refreshes it and retries ONCE.
  const csrf = (() => {
    const src = new Map(), tok = new Map(), busy = new Map();
    function register(name, o) { src.set(name, Object.assign({ field: 'csrf_token', expired: /token expired|csrf_expired/i }, o)); return api; }
    function get(name) {
      if (tok.has(name) && tok.get(name)) return tok.get(name);
      const s = src.get(name);
      let v = null; try { v = s && s.get ? s.get() : null; } catch (_) { /* not on this page */ }
      if (v) tok.set(name, String(v));
      return v ? String(v) : '';
    }
    function set(name, token) { if (token) tok.set(name, String(token)); return token; }
    function refresh(name) {
      const s = src.get(name);
      if (!s || !s.page || !s.re) return Promise.resolve(null);
      if (busy.has(name)) return busy.get(name);
      const p = (async () => {
        try {
          const html = await (await root.fetch(abs0(s.page), { credentials: 'include', cache: 'no-store' })).text();
          const m = s.re.exec(html);
          if (m && m[1]) { tok.set(name, m[1]); return m[1]; }
        } catch (_) { /* leave the old token */ }
        return null;
      })();
      busy.set(name, p);
      p.finally(() => busy.delete(name));
      return p;
    }
    const abs0 = (u) => new URL(u, root.location.origin).href;
    const isExpired = (s, r) => !!((r.json && (r.json.code === 'csrf_expired' || s.expired.test(String(r.json.message || '')))) || (!r.json && s.expired.test(String(r.text || '').slice(0, 300))));
    async function post(name, url, params, o = {}) {
      const s = src.get(name);
      if (!s) throw new Error('unknown csrf source: ' + name);
      if (!s.field) throw new Error('csrf source "' + name + '" is read-only (no field)');
      const send = () => {
        const p = new URLSearchParams(params instanceof URLSearchParams ? params.toString() : (params || {}));
        p.set(s.field, get(name));
        return net.post(url, p, Object.assign({ json: true }, o));
      };
      let r = await send();
      if (isExpired(s, r)) { tok.delete(name); await refresh(name); r = await send(); }
      return r;
    }
    on('auth:signedin', () => tok.clear());   // tokens belong to the session that was just replaced
    const api = { register, get, set, refresh, post };
    // Known from the real pages (see the guide, "Site knowledge"):
    register('petSigil', { page: '/pets.php', re: /const\s+PET_SIGIL_CSRF\s*=\s*"([^"]*)"/, get: () => (typeof PET_SIGIL_CSRF === 'undefined' ? null : PET_SIGIL_CSRF), field: 'csrf_token', expired: /security token expired|csrf_expired/i });
    register('expPotion', { get: () => (root.expPotionSettings && root.expPotionSettings.csrf) || null, field: null });
    return api;
  })();


  /* -------------------------------------------------------------- lock --- */
  // Web Locks, as the Ascension Assistant / Cube Suite use them. A lock is held by a promise that never
  // resolves, and the browser frees it the instant this tab's JS context goes away (closed, crashed, discarded):
  // nothing to poll, no stale timestamp, no read-then-write race between two tabs.
  //   Core.lock.hold(name, opts, onLost) -> Promise<boolean>
  //       opts is navigator.locks.request's: {} waits in line until granted, { ifAvailable:true } resolves false
  //       at once if someone else has it, { steal:true } takes it from the holder (who gets onLost).
  //       Resolves true once THIS tab holds it, and keeps holding until release(name) or the tab ends.
  //   Core.lock.release(name) · held(name) · available() · query(name) -> Promise<{ held, pending }>
  //   Core.lock.elect(name, { onLead, onFollow, onLost }) -> Promise<'leader'|'follower'>
  //       one tab leads, the others follow and are promoted automatically when the leader's tab dies.
  const lock = (() => {
    const releasers = {};
    const available = () => !!(navigator.locks && typeof navigator.locks.request === 'function');
    function hold(name, opts, onLost) {
      return new Promise((resolve) => {
        if (!available()) { resolve(false); return; }
        if (releasers[name]) { resolve(true); return; }            // this tab already holds it
        let granted = false;
        try {
          navigator.locks.request(name, opts || {}, (l) => {
            if (!l) { resolve(false); return; }                      // ifAvailable and it was taken
            granted = true; resolve(true);
            return new Promise((release) => { releasers[name] = release; });
          }).then(() => {}, (e) => {
            if (!granted) resolve(false);
            else if (e && e.name === 'AbortError') { delete releasers[name]; if (onLost) { try { onLost(); } catch (err) { warn('lock onLost threw', err); } } }
          });
        } catch (_) { resolve(false); }
      });
    }
    function release(name) { const r = releasers[name]; if (r) { delete releasers[name]; r(); } }
    async function query(name) {
      try {
        const q = await navigator.locks.query();
        return { held: q.held.filter((x) => x.name === rn(name)).length, pending: q.pending.filter((x) => x.name === rn(name)).length };
      } catch (_) { return { held: 0, pending: 0 }; }
    }
    async function elect(name, o = {}) {
      if (!available()) { if (o.onLead) o.onLead(); return 'leader'; }   // no Web Locks: behave like a single tab
      if (await hold(name, { ifAvailable: true }, o.onLost)) { if (o.onLead) o.onLead(); return 'leader'; }
      if (o.onFollow) o.onFollow();
      hold(name, {}, o.onLost).then((ok) => { if (ok && o.onLead) o.onLead(); });   // queued: granted when the leader's tab dies
      return 'follower';
    }
    return { hold, release, held: (n) => !!releasers[n], available, query, elect };
  })();

  /* --------------------------------------------------------- keepAlive --- */
  // Keeps a background tab from being throttled, frozen or discarded. Three independent signals (browsers treat
  // them as "this tab is doing something"; none is a guarantee, so use all of them for an automation tab):
  //   lock   a Web Lock held by this tab (exempts it from freezing/discarding; no gesture needed)
  //   rtc    a loopback WebRTC data channel inside the page (no signaling, no camera/mic prompt)
  //   audio  a near-silent 20 Hz oscillator (spares "recently audible" tabs). Needs the browser's autoplay
  //          permission: it retries resume() every 15 s and on any click/keypress in the tab.
  //   Core.keepAlive.start({ lock, rtc, audio })   all default true  -> Promise<status>
  //   Core.keepAlive.stop() · status() -> { on:bool, lock:bool, rtc:'open'|'connecting'|'closed'|'off', audio:'running'|'suspended'|'off' }
  //   startLock/stopLock · startRtc/stopRtc · startAudio/stopAudio   each signal on its own
  //   Core.keepAlive.on() -> bool: has it been asked to run in this tab (whatever the signals are doing right now)
  //   Core.on('keepalive:change', status => ...)   fires on every real change of status() / on(), whoever caused it
  //                                    (a button, an addon, Core.tab). status() also carries `on`. Per tab, not shared.
  // Only start it in the tab that really works in the background; every call is idempotent.
  const keepAlive = (() => {
    const LOCK = 'core_keepalive:' + TAB;       // per-tab name so a 2nd tab is never queued behind the 1st
    let wantLock = false, lockOn = false, wantRtc = false, rtc = null, rtcTimer = null, audio = null, resumeTimer = null, gesture = null;

    // Tell listeners when something visible changed (deduped, so it is safe to call after every step).
    let lastSig = '';
    const wanted = () => wantLock || wantRtc || !!audio;
    function notify() {
      const st = status(), sig = JSON.stringify(st);
      if (sig === lastSig) return;
      lastSig = sig; emit('keepalive:change', st);
    }

    let lockP = null;
    function startLock() {
      wantLock = true;
      notify();
      if (lockOn) return Promise.resolve(true);
      if (lockP) return lockP;                                   // a request is already in flight
      lockP = lock.hold(LOCK, {}).then((ok) => { lockP = null; if (ok && !wantLock) { lock.release(LOCK); notify(); return false; } lockOn = ok; notify(); return ok; });
      return lockP;
    }
    function stopLock() { wantLock = false; lockOn = false; lock.release(LOCK); notify(); }

    function startRtc() {
      wantRtc = true;
      if (rtc || typeof RTCPeerConnection === 'undefined') return;
      try {
        const pc1 = new RTCPeerConnection(), pc2 = new RTCPeerConnection();
        pc1.onicecandidate = (e) => { if (e.candidate) pc2.addIceCandidate(e.candidate).catch(() => {}); };
        pc2.onicecandidate = (e) => { if (e.candidate) pc1.addIceCandidate(e.candidate).catch(() => {}); };
        const channel = pc1.createDataChannel('core-keepalive');
        // If it ever drops (e.g. after a long freeze/resume), reopen it rather than silently losing the exemption.
        channel.onclose = () => { if (rtc && rtc.channel === channel) { rtc = null; if (wantRtc) { clearTimeout(rtcTimer); rtcTimer = setTimeout(startRtc, 1000); } } notify(); };
        channel.onopen = notify;
        rtc = { pc1, pc2, channel };
        notify();
        pc1.createOffer().then((o) => pc1.setLocalDescription(o))
          .then(() => pc2.setRemoteDescription(pc1.localDescription))
          .then(() => pc2.createAnswer()).then((a) => pc2.setLocalDescription(a))
          .then(() => pc1.setRemoteDescription(pc2.localDescription))
          .catch((e) => warn('keep-alive RTC negotiation failed', e && e.message));
      } catch (e) { warn('keep-alive RTC failed to start', e && e.message); }
    }
    function stopRtc() {
      wantRtc = false; clearTimeout(rtcTimer);
      if (rtc) { try { rtc.channel.onclose = null; rtc.pc1.close(); rtc.pc2.close(); } catch (_) { /* */ } rtc = null; }
      notify();
    }

    const tryResume = () => { if (audio && audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {}); };
    function startAudio() {
      if (audio) return;
      try {
        const Ctx = root.AudioContext || root.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx(), gain = ctx.createGain(), osc = ctx.createOscillator();
        gain.gain.value = 0.001; osc.frequency.value = 20;
        osc.connect(gain).connect(ctx.destination); osc.start();
        audio = { ctx, osc };
        ctx.onstatechange = notify;
        tryResume();
        notify();
        gesture = tryResume;
        document.addEventListener('click', gesture, true); document.addEventListener('keydown', gesture, true);
        resumeTimer = setInterval(tryResume, 15000);
      } catch (e) { warn('keep-alive audio failed to start', e && e.message); }
    }
    function stopAudio() {
      clearInterval(resumeTimer); resumeTimer = null;
      if (gesture) { document.removeEventListener('click', gesture, true); document.removeEventListener('keydown', gesture, true); gesture = null; }
      if (audio) { try { audio.ctx.onstatechange = null; audio.osc.stop(); audio.ctx.close(); } catch (_) { /* */ } audio = null; }
      notify();
    }

    const status = () => ({ on: wanted(), lock: lockOn, rtc: rtc ? rtc.channel.readyState : 'off', audio: audio ? audio.ctx.state : 'off' });
    async function start(o = {}) {
      if (o.audio !== false) startAudio();
      if (o.rtc !== false) startRtc();
      if (o.lock !== false) await startLock();
      return status();
    }
    function stop() { stopLock(); stopRtc(); stopAudio(); }
    return { start, stop, status, on: wanted, startLock, stopLock, startRtc, stopRtc, startAudio, stopAudio };
  })();

  /* --------------------------------------------------------------- tab --- */
  // "Which tab does the work?" Several tabs of the game are open; one is the MAIN tab (runs the automation,
  // owns the keep-alive), the rest are IDLE. Decided by an exclusive Web Lock (Core.lock), exactly like the
  // Ascension Assistant's main tab and the Cube Suite's primary tab, so there is no timestamp to go stale and
  // no two-tabs-both-win race: the browser frees the lock the instant the main tab closes, crashes or is discarded.
  //   Core.tab.join(name, { onMain, onIdle, queue, steal, keepAlive, retries }) -> Promise<'main'|'idle'>
  //       onMain()/onIdle()  called on every change of role (also fired for the first decision)
  //       queue      true: an idle tab waits in line and is promoted automatically when the main tab dies
  //                  (Cube Suite style). false (default): it stays idle until the user takes over (Assistant style).
  //       steal      true: take main from whoever has it right now (use for a tab that must win, e.g. a reload).
  //       keepAlive  true / {lock,rtc,audio}: run Core.keepAlive while this tab is main, stop it when it is not.
  //       retries    waits in ms between attempts to get a free lock at join. Default [0, 500, 1500]: a reloading
  //                  main can briefly lose to its own dying page, so it tries a few times before settling for idle.
  //   Core.tab.takeOver(name) -> Promise<boolean>   steal main (the old main gets onIdle) - a "Use this tab" button
  //   Core.tab.role(name) -> 'main'|'idle'|null · isMain(name) · leave(name) -> give up main / stop waiting
  //   Core.tab.onRole(name, cb) -> unsubscribe     cb(role) on every change, from any caller (also Core.on('tab:role'))
  // Tell the other tabs something with Core.emit(evt, data, { shared: true }); they get it through Core.on(evt, fn).
  // Without Web Locks support every tab is main (fail open: nothing blocks, nothing is exclusive).
  const tab = (() => {
    const joined = {};                                   // name -> { role, o, abort, listeners:Set }
    const lname = (n) => 'core_tab:' + n;
    function setRole(name, role) {
      const j = joined[name];
      if (!j || j.role === role) return;
      j.role = role;
      if (j.o.keepAlive) { if (role === 'main') keepAlive.start(j.o.keepAlive === true ? {} : j.o.keepAlive); else keepAlive.stop(); }
      const cbs = [role === 'main' ? j.o.onMain : j.o.onIdle, ...j.listeners];
      cbs.forEach((fn) => { if (fn) { try { fn(role); } catch (e) { warn('tab role handler threw', e); } } });
      dispatch('tab:role', { name, role });
    }
    function lostMain(name) {
      const j = joined[name];
      if (!j) return;
      setRole(name, 'idle');
      if (j.o.queue) enqueue(name);                      // wait for the next turn
    }
    function enqueue(name) {
      const j = joined[name];
      if (!j || j.abort) return;
      j.abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const opts = j.abort ? { signal: j.abort.signal } : {};
      lock.hold(lname(name), opts, () => lostMain(name)).then((ok) => {
        j.abort = null;
        if (ok && joined[name] === j) setRole(name, 'main');
        else if (ok) lock.release(lname(name));          // left while waiting
      });
    }
    async function join(name, o = {}) {
      if (joined[name]) return joined[name].role;
      const j = joined[name] = { role: null, o, abort: null, listeners: new Set() };
      if (!lock.available()) { setRole(name, 'main'); return 'main'; }
      let ok = false;
      if (o.steal) ok = await lock.hold(lname(name), { steal: true }, () => lostMain(name));
      else for (const wait of (o.retries || [0, 500, 1500])) {
        if (wait) await sleep(wait);
        if (joined[name] !== j) return j.role;           // left while retrying
        ok = await lock.hold(lname(name), { ifAvailable: true }, () => lostMain(name));
        if (ok) break;
      }
      if (joined[name] !== j) { if (ok) lock.release(lname(name)); return j.role; }
      if (ok) setRole(name, 'main');
      else { setRole(name, 'idle'); if (o.queue) enqueue(name); }
      return j.role;
    }
    async function takeOver(name) {
      const j = joined[name];
      if (!j) return false;
      if (j.role === 'main') return true;
      if (!lock.available()) return false;
      if (j.abort) { j.abort.abort(); j.abort = null; }  // stop waiting in line; we are jumping the queue
      const ok = await lock.hold(lname(name), { steal: true }, () => lostMain(name));
      if (ok && joined[name] === j) setRole(name, 'main');
      else if (!ok && j.o.queue) enqueue(name);
      return ok;
    }
    function leave(name) {
      const j = joined[name];
      if (!j) return;
      delete joined[name];
      if (j.abort) { j.abort.abort(); j.abort = null; }
      lock.release(lname(name));
      if (j.role === 'main' && j.o.keepAlive) keepAlive.stop();
      j.role = null;
    }
    function onRole(name, cb) {
      const j = joined[name];
      if (!j) return () => {};
      j.listeners.add(cb);
      return () => j.listeners.delete(cb);
    }
    return { join, takeOver, leave, onRole, role: (n) => (joined[n] ? joined[n].role : null), isMain: (n) => !!joined[n] && joined[n].role === 'main' };
  })();

  /* ----------------------------------------------------------- potions --- */
  // ONE place that uses potions, so several addons / tabs / scripts that all notice "0 stamina" at the same moment burn ONE potion
  // between them instead of one each.
  //   Core.potions.stamina(opts?)   use a Large Stamina Potion (opts.item = another potion's name)
  //   Core.potions.hp(opts?)        use a Full HP Potion (the site's heal request; nothing to look up)
  //   Core.potions.use(name, opts?) any consumable by its name
  //   Core.potions.find(name, { fresh })  -> { invId, source: 'sidebar'|'memory'|'inventory' } | null (no potion is used)
  // All of the use calls resolve (never throw) to { ok, used, shared, source?, reason?, message? }:
  //   used:true            this call consumed a potion
  //   shared:true, used:false   somebody else's potion already covers this need (see below), nothing was consumed, ok is true
  //   ok:false             nothing was used; reason: 'none-available' | 'failed' | 'no-player'
  // Where the potion comes from: the live page's Battle Consumables sidebar (.potion-card[data-inv-id]) first, then the id remembered
  // from last time, then inventory.php. A stale id that fails is dropped and inventory.php is tried once.
  // Coordination, per kind of potion (stamina / hp / the item name):
  //   - callers that arrive while one is being used simply wait for it and share its result;
  //   - across tabs a Web Lock serialises the check-then-use, and the time of the last use is kept in localStorage;
  //   - a use that finished at or after opts.since (when YOU saw the need, ms since epoch) already covers you. Without `since`
  //     the last opts.settleMs (default 3000) count, which is enough for a loop that reacts a moment after another one did.
  //   - opts.force = true skips the sharing and always consumes one.
  // Ask WITH A REASON, so a stale request can be turned down instead of burning a potion:
  //   - opts.why     a few words on what you saw ('dead', 'hp 12%', 'stamina < 10'). Echoed back as result.why.
  //   - opts.since   WHEN you saw it (ms since epoch: the moment you sent the request the server refused, or read the number). Pass it every time: without it
  //                  Core can only guess with settleMs, and a loop that notices a few seconds late takes a second potion.
  //   - opts.needed  () => boolean | Promise<boolean>, asked inside the lock after any wait, right before a potion would be used. false = the need is gone
  //                  (healed meanwhile, stamina came back): nothing is used and the result is { ok:true, used:false, shared:true, reason:'not-needed' }.
  //   A request that is turned down resolves ok:true, used:false, shared:true with reason 'in-flight' (joined a use already under way),
  //   'covered' (a use finished after opts.since) or 'not-needed' (opts.needed said no).
  const potions = (() => {
    const norm = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase();
    const STAMINA = 'Large Stamina Potion';
    const memo = new Map();                 // normalised name -> inventory id
    const flight = new Map();               // kind -> Promise of the use in progress
    const lastKey = (kind) => 'core:potion:' + player.id() + ':' + kind;
    const readLast = (kind) => { try { return JSON.parse(localStorage.getItem(lastKey(kind)) || 'null'); } catch (_) { return null; } };
    const writeLast = (kind) => { try { localStorage.setItem(lastKey(kind), JSON.stringify({ ts: Date.now() })); } catch (_) { /* not shared then; the in-tab sharing still works */ } };
    const locked = (name, fn) => (navigator.locks && navigator.locks.request ? navigator.locks.request(name, fn) : fn());

    const fromSidebar = (name) => {
      const t = norm(name);
      for (const c of document.querySelectorAll('.potion-card[data-inv-id]')) {
        const img = c.querySelector('img');
        if (norm(img && img.alt) === t) return c.getAttribute('data-inv-id');
      }
      return null;
    };
    // A request that hangs must not hold the cross-tab lock (and so every other tab's potions) for ever.
    const soon = (p, ms, dflt) => Promise.race([p, new Promise((res) => setTimeout(() => res(dflt), ms))]);
    const TIMEOUT = 15000;
    const post = (url, params) => soon(net.post(url, params), TIMEOUT, { ok: false, status: 0, text: '', json: null });
    async function fromInventory(name) {
      const t = norm(name), doc = await soon(net.fetchDoc('/inventory.php', { force: true }), TIMEOUT, null).catch(() => null);
      if (!doc) return null;
      for (const slot of doc.querySelectorAll('.slot-box')) {
        const img = slot.querySelector('img');
        if (norm(img && img.alt) !== t) continue;
        const b = [...slot.querySelectorAll('button')].find((x) => /useItem\(/i.test(x.getAttribute('onclick') || ''));
        const m = b && /useItem\(\s*([0-9]+)/i.exec(b.getAttribute('onclick') || '');
        if (m) return m[1];
      }
      for (const c of doc.querySelectorAll('.potion-card[data-inv-id]')) {
        const img = c.querySelector('img');
        if (norm(img && img.alt) === t) return c.getAttribute('data-inv-id');
      }
      return null;
    }
    async function find(name, o = {}) {
      const t = norm(name);
      if (!o.fresh) {
        const s = fromSidebar(name); if (s) return { invId: s, source: 'sidebar' };
        const m = memo.get(t); if (m) return { invId: m, source: 'memory' };
      }
      const i = await fromInventory(name);
      if (i) { memo.set(t, i); return { invId: i, source: 'inventory' }; }
      return null;
    }

    const failed = (r) => !r.ok || (r.json && /^(error|fail)/i.test(String(r.json.status || '').trim()));
    async function consume(name) {
      const t = norm(name), tried = new Set();
      let seen = false;
      for (let pass = 0; pass < 2; pass++) {              // pass 0: sidebar / memory, pass 1: straight from inventory.php
        const f = await find(name, { fresh: pass === 1 });
        if (!f || tried.has(f.invId)) break;
        seen = true; tried.add(f.invId);
        const r = await post('/use_item.php', { inv_id: f.invId });
        if (!failed(r)) return { ok: true, used: true, shared: false, source: f.source, invId: f.invId };
        memo.delete(t);
      }
      return { ok: false, used: false, shared: false, reason: seen ? 'failed' : 'none-available' };
    }
    async function heal() {
      const pid = player.id();
      if (!pid || pid === 'default') return { ok: false, used: false, shared: false, reason: 'no-player' };
      const r = await post('/user_heal_potion.php', { user_id: pid });
      const ok = r.ok && !!r.json && String(r.json.status || '').trim() === 'success';
      return { ok, used: ok, shared: false, reason: ok ? undefined : 'failed', message: r.json && r.json.message };
    }

    function coordinate(kind, o, act) {
      const since = o.since != null ? o.since : Date.now() - (o.settleMs != null ? o.settleMs : 3000);
      const tag = (pr) => (o.why ? pr.then((r) => Object.assign({}, r, { why: String(o.why) })) : pr);    // the asker's own reason rides along on the answer
      if (!o.force && flight.has(kind)) return tag(flight.get(kind).then((r) => (r.ok ? Object.assign({}, r, { used: false, shared: true, reason: 'in-flight' }) : r)));
      const p = locked('core-potion:' + kind, async () => {
        const last = readLast(kind);
        if (!o.force && last && last.ts >= since) return { ok: true, used: false, shared: true, reason: 'covered' };
        if (!o.force && typeof o.needed === 'function') {                    // the caller's own last look at whether the need is still there
          let need = true; try { need = !!(await o.needed()); } catch (_) { need = true; }       // a check that fails never blocks a potion
          if (!need) return { ok: true, used: false, shared: true, reason: 'not-needed' };
        }
        const r = await act();
        if (r.ok) writeLast(kind);
        return r;
      }).catch((err) => ({ ok: false, used: false, shared: false, reason: 'failed', message: String((err && err.message) || err) }))
        .finally(() => { if (flight.get(kind) === p) flight.delete(kind); });
      flight.set(kind, p);
      return tag(p);
    }

    return {
      find,
      use: (name, o = {}) => coordinate('item:' + norm(name), o, () => consume(name)),
      stamina: (o = {}) => { const n = o.item || STAMINA; return coordinate(o.item ? 'item:' + norm(n) : 'stamina', o, () => consume(n)); },
      hp: (o = {}) => coordinate('hp', o, heal),
    };
  })();

  /* -------------------------------------------------------------- auth --- */
  // Is the player signed in, and if not, sign back in. Same flow the Reaction Farmer uses (POST /signin.php, then
  // /stats.php must no longer show #login-container), made shareable so no addon needs its own copy.
  //
  //   Core.auth.check({ force })        -> Promise<boolean>  signed in? One shared request, answer reused for 5 s.
  //                                        Rejects when the site can't be reached or shows a blocked page (maintenance...),
  //                                        which is NOT the same as signed out.
  //   Core.auth.pageState(docOrText)    -> 'ok' | 'signedout' | <detector name>   free test on a page or reply you ALREADY
  //                                        fetched (a login page where the real page should be). Fires the events below.
  //   Core.auth.isSignedOut(docOrText)  -> boolean           pageState(...) === 'signedout'
  //   Core.auth.ensure()                -> Promise<boolean>  signed in already, or sign back in. One attempt at a time, across
  //                                        every tab. false = could not (the reason is in status().lastError).
  //   Core.auth.login(creds?)           -> Promise<{ ok, error?, unconfigured?, waiting?, unavailable? }>
  //   Core.auth.register({ id, name, credentials, configured })  -> unregister
  //                                        A source of logins, e.g. the account switcher. credentials() returns
  //                                        { email, password } for the account that should be signed in (or null); it may be
  //                                        async. configured() is an optional sync "is it set up" for status().
  //                                        Sources are asked in registration order, then the saved login.
  //   Core.auth.setCredentials(email, password) · clearCredentials() · importLegacy()
  //                                        A login saved by hand (fallback). NOTE it is plain text in this site's localStorage,
  //                                        readable by every script on the page. importLegacy() copies the Reaction Farmer's
  //                                        saved login over once, on request; it is never read silently.
  //   Core.auth.addDetector(fn)         fn(docOrText) -> state name | falsy. Teach it a page that means "stop" (maintenance).
  //   Core.auth.status()                -> { signedIn, configured, source, sources[], legacyFound, lastOk, lastError, retryAt }
  //
  // Events: 'auth:signedout' { reason } · 'auth:signedin' { via } · 'auth:blocked' { state } · 'auth:failed' { error }
  // A failed automatic sign-in is not repeated for 60 s, so a wrong password can't be sent in a loop.
  const auth = (() => {
    const SIGNIN = '/signin.php', PROBE = '/stats.php';
    const PROBE_TTL = 5000, RETRY_MS = 60000;
    const LEGACY_KEY = 'veyraFarmLogin';
    const saved = store('auth', { def: {}, key: rn('core:auth') });
    const sources = [], detectors = [];
    const LOGIN_RE = /id\s*=\s*["']login-container["']/i;
    let signedIn = null, probedAt = 0, probeJob = null, loginJob = null;
    let lastOk = 0, lastError = '', retryAt = 0;
    const lsGet = (k) => { try { return JSON.parse(root.localStorage.getItem(k) || 'null'); } catch (_) { return null; } };

    // 'ok', 'signedout', or the name a detector gave.
    function stateOf(x) {
      if (typeof x === 'string' ? LOGIN_RE.test(x) : !!(x && typeof x.querySelector === 'function' && x.querySelector('#login-container'))) return 'signedout';
      for (const d of detectors) {
        let r = ''; try { r = d(x) || ''; } catch (e) { warn('auth detector threw', e); }
        if (r) return String(r);
      }
      return 'ok';
    }
    // State changes go through the bus so every tab (and every listener) sees the same thing.
    on('auth:signedout', () => { signedIn = false; probedAt = Date.now(); emit('net:invalidate', { all: true }); });   // cached copies may be login pages now
    on('auth:blocked', () => { probedAt = 0; });   // a maintenance page means the cached answer can't be trusted
    on('auth:signedin', () => { signedIn = true; probedAt = Date.now(); pidCache = null; emit('net:invalidate', { all: true }); });

    function pageState(x) {
      const s = stateOf(x);
      if (s === 'signedout') { if (signedIn !== false) emit('auth:signedout', { reason: 'login page' }, { shared: true }); }
      else if (s !== 'ok') emit('auth:blocked', { state: s });
      return s;
    }
    const isSignedOut = (x) => pageState(x) === 'signedout';

    function check(o = {}) {
      if (!o.force && signedIn !== null && Date.now() - probedAt < PROBE_TTL) return Promise.resolve(signedIn);
      if (probeJob) return o.force ? probeJob.then(() => 0, () => 0).then(() => check(o)) : probeJob;   // a forced probe never reuses one that started earlier
      const job = (async () => {
        const res = await root.fetch(PROBE, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + PROBE);
        const s = stateOf(await res.text());
        if (s !== 'ok' && s !== 'signedout') { emit('auth:blocked', { state: s }); throw new Error('site unavailable: ' + s); }
        const up = s === 'ok';
        probedAt = Date.now();
        if (o.quiet) signedIn = up;
        else if (up && signedIn !== true) emit('auth:signedin', { via: 'check' });
        else if (!up && signedIn !== false) emit('auth:signedout', { reason: 'login page' }, { shared: true });
        return up;
      })();
      probeJob = job;
      const done = () => { if (probeJob === job) probeJob = null; };
      job.then(done, done);
      return job;
    }

    async function credentials() {
      for (const s of sources) {
        try {
          const c = await s.credentials();
          if (c && c.email && c.password) return { email: String(c.email), password: String(c.password), source: s.id };
        } catch (e) { warn('auth source "' + s.id + '" threw', e); }
      }
      const m = saved.get() || {};
      return m.email && m.password ? { email: m.email, password: m.password, source: 'saved' } : null;
    }

    const nav = root.navigator;
    const locked = (fn) => (nav && nav.locks && nav.locks.request ? nav.locks.request('core:auth', fn) : fn());
    function fail(msg, extra) { lastError = msg; emit('auth:failed', { error: msg }); return Object.assign({ ok: false, error: msg }, extra); }

    function login(given) {
      if (loginJob) return loginJob;
      const job = locked(async () => {
        if (!given) {
          // another tab may have signed in while this one waited for the lock
          let up = false;
          try { up = await check({ force: true }); }
          catch (e) { return fail('cannot reach the site: ' + ((e && e.message) || e), { unavailable: true }); }   // down / maintenance: never send a login to it
          if (up) return { ok: true, already: true };
          if (Date.now() < retryAt) return { ok: false, waiting: true, error: lastError || 'waiting before the next sign-in attempt' };
        }
        const c = given ? { email: given.email, password: given.password, source: 'given' } : await credentials();
        if (!c || !c.email || !c.password) return fail('no login configured', { unconfigured: true });
        let r;
        // In a runner (and with no login handed in) sign in the way runner-boot.js signed this tab in at boot: read the login form, fill it, post it
        // where it says, through this account's jar. A blind POST to /signin.php would skip the form's hidden fields.
        const viaRealm = !given && REALM && root.__coreRealm && typeof root.__coreRealm.login === 'function';
        try { r = viaRealm ? ((await root.__coreRealm.login()), { text: '', status: 200 }) : await net.post(SIGNIN, { email: c.email, password: c.password, submit: 'Sign In' }); }
        catch (e) { retryAt = Date.now() + RETRY_MS; return fail('sign-in request failed: ' + ((e && e.message) || e)); }
        let up = false; try { up = await check({ force: true, quiet: true }); } catch (_) { /* */ }
        if (!up) {
          const why = [...new DOMParser().parseFromString(r.text, 'text/html').querySelectorAll('p.error')].map((e) => e.textContent.trim()).filter(Boolean).join(' ');
          retryAt = Date.now() + RETRY_MS;
          return fail(why || 'sign-in failed (HTTP ' + r.status + ')');
        }
        lastOk = Date.now(); lastError = ''; retryAt = 0;
        emit('auth:signedin', { via: c.source }, { shared: true });
        return { ok: true, source: c.source };
      });
      loginJob = job;
      const done = () => { if (loginJob === job) loginJob = null; };
      job.then(done, done);
      return job;
    }

    async function ensure() {
      let up;
      try { up = await check(); } catch (e) { lastError = 'cannot tell if signed in: ' + ((e && e.message) || e); return false; }
      return up ? true : !!(await login()).ok;
    }

    function register(src) {
      if (!src || !src.id || typeof src.credentials !== 'function') { warn('auth.register needs { id, credentials }'); return () => {}; }
      const i = sources.findIndex((s) => s.id === src.id);
      if (i >= 0) sources.splice(i, 1);
      sources.push(src);
      return () => { const k = sources.indexOf(src); if (k >= 0) sources.splice(k, 1); };
    }
    function setCredentials(email, password) {
      if (!email || !password) return false;
      saved.set({ email: String(email).trim(), password: String(password) }); retryAt = 0; return true;
    }
    const clearCredentials = () => { saved.set({}); };
    function importLegacy() { const l = lsGet(LEGACY_KEY); return !!(l && l.email && l.password && setCredentials(l.email, l.password)); }
    const addDetector = (fn) => { if (typeof fn === 'function') detectors.push(fn); return () => { const i = detectors.indexOf(fn); if (i >= 0) detectors.splice(i, 1); }; };

    function status() {
      const m = saved.get() || {}, has = !!(m.email && m.password), l = lsGet(LEGACY_KEY);
      const list = sources.map((s) => { let ok = true; try { if (s.configured) ok = !!s.configured(); } catch (_) { ok = false; } return { id: s.id, name: s.name || s.id, configured: ok }; });
      list.push({ id: 'saved', name: 'Saved login', configured: has });
      const first = list.find((x) => x.configured);
      return { signedIn, configured: !!first, source: first ? first.id : '', sources: list, legacyFound: !has && !!(l && l.email), lastOk, lastError, retryAt };
    }

    return { check, pageState, isSignedOut, ensure, login, register, setCredentials, clearCredentials, importLegacy, addDetector, status };
  })();
  // A runner tab IS one account, so its login source is fixed: runner-boot.js (which signed this tab in at boot) knows that account's saved login.
  // Registering it here is what lets a later expiry sign the SAME account back in (without it Core.auth knew no login at all in a runner).
  if (REALM && root.__coreRealm && typeof root.__coreRealm.credentials === 'function') {
    auth.register({ id: 'realm', name: 'This runner\'s account', credentials: () => root.__coreRealm.credentials(), configured: () => !!root.__coreRealm.credentials() });
  }

  /* ------------------------------------------------------------- realm --- */
  // Core.realm   which account THIS tab is. active: true in a runner tab (opened with ?core_profile=<pid>), pid: that account.
  //   Core.realm.name(x)        x with the realm suffix (what the browser-wide names became), x itself outside a runner
  //   Core.realm.url(pid, path) the address that opens pid's runner (a stub page; runner-boot.js loads `path` through that account's own jar)
  //   Core.realm.bridge()       true when the loader gave this page the Tampermonkey request bridge (a runner needs it)
  //   Core.realm.probe()        asks the bridge for the login page and reports what came back: { bridge, status, setCookieVisible, headers } (setCookieVisible false = Tampermonkey showed the script no Set-Cookie)
  // Core.runners   one small channel (BroadcastChannel 'core-runners', NOT per account) that carries STATUS ONLY between all of the
  //                user's tabs and hidden runner frames: which accounts are open, where their runner lives, and what each one is doing. Nothing else ever travels on it.
  //   Core.runners.publish({ ...fields })   merge fields into this tab's status (e.g. { auto: true, state: 'RUNNING', line: '...' }) and send it
  //   Core.runners.list()       -> [{ pid, tab, realm, frame, self, age, data }]  tabs heard from in the last 30 s (this tab included once it published)
  //   Core.runners.get(pid)     -> the freshest entry for that account, preferring its runner tab over a normal tab
  //   Core.runners.open(pid, { path, force })  start that account's runner as a hidden frame inside THIS tab (no new browser tab); refuses with reason 'live-in-your-tab' when the
  //                                            tab you are looking at IS that account, because two tabs would both drive it
  //   Core.runners.close(pid)   remove that account's runner frame (and ask a runner that is a tab of its own to close)
  //   Core.on('runners:change', list => ...)
  const realm = (() => {
    const origin = () => root.location.origin;
    const gm = () => (typeof root.__coreGM === 'function' ? root.__coreGM : null);
    const url = (pid, path) => origin() + '/robots.txt?core_profile=' + encodeURIComponent(pid) + '&core_path=' + encodeURIComponent(path || '/stats.php');
    async function probe() {
      const f = gm();
      if (!f) return { bridge: false, locksPatched: !REALM || !!(root.navigator && root.navigator.locks && root.navigator.locks.__coreRealm) };
      const ask = async (extra) => {                                  // the login page, anonymous, as the bridge asks Tampermonkey for it
        const r = await f(Object.assign({ method: 'GET', url: origin() + '/game_login.php', anonymous: true, redirect: 'manual' }, extra));
        const lines = String(r.headers || '').split(/\r?\n/).filter(Boolean);
        const names = [...new Set(lines.map((l) => (/^([^\s:;=]+):/.exec(l) || [])[1]).filter(Boolean).map((x) => x.toLowerCase()))];
        return { status: r.status, visible: lines.some((l) => /^set-cookie\s*:/i.test(l) || /^[^\s:;=]+=[^;]*(;|$)/.test(l)), headers: names };
      };
      try {
        const a = await ask({});
        const out = { bridge: true, status: a.status, setCookieVisible: a.visible, headers: a.headers,
          locksPatched: !REALM || !!(root.navigator && root.navigator.locks && root.navigator.locks.__coreRealm) };
        try { console.info('[Core.realm.probe] ' + JSON.stringify(out)); } catch (_) { /* a bare call prints the answer too, not only a pending Promise */ }
        return out;
      } catch (e) { return { bridge: true, error: String((e && e.message) || e) }; }
    }
    return { active: !!REALM, pid: REALM || null, name: rn, url, bridge: () => !!gm(), probe };
  })();

  const runners = (() => {
    const TTL = 30000, HEARTBEAT = 10000;
    let bc = null; try { bc = root.BroadcastChannel ? new root.BroadcastChannel('core-runners') : null; } catch (_) { /* */ }
    const seen = new Map();                 // tab id -> { tab, pid, realm, frame, at, data }
    let mine = null;                        // this tab's published fields
    let hb = null;
    const STORE_PREFIX = 'core:runners:status:';
    const STORE_EVENT = 'core:runners:event';
    const fresh = (x) => Date.now() - x.at < TTL;
    const rows = () => [...seen.values()].filter(fresh).map((x) => ({ pid: x.pid, tab: x.tab, realm: x.realm, frame: !!x.frame, self: x.tab === TAB, age: Date.now() - x.at, data: x.data }));
    const changed = () => { try { dispatch('runners:change', rows()); } catch (_) { /* */ } };
    const msg = (type, extra) => Object.assign({ type, tab: TAB, pid: player.id(), realm: !!REALM, frame: !!root.frameElement, at: Date.now() }, extra);
    function receive(m) {
      if (!m || m.tab === TAB) return;
      if (m.type === 'status') {
        const old = seen.get(m.tab);
        if (!old || Number(m.at) > Number(old.at)) { seen.set(m.tab, m); changed(); }
      } else if (m.type === 'bye') { if (seen.delete(m.tab)) changed(); }
      else if (m.type === 'hello') announce();             // a tab just opened: tell it where we are
      else if (m.type === 'close' && REALM && String(m.pid) === REALM) { try { root.close(); } catch (_) { /* */ } }
    }
    // BroadcastChannel is the fast path. The per-tab storage record is a fallback for browser/userscript
    // contexts where channels do not cross an iframe boundary or are unavailable in the page world.
    const post = (m) => {
      try { if (bc) bc.postMessage(m); } catch (_) { /* not cloneable */ }
      try {
        if (m.type === 'status') root.localStorage.setItem(STORE_PREFIX + TAB, JSON.stringify(m));
        else if (m.type === 'bye') root.localStorage.removeItem(STORE_PREFIX + TAB);
        else if (m.type === 'close') root.localStorage.setItem(STORE_EVENT, JSON.stringify(Object.assign({}, m, { nonce: Math.random() })));
      } catch (_) { /* storage can be denied; BroadcastChannel remains the fast path */ }
    };
    function announce() { if (mine) { const m = msg('status', { data: mine }); seen.set(TAB, m); post(m); changed(); } }
    function publish(fields) {
      mine = Object.assign(mine || {}, fields || {});
      announce();
      if (!hb) hb = setInterval(announce, HEARTBEAT);
      return mine;
    }
    if (bc) bc.onmessage = (e) => receive(e.data);
    root.addEventListener('storage', (e) => {
      if (e.key === STORE_EVENT && e.newValue) { try { receive(JSON.parse(e.newValue)); } catch (_) { /* malformed old value */ } return; }
      if (e.key && e.key.startsWith(STORE_PREFIX)) {
        const tab = e.key.slice(STORE_PREFIX.length);
        if (!e.newValue) { if (seen.delete(tab)) changed(); return; }
        try { receive(JSON.parse(e.newValue)); } catch (_) { /* malformed old value */ }
      }
    });
    post(msg('hello'));
    root.addEventListener('pagehide', () => post(msg('bye')));
    // Presence belongs to Core, not to the Automator addon. This reports that the account's
    // isolated page reached Core even if an addon is disabled, still loading, or failed to start.
    publish({ core: { ready: true, api: API, frame: !!root.frameElement } });
    const pick = (pid) => {
      const mineRows = rows().filter((r) => String(r.pid) === String(pid));
      return mineRows.sort((a, b) => (b.realm - a.realm) || (a.age - b.age))[0] || null;
    };
    /* A runner lives INSIDE the tab you are using: a hidden, same-origin frame that loads the runner stub (so the loader, runner-boot.js and the addons start in it
     * as their own page, with that account's cookie jar). No browser tab is opened. A frame asked for by another runner is created in the top page, so they
     * all sit side by side in the one tab. Reloading the tab ends them; the Automator opens the ones that are switched on again when it starts. */
    const host = () => { try { if (root.top && root.top !== root && root.top.document) return root.top; } catch (_) { /* cross-origin: stay here */ } return root; };
    const frameOf = (pid) => { try { return host().document.getElementById('core-runner-' + pid); } catch (_) { return null; } };
    // Account POV uses the runner's real isolated page. The iframe owns the selected account's
    // cookies, game data, Automator state and UI; showing it full-screen makes every tab (Tasks,
    // Loot, Settings, Loadout, Activity, etc.) operate in that account's own context.
    let viewing = null;                  // { pid, style, ariaHidden, tabIndex, hostCard, hostVisibility }
    const automatorCard = (doc) => {
      try {
        const cards = [...doc.querySelectorAll('.core-modal.show .core-modal-card')];
        return cards.find((card) => card.querySelector('.ma-root')) || null;
      } catch (_) { return null; }
    };
    const INSPECT_BAR = 'core-runner-inspect-bar', NOT_REPORTING_MS = 60000;
    const dropInspectBar = () => { try { const b = host().document.getElementById(INSPECT_BAR); if (b) b.remove(); } catch (_) { /* */ } };
    const hRemoveResize = (fn) => { try { host().removeEventListener('resize', fn); } catch (_) { /* */ } };
    function hideView() {
      if (!viewing) return false;
      const f = frameOf(viewing.pid);
      if (f) {
        f.style.cssText = viewing.style;
        if (viewing.ariaHidden == null) f.removeAttribute('aria-hidden'); else f.setAttribute('aria-hidden', viewing.ariaHidden);
        f.tabIndex = viewing.tabIndex;
        if (f.__coreViewObserver) { try { f.__coreViewObserver.disconnect(); } catch (_) { /* */ } f.__coreViewObserver = null; }
        if (f.__coreViewResizeHandler) { try { hRemoveResize(f.__coreViewResizeHandler); } catch (_) { /* */ } f.__coreViewResizeHandler = null; }
      }
      if (viewing.hostCard && viewing.hostCard.isConnected) viewing.hostCard.style.visibility = viewing.hostVisibility;
      viewing = null;
      dropInspectBar();
      return true;
    }
    function showAccountFrame(pid, f, h, childCard) {
      const hostCard = automatorCard(h.document);
      const modal = childCard && childCard.closest('.core-modal');
      if (viewing && viewing.pid !== pid) hideView();
      if (!viewing) viewing = {
        pid,
        style: f.dataset.coreViewBaseStyle || f.dataset.coreRunnerBaseStyle || f.style.cssText,
        ariaHidden: f.getAttribute('aria-hidden'),
        tabIndex: f.tabIndex,
        hostCard,
        hostVisibility: hostCard ? hostCard.style.visibility : '',
      };
      else if (viewing.hostCard !== hostCard) {
        if (viewing.hostCard && viewing.hostCard.isConnected) viewing.hostCard.style.visibility = viewing.hostVisibility;
        viewing.hostCard = hostCard;
        viewing.hostVisibility = hostCard ? hostCard.style.visibility : '';
      }
      // Keep the original Automator underneath the account view, but do not let it show through
      // or receive focus/clicks. Restoring it is handled by hideView() when Main is selected.
      if (hostCard) hostCard.style.visibility = 'hidden';
      const resize = () => {
        if (!viewing || viewing.pid !== pid || !f.isConnected) return;
        const vw = h.innerWidth || h.document.documentElement.clientWidth || 1280;
        const vh = h.innerHeight || h.document.documentElement.clientHeight || 900;
        f.style.width = vw + 'px';
        f.style.height = vh + 'px';
      };
      const vw = h.innerWidth || h.document.documentElement.clientWidth || 1280;
      const vh = h.innerHeight || h.document.documentElement.clientHeight || 900;
      f.title = 'Viewing account ' + pid;
      f.setAttribute('aria-hidden', 'false');
      f.tabIndex = 0;
      f.style.cssText = 'position:fixed;left:0;top:0;width:' + vw + 'px;height:' + vh + 'px;border:0;opacity:1;pointer-events:auto;z-index:2147483646;background:#10131a;';
      if (!f.__coreViewResizeHandler) {
        f.__coreViewResizeHandler = resize;
        try { h.addEventListener('resize', resize); } catch (_) { f.__coreViewResizeHandler = null; }
      }
      // Closing the selected account's Automator panel returns to the host account, rather than
      // leaving the user on an unrelated game page inside the runner.
      if (!f.__coreViewObserver && h.MutationObserver && modal) {
        try {
          f.__coreViewObserver = new h.MutationObserver(() => {
            if (viewing && viewing.pid === pid && !modal.classList.contains('show')) hideView();
          });
          f.__coreViewObserver.observe(modal, { attributes: true, attributeFilter: ['class'] });
        } catch (_) { f.__coreViewObserver = null; }
      }
      return true;
    }
    function open(pid, o = {}) {
      pid = String(pid);
      const live = rows().find((r) => !r.realm && String(r.pid) === pid);
      if (!o.force && (live || (!REALM && player.id() === pid))) return { ok: false, reason: 'live-in-your-tab' };
      const h = host(), d = h.document;
      const old = frameOf(pid);
      if (old && old.isConnected && !o.force) return { ok: true, fresh: false };
      if (old) { try { old.remove(); } catch (_) { /* */ } }
      let f = null;
      try {
        f = d.createElement('iframe');
        f.id = 'core-runner-' + pid; f.name = f.id; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1; f.title = 'Runner ' + pid;
        f.dataset.coreRunnerStartedAt = String(Date.now());
        f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;';   // off screen but laid out (the game page is read by its layout)
        f.dataset.coreRunnerBaseStyle = f.style.cssText;
        f.src = realm.url(pid, o.path);
        (d.body || d.documentElement).appendChild(f);
      } catch (_) { return { ok: false, reason: 'frame-failed' }; }
      return { ok: true, fresh: true };
    }
    /* Show the selected account's own isolated page with its Automator panel open. This is a real
     * account POV swap: all panels and actions run in that account's session, not through the host. */
    function view(pid, o = {}) {
      pid = String(pid);
      const h = host();
      // The Automator inside a viewed runner delegates view changes to the top page's
      // controller. That keeps one authoritative `viewing` record and lets the account
      // selector switch between frames without a separate return toolbar.
      if (h !== root) {
        try { const topRunners = h.Core && h.Core.runners; if (topRunners && topRunners !== runners && typeof topRunners.view === 'function') return topRunners.view(pid, o); } catch (_) { /* top Core not ready */ }
      }
      // Selecting the account whose page hosts the frames simply reveals that page again.
      let hostPid = '';
      try { hostPid = String(h.Core && h.Core.player ? h.Core.player.id() : (!REALM ? player.id() : '')); } catch (_) { hostPid = ''; }
      if (hostPid && pid === hostPid) { hideView(); return { ok: true, viewing: false, current: true, pid }; }
      const res = open(pid, o);
      if (!res || res.ok === false) return res || { ok: false, reason: 'frame-failed' };
      const f = frameOf(pid);
      if (!f) return { ok: false, reason: 'frame-failed' };
      if (viewing && viewing.pid !== pid) hideView();
      f.dataset.coreViewBaseStyle = f.dataset.coreRunnerBaseStyle || f.style.cssText;
      const token = String(Date.now()) + ':' + pid + ':' + Math.random();
      f.dataset.coreViewToken = token;
      let attempts = 0, requested = false;
      const openAddon = () => {
        if (!f.isConnected || f.dataset.coreViewToken !== token) return;
        // Leave the frame's window alone until the RUNNER inside it has reported (its Core heartbeat names the account and says it is a runner frame). Reading
        // contentWindow / contentDocument of a frame that has not navigated yet creates the empty about:blank document's script context; whatever is injected
        // into pages then starts in THAT document (no core_profile in its address, so as the user's own account), the window is reused when the frame navigates,
        // and the real runner start is never run. The wait is bounded like the rest.
        const failedRow = rows().find((r) => r.realm && r.frame && String(r.pid) === pid && r.data && r.data.failed);
        if (failedRow) {                // the runner said it failed to start: no point waiting for a report that will not come
          if (viewing && viewing.pid === pid) hideView();
          try { f.dataset.coreViewError = String(failedRow.data.failed); } catch (_) { /* */ }
          try { dispatch('runners:view-failed', { pid, reason: 'failed', message: String(failedRow.data.failed) }); } catch (_) { /* */ }
          return;
        }
        if (!rows().some((r) => r.realm && r.frame && String(r.pid) === pid && !(r.data && r.data.failed))) {
          if (++attempts < 360) setTimeout(openAddon, 250);
          else { if (viewing && viewing.pid === pid) hideView(); try { f.dataset.coreViewError = 'The runner did not report'; } catch (_) { /* */ } try { dispatch('runners:view-failed', { pid, reason: 'not-reporting' }); } catch (_) { /* */ } }
          return;
        }
        try {
          const w = f.contentWindow, doc = f.contentDocument || (w && w.document);
          if (o.addon && w && w.__automatorReady && w.Core && w.Core.float && typeof w.Core.float.open === 'function') {
            let card = automatorCard(doc);
            if (!card && !requested) {
              w.Core.float.open(String(o.addon));
              requested = true;
              f.dataset.coreViewAddonOpened = String(o.addon);
            }
            card = automatorCard(doc);
            if (!card) throw new Error('Automator panel has not opened yet');
            if (showAccountFrame(pid, f, h, card)) return;
          } else if (!o.addon && w && w.Core) {
            showAccountFrame(pid, f, h, null);
            return;
          }
        } catch (_) { /* the runner or its Automator panel may still be booting */ }
        if (++attempts < 120) setTimeout(openAddon, 250);
        else {
          if (viewing && viewing.pid === pid) hideView();
          try { f.dataset.coreViewError = 'Automator panel did not become ready'; } catch (_) { /* */ }
          try { dispatch('runners:view-failed', { pid, reason: 'panel-not-ready' }); } catch (_) { /* */ }
        }
      };
      openAddon();
      return Object.assign({}, res, { viewing: true, pid, pending: !!o.addon });
    }
    /* Look at a runner that never reported ("Runner not reporting · click to inspect"). The frame is shown as it is, full-screen, WITHOUT reading its window while it is
     * still young (see view()), and a small pill at the bottom says what the page is and gives the way back (the account view has no bar; this state has no Automator panel
     * inside it to switch back from). Restart throws the frame away and starts a fresh runner. */
    function inspect(pid, o = {}) {
      pid = String(pid);
      const h = host(), d = h.document;
      const res = open(pid, {});
      if (!res || res.ok === false) return res || { ok: false, reason: 'frame-failed' };
      const f = frameOf(pid); if (!f) return { ok: false, reason: 'frame-failed' };
      if (viewing && viewing.pid !== pid) hideView();
      f.dataset.coreViewBaseStyle = f.dataset.coreRunnerBaseStyle || f.style.cssText;
      f.dataset.coreViewToken = String(Date.now()) + ':' + pid + ':inspect';       // ends a view() still waiting for this frame
      showAccountFrame(pid, f, h, null);
      const age = Math.max(0, Date.now() - (Number(f.dataset.coreRunnerStartedAt) || Date.now()));
      let seen = 'still starting';
      if (o.failed) seen = String(o.failed).slice(0, 220);
      else if (age >= NOT_REPORTING_MS) {
        try { const doc = f.contentDocument; const title = String((doc && doc.title) || '').trim(), text = String((doc && doc.body && doc.body.innerText) || '').replace(/\s+/g, ' ').trim().slice(0, 140); seen = (title || text) ? [title, text].filter(Boolean).join(' · ') : 'a blank page'; }
        catch (_) { seen = 'a page that cannot be read'; }
      }
      dropInspectBar();
      try {
        const bar = d.createElement('div'); bar.id = INSPECT_BAR;
        bar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:2147483647;display:flex;gap:8px;align-items:center;max-width:calc(100vw - 24px);padding:7px 10px;border-radius:999px;background:#10131a;color:#e0e4ff;border:1px solid #3b4a73;font:12.5px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5);';
        const label = d.createElement('span'); label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'; label.textContent = (o.name || 'Account ' + pid) + (o.failed ? ' failed to start · ' : ' did not report · ') + seen;
        const mk = (text, fn) => { const b = d.createElement('button'); b.type = 'button'; b.textContent = text; b.style.cssText = 'flex:0 0 auto;cursor:pointer;border:1px solid #3b4a73;background:#1a2036;color:#e0e4ff;border-radius:999px;padding:4px 11px;font:700 12px system-ui,sans-serif;'; b.addEventListener('click', fn); return b; };
        bar.append(label, mk('← Back', () => { hideView(); }), mk('Restart runner', () => { hideView(); const old = frameOf(pid); if (old) { try { old.remove(); } catch (_) { /* */ } } open(pid, { path: o.path || '/stats.php', force: true }); }));
        (d.body || d.documentElement).appendChild(bar);
      } catch (_) { /* no bar: the account row still toggles the view back */ }
      return { ok: true, inspecting: true, pid, seen };
    }
    const close = (pid) => {
      pid = String(pid);
      if (viewing && viewing.pid === pid) hideView();
      const f = frameOf(pid); if (f) { try { f.remove(); } catch (_) { /* */ } }
      post(msg('close', { pid }));                    // a runner that is still a tab of its own (opened by an older version) closes itself
    };
    return { publish, list: rows, get: pick, open, view, inspect, notReportingMs: NOT_REPORTING_MS, hideView, viewing: () => viewing ? viewing.pid : null, close, ttl: TTL };
  })();

  /* ================================================== coordination (API 6) === */
  // Core.model: one parsed, versioned copy of each page/resource, shared by every addon and every tab.
  // Core.tx:    one write lane per domain ('loadout'), cross-tab Web Lock + journal + announced begin/end.
  // Both are game-agnostic: addons register what a resource means (define) and how to change it (tx.run).
  // The block between the markers is a factory that only touches `env`, so tests/coord.test.js can load it on its own.
  // >>> core-coord:begin
  function createCoordination(env) {
    const { root, net, store, player, on, dispatch, emit, sleep, warn, TAB } = env;
    const auth = env.auth || { pageState: () => 'ok' };
    const dlog = env.dlog || (() => {});
    const now = () => Date.now();
    const NOOP = () => {};
    const abs = (u) => new URL(u, root.location.origin).href;
    const same = (a, b) => a === b;
    const unref = (t) => { if (t && typeof t.unref === 'function') t.unref(); return t; };
    const msg = (e) => String((e && e.message) || e);

    /* ------------------------------------------------------------ model --- */
    const model = (() => {
      const defs = new Map();       // kind -> definition
      const recs = new Map();       // key  -> record
      const flights = new Map();    // key  -> Promise (single flight)
      const own = new Map();        // href -> count of fetches the model itself has in flight (harvest skips those)
      const watchers = new Map();   // id | '*' -> Set(cb)
      const rules = [];             // { re, ids, body } : "a POST to re makes ids stale"
      const bc = root.BroadcastChannel ? new root.BroadcastChannel(rn('core-model')) : null;
      const DEF = { maxAge: 5 * 60e3, hardMaxAge: 30 * 60e3, scope: 'player', domain: 'loadout' };

      const split = (id) => { const i = id.indexOf(':'); return i < 0 ? [id, ''] : [id.slice(0, i), id.slice(i + 1)]; };
      const defOf = (id) => defs.get(split(String(id))[0]) || null;
      const keyOf = (id, def) => ((def && def.scope === 'global') ? '' : player.id() + '|') + id;
      const pidOfKey = (k) => { const i = k.indexOf('|'); return i < 0 ? null : k.slice(0, i); };

      function ensure(id, def) {
        const k = keyOf(id, def);
        let r = recs.get(k);
        if (!r) recs.set(k, r = { id, key: k, value: undefined, sig: null, epoch: 0, at: 0, staleAt: 0, staleSeq: 0, stale: false, error: null, source: null });
        return r;
      }
      const ageOf = (r) => now() - r.at;
      const isStale = (r, def, maxAge) => r.stale || ageOf(r) > (def.hardMaxAge ?? DEF.hardMaxAge) || (maxAge != null && ageOf(r) > maxAge);
      const view = (r, def, extra) => Object.assign({ id: r.id, value: r.value, epoch: r.epoch, at: r.at, stale: r.stale || ageOf(r) > (def.hardMaxAge ?? DEF.hardMaxAge), error: r.error, source: r.source }, extra || {});

      /* persistence: only for defs that ask (static things like mob stats) */
      const pkey = (r) => 'core:model:' + r.key;
      function persist(r, def) {
        if (!def.persist || !r.sig || r.sig.length > 200000) return;
        try { root.localStorage.setItem(pkey(r), JSON.stringify({ value: r.value, at: r.at, epoch: r.epoch })); } catch (_) { /* storage full: memory only */ }
      }
      function loadPersisted(r, def) {
        if (!def.persist || r.value !== undefined) return;
        try {
          const o = JSON.parse(root.localStorage.getItem(pkey(r)) || 'null');
          if (o && o.value !== undefined) { r.value = o.value; r.sig = JSON.stringify(o.value); r.at = o.at || 0; r.epoch = Math.max(r.epoch, o.epoch || 1); r.source = 'persisted'; }
        } catch (_) { /* unreadable: ignore */ }
      }

      /* events + watchers */
      function notify(r, why, source, remote) {
        const p = { id: r.id, epoch: r.epoch, why, source: source || r.source, stale: r.stale, remote: !!remote };
        dispatch('model:changed', p);
        [watchers.get(r.id), watchers.get('*')].forEach((s) => { if (s) [...s].forEach((cb) => { try { cb(p); } catch (e) { warn('model watcher threw', e); } }); });
      }
      function send(m) {
        if (!bc) return;
        try { bc.postMessage(Object.assign({ from: TAB }, m)); } catch (_) { /* not cloneable: other tabs just refetch */ }
      }

      /* commit a value that was READ at time `at` (the moment the request started) */
      function commit(r, def, value, o) {
        const at = o.at || now();
        if (at < r.staleAt) return false;                       // the read began before the latest write we know of: it may predate it
        const sig = JSON.stringify(value);
        const changed = r.value === undefined || sig !== r.sig;
        r.value = value; r.sig = sig; r.at = at; r.source = o.source || null; r.error = null; r.stale = false;
        if (changed) r.epoch += 1;
        persist(r, def);
        if (def.share !== false && sig.length < 400000) send({ t: 'value', key: r.key, id: r.id, epoch: r.epoch, at, value, source: r.source });
        if (changed) notify(r, 'changed', r.source);
        if (def.canary) runCanary(r, def);
        return true;
      }
      function fail(r, why) { r.error = { why, at: now() }; }

      /* canary: when a canary resource (stats) is read, every resource that declared verifyAgainst:<canary> checks itself against it */
      function runCanary(cr, cdef) {
        const kind = split(cr.id)[0], pid = player.id();
        recs.forEach((r) => {
          const def = defOf(r.id);
          if (!def || def.verifyAgainst !== kind || typeof def.verify !== 'function' || r.value === undefined || r.stale) return;
          if (pidOfKey(r.key) && pidOfKey(r.key) !== pid) return;
          let res = true;
          try { res = def.verify(r.value, cr.value, { id: r.id }); } catch (e) { warn('verify for "' + r.id + '" threw', e); return; }
          const bad = res === false || (res && typeof res === 'object' && res.ok === false);
          if (bad) stale(r.id, 'canary' + (res && res.why ? ': ' + res.why : ''));
        });
      }

      /* ---- define / get / peek / feed ---- */
      function define(id, def) {
        if (!id || !def || typeof def.parse !== 'function') { warn('Core.model.define needs (id, { parse, url | load })'); return; }
        if (!def.url && typeof def.load !== 'function') { warn('Core.model.define("' + id + '") needs url or load'); return; }
        if (defs.has(id) && dlog) dlog('model: redefining', id);
        defs.set(id, Object.assign({}, DEF, def, { kind: id }));
        if (def.live) feedLive(id);
      }
      const hrefFor = (def, arg) => abs(typeof def.url === 'function' ? def.url(arg) : def.url);
      function ctxFor(id, def, href, text, docIn) {
        const arg = split(id)[1];
        let doc = docIn || null;
        return { id, kind: def.kind, arg, href, text, doc() { if (!doc) doc = new root.DOMParser().parseFromString(text || '', 'text/html'); return doc; } };
      }
      function runParse(def, id, href, text, docIn) {
        const ctx = ctxFor(id, def, href, text, docIn);
        try { const v = def.parse(text, ctx); return v === undefined ? null : v; } catch (e) { warn('parse of "' + id + '" threw', e); return null; }
      }
      const waitTx = async (def, o) => {
        if (o.during || !def.domain || !tx.busy(def.domain)) return;
        await Promise.race([tx.idle(def.domain), sleep(o.txWaitMs || 30000)]);   // never wait forever: a reader inside a tx that forgot `during` must not deadlock
      };

      async function load(id, def, r, o) {
        let last = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const seq = r.staleSeq, started = now();
          let text, href = null, value;
          try {
            if (typeof def.load === 'function') text = await def.load(ctxFor(id, def, null, null));
            else { href = hrefFor(def, split(id)[1]); own.set(href, (own.get(href) || 0) + 1); try { text = await net.fetchText(href, { force: true, ttl: 0 }); } finally { own.set(href, own.get(href) - 1); } }
          } catch (e) { fail(r, msg(e)); last = e; break; }
          value = runParse(def, id, href, text);
          if (value === null) {
            const st = typeof text === 'string' ? auth.pageState(text) : 'ok';
            fail(r, st !== 'ok' ? st : 'unreadable');
            break;
          }
          if (r.staleSeq !== seq) { dlog('model: "' + id + '" went stale while loading, reading again'); continue; }   // a write landed mid-request
          commit(r, def, value, { at: started, source: 'fetch' });
          return;
        }
        if (r.value === undefined) throw last || new Error('Core.model: could not read "' + id + '" (' + ((r.error && r.error.why) || 'unknown') + ')');
      }

      async function get(id, o = {}) {
        const def = defOf(id);
        if (!def) throw new Error('Core.model: "' + id + '" is not defined');
        await waitTx(def, o);
        const r = ensure(id, def);
        loadPersisted(r, def);
        const maxAge = o.maxAge != null ? o.maxAge : def.maxAge;
        if (!o.force && r.value !== undefined && !isStale(r, def, maxAge)) return view(r, def);
        let f = flights.get(r.key);
        if (!f) {
          f = load(id, def, r, o).finally(() => flights.delete(r.key));
          flights.set(r.key, f);
        }
        await f;
        return view(r, def);
      }
      function peek(id) {
        const def = defOf(id); if (!def) return null;
        const r = recs.get(keyOf(id, def)) || ensure(id, def);
        loadPersisted(r, def);
        return r.value === undefined ? null : view(r, def);
      }
      // Harvest: you already hold the page (or the parsed value). src = html string | Document | already-parsed value.
      function feed(id, src, o = {}) {
        const def = defOf(id); if (!def) return null;
        const r = ensure(id, def);
        let value = src;
        const isDoc = src && typeof src === 'object' && src.nodeType === 9, isText = typeof src === 'string';
        if (isDoc || isText) value = runParse(def, id, o.href || null, isText ? src : null, isDoc ? src : null);
        if (value === null || value === undefined) return null;
        return commit(r, def, value, { at: o.at || now(), source: o.source || 'feed' }) ? view(r, def) : null;
      }
      function feedLive(id) {
        env.ready.then(() => {
          const def = defOf(id); if (!def || !def.url || typeof def.url !== 'string' || !matchHref(def, root.location.href)) return;
          feed(id, root.document, { href: root.location.href, source: 'live-page' });
        });
      }

      /* ---- harvest from real fetches by any addon ---- */
      function matchHref(def, href) {
        let u; try { u = new URL(href, root.location.origin); } catch (_) { return null; }
        if (typeof def.match === 'function') { const a = def.match(u); return a === false || a == null ? null : String(a === true ? '' : a); }
        if (typeof def.url !== 'string') return null;
        const w = new URL(def.url, root.location.origin);
        if (w.pathname !== u.pathname) return null;
        for (const [k, v] of w.searchParams) if (u.searchParams.get(k) !== v) return null;
        return '';
      }
      net.onText((href, text, startedAt) => {
        if (own.get(href) > 0) return;
        defs.forEach((def, kind) => {
          if (def.harvest === false || (!def.url && !def.match)) return;
          const arg = matchHref(def, href); if (arg === null) return;
          const id = arg ? kind + ':' + arg : kind;
          const r = ensure(id, def);
          if (r.at > startedAt || startedAt < r.staleAt) return;                // we already hold something newer
          if (def.domain && tx.busy(def.domain)) return;                        // mid-write pages show a half-built state
          const v = runParse(def, id, href, text);
          if (v !== null) commit(r, def, v, { at: startedAt, source: 'harvest' });
        });
      });

      /* ---- stale: bump the epoch, tell everyone, never refetch ---- */
      function stale(ids, why = 'stale', o = {}) {
        const pid = player.id();
        [].concat(ids).forEach((want) => {
          recs.forEach((r) => {
            if (!(r.id === want || r.id.startsWith(want + ':'))) return;
            const pk = pidOfKey(r.key); if (pk && pk !== pid) return;
            if (r.value === undefined && !flights.has(r.key)) return;
            r.stale = true; r.staleSeq += 1; r.staleAt = now(); r.epoch += 1;
            const def = defOf(r.id) || DEF;
            if (def.share !== false) send({ t: 'stale', key: r.key, id: r.id, epoch: r.epoch, at: r.staleAt, why });
            notify(r, why, null, false);
          });
        });
      }
      if (bc) bc.onmessage = (e) => {
        const m = e.data; if (!m || m.from === TAB || !m.key) return;
        const pk = pidOfKey(m.key); if (pk && pk !== player.id()) return;
        const def = defOf(m.id); if (!def) return;
        const r = ensure(m.id, def);
        if (m.t === 'value') {
          if (!(m.epoch > r.epoch || (m.epoch === r.epoch && m.at > r.at))) return;
          if (m.at < r.staleAt) { r.epoch = Math.max(r.epoch, m.epoch); return; }     // read before a write we already know about
          const sig = JSON.stringify(m.value), changed = sig !== r.sig;
          r.value = m.value; r.sig = sig; r.at = m.at; r.epoch = Math.max(r.epoch, m.epoch); r.source = 'bus:' + (m.source || ''); r.error = null; r.stale = false;
          persist(r, def);
          if (changed) notify(r, 'changed', r.source, true);
        } else if (m.t === 'stale') {
          r.epoch = Math.max(r.epoch, m.epoch);
          if (m.at > r.at && !(m.at <= r.staleAt)) { r.stale = true; r.staleSeq += 1; r.staleAt = m.at; notify(r, m.why, null, true); }
        }
      };

      /* ---- write rules: "a POST to X changes Y" ---- */
      function writes(re, ids, bodyMatch) {
        rules.push({ re, ids: [].concat(ids), body: bodyMatch || null });
        net.invalidateOn(re, [], bodyMatch);       // registers interest, so Core's fetch hook reports these POSTs
      }
      on('net:response', (ev) => {
        if (!ev || ev.method === 'GET' || ev.method === 'HEAD') return;
        const hit = rules.filter((r) => r.re.test(ev.url) && (!r.body || r.body.test(ev.body || '')));
        if (!hit.length) return;
        const ids = [...new Set([].concat(...hit.map((r) => r.ids)))];
        const path = new URL(ev.url).pathname;
        const mine = tx._claim(ev);
        stale(ids, mine ? 'tx-write:' + path : 'write:' + path);
        if (!mine) tx._external(ev, ids);
      });
      writes(/\/stats_ajax\.php/, ['stats']);
      writes(/\/inventory_ajax\.php/, ['gear', 'team']);
      writes(/\/pet_link_action\.php|\/pet_sigil_action\.php/, ['team', 'links']);
      writes(/\/power_crystals\.php/, ['crystals']);
      writes(/\/use_item\.php|\/user_heal_potion\.php/, ['stats']);

      /* ---- snapshot / watch / status ---- */
      async function snapshot(ids, o = {}) {
        ids = [].concat(ids);
        for (let i = 0; i < (o.retries ?? 3); i++) {
          const got = await Promise.all(ids.map((id) => get(id, o)));
          const moved = ids.some((id, j) => { const p = peek(id); return !p || p.epoch !== got[j].epoch; });
          if (!moved) return { values: Object.fromEntries(ids.map((id, j) => [id, got[j].value])), epochs: Object.fromEntries(ids.map((id, j) => [id, got[j].epoch])), stable: true };
        }
        const got = await Promise.all(ids.map((id) => get(id, o)));
        return { values: Object.fromEntries(ids.map((id, j) => [id, got[j].value])), epochs: Object.fromEntries(ids.map((id, j) => [id, got[j].epoch])), stable: false };
      }
      const sig = (ids) => [].concat(ids).map((id) => { const p = peek(id); return id + '@' + (p ? p.epoch + (p.stale ? 's' : '') : 0); }).join('|');
      function watch(id, cb) {
        let s = watchers.get(id); if (!s) watchers.set(id, s = new Set());
        s.add(cb); return () => s.delete(cb);
      }
      function status() {
        const rows = [...recs.values()].map((r) => ({ id: r.id, epoch: r.epoch, 'age s': r.value === undefined ? null : Math.round(ageOf(r) / 1000), stale: r.stale, source: r.source, error: r.error ? r.error.why : '', inflight: flights.has(r.key) }));
        if (root.console && root.console.table) { root.console.table(rows); root.console.table(tx.status()); }
        return { resources: rows, tx: tx.status() };
      }
      return { define, get, peek, feed, stale, snapshot, sig, watch, writes, status, defined: (id) => !!defOf(id), _recs: recs };
    })();

    /* --------------------------------------------------------------- tx --- */
    const tx = (() => {
      const doms = new Map();
      const AUTO_KEY = 'core:tx:auto';
      let seq = 0;
      const uid = () => TAB.slice(0, 4) + '-' + now().toString(36) + '-' + (++seq);
      const lockName = (d) => 'core:tx:' + d;
      const locks = () => (env.locks && typeof env.locks.request === 'function' ? env.locks : null);

      function D(name) {
        let d = doms.get(name);
        if (d) return d;
        d = { name, cur: null, queue: [], remote: null, epoch: 0, recov: null, expected: [], journal: store('tx:' + name), timer: null, orphanBusy: false, last: null };
        doms.set(name, d);
        on(name + ':begin', (p) => { if (p && p.tab !== TAB) { d.remote = Object.assign({ since: now() }, p); watchRemote(d); } });
        on(name + ':end', (p) => { if (p && p.tab !== TAB) { d.epoch = Math.max(d.epoch, p.epoch || 0); clearRemote(d); } });
        probe(d);
        return d;
      }
      // A tab that opened in the middle of somebody else's tx never saw `begin`: ask the lock table.
      async function probe(d) {
        const l = locks(); if (!l || !l.query) return;
        try {
          const q = await l.query();
          if (q.held.some((x) => x.name === lockName(d.name)) && !d.cur && !d.remote) { d.remote = { unknown: true, since: now() }; watchRemote(d); }
        } catch (_) { /* no query support */ }
      }
      function clearRemote(d) { d.remote = null; if (d.timer) { clearInterval(d.timer); d.timer = null; } }
      // A remote tx whose tab died never sends `end`; the browser frees its lock, which is how we notice.
      function watchRemote(d) {
        if (d.timer || !locks() || !locks().query) return;
        d.timer = unref(setInterval(async () => {
          try {
            const q = await locks().query();
            if (!q.held.some((x) => x.name === lockName(d.name))) {
              const gone = d.remote; clearRemote(d);
              if (gone) dispatch(d.name + ':end', { tx: gone.tx, owner: gone.owner, kind: gone.kind, ok: false, error: 'tab-lost', tab: gone.tab, lost: true });
              scheduleOrphanCheck(d.name, 'tab-lost');
            }
          } catch (_) { /* keep waiting */ }
        }, 2500));
      }

      function acquire(name, ifBusy, waitMs) {
        const l = locks();
        if (!l) return Promise.resolve(NOOP);
        return new Promise((resolve) => {
          const opts = ifBusy === 'fail' ? { ifAvailable: true } : {};
          let timer = null;
          if (ifBusy !== 'fail' && waitMs > 0 && typeof root.AbortController === 'function') { const ctl = new root.AbortController(); opts.signal = ctl.signal; timer = unref(setTimeout(() => ctl.abort(), waitMs)); }
          let once = false;
          try {
            l.request(lockName(name), opts, (lk) => {
              clearTimeout(timer);
              if (!lk) { resolve(null); return undefined; }
              return new Promise((release) => resolve(() => { if (!once) { once = true; release(); } }));
            }).catch(() => resolve(null));
          } catch (_) { resolve(NOOP); }
        });
      }

      const info = (c) => c && { tx: c.id, owner: c.owner, kind: c.kind, label: c.label, since: c.since, tab: TAB };
      const busy = (name) => { const d = D(name); return d.cur ? info(d.cur) : d.remote ? Object.assign({}, d.remote) : null; };
      async function idle(name, o = {}) {
        const d = D(name);
        while (d.cur) await new Promise((r) => d.queue.push(r));
        if (d.remote || locks()) { const rel = await acquire(name, 'wait', o.timeoutMs || 120000); if (rel) rel(); }
        if (!d.cur) clearRemote(d);
      }
      const announce = (d, what, p) => emit(d.name + ':' + what, p, { shared: true });

      /* ---- journal ---- */
      const readJ = (d) => { try { return d.journal.get() || null; } catch (_) { return null; } };
      const writeJ = (d, j) => { try { d.journal.set(j); } catch (_) { /* storage blocked */ } };
      const clearJ = (d) => { try { d.journal.set(null); } catch (_) { /* */ } };

      /* ---- the run ---- */
      async function run(name, o) {
        o = o || {};
        const d = D(name), kind = o.kind || 'apply', owner = o.owner || 'unknown', label = o.label || '';
        // 1) in-tab mutex (synchronous, so two callers in the same tick cannot both pass)
        const me = { id: uid(), owner, kind, label, since: now(), phase: 'waiting', t: null };
        for (;;) {
          if (!d.cur) { d.cur = me; break; }
          if (o.ifBusy === 'wait') { await new Promise((r) => d.queue.push(r)); continue; }
          return { ok: false, error: 'busy', busy: info(d.cur), tx: null };
        }
        const free = () => { d.cur = null; const q = d.queue.splice(0); q.forEach((r) => r()); };
        // 2) cross-tab lock
        const release = await acquire(name, o.ifBusy === 'wait' ? 'wait' : 'fail', o.waitMs || 120000);
        if (!release) { free(); return { ok: false, error: 'busy', busy: d.remote || { unknown: true }, tx: null }; }
        const done = (r) => { release(); free(); return r; };

        // 3) never write over an unrecovered interrupted tx: its "before" is the only copy of the original state
        const old = readJ(d);
        if (old && old.status === 'open' && old.pid === player.id() && kind !== 'recover') {
          dispatch(name + ':orphan', { journal: old, domain: name });
          return done({ ok: false, error: 'orphan', orphan: old, tx: null });
        }

        // 4) begin
        let ended = false, cancelled = false, abortReason = '';
        const external = [];
        const t = {
          id: me.id, owner, kind, label, external,
          get cancelled() { return cancelled; },
          get abortReason() { return abortReason; },
          cancel(why) { if (!cancelled) { cancelled = true; abortReason = why || 'cancelled'; } },
          step(text, i, n) { if (!ended) announce(d, 'step', { tx: me.id, i: i == null ? ++t._i : i, n: n == null ? (o.plan && o.plan.steps) || null : n, text: String(text || ''), tab: TAB }); },
          _i: 0,
          get: (id, g) => model.get(id, Object.assign({}, g, { during: true })),
          async post(url, params, po) {
            if (ended) throw new Error('Core.tx: this transaction has ended');
            const body = (params instanceof root.URLSearchParams ? params : new root.URLSearchParams(params || {})).toString();
            const sig = { href: abs(url), body, at: now() };
            d.expected.push(sig);
            let r;
            try { r = await net.post(url, params, po); }
            finally { setTimeout(() => { const i = d.expected.indexOf(sig); if (i >= 0) d.expected.splice(i, 1); }, 5000); }
            const st = r && typeof r.text === 'string' ? auth.pageState(r.text) : 'ok';
            if (st !== 'ok') t.cancel('session: ' + st);        // logged out / maintenance mid-write: stop, leave the journal
            return r;
          },
        };
        me.t = t; me.phase = 'begin'; me.stale = [].concat(o.stale || []); me.onExternal = o.onExternal;
        const j = { id: me.id, pid: player.id(), owner, kind, label, status: 'open', phase: 'begin', startedAt: me.since, tab: TAB, plan: o.plan || null, before: null };
        if (kind === 'recover' && o._journal) { j.before = o._journal.before; j.recovers = o._journal.id; j.label = o._journal.label; }
        writeJ(d, j);
        announce(d, 'begin', { tx: me.id, owner, kind, label, plan: o.plan || null, tab: TAB, domain: name });

        const result = { ok: false, tx: me.id, epoch: d.epoch, changed: false, error: null, restored: false, external: false };
        const upd = (phase) => { me.phase = phase; j.phase = phase; writeJ(d, j); };
        const guard = async (fn) => {
          const p = Promise.resolve().then(fn);
          const ms = o.maxMs || 180000;
          let timer;
          const timeout = new Promise((res) => { timer = unref(setTimeout(() => res('timeout'), ms)); });
          const first = await Promise.race([p.then((v) => ({ v }), (e) => ({ e })), timeout]);
          clearTimeout(timer);
          if (first === 'timeout') {
            t.cancel('timeout');
            const second = await Promise.race([p.then((v) => ({ v }), (e) => ({ e })), sleep(o.graceMs || 15000).then(() => 'late')]);
            if (second === 'late') throw new Error('timed out after ' + Math.round(ms / 1000) + 's');
            if (second.e) throw second.e;
            return second.v;
          }
          if (first.e) throw first.e;
          return first.v;
        };
        const verify = async (phase) => {
          if (typeof o.verify !== 'function') return { ok: true, why: [] };
          try { const v = await guard(() => o.verify({ phase, before: j.before, t })); return v && typeof v === 'object' ? { ok: v.ok !== false, why: v.why || [] } : { ok: v !== false, why: [] }; }
          catch (e) { return { ok: false, why: ['verify threw: ' + msg(e)] }; }
        };
        const touch = () => { if (me.stale.length) model.stale(me.stale, 'tx:' + kind); };

        try {
          // 5) snapshot the "before"
          if (kind !== 'recover' && typeof o.snapshot === 'function') {
            try { j.before = await guard(() => o.snapshot(t)); upd('snapshotted'); }
            catch (e) { result.error = 'snapshot failed: ' + msg(e); clearJ(d); announce(d, 'end', { tx: me.id, owner, kind, ok: false, epoch: ++d.epoch, error: result.error, tab: TAB }); result.epoch = d.epoch; ended = true; return done(result); }
          }
          // 6) apply
          upd('applying');
          let err = null, applied = null;
          try { applied = await guard(() => o.apply(t)); } catch (e) { err = e; }
          if (!err && cancelled) err = new Error(abortReason || 'cancelled');
          if (!err && external.length) err = new Error('external-change');
          result.changed = !!(applied && typeof applied === 'object' ? (applied.changed ?? true) : applied !== false);
          if (applied && typeof applied === 'object' && applied.ok === false) err = new Error(applied.message || applied.error || 'apply reported failure');
          upd('applied');
          let ok = !err;
          if (ok) announce(d, 'applied', { tx: me.id, changed: result.changed, tab: TAB });

          // 7) check: the "during" step (the Slash) runs on the applied state
          if (ok && kind === 'check' && typeof o.during === 'function') {
            try { result.during = await guard(() => o.during(t)); } catch (e) { err = e; ok = false; }
            if (!err && external.length) { err = new Error('external-change'); ok = false; }
          }
          touch();

          // 8) verify what was applied (check verifies the restored state instead)
          if (ok && kind !== 'check') {
            const v = await verify('apply');
            if (!v.ok) { ok = false; err = new Error('verify: ' + (v.why.join('; ') || 'state does not match')); }
          }

          // 9) restore: after a failure, or always for a check. Never against the user's own manual change.
          const wantRestore = (kind === 'check' || !ok) && kind !== 'recover';
          if (external.length) { result.external = true; if (!ok) { result.error = msg(err || 'external-change'); } }
          if (wantRestore && !external.length && typeof o.restore === 'function' && j.before != null) {
            upd('restoring'); announce(d, 'restoring', { tx: me.id, tab: TAB });
            try { await guard(() => o.restore(j.before, t)); } catch (e) { warn('restore threw', e); result.restoreError = msg(e); }
            touch(); announce(d, 'restored', { tx: me.id, tab: TAB });
            const v = await verify('restore');
            result.restored = v.ok && !result.restoreError;
            if (!result.restored) result.restoreWhy = v.why;
            if (kind === 'check') ok = ok && result.restored;
          }

          // 10) outcome + journal
          result.ok = ok;
          if (err && !result.error) result.error = msg(err);
          const clean = ok || result.restored || result.external || (kind === 'apply' && !!err && j.before == null && !wantRestore);
          if (kind === 'recover' && !ok) { /* a failed recovery keeps the original journal */ }
          else if (clean || (kind === 'check' && ok)) { clearJ(d); }
          else { j.failed = true; j.error = result.error; j.phase = 'failed'; writeJ(d, j); }
          if (kind === 'recover' && ok) clearJ(d);

          // 11) canary re-read (stats), epoch, end
          if (model.defined('stats')) { try { await model.get('stats', { during: true, maxAge: 0 }); } catch (_) { /* the next read will tell */ } }
          d.epoch += 1; result.epoch = d.epoch;
          ended = true;
          d.last = { tx: me.id, owner, kind, label, ok: result.ok, at: now(), error: result.error };
          announce(d, 'end', { tx: me.id, owner, kind, label, ok: result.ok, epoch: d.epoch, changed: result.changed, error: result.error || undefined, restored: result.restored, external: result.external, tab: TAB });
          return done(result);
        } catch (e) {
          // anything unexpected: the journal stays open so the next load can recover
          ended = true; result.error = msg(e); j.failed = true; j.error = result.error; writeJ(d, j);
          d.epoch += 1; result.epoch = d.epoch;
          announce(d, 'end', { tx: me.id, owner, kind, ok: false, epoch: d.epoch, error: result.error, tab: TAB });
          return done(result);
        }
      }

      /* ---- writes seen by Core's fetch hook ---- */
      function claim(ev) {
        for (const d of doms.values()) {
          const i = d.expected.findIndex((s) => s.href === ev.url && s.body === (ev.body || ''));
          if (i >= 0) { d.expected.splice(i, 1); return true; }
        }
        return false;
      }
      function external(ev, ids) {
        doms.forEach((d) => {
          const c = d.cur; if (!c || !c.t || !['applying', 'applied'].includes(c.phase)) return;
          if (c.stale.length && !ids.some((id) => c.stale.some((s) => id === s || id.startsWith(s + ':')))) return;
          flagExternal(d, c, ev.url);
        });
      }
      function flagExternal(d, c, url) {
        c.t.external.push(url);
        announce(d, 'external-change', { tx: c.id, url, tab: TAB });
        let verdict = 'abort';
        try { if (typeof c.onExternal === 'function') verdict = c.onExternal(c.t, { url }) || 'abort'; } catch (e) { warn('onExternal threw', e); }
        if (verdict !== 'continue') c.t.cancel('external-change');
      }
      // Another tab wrote something this tx touches (the other tab's own fetch hook told the model, the model told us).
      on('model:changed', (p) => {
        if (!p || !p.remote || !p.why || !String(p.why).startsWith('write:')) return;
        doms.forEach((d) => { const c = d.cur; if (c && c.t && ['applying', 'applied'].includes(c.phase) && c.stale.some((s) => p.id === s || p.id.startsWith(s + ':'))) flagExternal(d, c, p.why); });
      });

      /* ---- orphans: journal open + lock free = the tab that held it is gone ---- */
      const timers = {};
      function scheduleOrphanCheck(name, why) { clearTimeout(timers[name]); timers[name] = unref(setTimeout(() => checkOrphan(name, why), 800)); }
      async function checkOrphan(name, why) {
        const d = D(name);
        if (d.orphanBusy || d.cur) return null;
        const j = readJ(d);
        if (!j || j.status !== 'open' || j.pid !== player.id()) return null;
        d.orphanBusy = true;
        try {
          const l = locks();
          if (l) { const rel = await acquire(name, 'fail'); if (!rel) return null; rel(); }            // lock taken: that tx is alive
          else if (j.tab !== TAB && now() - (j.startedAt || 0) < 4 * 60e3) return null;                  // no Web Locks: only call it an orphan after a while
          if (readJ(d) && readJ(d).id !== j.id) return null;
          dispatch(name + ':orphan', { journal: j, domain: name, why });
          offer(d, j);
          return j;
        } finally { d.orphanBusy = false; }
      }
      const autoOn = (name) => { try { return !!(JSON.parse(root.localStorage.getItem(AUTO_KEY) || '{}')[name]); } catch (_) { return false; } };
      function autoRecover(name, v) {
        if (v === undefined) return autoOn(name);
        try { const o = JSON.parse(root.localStorage.getItem(AUTO_KEY) || '{}'); o[name] = !!v; root.localStorage.setItem(AUTO_KEY, JSON.stringify(o)); } catch (_) { /* */ }
        return !!v;
      }
      function offer(d, j) {
        if (!d.recov) return;                                   // nobody knows how to restore yet: wait for recovery()
        if (autoOn(d.name)) { recover(d.name); return; }
        if (env.ui && env.ui.toast) env.ui.toast('An interrupted ' + (j.label || d.name) + ' change was found. Click to restore the previous state.', false, 20000, () => recover(d.name));
      }
      // Register who knows how to put an orphan back: fn(journal, t) -> { ok, message } | boolean. Uses journal.before.
      function recovery(name, fn, o = {}) {
        const d = D(name);
        d.recov = typeof fn === 'function' ? { fn, verify: o.verify, stale: o.stale } : fn;
        scheduleOrphanCheck(name, 'recovery-registered');
      }
      async function recover(name) {
        const d = D(name), j = readJ(d);
        if (!j || j.status !== 'open' || j.pid !== player.id()) return { ok: false, error: 'nothing to recover' };
        if (!d.recov) return { ok: false, error: 'no recovery handler registered' };
        return run(name, {
          owner: 'core', kind: 'recover', label: 'Restore ' + (j.label || name), ifBusy: 'wait', _journal: j, stale: d.recov.stale,
          apply: (t) => d.recov.fn(j, t),
          verify: d.recov.verify ? (c) => d.recov.verify(Object.assign({}, c, { journal: j })) : undefined,
        });
      }
      const orphan = (name) => { const j = readJ(D(name)); return j && j.status === 'open' && j.pid === player.id() ? j : null; };
      const dismiss = (name) => { clearJ(D(name)); };
      const cancel = (name, why) => { const d = D(name); if (d.cur && d.cur.t) { d.cur.t.cancel(why || 'cancelled'); return true; } return false; };
      const status = () => [...doms.values()].map((d) => { const j = readJ(d); return { domain: d.name, running: d.cur ? d.cur.owner + '/' + d.cur.kind + ' (' + d.cur.phase + ')' : '', remote: d.remote ? (d.remote.owner || '?') + '/' + (d.remote.kind || '?') : '', epoch: d.epoch, journal: j ? j.status + '/' + (j.phase || '') + (j.failed ? ' FAILED' : '') : '', last: d.last ? (d.last.ok ? 'ok' : 'failed: ' + d.last.error) : '', locks: !!locks() }; });

      // On load, on sign-in and when an addon becomes ready, look for an interrupted tx of the current player.
      env.ready.then(() => scheduleOrphanCheck('loadout', 'load'));
      on('auth:signedin', () => doms.forEach((d) => scheduleOrphanCheck(d.name, 'signedin')));
      on('module:ready', () => doms.forEach((d) => { if (readJ(d)) scheduleOrphanCheck(d.name, 'module'); }));
      D('loadout');

      return { run, busy, idle, recovery, recover, orphan, dismiss, cancel, autoRecover, status, checkOrphan, _claim: claim, _external: external, _D: D };
    })();

    return { model, tx };
  }
  // <<< core-coord:end
  const coord = createCoordination({
    root, net, store, player, on, dispatch, emit, sleep, warn, dlog, TAB, auth, ready, ui,
    locks: root.navigator && root.navigator.locks,
  });

  /* ------------------------------------------------- settings & page rules --- */
  // Core.settings   options ANY addon can register. They live in one place (Addons panel > Options, or Core.settings.open(id)), are kept per
  //                 browser, and are shared by every tab. An addon only describes its options; Core draws the window and keeps the values.
  //   define(id, { title, icon, pages?, fields: [ { key, label, type, default, help } ] })      call it on every load (it is cheap)
  //     type  bool                                  default false
  //           number  { min, max, step }            default min or 0
  //           text    { placeholder }               default ''
  //           select  { options: [ value | [value, label] ] }
  //           orderlist { items: [ { id, label, icon, hidden?, ...yours } ] }   show / hide and re-order a list (e.g. the sidebar)
  //           json    { default }                   any JSON value (object / array); no control is drawn for it, set it from your own UI
  //           button  { label, onClick }            runs in the addon's own page (not stored)
  //           heading                               a title line (not stored)
  //   Any field can say hidden: true: it is stored, has a default and fires onChange like the others, but the options window does not
  //   draw it. Use it when the addon shows that control itself, in its own panel on the page, so the setting lives in ONE place.
  //   An orderlist is re-ordered by dragging a row's grip (mouse, pen or touch; the grip also takes the Up / Down keys).
  //   get(id) -> { key: value, ... } with defaults filled in      get(id, key) -> one value
  //   set(id, key, value)      reset(id[, key])
  //   list(id, key) -> an orderlist in the user's order: [ { id, label, icon, hidden, ...yours } ]. Items you add later appear at the end.
  //   onChange(id, (key, value, all) => ...) -> unsubscribe. Also fires when another tab changes a value.
  //   open(id) shows the options window.
  //   MODULES (3.19+): define(id, { modules: [ { id, label, icon?, help?, pages: ['/pets.php', ...] | '*', default?: true } ], fields: [ { ..., module: 'pets' } ] })
  //     An addon made of several parts (UI Cleanup style) lists its parts as modules. The options window then shows ONE switch per module
  //     (with that module's own options under it) INSTEAD of the long "Runs on these pages" grid. A module is on only on its own pages.
  //     module(id, modId[, path]) -> true when the module is switched on AND the page matches (default: the page you are on). Check it first thing.
  //     modules(id) -> [ { id, label, icon, help, pages, on } ]. The whole addon is skipped on a page where no module is on.
  // Core.pageRules  which pages an addon may run on. The pages an addon DECLARES are the ones its manifest "match" allows (or "pages": [...]
  //                 in its manifest entry, or define({ pages })). The user can switch any of them off; the addon then does not load there.
  //   allowed(id[, path]) -> boolean      declared(id) -> [ { path, label } ]      list(id) -> [ { path, label, on } ]
  //   set(id, path, on)      reset(id)
  const PAGE_DIR = [
    ['/game_dash.php', 'Home'], ['/battle.php', 'Battle'], ['/active_wave.php', 'Wave'], ['/gates.php', 'Gates'], ['/stats.php', 'Stats'],
    ['/inventory.php', 'Inventory'], ['/pets.php', 'Pets'], ['/power_crystals.php', 'Power Crystals'], ['/pvp.php', 'PvP'], ['/colosseum.php', 'Colosseum'],
    ['/battle_pass.php', 'Battle Pass'], ['/guild_dash.php', 'Guild'], ['/guild_join_create.php', 'Browse Guilds'], ['/guild_dungeon.php', 'Guild Dungeon'],
    ['/guild_dungeon_enter.php', 'Dungeon Entrance'], ['/guild_dungeon_location.php', 'Dungeon Location'], ['/guild_dungeon_instance.php', 'Dungeon Instance'],
    ['/guild_dungeon_cube.php', 'Dungeon Cube'], ['/adventurers_guild.php', 'Adventurer’s Guild'], ['/blacksmith.php', 'Artisans Guild'],
    ['/legendary_forge.php', 'Legendary Forge'], ['/legendary_decraft.php', 'Legendary Decraft'], ['/merchant.php', 'Merchant'], ['/olympus.php', 'Olympus'],
    ['/black_merchant.php', 'Black Merchant'], ['/weekly.php', 'Weekly'], ['/collections.php', 'Collections'], ['/achievements.php', 'Achievements'],
    ['/classes.php', 'Classes'], ['/secondary_classes.php', 'Secondary Classes'], ['/advanced_classes.php', 'Advanced Classes'], ['/shadow_army.php', 'Shadow Army'],
    ['/shadow_army_live_battle.php', 'Shadow Army Battle'], ['/world_map.php', 'World Map'], ['/player.php', 'Player Profile'], ['/event_page.php', 'Event'],
    ['/game_mail.php', 'Mail'],
  ];
  const PAGE_LABEL = new Map(PAGE_DIR);
  const SAMPLE_QUERY = '?id=1&gate=1&wave=1&instance_id=1&location_id=1&pid=1&event=1';   // so a "match" that needs a query still recognises the page
  const normPath = (s) => (String(s || '').replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?#]/)[0].replace(/\/+$/, '') || '/').toLowerCase();
  const cloneJ = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const sameJ = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const ruleStore = store('page-rules', { def: {}, key: 'core:page-rules' });          // { addonId: { off: ['/pets.php', ...] } }
  const valStore = store('settings', { def: {}, key: 'core:settings' });               // { addonId: { key: value } }
  const schemaStore = store('settings-schema', { def: {}, key: 'core:settings-schema' }); // what each addon asked for, so the window works on any page

  function pageAllowed(id, path) {
    const mods = ((schemaOf(id) || {}).modules) || [];
    if (mods.length) { const pp = path || root.location.pathname; return mods.some((m) => moduleOn(id, m.id) && moduleMatches(m, pp)); }   // modules replace the per-page list
    const r = (ruleStore.get() || {})[id];
    if (!r || !Array.isArray(r.off) || !r.off.length) return true;
    const p = normPath(path || root.location.pathname);
    return !r.off.some((x) => normPath(x) === p);
  }

  const defs = new Map();                      // id -> the live spec (has the onClick functions)
  const NO_VALUE = new Set(['button', 'heading']);
  const schemaOf = (id) => {
    const d = defs.get(id);
    return d ? { title: d.title, icon: d.icon, pages: d.pages, modules: d.modules, fields: d.fields } : (schemaStore.get() || {})[id];
  };
  const fieldOf = (id, key) => ((schemaOf(id) || {}).fields || []).find((f) => f.key === key);
  const optVal = (o) => (Array.isArray(o) ? o[0] : o);
  function fieldDefault(f) {
    if (f.default !== undefined) return cloneJ(f.default);
    switch (f.type) {
      case 'bool': return false;
      case 'number': return typeof f.min === 'number' ? f.min : 0;
      case 'select': return f.options && f.options.length ? optVal(f.options[0]) : '';
      case 'json': return {};
      case 'orderlist': { const it = f.items || []; return { order: it.map((i) => i.id), hidden: it.filter((i) => i.hidden).map((i) => i.id) }; }
      default: return '';
    }
  }
  function settingsDefine(id, spec) {
    if (!id || !spec || !Array.isArray(spec.fields)) { warn('Core.settings.define needs (id, { fields: [...] })'); return null; }
    defs.set(id, spec);
    const plain = { title: spec.title || id, icon: spec.icon || '', pages: spec.pages, modules: Array.isArray(spec.modules) ? cloneJ(spec.modules) : undefined, fields: spec.fields.map((f) => { const c = Object.assign({}, f); delete c.onClick; return c; }) };
    const all = schemaStore.get() || {};
    if (!sameJ(all[id], plain)) { all[id] = cloneJ(plain); schemaStore.set(all); }
    return settingsApi;
  }
  function values(id) {
    const saved = (valStore.get() || {})[id] || {}, out = {};
    ((schemaOf(id) || {}).fields || []).forEach((f) => { if (f.key && !NO_VALUE.has(f.type)) out[f.key] = f.key in saved ? cloneJ(saved[f.key]) : fieldDefault(f); });
    (((schemaOf(id) || {}).modules) || []).forEach((m) => { const k = 'module:' + m.id; out[k] = k in saved ? !!saved[k] : m.default !== false; });
    Object.keys(saved).forEach((k) => { if (!(k in out)) out[k] = cloneJ(saved[k]); });
    return out;
  }
  const settingsGet = (id, key) => { const v = values(id); return key === undefined ? v : v[key]; };
  function settingsSet(id, key, value) {
    const f = fieldOf(id, key);
    if (f && f.type === 'number') {                      // an addon (or a console call) can pass anything: keep it a number inside min..max
      let n = Number(value); if (!Number.isFinite(n)) n = fieldDefault(f);
      if (typeof f.min === 'number') n = Math.max(f.min, n);
      if (typeof f.max === 'number') n = Math.min(f.max, n);
      value = n;
    } else if ((f && f.type === 'bool') || /^module:/.test(key)) value = !!value;
    const all = valStore.get() || {}, cur = all[id] || (all[id] = {});
    if (key in cur ? sameJ(cur[key], value) : sameJ(settingsGet(id, key), value)) return;   // nothing would change
    cur[key] = cloneJ(value); valStore.set(all);
  }
  // settingsReset(id) clears every saved value of an addon; settingsReset(id, key) one value. The options window passes keepHidden: values of
  // fields it does not draw (hidden: true, e.g. a panel that keeps its own settings) are not the window's to reset, so they stay.
  function settingsReset(id, key, keepHidden) {
    const all = valStore.get() || {};
    if (!all[id]) return;
    if (key === undefined) {
      const keep = {};
      if (keepHidden) ((schemaOf(id) || {}).fields || []).forEach((f) => { if (f.key && f.hidden && f.key in all[id]) keep[f.key] = all[id][f.key]; });
      if (Object.keys(keep).length) all[id] = keep; else delete all[id];
    } else { delete all[id][key]; if (!Object.keys(all[id]).length) delete all[id]; }
    valStore.set(all);
  }
  function settingsList(id, key) {
    const f = fieldOf(id, key);
    if (!f || f.type !== 'orderlist') return [];
    const items = f.items || [], byId = new Map(items.map((i) => [i.id, i])), v = settingsGet(id, key) || {};
    const order = Array.isArray(v.order) ? v.order : items.map((i) => i.id), hidden = new Set(Array.isArray(v.hidden) ? v.hidden : []);
    const seen = new Set(), out = [];
    order.forEach((i) => { if (byId.has(i) && !seen.has(i)) { seen.add(i); out.push(Object.assign({}, byId.get(i), { hidden: hidden.has(i) })); } });
    items.forEach((i) => { if (!seen.has(i.id)) out.push(Object.assign({}, i, { hidden: !!i.hidden })); });   // new since it was saved: its own default
    return out;
  }
  const subs = new Map(), snaps = new Map();
  function settingsOnChange(id, fn) {
    let s = subs.get(id); if (!s) subs.set(id, s = new Set());
    s.add(fn); if (!snaps.has(id)) snaps.set(id, values(id));
    return () => s.delete(fn);
  }
  valStore.watch(() => {
    subs.forEach((fns, id) => {
      if (!fns.size) return;
      const now = values(id), before = snaps.get(id) || {};
      snaps.set(id, now);
      new Set([...Object.keys(now), ...Object.keys(before)]).forEach((k) => {
        if (sameJ(now[k], before[k])) return;
        fns.forEach((fn) => { try { fn(k, cloneJ(now[k]), cloneJ(now)); } catch (e) { warn('settings listener for "' + id + '" threw', e); } });
      });
    });
  });

  function declaredPages(id) {
    const sc = schemaOf(id) || {}, e = entries().find((x) => x.id === id) || {};
    let paths;
    if (Array.isArray(sc.pages)) paths = sc.pages;
    else if (Array.isArray(e.pages)) paths = e.pages;
    else {
      const t = e.match;
      paths = PAGE_DIR.map((x) => x[0]).filter((p) => !t || [].concat(t).some((x) => { try { const re = new RegExp(x); return re.test(p) || re.test(p + SAMPLE_QUERY); } catch (_) { return true; } }));
    }
    return paths.map((p) => ({ path: p, label: PAGE_LABEL.get(p) || p }));
  }
  function pageList(id) {
    const r = (ruleStore.get() || {})[id], off = new Set(((r && r.off) || []).map(normPath));
    return declaredPages(id).map((p) => Object.assign(p, { on: !off.has(normPath(p.path)) }));
  }
  function pageSet(id, path, on) {
    const all = ruleStore.get() || {}, r = all[id] || (all[id] = { off: [] }), k = normPath(path);
    r.off = r.off.filter((x) => normPath(x) !== k);
    if (!on) r.off.push(path);
    if (!r.off.length) delete all[id];
    ruleStore.set(all);
  }
  const modulesOf = (id) => ((schemaOf(id) || {}).modules) || [];
  const moduleOn = (id, modId) => settingsGet(id, 'module:' + modId) !== false;
  function moduleMatches(m, path) {
    const pg = m.pages;
    if (pg == null || pg === '*' || (Array.isArray(pg) && pg.includes('*'))) return true;
    const p = normPath(path || root.location.pathname);
    return [].concat(pg).some((x) => normPath(x) === p);
  }
  function moduleAllowed(id, modId, path) { const m = modulesOf(id).find((x) => x.id === modId); return !!m && moduleOn(id, modId) && moduleMatches(m, path); }
  const moduleList = (id) => modulesOf(id).map((m) => Object.assign({}, m, { on: moduleOn(id, m.id) }));
  function pageReset(id) { const all = ruleStore.get() || {}; if (all[id]) { delete all[id]; ruleStore.set(all); } }

  // ---- the options window
  // Look: one quiet surface per list with hairline dividers (no box around every row), a real switch instead of a bare checkbox,
  // sentence-case text (no all-caps labels), "more space around a group than inside it", and the long page list kept behind one line.
  ui.css('options', `
    .core-set{--set-bg:rgba(255,255,255,.045);--set-line:rgba(255,255,255,.07);--set-text:#eef3ff;--set-sub:#a9b6dc;--set-faint:#94a2cc;--set-on:#4b6dd0;--set-off:#66749f;--set-ring:#6ea8ff;
      display:flex;flex-direction:column;gap:24px;font:14px/1.4 Arial,sans-serif;color:var(--set-text)}
    .core-set-intro{margin:0;max-width:72ch;color:var(--set-sub);font-size:13px;line-height:1.5}
    .core-set-subhead{margin:0 2px -12px;font-weight:700;font-size:13px;color:var(--set-sub)}
    .core-set-group{background:var(--set-bg);border-radius:14px;overflow:hidden}
    .core-set-item+.core-set-item{border-top:1px solid var(--set-line)}
    .core-set-row{display:flex;align-items:center;gap:12px;padding:12px 14px;min-height:28px;box-sizing:border-box}
    .core-set-click{cursor:pointer;position:relative;touch-action:manipulation;-webkit-tap-highlight-color:transparent;transition:background .12s}
    .core-set-click:hover{background:rgba(255,255,255,.035)}
    .core-set-ico{flex:0 0 auto;width:32px;height:32px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:16px;line-height:1;background:rgba(110,140,255,.14)}
    .core-set-main{flex:1 1 auto;min-width:0}
    .core-set-lab{font-weight:700;font-size:14px;color:var(--set-text)}
    .core-set-help,.core-set-scope{margin-top:2px;max-width:62ch;font-size:12px;line-height:1.5;color:var(--set-sub);overflow-wrap:anywhere}
    .core-set-scope{color:var(--set-faint)}
    .core-set-ctl{flex:0 0 auto}
    .core-set .core-input{width:150px;max-width:100%}
    .core-set .core-input:focus-visible,.core-set-link:focus-visible{outline:2px solid var(--set-ring);outline-offset:2px}
    .core-sw-in{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
    .core-sw{position:relative;flex:0 0 auto;width:40px;height:24px;border-radius:999px;background:var(--set-off);transition:background .15s}
    .core-sw::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:transform .15s}
    .core-sw-in:checked+.core-sw{background:var(--set-on)}
    .core-sw-in:checked+.core-sw::after{transform:translateX(16px)}
    .core-sw-in:focus-visible+.core-sw{box-shadow:0 0 0 2px #151d31,0 0 0 4px var(--set-ring)}
    .core-set-item.off>.core-set-click .core-set-ico{background:rgba(255,255,255,.06);filter:grayscale(1)}
    .core-set-item.off>.core-set-click .core-set-lab{color:var(--set-sub)}
    .core-set-sub{padding:0 14px 6px 58px}
    .core-set-sub .core-set-row{padding:9px 0}
    .core-set-sub .core-set-item+.core-set-item{border-top:1px solid var(--set-line)}
    .core-set-item.off>.core-set-sub{display:none}
    .core-set-link{background:none;border:none;margin:0;padding:6px 0;color:#8fb0ff;cursor:pointer;font:600 12px Arial,sans-serif;touch-action:manipulation}
    .core-set-link:hover{color:#fff;text-decoration:underline}
    .core-set-olist{padding:0 14px 12px}
    .core-set-sub .core-set-olist{padding:0 0 10px}
    .core-set-olist[hidden]{display:none}
    .core-set-ohead{display:flex;justify-content:flex-end;margin:0 0 4px}
    .core-set-orow{display:flex;align-items:center;gap:4px;border-radius:10px;padding-right:10px}
    .core-set-orow+.core-set-orow{margin-top:2px}
    .core-set-orow:hover{background:rgba(255,255,255,.035)}
    .core-set-orow-l{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:10px;padding:6px 0;cursor:pointer;position:relative;touch-action:manipulation}
    .core-set-orow-ico{width:22px;text-align:center;flex:0 0 auto}
    .core-set-orow-t{flex:1 1 auto;min-width:0;font-weight:600}
    .core-set-orow.off .core-set-orow-t{color:var(--set-sub);font-weight:400}
    .core-set-orow.off .core-set-orow-ico{filter:grayscale(1);opacity:.7}
    .core-set-orow.core-placeholder{opacity:.35;outline:1px dashed rgba(110,168,255,.6)}
    .core-ghost.core-set-orow{background:#1f2a46;box-shadow:0 10px 24px rgba(0,0,0,.4)}
    .core-set-pg{padding:4px 14px 16px}
    .core-set-pg-tools{display:flex;gap:8px;margin:0 0 24px}
    .core-set-pgbtn{flex:1 1 0;margin:0;min-height:40px;border:1px solid var(--set-line);border-radius:10px;background:rgba(255,255,255,.05);color:var(--set-text);font:600 13px Arial,sans-serif;cursor:pointer;touch-action:manipulation;transition:background .12s,opacity .12s}
    .core-set-pgbtn:hover:not(:disabled){background:rgba(255,255,255,.1)}
    .core-set-pgbtn:disabled{opacity:.4;cursor:default}
    .core-set-pgbtn:focus-visible{outline:2px solid var(--set-ring);outline-offset:2px}
    .core-set-pgrp+.core-set-pgrp{margin-top:24px}
    .core-set-pgrp-h{display:flex;align-items:center;gap:8px;min-height:32px;margin:0 0 4px;font-size:13px;font-weight:700;color:var(--set-sub)}
    .core-set-pgrp-n{font-size:12px;font-weight:400;color:var(--set-faint)}
    .core-set-pgrp-h .core-set-link{margin-left:auto;padding:8px 0}
    .core-set-plist{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:24px}
    .core-set-prow{position:relative;display:flex;align-items:center;gap:12px;min-height:44px;margin:0;padding:0;border-bottom:1px solid var(--set-line);cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    .core-set-prow-t{flex:1 1 auto;min-width:0;font-size:14px;color:var(--set-text);overflow-wrap:anywhere}
    .core-set-prow.off .core-set-prow-t{color:var(--set-sub)}
    .core-modal-card:has(.core-set) .core-footer{position:sticky;bottom:-22px;z-index:2;margin:20px -22px -22px;padding:14px 22px;background:rgba(15,22,37,.98);border-top:1px solid var(--set-line,rgba(255,255,255,.07))}
    .core-btn.core-set-reset{background:none;box-shadow:none;color:var(--set-sub,#a9b6dc);padding:9px 4px;font-weight:600}
    .core-btn.core-set-reset:hover{color:#fff;text-decoration:underline;filter:none}
    .core-btn.core-set-reset.armed{color:#ff9aa7}
    @media (max-width:480px){
      .core-set{gap:20px}
      .core-set-row.has-ctl{flex-wrap:wrap}
      .core-set-row.has-ctl .core-set-main{flex-basis:100%}
      .core-set-row.has-ctl .core-set-ctl{flex:1 1 100%}
      .core-set .core-input{width:100%;font-size:16px}
      .core-set-sub{padding-left:14px}
      .core-set-plist{grid-template-columns:minmax(0,1fr)}
      .core-set-link{padding:10px 0}
      .core-set-row.has-link{flex-wrap:nowrap}
      .core-set-row.has-link .core-set-main{flex:1 1 auto;flex-basis:auto}
      .core-set-row.has-link .core-set-ctl{flex:0 0 auto}
      .core-modal:has(.core-set){padding:8px}
      .core-modal-card:has(.core-set){padding:16px;border-radius:18px}
      .core-modal-card:has(.core-set) .core-footer{bottom:-16px;margin:16px -16px -16px;padding:12px 16px}
    }
    @media (prefers-reduced-motion:reduce){.core-sw,.core-sw::after,.core-set-pgbtn,.core-set-click{transition:none}}
  `);

  const setItem = (...kids) => h('div', { class: 'core-set-item' }, kids);
  // One row: [icon] title / help / scope ...... control.  input = a hidden checkbox (the whole row is its label, so there is no dead zone).
  function setRow(o) {
    const main = h('div', { class: 'core-set-main' },
      h('div', { class: 'core-set-lab' }, o.title),
      o.help ? h('div', { class: 'core-set-help' }, o.help) : null,
      o.scope ? h('div', { class: 'core-set-scope' }, o.scope) : null);
    const kids = [o.icon ? h('div', { class: 'core-set-ico', 'aria-hidden': 'true' }, o.icon) : null, main];
    if (o.input) kids.push(o.input, h('span', { class: 'core-sw', 'aria-hidden': 'true' }));
    if (o.control) kids.push(h('div', { class: 'core-set-ctl' }, o.control));
    return h(o.input || o.label ? 'label' : 'div', { class: 'core-set-row' + (o.input ? ' core-set-click' : '') + (o.control ? ' has-ctl' : '') + (o.link ? ' has-link' : '') }, kids);
  }
  const switchBox = (on) => { const cb = h('input', { type: 'checkbox', class: 'core-sw-in', role: 'switch' }); cb.checked = !!on; return cb; };

  function optionField(id, f) {
    const key = f.key, label = f.label || key;
    if (f.type === 'heading') return h('div', { class: 'core-set-subhead' }, label);
    if (f.type === 'button') {
      return setItem(setRow({ title: label, help: f.help, control: ui.btn(f.label || 'Run', 'soft', () => {
        const live = ((defs.get(id) || {}).fields || []).find((x) => x.key === key);
        if (live && typeof live.onClick === 'function') live.onClick(); else ui.toast('Open the page this addon runs on to use this', false);
      }) }));
    }
    const cur = settingsGet(id, key);
    if (f.type === 'bool') {
      const cb = switchBox(cur);
      cb.addEventListener('change', () => settingsSet(id, key, cb.checked));
      return setItem(setRow({ title: label, help: f.help, input: cb }));
    }
    if (f.type === 'number') {
      const inp = h('input', { class: 'core-input', type: 'number', step: f.step || 1, inputmode: 'decimal', autocomplete: 'off' });
      if (typeof f.min === 'number') inp.min = f.min;
      if (typeof f.max === 'number') inp.max = f.max;
      inp.value = cur;
      inp.addEventListener('change', () => {
        let n = parseFloat(inp.value);
        if (!isFinite(n)) n = fieldDefault(f);
        if (typeof f.min === 'number') n = Math.max(f.min, n);
        if (typeof f.max === 'number') n = Math.min(f.max, n);
        inp.value = n; settingsSet(id, key, n);
      });
      return setItem(setRow({ title: label, help: f.help, control: inp, label: true }));
    }
    if (f.type === 'select') {
      const sel = h('select', { class: 'core-input' }, (f.options || []).map((o) => h('option', { value: String(optVal(o)) }, Array.isArray(o) ? o[1] : String(o))));
      sel.value = String(cur);
      sel.addEventListener('change', () => { const o = (f.options || []).find((x) => String(optVal(x)) === sel.value); settingsSet(id, key, o === undefined ? sel.value : optVal(o)); });
      return setItem(setRow({ title: label, help: f.help, control: sel, label: true }));
    }
    if (f.type === 'orderlist') {
      const box = h('div', { class: 'core-set-olist-box' });
      const count = h('span');
      const wrap = h('div', { class: 'core-set-olist' });
      wrap.hidden = true;
      const toggle = h('button', { class: 'core-set-link', type: 'button', 'aria-expanded': 'false' }, 'Edit order');
      toggle.addEventListener('click', () => { wrap.hidden = !wrap.hidden; toggle.textContent = wrap.hidden ? 'Edit order' : 'Hide list'; toggle.setAttribute('aria-expanded', String(!wrap.hidden)); });
      const commit = (items) => { settingsSet(id, key, { order: items.map((i) => i.id), hidden: items.filter((i) => i.hidden).map((i) => i.id) }); draw(); };
      const draw = () => {
        const items = settingsList(id, key);
        count.textContent = items.filter((it) => !it.hidden).length + ' of ' + items.length + ' shown';
        box.replaceChildren(...items.map((it, i) => {
          const cb = switchBox(!it.hidden);
          cb.addEventListener('change', () => { items[i].hidden = !cb.checked; commit(items); });
          const grip = h('div', { class: 'core-grip', tabindex: '0', role: 'button', title: 'Drag to rearrange', 'aria-label': 'Rearrange ' + (it.label || it.id) + ': drag, or press Up / Down' }, h('i'), h('i'));
          const row = h('div', { class: 'core-set-orow' + (it.hidden ? ' off' : ''), 'data-item': it.id }, grip,
            h('label', { class: 'core-set-orow-l' }, h('span', { class: 'core-set-orow-ico', 'aria-hidden': 'true' }, it.icon || ''), h('span', { class: 'core-set-orow-t' }, it.label || it.id), cb, h('span', { class: 'core-sw', 'aria-hidden': 'true' })));
          grip.addEventListener('pointerdown', (ev) => {
            if (ev.pointerType === 'mouse' && ev.button !== 0) return;
            ev.preventDefault();
            startRowDrag(ev, row, box, { sel: '.core-set-orow', idAttr: 'data-item', onCommit: (ids) => { const by = new Map(items.map((x) => [x.id, x])); commit(ids.map((x) => by.get(x)).filter(Boolean)); } });
          });
          grip.addEventListener('keydown', (ev) => {
            const d = ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : 0;
            if (!d) return;
            ev.preventDefault();
            const j = i + d; if (j < 0 || j >= items.length) return;
            items.splice(j, 0, items.splice(i, 1)[0]); commit(items);
            const again = box.querySelector('[data-item="' + it.id + '"] .core-grip'); if (again) again.focus();
          });
          return row;
        }));
      };
      draw();
      wrap.append(h('div', { class: 'core-set-ohead' }, h('button', { class: 'core-set-link', type: 'button', onclick: () => { settingsReset(id, key); draw(); } }, 'Reset to default order')), box);
      return setItem(setRow({ title: label, help: f.help, scope: count, control: toggle, link: true }), wrap);
    }
    const inp = h('input', { class: 'core-input', type: 'text', placeholder: f.placeholder || '', autocomplete: 'off' }); inp.value = cur == null ? '' : cur;
    inp.addEventListener('change', () => settingsSet(id, key, inp.value));
    return setItem(setRow({ title: label, help: f.help, control: inp, label: true }));
  }

  // Which pages an addon without modules runs on: one line that says so, and the pages (grouped, one switch row each) behind "Choose pages".
  const PAGE_GROUPS = [
    ['Home & waves', ['/game_dash.php', '/battle.php', '/active_wave.php', '/gates.php', '/stats.php', '/weekly.php', '/event_page.php', '/game_mail.php']],
    ['Character', ['/inventory.php', '/pets.php', '/power_crystals.php', '/collections.php', '/achievements.php', '/classes.php', '/secondary_classes.php', '/advanced_classes.php', '/shadow_army.php', '/shadow_army_live_battle.php', '/player.php']],
    ['Guild & dungeons', ['/guild_dash.php', '/guild_join_create.php', '/guild_dungeon.php', '/guild_dungeon_enter.php', '/guild_dungeon_location.php', '/guild_dungeon_instance.php', '/guild_dungeon_cube.php', '/world_map.php']],
    ['PvP & rewards', ['/pvp.php', '/colosseum.php', '/battle_pass.php', '/adventurers_guild.php']],
    ['Shops & crafting', ['/merchant.php', '/black_merchant.php', '/olympus.php', '/blacksmith.php', '/legendary_forge.php', '/legendary_decraft.php']],
  ];
  function pagePicker(id) {
    if (!pageList(id).length) return null;
    const title = h('div', { class: 'core-set-lab' });
    const help = h('div', { class: 'core-set-help' }, 'Changes apply from the next page load.');
    const toggle = h('button', { class: 'core-set-link', type: 'button', 'aria-expanded': 'false' }, 'Choose pages');
    const panel = h('div', { class: 'core-set-pg' });
    panel.hidden = true;
    toggle.addEventListener('click', () => { panel.hidden = !panel.hidden; toggle.textContent = panel.hidden ? 'Choose pages' : 'Hide pages'; toggle.setAttribute('aria-expanded', String(!panel.hidden)); });
    const setMany = (paths, on) => { paths.forEach((x) => pageSet(id, x, on)); draw(); };
    // Two labelled buttons: the one that would change nothing is dimmed, so there is never an "All" that really means "None".
    const allOn = h('button', { class: 'core-set-pgbtn', type: 'button' }, 'All on'), allOff = h('button', { class: 'core-set-pgbtn', type: 'button' }, 'All off');
    const groupsEl = h('div');
    panel.append(h('div', { class: 'core-set-pg-tools' }, allOn, allOff), groupsEl);
    const rows = new Map(), heads = [];   // built once and then only updated, so keyboard focus stays on the switch you just used
    let built = false;
    function build(list) {
      const by = new Map(list.map((p) => [normPath(p.path), p]));
      const groups = PAGE_GROUPS.map(([t, paths]) => [t, paths.map((x) => by.get(normPath(x))).filter(Boolean)]);
      const seen = new Set(groups.flatMap(([, ps]) => ps.map((p) => normPath(p.path))));
      const rest = list.filter((p) => !seen.has(normPath(p.path)));
      if (rest.length) groups.push(['Other', rest]);
      groups.filter(([, ps]) => ps.length).forEach(([t, ps]) => {
        const paths = ps.map((p) => p.path), n = h('span', { class: 'core-set-pgrp-n' }), act = h('button', { class: 'core-set-link', type: 'button' });
        act.addEventListener('click', () => setMany(paths, !paths.every((x) => rows.get(normPath(x)).cb.checked)));
        heads.push({ paths, n, act });
        const items = ps.map((p) => {
          const cb = switchBox(p.on), row = h('label', { class: 'core-set-prow core-set-click', title: p.path }, h('span', { class: 'core-set-prow-t' }, p.label), cb, h('span', { class: 'core-sw', 'aria-hidden': 'true' }));
          cb.addEventListener('change', () => { pageSet(id, p.path, cb.checked); draw(); });
          rows.set(normPath(p.path), { cb, row });
          return row;
        });
        groupsEl.append(h('div', { class: 'core-set-pgrp' }, h('div', { class: 'core-set-pgrp-h' }, h('span', {}, t), n, act), h('div', { class: 'core-set-plist' }, items)));
      });
      built = true;
    }
    function draw() {
      const list = pageList(id);
      if (!built) build(list);
      list.forEach((p) => { const r = rows.get(normPath(p.path)); if (r) { r.cb.checked = !!p.on; r.row.classList.toggle('off', !p.on); } });
      const onN = list.filter((p) => p.on).length;
      title.textContent = onN === list.length ? 'Runs on all ' + list.length + ' pages' : onN === 0 ? 'Does not run on any page' : 'Runs on ' + onN + ' of ' + list.length + ' pages';
      allOn.disabled = onN === list.length; allOff.disabled = onN === 0;
      heads.forEach((g) => {
        const on = g.paths.filter((x) => rows.get(normPath(x)).cb.checked).length, all = on === g.paths.length;
        g.n.textContent = on + ' of ' + g.paths.length + ' on';
        g.act.textContent = all ? 'Turn all off' : 'Turn all on';
      });
    }
    allOn.addEventListener('click', () => setMany(pageList(id).map((p) => p.path), true));
    allOff.addEventListener('click', () => setMany(pageList(id).map((p) => p.path), false));
    draw();
    return setItem(h('div', { class: 'core-set-row has-ctl has-link' }, h('div', { class: 'core-set-main' }, title, help), h('div', { class: 'core-set-ctl' }, toggle)), panel);
  }
  function renderOptions(id, el) {
    const sc = schemaOf(id), fields = (sc && sc.fields) || [], mods = (sc && sc.modules) || [];
    const kids = [];
    const shown = (f) => !f.hidden && f.type !== 'json';
    const loose = fields.filter((f) => shown(f) && (!f.module || !mods.some((m) => m.id === f.module)));
    // loose options: one surface, split wherever the addon puts a heading
    let run = [];
    const flush = () => { if (run.length) kids.push(h('div', { class: 'core-set-group' }, run)); run = []; };
    loose.forEach((f) => { if (f.type === 'heading') { flush(); kids.push(optionField(id, f)); } else run.push(optionField(id, f)); });
    flush();
    if (!loose.length && !fields.some(shown) && !mods.length && !defs.has(id)) kids.push(h('p', { class: 'core-set-intro' }, 'This addon has not run in this browser yet. Its own options appear here after it has run once.'));
    if (mods.length) {
      const scopeOf = (m) => (m.pages == null || m.pages === '*' || [].concat(m.pages).includes('*')) ? '' : 'Only on ' + [].concat(m.pages).map((x) => PAGE_LABEL.get(x) || x).join(', ');
      kids.push(h('p', { class: 'core-set-intro' }, 'Switch a part off and it does not load. Changes apply from the next page load.'));
      kids.push(h('div', { class: 'core-set-group' }, mods.map((m) => {
        const cb = switchBox(moduleOn(id, m.id));
        const card = setItem();
        card.classList.toggle('off', !cb.checked);
        cb.addEventListener('change', () => { settingsSet(id, 'module:' + m.id, cb.checked); card.classList.toggle('off', !cb.checked); });
        card.append(setRow({ icon: m.icon, title: m.label || m.id, help: m.help, scope: scopeOf(m), input: cb }));
        const own = fields.filter((f) => shown(f) && f.module === m.id);
        if (own.length) card.append(h('div', { class: 'core-set-sub' }, own.map((f) => optionField(id, f))));
        return card;
      })));
    } else {
      const sec = pagePicker(id);
      if (sec) kids.push(h('div', { class: 'core-set-group' }, sec));
    }
    if (!kids.length) kids.push(h('p', { class: 'core-set-intro' }, 'Nothing to configure for this addon.'));
    el.replaceChildren(h('div', { class: 'core-set' }, kids));
  }
  let optModal = null;
  function openOptions(id) {
    if (!id) { float.open('addons'); return; }
    const sc = schemaOf(id), e = entries().find((x) => x.id === id);
    if (!sc && !e) { ui.toast('No addon called "' + id + '"', false); return; }
    optModal = optModal || ui.modal({ id: 'core-options', width: 680 });
    optModal.setTitle(((sc && sc.icon) || (e && e.icon) || '⚙️') + ' ' + ((sc && sc.title) || (e && e.name) || id));
    const body = h('div'); optModal.setBody(body); renderOptions(id, body);
    // Reset is a quiet text button with a second click to confirm; Done is the one primary action.
    let armed = 0;
    const disarm = (b) => { armed = 0; if (b) { b.textContent = 'Reset options'; b.classList.remove('armed'); } };
    optModal.setActions([
      { label: 'Reset options', kind: 'soft', onClick: () => {
        const b = optModal.foot.querySelector('.core-set-reset');
        if (!armed) { armed = setTimeout(() => disarm(b), 4000); if (b) { b.textContent = 'Click again to reset'; b.classList.add('armed'); } return; }
        clearTimeout(armed); disarm(b); settingsReset(id, undefined, true); renderOptions(id, body); ui.toast('Options reset', true);
      } },
      { spacer: true },
      { label: 'Done', kind: 'success', close: true },
    ]);
    const rb = optModal.foot.querySelector('.core-btn-soft'); if (rb) { rb.classList.add('core-set-reset'); rb.classList.remove('core-btn-soft'); }
    optModal.open();
  }

  const settingsApi = { module: moduleAllowed, modules: moduleList, define: settingsDefine, get: settingsGet, set: settingsSet, reset: settingsReset, list: settingsList, onChange: settingsOnChange, open: openOptions };
  const pageRulesApi = { allowed: pageAllowed, declared: declaredPages, list: pageList, set: pageSet, reset: pageReset, directory: () => PAGE_DIR.map((x) => ({ path: x[0], label: x[1] })) };

  /* ------------------------------------------------------------ export --- */
  const Core = {
    __isCore: true, apiLevel: API, version: '3.23.4', debug: false, tabId: TAB,
    esc, sleep, debounce, fmt, int, compact, parseNum, parseJson,
    on, off, once, emit,
    state, store, storage, player, realm, runners,
    net, pages, dom, cookies, ui, me, clock, csrf, lock, keepAlive, tab, potions, auth,
    model: coord.model, tx: coord.tx,
    module: module_, use, get, status,
    caps, has, cap, call, when,
    float, settings: settingsApi, pageRules: pageRulesApi, addons: { list: entries, add: addCustom, remove: removeCustom, enable: setEnabled, status: rt, reload: startOne },
  };
  root.Core = Core;
  dlog('core ready', Core.version);

  startAddons();
})(window);
