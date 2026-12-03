# DEVLOG

Newest entry on top. One entry per finished feature or session.

---

# 2026-12-02 — Home Screen icon opens as its own app (branch `fix-phone-link`, not released)

The Home Screen icon opens without the address bar (user 2026-12-02, "like Gift Guide"), and still finds its Sheet with the empty storage an iPhone Home Screen app starts with.

**State now**
- Observed: `npm test` 208 of 208; `npm run build` clean.
- Observed (`.forge/builder/name-icon/standalone-drive.mjs`, built page under vite preview, script.google.com answered by the drive): 20 of 20. Chromium with a real profile: the bare page links the file manifest; connected, it links the page's own manifest with start_url `…/receipt-logger/?connect=<script>`, Chrome reads it with no errors and reports no installability errors. WebKit as a Home Screen app (navigator.standalone): not-connected words for an icon; the saved `?connect=` address with empty storage gives the passcode box; sign in, Add a receipt, Close and Escape close it, links open outside, reopening stays connected; no console errors. `remote-setup/connect-drive.mjs` still 21 of 21 in both engines.
- Not observed: a real iPhone or Android. Whether Safari reads a data: manifest is not known; if it does not, it uses the meta tags and the address it was added from, which also carries `?connect=`.

**Shape**
- `src/app-manifest.ts`: `MANIFEST` (equal to `public/manifest.webmanifest`, tested) and `appManifestHref(page, script)`: a data: manifest with whole addresses and start_url = page + `?connect=<script>`.
- `src/client.ts` adds `<link rel="manifest">` itself after `connect()`: the data: one when connected (not for a src/config.ts script), else the file. index.html has no manifest link. CSP `manifest-src 'self' data:`.
- index.html: `apple-mobile-web-app-capable`, `mobile-web-app-capable`, status bar style `default` (dark text on the light page; no viewport-fit=cover, so nothing runs under the status bar). Manifest `display: standalone`.
- `src/screens.ts` `installed()` (display-mode standalone or navigator.standalone): the not-connected screen and the forget prompt say what to do with the icon, since a phone link cannot be opened inside the app.

**Gotchas**
- Chrome keeps the first manifest a page links to: a link in index.html changed later by script was ignored with a real profile (start-url-not-valid). So the link is added once, by script.
- Chrome installs (standalone) only with a start_url in the manifest; without one Android makes a browser shortcut. A static start_url "./" would drop `?connect=` on iPhone, hence the per-household data: manifest.
- Forgetting the Sheet inside the app lasts until the icon is opened next: it starts at its saved `?connect=` address again.

---

# 2026-12-02 — App name Bark & Budget and the Tibia Home Screen icon (branch `fix-phone-link`, not released)

The page is called Bark & Budget (tab, passcode screens, iPhone `apple-mobile-web-app-title`, manifest name and short_name). The Sheet menu, repo, URL and Sheet name stay Receipt Logger.

**State now**
- Observed: `npm test` 205 of 205 (new `test/app-icon.test.ts`; backend: the app name refused as a passcode); `npm run build` clean, dist/ has the icons and `manifest.webmanifest`, links rewritten to `/receipt-logger/...`.
- Observed: dev and preview pages in headless Chromium and Playwright WebKit: title, passcode-screen heading and every icon/manifest URL 200, no console errors or warnings.
- Not observed: Add to Home Screen on a real iPhone or Android (label, icon, maskable crop, that the icon still opens its `?connect=` address).

