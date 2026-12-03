# Developer setup (with clasp)

**Setting up a household? Use [OWNER-SETUP.md](OWNER-SETUP.md) instead.** It needs only a browser: the owner copies the template Sheet, uses its **Receipt Logger** menu, and gets a phone link. No terminal, no clasp, and no new release of the page.

This guide is the developer path: the same Sheet and script made from this repo with clasp, so you can push script changes from here. The end of this guide shows how the maintainer makes the template Sheet that owners copy.

This path is for **the owner**: whichever of you will hold the household's Google Sheet. The Sheet, the receipt photos and the small server program (an "Apps Script") live in the owner's Google account. The other person needs no Google account for this: both of you come in with one household passcode.

Do every step while signed in to **the owner's Google account**. It takes about 25 minutes. Nothing here costs money, and no Google Cloud project is needed.

What you need:
- The computer that has the `Receipt Logger` folder, with Node.js installed.
- Both phones, plus a computer with Chrome, for the checks at the end.

---

## Part 1. Turn on the Apps Script API (2 minutes)

1. Open Chrome and make sure the owner's Google account is the one signed in (click your picture in the top-right corner of google.com to check).
2. Go to **https://script.google.com/home/usersettings**
3. Find **Google Apps Script API** and click the switch so it says **On**.

## Part 2. Make the Sheet and the script (8 minutes)

1. In File Explorer, open the `Receipt Logger` folder (the one that contains `package.json`). Click once in the address bar at the top, type `powershell` and press **Enter**. A terminal window opens. Type each command below into it and press **Enter**.
2. `npm install` (about a minute, once only).
3. `npm run gas:login`. A browser tab opens. Choose **the owner's** account and click **Allow** (or **Continue**) on each screen. Close the tab when it says you are logged in.
4. `npm run gas:create`. It makes a Google Sheet named **Receipt Logger** and prints its link. It also makes a file called `.clasp.json`, which says which script is yours. Keep it. It is not a password.
5. `npm run gas:push`. It uploads the program to your script.

## Part 3. Run setup once (5 minutes)

1. Open **Google Drive** and open the Sheet named **Receipt Logger**.
2. In its menu bar click **Extensions → Apps Script**. The script editor opens in a new tab.
3. In the file list on the left click **Setup.gs**. In the drop-down above the code choose **setup**, then click **Run**.
4. A box says **Authorization required**. Click **Review permissions** and choose the owner's account.
   - You will see **"Google hasn't verified this app"**. This is expected: the app is yours, and only you are approving it. Click **Advanced**, then **Go to Receipt Logger (unsafe)**.
   - The next screen lists what the script may do: this one Sheet, only the Drive files it makes itself, connecting to outside services, and showing its menu. Click **Allow**.
5. The **Execution log** ends with "Next: Receipt Logger > 2. Set passcode." Reload the Sheet so the menu appears.

If it says **"Setup stopped and changed nothing"**, a tab holds rows it does not know. Nothing was touched. Send the message to whoever looks after the program.

**Already set up before the Learned tab?** Run **setup** once more the same way. It adds the **Learned** tab and keeps every receipt, item and photo as they are. Until then everything works; the page just does not learn.

### The Learned tab

When you fix a store name, an item name or a category in a receipt the page read, and Save it, the Sheet keeps that fix in the **Learned** tab. The next time a photo from that store is read, on either phone, the page fills in your fix and marks it **Learned** in green, with what was read underneath and a **Use what was read** link. It learns only names and categories, never amounts, dates, whose it is or who paid. To forget a fix, tap **Use what was read** and Save, or delete its row in the **Learned** tab. Leave row 1 of the tab as it is.

## Part 4. Set the household passcode (2 minutes)

Do this part yourself, on your own computer, signed in to your own Google account (the one that owns the Sheet). Type the passcode yourself. Nobody else sees it, including anyone helping you set up: if someone is helping, they step away for these two minutes, and you never send it to them or paste it into a chat.

1. Go back to the Sheet and reload it. After a few seconds a menu named **Receipt Logger** appears on the right of the menu bar.
2. Click **Receipt Logger → 2. Set passcode**. Type a passcode of at least 12 characters. Four random words work well, and the box suggests some.
3. Tell it to the other person in person, not in a message. It is not stored anywhere it could be read: if you forget it, set a new one the same way.

Setting a new passcode signs every phone and computer out. Do that if a phone is lost.

## Part 5. Publish the script (3 minutes)

