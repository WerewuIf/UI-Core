/* addon-template.js — copy this file, rename it, delete what you don't need.
 *
 * An addon is a PLAIN .js file at a URL: no ==UserScript== header, no @require.
 * `Core` is already in scope (it's also window.Core). Read REFERENCE.md for the full API.
 *
 * To try it without touching GitHub: ⚙️ button → "Add by URL" → paste this file's URL.
 * To ship it: put it in addons/, add one line to addons.json, commit, reload twice:
 *
 *   { "id": "my-addon", "name": "My Addon", "version": "1.0.0", "url": "addons/my-addon.js", "button": true, "realm": false }
 *
 *   "button": true  because block A below puts a button on the dock (say it for every addon that has one; REFERENCE.md §11).
 *   "realm": false  keeps the addon out of RUNNER tabs (the extra-account tabs, REFERENCE.md §18). A runner only plays the game
 *                   and has nobody to look at a panel, so an addon that only adds UI for your own page should not load there
 *                   (it costs memory in every runner). Leave it out if the addon must work in a runner (see block E).
 */

const ID = 'my-addon';                         // unique; used for the button, storage and enable/disable

// Persistent settings, saved per player in localStorage, shared across tabs.
const settings = Core.store(ID, { def: { opens: 0 } });


/* ---- A. A floating button + panel -------------------------------------------------------
 * This is how an addon gets UI. Core draws the button in the shared floating row (spaced
 * automatically, clear of the site's own buttons), owns the modal, and calls render() every
 * time the panel opens. Delete this block if your addon only tweaks the page. */
Core.float.add({
  id: ID,
  title: 'My Addon',
  icon: '🧪',
  order: 50,                    // position in the row: lower = further right. See REFERENCE.md §4
  width: 700,                   // optional, px

  async render(el) {            // `el` is an empty div inside the panel — fill it
    settings.update((s) => { s.opens++; });
    el.innerHTML = '<div class="core-empty">Loading…</div>';

    // Core.pages.* gives you a Document of a site page. It reuses the live page if you're
    // already on it, otherwise a cached fetch shared with every other addon.
    const doc = await Core.pages.inventory('attack');
    const equipped = doc.querySelectorAll('.section[data-section-key$="-equipped"] .slot-box').length;

    el.replaceChildren(
      Core.ui.h('p', {}, `Equipped items in your PvE set: ${equipped}`),
      Core.ui.h('p', { class: 'core-dim' }, `Opened ${settings.get().opens} time(s) on this account.`),
      Core.ui.h('div', { class: 'core-row' },
        Core.ui.btn('Refetch', 'soft', async () => {
          await Core.pages.inventory('attack', { force: true });   // bypass the cache
          Core.float.refresh(ID);                                  // re-run render()
          Core.ui.toast('Refetched');
        }),
        Core.ui.btn('Close', null, () => Core.float.close(ID))
      )
    );
  },
  // onShow(el) { }   // runs after render
  // onHide()   { }   // runs when the panel closes
});


/* ---- B. Tweak a page --------------------------------------------------------------------
 * Restrict WHERE an addon runs with "match" in addons.json (a regex on path+query, e.g.
 * "^/pets\\.php"); a non-matching page doesn't even download the file. Core.dom.watch runs
 * your function now and again after DOM changes (debounced) — make it IDEMPOTENT. */
Core.dom.watch(() => {
  const nav = document.querySelector('.side-drawer');
  if (!nav || nav.dataset.myAddonDone) return;
  nav.dataset.myAddonDone = '1';
  // ...change the page here...
});


/* ---- C. React to what the site does ----------------------------------------------------
 * Observe the page's own requests: no extra network, the page is untouched. */
Core.net.watch(/inventory_ajax\.php/, ({ text, json }) => {
  // json is the parsed response (or null). Use it to update your UI / badges.
});


/* ---- D. Offer a function to other addons, or call theirs (capabilities, Core 3.16.0+) -----
 * Full guide: guides/REFERENCE.md, section 9 "Capabilities" (api reference: section 10).
 *
 * OFFER: add `provides` to a Core.module. Other addons call it by NAME and never need to know it is you.
 *   names are lowercase dotted, at least two parts: 'my-addon.note.add'.  Return { ok, message } instead of throwing;
 *   never open a confirm() from one (the caller is another addon, often unattended).
 * CALL:  await Core.call('preset.gear.apply', id, { silent: true })  ->  { ok, message }
 *        Core.has(name) tells you whether anyone offers it; Core.caps() in the console lists everything that exists.
 * Delete this block if your addon neither offers nor calls anything. */
const notes = [];
Core.module({
  id: ID + '-api', name: 'My Addon (API)',
  provides: {
    'my-addon.note.add':  { fn: (text) => { notes.push(String(text)); return { ok: true, message: notes.length + ' note(s)' }; }, doc: 'remember a note', args: '(text)', returns: '{ ok, message }' },
    'my-addon.note.list': { fn: () => notes.slice(), doc: 'the notes so far', returns: 'string[]' },
  },
  init() { return { notes: () => notes.slice() }; },       // optional: also reachable as Core.get('my-addon-api')
});

async function useAnotherAddon() {
  if (!Core.has('preset.gear.list')) return Core.ui.toast('Gear Presets is not loaded', false);
  const presets = Core.cap('preset.gear.list')();          // cheap + synchronous: [{ id, name }]
  if (!presets.length) return Core.ui.toast('No gear presets saved', false);
  const r = await Core.call('preset.gear.apply', presets[0].id, { silent: true });
  Core.ui.toast(r.ok ? 'Equipped ' + presets[0].name : 'Failed: ' + r.message, r.ok);
}
// useAnotherAddon();   // e.g. from a button's onClick


/* ---- E. Several accounts at once (runners, api level 7) --------------------------
 * The user can play extra accounts in extra tabs ("runners"), each signed in separately. If your addon is allowed in a
 * runner (no "realm": false), it runs once per tab, so:
 *   - per-player data: keep using Core.store(...) (already one blob per player); nothing to do.
 *   - a name that is shared by the whole BROWSER (a Web Lock, a BroadcastChannel, a localStorage key that is not per
 *     player) must go through Core.realm.name(), or two accounts will block each other:
 *         new BroadcastChannel(Core.realm.name('my-addon-bus'))     // 'my-addon-bus' normally, 'my-addon-bus@<pid>' in a runner
 *   - Core.realm.active is true in a runner tab. No visible UI is needed there: it must work unattended.
 *   - never `location.href = ...` to another page in a runner (it would carry the other account's cookie); fetch through
 *     Core.pages / Core.net / fetch, which a runner routes through its own session.
 * Full rules: REFERENCE.md section 12 (runner bullets) and section 18. Delete this block if your addon has "realm": false. */