**Shape**
- `public/`: favicon-32, apple-touch-icon-180, icon-192/512 (purpose any), icon-maskable-192/512 (art at 78% on #CFE6F8, made with System.Drawing from `.forge/graphics/app-icon/icon-1024.png`; purpose maskable), `manifest.webmanifest`.
- CSP gains `manifest-src 'self'` (default-src is 'none', so the manifest was otherwise blocked).

**Gotchas**
- The manifest has no `start_url` on purpose: iPhone Safari opens a manifest's start_url from the Home Screen, and "./" would drop `?connect=`, which a Home Screen icon needs (it starts with empty storage). Without it the icon opens the address it was added from, as before. (Changed in the entry above: connected pages get a manifest whose start_url names the script.)
- `display` is "browser", and there is no apple-mobile-web-app-capable: the page never asked for standalone, so the icon opens as before. (Changed in the entry above: standalone.)
- An icon already on a Home Screen keeps its old name and picture until it is removed and added again.

---

# 2026-12-03 — Fix: Phone link gave a dead address (branch `fix-phone-link`, not released)

On a real copy of the template, `ScriptApp.getService().getUrl()` gave an /exec address (a shorter id) that is not the deployment and answers 404, so 4. Phone link handed out a dead link with a red warning. The real Web app URL from Manage deployments answered POST whoami with SIGN_IN.

**State now**
- Observed: `npm test` 200 of 200 (owner-setup: Google's address dead asks to paste; a pasted address that answers gives the link; a pasted one that cannot be checked gives the link with the calm note, is marked and trusted on later runs; Use another address forgets it; a passing paste or a different passing Google address clears the mark; wrongly shaped or /dev pasted is refused and not kept; a checked kept address that stopped answering is asked for again); `npm run build` and `tsc --noEmit` clean.
- Not observed: the check against a real deployment (UrlFetchApp POST to its own /exec, following Google's redirect). That is why a pasted address is never refused for failing it.

**Shape**
- `Setup.js` `menuPhoneLink`: tries the kept `WEB_APP_URL`, then getService's /exec, each with `answersLikeUs_` (POST `{"action":"whoami"}` as text/plain, must answer SIGN_IN). The first that answers is kept and shown. None: a prompt with the Manage deployments clicks; a pasted address must be an /exec (else refused, not kept); if it does not answer it is still kept, marked `WEB_APP_URL_PASTED`=1 and shown with one calm line (UNCHECKED_NOTE). A marked address is shown on later runs without asking (note while the check fails); any address that passes clears the mark; the dialog's Use another address (`phoneLinkForgetAddress`, via google.script.run) forgets it. Unmarked addresses the script found itself stay strict: no answer, no link.
- 3. How to publish and OWNER-SETUP step 4 say to copy the Web app URL after Deploy. `dev/fake-google.ts` answers POST through doPost and records `service.requests`.

**Gotchas**
- Never trust getService().getUrl() in a Sheet-bound script as the deployment address.

---

# 2026-12-02 — Owner sets up from a link (branch `remote-setup`, not released)

Sarah and Michael set up alone from a link and `docs/OWNER-SETUP.md`: copy the template Sheet, then the menu Receipt Logger > 1. Set up, 2. Set passcode, 3. How to publish, 4. Phone link. The phone link is `https://azsha-white.github.io/receipt-logger/#connect=<their /exec URL>`.

**State now**
- Observed: `npm test` 189 of 189 (new: `test/connect.test.ts` 11, `test/owner-setup.test.ts` 12); `tsc --noEmit` and `npm run build` clean.
- Observed (built page under vite preview, script.google.com answered by the drive, `.forge/builder/remote-setup/connect-drive.mjs`): 21 of 21 in headless Chromium and 21 of 21 in Playwright WebKit. Link connects and moves to `?connect=`; reload, Update reload and the bare page stay connected; a fresh profile at the `?connect=` address connects; junk links refused; another household asks; forgetting works; no CSP errors.
- Observed: `node scripts/release.mjs patch --no-push` in a scratch clone of main made "Release v0.2.1" and tag v0.2.1 on Windows, pushed nothing.
- Not observed: anything in a real Google account (the copy, the menu before approval, `ScriptApp.getService().getUrl()`, UrlFetchApp to its own /exec, the Copy button in the dialog) or on a real iPhone Home Screen. List in `.forge/builder/remote-setup/HANDOFF.md`.

**Shape**
- `src/connect.ts` (pure): `connect(href, store, config, askSwitch)`. Order: valid `#connect=` link, then localStorage `receipt-logger.script`, then `?connect=`, then `src/config.ts` (placeholder kept). The address becomes `?connect=<url>` (not the hash: the hash is the router's) so a bookmark or Home Screen icon carries it; iOS Home Screen apps start with empty storage. `forgetHousehold` clears `receipt-logger.*` and the photo database when switching or forgetting.
- `isScriptUrl` and `phoneLink` live in `src/shared/receipts.js` (so in `Shared.js` too). Workspace `/a/macros/<domain>/s/` addresses are accepted; `/dev` is not.
- `Setup.js`: numbered menu; `menuPhoneLink` checks Receipts tab, passcode, then the address: `getService().getUrl()` if it is an /exec, else the `WEB_APP_URL` property, else a prompt to paste it. It fetches the address and warns (does not block) unless it answers SIGN_IN. `setup` clears all script properties when it creates the Receipts tab (a copy may carry the template's).
- `scripts/template.mjs` (`npm run template`): clasp `--project .clasp.template.json`; ids stay out of git.
- `scripts/release.mjs`: shell only for npm on Windows; git gets its arguments untouched. `--no-push`.
- Gate round 13 fixes. M1: the script in use is the kept one, else config's. A link, or a ?connect= address, to another script asks first, and a switch drops the session, drafts and photos. A link on a device with an unreadable address, or with a session but no address, drops them without asking. L26: Set up keeps `SHEET_ID` (the spreadsheet it ran in). Another id means a copy, so it clears the copied passcode, devices and key even when the copy came with tabs. Until then, Set passcode, Set reader key and Phone link say "Do step 1 first". A Sheet with no `SHEET_ID` (set up earlier) is cleared only when its Receipts tab is new, so a re-run never drops a real passcode.

**Gotchas**
- Owners who copied the template get no Apps Script updates; only a new copy or pasting code would bring one.
- Never run Set up or Set passcode in the template.
- IndexedDB delete is blocked by an open connection: `queue.ts` now closes on `versionchange`.
- In bash, `mklink` through `cmd //c` loses its switches; make the junction with PowerShell `New-Item -ItemType Junction`, and remove it with `cmd /c rmdir` (never `rm -rf`).

---

# 2026-12-01 — One-page app: Auditor fixes M1, L1, L2, L8, L9 (branch `one-page`, not released)

**State now**
- Observed: `npm test` 127 of 127; typecheck and build clean; dist has no fake backend and no Google Fonts.
- Observed (reader2 `drive.mjs`, new `?fake=refused` mode): 47 of 47. A refused key reads the photo on the phone, says nothing about not reading it, and the next photo does not ask Claude. `built.mjs`: 15 of 15, Figtree loaded from this site, no request to any other address.
- Observed (slice2 `drive.mjs`): 170 of 170 at 390 and 1280, Who paid block included. Four checks were stale, none a regression: Date matched three fields since slice 3 (now `#fdate`); 2.3 nokey expected "Reading photos is not set up yet.", gone since the owner decision of 2026-12-01 (no key: the phone reads it; the drive's striped picture has no words, so it now expects We could not read that one, Reading failed); 2.5 and 14 at 390 took the first match, the home page's own Categories copy hidden on phones since slice 3, and now look inside the open receipt.

**Shape**
- `src/reader-pick.ts`: pure `firstReader` / `afterClaude`. Any Claude failure except sign-in, network and bad request falls back to the phone; READER_OFF and READER_UNAVAILABLE stop asking Claude for the session.
- `Reader.js`: `keyRefused_` (401, 402, 403, and 400/429 billing or spend-limit errors) is not retried, gives the hourly slot back and fails READER_UNAVAILABLE. `readLimit_` falls back to 60 for blank, zero, negative or non-numbers.
- `receipts.js`: `splitOff`, status Check split, `settle` clamps Michael's part to 0..total. The form keeps the typed number and says what it counts as.
- `@fontsource/figtree` (OFL) imported in `main.ts`; CSP `font-src 'self'`.

---

# 2026-12-01 — One-page app: Tibia on the page (branch `one-page`, not released)

Owner approved the Tibia paper-cut drawings for the public page. Web copies come only from `.forge/graphics-designer/tibia/s3-paper` (never refs or tries, which hold private photos and drafts).

**State now**
- Observed: nine WebP copies in `src/assets/tibia/`, 120,290 bytes in all (largest 22.7 KB), each about twice its display size; Vite hashes them into `assets/`, so the CSP needs nothing new (`img-src 'self'`).
- Observed (headless Chromium, fake backend, `.forge/builder/one-page-reader2/art-drive.mjs`): 41 of 41 at 390 and 1280. Every drawing loads, covers no words, and keeps Come in, Stop and Done in sight on a 390 x 844 phone; with reduced motion nothing fades. `built.mjs` on dist: 13 of 13, including Tibia from this site on the passcode box.
- Only real phones can show how the drawings look on their screens.

**Shape**
- `src/art.ts`: `tibia(pose)` (alt="" and aria-hidden, as the words beside it say it all), `pose()` to swap one in place, `topBanner()` (a picture: the wide drawing from 900 px, the phone one below; alt "Tibia, running with a receipt").
- Places: banner in the home header beside the total; peek over the passcode box, tilt there after a wrong passcode; waiting under an empty list (and the phone's empty Categories); sit beside an empty Who owes, even beside You are even once something was paid back; sniff on Reading your receipt; saved in place of the old tick; tilt beside the error box on the form and the list's no-connection message.
- `art.mjs` remakes the copies: trims to the drawing, and turns the banners' flat page-blue into see-through so no box shows.

**Gotchas**
- A fresh `img` has an empty `currentSrc` until it loads; checks read `src` too.
- The fade is only on saved, sniff and even; the home page redraws often and a fading banner would flicker.


---

# 2026-12-01 — One-page app: both readers, and Save needs Who paid (branch `one-page`, not released)

Owner decisions the same day: build both readers (free on the phone without a key, Claude with one); Save needs Who paid (replaces "a split saves with Who paid empty").

**State now**
- Observed: node tests pass (`test/phone-reading.test.ts` is new, with lines recorded from the browser drive; reader and backend tests for `reading.put` and the `reader` field). `npm run build` is clean; dist has no fake-backend code or dev passcode.
- Observed (headless Chromium, fake backend, `.forge/builder/one-page-reader2/drive.mjs`): 43 of 43 checks at 390 and 1280. Six rendered US receipts: store 6/6, date 6/6, total 6/6. 30 CORD photos (blurred stores and dates, so only totals are scored): total 10 of 29. About 0.8 s a photo on this laptop, 1.3 s for the first; Chromium peaked at about 1.5 GB.
- Observed (`built.mjs`, vite preview of dist): the Update bar shows when version.json changes, and a photo is read on the built page under its CSP with no request to any other address (Google Fonts aside, as before).
- Only real phones can show the speed, memory and first download on a phone; only a real key can show Claude reading.

**Shape**
- `src/phone-reader.ts`: Tesseract.js 7 in a worker, its files served from `ocr/` in the built page (`vite.config.ts` copies them; about 7 MB per phone: worker 0.1 MB, one core 3.9 MB, English data 3.0 MB). Each photo is read two ways (one column, one block) and the way that finds more prices is kept. The English data is kept in IndexedDB, the rest in the HTTP cache under versioned paths. Stops after a minute idle.
- `src/phone-reading.ts`: the rules, pure and tested. Money in cents or in whole units (rupiah), a point misread as a colon or degree sign put right but marked unsure, the last of equal totals wins.
- Script: `reading.put` writes a phone reading through the same `cleanReading` as Claude's (card numbers stripped, categories mapped, over the max dropped). Reading status `phone-ok` / `phone-partly`. `list` says `reader: 'claude' | 'phone'`; the key never leaves the script.
- Save needs Who paid is on the page only: the script still accepts an empty Who paid (rows edited in the Sheet).

**Gotchas**
- Tesseract writes notes to the console ("Estimating resolution as ..."); they are not errors.
- CSP gained `worker-src 'self'` only; the core's WebAssembly runs in the worker, which has no meta CSP.


---

# 2026-12-01 — One-page app, slice 3: reports, Who owes, find (branch `one-page`, not released)

The home page is mockup B: Michael | Sarah | Combined | Who owes, the date choices with the exact dates, one total, the grid with categories beside it (a Receipts | Categories switch on a phone), and Who owes as b.html has it (two owes columns, totals, net line, Mark as paid back with a question and Undo). Owner decisions the same day: Who owes stays as designed; no Change passcode button on the page (the Sheet menu is enough); SETUP Part 4 says the owner types the passcode alone, signed in to their own account.

**State now**
- Observed: 108 node tests pass (`test/report.test.ts` is new; backend tests for paid_back.add and paid_back.undo). `tsc --noEmit` is clean. A headless Chromium drive on the fake backend passes 114 of 114 checks at 390 and 1280 wide, including 2,000 receipts / 16,000 items: the page opens to a 12-month list in about 0.5 s.
- Not run: `npm run build` (the memory gate said no), so neither the dist search for the fake backend nor the Update-bar check on a built page was done this slice. The slice 2 drive was not run again on the new home page.
- Release 0.2.0 waits for the Auditor and the owner.

**Shape**
- `src/report.ts`: pure date ranges, report, owing, batches and find, tested on their own. `src/screens.ts` draws the home page from it.
- Script: `paid_back.add` (one batch; every row must equal what the Sheet says is still owed, or STALE and nothing is written; the same batch again is done once) and `paid_back.undo` (removes the batch; rows of deleted receipts are already gone).
- `npm run dev` has `POST /__fake/seed` (a JSON list of receipt.save payloads) for trying a big household.

**Gotchas**
- "Last month" on Mar 31 starts Mar 1 (Feb has no 31st), on Mar 28, 2028 it starts Feb 29. "Last year" is the previous January to December.
- A receipt with no Who paid is Needs finishing (DATA), so it is in no report either, not only in no Who owes amount. Flagged to the owner: say if it should count in reports.
- The view (who, dates) is kept on the device in localStorage; search and filters are not.
- Dates in the grid are written by hand (`shortDate`): toLocaleDateString was slow over thousands of rows.

**Reach**
Branch only. `main` and the live page are unchanged.

---

# 2026-12-01 — One-page app, slice 2: read and split (branch `one-page`, not released)

Photos are read through the script (Haiku, one Sonnet retry when the prices do not add up), and each receipt says whose it is, who paid and who owes. Owner decision the same day: Who paid is a dropdown; a split starts with nobody chosen, never filled in from earlier receipts, and saves anyway with "Who paid?" in the list and no Who owes amount.

**State now**
- Observed: 93 node tests pass, `tsc --noEmit` is clean, `npm run build` succeeds and `dist/` holds no fake backend (searched for `__fake`, `fake-backend`, `fake-google`, the fake passcode: no match). A headless Chromium drive on the fake backend passes 164 of 164 checks at 390 and 1280 wide, at most 1.02 GB of memory.
- Not run: anything against real Claude or real Google. docs/SETUP.md Part 8 lists what the owner checks.
- The 14-receipt question from slice 1 (items $25.25 on a $50.00 total, no Not matched line): slice 1's receipt screen never worked out Not matched, and PLAN puts Not matched in slice 2. The receipt now shows "Not matched $24.75" and category totals.

**Shape**
- Script: `apps-script/Reader.js` (the 'read' action: rate limit, key from Script Properties, photos as base64, structured output, the retry, merge into the Sheet). Rules both sides use are in `src/shared/receipts.js` (cleanReading, readingAddsUp, betterReading, suggestedFix, findDuplicate, categoryTotals).
- Page: `src/state.ts` (reading in the background, merged only into an unsaved receipt), `src/draft.ts` (fillFromReading, moneyOf, pickWhose, typePart), `src/whose.ts` (Whose is it, the split box, Who paid).
- `npm run dev` fakes the reader: add `?fake=mismatch|partly|failed|timeout|nokey` to the page address.

**Gotchas**
- A reading fills only empty fields, or fields the last reading filled and nobody changed. It never overwrites typing.
- A reading that ends after the receipt was saved or deleted is dropped; the script also refuses to read a saved receipt, so Try reading again shows only before the first save.
- The odd cent of a half and half split goes to Michael (shared rule, tested).
- Sheet columns are "Michael share" and "Sarah share" (no apostrophe).
- HEIC photos are not sent to the reader (Claude does not take them); they are still kept. Whether iPhone photos arrive as JPEG is for the owner's device check.

**Reach**
Branch only. `main` and the live page are unchanged.

---

# 2026-12-01 — One-page app, slice 1: come in and keep it (branch `one-page`, not released)

The M0 check page is replaced by the first working slice of the one-page app: household passcode, photos kept first, a simple form, the list, deleting. Reading receipts is slice 2, so adding a photo leads to the form with the photo on screen. Not to be released on its own: a saved receipt stays "Needs finishing" in the Sheet because whose it is and who paid arrive in slice 2. The page names only what its form can fill in (`stillMissing` in `src/draft.ts` is the one thing slice 2 changes for that).

**State now**
- Observed: 69 node tests pass, `tsc --noEmit` is clean, and a headless Chromium drive on the fake backend passes 138 of 138 checks at 390 and 1280 wide (photos kept through closing and lost connections, saving, Use $X, deleting, two devices, passcode changed while typing).
- Not run: the production build and the check that `dist/` holds no fake backend (too little free memory on the build computer that day). CI runs the build.
- Not run, owner only: everything on real Google and real phones. docs/SETUP.md lists it. Do its first device check before slice 2.

**Shape**
- Page: `src/screens.ts` (screens, hash navigation), `src/state.ts` (list, photos, unsaved typing, save and delete), `src/queue.ts` (photos waiting in IndexedDB), `src/draft.ts` (form rules, pure), `src/client.ts` (the only caller of the script; session token), `src/api.ts` (transport), `src/dom.ts` (text-only element builder). `src/shared/receipts.js` holds the rules both sides use; `npm run sync-shared` copies it to `apps-script/Shared.js`.
- Script: `Api.js` (routes), `Auth.js` (passcode, sessions, try limit), `Store.js` (Sheet), `Photos.js` (Drive), `Setup.js` (tabs, menu). Until a caller has a session every request gets the same `SIGN_IN` answer.
- `npm run dev` serves the real apps-script files over in-memory fakes (`dev/fake-backend.ts`, `dev/fake-google.ts`).

**Gotchas**
- The photo queue stores ArrayBuffers (some phones cannot store Blobs) and makes photos smaller only when sending.
- Every save carries a new `revision` id, reused only for an identical resend. The draft remembers what it sent, so a lost answer is not mistaken for the other person's change.
- A message shown while a dialog is open must be inside the dialog (`placeToast`), or the backdrop covers it.
- All free text and ids go into the Sheet with a leading apostrophe, so nothing turns into a formula or a date.
- The date of a photo receipt is left empty and marked, because today would be a guess. A typed receipt starts with today.
- The passcode hash uses few rounds in the backend tests (`HASH_ROUNDS_MIN/MAX` in `ready()`), with one test at the real setting.
- The page's CSP allows inline style, the household script, and Google Fonts; nothing else.

**Reach**
Branch only. `main` and the live page are unchanged. Once released, the owner redoes setup with docs/SETUP.md.

---

# 2026-10-11 — v0.1.0: version number, "Update available" button, release flow (R23)

The user asked, after the design freeze, that the app update whenever someone updates it, with an "update available" button they click, a GitHub repository, and a version number. The repo already existed from M0 (https://github.com/azsha-white/receipt-logger); this adds the rest.

**What changed**
- `package.json` version is now the release number (0.1.0). `vite.config.ts` bakes it in as `__APP_VERSION__` and emits `dist/version.json` (`{ version, build, built_at }`).
- `src/version.ts`: semver compare, `version.json` parsing, `judgeUpdate` (newer version, same version with a new build, or a rollback all count as an update), and `startUpdateWatch` (poll after 1.5 s, on every return to the foreground, every 15 minutes; `cache: 'no-store'` plus a `?t=` query).
- `src/update-ui.ts`: header version label, the **Update available · vX.Y.Z** button (reloads on click), and the after-reload notice ("Updated to vX.Y.Z" or "still rolling out" when the host still served the old page). Skipped on the dev server, which has no `version.json`.
- `scripts/release.mjs` (`npm run release -- patch|minor|major`): clean tree on main, tests, bump, CHANGELOG "Unreleased" → version heading, commit, annotated tag, push. `.github/workflows/release.yml` creates the GitHub Release from the tag. `CHANGELOG.md` and `README.md` added.

**Verified**
- Observed: 33 node tests pass (7 new in `test/version.test.ts`, including one that keeps `package.json` and the CHANGELOG top entry in step). `npm run build` emits `version.json`.
- Observed: headless Edge against `vite preview`: the header shows v0.1.0 and the button stays hidden when `version.json` matches; with `version.json` edited to 0.2.0 the button appears reading "Update available · v0.2.0".
- The live `version.json` and the GitHub Release were checked after the push; see the session report.

**Gotchas**
- GitHub Pages caches HTML for about 10 minutes (reported). The poll bypasses that for `version.json`, so the button can appear before the new page is downloadable; the "still rolling out" notice covers it. Measure the real delay once in M1.
- `npm run release` refuses an empty "Unreleased" section on purpose: every release needs one line of notes.
- Node's `spawnSync('npm')` needs `shell: true` on Windows (npm is `npm.cmd`).

**Reach**
A push to `main` deploys; a `vX.Y.Z` tag also creates a GitHub Release. Open pages see the new `version.json` within 15 minutes or on reopen. Apps Script changes still need the owner's `npm run gas:deploy`.

---

# 2026-10-11 — M0 walking skeleton live on GitHub Pages; backend waits on the owner's Google setup

The page is live at https://azsha-white.github.io/receipt-logger/ (repo https://github.com/azsha-white/receipt-logger, public). It shows "Not configured yet" until the owner pastes the OAuth client id and the Apps Script URL into `src/config.ts`. The Apps Script backend and Google sign-in are **written but unverified**: none of it has run on Google yet, because that needs the owner's `clasp login` and Google Cloud steps (`docs/SETUP.md`).

**State now**
- Observed: `npm run typecheck` and `npm run build` pass. `npm test` runs 26 node tests, all passing. Breaking the header check on purpose makes 2 of them fail, so the tests have teeth.
- Observed: the GitHub Actions run (test, build, deploy) is green. The live URL returns 200 with the built HTML. Headless Edge renders it with the banner shown, the buttons disabled, and the footer build id equal to the deployed commit. The layout fits 390 px and 320 px viewports.
- Observed against fakes only: `test/apps-script-wiring.test.ts` runs `apps-script/*.js` against in-memory fakes of SpreadsheetApp, CacheService, UrlFetchApp, LockService, Utilities and ContentService. It covers setup, whoami, the cache hit, `NOT_A_MEMBER`, `BAD_TOKEN`, the locked test row, `SCHEMA_MISMATCH`, and `INTERNAL` as JSON. This proves our wiring, not Google's behaviour.
- Not run: spikes 1–4 (cross-origin read, tokeninfo + cache, no consent for member 2, iPhone JPEG). They are recorded as "not yet run, needs owner setup" in `.forge/software-designer/receipt-tracker/RISKS.md` §5.

**Shape**
- Front end: `src/main.ts` (wiring), `src/api.ts` (text/plain POST, envelope parsing, config check), `src/gis.ts` (sign-in button), `src/files.ts` (spike 4: magic-byte sniff, so a HEIC labelled `image/jpeg` still fails), `src/config.ts` (the two public values).
- Apps Script: `apps-script/Lib.js` (pure logic, node-tested), `Api.js` (doPost/doGet, tokeninfo + cache, the locked write), `Setup.js` (setup()). The script is bound to the Sheet that `npm run gas:create` makes.
- Actions: `whoami`, and `test.add_row`, which is M0-only and writes a $0 "TEST ROW (M0)" to Receipts.

**Gotchas**
- `clasp create` downloads the new project's starter files into `apps-script/`, which overwrites `appsscript.json` (the web app settings) and adds a `Code.js`. `scripts/clasp-create.mjs` restores ours and deletes the stub. Do not run `clasp create` directly.
- `scripts/clasp-deploy.mjs` reuses the existing versioned deployment (`--deploymentId`), so the `/exec` URL never changes. `clasp deploy` with no id would mint a new URL and break the page config.
- `node --test test/` fails on Node 24 because a bare directory is treated as a module path. The script uses the glob `"test/*.test.ts"`. Node 24 strips the TypeScript types itself, with no build step.
- Headless Chrome/Edge `--window-size` has a minimum of about 500 px, so a 390 px screenshot looks clipped. To check phone width, render the page inside a 390 px iframe.
- Scopes are `spreadsheets.currentonly` and `script.external_request`. This relies on `getActiveSpreadsheet()` working inside a bound script's web app, which is reported, not yet observed. If whoami returns `INTERNAL` saying "not attached to the Sheet", switch to the full `spreadsheets` scope with `openById`.
- Error codes: `INTERNAL` is added beyond `DATA.md` §4, so that script crashes come back as JSON. The page has its own client-side codes, `NETWORK`, `NOT_JSON` and `BAD_ENVELOPE`. A lock timeout returns `INTERNAL` ("try again").
- `appsscript.json` timeZone is `America/New_York`, which is assumed. Change it if the household is elsewhere.

**Open decisions**
- Which spouse is the owner. Nothing in the code depends on it. Member names and emails live in the Sheet's Settings tab.

**Next steps**
1. The owner follows `docs/SETUP.md` Parts 1–4, then runs the Part 5 checks on iPhone Safari, Android Chrome and desktop Chrome, and reports back with the Part 6 form.
2. Record each spike result as observed or failed in `RISKS.md` §5. If spike 1 fails anywhere, switch to fallback A (the page served by HtmlService) and add a dated note to `ARCHITECTURE.md`.
3. Then M1 (`MILESTONES.md`). Remove `test.add_row` once real writes exist.

**Reach**
A push to `main` deploys the page automatically. Apps Script changes reach the web app only when the owner runs `npm run gas:deploy`.
