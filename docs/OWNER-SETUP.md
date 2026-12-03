# Set up Bark & Budget (for the owner)

Bark & Budget is the household's receipt page. Its Google Sheet and the Sheet's menu are still called **Receipt Logger**.

This guide is for **the owner**: whichever of you keeps the household's Google Sheet. The Sheet and the receipt photos live in your Google account. The other person needs no Google account: you both come in with one household passcode.

You need a computer with Chrome, signed in to your own Google account, and your phone. It takes about 15 minutes and costs nothing.

## 1. Make your copy of the Sheet

1. Open this link on the computer: [Make a copy of the Receipt Logger Sheet](<TEMPLATE_LINK>). (The person who sent you this guide sent you the link too.)
2. Click **Make a copy**. Your own Sheet opens. It is in your Google Drive, and nobody else can see it.
3. Wait a few seconds. A menu named **Receipt Logger** appears in the menu bar, to the right of **Help**. If it does not, reload the page.

## 2. Set up

1. Click **Receipt Logger > 1. Set up**.
2. The first time, Google asks you to allow it:
   - Click **Continue** (or **Review permissions**) and choose your account.
   - You will see **"Google hasn't verified this app"**. This is expected: the Sheet is yours and only you are allowing it. Click **Advanced**, then **Go to ... (unsafe)**.
   - The list says what it may do: this Sheet, only the Drive files it makes itself (the photos), connecting to outside services, and showing its menu. Click **Allow**.
3. If nothing more happens after **Allow**, click **Receipt Logger > 1. Set up** again.
4. A box lists the tabs it made and ends with "Next: Receipt Logger > 2. Set passcode." Click **OK**.

## 3. Set the household passcode

Do this yourself and type it yourself. Nobody else should see it, not even someone helping you.

1. Click **Receipt Logger > 2. Set passcode**.
2. Type a passcode of at least 12 characters. Four random words work well, and the box suggests some. Click **OK**.
3. You will tell it to the other person in person later, never in a message. If you forget it, set a new one the same way.

## 4. Publish it

This lets the phones reach your Sheet. **Receipt Logger > 3. How to publish** shows these same steps.

1. In the Sheet's menu bar click **Extensions > Apps Script**. A new tab opens.
2. Click the blue **Deploy** button (top right), then **New deployment**.
3. Next to **Select type**, click the gear, then **Web app**.
4. Set **Execute as** to **Me**, and **Who has access** to **Anyone**. Not "Anyone with Google account": the other person does not sign in to Google.
5. Click **Deploy**. If Google asks, click **Authorize access** and allow it as in step 2.
6. Copy the **Web app URL** it shows (it ends with `/exec`). Missed it? **Deploy > Manage deployments** shows it again.
7. Click **Done**.

## 5. Get the phone link

1. Back in the Sheet, click **Receipt Logger > 4. Phone link**.
2. If it asks for the **Web app URL**, paste the one you copied in step 4 and click **OK**. Lost it? In the Apps Script tab click **Deploy > Manage deployments**, then **Copy** under **Web app URL**.
3. A box shows your phone link. Click **Copy**.
4. Send the link to yourself (an email to yourself works) and open it on **your phone**. Put in the passcode. You should see the list of receipts, empty for now.
5. Send the link to the other person in a private message. Tell them the passcode in person.

If it says the address "did not answer", copy the **Web app URL** from **Deploy > Manage deployments** and paste it. If the link box says it "could not check this address", open the link on your phone anyway; if the page says it is not connected, **Who has access** must be **Anyone**. To paste a different address, click **Use another address** in that box, then **4. Phone link** again.

## 6. Put it on each phone's Home Screen

Do these in this order, so the Home Screen icon stays connected.

**iPhone**

1. Open the phone link in **Safari** (not inside a message or another app: tap and hold the link and choose Open in Safari, or paste it into Safari).
2. Put in the passcode and check that the list shows.
3. Tap **Share** (the square with an arrow), then **Add to Home Screen**. The name **Bark & Budget** and the icon with Tibia are filled in. Tap **Add**.
4. Open Bark & Budget from the Home Screen icon and put in the passcode once more. It opens as its own app, without Safari's address bar, and keeps its own sign-in, separate from Safari.

**Android**

1. Open the phone link in **Chrome**.
2. Put in the passcode and check that the list shows.
3. Tap the menu (three dots), then **Add to Home screen**, then **Install** (or **Add**).
4. Open Bark & Budget from the Home Screen icon. It opens as its own app. If it asks for the passcode, put it in once more.

**A computer:** open the phone link in Chrome, come in, and bookmark the page.

Each phone or computer needs the link only once. After that, the page and its icon remember your Sheet.

## Optional: let the other person look at the Sheet

Share the Sheet as **Viewer**. Do **not** make the other person an **Editor**: an editor can open the script and change what protects the passcode. Adding and changing receipts is done on the page, which needs no sharing.

## Optional: let Claude read the photos

Without this, photos are read on the phone itself, free. That works best on clear, flat, well-lit receipts. Claude reads hard photos better, for well under a cent a receipt (about a few cents to $2 a month at three receipts a day).

1. Go to **https://console.anthropic.com**, make an account that pays per use (a Claude Pro or Max subscription cannot be used for this), and add a card.
2. Under **Limits**, set the monthly spending limit to **$5**, and leave automatic reload off.
3. Under **API keys**, make a new key named "Receipt Logger" and copy it. It is shown only once.
4. In the Sheet click **Receipt Logger > Set reader key**, paste the key, and click **OK**. It stays in your Sheet's script, never on the page.

To stop, click **Set reader key** again and leave the box empty.

## Good to know

- **A phone is lost:** set a new passcode (**Receipt Logger > 2. Set passcode**). Every phone and computer has to come in again with the new one.
- **Updates:** the page updates itself; it shows **Update available** when there is a new version. The part inside your Sheet does not update itself. If it ever needs to, the person who sent you this guide will tell you how.
- **Do not** rename the tabs or change row 1 of any tab. Sorting and filtering are fine.

## If something goes wrong

| What you see | What to do |
|---|---|
| No **Receipt Logger** menu | Reload the Sheet and wait a few seconds. Make sure you are in your copy, not the original. |
| Nothing happens after **Allow** | Click the same menu item again. |
| "Setup stopped and changed nothing" | A tab holds rows it does not know. Nothing was touched. Send the message to the person who sent you this guide. |
| **Phone link** says to do step 1 or step 2 first | Do that step, then click **4. Phone link** again. |
| **Phone link** asks for the Web app URL | Paste the Web app URL from step 4. Not published yet? Do step 4 first. |
| **Phone link** says the address "did not answer" | In the Apps Script tab, **Deploy > Manage deployments** must show **Web app**, **Execute as: Me**, **Who has access: Anyone**. Copy the **Web app URL** there and paste it. |
| The page says it is not connected to your household's Google Sheet | Open the phone link once more on that phone. |
| "That passcode is not right" | A typing slip, or the passcode was changed. Try again. |
| "Too many tries. Please wait" | Wait as long as it says. Phones already in keep working. |
| "Google sent something the page could not read" | In step 4, **Who has access** must be **Anyone**. In the Apps Script tab, **Deploy > Manage deployments** shows it. |
| The Home Screen icon asks to be connected | Delete the icon, then do step 6 again in that order. |
| The page says "This link is for a different household Sheet" | Tap **OK** only if the owner of your Sheet sent you that link. Otherwise tap **Cancel**: the phone stays with your Sheet. |
| The phone should forget this Sheet | On the passcode screen, tap **Connected to another Sheet?** Then open the right phone link. |