1. In the terminal: `npm run gas:deploy`. It ends by printing a **Web app URL** that starts with `https://script.google.com/macros/s/` and ends with `/exec`. Copy it.
2. Paste that URL into a new Chrome tab. You should see one line of text with `SIGN_IN` in it. That is right: the script tells nothing to anyone who has not come in.
3. In the Apps Script tab click **Deploy → Manage deployments**. It should say **Web app**, **Execute as: Me**, **Who has access: Anyone**.

Later, when the program changes, run `npm run gas:deploy` again. The URL stays the same.

## Part 6. Connect the phones (3 minutes)

In the Sheet click **Receipt Logger → 4. Phone link** (if it asks, paste the Web app URL from Part 5) and open that link on each phone, as in steps 5 and 6 of [OWNER-SETUP.md](OWNER-SETUP.md). The link is the page address with `#connect=` and your `/exec` URL; the page keeps the URL on that device and shows it as `?connect=` in the address bar, so a bookmark or Home Screen icon keeps it.

Optional, for a page that every device should use without a link: put the URL into `src/config.ts` in place of `PASTE_APPS_SCRIPT_URL_HERE`, keeping the single quotes, and release. A phone link still wins over it. The URL is public by design: without the passcode it gives nothing away. Never put the passcode there.

## Part 7. Optional: let the other person look at the Sheet

Share the Sheet as **Viewer**. Do **not** make the other person an **Editor**: an editor can open the script and read or change what protects the passcode. Adding and changing receipts is done on the page, which needs no sharing.

## Part 8. Optional: let Claude read the photos (10 minutes)

The key is optional. Without it, photos are read on the phone itself, free: the page reads the printed text and picks out the store, date, total, tax and tip and the items, and marks what it is unsure of. Nothing leaves the phone for that, and the first reading downloads about 7 MB once (the phone keeps it). It works best on clear, flat, well-lit receipts; a crumpled or dark photo often leaves fields to type in.

With a key, Claude reads them instead, which is better on hard photos: Claude Haiku reads it, and Claude Sonnet tries once more only when the prices do not add up. That costs well under a cent for most receipts (a few cents to about $2 a month at three receipts a day, estimated). If the key stops working or the money runs out, the next photo is simply read on the phone again. The form looks the same either way, with a small line under the title: "Read on this phone" or "Read by Claude".

1. Go to **https://console.anthropic.com**, make an account that pays per use (a Claude Pro or Max subscription cannot be used for this), and add a card.
2. Under **Limits**, set the monthly spending limit to **$5**, and leave automatic reload off. Anthropic stops answering above it, so the page can never spend more.
3. Under **API keys**, make a new key used only for this, named "Receipt Logger", and copy it. It is shown once. Whoever owns the Sheet can see it in the script's settings; if it ever leaks, delete it at console.anthropic.com under API keys, make a new one, and paste the new one with Set reader key.
4. In the Sheet click **Receipt Logger → Set reader key**, paste the key, and click OK. It is kept in the script only, never on the page or in the Sheet.
5. On the page, add a photo of a receipt and tap **Read it**. **Pass:** after a few seconds the form is filled in and says what to check.

To stop using Claude, click **Set reader key** again and leave the box empty: the next photo is read on the phone again. The household can have Claude read 60 photos an hour (the **Settings** tab, `read_limit_per_hour`).

Only real photos can show these, so please try each once and note what happened:

- A clear receipt fills in store, date, total and the items, and says they all add up.
- A long receipt in two photos is read as one.
- A crumpled or dark photo marks what it was unsure of, or says it could not read it and leaves the form to type in.
- No card number, phone number or name appears anywhere in the form or the Sheet.
- The Anthropic console shows the spending, a few cents at most.

---

## First check on real devices: can the page reach the script?

Do this as soon as Part 6 is done, before anything else is built on top. On this computer the preview needs the URL: open it with `#connect=` and the URL after the address, or put it in `src/config.ts`. In the terminal run `npm run build`, then `npx vite preview --host`. It prints a **Local** address for this computer and a **Network** address for phones on the same Wi-Fi.

Open it on **iPhone Safari**, **Android Chrome** and **Chrome on a computer**, put in the passcode, and on each one:

1. Come in. **Pass:** the list appears. **Fail:** it says there is no connection while the internet works. This is the most important result to report, because it changes how the app must be built.
2. Tap **Add a receipt → Take or choose a photo** and pick a photo from the phone's library, then one straight from the camera. **Pass:** it says "Photo kept." and the photo shows.
3. Type a store and a total, **Save**, and look for the row in the Sheet.

