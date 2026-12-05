// ==UserScript==
// @name         Core (addon loader)
// @namespace    https://example.local/
// @version      4.2.0
// @description  Tiny bootstrap: loads Core from GitHub and keeps it up to date by itself, like the addons.
// @match        https://demonicscans.org/*
// @run-at       document-start
// @connect      demonicscans.org
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @updateURL    https://raw.githubusercontent.com/WerewuIf/UI-Core/main/core.user.js
// @downloadURL  https://raw.githubusercontent.com/WerewuIf/UI-Core/main/core.user.js
// ==/UserScript==

/* =============================================================================
 * Core bootstrap. You install THIS once; you should rarely need to touch it again.
 *
 * It does one job: run core.js (the real Core) and keep it current.
 *   - A saved copy of core.js starts instantly on every page; the page never waits on GitHub.
 *   - On every load it re-checks core.js in the background. If it changed, the new copy is saved and a
 *     toast says "Core updated - click here to reload". The next load runs it. (Same as addons.)
 *   - A new core.js that doesn't even parse is never saved. One that parses but crashes on start is
 *     set aside and the last copy that started fine keeps running.
 *   - First ever load (nothing saved yet) has to fetch core.js once before anything appears.
 *
 * 4.1: several accounts at once. The grants above exist for ONE reason: a "runner" tab (a tab opened with ?core_profile=<pid>, see
 * GOALS.md) plays another account through its own cookie jar, and only Tampermonkey can make a request that carries cookies of our choosing.
 *   - Core itself still runs in the PAGE (this whole file's logic is injected as a <script>, so it sees page globals exactly as it did with
 *     @grant none). Only a tiny responder stays in Tampermonkey's sandbox: it answers requests that arrive on a private BroadcastChannel
 *     (its name is a random token known to this tab only; a BroadcastChannel survives document.open(), unlike window listeners), for the
 *     game's own origin only, always with anonymous:true (the browser's real cookies are never attached).
 *   - Without the grants (or if the page blocks inline scripts) this file behaves exactly like 4.0: no bridge, no runners.
 *   - In a runner tab runner-boot.js (next to core.js) runs BEFORE core.js: it signs that account in and writes its page into the tab.
 *
 * 4.1.5: a runner that fails to start tells the user's own tab (Core's 'core-runners' status channel) that it failed and why, so the Accounts row says "Runner failed to start" at once and a click on the
 *        account shows the failure page instead of "Opening... a first start can take a minute" for up to 90 s. The failure page also wraps its (long) text inside the window. Update this script in Tampermonkey for it.
 * 4.2.0: runners are for Tampermonkey (tested: 5.5.1). The bridge sends ONE kind of request: anonymous, with the runner's jar as a Cookie header (lab 2.1.2: this keeps the runner apart from the
 *        browser's own session). The `fetch:false` (XHR mode) switch of 4.1.4 and the duplicate `cookie` option of 4.1.3 are gone. Violentmonkey 2.50 leaks the browser's session into such a request
 *        (a runner would end up as the user's OWN account), so under Violentmonkey the bridge is not created and a runner says so instead of "Your security token expired". Update this script in Tampermonkey.
 * 4.1.2: refuses to start in a document that is not http(s) (about:blank, srcdoc, blob:) and in a runner frame without core_profile (core.js refuses too, so an older
 * loader is covered as well).
 *
 * Keep core.js and this file at the repo ROOT, next to addons.json. This file only needs a new @version
 * (and a Tampermonkey update) if CORE_URL or this bootstrap logic itself changes.
 * ========================================================================== */
