/* runner-boot.js — RUNNER BOOT. Not an addon and not in addons.json: core.user.js fetches it (and caches it like core.js) ONLY in a tab opened as
 *     /robots.txt?core_profile=<pid>&core_path=/stats.php        (Core.runners.open(pid) builds that address)
 * and runs it BEFORE core.js. A runner is one real tab that plays ONE account while the browser's own session cookie belongs to another:
 *   1. every same-origin request of the tab goes through the loader's Tampermonkey bridge (window.__coreGM) with THIS account's own cookies
 *      (a cookie jar kept in localStorage as core:jar@<pid>, so a reload or a reopened runner keeps the session; sessionStorage is only the fallback);
 *   2. window.fetch, XMLHttpRequest and document.cookie are replaced by versions that read / write that jar;
 *   3. the page `core_path` is fetched THROUGH the jar (signing in first when the site shows the login form) and written into the tab, so the
 *      DOM Core and the addons read (.side-drawer, .gtb-inner, #stamina_span ...) is that account's page;
 *   4. same-origin links / forms / location changes are kept inside the runner (a native navigation would carry the OTHER account's cookie).
 * Core starts after boot() resolves (document.open() erases window event listeners, so nothing may be listening before the write).
 *
 * Bridge contract (window.__coreGM, made by the loader; the tests fake it):
 *   __coreGM({ method, url, headers:{}, body: string|ArrayBuffer|undefined, anonymous:true, redirect:'manual' })
 *     -> Promise<{ status, statusText, headers: 'name: value\r\n...' (raw string), body: ArrayBuffer, finalUrl }>
 * Nothing here knows about the game except the login form and #login-container.
 */
