# Changelog

One entry per release. Write what changed under **Unreleased** as you go; `npm run release` moves those notes under
the new version number. Versions follow x.y.z: `patch` for fixes, `minor` for new features, `major` for changes that
need the owner to redo setup.

## Unreleased

- One page instead of the M0 checks: the list of receipts, with **Add a receipt** always in reach.
- Come in with one household passcode, checked by the script. Google sign-in is gone. The owner redoes setup once
  (`docs/SETUP.md`), and no Google Cloud project is needed.
- Photos are kept the moment they are added: first on the device, then in the owner's Drive, tried again until they arrive.
- Simple form: store, date, total, tax and tip, and Item + Price rows. Saving is never blocked; what is missing is
  named and the receipt stays in the list as Needs finishing.
- Items (with Undo), photos and whole receipts can be deleted. Photos go to the Drive trash.
- Two phones at once: a save over someone else's change says so and loses no typing.
- Photos are read: Claude Haiku fills in the form, and Claude Sonnet tries once more when the prices do not add up.
  Up to 20 photos are read for one receipt; all are kept. The reader key stays in the script (**Receipt Logger → Set
  reader key**, Part 8 of `docs/SETUP.md`). Without it, or when a photo cannot be read, the form opens to type in,
  with the photo on screen.
- Parts the reader was unsure of are marked. When one line explains why the items do not add up to the total, the
  form offers to change it. Saving is never blocked: the printed total counts, and the rest shows as Not matched
  with Check prices in the list.
- Whose is it: Sarah, Michael or Split. A split shows both amounts, half and half to start, and either can be typed
  in or split by item. Who paid is chosen from a list; a split starts with nobody chosen and still saves, saying
  Who paid? in the list until then. The form and the receipt say who owes whom for it.
- A receipt with the same store, date and total as another one is pointed out, with a way to throw it away.
- A receipt now shows Not matched and its totals by category whenever its items do not add up to its total.

## v0.1.0 — 2026-10-11

- Version number shown in the header; `version.json` published beside the page.
- "Update available" button: the page checks for a newer release when opened, when brought back to the foreground,
  and every 15 minutes, then reloads on click.
- `npm run release` bumps the version, updates this file, tags, and pushes; GitHub Actions deploys the page and
  creates a GitHub Release.
- M0 walking skeleton: Vite front end on GitHub Pages, Apps Script API with `whoami` and a locked test write,
  Google sign-in wiring, owner setup guide (`docs/SETUP.md`).