(function (sandbox) {
  'use strict';

  // Everything below up to "end of page side" runs in the PAGE (see the note above), or right here when there is no bridge.
  function pageSide(root, bridgeToken, manager) {
  // Not in a document that is not a real page (about:blank, srcdoc, blob:), and not in a runner frame (id core-runner-<pid>) that was not asked to be a runner (no
  // core_profile in its address): there it would run as the user's OWN account inside a frame meant for another, and the real runner start would never happen.
  try {
    const proto = root.location && root.location.protocol, fe = root.frameElement;
    if ((proto !== 'http:' && proto !== 'https:') || (fe && /^core-runner-/.test(String(fe.id || '')) && !new URLSearchParams(root.location.search).get('core_profile'))) return;
  } catch (_) { /* a frame we cannot look at is not ours */ }
  // ONE loader per page, whichever JavaScript world it runs in. window globals are NOT shared between Tampermonkey's sandbox and the page (Chrome:
  // unsafeWindow cannot see what the injected script set), but the DOM is: a marker on <html> is how a second copy sees the first. Without it the
  // sandbox ran a second Core next to the page's own (two docks, every addon twice).
  try {
    const de = root.document && root.document.documentElement;
    if (de) { if (de.hasAttribute('data-core-loader')) return; de.setAttribute('data-core-loader', bridgeToken || 'direct'); }
  } catch (_) { /* no marker: the window.Core check in core.js still stops a second copy in the same world */ }
  if (root.__coreBoot) return;

  // The page's end of the Tampermonkey bridge: window.__coreGM(details) -> Promise<{ status, statusText, headers, body: ArrayBuffer, finalUrl }>
  function makeClient(token) {
    const ch = new root.BroadcastChannel('core-gm:' + token), waits = new Map();
    let n = 0;
    ch.onmessage = (e) => {
      const m = e.data; if (!m || m.t !== 'res') return;
      const w = waits.get(m.id); if (!w) return;
      waits.delete(m.id);
      if (m.ok) w.res(m.r); else w.rej(new Error(m.err || 'request failed'));
    };
    root.__coreGM = (d) => new Promise((res, rej) => {
      const id = ++n; waits.set(id, { res, rej });
      try { ch.postMessage({ t: 'req', id, d }); } catch (err) { waits.delete(id); rej(err); return; }
      setTimeout(() => { if (waits.delete(id)) rej(new Error('the request bridge did not answer in 60 s')); }, 60000);
    });
  }
  if (bridgeToken && root.BroadcastChannel) { try { makeClient(bridgeToken); } catch (_) { /* no bridge: single-account behaviour */ } }

  const CORE_URL = 'https://raw.githubusercontent.com/WerewuIf/UI-Core/refs/heads/main/addons/core.js';
  const K = 'coreboot:code', K_GOOD = 'coreboot:good', K_BAD = 'coreboot:bad';
  const warn = (...a) => console.warn('[Core boot]', ...a);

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

  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } },
  };

  async function fetchText(url, fresh) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await root.fetch(await pinned(url, fresh), { cache: 'no-cache', signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } finally { clearTimeout(timer); }
  }
  // false only when the text is definitely not valid JavaScript. (If the site's CSP blocks eval we can't
  // tell, so we assume it is fine.)
  function parses(code) {
    try { new Function(code); return true; } catch (err) { return !(err instanceof SyntaxError); }
  }
  function run(code, tag, srcUrl) {
    const body = code + '\n//# sourceURL=' + (srcUrl || CORE_URL) + (tag ? '#' + tag : '');
    let fn = null;
    try { fn = new Function(body); } catch (err) { if (err instanceof SyntaxError) throw err; /* CSP blocks eval -> inline fallback */ }
    if (fn) { fn(); return; }
    const s = document.createElement('script');
    s.textContent = '(function(){' + body + '\n})();';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  }

  // ---- runner tabs: runner-boot.js runs first (cached copy at once, refreshed in the background; the very first runner waits for the network once) ----
  const REALM = new URLSearchParams(root.location.search).get('core_profile') || '';
  const REALM_URL = CORE_URL.replace(/core\.js$/, 'runner-boot.js'), K_REALM = 'coreboot:realm';
  // A runner that failed to start has no Core, so it cannot report like one. It tells the other tabs on Core's own status channel ('core-runners', same message shape as
  // Core.runners.publish) that it FAILED and why: the Accounts row then says so at once, and a click on the account shows this page instead of waiting for a runner that will never report.
  function announceRealmFailure(msg) {
    try {
      const tab = 'failed-' + Math.random().toString(36).slice(2), key = 'core:runners:status:' + tab, bc = root.BroadcastChannel ? new root.BroadcastChannel('core-runners') : null;
      const m = { type: 'status', tab, pid: String(REALM), realm: true, frame: !!root.frameElement, at: 0, data: { core: { ready: false }, failed: String(msg).slice(0, 400) } };
      const send = () => { m.at = Date.now(); try { if (bc) bc.postMessage(m); } catch (_) { /* */ } try { root.localStorage.setItem(key, JSON.stringify(m)); } catch (_) { /* */ } };
      send(); setInterval(send, 10000);                                        // the other side forgets a status after 30 s
      root.addEventListener('pagehide', () => { try { if (bc) bc.postMessage({ type: 'bye', tab }); root.localStorage.removeItem(key); } catch (_) { /* */ } });
    } catch (_) { /* */ }
  }
  function showRealmError(msg) {
    warn('runner for ' + REALM + ' did not start:', msg);
    const put = () => { try { document.documentElement.innerHTML = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Runner failed</title></head><body style="font:15px/1.5 system-ui,sans-serif;background:#0e1118;color:#e0e4ff;padding:32px;margin:0;box-sizing:border-box"><h2 style="margin:0 0 12px">Runner for player ' + String(REALM).replace(/[^\w-]/g, '') + ' did not start</h2><p id="core-runner-why" style="max-width:760px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;margin:0 0 12px"></p><p style="opacity:.7;max-width:760px;margin:0">Nothing was changed in your own session. Fix the cause and reload this tab.</p></body>'; document.getElementById('core-runner-why').textContent = String(msg); } catch (_) { /* */ } };
    if (document.documentElement) put(); else document.addEventListener('DOMContentLoaded', put);
    announceRealmFailure(msg);
  }
  async function bootRealm() {
    if (typeof root.__coreGM !== 'function') throw new Error(manager === 'violentmonkey'
      ? 'Violentmonkey cannot keep a runner apart from your browser\'s own session (tested with 2.50: a runner would end up signed in as YOUR account, not the one it is for). Use Tampermonkey for runners and turn Violentmonkey off for this site.'
      : 'the request bridge is missing. This needs the 4.2 loader with Tampermonkey grants allowed (GM_xmlhttpRequest, @connect demonicscans.org), and a page that allows an inline script.');
    const rec = ls.get(K_REALM);
    let code = rec && rec.code;
    const refresh = fetchText(REALM_URL).then((t) => { if (!parses(t)) throw new Error('runner-boot.js does not parse'); if (!rec || rec.code !== t) ls.set(K_REALM, { code: t, ts: Date.now() }); return t; });
    if (!code) code = await refresh; else refresh.catch(() => { /* offline: the saved copy runs */ });
    run(code, 'realm', REALM_URL);
    if (!root.__coreRealm) throw new Error('runner-boot.js ran but did not set up the runner');
    return root.__coreRealm.boot();
  }
  const started = () => !!(root.Core && root.Core.__isCore);
  function start(code, tag) {
    try { run(code, tag); } catch (err) { warn('core.js failed to start' + (tag ? ' (' + tag + ')' : ''), err); }
    return started();
  }

  let running = null;      // the exact text that is executing right now
  let toasted = false;

  // Fetch the newest core.js; keep it for the NEXT load. Never touches what is running.
  async function check(fresh) {
    const text = await fetchText(CORE_URL, fresh);
    if (!parses(text)) { warn('the new core.js does not parse; keeping the old one'); return { changed: false, rejected: true }; }
    const bad = ls.get(K_BAD);
    if (bad && bad.code === text) return { changed: false, rejected: true };   // already known to crash on start
    const cur = ls.get(K);
    if (cur && cur.code === text) return { changed: false };
    ls.set(K, { code: text, ts: Date.now() });
    return { changed: true };
  }
  function pending() { const cur = ls.get(K); return !!(cur && cur.code && running != null && cur.code !== running); }
  function readyVersion() {
    const cur = ls.get(K), m = cur && cur.code && /version:\s*'([0-9][0-9.]*)'/.exec(cur.code);
    return m ? m[1] : '';
  }
  function toastOnce(tries) {
    if (toasted) return;
    if (root.Core && root.Core.ui && root.Core.ui.toast) {
      toasted = true;
      root.Core.ui.toast('Core updated — click here to reload', true, 12000, () => root.location.reload());
    } else if ((tries || 0) < 40) setTimeout(() => toastOnce((tries || 0) + 1), 500);
  }
  function revalidate() {
    check().then(() => { if (pending()) toastOnce(0); }).catch(() => { /* offline or GitHub down: keep what we have */ });
  }
  // A copy that is still alive a few seconds after start is remembered as the last good one.
  function rememberGood(code) {
    setTimeout(() => {
      if (!started()) return;
      const good = ls.get(K_GOOD);
      if (!good || good.code !== code) ls.set(K_GOOD, { code, ts: Date.now() });
    }, 4000);
  }

  root.__coreBoot = { version: '4.2.0', url: CORE_URL, check, pending, readyVersion };

  function startCore() {
  const saved = ls.get(K);
  if (saved && saved.code) {
    running = saved.code;
    let ok = start(saved.code);
    if (!ok) {
      // The newest copy crashed on start: set it aside and fall back to the last one that worked.
      const good = ls.get(K_GOOD);
      ls.set(K_BAD, { code: saved.code, ts: Date.now() });
      if (good && good.code && good.code !== saved.code) {
        ls.set(K, good);
        running = good.code;
        ok = start(good.code, 'last-good');
      }
    }
    if (ok) rememberGood(running);
    if (!REALM) revalidate();                 // a runner leaves update checks to the main tab (one check, one toast, one write)
  } else {
    // First ever load: nothing saved, so this is the one time we have to wait for the network.
    fetchText(CORE_URL).then((text) => {
      if (!parses(text)) throw new Error('core.js does not parse');
      ls.set(K, { code: text, ts: Date.now() });
      running = text;
      if (start(text)) rememberGood(text);
    }).catch((err) => warn('could not load core.js (will try again on the next page)', err));
  }
  }
  if (REALM) bootRealm().then(startCore, (err) => showRealmError((err && err.message) || err)); else startCore();
  }   // ---- end of page side ----

  // ---- Tampermonkey side ------------------------------------------------------------------------------------------------------------------
  const gmx = typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest
    : (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest.bind(GM) : null);
  try {                                                                       // the same refusal as at the top of pageSide, before any bridge is set up for a document that will not use it
    const proto = sandbox.location && sandbox.location.protocol, fe = sandbox.frameElement;
    if ((proto !== 'http:' && proto !== 'https:') || (fe && /^core-runner-/.test(String(fe.id || '')) && !new URLSearchParams(sandbox.location.search).get('core_profile'))) return;
  } catch (_) { /* */ }
  if (!gmx || !sandbox.BroadcastChannel) { pageSide(sandbox, null); return; }   // @grant none behaviour: exactly 4.0

  // Violentmonkey 2.50 does not keep an anonymous request apart from the browser's own cookies (lab 2.1.2), so no bridge is made there: Core runs in the page as usual, and a runner says why it cannot start.
  let handler = ''; try { handler = String((typeof GM_info !== 'undefined' && GM_info && GM_info.scriptHandler) || ''); } catch (_) { /* */ }
  const viaVM = /violentmonkey/i.test(handler);
  if (viaVM) console.warn('[Core boot] Violentmonkey cannot keep runners apart from your own session; extra accounts need Tampermonkey. Core runs without the runner bridge.');
  const token = viaVM ? null : Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2);
  const ch = viaVM ? null : new sandbox.BroadcastChannel('core-gm:' + token);
  const METHODS = /^(GET|POST|HEAD|PUT|PATCH|DELETE)$/;
  if (ch) ch.onmessage = (e) => {
    const m = e.data; if (!m || m.t !== 'req' || !m.d) return;
    const reply = (ok, r, err) => { try { ch.postMessage({ t: 'res', id: m.id, ok, r, err }); } catch (_) { /* */ } };
    let u, d = m.d;
    try { u = new URL(d.url, sandbox.location.href); } catch (_) { reply(false, null, 'bad url'); return; }
    if (u.origin !== sandbox.location.origin) { reply(false, null, 'the bridge only talks to ' + sandbox.location.origin); return; }
    const method = String(d.method || 'GET').toUpperCase();
    if (!METHODS.test(method)) { reply(false, null, 'method not allowed'); return; }
    // The runner's cookie jar travels as a Cookie header in an `anonymous` request (Tampermonkey 5.5.1, lab 2.1.2: the site kept a session under an id the script chose, and the
    // browser's own session did not leak in). Nothing else is passed along: no `cookie` option, no request-mode switch.
    try {
      gmx({
        method, url: u.href, headers: d.headers || {},
        data: d.body instanceof ArrayBuffer ? new Blob([d.body]) : d.body,
        anonymous: true,                                    // never the browser's own cookies: the page supplies the jar's Cookie header itself
        redirect: d.redirect === 'follow' ? 'follow' : 'manual',
        responseType: 'arraybuffer', timeout: 55000,
        onload: (r) => reply(true, { status: r.status, statusText: r.statusText || '', headers: r.responseHeaders || '', body: r.response, finalUrl: r.finalUrl || u.href }),
        onerror: () => reply(false, null, 'network error'), ontimeout: () => reply(false, null, 'timeout'), onabort: () => reply(false, null, 'aborted'),
      });
    } catch (err) { reply(false, null, String((err && err.message) || err)); }
  };

  const page = typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : sandbox;
  const inject = () => {
    const s = document.createElement('script');
    s.textContent = '(' + pageSide.toString() + ')(window, ' + JSON.stringify(token) + ', ' + JSON.stringify(viaVM ? 'violentmonkey' : '') + ');';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
    // Did the injected copy run? Ask the DOM (it left its token on <html>): `page.__coreBoot` is invisible from an isolated sandbox even when it ran.
    const ran = !!page.__coreBoot || (document.documentElement && document.documentElement.getAttribute('data-core-loader') === (token || 'direct'));
    if (!ran) { console.warn('[Core boot] the page did not run the injected loader (inline scripts blocked?); running without the request bridge'); pageSide(page, null); }
  };
  if (document.documentElement) inject();
  else { const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); inject(); } }); mo.observe(document, { childList: true }); }
})(window);