(function (root) {
  'use strict';
  if (root.__coreRealm) return;
  const loc = root.location;
  const Q = new URLSearchParams(loc.search);
  const PID = Q.get('core_profile');
  if (!PID) return;
  const ORIGIN = loc.origin;
  // opened as the stub: core_path says where to go. Reloaded / duplicated / back-navigated runner: the address is already the game page (core_profile kept), so that page is the start
  const START_PATH = Q.get('core_path') || (() => { if (loc.pathname === '/robots.txt') return '/stats.php'; const u = new URLSearchParams(loc.search); u.delete('core_profile'); const q = u.toString(); return loc.pathname + (q ? '?' + q : ''); })();
  const LOGIN_RE = /id\s*=\s*["']login-container["']/i;
  const warn = (...a) => console.warn('[realm ' + PID + ']', ...a);
  const nativeFetch = root.fetch ? root.fetch.bind(root) : null;
  const NativeXHR = root.XMLHttpRequest;
  const nativeOpen = root.open ? root.open.bind(root) : null;

  /* ------------------------------------------------------------------ cookie jar --- */
  // Set-Cookie text -> [{ name, value, httpOnly, expires (ms | null), remove }]. Accepts the shapes Tampermonkey has produced:
  //   "set-cookie: a=1; Path=/; HttpOnly"   one line per cookie
  //   "a=1; Path=/"                          later lines of a multi-cookie reply lost their key (Tampermonkey < 5.2.6197 / 5.3.x, issues #2068 #2320)
  //   "set-cookie: a=1; Path=/, b=2; Path=/" several cookies joined into one value (an Expires date has a comma too: only a comma followed by NAME= splits)
  function parseSetCookies(raw) {
    const out = [];
    const add = (text) => {
      const parts = String(text).split(';').map((x) => x.trim());
      const eq = parts[0].indexOf('=');
      if (eq <= 0) return;
      const c = { name: parts[0].slice(0, eq).trim(), value: parts[0].slice(eq + 1), httpOnly: false, expires: null, remove: false };
      for (const a of parts.slice(1)) {
        const k = a.split('=')[0].trim().toLowerCase(), v = a.slice(a.indexOf('=') + 1).trim();
        if (k === 'httponly') c.httpOnly = true;
        else if (k === 'max-age') { const n = parseInt(v, 10); if (!isNaN(n)) { c.expires = Date.now() + n * 1000; if (n <= 0) c.remove = true; } }
        else if (k === 'expires' && c.expires == null) { const t = Date.parse(v); if (!isNaN(t)) { c.expires = t; if (t <= Date.now()) c.remove = true; } }
      }
      out.push(c);
    };
    const joined = (v) => String(v).split(/,(?=\s*[^;,=\s]+=)/);
    for (const line of String(raw || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const ci = line.indexOf(':'), ei = line.indexOf('=');
      if (/^\s*set-cookie2?\s*:/i.test(line)) joined(line.slice(ci + 1)).forEach(add);
      else if (ei > 0 && (ci < 0 || ei < ci)) joined(line).forEach(add);       // a bare "name=value; ..." line (key lost)
    }
    return out;
  }
  // The jar lives in localStorage (core:jar@<pid>), not in the tab: a reopened or reloaded runner finds its session and does not sign in again (every extra
  // sign-in left one more session behind on the site). One runner per account at a time (the lock is per account), so nothing else writes the key.
  // sessionStorage is the fallback when localStorage is blocked, and is read once for a jar an older runner left there.
  function createJar(key) {
    let map = {};
    const disk = () => { try { return root.localStorage; } catch (_) { return root.sessionStorage; } };
    try { map = JSON.parse(disk().getItem(key) || root.sessionStorage.getItem(key) || '{}') || {}; } catch (_) { map = {}; }
    const save = () => { try { disk().setItem(key, JSON.stringify(map)); } catch (_) { /* */ } };
    const live = () => { const t = Date.now(); let ch = false; for (const k of Object.keys(map)) if (map[k].expires != null && map[k].expires <= t) { delete map[k]; ch = true; } if (ch) save(); return map; };
    const jar = {
      ingest(raw) { const l = parseSetCookies(raw); l.forEach((c) => { if (c.remove) delete map[c.name]; else map[c.name] = { value: c.value, httpOnly: c.httpOnly, expires: c.expires }; }); if (l.length) save(); return l.length; },
      header() { return Object.entries(live()).map(([k, c]) => k + '=' + c.value).join('; '); },
      names() { return Object.keys(live()); },
      get(n) { const c = live()[n]; return c ? c.value : null; },
      docGet() { return Object.entries(live()).filter(([, c]) => !c.httpOnly).map(([k, c]) => k + '=' + c.value).join('; '); },
      docSet(str) { jar.ingest('set-cookie: ' + str); },
      put(name, value) { map[name] = { value: String(value), httpOnly: true, expires: null }; save(); },       // a cookie the runner chose itself (see seedSession)
      clear() { map = {}; save(); },
    };
    return jar;
  }
  const jar = createJar('core:jar@' + PID);

  /* ------------------------------------------------------------------ request layer --- */
  const bridge = () => { if (typeof root.__coreGM !== 'function') throw new Error('the Tampermonkey request bridge is missing (install the 4.1+ loader and allow its @grant)'); return root.__coreGM; };
  // Which way the bridge asks Tampermonkey to make the request. An `anonymous` request may run through fetch, and fetch never shows a reply's Set-Cookie to a script: the
  // runner then reads the login page, gets no cookie, and every sign-in dies with "Your security token expired". `fetch: false` asks for XHR mode, which does show it. The
  // runner tests both on an empty jar (findCookieMode) and keeps the one that works (core:gmxhr, per browser, not per account). Either way the request stays anonymous.
  const gmXhr = {
    get on() { try { return root.localStorage.getItem('core:gmxhr') === '1'; } catch (_) { return false; } },
    set(v) { try { if (v) root.localStorage.setItem('core:gmxhr', '1'); else root.localStorage.removeItem('core:gmxhr'); } catch (_) { /* */ } },
  };
  const send = (req) => { if (gmXhr.on) req.fetch = false; return bridge()(req); };
  const REDIRECT = new Set([301, 302, 303, 307, 308]);
  function parseHeaders(raw) {
    const h = new Headers();
    for (const line of String(raw || '').split(/\r?\n/)) {
      const i = line.indexOf(':'); if (i <= 0) continue;
      const k = line.slice(0, i).trim();
      if (!k || /^set-cookie2?$/i.test(k) || /[^!#$%&'*+.^_`|~0-9A-Za-z-]/.test(k)) continue;
      try { h.append(k, line.slice(i + 1).trim()); } catch (_) { /* */ }
    }
    return h;
  }
  // The body as the bytes + content-type a real fetch would send (strings, URLSearchParams, FormData, Blob, ArrayBuffer alike).
  async function encodeBody(body) {
    if (body == null) return { data: undefined, type: null };
    if (typeof body === 'string') return { data: body, type: 'text/plain;charset=UTF-8' };
    const r = new Response(body);
    return { data: await r.arrayBuffer(), type: r.headers.get('content-type') };
  }
  async function jarFetch(input, init) {
    init = init || {};
    const isReq = typeof Request !== 'undefined' && input instanceof Request;
    let url;
    try { url = new URL(isReq ? input.url : String(input), loc.href); } catch (_) { return nativeFetch(input, init); }
    if (url.origin !== ORIGIN) return nativeFetch(input, init);               // GitHub, images, anything not the game: untouched
    let method = String(init.method || (isReq && input.method) || 'GET').toUpperCase();
    const headers = new Headers(isReq ? input.headers : undefined);
    if (init.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    let body = init.body !== undefined ? init.body : (isReq && method !== 'GET' && method !== 'HEAD' ? await input.clone().text() : undefined);
    const mode = init.redirect || (isReq && input.redirect) || 'follow';
    const creds = init.credentials || (isReq && input.credentials) || 'same-origin';
    const signal = init.signal || (isReq && input.signal);
    if (signal && signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    const hops = [];
    for (let hop = 0; hop < 12; hop++) {
      const enc = method === 'GET' || method === 'HEAD' ? { data: undefined, type: null } : await encodeBody(body);
      const h = {};
      headers.forEach((v, k) => { h[k] = v; });
      if (enc.type && !headers.has('content-type')) h['content-type'] = enc.type;
      if (!h.accept) h.accept = method === 'GET' ? 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8' : '*/*';
      if (!h['accept-language']) h['accept-language'] = ((root.navigator && root.navigator.languages && root.navigator.languages.length ? root.navigator.languages : [(root.navigator && root.navigator.language) || 'en-US']).join(',')).slice(0, 80);
      if (creds !== 'omit') { const c = jar.header(); if (c) h.cookie = c; }
      if (!h.referer) h.referer = loc.origin + loc.pathname + loc.search.replace(/[?&]core_profile=[^&]*/, '').replace(/^&/, '?');
      if (method !== 'GET' && method !== 'HEAD' && !h.origin) h.origin = ORIGIN;
      const job = send({ method, url: url.href, headers: h, body: enc.data, anonymous: true, redirect: 'manual' });
      const r = await (signal ? Promise.race([job, new Promise((_, rej) => signal.addEventListener('abort', () => rej(new DOMException('The operation was aborted.', 'AbortError')), { once: true }))]) : job);
      jar.ingest(r.headers);
      hops.push(url.href);
      const rh = parseHeaders(r.headers), loc2 = rh.get('location');
      if (REDIRECT.has(r.status) && loc2 && mode === 'follow') {
        url = new URL(loc2, url);
        if (url.origin !== ORIGIN) return nativeFetch(url.href);
        if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; headers.delete('content-type'); }
        continue;
      }
      const nullBody = [101, 204, 205, 304].includes(r.status) || method === 'HEAD';
      const res = new Response(nullBody ? null : r.body, { status: r.status >= 200 && r.status <= 599 ? r.status : 200, statusText: r.statusText || '', headers: rh });
      try { Object.defineProperty(res, 'coreSetCookie', { value: /^set-cookie2?:/im.test(String(r.headers || '')) || /(^|\n)set-cookie2?:/i.test(String(r.headers || '')) }); } catch (_) { /* */ }
      try { Object.defineProperty(res, 'url', { value: r.finalUrl || url.href }); Object.defineProperty(res, 'redirected', { value: hops.length > 1 }); } catch (_) { /* */ }
      return res;
    }
    throw new TypeError('Failed to fetch (too many redirects)');
  }

  /* XMLHttpRequest on top of jarFetch: what the game's own scripts (and jQuery) use. */
  class JarXHR extends EventTarget {
    constructor() {
      super();
      this.readyState = 0; this.status = 0; this.statusText = ''; this.response = null; this.responseText = ''; this.responseURL = '';
      this.responseType = ''; this.timeout = 0; this.withCredentials = false; this.upload = new EventTarget();
      this._h = {}; this._rh = new Headers(); this._ctl = null; this._done = false;
      ['readystatechange', 'load', 'loadend', 'error', 'abort', 'timeout', 'loadstart', 'progress'].forEach((t) => { this['on' + t] = null; });
    }
    _emit(type) { const ev = new Event(type); try { this.dispatchEvent(ev); } catch (_) { /* */ } const f = this['on' + type]; if (typeof f === 'function') { try { f.call(this, ev); } catch (e) { warn('xhr handler threw', e); } } }
    _state(n) { this.readyState = n; this._emit('readystatechange'); }
    open(method, url) { this._m = String(method).toUpperCase(); this._u = String(url); this._h = {}; this._done = false; this._state(1); }
    setRequestHeader(k, v) { this._h[k] = this._h[k] ? this._h[k] + ', ' + v : String(v); }
    overrideMimeType() { /* not needed */ }
    getResponseHeader(k) { return this._rh.get(k); }
    getAllResponseHeaders() { let s = ''; this._rh.forEach((v, k) => { s += k + ': ' + v + '\r\n'; }); return s; }
    abort() { if (this._ctl) this._ctl.abort(); if (!this._done) { this._done = true; this.status = 0; this._state(4); this._emit('abort'); this._emit('loadend'); } }
    send(body) {
      this._ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      this._emit('loadstart');
      let timer = null;
      if (this.timeout > 0) timer = setTimeout(() => { if (this._done) return; this._done = true; if (this._ctl) this._ctl.abort(); this.status = 0; this._state(4); this._emit('timeout'); this._emit('loadend'); }, this.timeout);
      jarFetch(this._u, { method: this._m, headers: this._h, body: body == null ? undefined : body, credentials: this.withCredentials ? 'include' : 'same-origin', signal: this._ctl && this._ctl.signal }).then(async (res) => {
        if (this._done) return;
        this.status = res.status; this.statusText = res.statusText; this.responseURL = res.url; this._rh = res.headers; this._state(2);
        const buf = await res.arrayBuffer();
        if (this._done) return;
        this._state(3);
        const text = new TextDecoder().decode(buf);
        this.responseText = this.responseType === '' || this.responseType === 'text' ? text : '';
        if (this.responseType === 'arraybuffer') this.response = buf;
        else if (this.responseType === 'blob') this.response = new Blob([buf], { type: res.headers.get('content-type') || '' });
        else if (this.responseType === 'json') { try { this.response = JSON.parse(text); } catch (_) { this.response = null; } }
        else this.response = text;
        this._done = true; if (timer) clearTimeout(timer);
        this._state(4); this._emit('load'); this._emit('loadend');
      }).catch((e) => {
        if (this._done) return; this._done = true; if (timer) clearTimeout(timer);
        this.status = 0; this._state(4);
        this._emit(e && e.name === 'AbortError' ? 'abort' : 'error'); this._emit('loadend');
      });
    }
  }
  ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE'].forEach((n, i) => { JarXHR[n] = i; JarXHR.prototype[n] = i; });

  function installShims() {
    if (nativeFetch) root.fetch = jarFetch;
    leash();
    if (NativeXHR) root.XMLHttpRequest = JarXHR;
    try { Object.defineProperty(document, 'cookie', { configurable: true, get: () => jar.docGet(), set: (v) => jar.docSet(String(v)) }); }
    catch (e) { warn('could not take over document.cookie', e); }
  }

  /* ------------------------------------------------------------------ sign-in --- */
  const isLoginPage = (html) => LOGIN_RE.test(html);
  // Credentials: the Account Switcher's saved account whose learned player id is this runner's, else a login saved for this realm.
  function credentials() {
    try {
      const d = JSON.parse(root.localStorage.getItem('core:accountSwitcher') || 'null');
      const a = d && (d.accounts || []).find((x) => String(x.pid) === String(PID));
      if (a && a.username && a.password) return { email: a.username, password: a.password, source: 'account-switcher' };
    } catch (_) { /* */ }
    try {
      const m = JSON.parse(root.localStorage.getItem('core:auth@' + PID) || 'null');
      if (m && m.email && m.password) return { email: m.email, password: m.password, source: 'saved' };
    } catch (_) { /* */ }
    return null;
  }
  // Same flow the Account Switcher uses: read the login form (csrf_token and all), fill it, post it where the form says. A reply that still has a
  // password field or #login-container is a failed login. The jar keeps whatever Set-Cookie the replies carried.
  // ONE attempt: { ok, source } or { why } (the site's own words for what it refused).
  async function loginAttempt(c) {
    let why = '';
    for (const u of ['/game_login.php', '/signin.php']) {
      let page; try { page = await jarFetch(u); } catch (_) { continue; }
      if (!page.ok) { why = why || ('HTTP ' + page.status + ' for ' + u); continue; }
      const doc = new DOMParser().parseFromString(await page.text(), 'text/html');
      const pw = doc.querySelector('input[type="password"], input[name="password"]');
      const form = pw && pw.closest('form'); if (!form) continue;
      const body = new URLSearchParams();
      form.querySelectorAll('input[name]').forEach((i) => { if (['checkbox', 'radio'].includes(i.type) && !i.checked) return; if (i.type !== 'submit' && i.type !== 'button') body.set(i.name, i.value); });
      const user = form.querySelector('input[name="email"], input[name="username"], input[type="email"]') || form.querySelector('input[type="text"]');
      body.set((user && user.name) || 'email', c.email); body.set(pw.name || 'password', c.password);
      const sub = form.querySelector('[type="submit"][name]'); body.set(sub ? sub.name : 'submit', (sub && sub.value) || 'Sign In');
      const postUrl = new URL(form.getAttribute('action') || u, loc.origin + u).href;
      const res = await jarFetch(postUrl, { method: 'POST', body, redirect: 'follow' });
      const text = await res.text();
      const d2 = new DOMParser().parseFromString(text, 'text/html');
      if (!d2.querySelector('input[type="password"]') && !isLoginPage(text)) return { ok: true, source: c.source };
      why = [...d2.querySelectorAll('.error, p.error, .alert, [role="alert"]')].map((e) => e.textContent.trim()).filter(Boolean).join(' ') || ('HTTP ' + res.status);
      // The site ANSWERED the post by sending the runner on (a redirect) and had no complaint, yet the next page is the login form again: the login was accepted and what it
      // gave the runner (its auth cookie, on that redirect) never arrived. Which request mode shows that cookie is something only the login itself can tell.
      let moved = false; try { moved = !!res.redirected || new URL(res.url).pathname !== new URL(postUrl).pathname; } catch (_) { /* */ }
      return { why, accepted: moved && /^HTTP \d+$/.test(why) };
    }
    return { why };
  }
  // The login form's token belongs to the session the page that carried it started, and the site keeps ONE: every fresh read of the form replaces it. So
  //   - there is only ever one sign-in in flight per runner (the boot and Core's own re-login used to run side by side and spoil each other's token), and
  //   - a reply that says the token expired is answered with a fresh read of the form and a second post; if that fails too, once more from an empty jar (a
  //     session the site no longer knows can pin an old token). Any other refusal (a wrong password) is tried ONCE: a login that cannot succeed is never repeated.
  const TOKEN_EXPIRED_RE = /security token|token (has )?expired|csrf|refresh the page/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // No cookie in either mode is what a manager that hides Set-Cookie looks like AND what a site that sets none before sign-in looks like (a token checked another way): from here the two
  // cannot be told apart, so the text says both and lists the facts (status, header NAMES per mode) that would separate them.
  const noCookieVerdict = (facts, tried) => 'the runner saw no Set-Cookie of the site, in fetch mode or in XHR mode' + (facts ? ' [' + facts + ']' : '') + (tried ? '; a PHPSESSID chosen by the runner was tried, in both request modes, and the sign-in did not hold' : '')
    + '. That is how a userscript manager that hides Set-Cookie from scripts looks, and also how a site that sets no cookie before sign-in looks: the runner cannot tell the two apart. If set-cookie is missing from the header lists, only a change of userscript manager (or its settings) can help in the first case'
  async function sessionVerdict() {
    try {
      jar.clear();
      await (await jarFetch('/game_login.php')).text();
      const first = jar.names().slice(), before = {}; first.forEach((n) => { before[n] = jar.get(n); });
      if (!first.length) return noCookieVerdict('', false);
      await (await jarFetch('/game_login.php')).text();
      const replaced = first.filter((n) => jar.get(n) !== before[n]);
      if (replaced.length) return 'the site did not recognise the saved cookie (' + replaced.join(', ') + ' was replaced on the next request): the userscript manager is not sending the runner\'s cookies';
      return 'the session cookie does come back to the site, so the token itself is being refused: a security check of the site, not the session';
    } catch (e) { return 'the cookie check could not run: ' + ((e && e.message) || e); }
  }
  // From an empty jar: does the login page's reply show a cookie? If not, try the other request mode; if neither does, leave the mode as it was and say what each mode
  // returned (status and the NAMES of the headers: a Set-Cookie that is missing from that list is hidden or never sent). { ok } or { ok: false, text }.
  async function readsSetCookie() { jar.clear(); await (await jarFetch('/game_login.php')).text(); return jar.names().length > 0; }
  async function rawLoginPage(xhr) {
    const req = { method: 'GET', url: ORIGIN + '/game_login.php', headers: { accept: 'text/html' }, anonymous: true, redirect: 'manual' };
    if (xhr) req.fetch = false;
    try {
      const r = await bridge()(req);
      const names = [...new Set(String(r.headers || '').split(/\r?\n/).map((l) => (/^([^\s:;=]+)\s*:/.exec(l) || [])[1]).filter(Boolean).map((x) => x.toLowerCase()))];
      return (xhr ? 'XHR mode' : 'fetch mode') + ': HTTP ' + r.status + ', headers: ' + (names.join(', ') || 'none');
    } catch (e) { return (xhr ? 'XHR mode' : 'fetch mode') + ': ' + ((e && e.message) || e); }
  }
  async function findCookieMode() {
    const was = gmXhr.on;
    try {
      if (await readsSetCookie()) return { ok: true };
      gmXhr.set(!was);
      if (await readsSetCookie()) { warn('Set-Cookie is only visible in ' + (!was ? 'XHR' : 'fetch') + ' mode: using that'); return { ok: true }; }
    } catch (e) { warn('looking for a request mode that shows Set-Cookie failed', e); }
    gmXhr.set(was); jar.clear();
    return { ok: false, text: (await rawLoginPage(false)) + ' | ' + (await rawLoginPage(true)) };
  }
  // Neither mode shows the site's Set-Cookie to the script. A PHP site adopts a session id the CLIENT sends when it does not know it (session.use_strict_mode off), so the
  // runner chooses its own PHPSESSID and sends it with every request: the session then exists without the runner ever reading a Set-Cookie. If the site is strict, or keeps the login
  // in another cookie, this changes nothing and the sign-in fails as before (the failure page says so).
  let seeded = false;
  function seedSession() {
    const a = new Uint8Array(16); try { root.crypto.getRandomValues(a); } catch (_) { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); }
    jar.clear(); jar.put('PHPSESSID', Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')); seeded = true;
  }
  let loginJob = null;
  async function loginFlow() {
    const c = credentials();
    if (!c) throw new Error('no saved login for player ' + PID + ': save it in the Account Switcher and tick "I\'m signed in as this account" once (that teaches Core the player id)');
    let why = '', facts = '', blind = false;
    if (!jar.names().length) { const f = await findCookieMode(); if (!f.ok) { facts = f.text; blind = true; seedSession(); } }
    const rounds = async () => {
      let last = { why: '' };
      for (let n = 0; n < 3; n++) {
        if (n === 1) await sleep(300);
        if (n === 2) { jar.clear(); if (seeded) seedSession(); }
        last = await loginAttempt(c);
        if (last.ok || !TOKEN_EXPIRED_RE.test(last.why)) return last;
        warn('sign-in said: ' + last.why + (n < 2 ? ' (reading the form again)' : ''));
      }
      return last;
    };
    let r = await rounds();
    if (r.ok) return r.source;
    // The login PAGE showed no cookie in either mode, so the mode could not be learned from it (a site that keeps its token in the form sets nothing there). The login itself can still
    // set a cookie that ONE mode shows. The site accepted the login and the runner is still signed out: try once in the other mode and keep the one that works. Never after a refusal.
    if (blind && r.accepted) {
      const was = gmXhr.on; gmXhr.set(!was); jar.clear(); seedSession();
      const r2 = await rounds();
      if (r2.ok) { warn('the sign-in only works in ' + (!was ? 'XHR' : 'fetch') + ' mode: using that'); return r2.source; }
      gmXhr.set(was); r = r2;
    }
    why = r.why;
    // A token that is refused again and again is not a stale token: say what the session does. Two reads of the login page from an empty jar: is a cookie received at
    // all, and does the site recognise it on the next request (a site that gets a cookie back keeps the session; one that gets none starts a new one each time)?
    let diag = '';
    // a runner with a session id of its own whose login "worked" but left it signed out (the auth cookie is hidden too) gets a bare "HTTP 200": say why as well
    if (TOKEN_EXPIRED_RE.test(why) || (seeded && (!why || /^HTTP \d+$/.test(why)))) diag = ' (' + (seeded ? noCookieVerdict(facts, true) : await sessionVerdict()) + ')';
    throw new Error('sign-in failed: ' + (why || 'no login form found') + diag);
  }
  function login() {
    if (!loginJob) { const job = loginFlow(); const done = () => { if (loginJob === job) loginJob = null; }; job.then(done, done); loginJob = job; }
    return loginJob;
  }

  /* ------------------------------------------------------------------ navigation guard --- */
  const stub = (path) => ORIGIN + '/robots.txt?core_profile=' + encodeURIComponent(PID) + '&core_path=' + encodeURIComponent(path);
  const gameLink = (href) => { try { const u = new URL(href, loc.href); return u.origin === ORIGIN ? u : null; } catch (_) { return null; } };
  const toast = (m) => { try { if (root.Core && root.Core.ui && root.Core.ui.toast) root.Core.ui.toast(m, false, 4000); else console.info('[realm ' + PID + '] ' + m); } catch (_) { /* */ } };
  // A native navigation to a game page would carry the OTHER account's cookie, so same-origin navigation is turned into "boot this runner again
  // on that path". POST forms are sent through the jar first, so their effect lands on the right account.
  // A form sent to the game: GET = boot this runner on the result address, POST = through the jar first. Returns false for a form that is not the game's.
  function formGo(f, submitter) {
    const u = gameLink(f.getAttribute('action') || loc.href); if (!u) return false;
    const method = String((f.getAttribute('method') || 'GET')).toUpperCase();
    (async () => {
      try {
        let fd; try { fd = submitter ? new FormData(f, submitter) : new FormData(f); } catch (_) { fd = new FormData(f); }
        if (method === 'GET') { const q = new URLSearchParams(fd); loc.assign(stub(u.pathname + (q.toString() ? '?' + q : ''))); return; }
        const multi = /multipart/i.test(f.getAttribute('enctype') || '') || !!f.querySelector('input[type="file"]');
        const res = await jarFetch(u.href, { method, body: multi ? fd : new URLSearchParams(fd) });
        const to = gameLink(res.url) || u; loc.assign(stub(to.pathname + to.search));
      } catch (err) { toast('Runner: could not send the form (' + ((err && err.message) || err) + ')'); }
    })();
    return true;
  }
  function guard() {
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.button > 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const u = gameLink(a.getAttribute('href'));
      if (!u || a.hasAttribute('download')) return;
      const here = new URL(loc.href);
      if (u.pathname === here.pathname && u.search.replace(/[?&]core_profile=[^&]*/, '') === here.search.replace(/[?&]core_profile=[^&]*/, '') && u.hash) return;   // a #hash jump inside the page
      e.preventDefault();
      const dest = stub(u.pathname + u.search), tg = a.getAttribute('target');
      if (tg && !/^_(self|top|parent)$/.test(tg) && nativeOpen) nativeOpen(dest, tg); else loc.assign(dest);     // target=_blank opens ANOTHER runner tab for this account
    }, true);
    document.addEventListener('submit', (e) => { const f = e.target; if (f && f.getAttribute && formGo(f, e.submitter)) e.preventDefault(); }, true);
    if (root.navigation && root.navigation.addEventListener) {                   // Chromium: also catch location.href = '/battle.php' and friends
      root.navigation.addEventListener('navigate', (e) => {
        const u = gameLink(e.destination.url);
        if (e.navigationType === 'reload' && u && u.searchParams.get('core_profile') === PID) {      // F5 / location.reload(): the browser would request THIS real game address with the OTHER account's cookie; reload the harmless stub instead
          const q = new URLSearchParams(loc.search); q.delete('core_profile'); const qs = q.toString();
          if (e.cancelable) e.preventDefault(); else if (e.canIntercept) e.intercept({ handler: () => {} });
          loc.assign(stub(loc.pathname + (qs ? '?' + qs : '') + loc.hash)); return;
        }
        if (!u || !e.cancelable || e.hashChange || e.downloadRequest != null && e.downloadRequest !== '') return;
        if (u.searchParams.get('core_profile') === PID || u.pathname === '/robots.txt') return;     // our own boot
        e.preventDefault(); loc.assign(stub(u.pathname + u.search));
      });
    }
    if (nativeOpen) root.open = function (url, ...rest) { const u = url ? gameLink(url) : null; return nativeOpen(u ? stub(u.pathname + u.search) : url, ...rest); };
  }

  /* ------------------------------------------------------------------ native leaks --- */
  // Whatever the BROWSER itself requests from the game's origin carries the user's cookie (the other account's), not this runner's. fetch, XHR, link
  // clicks and form posts are covered above; this section covers the passive loads and the APIs that are not fetch:
  //   1. the page is rewritten BEFORE it is written, so nothing is requested natively while it is parsed: images / poster / src become `data-core-*`
  //      and are loaded through the jar; <script src> and <link rel=stylesheet> are fetched through the jar and inlined; CSS url() / @import too;
  //      iframes, embeds, <object>, <video src>, <audio src> and ping= are removed (listed in __coreRealm.blocked);
  //   2. after the write the setters and attributes that start a load (img.src, script.src, link.href, iframe.src, setAttribute, innerHTML,
  //      insertAdjacentHTML), form.submit(), navigator.sendBeacon, EventSource and WebSocket are wrapped the same way;
  //   3. what cannot go through the jar (a WebSocket, an iframe, a media stream, a module import) is refused and listed in __coreRealm.blocked.
  // Not covered (page code, not markup): CSS written at runtime, Worker / SharedWorker / import() of a game URL, service workers, <meta refresh>,
  // Link: headers, the tab's own /favicon.ico request, and a browser reload of the runner tab (the browser asks the real path with its own cookie).
  const blocked = [];
  const block = (what, url) => { blocked.push({ what, url: String(url) }); warn('refused a native ' + what + ' to ' + url + ' (the browser would send another account\'s cookie)'); };
  const own = (v, base) => { const s = v == null ? '' : String(v).trim(); if (!s || /^(data|blob|about|javascript|mailto|tel):/i.test(s)) return null; try { const u = new URL(s, base || loc.href); return u.origin === ORIGIN ? u : null; } catch (_) { return null; } };
  const jobs = []; let running = 0;
  const pump = () => { while (running < 6 && jobs.length) { const j = jobs.shift(); running++; j().then(() => { running--; pump(); }); } };
  const pool = (fn) => new Promise((res, rej) => { jobs.push(() => fn().then(res, rej)); pump(); });       // at most 6 loads at a time, like a browser
  const toDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
  /* Static game files (scripts, stylesheets, images) are the same for every account, but a request sent through Tampermonkey has no browser HTTP cache, so every
     runner re-downloaded all of them on every page it opened. They are kept in the Cache API (shared by all tabs of the site, outside the 5 MB storage quota)
     and used the way a browser would: fresh while max-age says so (capped at 1 h), otherwise asked again with If-None-Match / If-Modified-Since (a 304 has no body).
     Never stored: errors, no-store / private, Vary: Cookie, anything that set a cookie, no validator and no max-age, bigger than 2 MB. Pages and XHR never use it. */
  const AC_NAME = 'core-assets', AC_MAX = 400, AC_BIG = 2 * 1024 * 1024, AC_CAP = 3600;
  let acP = null;
  const ac = () => acP || (acP = (root.caches && root.caches.open ? root.caches.open(AC_NAME).catch(() => null) : Promise.resolve(null)));
  function acFresh(h) {
    const cc = String(h.get('cache-control') || '').toLowerCase(), m = /(?:^|[,\s])max-age\s*=\s*(\d+)/.exec(cc);
    if (m) return Math.min(Number(m[1]), AC_CAP) * 1000;
    const ex = Date.parse(h.get('expires') || ''), dt = Date.parse(h.get('date') || '') || Date.now();
    return Number.isFinite(ex) ? Math.max(0, Math.min(ex - dt, AC_CAP * 1000)) : 0;
  }
  function acStorable(res) {
    if (res.status !== 200 || res.coreSetCookie) return false;
    const cc = String(res.headers.get('cache-control') || '').toLowerCase(), vary = String(res.headers.get('vary') || '').toLowerCase();
    if (/\b(no-store|private)\b/.test(cc) || /\bcookie\b|\*/.test(vary)) return false;
    return !!(res.headers.get('etag') || res.headers.get('last-modified') || acFresh(res.headers) > 0);
  }
  async function acPut(cache, key, res, freshMs) {
    try {
      const blob = await res.clone().blob(); if (blob.size > AC_BIG) return;
      const h = new Headers(); ['content-type', 'etag', 'last-modified', 'cache-control', 'expires', 'date'].forEach((k) => { if (res.headers.get(k)) h.set(k, res.headers.get(k)); });
      h.set('x-core-fresh', String(Date.now() + freshMs));
      await cache.put(key, new Response(blob, { status: 200, headers: h }));
      if (Math.random() < 0.05) { const ks = await cache.keys(); for (let i = 0; i < ks.length - Math.floor(AC_MAX * 0.8) && ks.length > AC_MAX; i++) await cache.delete(ks[i]); }
    } catch (_) { /* a full or blocked cache only means the next load is a normal one */ }
  }
  async function fetchAsset(u) {
    const cache = await ac(); if (!cache) return jarFetch(u.href);
    const key = ORIGIN + u.pathname + u.search; let hit = null;
    try { hit = await cache.match(key); } catch (_) { /* */ }
    if (hit && Number(hit.headers.get('x-core-fresh') || 0) > Date.now()) return hit;
    const cond = {};
    if (hit && hit.headers.get('etag')) cond['if-none-match'] = hit.headers.get('etag');
    if (hit && hit.headers.get('last-modified')) cond['if-modified-since'] = hit.headers.get('last-modified');
    const res = await jarFetch(u.href, hit && Object.keys(cond).length ? { headers: cond } : undefined);
    if (hit && res.status === 304) { const f = acFresh(res.headers); if (f > 0) acPut(cache, key, hit, f); return hit; }
    if (acStorable(res)) acPut(cache, key, res, acFresh(res.headers)); else if (hit) cache.delete(key).catch(() => {});
    return res;
  }
  const memo = new Map();
  // kind: 'text' (script / css source) · 'data' (a data: URL, for CSS) · 'blob' (a blob: URL, for <img>)
  const load = (u, kind) => {
    const k = kind + ' ' + u.pathname + u.search;
    if (!memo.has(k)) {
      const p = pool(async () => { const r = await fetchAsset(u); if (!r.ok) throw new Error('HTTP ' + r.status); return kind === 'text' ? r.text() : kind === 'data' ? toDataUrl(await r.blob()) : URL.createObjectURL(await r.blob()); });
      p.catch(() => memo.delete(k)); memo.set(k, p);
    }
    return memo.get(k);
  };

  // CSS text with every game url() turned into a data: URL (fetched through the jar) and every game @import inlined.
  const URL_RE = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
  const IMPORT_RE = /@import\s+(?:url\(\s*(['"]?)([^'")]*)\1\s*\)|(['"])([^'"]*)\3)\s*([^;]*);/gi;
  async function cssInline(text, base, depth) {
    depth = depth || 0; let out = String(text);
    for (const m of [...out.matchAll(IMPORT_RE)]) {
      const u = own(m[2] || m[4], base); if (!u) continue;
      let rep = '/* @import refused */';
      if (depth < 3) { try { rep = await cssInline(await load(u, 'text'), u.href, depth + 1); } catch (_) { block('@import', u.href); } } else block('@import (too deep)', u.href);
      out = out.replace(m[0], () => rep);
    }
    const seen = new Map();
    for (const m of out.matchAll(URL_RE)) { const u = own(m[2], base); if (u && !seen.has(u.href)) seen.set(u.href, load(u, 'data').catch(() => { block('css url()', u.href); return 'data:,'; })); }
    const keys = [...seen.keys()], vals = await Promise.all([...seen.values()]), map = new Map(keys.map((k, i) => [k, vals[i]]));
    return out.replace(URL_RE, (all, q, v) => { const u = own(v, base); return u && map.has(u.href) ? 'url("' + map.get(u.href) + '")' : all; });
  }
  const firstCandidate = (srcset) => String(srcset || '').split(',')[0].trim().split(/\s+/)[0];

  // The page text, rewritten (see 1.). `base` is the address the page will have, so relative URLs resolve as they will.
  async function sanitizePage(html, base) {
    const doc = new DOMParser().parseFromString(html, 'text/html'), tasks = [];
    const walk = (R) => {
    const stash = (el, attr, from) => { const u = own(from != null ? from : el.getAttribute(attr), base); if (!u) return false; el.setAttribute('data-core-' + attr, u.href); return true; };
    R.querySelectorAll('a[ping]').forEach((a) => a.removeAttribute('ping'));
    R.querySelectorAll('img[src], input[type="image"][src]').forEach((el) => { if (stash(el, 'src')) el.removeAttribute('src'); });
    R.querySelectorAll('img[srcset], source[srcset]').forEach((el) => {
      const first = firstCandidate(el.getAttribute('srcset'));
      if (el.tagName === 'IMG') { if (!el.hasAttribute('data-core-src') && stash(el, 'src', first)) el.removeAttribute('src'); el.removeAttribute('srcset'); el.removeAttribute('sizes'); }
      else if (own(first, base)) el.removeAttribute('srcset');        // <picture>: the <img> inside carries the load
    });
    R.querySelectorAll('video[poster]').forEach((el) => { if (stash(el, 'poster')) el.removeAttribute('poster'); });
    R.querySelectorAll('iframe[src], frame[src], embed[src], video[src], audio[src], source[src], object[data]').forEach((el) => {
      const a = el.hasAttribute('data') ? 'data' : 'src', u = own(el.getAttribute(a), base);
      if (u) { block(el.tagName.toLowerCase(), u.href); el.removeAttribute(a); }
    });
    R.querySelectorAll('script[src]').forEach((s) => tasks.push((async () => {
      const u = own(s.getAttribute('src'), base); if (!u) return;
      try {
        const txt = await load(u, 'text');
        if (s.getAttribute('type') === 'module' && /^\s*(import|export)\b|[\r\n;]\s*import\s*[\w{*'"]/.test(txt)) block('module import inside ' + u.pathname, u.href);
        s.textContent = txt.replace(/<\/(script)/gi, '<\\/$1'); ['src', 'integrity', 'crossorigin'].forEach((a) => s.removeAttribute(a));
      } catch (_) { block('script', u.href); s.remove(); }
    })()));
    R.querySelectorAll('link[href]').forEach((l) => {
      const u = own(l.getAttribute('href'), base); if (!u) return;
      if (!/\bstylesheet\b/i.test(l.getAttribute('rel') || '')) { l.remove(); return; }          // icon, preload, prefetch, manifest ...: nothing to load
      tasks.push((async () => {
        try { const st = doc.createElement('style'); if (l.getAttribute('media')) st.setAttribute('media', l.getAttribute('media')); st.textContent = await cssInline(await load(u, 'text'), u.href); l.replaceWith(st); }
        catch (_) { block('stylesheet', u.href); l.remove(); }
      })());
    });
    R.querySelectorAll('style').forEach((st) => tasks.push(cssInline(st.textContent, base).then((c) => { st.textContent = c; })));
    R.querySelectorAll('[style*="url("]').forEach((el) => tasks.push(cssInline(el.getAttribute('style'), base).then((c) => el.setAttribute('style', c))));
    R.querySelectorAll('template').forEach((t) => walk(t.content));        // markup a script clones later is loaded by the browser too
    };
    walk(doc);
    await Promise.all(tasks);
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  // ---- after the write: the runtime paths -------------------------------------------------------------------------------------------------
  const nat = {};
  const pd = (proto, prop) => { try { return Object.getOwnPropertyDescriptor(proto, prop); } catch (_) { return null; } };
  const fill = (el, attr, u) => {                 // an image-like load through the jar: data-core-<attr> names the target, the attribute gets a blob: URL
    nat.set.call(el, 'data-core-' + attr, u.href);
    load(u, 'blob').then((b) => { if (nat.get.call(el, 'data-core-' + attr) === u.href) nat.set.call(el, attr, b); },
      () => { block('image', u.href); try { el.dispatchEvent(new Event('error')); } catch (_) { /* */ } });
  };
  const runScript = (el) => {                     // a dynamically added <script src>: fetched through the jar and run as an inline copy
    if (el.__coreRan) return; el.__coreRan = true;
    const u = own(nat.get.call(el, 'data-core-src')); if (!u) return;
    load(u, 'text').then((txt) => {
      const c = document.createElement('script');
      for (const a of el.attributes) if (!/^(src|data-core-src|integrity|crossorigin)$/i.test(a.name)) nat.set.call(c, a.name, a.value);
      c.textContent = txt; if (el.parentNode) el.parentNode.insertBefore(c, el); el.remove(); el.dispatchEvent(new Event('load'));
    }, () => { block('script', u.href); el.dispatchEvent(new Event('error')); });
  };
  const runLink = (el) => {                       // a dynamically added <link href>: a stylesheet becomes a <style>, anything else loads nothing
    if (el.__coreRan) return; el.__coreRan = true;
    const u = own(nat.get.call(el, 'data-core-href')); if (!u) return;
    if (!/\bstylesheet\b/i.test(nat.get.call(el, 'rel') || '')) return;
    load(u, 'text').then((txt) => cssInline(txt, u.href)).then((css) => {
      const st = document.createElement('style'); if (nat.get.call(el, 'media')) nat.set.call(st, 'media', nat.get.call(el, 'media')); st.textContent = css;
      if (el.parentNode) el.parentNode.insertBefore(st, el); el.remove(); el.dispatchEvent(new Event('load'));
    }, () => { block('stylesheet', u.href); el.dispatchEvent(new Event('error')); });
  };
  const sweep = (n) => {
    if (!n || n.nodeType !== 1) return;
    const hit = n.matches && n.matches('[data-core-src], [data-core-href], [data-core-poster]') ? [n] : [];
    n.querySelectorAll && n.querySelectorAll('[data-core-src], [data-core-href], [data-core-poster]').forEach((x) => hit.push(x));
    for (const el of hit) {
      if (el.tagName === 'SCRIPT') { if (el.isConnected && !el.hasAttribute('src')) runScript(el); }
      else if (el.tagName === 'LINK') { if (el.isConnected) runLink(el); }
      else if (!el.__coreRan) {
        const a = el.hasAttribute('data-core-poster') ? 'poster' : 'src', u = own(nat.get.call(el, 'data-core-' + a));
        if (u && !el.hasAttribute(a)) { el.__coreRan = true; fill(el, a, u); }
      }
    }
  };
  // one decision for every way a load can be started: true = handled here (do not pass it on to the browser)
  function guardAttr(el, name, value) {
    const tag = el && el.tagName; if (!tag) return false;
    if (name === 'ping' && tag === 'A') return true;
    if (!/^(src|srcset|href|poster|data)$/.test(name)) return false;
    const raw = name === 'srcset' ? firstCandidate(value) : value, u = own(raw);
    if (!u) return false;
    if ((tag === 'IMG' && (name === 'src' || name === 'srcset')) || (tag === 'INPUT' && name === 'src') || (tag === 'VIDEO' && name === 'poster')) { fill(el, name === 'poster' ? 'poster' : 'src', u); return true; }
    if (tag === 'SOURCE' && name === 'srcset') return true;
    if (tag === 'SCRIPT' && name === 'src') { nat.set.call(el, 'data-core-src', u.href); el.__coreRan = false; if (el.isConnected) runScript(el); return true; }
    if (tag === 'LINK' && name === 'href') { nat.set.call(el, 'data-core-href', u.href); el.__coreRan = false; if (el.isConnected) runLink(el); return true; }
    if (/^(IFRAME|FRAME|EMBED|OBJECT|VIDEO|AUDIO|SOURCE)$/.test(tag) && /^(src|data)$/.test(name)) { block(tag.toLowerCase(), u.href); return true; }
    return false;
  }
  // markup given to innerHTML / insertAdjacentHTML: parsed in an inert <template>, loads rewritten, then handed on
  function cleanHtml(str) {
    if (typeof str !== 'string' || !/<(img|input|video|audio|source|iframe|frame|embed|object|link|script)\b|\bping\s*=/i.test(str)) return str;
    const t = document.createElement('template'); nat.setHTML.call(t, str);
    const c = t.content, mark = (el, attr, from) => { const u = own(from != null ? from : el.getAttribute(attr)); if (!u) return false; el.setAttribute('data-core-' + attr, u.href); return true; };
    c.querySelectorAll('a[ping]').forEach((a) => a.removeAttribute('ping'));
    c.querySelectorAll('img[src], input[type="image"][src]').forEach((el) => { if (mark(el, 'src')) el.removeAttribute('src'); });
    c.querySelectorAll('img[srcset]').forEach((el) => { if (!el.hasAttribute('data-core-src') && mark(el, 'src', firstCandidate(el.getAttribute('srcset')))) el.removeAttribute('src'); el.removeAttribute('srcset'); });
    c.querySelectorAll('source[srcset]').forEach((el) => { if (own(firstCandidate(el.getAttribute('srcset')))) el.removeAttribute('srcset'); });
    c.querySelectorAll('video[poster]').forEach((el) => { if (mark(el, 'poster')) el.removeAttribute('poster'); });
    c.querySelectorAll('script[src]').forEach((el) => { if (mark(el, 'src')) el.removeAttribute('src'); });
    c.querySelectorAll('link[href]').forEach((el) => { if (mark(el, 'href')) el.removeAttribute('href'); });
    c.querySelectorAll('iframe[src], frame[src], embed[src], video[src], audio[src], source[src], object[data]').forEach((el) => {
      const a = el.hasAttribute('data') ? 'data' : 'src', u = own(el.getAttribute(a)); if (u) { block(el.tagName.toLowerCase(), u.href); el.removeAttribute(a); }
    });
    return nat.getHTML.call(t);
  }
  const fakeSocket = (url, type) => {                // what a refused EventSource / WebSocket looks like: closed, with an error
    const s = new EventTarget(); Object.assign(s, { url: String(url), readyState: 2, close() {}, send() { throw new DOMException('refused by the runner', 'InvalidStateError'); } });
    const fire = (n) => { const ev = new Event(n); s.dispatchEvent(ev); if (typeof s['on' + n] === 'function') { try { s['on' + n](ev); } catch (_) { /* */ } } };
    setTimeout(() => { fire('error'); if (type === 'ws') fire('close'); }, 0); return s;
  };
  function leash() {
    if (root.__coreLeash) return; root.__coreLeash = true;
    const E = root.Element.prototype;
    nat.set = E.setAttribute; nat.get = E.getAttribute;
    const ih = pd(E, 'innerHTML'), oh = pd(E, 'outerHTML'), tpl = pd(root.HTMLTemplateElement.prototype, 'innerHTML') || ih;
    nat.setHTML = (ih && ih.set); nat.getHTML = function () { return (tpl && tpl.get || ih.get).call(this); };
    E.setAttribute = function (n, v) { if (typeof n === 'string' && guardAttr(this, n.toLowerCase(), v)) return; return nat.set.call(this, n, v); };
    const wrap = (Ctor, prop, attr) => {
      const d = Ctor && pd(Ctor.prototype, prop); if (!d || !d.set) return;
      Object.defineProperty(Ctor.prototype, prop, { configurable: true, enumerable: d.enumerable,
        get() { const o = nat.get.call(this, 'data-core-' + attr); return o || d.get.call(this); },
        set(v) { if (!guardAttr(this, attr, v)) d.set.call(this, v); } });
    };
    [['HTMLImageElement', 'src', 'src'], ['HTMLImageElement', 'srcset', 'srcset'], ['HTMLInputElement', 'src', 'src'], ['HTMLScriptElement', 'src', 'src'], ['HTMLLinkElement', 'href', 'href'],
      ['HTMLIFrameElement', 'src', 'src'], ['HTMLEmbedElement', 'src', 'src'], ['HTMLObjectElement', 'data', 'data'], ['HTMLMediaElement', 'src', 'src'],
      ['HTMLSourceElement', 'src', 'src'], ['HTMLSourceElement', 'srcset', 'srcset'], ['HTMLVideoElement', 'poster', 'poster']].forEach(([c, p, a]) => wrap(root[c], p, a));
    if (ih && ih.set) Object.defineProperty(E, 'innerHTML', { configurable: true, enumerable: ih.enumerable, get: ih.get, set(v) { ih.set.call(this, cleanHtml(v)); if (this.isConnected) sweep(this); } });
    if (oh && oh.set) Object.defineProperty(E, 'outerHTML', { configurable: true, enumerable: oh.enumerable, get: oh.get, set(v) { const p = this.parentNode; oh.set.call(this, cleanHtml(v)); if (p && p.isConnected) sweep(p); } });
    const iah = E.insertAdjacentHTML;
    E.insertAdjacentHTML = function (pos, html) { iah.call(this, pos, cleanHtml(html)); if (this.isConnected) sweep(this.parentNode && /^(before|after)/i.test(pos) ? this.parentNode : this); };
    const FS = root.HTMLFormElement && root.HTMLFormElement.prototype;
    if (FS) { const ns = FS.submit; FS.submit = function () { if (!formGo(this)) return ns.call(this); }; }
    if (root.navigator && root.navigator.sendBeacon) {
      const nb = root.navigator.sendBeacon.bind(root.navigator);
      root.navigator.sendBeacon = function (url, data) { if (!own(url)) return nb(url, data); try { jarFetch(url, { method: 'POST', body: data == null ? undefined : data }).catch(() => {}); return true; } catch (_) { return false; } };
    }
    if (root.EventSource) { const NE = root.EventSource; root.EventSource = function (url, init) { if (own(url)) { block('EventSource', url); return fakeSocket(url, 'es'); } return new NE(url, init); }; Object.assign(root.EventSource, { CONNECTING: 0, OPEN: 1, CLOSED: 2 }); root.EventSource.prototype = NE.prototype; }
    if (root.WebSocket) {
      const NW = root.WebSocket;
      root.WebSocket = function (url, protocols) { let u = null; try { u = new URL(String(url), loc.href); } catch (_) { /* native will throw */ } if (u && u.host === loc.host && /^(ws|wss|http|https):$/.test(u.protocol)) { block('WebSocket', url); return fakeSocket(url, 'ws'); } return protocols === undefined ? new NW(url) : new NW(url, protocols); };
      Object.assign(root.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); root.WebSocket.prototype = NW.prototype;
    }
  }
  function watch() {                              // after the write (document.open drops what was attached before): load what was stashed, and what is added later
    sweep(document.documentElement);
    new MutationObserver((recs) => { for (const r of recs) r.addedNodes.forEach(sweep); }).observe(document.documentElement, { childList: true, subtree: true });
  }

  /* ------------------------------------------------------------------ boot --- */
  async function pageOnce(path) {
    const res = await jarFetch(path), text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, text, res };
  }
  function whyNot(r, path) {                    // what the site answered, so a refusal can be told apart (firewall / Cloudflare check / bad session)
    const h = r.res.headers, bits = ['HTTP ' + r.status + ' for ' + path];
    if (h.get('cf-mitigated')) bits.push('Cloudflare: ' + h.get('cf-mitigated'));
    else if (/just a moment|cf-chl|attention required|enable javascript and cookies/i.test(r.text)) bits.push('a Cloudflare check page');
    else if (h.get('server')) bits.push('server ' + h.get('server'));
    const t = r.text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (t) bits.push('"' + t + '"');
    return bits.join(' · ');
  }
  async function boot() {
    installShims();
    let r = await pageOnce(START_PATH), signedInBy = 'session';
    if (isLoginPage(r.text) || r.status === 401 || r.status === 403) {
      const wall = r.res.headers.get('cf-mitigated') || /just a moment|cf-chl|attention required/i.test(r.text);
      if (wall && !isLoginPage(r.text)) throw new Error(whyNot(r, START_PATH) + ' (the site wants a browser check that a runner cannot pass)');
      if (!isLoginPage(r.text)) jar.clear();                                // the saved session is not accepted any more: start from a clean jar
      signedInBy = await login();
      r = await pageOnce(START_PATH);
      if (isLoginPage(r.text)) throw new Error('signed in, but the site still shows the login form for ' + START_PATH);
    }
    if (!r.ok) throw new Error(whyNot(r, START_PATH));
    let html = r.text;
    const target = gameLink(START_PATH) || new URL('/stats.php', ORIGIN);
    html = await sanitizePage(html, target.href);                           // nothing is requested natively while the page parses
    document.open('text/html', 'replace'); document.write(html); document.close();
    const sp = new URLSearchParams(target.search); sp.set('core_profile', PID);
    try { history.replaceState(null, '', target.pathname + '?' + sp.toString() + target.hash); } catch (e) { warn('replaceState failed', e); }
    await new Promise((res) => {
      if (document.readyState === 'complete') return res();
      const t = setTimeout(res, 8000);
      document.addEventListener('readystatechange', () => { if (document.readyState === 'complete') { clearTimeout(t); res(); } });
    });
    guard(); watch();
    root.__coreRealm.booted = { at: Date.now(), path: target.pathname + target.search, signedInBy };
    return root.__coreRealm.booted;
  }

  root.__coreRealm = { pid: PID, path: START_PATH, jar, boot, login, credentials, parseSetCookies, createJar, jarFetch, JarXHR, stub, blocked, sanitizePage, cssInline, booted: null };
})(window);
