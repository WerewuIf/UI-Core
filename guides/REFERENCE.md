# Core — developer & AI guide

One file for people and AIs who maintain or extend Core. (End-user setup is in `README.md`.)

**Handing the project to an AI:** paste this whole file into the new chat and upload the repo zip. Say what you want changed. It has everything needed; don't re-explain the project. The AI should read this guide and `README.md`, syntax-check what it changes, and test before reporting.

1. [What this is](#1-what-this-is)
2. [Repo layout and current versions](#2-repo-layout-and-current-versions)
3. [How Core works](#3-how-core-works)
4. [Updates and deployment (read twice)](#4-updates-and-deployment-read-twice)
5. [Working with the owner](#5-working-with-the-owner)
6. [Make an addon in 3 steps](#6-make-an-addon-in-3-steps)
7. [How an addon runs](#7-how-an-addon-runs)
8. [Floating buttons — `Core.float`](#8-floating-buttons--corefloat)
9. [Recipes](#9-recipes)
10. [API lookup](#10-api-lookup)
11. [Manifest (`addons.json`)](#11-manifest-addonsjson)
12. [Rules and gotchas](#12-rules-and-gotchas)
13. [Site knowledge (from real pages)](#13-site-knowledge-from-real-pages)
14. [Pets: sigils, orb, Equipped badge, apply](#14-pets-sigils-orb-equipped-badge-apply)
15. [How to work on a change, what is verified, ideas](#15-how-to-work-on-a-change-what-is-verified-ideas)
16. [Brief for an AI that is writing an addon](#16-brief-for-an-ai-that-is-writing-an-addon)
17. [Coordination: `Core.model`, `Core.tx` (api level 6) and the plan](#17-coordination-coremodel-coretx-api-level-6-and-the-plan)

---

## 1. What this is

**Core** is a Tampermonkey userscript system for the browser game at `https://demonicscans.org` (the game calls itself "Veyra"). The owner (GitHub: **WerewuIf**) previously ran five separate userscripts. They are now one tiny bootstrap (`core.user.js`) that loads `core.js` (the real Core), which in turn loads "addons": plain `.js` files hosted in the owner's public GitHub repo and fetched by URL at runtime. Everything is client-side convenience tooling (presets, layout tweaks). There is no server code.

The owner is a game player maintaining this for themselves and a few friends. They are not a professional developer. They write tersely with typos; read for intent. They paste real page HTML and screenshots from the live game, which are your ground truth.

---

## 2. Repo layout and current versions

Repo: `https://github.com/WerewuIf/UI-Core` (public, branch `main`).

```
core.user.js          TINY BOOTSTRAP (v4.2.0). The only thing installed in Tampermonkey. Loads core.js, caches it, swaps in new versions on the next load. Also gives the page the request bridge and, in a runner tab, loads runner-boot.js first (§18)
core.js               the real Core: loader + toolbox (plain script, not a userscript, ~55 KB). Found at the repo root OR in addons/ (the bootstrap tries both)
addons.json           manifest: the list of addons (id, name, version, url; optional match, early, button, order, realm, sha256: §11)
addons/
  crystal-presets.js  💎 Crystal Presets (power-crystal setups per equipment piece)
  gear-presets.js     ⚔️ Gear Presets (equipment sets) + site quick-set integration
  pet-presets.js      🐾 Pet team presets: slots, links, sigils, elemental orb, Equipped badge
  ui-cleanup.js       layout tidy + reminders on guild/home/battle pages (page-matched)
  battle.js           battle page restructure + AutoSlash (page-matched, early)
  automator.js        🤖 Automator (bosses, dungeons, duels, loot). Finds gear/crystal/pet presets through Core capabilities
  build-engine.js     🧮 Build Engine (no button): damage prediction + best gear/pets/links for a boss, apply/revert through Core.tx. Ported from the Veyra Build Optimizer v11.81 with the author's permission
  cube-suite.js       Cube Suite (no dock icon: its panel sits on the page as a floating window); port of the Cube Suite userscript
  stat-autobuilder.js Veyra Stat Auto-Builder as an addon (stat planner with safety checks and a journal; button + panel)
  visuals-addition.js Visuals: sidebar order and wave gates, pet feeding, dungeon quick attack, artisans guild, black merchant ("realm": false)
  account-switcher.js 👥 Account Switcher: saved logins, one-click switch ("realm": false; runners are opened from the Automator, §18)
  runner-boot.js      NOT an addon and not in addons.json: core.user.js fetches and caches it only in a runner tab (§18)
examples/addon-template.js   annotated starter for new addons
README.md             BASIC end-user guide (install, use, troubleshoot). Keep it basic
guides/REFERENCE.md   this guide (includes the coordination spec, §17)
tests/coord.test.js   node test harness for Core.model + Core.tx (`node tests/coord.test.js`)
tests/plan.test.js    node: the automator's build planner (distance / order), loaded straight from addons/automator.js between PLAN-BEGIN and PLAN-END
tests/auto-build.browser.js   Playwright + Chromium: the real automator + Build Engine + gear/pet presets against tests/lib/game.js (a fake game server)
tests/build-engine.test.js, tests/fidelity.test.js   the engine against the fake game (jsdom; `tests/lib/env.js`, `tests/lib/game.js`, `tests/lib/t.js` are the harness)
```

Current runner hosting: `Core.runners.open()` normally creates a hidden same-origin iframe (`#core-runner-<pid>`) inside the host tab; legacy top-level runner tabs remain supported. `Core.runners.view(pid, { name, path, addon })` foregrounds that same isolated account page. Selecting the host account restores the original page; there is no return toolbar. The Automator's account rows and top-right account dropdown use this same view switch. When `addon: 'automator'` is supplied, Core waits for `window.__automatorReady` (set only after `Panel.register()`) before opening the target panel. This lets users edit the target account in its genuine cookie/config/capability context rather than proxying writes through the current account. Core publishes runner presence as soon as `Core.runners` initializes and refreshes it every 10 seconds; the status path uses `BroadcastChannel` with a same-origin `localStorage`-event fallback. The Automator publishes richer status separately. A new frame shows “Starting…” while waiting for its first Core heartbeat; after 15 seconds without one the Automator reports “Runner not reporting · click to inspect”. If Core is online but Automator has not published yet, it reports “Runner online · waiting for Automator”.

Versions: Core **3.23.4** (`version:` in `core.js`; ⚙️ shows "Core v3.23.4"), bootstrap **4.2.0**. Addon versions: the `version` of each entry in `addons.json` (it is a label only, §11; a few have drifted from the number written inside the addon's own file). The paragraphs below are history.

Core **3.14.1** / Battle **15.19** / Cube Suite **3.4.0**: `Core.me` is now the one place that knows the player's stamina / exp / level and keeps the top bar right (a fresh fetch beats a stale bar; see `Core.me` in §7), Battle Page and Cube Suite no longer write the bar themselves, addons can declare `"button": true|false` in `addons.json`, and addons that are skipped on a page are kept up to date and keep one fixed place in ⚙️ (§4, §11). Before that, Core **3.13.0** / Cube Suite **3.3.0**: `Core.potions` (shared, coordinated potion use, sidebar first then inventory), update-queue fix, and ⚙️ now lists addons that run without a button last and shows each button's real look (e.g. the Stat Builder's points badge) instead of a dot. Recent changes (all tested): Elemental Orb slot; hover ⋯ menus; loader rewrite (instant start from saved copy); Equipped badge that matches pets, links, sigils and orbs exactly on all three teams; apply on an already-matching team finishes at once, with request timeouts; one **Check for updates** button; Core updates itself like an addon; page scroll lock while a modal is open; `Core.me` (stamina, level, exp, gold, server clock, pid from the top bar) and `Core.csrf` (one registry for CSRF tokens); `Core.keepAlive` (Web Lock + loopback WebRTC + silent audio, to keep a background tab alive), `Core.lock` (Web Lock hold/steal/release/elect) and `Core.tab` (main-tab / idle-tab election with take-over, built on Core.lock). Addons not yet migrated to them: pet-presets still keeps its own sigil token.

Core **3.17.1** / Automator **1.9.0** / Build Engine **1.0.1** / Gear Presets **3.5.2** / Pet Presets **2.10.2** / Crystal Presets **1.8.1**: the Build Engine is in the manifest and loads (it never did before: it was missing from `addons.json`). `Core.tx` fixes: a failed apply with no snapshot used to leave the journal open, and every later build change was refused as an \"orphan\"; and `Core.tx.run('loadout', { raw: true })` for writers that use plain `fetch` (see §17.4). The three preset addons now run each apply inside the `loadout` lane. The Build Engine's relic reader took \"1,500\" as 1. The Automator holds every join / skill / attack while a build change runs, hands the boss to every preset apply, and has two new switches: **Auto best build** and **Fewest build changes** (§17.12).

Core **3.17.0** (api level 6): **coordination**. `Core.model` is one parsed, versioned, cross-tab copy of each page; `Core.tx` is one locked, journaled write lane (`'loadout'`) with orphan recovery. Both are built and tested but no addon uses them yet; the plan to move the addons onto them is §17. Step 0 cleanups shipped with it: battle.js listens through `Core.net.watch` instead of wrapping `fetch`, gear-presets returns the apply result instead of using `lastSay`, `esc`/`sleep` come from Core, and `addons.json` now lists automator 1.7.20.

Core **3.16.0** (api level 5): **capabilities**. An addon offers named functions with `provides` and another addon calls them with `Core.call(name, ...args)` without knowing who offers them (`Core.cap / has / caps / when`, event `caps:changed`; full guide: §9, "Capabilities"). Gear Presets **3.5.0**, Crystal Presets **1.8.0** and Pet Presets **2.10.0** all offer the same `preset.<kind>.list` / `preset.<kind>.apply` pair; Automator **1.1.0** discovers those instead of naming addons, so a new preset kind appears in its per-boss dropdowns by itself. `Core.get('gear-presets')` etc. keep working unchanged.

---

## 3. How Core works

`core.js` does two jobs:

1. **Loads addons.** An addon is a plain `.js` file on GitHub. Core downloads it, caches it, and runs it on the right pages.
2. **Gives every addon the same toolbox**, so addons don't each re-implement toasts, modals, page fetching, caching, storage or floating buttons.

```
Tampermonkey ── core.user.js ──► core.js ──► Core (window.Core)
                                   │   reads addons.json, loads each addon with `Core` in scope
        ┌──────────────────────────┼───────────────────────────┐
   Core.float  buttons + panels    Core.net / Core.pages       Core.store / state / on·emit
   Core.ui     toast modal menu    cached, shared page fetches  saved settings, events
   Core.dom    shared observer     Core.cookies  cookie lock    Core.player  player id
        ▲
   addons/crystal-presets.js · gear-presets.js · pet-presets.js · ui-cleanup.js · battle.js · yours.js
```

What this buys you:

- **One floating row.** Every addon with UI adds its own button through `Core.float.add()`. Core draws the button in a shared dock, owns the modal, and keeps the dock clear of the site's own fixed buttons. There is **no hub** (the owner rejected one).
- **One page cache.** Two addons asking for `inventory.php` cause one request; the cache is dropped after your own POSTs (in all open tabs).
- **One place for "who/what am I" and CSRF.** `Core.me` knows the player's numbers; `Core.csrf` holds every CSRF token source. Addons should use these instead of reading the page themselves (that is how the pid bug happened).
- **The top bar is a stale copy; `Core.me` knows who is newest.** A page can be hours old, a background tab's timers are throttled, another tab may have drunk a potion. So every source of the numbers is stamped with when it was seen: the bar changing (stamped when noticed), a response or page that was fetched (stamped when the *request started*, so it can't beat a change seen after it was sent), another tab's saved snapshot. The newest wins, and when it beats the bar, Core rewrites the bar (stamina, exp, level; gold and gems are tracked, not rewritten). Attack responses (`damage.php`) update stamina by themselves (it is a plain number, so it can't double-count); exp is *not* taken from them automatically because the page's own script already adds it for its own attacks. An addon that attacks itself calls `Core.me.fromAttack(data)` / `Core.me.addExp(n)`. **Never write `#stamina_span` or the exp bar yourself.** (Mana is not handled by Core: it only exists on the battle page.)
- **One reader per resource, one writer lane per domain (api level 6, §17).** A page is parsed in exactly one place (`Core.model`) and every addon and tab gets the parsed value and an epoch; every change to the player's loadout is a transaction (`Core.tx`) that takes a cross-tab lock, journals its "before", announces `loadout:begin/end` and verifies before it reports success.
- **One of everything else:** one toast, one modal stack, one cookie lock, one DOM observer, one storage layer.
- **One tab = one account, or several tabs = several accounts (api level 7).** A browser holds one game session cookie, so two accounts in two normal tabs sign each other out. A **runner** is a tab that plays *one* account through its own cookie jar (Tampermonkey's `GM_xmlhttpRequest`), while the user's own tab keeps the browser's cookie and works as before. Every browser-wide name Core uses is suffixed `@<pid>` in a runner, so runners do not share locks, buses or the two single-account keys. See §18.
- The three presets addons keep their original storage keys so players' data carries over: `pcPresets_<pid>`, `gearPresets_<pid>`, `petPresets_<pid>`. **Never change those keys or the preset data shape in a breaking way.**
- Globals, CSS and storage are prefixed `Core` / `core-` / `core:` (originally "DS"; the owner disliked that name, `ds:` keys are obsolete).
- The loader runs addons with `Core` in scope (`new Function`, falling back to an inline script if the site's CSP blocks eval).

---

## 4. Updates and deployment (read twice)

| Code lives in | Reaches users how |
|---|---|
| `addons/*.js` | automatically. Each saved addon is re-checked on (almost) every load (throttled to once a minute, content-compared; GitHub's raw CDN can lag ~5 min). **No `addons.json` change is needed.** |
| `core.js` | automatically, same way, via the bootstrap |
| `core.user.js` (bootstrap) | rarely changes. If it does: bump `@version`, push; Tampermonkey updates it about daily, or reinstall / paste |
| `addons.json` | read on every load. Change it only to add/remove an addon, or change `name`/`match`/`early`/`url`. **If you don't touch it, every addon that is already listed still updates by itself**; what you lose is only: a brand-new addon is not found, a removed one keeps running, and changes to `match`/`early`/`url`/`name` are not applied. Its `version` is just a label (shown in ⚙️) and an optional "fetch this right now" nudge, never required |

**Addons that don't apply to the current page ("skipped").** Their `match` doesn't fit, so they are never run. They are not downloaded for nothing either: an addon that has never been saved in this browser is left alone until you open its page. One that *has* been saved is kept current from every page, quietly (no "updated" toast, because nothing is running it): a new `version`/`url` in the manifest refreshes it at once, otherwise it is re-checked at most every 30 minutes, and **Check for updates** in ⚙️ covers it too (the result says e.g. "Battle Page refreshed for its own page"). So the page it belongs to starts on the newest copy. ⚙️ shows the saved version and size for those rows.

**Two refreshes of the same addon never get dropped.** The load starts a plain check with the saved (old) manifest entry; when the new manifest arrives with a bumped `version` it asks again. If the first is still downloading, the second waits its turn instead of being discarded (that discard used to push an update back by one or two reloads). The "Addon list changed — reload to apply" toast fires only when the list itself changed, not for a `version` bump.

How an update lands: a saved copy always starts instantly (the page never waits on GitHub, even if GitHub hangs). In the background the loader fetches the newest file; if it differs, it is saved, and a toast says *"… updated — click here to reload"* (or *"Core updated — click here to reload"*). The next load runs it. A manifest `version` that differs from the saved copy still triggers an immediate fetch, but is optional. ⚙️ shows the version that is RUNNING, and `(vX ready)` when a newer one is saved.

**Check for updates (⚙️)** is the single manual control (there is no per-addon refresh and no Clear cache). It re-reads the manifest, fetches Core and every enabled addon that applies to the current page, compares with the saved copies, and says *"Everything is up to date"* or *"Update ready: Core, Pet Presets — click here to reload"*. Addons that don't match the current page (state "skipped") were never downloaded and are left out, so they can't show a false "update ready".

**Runners need Tampermonkey (tested: 5.5.1), not Violentmonkey.** Violentmonkey 2.50 lets the browser's own session into the runner's requests, so the loader makes no request bridge there and a runner says so; turn Violentmonkey off for the site (two managers would also load Core twice).

**Loader 4.1 and permissions.** `core.user.js` 4.2.0 asks Tampermonkey for `GM_xmlhttpRequest` and `unsafeWindow` (and `@connect demonicscans.org`); runners need them. Tampermonkey updates the script by itself, but a changed permission list may need the user to accept it or to reinstall the script once. With no grants the loader behaves exactly as 4.0 (one account per browser, no runners); nothing else changes for a user who never opens a runner. When the grants are present Core is injected into the *page* world (an inline `<script>`), because Core reads page globals (`expPotionSettings`, `PET_SIGIL_CSRF`). A runner also runs `runner-boot.js` (it sits next to `core.js`; saved copy in `coreboot:realm`, a few KB, refreshed in the background; the very first runner waits for the network once). A runner never re-checks or rewrites `core.js` / addon copies (`coreboot:code`, 260 KB): the user's own tab does that once, so N runners do not write the same big keys N times.

**Core's bootstrap** (`core.user.js`): looks for `core.js` at the repo root, then in `addons/`. Never saves a `core.js` that doesn't parse. If a saved copy throws on start it is set aside (`coreboot:bad`) and the last copy that survived 4 s (`coreboot:good`) runs instead. Keys: `coreboot:code|good|bad`. The first-ever load is the only time the page waits on GitHub.

Deployment facts:
- Manifest default is in `core.js` (`CONFIG.manifest`): `https://raw.githubusercontent.com/WerewuIf/UI-Core/main/addons.json`. Addon URLs in it are relative to it. Install link for users: `https://raw.githubusercontent.com/WerewuIf/UI-Core/main/core.user.js`.
- **CORS trap:** `github.com/<u>/<r>/raw/...` (GitHub's "Copy raw file") is a redirect the game's site blocks. Core rewrites `github.com/.../raw|blob/...` to `raw.githubusercontent.com/...` (`normalizeUrl`) and falls back to a saved copy if the network fails or the URL changed. Keep both.
- Users must turn off the old standalone scripts or everything runs twice.
- Optional hardening: `sha256` per addon in the manifest. **Security:** whoever can push to the repo runs code inside players' logged-in sessions (addons AND Core). Use 2FA.
- Don't assume a code change is live; say which file it lives in and what to push.

---

## 5. Working with the owner

- **Do not restyle panels/dialogs.** An earlier AI restyled all modal/panel CSS to the game's colours; the user said "revert the css styles, the UIs themselves are fine". The panels keep their original blue-gradient look (`.core-*`, `.pcp-*`, `.gp-*`, `.pp-*`). Only the **floating buttons** copy the game's own rounded ⚔️/🧪 buttons (exact computed style; see §13).
- **One scroller per modal** (the modal card), no nested scroll areas on the top-level panel, and **no visible scrollbars** in modals.
- README = **very basic end-user guide** (no repo/owner/manifest/hardening talk).
- No regex field in the addon manager's "Add by URL" (removed; the manifest `match` field still exists and is used by ui-cleanup/battle).
- "Exact fixes please": minimal, targeted changes; do not rewrite working logic. Addon logic was ported by exact-match patches; only plumbing changed.
- They hate vague claims: **verify in a browser and say what was and was not verified.** They get frustrated by "it should work".
- Finish the whole job in one turn; they have had to say "continue/finish" when a turn ended early. Do the code, tests, docs and packaging together.
- Deliver the changed files (and a zip of the repo when many changed).
- Brevity in the final message: what changed, what was verified, what to do (which files to push), and what is unverified.

---

## 6. Make an addon in 3 steps

**1. Copy `examples/addon-template.js`** to `addons/my-addon.js`. The smallest useful addon is this:

```js
Core.float.add({
  id: 'my-addon', title: 'My Addon', icon: '🔧', order: 50,
  async render(el) {
    const doc = await Core.pages.inventory('attack');          // cached, shared with every addon
    el.replaceChildren(Core.ui.h('p', {}, 'Slots: ' + doc.querySelectorAll('.slot-box').length));
  },
});
```

That's a 🔧 button in the floating row that opens a panel.

**2. List it in `addons.json`:**

```json
{ "id": "my-addon", "name": "My Addon", "version": "1.0.0", "url": "addons/my-addon.js", "button": true, "realm": false }
```

`"button": true` because it puts a button on the dock (leave it out or say `false` for a background addon). `"realm": false` keeps it out of runner tabs, the extra-account tabs (§18): right for an addon that only adds UI for the user's own page; leave it out if the addon has to work there. Add `"match": "^/pets\\.php"` if it only belongs on certain pages (§11).

**3. Commit, then reload the site twice** (the first reload fetches the new manifest, the second runs the addon). After that, edits to the file are picked up on their own; no `addons.json` change is needed (see §4).

To test before committing: ⚙️ → **Add by URL** with a `http://localhost:8000/addons/my-addon.js` URL (`python3 -m http.server 8000`). Addons served from localhost, 127.x, 192.168.x or 10.x are always fetched fresh (there is no dev-mode switch any more), so a reload picks up every edit.

---

## 7. How an addon runs

- An addon is a **plain script**: no `==UserScript==` header, no `@require`, no `import`.
- `Core` is in scope as a variable (and is `window.Core`).
- It runs in **page scope**, so the site's own globals (`BATTLE_CFG`, `CURRENT_TEAM`, `window.pickCrystal`, …) are reachable by bare name.
- Top-level `const`/`let`/`function` in your file are private to it. They don't leak into the page or collide with other addons.
- When it runs: at `DOMContentLoaded` by default. With `"early": true` in the manifest, at `document-start` (needed for anything that must change the page before it renders; `<body>` may not exist yet, so use `Core.dom.ready` / `Core.dom.when`).
- Addons run in the order listed in `addons.json`.
- If it throws, only that addon fails. The ⚙️ manager shows a red row with the error.
- Updates apply on the **next** page load, never mid-page. Core shows *"Addon … updated — reload to apply"*.

Optional structure: `Core.module({...})` (§10) adds dependencies on other addons and a public API between addons. A plain script doesn't need it.

---

## 8. Floating buttons — `Core.float`

This is the single, central way to put a button on screen. **Do not** create your own `position:fixed` button.

```js
const ctl = Core.float.add({
  id: 'my-addon',            // required, unique
  title: 'My Addon',         // tooltip + panel title
  icon: '🔧',                // button face (emoji or short text)
  order: 50,                 // position in the row: LOWER = FURTHER RIGHT
  width: 860,                // panel width in px (default 860)

  render(el, Core, api) {},  // fill `el`. Runs EVERY time the panel opens
  onShow(el) {},             // after render
  onHide() {},               // when the panel closes (✕, Esc, click outside, Core.float.close)
});
```

Button only, no panel:

```js
Core.float.add({ id: 'quick-sell', icon: '💰', title: 'Sell junk', order: 60, onClick: () => sellJunk() });
```

Control it from anywhere:

| Call | |
|---|---|
| `Core.float.add(def)` | register; returns `{ id, button, open, close, refresh, remove }` |
| `Core.float.open(id)` / `close(id)` | open or close that panel (e.g. another addon's, or your own after an action) |
| `Core.float.closeAll()` | close every panel |
| `Core.float.refresh(id)` | re-run `render()` if that panel is open |
| `Core.float.remove(id)` | remove the button and panel |
| `Core.float.list()` / `get(id)` | ids registered / a controller |

**Order slots in use** (pick a free number; gaps are fine):

| order | id | button |
|---|---|---|
| 10 | `crystal-presets` | 💎 Crystal Presets |
| 20 | `gear-presets` | ⚔️ Gear Presets |
| 30 | `pet-presets` | 🐾 Pet Presets |
| 900 | `addons` | ⚙️ Addon manager (built into Core) |

Use 40–800 for new addons. The ⚙️ manager always stays furthest left.

**Notes**

- The button is an exact copy of the site's own rounded ⚔️ / 🧪 buttons and sits level with them. Core keeps the row clear of the page's other fixed buttons and on screen; on narrow screens it stacks above the site's row. You never position anything.
- Add the button **once per page load**. A duplicate `id` is ignored with a console warning.
- `render` runs on every open, so build fresh each time. If your panel is expensive or has long-lived DOM that other code looks up by `getElementById`, build it once, keep it in a hidden holder, and in `render` do `el.replaceChildren(panel)`, then put it back in `onHide`. The Crystal, Gear and Pet addons do exactly this.
- A `Core.module({ ..., float: { render, onShow, onHide, order } })` registers its button for you (§10).
- Sub-dialogs inside your panel (editors, pickers): use `Core.ui.modal()`, which stacks above the panel automatically. If you build your own modal DOM instead, give it `z-index` above ~100100 (the existing addons use 300000), or it opens behind the panel.

---

## 9. Recipes

### Read another page of the site
```js
const doc  = await Core.pages.inventory('pvp_attack');                 // inventory.php?set=pvp_attack
const text = await Core.net.fetchText('/some_page.php?x=1', { ttl: 60000 });
const mine = Core.pages.define('/guild_shop.php');                      // your own accessor
const shop = await mine();
```
`Core.pages.*` returns the **live `document`** when you're already on that page, otherwise a cached fetched copy. `fetchDoc` gives every caller its own fresh `Document`, so mutating yours can't affect anyone else.

### Send a form POST
```js
const r = await Core.net.post('/inventory_ajax.php', { action: 'equip', id: 123 });
if (!r.ok) return Core.ui.toast('Failed: HTTP ' + r.status, false);
console.log(r.json);        // parsed response or null
```
Matching cached pages are invalidated for you (built-in rules in §10).

### React to what the site does (free, no extra requests)
```js
Core.net.watch(/inventory_ajax\.php/, ({ method, body, json }) => { /* update badges */ });
```
Only sees `fetch()` calls, not classic form submits or `XMLHttpRequest`.

### Change a page
```js
Core.dom.watch(() => {
  const el = document.querySelector('.some-panel');
  if (!el || el.dataset.done) return;
  el.dataset.done = '1';            // idempotent!
  el.style.display = 'none';
});
const el = await Core.dom.when('#late-element');   // resolves null after 15 s
```
One shared observer serves every addon; don't create your own `MutationObserver` on `document`.

### Save settings or data
```js
const cfg = Core.store('my-addon', { def: { sound: true } });
cfg.get().sound;  cfg.set({ sound: false });  cfg.update((c) => { c.sound = !c.sound; });
cfg.watch((v) => { /* changed here or in another tab */ });
```
Stored per player as `core:<playerId>:my-addon`. To keep an **existing** localStorage key (so saved data from an old script survives): `Core.store('x', { key: 'pcPresets_' + pid })`; `key` may be a function.

### Toast, menu, dialog
```js
Core.ui.toast('Saved', true);                  // second arg false = red
Core.ui.menu(buttonEl, [{ label: 'Rename', onClick: rename }, { label: 'Delete', danger: true, onClick: del }]);
Core.ui.modal({ id: 'confirm', title: 'Sure?', body: 'This cannot be undone.',
  actions: [{ label: 'Cancel', kind: 'soft', close: true }, { label: 'Delete', kind: 'danger', onClick: del, close: true }] }).open();
```

### Build DOM
```js
const { h, btn } = Core.ui;
el.append(h('div', { class: 'core-row' }, h('input', { class: 'core-input', placeholder: 'Name' }), btn('Save', 'success', save)));
```
Classes available inside panels: `core-btn` (`-soft` `-success` `-danger`), `core-input`, `core-row`, `core-dim`, `core-empty`, `core-err`, `core-pill`.

### Fetch pages filtered by the monster cookies
```js
const html = await Core.cookies.withMode('alive', () => fetch('/guild_dash.php', { credentials: 'include' }).then((r) => r.text()));
```
`'alive' | 'dead' | 'all'`. The cookies are browser-wide, so Core serialises this across **all tabs** and always restores them. Never touch those cookies yourself.

### Let addons talk to each other
```js
Core.on('my-addon:changed', (data) => { /* any addon */ });     // listen
Core.emit('my-addon:changed', { id: 1 });                       // this tab
Core.emit('my-addon:changed', { id: 1 }, { shared: true });     // also your other tabs
Core.state.set('lastBoss', 42);  Core.state.watch('lastBoss', (v, old) => {});   // in-memory, this page
```
For a proper dependency (use another addon's functions) use `Core.module` + `Core.use` (below). To call a function without caring WHICH addon offers it (or whether one does), use capabilities: `await Core.call('preset.gear.apply', id, { silent: true })`. See "Capabilities" at the end of this section.

### A module with a public API and a dependency
```js
Core.module({
  id: 'price-tools', name: 'Price Tools', icon: '💰', version: '1.0.0',
  deps: ['crystal-presets'],                 // waits for these; skipped if they failed
  float: { order: 60, render(el, Core, api) { el.textContent = api.total(); } },   // optional button + panel
  init(Core, ctx) {                          // may be async
    const s = ctx.store('stats', { def: { n: 0 } });   // auto-namespaced storage
    ctx.log('ready');
    return { total: () => s.get().n };       // becomes the public API
  },
});
// elsewhere:  const api = await Core.use('price-tools');   // null if missing/failed      Core.get('price-tools') // sync
```

### Capabilities: call another addon's function by name (Core 3.16.0+, api level 5)

An addon can **offer named functions**; any other addon **calls them by name** without knowing who offers them, or whether anyone does. Core only keeps the table and never looks inside a name, so it knows nothing about gear, crystals, pets or bosses. `examples/addon-template.js` section D is a working offer + call. To depend on ONE specific addon (wait for it, use its whole api), use `Core.module` + `Core.use` above instead.

```
Gear Presets   ──offers──▶  preset.gear.list / preset.gear.apply     ─┐
Crystal Presets──offers──▶  preset.crystal.list / .apply              ├─ Core (a table of names) ◀──calls── Automator
Pet Presets    ──offers──▶  preset.pet.list / .apply                  ┘
A new addon    ──offers──▶  preset.title.list / .apply   ← shows up in the Automator with no change to either side
```

**Calling one**

```js
const r = await Core.call('preset.gear.apply', presetId, { silent: true });   // -> { ok, message }
if (!r.ok) Core.ui.toast('Gear failed: ' + r.message, false);

const list = Core.cap('preset.gear.list');       // the function itself, or null: cheap synchronous reads
const presets = list ? list() : [];              // [{ id, name }]
```

| Call | Returns |
|---|---|
| `Core.call(name, ...args)` | `Promise` of what the provider returns. **Rejects** if nobody offers `name` (`err.code === 'NO_CAP'`, `err.cap`) or if the provider throws (also logged as a warning) |
| `Core.cap(name)` | the provider's function or `null`; use it for fast synchronous calls such as `list()` |
| `Core.has(name)` | `true` / `false` |
| `Core.caps(prefix?)` | `[{ cap, by, doc, args, returns }]` sorted by name; `Core.caps('preset.')` filters |
| `Core.when(name, { timeout = 10000 })` | `Promise<boolean>`: `true` as soon as someone offers it, `false` on timeout |
| `Core.on('caps:changed', ({ by, added }) => …)` | fires each time an addon registers capabilities (`by` = addon id, `added` = names) |

**Load order.** Addons load asynchronously, so a capability may not exist yet when yours starts. Either check at the moment you need it (`if (!Core.has(name)) return toast('… is not loaded')`, best for "do X when the user clicks"), or `await Core.when(name, { timeout: 5000 })` once, or keep a UI in step with `Core.on('caps:changed', ({ added }) => { if (added.some((n) => n.startsWith('preset.'))) redraw(); })` (what the Automator does for its dropdowns). If your addon *must* have another module, use `deps: ['pet-presets']`: your `init` then runs after that module is ready, and its capabilities are already registered.

**Offering one.** Put `provides` on a `Core.module` (three equivalent forms):

```js
Core.module({ id: 'title-presets', name: 'Title Presets',
  provides: {                                    // A. object: a function, or { fn, doc, args, returns } (doc fields show in Core.caps())
    'preset.title.list':  () => loadPresets().map((p) => ({ id: p.id, name: p.name })),
    'preset.title.apply': { fn: applyTitle, doc: 'equip a title', args: '(id)', returns: 'Promise<{ ok, message }>' },
  },
  init() { return { /* your normal public api: Core.get('title-presets') */ }; } });
// B. provides: (api, ctx) => ({ 'demo.x.get': () => api.value })     reuses what init() returned
// C. inside init:  ctx.provide('demo.x.get', () => 42, { doc: 'the answer' })
```

- **Names are lowercase and dotted with at least two parts** (`preset.gear.apply`, `automator.status`); letters, digits and `-` only. Start with your own area, never `core.`.
- **First provider of a name wins.** A second addon offering the same name is ignored with a console warning, so a name is a contract.
- **Offered only after `init` succeeded.** A disabled addon, one skipped on this page (`match`) or one that crashes in `init` offers nothing, so a caller never sees a capability that cannot work.
- Offering does not replace your own api: `Core.get('your-id')` still returns what `init` returned. Often the capability and the api method are the same function (the preset addons do this).

**Writing a good one.** Never throw for an expected problem: return `{ ok: false, message: 'preset not found' }`. Never open a `confirm()` or modal from a capability (the caller is another addon, often unattended; keep your own button's dialog path separate). Keep `list`-style functions cheap and synchronous. Return plain data, no DOM nodes. Fill `doc` / `args` / `returns` and add a row to the table below.

**The preset contract** (gear, crystal, pet, and any future kind). Every preset addon offers the same pair, `<kind>` = `gear`, `crystal`, `pet`, …:

```
preset.<kind>.list    ()                          -> [{ id, name }]
preset.<kind>.apply   (id, { silent?, target? })  -> Promise<{ ok: boolean, message: string }>
```

`list` returns only `id` and `name`. `apply` equips the saved preset **without any confirmation dialog** and never throws: an unknown id gives `{ ok:false, message:'preset not found' }`, an unreadable page gives `{ ok:false, message:'…' }`. `silent` is accepted by every kind (callers pass `{ silent: true }`). `target` picks the set or team where there is more than one:

| Kind | `target` | Default |
|---|---|---|
| `gear` | `'attack'`, `'pvp_attack'`, `'defense'` | `'attack'` (PvE) |
| `pet` | `'attack'`, `'pvp_attack'`, `'defense'` | `'attack'` (PvE) |
| `crystal` | not used (crystals apply to the whole setup) | |

The **Automator** picks up every `list` + `apply` pair under `preset.<kind>.`: each boss gets a `<kind> preset` dropdown and the chosen preset is applied when it moves to that boss. A new kind needs nothing but an addon offering `preset.<kind>.list` and `.apply`. (A kind named like a boss setting, such as `cap`, `gate`, `wave`, `targeting`, is ignored.)

**What exists today** (`Core.caps()` in the console is always the up-to-date list; keep this table in step when you add one)

| Name | Offered by | Arguments | Returns |
|---|---|---|---|
| `preset.gear.list` | `gear-presets` | none | `[{ id, name }]` |
| `preset.gear.apply` | `gear-presets` | `(id, { target? })` | `Promise<{ ok, message }>` |
| `preset.crystal.list` | `crystal-presets` | none | `[{ id, name }]` |
| `preset.crystal.apply` | `crystal-presets` | `(id)` | `Promise<{ ok, message }>` |
| `preset.pet.list` | `pet-presets` | none | `[{ id, name }]` |
| `preset.pet.apply` | `pet-presets` | `(id, { target? })` | `Promise<{ ok, message }>` |
| `automator.status` | `automator` | none | string: what it is doing now |
| `automator.start` / `automator.stop` | `automator` | none | start / stop attacking the ticked bosses |
| `automator.scan` | `automator` | none | rescan the bosses now |

The older way still works and returns the same functions: `Core.get('gear-presets').list()` / `.apply(id, opts)`. Prefer `Core.call` / `Core.cap` in new code: the caller does not need the addon's id, and a missing addon is a clean `NO_CAP` instead of `undefined`.

**Older Core.** Before 3.16.0 there is no `Core.call` / `Core.caps` / `Core.cap`. An addon that *offers* capabilities still loads there (the unknown `provides` key is ignored); one that *calls* them must guard: `if (typeof Core.call !== 'function') return showMessage('Needs Core 3.16.0 or newer; reload to update.')`. The Automator does this: on an older Core it works as before and only the per-boss preset dropdowns are absent (Diagnostics says "needs Core 3.16.0+").

**Try it in the game's console**

```js
Core.caps('preset.')                                                    // who offers what
await Core.call('preset.gear.list')                                     // [{ id, name }, ...]
await Core.call('preset.gear.apply', 'gp_abc123', { silent: true })     // really equips it
Core.when('preset.pet.apply', { timeout: 3000 }).then(console.log)
```

For an addon of your own, ⚙️ → "Add by URL" (§6), then `Core.caps()` should list its names with `by` set to your id. A missing name has a `[Core]` warning in the console: invalid name, already taken, or the module did not start.

---

## 10. API lookup

Everything is on `Core`.

### `Core.float` — see §8

### `Core.pages` / `Core.net`

| Call | |
|---|---|
| `pages.inventory(set='attack', opts)` | `inventory.php?set=` — `attack` \| `pvp_attack` \| `defense` |
| `pages.pets(team='attack', opts)` | `pets.php?team=` — same three values |
| `pages.crystals() stats() pvp() quests() battlePass() dungeons()` | the matching pages |
| `pages.define(path, param?, default?)` | build your own accessor |
| `net.fetchText(url, {ttl, force, key, via})` | cached, de-duplicated GET → text. `ttl` ms (default 30 000); `force` skips the cache; `via(run)` wraps the request |
| `net.fetchDoc(url, opts)` / `fetchJson(url, opts)` | same, parsed |
| `net.post(url, params, {json})` | → `{ ok, status, text, json }`; fires invalidation rules |
| `net.invalidate(stringOrRegex?)` | drop cache entries in **every tab** (no argument = all) |
| `net.invalidateOn(whenRegex, dropRegex, bodyRegex?)` | "when a POST hits X, forget cached pages matching Y" |
| `net.watch(regex, cb, {method})` | observe the site's own same-origin `fetch` calls (only requests matching a watch / invalidateOn pattern are looked at; other scripts' and third-party requests are never touched). Set `localStorage['core:nohook']='1'` to leave `window.fetch` completely alone |

Built-in invalidation: `inventory_ajax.php` → inventory + pets pages · `power_crystals.php` → crystals page · `pet_link_action.php` / `pet_sigil_action.php` → pets page · `adventurers_(accept|finish|giveup|donate)` → guild page.
All `pages.*` accept `{ fetch: true }` (force a fetched copy even when you're on that page) and `{ force: true }` (bypass the cache).

### `Core.ui`

| Call | |
|---|---|
| `toast(msg, ok=true, ms=3000)` | one shared toast; safe before `<body>` exists |
| `modal({id, title, width, body, actions, onOpen, onClose})` | stackable; same `id` returns the same instance. Methods: `open() close() setBody() setTitle() setActions()`, props `el`, `isOpen` |
| `menu(anchorEl, [{label, onClick, danger}])` | toggling dropdown under an element |
| `h(tag, props, ...kids)` | create DOM. props: `class`, `style` (object), `html`, `onclick`…, any attribute |
| `btn(label, kind, onClick)` | `kind`: `soft` \| `success` \| `danger` \| null |
| `css(id, text)` | inject a `<style>` once per `id` |
| `dock.add / dock.remove` | low-level floating row used by `Core.float`. Use `Core.float` instead |

### Data, state, events, DOM

| Call | |
|---|---|
| `store(ns, {def, key})` → `{get, set, update, watch}` | persistent JSON, per player, synced across tabs |
| `state.get/set/update/watch` | in-memory, this page only |
| `on / once / off / emit(evt, data, {shared})` | event bus |
| `player.id()` | player id. Tries the sidebar link, then `expPotionSettings.userId`, then the event page's `#ecConfig`, then the last id seen. **Use this, not your own lookup**, or your addon will see a different id on pages without a sidebar |
| `me.get()` | snapshot `{ pid, stamina:{cur,max,regen,nextTickAt}, gold, gems, level, exp:{cur,max,pct}, server:{tzoff,skew}, stale, ageMs, at }`. The newest of: the top bar (`.gtb-inner`), anything fetched or reported since, and another tab's snapshot (see below). `at` = when each field was last seen (ms). On pages without the bar, the last saved values with `stale:true` unless this tab was told something in the last minute |
| `me.apply({ stamina, exp, level, gold, gems }, { at?, src? })` | **tell Core.me newer numbers** (absolute, every field optional; `stamina` / `exp` may be a number or `{cur,max}`). Rewrites the bar (stamina, exp, level), updates `get()` and fires `me:update`. `at` = when YOU saw them (default now); anything already known that is newer is kept. Returns true if a number changed |
| `me.addExp(n, opts?)` | you earned `n` exp: adds it, rolls over into the next level with the game's formula, rewrites the bar, and on a level-up (which refills stamina) fetches the real numbers. Returns **true when it took care of it**, false when it could not (no exp known yet, e.g. no bar was ever seen): only then do your own bar update, never both |
| `me.fromAttack(data, { expDefault? })` | hand it an attack response (`{ stamina, xp_delta }`): `apply` + `addExp` in one call |
| `me.ingest(docOrHtml, { at? })` | read the top bar of a page you just fetched and apply it. Pages fetched through `Core.net` are ingested automatically; use this for pages you fetched with your own `fetch` (pass `at` = the time you sent the request) |
| `me.sync()` | fetch `game_dash.php` now and apply it; resolves with `get()` plus `synced`. Callers share one request. Core also does this by itself after any potion (`use_item.php`, `user_heal_potion.php`), after a level-up, and when a tab that was hidden for over a minute comes back |
| `me.staminaEstimate(now?)` | stamina now. For a stale snapshot it adds the hourly regen that must have happened since (capped at max). An estimate |
| `me.serverNow()` · `me.secondsToTick()` | the server's clock in ms (offset measured on the last top-bar page); seconds to the next top of the hour on the server's own clock (stamina tick) |
| `me.watch(cb)` · `on('me:update', cb)` | fires when stamina, level, exp, gold or gems really change (not on the ticking timer/clock) |
| `csrf.register(name, {get, page, re, field, expired})` | declare where a token comes from: a page global (`get`), or a page + regex (`page`, `re`) to refetch it, the form `field` POSTs use (null = read-only), and what an expired reply looks like |
| `csrf.get(name)` · `csrf.set(name, token)` · `csrf.refresh(name)` | current token (cached, else the page global) · store one you got from an ajax reply · refetch it from its page |
| `csrf.post(name, url, params)` | POST with the token added; if the reply says it expired (`code:'csrf_expired'` or the `expired` regex) it refreshes and retries **once**. Built-ins: `petSigil` (`PET_SIGIL_CSRF` on `/pets.php`, field `csrf_token`), `expPotion` (`expPotionSettings.csrf`, read-only until its field name is known) |
| `keepAlive.start({lock, rtc, audio})` | keep a background tab from being throttled/frozen/discarded. All three default to true; idempotent; resolves to `status()`. Port of the Ascension Assistant / Cube Suite technique. **Only call it in the tab that really works in the background** (an automation tab), not on every page |
| `keepAlive.stop()` · `keepAlive.status()` | stop everything · `{ lock:bool, rtc:'open'\|'connecting'\|'closed'\|'off', audio:'running'\|'suspended'\|'off' }`. `audio:'suspended'` means the browser has not allowed sound yet; it retries every 15 s and on any click/keypress in the tab |
| `keepAlive.startLock/stopLock` · `startRtc/stopRtc` · `startAudio/stopAudio` | each signal on its own. `lock` = a never-resolving Web Lock named per tab (no gesture needed); `rtc` = loopback RTCPeerConnection data channel, reopened if it closes; `audio` = 20 Hz oscillator at gain 0.001 |
| `lock.hold(name, opts, onLost)` | Promise&lt;boolean&gt;: true once THIS tab holds the Web Lock `name` (kept until `release` or the tab dies). `opts` = `navigator.locks.request` options: `{}` waits in line, `{ifAvailable:true}` resolves false at once if taken, `{steal:true}` takes it (the old holder gets its `onLost`). No Web Locks support: resolves false, never hangs |
| `lock.release(name)` · `held(name)` · `available()` · `query(name)` | release · does this tab hold it · is `navigator.locks` there · `Promise<{held, pending}>` |
| `lock.elect(name, {onLead, onFollow, onLost})` | single-tab election: resolves `'leader'` or `'follower'`; followers are queued and promoted (`onLead`) automatically when the leader's tab closes or crashes. Without Web Locks every tab is a leader. Use `hold` with `steal:true` instead when a newly opened tab should take over |
| `tab.join(name, {onMain, onIdle, queue, steal, keepAlive, retries})` | Promise&lt;'main'\|'idle'&gt;: one tab is MAIN (does the work), the others IDLE, decided by an exclusive Web Lock (like the Assistant's main tab / Cube Suite's primary tab). `onMain`/`onIdle` fire on every role change. `queue:true` = idle tabs wait in line and are promoted automatically the moment the main tab closes/crashes (Cube Suite style); default = they stay idle until someone calls `takeOver` (Assistant style). `steal:true` = take main from the current holder at join. `keepAlive:true` (or `{lock,rtc,audio}`) runs `Core.keepAlive` only while this tab is main. `retries` = waits in ms between tries (default `[0,500,1500]`, so a reloading main can beat its own dying page) |
| `tab.takeOver(name)` | Promise&lt;boolean&gt;: steal main (old main gets `onIdle`); a "Use this tab" button. A queued tab leaves the queue and jumps the line |
| `tab.role(name)` · `isMain(name)` · `leave(name)` · `onRole(name, cb)` | `'main'`/`'idle'`/null · boolean · give up main or stop waiting (the lock goes to the next in line) · listen for role changes (returns unsubscribe); also `Core.on('tab:role', {name, role})` |
| `cookies.withMode(mode, fn)` | see recipe |
| `dom.watch(fn, {for, immediate})` · `dom.when(sel, timeout)` · `dom.ready` | shared observer · wait for element · DOM-ready promise |
| `esc sleep debounce fmt int compact parseJson` | small utilities |

### `Core.potions` (api level 3)

One shared, coordinated potion user. **Use it instead of POSTing `use_item.php` / `user_heal_potion.php` yourself**: when several addons, tabs or scripts see "0 stamina" at the same moment they must burn ONE potion between them, and only this does that. External userscripts can call `window.Core.potions` too.

| Call | Meaning |
|---|---|
| `potions.stamina(opts?)` | use a Large Stamina Potion (`opts.item` = another potion's name) |
| `potions.hp(opts?)` | use a Full HP Potion (the site's `user_heal_potion.php`, `user_id` = `Core.player.id()`) |
| `potions.use(name, opts?)` | any consumable, by the `alt` text of its image |
| `potions.find(name, {fresh})` | `{ invId, source: 'sidebar'\|'memory'\|'inventory' }` or `null`; uses nothing |

All use calls resolve (never throw) to `{ ok, used, shared, source?, reason?, message? }`. `used:true` = this call consumed one. `shared:true, used:false, ok:true` = another script's potion already covers the need, nothing consumed. `ok:false` = nothing used (`reason`: `none-available`, `failed`, `no-player`).

Where the id comes from: the live page's Battle Consumables sidebar (`.potion-card[data-inv-id]`), then the id remembered from last time, then `inventory.php`. A stale id that fails is dropped and `inventory.php` is tried once.

Coordination, per potion kind (`stamina`, `hp`, or the item name): callers that arrive while one is being used wait and share its result; across tabs a Web Lock (`core-potion:<kind>`) serialises check-then-use and the time of the last use is kept in `localStorage` (`core:potion:<pid>:<kind>`). A use that finished at or after `opts.since` (epoch ms when YOU noticed the need) covers you; without `since` the last `opts.settleMs` (default 3000) count. `opts.force:true` always consumes one. Requests time out after 15 s so a hung one can't hold the lock. Check `Core.potions` exists before using it if your addon might run under an older Core (Cube Suite does, and keeps its old code as the fallback).

### Modules

`Core.module({ id, name, icon, version, match, deps, early, float, provides, init(Core, ctx) })` · `Core.use(id)` (async) · `Core.get(id)` (sync).
`ctx` = `{ id, store(ns, opts), float(def), log(...), provide(name, fn, meta?) }`. `match` here is a RegExp / string / function; it's separate from the manifest `match`.

### Capabilities (api level 5)

`provides: { 'area.thing.verb': fn | { fn, doc, args, returns } }` (or `(api, ctx) => ({…})`, or `ctx.provide(name, fn, meta)`) on a module offers functions; they register only after `init` succeeded.
`Core.call(name, ...args)` (async; rejects with `err.code === 'NO_CAP'` when nobody offers it) · `Core.cap(name)` (the function or `null`, for sync reads) · `Core.has(name)` · `Core.caps(prefix?)` → `[{ cap, by, doc, args, returns }]` · `Core.when(name, { timeout })` → `Promise<boolean>` · event `caps:changed` `{ by, added }`.
Names are lowercase dotted (≥ 2 parts); the first provider of a name wins. Today: `preset.{gear,crystal,pet}.{list,apply}` and `automator.{status,start,stop,scan}`. Rules, the preset contract and examples: §9, "Capabilities".

### `Core.realm`, `Core.runners`, `Core.store.at` (api level 7)

| Call | |
|---|---|
| `Core.realm.active` / `.pid` | `true` in a runner tab (opened with `?core_profile=<pid>`) and the account it plays |
| `Core.realm.name(x)` | `x` + `@<pid>` in a runner, `x` unchanged elsewhere. Use it for any *browser-wide* name you create yourself (Web Lock, `BroadcastChannel`, a `localStorage` key that is not per player). Core's own names and `navigator.locks.request` are already covered |
| `Core.realm.url(pid, path)` | the address that opens `pid`'s runner: `/robots.txt?core_profile=<pid>&core_path=<path>` |
| `Core.realm.bridge()` | `true` when the loader gave this page the Tampermonkey request bridge |
| `Core.realm.probe()` | asks the bridge for the login page and returns `{ bridge, status, setCookieVisible, headers }`; `setCookieVisible: false` = this Tampermonkey build hides `Set-Cookie`, runners cannot sign in |
| `Core.runners.publish({…})` | merge fields into this tab's status and send it (status only: never pages or settings); Core itself publishes `{ core: { ready, api, frame } }` immediately and refreshes every 10 s |
| `Core.runners.list()` / `.get(pid)` | page/runner contexts heard from in the last 30 s; `get` prefers a runner over a normal page |
| `Core.runners.open(pid, { path, force })` | open that account's runner as a hidden same-origin iframe in the host page; refuses with reason `live-in-your-tab` when that account is already the host page (unless `force`) |
| `Core.runners.view(pid, { name, path, addon })` | foreground the account's iframe; selecting the host PID restores the original page. `addon` waits for `window.__automatorReady` before opening that panel. No return toolbar is inserted |
| `Core.runners.hideView()` | restore the currently viewed runner iframe to its hidden state |
| `Core.runners.close(pid)` | close that account's runner iframe (or ask a legacy top-level runner tab to close itself) |
| `Core.store.at(pid, ns, { def })` | another account's store: the same blob `Core.store(ns)` keeps for that player (`core:<pid>:<ns>`), with `get()`, `set(v)`, `watch(cb)`. A runner (or any tab of that account) takes a `set` up through the browser's `storage` event |
| event `runners:change` | `list` changed |

### `Core.model` and `Core.tx` (api level 6)

Full design, events and failure matrix: §17. Feature-detect with `Core.apiLevel >= 6` (or `Core.model`) and fall back to the `Core.net` path on an older Core.

| `Core.model` | |
|---|---|
| `define(id, { url \| load(ctx), parse(textOrDoc, ctx), scope, maxAge, hardMaxAge, domain, persist, canary, verifyAgainst, verify(mine, other), match, harvest, live, share })` | register what a resource is. `parse` returns a value or `null` (login / maintenance / unreadable: never cached). `id` may be parametrised: `define('mob', { url: (n) => ... })` then `get('mob:Name')` |
| `get(id, { maxAge, force, during })` | `Promise<{ value, epoch, at, stale, error, source }>`. Single flight; waits out an open tx of the resource's `domain` unless `during:true` |
| `peek(id)` | same shape, synchronous, or `null` |
| `feed(id, htmlOrDocOrValue, { source, at, href })` | give the model a page you already hold |
| `stale(idOrIds, why)` | bump the epoch and tell every tab; never refetches by itself (the next `get` does) |
| `snapshot([ids])` | `{ values, epochs, stable }`; retries if an epoch moved while gathering |
| `watch(id, cb)` | `cb({ id, epoch, why, source, remote })`; returns unsubscribe. `'*'` = everything. Also the event `model:changed` |
| `writes(urlRegex, ids, bodyRegex?)` | "a POST to X makes these resources stale". Built in: `stats_ajax` -> stats; `inventory_ajax` -> gear, team; `pet_link_action` / `pet_sigil_action` -> team, links; `power_crystals` -> crystals; `use_item` / `user_heal_potion` -> stats |
| `status()` | `console.table` of resources, epochs, ages and the tx state |

| `Core.tx` | |
|---|---|
| `run(domain, { owner, kind, label, ifBusy, plan, snapshot(t), apply(t), during(t), restore(before, t), verify({phase, before, t}), stale, maxMs, waitMs })` | `kind`: `apply` \| `check` \| `restore` \| `preset` \| `auto` \| `recover`. `ifBusy: 'fail'` (default, returns `{ ok:false, error:'busy' }`) or `'wait'`. Resolves `{ ok, tx, epoch, changed, error, restored, external }`; never throws for a failed apply. Inside, use `t.post(url, params)` (tags the request as yours), `t.step(text)`, `t.get(id)`, `t.cancelled` |
| `busy(domain)` / `idle(domain)` | the open tx (this tab or another) / a promise that resolves when it is over |
| `recovery(domain, fn(journal, t), { verify, stale })` | tell Core how to put an interrupted tx back from `journal.before` |
| `orphan(domain)` / `recover(domain)` / `dismiss(domain)` / `autoRecover(domain, bool)` / `cancel(domain)` / `status()` | orphan handling (§17.4, §17.11) |

Events (all shared across tabs): `model:changed`, `loadout:begin`, `loadout:step`, `loadout:applied`, `loadout:restoring`, `loadout:restored`, `loadout:end`, `loadout:external-change`, `loadout:orphan` (payloads in §17.7).

### Console

`Core.status()` (module table) · `Core.addons.status` (loader state per addon) · `Core.debug = true` (verbose) · `Core.net.cacheSize` · `Core.float.list()`.

---

## 11. Manifest (`addons.json`)

```json
{
  "addons": [
    { "id": "ui-cleanup", "name": "UI Cleanup", "version": "2.2.0",
      "url": "addons/ui-cleanup.js",
      "match": "^/(guild_dash\\.php|game_dash\\.php)",
      "early": false,
      "sha256": "optional hex digest" }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | unique; also the cache key (`core:code:<id>`) and the enable/disable key |
| `url` | yes | absolute, or relative to `addons.json` |
| `name`, `version` | no | display only. **Not needed for updates**: changed files are picked up on their own (§4). Bumping `version` just makes the update apply on the very next load and updates the label in ⚙️ |
| `match` | no | regex string (or array) tested against `pathname + search`. **No match = the addon is skipped on that page: never run, and never downloaded for the first time there** (once saved it is kept fresh, §4). Omit = every page |
| `button` | no | `true` if the addon puts a button on the dock (`Core.float.add`), `false` if it works in the background. **Say it for every addon with a `match`**: a skipped addon cannot show its button, so without this Core only learns it has one after it has run once. It decides where the row sits in ⚙️ (addons with a button first, then the rest) and whether the row has a drag handle. Core also remembers every button it has seen, and the declaration wins over the memory. Changing it does not trigger "Addon list changed" |
| `order` | no | only for an addon with `"button": true` that has not been seen yet: the same number it passes as `order` to `Core.float.add`, so its first position in ⚙️ is already the right one. Otherwise it is placed last among the button addons until its button has been seen once |
| `early` | no | `true` = run at document-start |
| `sha256` | no | refuse to run if the file's hash differs |
| `realm` | no | `false` = never runs in a runner tab. Set on addons that restructure the page or are single-account by nature (today: `ui-cleanup`, `battle-restructure`, `visuals-addition`, `account-switcher`). A runner then holds less: ~6 MB / ~630 DOM nodes / ~90 listeners instead of ~9 MB / ~1385 / ~150 per tab (measured against the fake game, §18). Omit = runs everywhere, as before |

JSON needs doubled backslashes (`\\.`). Entries run in the order listed. "Add by URL" in ⚙️ with an existing `id` overrides that manifest entry in this browser only.

---

## 12. Rules and gotchas

- [ ] **Buttons come from `Core.float`**, never your own `position:fixed` element.
- [ ] **Never add your own scrollbar to a panel.** The modal card is the one scroller, and its scrollbar is hidden. Don't put `overflow:auto` + `max-height` on your top-level content. A bounded inner list (picker grid) is fine but hide its scrollbar too (`scrollbar-width:none` + `::-webkit-scrollbar{display:none}`).
- [ ] **A new modal class must be added to the page scroll lock** in `core.js` (`html:has(.core-modal.show, .pcp-modal.show, …){overflow:hidden}`), or the site's own scrollbar shows behind it and the page scrolls underneath.
- [ ] **Get the player id from `Core.player.id()`.** Some pages (e.g. the event map) have no sidebar, so a hand-rolled lookup returns the wrong id there and your saved data looks empty.
- [ ] **Idempotent DOM work.** `Core.dom.watch` re-runs your function after DOM changes; mark what you've done (`dataset`, a class) and bail out early.
- [ ] **Read through `Core.net` / `Core.pages`**, not raw `fetch` + `DOMParser`, so pages are shared and caches invalidate. (`fetch` is fine for POSTs the site itself would make; `Core.net.post` is nicer.)
- [ ] **Changing the player's gear / pets / crystals goes through `Core.tx.run('loadout', ...)`** once the preset addons implement it (§17.5), so a human click, the automator and another tab cannot interleave. Until then keep your own busy flag, and feature-detect (`Core.apiLevel >= 6`) rather than depend on it.
- [ ] **A page that several addons read belongs in `Core.model`**, parsed once; never add another private parser or cache for `stats.php`, `inventory.php`, `pets.php`.
- [ ] **Return results from functions, not through module-level variables** (the `lastSay` bug in gear-presets let a second call clobber the first one's result).
- [ ] **Saved data goes in `Core.store`.** Pass `key` if you must keep an old key.
- [ ] **Don't touch `hide_dead_monsters` / `show_dead_bosses_only` cookies directly.** Use `Core.cookies.withMode`.
- [ ] **No `window.confirm`-style blocking when you can avoid it.** Prefer `Core.ui.modal` (the existing addons still use `confirm` in places).
- [ ] **Scope CSS.** Prefix your class names (`ma-…` for "my addon") and inject once via `Core.ui.css('my-addon', '…')`.
- [ ] **`early: true` means no `<body>` yet.** Wrap DOM access in `Core.dom.ready` / `Core.dom.when`.
- [ ] **Limit where it runs** with `match` in the manifest; it saves a download and avoids stray work on other pages.
- [ ] **Everything must work after a reload twice**: first load downloads, later loads run from cache.
- [ ] **Never put secrets in an addon.** It's a public file.
- [ ] **Go easy on the server.** Use the cache (`ttl`) and don't poll faster than you need.

- [ ] **Your addon may run in several tabs at once, one per account.** Never name a Web Lock, channel or global `localStorage` key without `Core.realm.name(...)`; keep per-player data in `Core.store` (already per player). Do not read the user's own tab's state and assume it is "the" state.
- [ ] **A runner is not the page the user looks at.** If your addon only changes layout, set `"realm": false` in the manifest. If it drives the game (attacks, potions, scans), it must work with no visible UI.
- [ ] **No native navigation in a runner.** `location.href = '/battle.php'` carries the *other* account's cookie. Use `Core.realm.url(pid, path)` (or let the runner's link guard keep it inside); for a request use `Core.net` / `fetch`, which a runner routes through its own jar.
- [ ] **Do not write big shared keys from a runner** (`coreboot:code`, addon copies): they are shared by every tab and the 5 MB quota.

Learned the hard way:

1. **Player id.** Most pages have `.side-drawer a[href*="player.php?pid="]`; the event map has no sidebar. `Core.player.id()` tries sidebar → `window.expPotionSettings.userId` → `#ecConfig` JSON `userId` → last seen id (`core:lastPid`) → `'default'`. A hand-rolled lookup made presets look empty (saved to `_default`).
2. **Dock placement.** The dock sits level with the site's buttons (`bottom:17px`), slides left in 4 px steps to clear fixed elements, and **stacks above** them on narrow screens (~390 px). It inspects small fixed *groups* (e.g. a column of zoom buttons) and ignores overlays/drawers (≥60% of the viewport). It must never run off-screen.
3. **Slow start / stale updates.** An old loader ignored a saved copy whose URL differed and waited out an 8 s fetch per addon (the "20 seconds"), and only re-checked every 10 minutes. Never reintroduce a network wait on the warm path.
4. **Silent long work looks stuck.** Apply on an already-matching team once re-read every link and sigil one request at a time with no step shown, and no request had a timeout. Show a step for anything slow and time out requests (`fetchTO`, `CFG.REQUEST_TIMEOUT_MS`).
5. **Page scroll.** Hidden modal scrollbars are not enough: the site's own scrollbar stayed visible beside the modal and the page scrolled underneath. Fixed with the `html:has(.core-modal.show, …){overflow:hidden}` lock plus `overscroll-behavior:contain` (needs Chrome 105+/Safari 15.4+/Firefox 121+; iOS not verified).
6. **"Not applicable" is not "updated".** An addon that doesn't match the page is never downloaded; don't flag it as an update.
7. `ui.css` before `<head>` exists defers until the DOM is available.

---

## 13. Site knowledge (from real pages)

**Floating-button style to copy** (site's `.quickset-drawer-trigger` / `.battle-drawer-trigger`): `display:flex; align-items:center; justify-content:center; gap:6px; background:#24263a; border:1px solid #2f324d; box-shadow:0 10px 24px rgba(0,0,0,.6); border-radius:12px; color:#fff; cursor:pointer; font-weight:700; font-size:14px; line-height:1.2; padding:10px 12px`; `:active{transform:scale(.97)}`; they sit at `bottom:17px` (⚔️ `right:120px`, 🧪 `right:65px`). The round ones: chat 💬 `right:14px;bottom:14px` 46px circle `#2a2b3a`; ☰ `left:14px;bottom:14px`.

**Top bar** (`stats.php` and the other pages with site chrome; this is what `Core.me` parses): `.gtb-inner` > `.gtb-left` with `.gtb-stat` blocks (`.gtb-icon`, `.gtb-label`, `.gtb-value`). Stamina: `#stamina_span` holds the current value and the same `.gtb-value` text continues " / 6,890" (max); `#stamina_timer` shows "⏳ 21:08" (mm:ss to the next regen) and its `title` is "Next +383 at the top of the hour" (the regen amount). The hour is the SERVER's local hour. Gold: the `.gtb-stat` labelled "Gold", value abbreviated like `3746394.603K` (K/M/B/T). `#server_time` has `data-epoch` (seconds, the moment the server rendered the page; the text then ticks by script) and `data-tzoff` (seconds east of UTC, e.g. 19800 = +5:30). Right side: `.gtb-level` "LV 5671", `.gtb-exp-top` second span "175,046,828 / 201,072,500", `.gtb-exp-fill` `style="width: 87%"`. There is also a Gems stat and a Buffs button (not read). The pid is not in the bar; it comes from the side drawer link (`Core.player.id()`).

**Keep-alive facts (from the owner's Ascension Assistant v3.7.0 and Cube Suite v2.7.8):** both hold a never-resolving `navigator.locks.request(name, {signal}, () => new Promise(()=>{}))`, run a 20 Hz oscillator at gain 0.001 and a loopback WebRTC data channel; the Assistant picks the one working tab with a Web Lock (`ifAvailable` to try, `steal` to take over, a queued request that is granted when the holder dies). These make a hidden tab far less likely to be frozen or discarded, but browsers give no guarantee, and the tests only use mocks; real behaviour has to be watched in Chrome. Audio only runs after the browser allows it (a click in the tab is enough).

**Login flow (runners): NOT confirmed on the real site.** The runner signs in the way the Account Switcher does: read the login form on a signed-out page (`#login-container`), fill it, post it, then fetch `/stats.php` through the jar. The earlier model that the form carries a CSRF token comes from the test fake, not from a real capture. `Core.realm.probe()` shows whether `Set-Cookie` is visible to the bridge, but which login flow the real site accepts (form with a token, or a blind `POST /signin.php`) has to be checked once in a real browser.

**CSRF facts:** `pets.php` declares `const PET_SIGIL_CSRF = "…"` (readable by bare name from page scope; a page fetch + regex refreshes it); sigil replies carry `csrf_token`; pet link replies carry `csrf`; an expired sigil token replies `{status:'error', code:'csrf_expired', message:'Security token expired…'}`. Many pages set `window.expPotionSettings = {userId, csrf, items}`.

**Site CSS palette** (for reference only; see §5): dark card `#171923`, border `#2B2D44`, row `#12131a`/`#232437`, primary `#4b5ef5`, soft `#2a2b3a`/`#3b3d55`, success `#4caf50`/`#2ecc71`, danger `#e74c3c`, dim text `#9aa0b8`, text `#e0e4ff`.

**pets.php** (`/pets.php?team=attack|pvp_attack|defense`): sections titled "PvE Attack Team" / "PvP Attack Team" / "PvP Defense Team" and "🐾 Pet Inventory". Cards: `.slot-box.pet-card[data-pet-inv-id]` (+ `pet-card-legendary|epic|mythical`), `.pet-img-wrap img`, `.pet-stars-overlay`, `.pet-level`, `[data-attack]`, `[data-defense]`, `.pet-race b`, equipped cards have `unequipPet(slot)`, inventory cards `showEquipModal(id,'pet')`. **Sigil panel per card:** `.pet-sigil-slot.attack|defense|elemental` with `.filled` or `.empty-slot`; filled ones contain `.pet-sigil-copy b` (name) and `img` in `.pet-sigil-orb`; click calls `openPetSigilModal(petInvId, slotType)`. Endpoints: `GET pet_sigils_ajax.php?pet_inv_id=&slot_type=attack|defense|elemental` → `{status:'success', slot_label, pet:{name}, current, options:[{item_id,name,image_url,attack,defense,element,owned,equipped,available}], csrf_token, user_id}`; `POST pet_sigil_action.php` (`action=equip|remove`, `pet_inv_id`, `slot_type`, `item_id`, `csrf_token`; `data.code === 'csrf_expired'` means refetch). Links: `GET /pet_links_ajax.php?pet_inv_id=` and `POST /pet_link_action.php`. Equip/unequip pets: `POST inventory_ajax.php` (`action=equip_pet|unequip_pet`, `team`, `slot_id`, `pet_inv_id`) returns `OK`. Elemental orb copy on the page: "Overrides this pet's element to X while keeping its Element Rate". The page reads `const CURRENT_TEAM`, `PET_SIGIL_CSRF`, `PET_SIGIL_USER_ID`.

**Other pages:** `stats.php` has the full site chrome (topbar, side drawer, chat, quick-set + battle drawers). `event_page.php?event=11` (the Black Crown map) has no site chrome; it carries `<script id="ecConfig" type="application/json">{"userId":…}`. Many pages set `window.expPotionSettings = {userId, csrf, items}`. `power_crystals.php`, `inventory.php?set=attack|pvp_attack|defense`, `pets.php`, `stats.php`, `pvp.php`, `battle_pass.php`, `guild_dash.php`, `game_dash.php` are read via `Core.pages.*`.

---

## 14. Pets: sigils, orb, Equipped badge, apply

In `pet-presets.js`: `SIGIL_SLOTS = ['attack','defense','elemental']`, `SIGIL_LABELS`, `SIGIL_EMPTY_ICON`, `SIGIL_NONE()`, `sigilSlotOf(el)`. A preset stores `sigils: { <petInvId>: {attack, defense, elemental} }` (item ids) and `meta.sigils[itemId]` (name/image). **A missing slot key means "don't touch"** (that is how old presets stay safe). Capture (`captureCurrentToPreset`) loops `SIGIL_SLOTS` calling `fetchSigilInfo`. Restore (`restorePresetToTeam`) runs `sigilRemovalPass` (take off what shouldn't be there) then `sigilEquipPass`, using `findSigilHolder` / `findAllSigilHolders` for items worn by pets outside the preset (forced take-over, `CFG.FORCE_SIGILS`, default true; `CFG.TAKE_FROM_OTHER_TEAMS` for pets). DOM scanners (`scanSigilWearers`, `readCardSigilNames`, `collectSigilWearers`, `presetSigilsMatch`) classify slots by CSS class via `sigilSlotOf`; `installSigilOverride` hooks the page's own sigil modal. Editor chips: `buildSigilLayer` makes `.pp-sigil-layer` with two rows (`.pp-sigil-row`): row 1 = C, row 2 = A B; `pickerSigilChip` + `.pp-picker-sigil-line` mirror this in the link picker; `openSigilChooser` is the chooser dialog. To add another slot type: add it to the constants, give it a chip class/icon, and add a mock for it in your pets test page plus a test case.

**Equipped badge** (`computeEquippedMap`, `presetMatchesLive`, `sigilEntryMatches`): a preset row shows "Equipped · PvE Attack / PvP Attack / PvP Defense" only when that live team matches the preset **exactly**: same pets in the same slots, the same Link 1/2 pets, and the same Attack sigil, Defense sigil and Elemental Orb on every pet the preset describes (mains and their linked pets). Anything different, or unreadable, means no badge. All three teams are checked from any page, and a preset live on two teams shows both. A slot key the preset never recorded is not compared (so presets saved before the orb existed still show). A wanted item whose name can't be looked up counts as a mismatch. Live data comes from the team pages (team and inventory cards render their sigil panel), with `pet_links_ajax.php` for links and `pet_sigils_ajax.php` as a fallback for pets not on the page. The panel re-checks (forced) when opened and after applying.

**Apply** (`restorePresetToTeam`): reads all three team pages, then **checks `presetMatchesLive` first** and reports "already matches" immediately if so. Otherwise: unequip/pull pets, free linked pets, equip, then the "Checking links" and "Checking sigils and orbs" steps. Requests use `fetchTO` (30 s timeout).

---

## 15. How to work on a change, what is verified, ideas

1. Read the relevant code (grep first; the addons are huge). Prefer **exact-match patches** (`str.replace` with an `assert old in s`) over rewrites. Never touch logic you were not asked to touch.
2. `node --check` every changed JS file.
3. Reproduce the user's problem or write the new behaviour as a test **first when practical** (`tests/coord.test.js` covers `Core.model` / `Core.tx` and runs with plain `node`; for everything else there is no harness in the repo, so small jsdom scripts for logic and Playwright/Chromium for layout and scrollbars work well, with `--hide-scrollbars` turned off so classic scrollbars are measurable), and confirm a test fails on the old code (run it against the old file). The owner values proof that the test can catch the bug. If the old code can't be exercised by the test (different DOM or API), say so instead of claiming it proves the bug.
4. Run the tests. Look at screenshots for anything visual.
5. Bump versions (`version:` in `core.js` if Core changed; `addons.json` is optional for addons, see §4). Update `README.md` (basic!) and this guide if behaviour or API changed.
6. Rebuild the zip, send the changed files, and say which of them the user must push.
7. Final message: what changed; what was verified and how; which file(s) to push; what is **not** verified.

Environment notes for a Linux sandbox: Playwright + Chromium are usually available (`/opt/pw-browsers`); `pip install` needs `--break-system-packages`; `jsdom` via `npm i`.

**Verified vs not verified**

**Verified** (headless Chromium + jsdom, mock pages from the real CSS/markup): loader (incl. self-updating Core bootstrap, manual update check, skipped-addon handling), float API, page scroll lock, dock style identical to the site's quick-set button, dock placement at 320–1280 px on two page types, single scroller, hidden scrollbars, crystal preview, pets capture/restore/forced take-over/old-preset safety/editor layout with the orb, GitHub URL normalisation, offline saved-copy fallback, player-id on sidebar-less pages.

**Verified, coordination (Core 3.17.0):** 26 checks in `tests/coord.test.js` (fake server, `navigator.locks`, `BroadcastChannel`, `localStorage`, several simulated tabs: single flight, write rules, canary, login pages, cross-tab adoption, tx event order, crash and orphan recovery, races, external changes, logout, per-player journals), plus a jsdom boot of the real `core.js` that defined a resource, read it and ran a tx. The step 0 addon edits (battle.js watcher, gear-presets result, helper aliases, `Core.net.fetchText` refetches) were syntax-checked only.

**NOT verified** (no live access): real equip/restore round-trips on the live server (including the step 0 edits above, and `Core.tx` against the real site); the site's real CSP; `event-core.css` (only layout approximated); the real HTML of `power_crystals.php`/`inventory.php` (crystal/gear scanners are the user's original, unmodified logic); real Elemental Orb behaviour server-side (restrictions such as pet level are unknown; the addon surfaces the server's error text); how things look with the real pet artwork. Say so when relevant.

**Ideas not done (only if the owner asks)**

The rest of the coordination plan (§17.9 steps 2 to 6): `stats` through the model, the engine, `loadout.*` participants, auto mode, the dedupe sweep. 

A changelog panel in ⚙️; owner tooling to hash (`sha256`) addons automatically; gear presets for any new site slot types; making the first-load battle page flash-free.

---

## 16. Brief for an AI that is writing an addon

Paste this block, then describe what you want.

```
You are writing an ADDON for "Core", a Tampermonkey-based loader for demonicscans.org.
An addon is a plain .js file (no ==UserScript== header, no imports). The variable `Core` is in scope.
It runs in page scope on the pages matched in addons.json.

UI RULES
- Floating button + panel: Core.float.add({ id, title, icon, order, width, render(el, Core, api), onShow, onHide })
  (button only: { id, title, icon, order, onClick }). `order` lower = further right; use 40–800. Never create your own fixed button.
- Dialogs/menus/toasts: Core.ui.modal({id,title,body,actions}).open(), Core.ui.menu(anchor, items), Core.ui.toast(msg, ok).
- Build DOM with Core.ui.h(tag, props, ...kids) and Core.ui.btn(label, kind, onClick).
  Classes in panels: core-btn[-soft|-success|-danger], core-input, core-row, core-dim, core-empty, core-err, core-pill.
- Several tabs, one job: Core.tab.join(name,{onMain,onIdle,keepAlive:true}); tell other tabs things with Core.emit(evt,data,{shared:true}). Background tabs: Core.keepAlive.start() only in the tab that must keep running. Lowest level: Core.lock.hold/elect. Never start your own AudioContext/RTCPeerConnection/Web Lock keep-alive.
- Player numbers (stamina, level, exp, gold, server time, pid): Core.me.get(), never your own DOM reads, and never write the top bar yourself: tell Core.me (apply / addExp / fromAttack / ingest) so every addon and tab agrees. CSRF tokens: Core.csrf (register a source once, then Core.csrf.post). On a page without the site's top bar, Core.me.get().stale is true.
- Never give the top-level panel its own overflow/scrollbar (the modal card scrolls). Get the player id from Core.player.id().
- Prefix your own CSS classes; inject once with Core.ui.css(id, text).

DATA RULES
- Read site pages with Core.pages.inventory(set) / pets(team) / crystals() / stats() / pvp() / quests() / battlePass() / dungeons()
  or Core.net.fetchText/fetchDoc/fetchJson(url,{ttl,force}). They are cached and shared. Never write your own fetch+DOMParser loop.
- POST with Core.net.post(url, params). Observe the site's own fetches with Core.net.watch(regex, cb).
- Shared parsed pages: Core.model.define / get / peek / watch (api 6; check Core.apiLevel >= 6). Changes to gear / pets / crystals: Core.tx.run('loadout', {...}) (api 6, once the preset addons support it). Spec: REFERENCE.md §17.
- Save data with Core.store(ns, { def, key? }) -> { get, set, update, watch } (per player, synced across tabs).
- Monster-cookie-dependent fetches go through Core.cookies.withMode('alive'|'dead'|'all', fn).
- DOM changes: Core.dom.watch(fn) (must be idempotent), Core.dom.when(selector), Core.dom.ready. No own MutationObserver on document.
- Events between addons: Core.on / emit; state: Core.state; dependencies: Core.module({ id, deps, float, init }) + Core.use(id).
- Using another addon's function: `await Core.call('area.thing.verb', ...args)` (check `Core.has(name)` first; `Core.caps()` lists what exists). Offering one: `Core.module({ id, provides: { 'area.thing.verb': { fn, doc, args, returns } }, init })`. Names lowercase dotted; return `{ ok, message }` instead of throwing; never open a confirm() from a capability. Preset addons must offer `preset.<kind>.list` () -> [{id,name}] and `preset.<kind>.apply` (id, { silent, target }) -> Promise<{ok,message}> (see §9, "Capabilities").

DELIVER
1. addons/<id>.js
2. the addons.json entry: { "id", "name", "version", "url": "addons/<id>.js", "match"?: "regex string with doubled backslashes", "early"?: true }
Keep it one file, no external libraries, no localStorage keys outside Core.store, and state any page selectors you are assuming
so I can check them against the real HTML.
```

---

## 17. Coordination: `Core.model`, `Core.tx` (api level 6) and the plan

**Status (Core 3.17.1).** Built: §17.3 `Core.model`, §17.4 `Core.tx`, §17.6 the `build-engine` addon (gear + pets + links; not crystals), the
lane wrappers around the three preset addons' applies (§17.5, partly), and the automator's use of all of it (§17.12). `tests/coord.test.js` (26 checks) covered
`Core.model` / `Core.tx` at 3.17.0; it was not re-run after the 3.17.1 edits, and the file was not in the export they were made from, so re-run it before releasing.
**Not built:** the `loadout.<kind>.snapshot/apply/restore/verify` capabilities of §17.5 (the engine has its own driver), moving `Core.me` / battle.js onto the `stats`
model, the step 6 dedupe sweep. The block lives in `core.js` between `// >>> core-coord:begin` and `// <<< core-coord:end` and only touches the `env` object it is given,
which is how the test loads it on its own.

**What was run, honestly.** `tests/plan.test.js` (11 checks) and `tests/auto-build.browser.js` (6 checks, real Chromium) pass. The engine tests passed 20 of 20 in the
session that fixed the relic parser and the unknown-boss error; they need jsdom and were not re-run afterwards. Everything runs against `tests/lib/game.js`, a fake
server built from the selectors the addons read. **Nothing has been run against the live game.**

Goal: the addons behave like one script. One reader per page, one writer lane per domain, every state change announced,
every write journaled, nothing correct only because a timer happened to fire.

How to read this: **Verified** = read in the source (`core.js` 3.16.0 / api 5, the addons as in `main` today). **Design** = proposal (sections marked IMPLEMENTED are built in Core 3.17.0; DESIGN ones are not).

### 17.1 Findings (verified in the source before the step 0 changes)

| # | Finding | Where | Why it matters |
|---|---|---|---|
| F1 | `battle.js` installs its own `window.fetch` wrapper (`installAttackResponseWatcher`), while Core already proxies `fetch` and offers `Core.net.watch(re, cb)` for exactly this. Two wrappers stack on every request. | battle.js ~467 | Fragile (load order), duplicates Core. |
| F2 | `stats.php` is parsed in at least four places with different retry/stale rules: `Core.me` (top bar numbers via `net.onText`), `battle.js` (`readStatsPage`, own cache `playerRemoteStats`, own 30 s retry, own `no-store` fallback fetch), `stat-autobuilder` (`Core.pages.stats` + own parser), and the optimizer userscript. | core.js ~1696, battle.js ~2374, stat-autobuilder | They can disagree at the same instant; battle.js also re-requests what Core.net already holds. |
| F3 | Raw `fetch()` GETs that bypass `Core.net` (no in-flight sharing, no cache, no harvest by `Core.me`): battle.js 3, pet-presets 4, gear-presets 1, crystal-presets 2, ui-cleanup ~12, cube-suite 3. Many are "re-fetch my own page" (`location.href`). Raw POSTs are still seen by Core's fetch proxy, so invalidation rules still fire. | all of them | Wasted requests; the shared cache never learns what these pages saw. |
| F4 | **No writer is coordinated.** gear-presets uses `presetOpBusy`, pet-presets `presetBusy`, crystal-presets `pcpPostBusy`, the automator its own `Lane`: all in-tab flags. None takes a Web Lock, none journals, none announces begin/end. gear-presets does not verify after applying. Only stat-autobuilder uses `Core.lock`. | gear-presets ~539, pet-presets ~1659, crystal ~235 | The automator and a human clicking a preset, or two tabs, can interleave equips. A tab closed mid-apply leaves a half build and no record. |
| F5 | gear-presets `apply()` returns its result through a module-level `lastSay`; `cancelRun` is module-level too. | gear-presets 365, 1174 | A second call can clobber the first one's result. |
| F6 | gear-presets identifies items by **name** (`catalog[desiredName].invId`). Two same-name pieces with different ATK/DEF are ambiguous; the optimizer matches name + ATK + DEF. | gear-presets ~565 | An optimizer plan cannot be expressed through presets as they are. |
| F7 | The preset contract is only `preset.<kind>.list` and `.apply(id, {silent, target})`. There is no snapshot, restore, verify, or apply-from-spec. Crystal's apply has no `target`. | the three `provides` blocks | Presets can't be used for ad hoc builds or for restore. |
| F8 | Three overlapping "who refreshes, how often": ui-cleanup `dashboard-live` (`setInterval`, `game_dash.php`, its own cross-tab leader/clock), `Core.me.sync`, and automator `Me.refresh` (wave page / dash). Core already has `Core.tab` and `Core.lock.elect`. | ui-cleanup ~3513, ~5425 | Duplicate polling, drift. |
| F9 | `guild_dungeon.php` is fetched and parsed by ui-cleanup (raw, 4 refs), cube-suite (raw, 2) and the automator; `game_dash.php` by ui-cleanup (6), cube-suite, automator and Core. | grep matrix | Same pages, three parsers, no shared cache. |
| F10 | Helpers Core already exports are redefined: `esc` (battle 9, ui-cleanup 33, gear/pet/crystal 3-4 each), `sleep` (automator 14, cube 21, stat-autobuilder 4), `parseNum`/`fmt`, own timeout wrappers (pet-presets, automator, stat-autobuilder), player id from the DOM (cube-suite). `Core.esc/sleep/fmt/parseNum/player.id` exist. | `Core = {...}` export | Cosmetic, but every copy is a place to drift. |
| F11 | The repo's `automator.js` is 1.1.0; the working copy is 1.7.20 (and `addons.json` lists 1.1.0). | addons.json | The repo copy is stale. |
| F12 | Good already: `Core.net.invalidateOn` rules (inventory_ajax, pet_link_action, use_item, power_crystals) with cross-tab broadcast; in-flight sharing per URL; `Core.potions.coordinate` (flight + lock + "covered since"); `Core.auth.pageState` + `addDetector`; account-switcher calls `Core.net.invalidate()` then reloads. | core.js | This is the pattern to generalize, not replace. |

Not a problem: battle.js / ui-cleanup / cube-suite use plain `localStorage` for UI preferences (panel collapsed, etc.), which is fine per device.

---

### 17.2 Principles

1. One reader per resource: a page is parsed in exactly one place; everyone gets the parsed value.
2. One writer lane per domain (`loadout`), enforced by a cross-tab Web Lock.
3. Every state change is an event carrying an epoch.
4. Every write is a transaction with a journal. Journal open + lock free = orphan.
5. Timers are safety nets, never the correctness mechanism.
6. Addons never hard-depend on each other: feature-detect (`Core.apiLevel >= 6`, `Core.has('x')`), fall back to today's behavior. (`deps` makes an addon skip itself; use it only when truly required.)
7. Core stays game-agnostic: it holds mechanics; addons register what a resource means.

---

### 17.3 Core.model (IMPLEMENTED, apiLevel 6)

```
Core.model.define(id, {
  url | load(ctx),            // default load = Core.net.fetchText(url)
  parse(textOrDoc, ctx),      // -> value | null (null = login/maintenance/unreadable: never cached)
  scope: 'player',            // keyed by Core.player.id()
  maxAge, hardMaxAge,         // soft / safety cap
  verify(mine, otherValue),   // optional canary check against another resource (see below)
  verifyAgainst: 'stats',
})
Core.model.get(id, { maxAge })     -> Promise<{ value, epoch, at, source }>   // single-flight; waits out an open loadout tx unless { during:true }
Core.model.peek(id)                -> { value, epoch, at, stale } | null      // sync
Core.model.feed(id, srcOrValue, { source, at })                              // harvest from a page you already hold
Core.model.stale(idOrIds, why)                                               // bump epoch, broadcast; never refetches by itself
Core.model.snapshot([ids])         -> Promise<{ values, epochs, stable }>     // retries if an epoch moved while gathering
Core.model.watch(id, cb)           -> unsubscribe                             // cb({ id, epoch, why, source })
Core.model.status()                                                           // console.table: resources, epochs, ages, open tx, lock holder, journal
```

- Epoch: a per-resource Lamport counter (`max(local, received) + 1`), so tabs order changes without a shared clock.
- Cross-tab: on change, the parsed value (small JSON) goes over `core-bus` with `{shared:true}`; other tabs adopt it if newer. No second tab refetches what a first tab just read.
- Harvest: Core registers a `net.onText` hook per defined `url`; any real fetch of that page, by any addon, is parsed once and fed.
- Staleness never fetches: the next `get` does. No request storms.
- A `null` parse (login page, maintenance, Cloudflare) keeps the last good value and marks `error`; it never poisons the cache (`Core.auth.pageState` decides).

#### Freshness classes

| Class | Examples | Valid until | Safety |
|---|---|---|---|
| live | `stats` | ~60 s, or a write / level change | also the canary |
| stable | `gear`, `team`, `links`, `relics`, `class` | marked stale by a write rule | `hardMaxAge` ~30 min, plus canary |
| static | `mob:<name>` | ~24 h | marked stale if observed values disagree |

#### Canary

`stats.php` already carries ATK/DEF, equipment ATK, pet ATK, element and level (battle.js reads them). When `stats` is loaded, each resource with `verifyAgainst:'stats'` runs its `verify(mine, statsValue)`. A mismatch marks it stale. This catches writers Core has no rule for (gear upgrades, anything new) within one stats read.

#### Write rules

`Core.net.invalidateOn` keeps working and now also calls `Core.model.stale`. Add: `stats_ajax.php` -> `stats`; `inventory_ajax.php` -> `gear`, `team`; `pet_link_action.php`, `pet_sigil_action.php` -> `team`, `links`; `power_crystals.php` -> `crystals`. Addons can register their own (`Core.model.writes(re, ids)`).

---

### 17.4 Core.tx (IMPLEMENTED): transactions with a lock and a journal

```
Core.tx.run('loadout', {
  owner, kind,                 // 'apply' | 'check' | 'restore' | 'preset' | 'auto' | 'recover'
  label, ifBusy: 'wait'|'fail',
  snapshot: async () => json,  // "before"
  apply: async (t) => {},      // t.step(text), t.cancelled, t.post(url, params)  (tagged request)
  during?: async (t) => any,   // kind 'check': the Slash
  restore: async (before) => {},
  verify: async () => ({ ok, why: [] }),
  stale: ['gear','team','stats'],
}) -> Promise<{ ok, tx, epoch, changed, error, restored }>
Core.tx.busy('loadout')   -> { tx, owner, kind, since } | null
Core.tx.idle('loadout')   -> Promise
Core.tx.recovery('loadout', fn)   // who knows how to restore an orphan
```

Sequence: take Web Lock `core:tx:loadout` (fail-fast or wait) -> write journal `{id, pid, owner, kind, status:'open'}` -> `begin` -> `snapshot()` into the journal -> `apply` -> `applied` -> (check: `during`, `restoring`, `restore`, `restored`) -> `verify` -> mark `stale`, re-read the canary -> close journal -> `end` -> release.

- `end` carries `ok:true` only after verification passes. Otherwise `ok:false`, the journal stays open and Core tries `restore` once.
- Journal lives in `Core.store('tx:loadout:' + pid)`. It is per player: an orphan from account A is never restored on account B.
- **Orphan detection:** the Web Lock is released by the browser when a tab dies. On load, on `auth:signedin`, and on `module:ready`, Core checks: journal open + lock available -> emit `loadout:orphan {journal}`. If a recovery handler is registered it is offered/run; otherwise it waits for one.
- **External change:** writers use `t.post`, which tags requests. A write-pattern POST seen while a tx is open that no `t.post` sent raises `loadout:external-change`; the writer verifies early and replans once, or aborts. Raw-`fetch` participants can't be tagged, so for them verification is the safety net (stated limit).
- **Logout / maintenance mid-write:** tx ends failed, journal stays; `auth:signedin` triggers the orphan check.
- **Cancel:** `t.cancelled`; the journal still gets closed with what was done.
- **No snapshot (3.17.1):** a tx that fails before it has a `before` has nothing to restore, so its journal is closed. Before, it stayed open and the lane refused every later tx as an orphan.
- **`raw: true` (3.17.1):** for a writer that uses plain `fetch` and cannot tag with `t.post` (the preset addons). Same-tab writes seen by the fetch hook are then not \"external\"; another tab's writes still are.

---

### 17.5 loadout.* participants and the preset addons (PARTLY BUILT)

**Built (3.17.1):** `gear-presets`, `pet-presets` and `crystal-presets` wrap the body of their existing `preset.<kind>.apply` in `Core.tx.run('loadout', { kind: 'preset', raw: true, ... })`. A human click, the automator and the engine can no longer interleave, and every apply announces `loadout:begin/end`. They are thin wrappers: the apply code is unchanged. **Not built:** the `loadout.<kind>.*` capabilities below.


Today's contract (`preset.<kind>.list/apply`) stays unchanged. Add, per kind:

```
loadout.<kind>.snapshot(target?)   -> json          // exact state: gear by invId + name + ATK + DEF; pets: mains, links, sigils
loadout.<kind>.apply(spec, {t})    -> Promise<{ ok, message }>   // from a spec, not a saved preset id; uses t.post / t.step
loadout.<kind>.restore(snapshot, {t})
loadout.<kind>.verify(spec)        -> { ok, why[] }
```

- gear and pet implement all four. crystal implements them later (the engine does not need crystals).
- Existing `preset.<kind>.apply` becomes `Core.tx.run('loadout', { kind:'preset', ... })` around the same code. Result: a human click and the automator can't interleave, and every apply announces `loadout:begin/end`.
- gear spec identifies items by `invId` (F6). Name-only presets keep working.
- Fix F5 while there: return the result from the function, not through `lastSay`.
- Until gear/pet implement `loadout.*`, the engine ships its own driver (ported from the optimizer's `swDiff` / `lbGearPlan` / `lbApply*`) registered as the same capability names. When presets implement them, the engine's copy is deleted. Consumers only ever see the names.

---

### 17.6 Engine addon `build-engine` (IMPLEMENTED, v1.0.1)

**As built:** `addons/build-engine.js`, registered in `addons.json` (`button:false`, no `match`). It offers `build.predict`, `build.best`, `build.apply`, `build.revert`, `preset.best.list` (one preset, id `best`) and `preset.best.apply(id, { target, threshold?, mode?, silent? })`. It reads the pages it needs through `Core.model` and equips through `Core.tx('loadout')` with its own journal recovery. **It searches gear, pets and pet links. It does not search crystals.** The optimizer's panel, mob crawl and PvP tab are not ported; mob stats are read one boss at a time. The optimizer's author gave permission to use its code here, so the engine contains the calculator as it is (marked ENGINE in the file) and §17.11 item 1 is closed.
`build.best` returns `{ ok, best: { sel, result }, current: { sel, result }, gainPct, changes[] }`, where `sel = { mains[3], link1[3], link2[3], gear: { Slot: name } }`. It changes nothing; `preset.best.apply` skips the swap when the gain is under the threshold (default 2%). The design notes below are the original plan.


- No `match` (loads everywhere), `button:false`, no `deps`.
- Provides: `build.predict(mob, build?)`, `build.best(mob, {mode, rules})`, `build.apply(plan, {silent})`, `build.revert()`, `preset.best.list`, `preset.best.apply(id, {target})`.
- Resources it defines: `gear`, `team`, `links`, `relics`, `class`, `mob:<name>`.
- **Mob stats are lazy and by name.** Wave cards give ATK/DEF/HP only; petDef, eqDef, element and effect come from the mob's battle page (one request). Persistent store `build-engine:mobs`, ~24 h. Harvested for free from: battle.js (live page / monster modal), the automator's loot scan, any `battle.php` through `net.onText`. Dungeon mobs / Generals / observed petDef: keyed by monster id, short life. No gates/olympus/wave/dungeon crawl; a manual "scan all" stays optional.
- **Links:** read only the three team mains' links; others on demand.
- **Result cache:** keyed by (epochs of stats/gear/team, mob, mode); cleared by `watch`. The search is pure CPU.
- **Calibration:** reads `veyra_calibration`, `veyra_mob_pen`, `veyra_mob_observed` if present (as battle.js does); defaults otherwise.
- **Auto mode (automator):** `Presets.ensure` already calls `preset.<kind>.apply(id, {silent})`; pass the boss as `target` (monsterId, name, atk/def/petDef/eqDef/element). Swap only if gain >= threshold (default 2%) and apply through `Core.tx`. The automator pauses swings between `loadout:begin` and `loadout:end`. Dungeon and General mobs stay on saved presets (approximate).
- **Access check:** the optimizer userscript gates its numbers behind a guild check. The engine either keeps that check or is built with the author's permission; see open decisions.

#### One boss switch, end to end

1. Automator -> `build.best(mob B)`. Engine `snapshot(['stats','gear','team'])`. If `stats` < 60 s and nothing is stale: 0 requests, result from cache.
2. Gain above threshold -> `Core.tx.run('loadout', ...)`: lock, journal, equips through `t.post`, verify, ~3 reads (stats, gear, team). Epoch advances.
3. Other tabs get `model:changed` with the new values. battle.js re-renders without a request.

---

### 17.7 Events (all `{shared:true}`)

| Event | Payload | Meaning |
|---|---|---|
| `model:changed` | `{ id, epoch, why, source }` | a resource changed or went stale |
| `loadout:begin` | `{ tx, owner, kind, label, plan }` | hold swings, grey attack buttons |
| `loadout:step` | `{ tx, i, n, text }` | progress |
| `loadout:applied` | `{ tx, changed }` | the build is on; check's Slash may run |
| `loadout:restoring` / `loadout:restored` | `{ tx }` | check/undo going back |
| `loadout:end` | `{ tx, ok, epoch, changed, error? }` | only after verification |
| `loadout:external-change` | `{ tx, url }` | something else wrote during a tx |
| `loadout:orphan` | `{ journal }` | an interrupted tx was found |

---

### 17.8 Failure matrix

| Situation | Behavior |
|---|---|
| Tab dies mid-apply | lock released by the browser; next load finds journal open + lock free -> `loadout:orphan` -> recovery restores `before` |
| Second tab writes at the same time | lock: `ifBusy:'fail'` for the automator (skip, don't queue a stale swap), `'wait'` for a human |
| User changes gear by hand mid-tx | `loadout:external-change`; verify early; replan once or abort |
| Logout / Cloudflare / maintenance | parse returns null, last good value kept; tx ends failed, journal stays; `auth:signedin` re-checks |
| Account switch | memory is dropped on the reload; the journal is keyed by player id, never applied to another account |
| Core older than apiLevel 6 | addons feature-detect and use today's paths (`Core.net`, own busy flags) |
| Engine off or failed | battle.js uses its built-in formula; automator hides the Best option |
| Preset addon off | `loadout.<kind>` absent; engine uses its own driver for that kind or reports "not available" |

---

### 17.9 Migration order (each step ships on its own, backward compatible)

0. **DONE (Core 3.17.0 / addons bumped in `addons.json`)**: F1, F5, F10 (esc/sleep), F11 (manifest), and the "re-fetch my own page" GETs of F3 in battle.js / pet-presets / gear-presets. **Still open:** the rest of F3 (ui-cleanup, cube-suite, action POSTs), `parseNum`/`fmt`/timeout wrappers, player id in cube-suite. Original list: battle.js `installAttackResponseWatcher` -> `Core.net.watch` (F1); raw GETs -> `Core.net.fetchText` (F3); `Core.esc/sleep/parseNum/fmt/player.id` instead of copies (F10); gear-presets result via return value (F5); refresh the repo's `automator.js` (F11).
1. **DONE.** `Core.model` + `Core.tx` behind `apiLevel 6`, plus the harness (§17.10). **Done in Core 3.17.0.** Nothing consumes them yet.
2. **Stats through the model:** `Core.me` and battle.js read `stats` via `Core.model`; stat-autobuilder's `stats_ajax.php` rule.
3. **DONE (Build Engine 1.0.1).** **Engine, read-only:** `build.predict`/`build.best`, mob store, verified against the optimizer's numbers on the same mobs. battle.js uses `build.predict` when present.
4. **PARTLY DONE.** **Participants:** the applies of gear / pet / crystal are wrapped in `Core.tx` (3.17.1). `loadout.*` capabilities: not built.
5. **DONE (Automator 1.9.0).** **Apply and auto:** `build.apply/revert`, `preset.best.*`, automator pause on `loadout:begin` and the `target` hand-over.
6. **Dedupe sweep:** ui-cleanup / cube-suite / automator onto shared `dash` and `dungeons` resources and `Core.tab` leadership (F8, F9).

---

### 17.10 Test harness (node, fake `fetch`, `navigator.locks`, `BroadcastChannel`, `localStorage`)

1. Two concurrent `get('gear')` -> one request.
2. Write rule fires -> `gear`/`team` stale -> next `get` refetches once.
3. Canary mismatch (stats equipment ATK differs from cached gear) -> stale.
4. Login page returned -> value kept, `error`, no poisoning.
5. Tab A fetches, tab B adopts via bus without a request; epochs order correctly.
6. Tx happy path: events in order, `end.ok` only after verify.
7. Tx check: apply -> during -> restore -> verify.
8. Crash mid-apply: drop the lock, reload -> `loadout:orphan` -> recovery restores `before`.
9. Two txs race: second fails fast / waits as configured.
10. External POST during a tx -> `external-change`.
11. Logout mid-tx -> journal remains; `auth:signedin` triggers recovery.
12. Journal for player A not applied under player B.
13. Core without `model` (apiLevel 5): addons take the fallback paths.

Added with the engine and the automator (files in §2): the engine against the fake game (`tests/build-engine.test.js`, `tests/fidelity.test.js`); the planner's distance and order, including a brute-force check that the exact order is the cheapest (`tests/plan.test.js`); and, in Chromium, `wanted()` for auto on / off / manual / dungeon, `ensure()` equipping the engine's build, `Planner.pick()` with stubbed engine answers (same build first, cached searches, failing search), and the automator without the engine (`tests/auto-build.browser.js`). Not covered: the swing loop's hold after a build change (checked by reading and `node --check` only), anything against the live site.

---


### 17.12 Automator: build changes, Auto best build, Fewest build changes (Automator 1.9.0)

**Rules the automator follows around a build change**
- No join, skill or attack is sent while `Core.tx.busy('loadout')` is set (a human preset click, another tab, the engine). The wait is polled and woken by `loadout:end`, time-boxed to 3 minutes; after that the request is not sent and the normal failure path takes over. Its own `Presets.ensure` runs between swings, so it never waits on itself. Without `Core.tx` (older Core) there is nothing to wait for.
- Every preset apply gets `{ silent: true, boss }`; kind `best` also gets `target = boss`. The `best` memo is kept per boss (`best@<monsterId>`). Dungeon bosses, swarms and Generals skip `best` and use saved presets.
- Any build change by someone else (`loadout:end` from another owner or tab) clears what this tab remembers applying. Applying `best` that changed gear or pets clears the gear and pet memos.

**Auto best build** (`cfg.autoBuild.enabled`, Settings → Builds, and the Default loadout card)
A wave boss with no gear and no pet pick of its own is equipped with the engine's best gear + pets for that boss instead of the saved gear / pet presets. Crystals stay the boss's own crystal pick, else the default loadout's (the engine does not search crystals). A boss that has its own gear or pet pick (including \"keep equipped\") is manual: its picks win and the engine is left out; a boss set to keep `best` equipped is manual too. Off, or no Build Engine: the old behaviour. `Presets.wanted(low, target)` is the one function that says what a boss gets; `ensure` and the planner both use it.

**Fewest build changes** (`cfg.autoBuild.order`, `cfg.autoBuild.maxChanges`, default 2)
Instead of \"first alive and uncapped in your order\", the next boss is chosen so the build changes as little as possible. Needs the Build Engine; without it, or with a single candidate, your order stands.
- *Signature of a boss:* the engine's best `sel` (gear by slot, mains, links) plus its crystal preset id. A boss on saved presets gets a tag from its gear / pet preset ids; a boss that keeps what is equipped needs no change.
- *Distance between two builds:* 1 per gear slot that differs (including one that goes empty), 1 per main pet that leaves, 1 + its links per main that joins, 1 per link that differs on a main that stays, 1 for a different crystal preset (only when both are known). A saved-preset build and a searched build are not comparable (counted as 20).
- *Order:* bosses that keep the equipped build go first. The rest: up to 9 bosses, the cheapest order of all, exact (DP over subsets, starting from the build that is on now). More than 9: nearest-first; while a boss within `maxChanges` is left it stays on that build (free ones, then 1, then 2 changes), and when none is left it switches to the nearest build that has the most bosses around it. Ties go to the boss you ranked first.
- *Starting build:* read from the engine's answer (`current.sel`); when searches are cached, the build the last pick is expected to have put on.
- *Sticky:* once on a boss the automator stays on it until it is capped, dead or skipped. Leaving it would be a build change too.
- *Cost:* one `build.best` per candidate boss (90 s limit each), remembered for 15 minutes and cleared when you change a loadout or either switch. A failed search makes that boss count as a full switch. Any error in the planner falls back to your order and is logged (\"build planner: ...\").
- *Logs:* \"🧭 planning the order for N bosses…\" and \"🧭 build order: A → B → C (n changes)\".
- *Limits:* the plan assumes the engine will equip its best build; it skips the swap when the gain is under 2%, so the real number of changes can be lower. The order is recomputed only when the current boss ends, so a boss that spawns mid-fight waits. Nothing here has run against the live game.

---

## 18. Several accounts at once: runners (api level 7)

Design and status: `GOALS.md`. This is what an addon author needs to know.

**Model.** The user's own page is unchanged. For every extra account, Automator opens a **runner iframe** inside that page; older top-level runner tabs are still detected for compatibility. The iframe initially loads `/robots.txt?core_profile=<pid>&core_path=/stats.php`. `core.user.js` sees `core_profile`, loads `runner-boot.js` first, and `runner-boot.js`:

1. keeps a cookie **jar** for that account (`localStorage` key `core:jar@<pid>`; a reopened or reloaded runner finds its session and does not sign in again; `sessionStorage` is the fallback when `localStorage` is blocked);
2. replaces `fetch`, `XMLHttpRequest` and `document.cookie` with versions that read and write that jar and send every same-origin request through the loader's bridge with `anonymous: true` (the browser's own cookie is never sent);
3. fetches `core_path` through the jar, signs in first when the site shows the login form (credentials come from the Account Switcher's saved list, read-only, matched by pid), writes the page into the tab and `history.replaceState`s to the real path; Core starts after the write (`document.open()` erases `window` event listeners, so nothing may listen before it);
4. keeps same-origin links, forms, `location` changes and passive loads (images, scripts, stylesheets, CSS `url()`, iframes, media, ping, `sendBeacon`, form `submit()`) inside the jar. What cannot go through it (a `WebSocket`, an `EventSource`, a module import) is refused and listed in `__coreRealm.blocked`.

**Names.** `core.js` appends `@<pid>` to: every Web Lock (one patch on `navigator.locks.request`, so addons' raw use is covered too), `core-bus`, `core-model`, `core:lastPid`, `core:auth`. Without `core_profile` every name is unchanged (suite `realm-names` checks both ways). `Core.player.id()` returns the runner's pid.

**Talking across accounts.** One channel, `core-runners`, carries status only (`Core.runners.publish`); it is supplemented by a same-origin `localStorage`-event fallback. Core publishes its own `{ core: { ready, api, frame } }` heartbeat on initialization and every 10 seconds, independent of the Automator addon. The Automator publishes `{ automator: { auto, state, main, line, lineAt } }` as richer status. Settings and logs go through `Core.store.at(pid, ns)`. The Overview card, account dropdown, Copy / Send (with Undo) and master log on Activity read that status.

**Not re-scoped on purpose.** The Automator's own panel closes over module state (`cfg`: 255 references, `saveCfg`: 23 call sites). Another account's *full* panel opens in **its** runner iframe; its settings are read and saved within that realm. The account dropdown and every row in the Accounts card switch the visible iframe; choosing the host account reveals the original page. The Auto toggle is a separate action and does not change the view.

**Rules for a new addon:** §12 (four bullets on runners) and the `realm` manifest field (§11).

**Verified / not verified.** Against the fake game in headless Chromium (no Tampermonkey): suites `realm-boot`, `realm-names`, `realm-alt-behaviour`, `realm-addons`, `realm-leaks`, `realm-collision`, `store-at`, `automator-runners`, plus the existing addon suites. **Not verified in a real browser:** that the installed Tampermonkey returns `Set-Cookie` to `GM_xmlhttpRequest` (versions before ~5.2.6197 / 5.3.x mangled multi-cookie replies; the parser accepts both shapes), Core in the page world after the grants, the site's CSP, the game's own scripts running inside a written page, and the real login flow (§13). Run `Core.realm.probe()` in a runner first.

**Reloading a runner, and what a runner costs.** A reload started by a script (`location.reload()`, which the game uses after some actions) is caught through the Navigation API and turned into a reload of the harmless stub (`/robots.txt`), so the browser never requests the game page with the user's cookie. A real F5, the reload button, a duplicated tab and the back button are not reported to the page: the browser requests the address itself once (the page is not parsed natively, the runner then writes the right page through the jar, on the same page it was on). A runner keeps no addon source text in memory after its addons started (`Core.storage.code.release()`, 20 s after start, core.js 3.23.3; the shared copies in IndexedDB are not touched): about 10.6 → 6.5 MB per runner against the fake game. Addon cost in a runner follows its source size (about 4.4 bytes per character), so a new addon that only adds UI for the user's own page should say `"realm": false`.
