// Public settings for the web page. Secrets never go here: the household passcode is checked by the script and is not in
// the page.
//
// Households do not use this: the owner's phone link (Receipt Logger > Phone link in the Sheet) connects each phone,
// and the page keeps that on the phone (src/connect.ts). A developer may paste a script address here for their own
// build; a phone link still wins over it.

/** Apps Script web app URL. Starts with https://script.google.com/macros/s/ and ends in /exec */
export const APPS_SCRIPT_URL = 'PASTE_APPS_SCRIPT_URL_HERE';
