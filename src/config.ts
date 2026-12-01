// Public settings for the web page. The script address is public by design (anyone can see it in the page source), so it
// lives in the repo. Secrets never go here: the household passcode is checked by the script and is not in the page.
//
// The owner pastes the real value in after setup (docs/SETUP.md). Until then the page says it is not set up yet.

/** Apps Script web app URL, printed by `npm run gas:deploy`. Starts with https://script.google.com/macros/s/ and ends in /exec */
export const APPS_SCRIPT_URL = 'PASTE_APPS_SCRIPT_URL_HERE';