Only your own devices and accounts can show these, so please try each one once:

- The permission screen in Part 3 lists only the few things named there, and the **Set passcode** prompt works.
- A large photo goes through, and an iPhone photo (HEIC) arrives as a picture.
- Coming in takes a few seconds at most.
- A store typed as `=1+1` shows as that text in the Sheet.
- Both phones saving at the same moment keeps both receipts.
- After a week without opening the page, a phone is still signed in.

```
Part 5 step 3 (Manage deployments says):
iPhone Safari:    came in: yes / no   library photo: yes / no   camera photo: yes / no   saved: yes / no
Android Chrome:   came in: yes / no   library photo: yes / no   camera photo: yes / no   saved: yes / no
Computer Chrome:  came in: yes / no   photo: yes / no           saved: yes / no
Seconds to come in:
Anything odd:
```

---

## If the Sheet has to move to another Google account

1. The old owner opens the Sheet and makes a copy for safety, and downloads the **Receipt Logger photos** folder from Drive.
2. On the computer, rename `.clasp.json` to `.clasp.old.json`, run `npx clasp logout`, then do Parts 1 to 6 with the new owner's account. This makes a new Sheet, a new passcode and a new URL.
3. Copy the rows of each tab except **Settings** from the old Sheet into the same tabs of the new one, keeping row 1 as it is. Photos do not move by themselves: the new script can only open photos it made. Keep the downloaded folder.
4. In the old Sheet's script editor, **Deploy → Manage deployments → Archive**, so the old address stops answering.

This has not been tried yet. Keep the old Sheet until the new one has been checked.

---

## If something goes wrong

| What you see | What it usually means | What to do |
|---|---|---|
| `gas:create` says the Apps Script API is not enabled | Part 1 not done, or on a different account | Redo Part 1 on the owner's account, wait 2 minutes, retry |
| No **Receipt Logger** menu in the Sheet | The Sheet was not reloaded, or Part 3 was not done | Reload the Sheet and wait a few seconds |
| The page says it is not connected to your household's Google Sheet yet | That device has not opened the phone link, or the URL does not end in `/exec` | Open the phone link (Part 6) on it |
| "That passcode is not right" | A typing slip, or no passcode set yet | Try again, or set a new one (Part 4) |
| "Too many tries. Please wait" | More than 10 wrong tries in 15 minutes | Wait as long as it says. Devices already in keep working |
| "Google sent something the page could not read" | The script is not approved or not deployed as a web app | Repeat Part 3 steps 3 and 4, then `npm run gas:deploy` |
| "We could not read that one" on every photo | With a key: a wrong key, or the monthly limit reached. Without one: the photos are too dark, blurred or crumpled for the phone | Redo Part 8 steps 3 and 4, or look at the limit in the Anthropic console; or take the photo flat in good light. Typing by hand always works |
| "Too many photos were read in the last hour" | More than 60 readings in an hour | Wait as long as it says, or type it in |
| A message about a heading in a tab | Row 1 of that tab was changed | Change it back to what the message says. Sorting and filtering are fine; renaming or moving row 1 is not |

---

## Maintainer: the template Sheet

Owners start from a copy of one template Sheet ([OWNER-SETUP.md](OWNER-SETUP.md) step 1). A copy takes the Sheet's script as it is at that moment, so refresh the template after every change to `apps-script/`. Copies made earlier keep their old script.

1. Once: Part 1 above, `npm install` and `npm run gas:login`, on the maintainer's Google account.
2. `npm run template`. The first run makes a Sheet named **Receipt Logger** with its own script and writes `.clasp.template.json` (its ids, kept out of git like `.clasp.json`). Every run copies `src/shared/receipts.js` into `apps-script/Shared.js` and pushes `apps-script/` into the template's script. It prints the Sheet's address and its copy link (`https://docs.google.com/spreadsheets/d/<id>/copy`).
3. Once: open the Sheet, **Share → General access → Anyone with the link**, **Viewer**.
4. Send the copy link with the guide, or put it in place of `<TEMPLATE_LINK>` in a copy of the guide you send. Do not commit it: this repo is public.

Never run **Set up**, **Set passcode** or **Set reader key** in the template, and never deploy it: a copy would carry its tabs. **Set up** clears a passcode, devices or reader key that came with a copy, as a safety net, but not tabs or rows.
