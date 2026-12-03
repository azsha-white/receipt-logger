# Changelog

One entry per release. Write what changed under **Unreleased** as you go; `npm run release` moves those notes under
the new version number. Versions follow x.y.z: `patch` for fixes, `minor` for new features, `major` for changes that
need the owner to redo setup.

## Unreleased

## v0.3.1 — 2026-12-03
- **Phone link** no longer hands out a dead address. In a copied Sheet, Google can name an address that is not the
  deployment and answers "page not found". An address the Sheet found itself gives a link only if it answered like the
  script; else it asks for the **Web app URL** from **Deploy > Manage deployments** and keeps it. A pasted address
  that cannot be checked is still shown, with a line saying what to check if the phone is not connected, and is not
  asked for again (**Use another address** in the box forgets it); a wrongly shaped or /dev address is refused. A
  checked address that stopped answering is asked for again. **3. How to publish** and the owner guide say
  to copy the Web app URL after Deploy.
- The page is now called **Bark & Budget**: the browser tab, the passcode screen and the Home Screen name. It has a
  Home Screen icon and a browser tab icon with Tibia. A Home Screen icon still opens the page it was added from, so
  it stays connected. The Sheet's menu is still **Receipt Logger**. "Bark & Budget" and its spellings are refused as
  a passcode.
- The Home Screen icon opens Bark & Budget as its own app, without the browser's address bar, on iPhone and Android.
  It still finds its household's Sheet on its own: the app starts at the address that names the Sheet's script. An icon
  that is not connected says to remove it and add it again from the phone link.

## v0.3.0 — 2026-12-03
- Owners set up from a link: copy the template Sheet, then **Receipt Logger → 1. Set up, 2. Set passcode, 3. How to
  publish, 4. Phone link**. No terminal, no clasp, and no new release for each household (`docs/OWNER-SETUP.md`).
- **Phone link** shows the household's link to the page, with a Copy button, and says which step is missing if the
  script is not set up, has no passcode or is not published yet. The passcode is never in the link.
- The page connects from the phone link and remembers it on that device, also after a reload, an update or from the
  Home Screen. A link to another household asks before switching; **Connected to another Sheet?** on the passcode
  screen forgets it. The page no longer needs the script address built in.
- Set up clears a passcode, devices or reader key that came with a copied Sheet.
- `npm run template` makes and refreshes the template Sheet (maintainer, `docs/SETUP.md`).
- `npm run release` works on Windows again (the commit message was split), and `--no-push` tries it without pushing.

## v0.2.0 — 2026-12-03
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
- Photos are read on the phone, free, whenever no reader key is set: the printed text is found on the phone itself
  (Tesseract, part of the page, about 7 MB downloaded once and kept) and rules pick out store, date, total, tax and
  tip and the items, guessing categories from a small word list. What it is unsure of is marked, as with Claude.
  With a key, Claude reads them instead; removing the key goes straight back to the phone. The form says which, in a
  small line: Read on this phone or Read by Claude.
- Tibia, the household dog, in paper cut: at the top of the page, peeking over the passcode box, sniffing while a
  photo is read, jumping when a receipt is saved, waiting by an empty list, and pleased when you are even. Small on
  phones (about 120 KB of pictures in all), and still when the phone asks for less motion.
- Save needs Who paid. A Sarah or Michael receipt has it filled in already; a split starts empty, and Save without
  it keeps the form open and says Choose who paid to save. Finish later still keeps the receipt as Not finished yet.
- Parts the reader was unsure of are marked. When one line explains why the items do not add up to the total, the
  form offers to change it. Saving is never blocked: the printed total counts, and the rest shows as Not matched
  with Check prices in the list.
- Whose is it: Sarah, Michael or Split. A split shows both amounts, half and half to start, and either can be typed
  in or split by item. Who paid is chosen from a list; a split starts with nobody chosen (see Save needs Who
  paid). A row whose Who paid was emptied in the Sheet says Who paid? in the list. The form and the receipt say who owes whom for it.
- When Claude cannot read a photo (key refused, spending limit reached, Anthropic down, too slow), that photo is read on
  the phone instead. A refused key or spent limit is not tried again: later photos go straight to the phone until the
  page is reloaded. A blank or unreadable `read_limit_per_hour` keeps the usual 60 an hour.
- A split amount typed outside 0 to the total is kept as typed but counted as 0 or the whole total, and the receipt
  says Check split in the list until it is fixed (no longer quietly half and half).
- The Figtree font is part of the page now; the page asks nothing of any other site.
- A receipt with the same store, date and total as another one is pointed out, with a way to throw it away.
- A receipt now shows Not matched and its totals by category whenever its items do not add up to its total.
- Reports on the home page: Michael, Sarah, Combined or Who owes, for last week, 2 weeks, last month, 2, 3 or 12
  months, last year, or dates you pick, with the exact dates shown. One total, then categories; tap a category to see
  its items. Combined shows both parts. A receipt that needs finishing counts in no report and no Who owes until it is
  finished.
- The list is a grid: date, store, whose, both parts on a wide screen, and totals at the foot. Find a place or a date
  looks through every receipt, not just the dates chosen; Sort or filter picks whose, a category and the order.
- Who owes: who owes whom, the receipts behind it with both columns and their totals, and **Mark as paid back**,
  which asks first and can be undone. A receipt changed after it was paid back opens only the difference. When two
  phones mark it at once, one is told the other phone did it first; nothing is counted twice. Deleting a receipt says
  what it does to Who owes.
- Learns from your corrections: fix a store name, an item name or a category once and Save, and the next photo from
  that store fills it in, marked Learned in green with what was read and a Use what was read link. Kept in a new
  Learned tab (owners who set up before: run setup once more). Never learns amounts, dates, whose or who paid.
- The phone reader asks for another photo when it is unsure of the total, keeps indented lines with the item above,
  keeps item names as printed, and when no date is printed uses the day added, marked to check. It reads US dates
  like May05'25, knows common chains by their own words, and offers Use $X when the total looks misread.
- Dates are kept in the Sheet as text, so they never move a day whatever the Sheet's time zone.
- Fixes from a hands-on bug hunt: retake then Read reads the new photo; deleting a paid-back receipt keeps the paid
  back history right; amounts that cannot be kept say why; a photo too big to send is no longer retried forever.
- **Open our Google Sheet** at the foot of the page once you are in. It needs a Google account the Sheet is shared
  with; everything is also on the page.

## v0.1.0 — 2026-10-11

- Version number shown in the header; `version.json` published beside the page.
- "Update available" button: the page checks for a newer release when opened, when brought back to the foreground,
  and every 15 minutes, then reloads on click.
- `npm run release` bumps the version, updates this file, tags, and pushes; GitHub Actions deploys the page and
  creates a GitHub Release.
- M0 walking skeleton: Vite front end on GitHub Pages, Apps Script API with `whoami` and a locked test write,
  Google sign-in wiring, owner setup guide (`docs/SETUP.md`).
