/**
 * setup(): run once by the owner from the Sheet (Receipt Logger > Set up), or from the Apps Script editor (Run > setup).
 * Makes the tabs and the photo folder. A Sheet from the M0 version is brought up to date only if it holds nothing but
 * M0 test rows; any other row and it stops, changes nothing and says so. Running it again changes nothing.
 */
function setup() {
  var ss = spreadsheet_();
  var log = [];

  // 1. Look at everything before changing anything.
  var problems = [];
  var plans = {};
  Object.keys(HEADERS).forEach(function (name) {
    plans[name] = planTab_(ss, name, problems);
  });
  if (problems.length) {
    throw new Error('Setup stopped and changed nothing. ' + problems.join(' '));
  }

  // 2. A passcode, devices or key that came with a copy of someone else's Sheet (the template, say) go before this
  //    household starts. A copy is a Sheet whose id is not the one Set up last ran in. A Sheet set up before that id
  //    was kept has none: only one with no Receipts tab yet is treated as new, so a re-run never drops a real passcode.
  var madeFor = readProp_(PROP_SHEET_ID, '');
  if (madeFor ? madeFor !== ss.getId() : plans[TAB_RECEIPTS] === 'create') forgetCopiedSecrets_(log);
  if (readProp_(PROP_SHEET_ID, '') !== ss.getId()) writeProp_(PROP_SHEET_ID, ss.getId());

  // 3. Tabs.
  Object.keys(HEADERS).forEach(function (name) {
    if (plans[name] === 'keep') return;
    var sheet = plans[name] === 'create' ? ss.insertSheet(name) : ss.getSheetByName(name);
    if (plans[name] === 'rewrite') sheet.clear();
    var rows = [HEADERS[name]];
    if (name === TAB_SETTINGS) rows = rows.concat(DEFAULT_SETTINGS);
    if (name === TAB_CATEGORIES) rows = rows.concat(DEFAULT_CATEGORIES.map(function (c) { return [c[0], c[1], true]; }));
    sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    styleTab_(sheet, name);
    log.push(name + (plans[name] === 'create' ? ': tab made.' : ': brought up to date.'));
  });

  // 4. Settings: drop the keys of the M0 version, add the new ones, set the version.
  if (plans[TAB_SETTINGS] === 'keep') updateSettings_(ss.getSheetByName(TAB_SETTINGS), log);

  // 5. The empty "Sheet1" a new spreadsheet starts with.
  var blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) {
    ss.deleteSheet(blank);
    log.push('Removed the empty Sheet1 tab.');
  }

  // 6. The photo folder.
  if (!readText(settingsFromRows(openTab_(ss, TAB_SETTINGS).rows).photo_folder_id)) {
    var folder = Drive.Files.create({ name: 'Receipt Logger photos', mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' });
    setSetting_(ss.getSheetByName(TAB_SETTINGS), 'photo_folder_id', folder.id);
    log.push('Made the Drive folder "Receipt Logger photos".');
  }

  if (!log.length) log.push('Everything was already set up. Nothing changed.');
  if (!readProp_(PROP_PASSCODE, null)) log.push('Next: Receipt Logger > 2. Set passcode.');
  log.forEach(function (line) { console.log(line); });
  return log.join('\n');
}

/** Clears every script property and the cached device list. Only for a copy, or a Sheet with no household in it yet. */
function forgetCopiedSecrets_(log) {
  var props = PropertiesService.getScriptProperties();
  if (!props.getKeys().length) return;
  props.deleteAllProperties();
  CacheService.getScriptCache().remove(CACHE_SESSIONS);
  log.push('Cleared a passcode, devices or reader key that came with the copy. Set your own passcode next.');
}

/** What setup must do with a tab: create, rewrite or keep. Adds a plain sentence to problems when it must not touch it. */
function planTab_(ss, name, problems) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) return 'create';
  var last = sheet.getLastRow();
  if (last === 0) return 'rewrite';
  var values = sheet.getRange(1, 1, last, Math.max(sheet.getLastColumn(), HEADERS[name].length)).getValues();
  if (name === TAB_SETTINGS && !checkHeaders(name, values[0], HEADERS[name])) {
    var version = Number(settingsFromRows(values.slice(1)).schema_version);
    if (version > SCHEMA_VERSION) problems.push('The Sheet is schema_version ' + version + ', newer than this script (' + SCHEMA_VERSION + ').');
    return 'keep';
  }
  if (!checkHeaders(name, values[0], HEADERS[name])) return 'keep';
  var rows = values.slice(1).filter(function (r) { return r.some(function (v) { return v !== '' && v !== null; }); });
  var replaceable = name === TAB_RECEIPTS || name === TAB_ITEMS
    ? rows.every(function (r) { return name === TAB_RECEIPTS && readText(r[2]) === M0_TEST_STORE; })
    : false;
  if (replaceable) return 'rewrite';
  problems.push('The "' + name + '" tab has ' + (rows.length ? 'rows that are not M0 test rows, or a header' : 'a header') + ' that setup does not know.');
  return 'keep';
}

function styleTab_(sheet, name) {
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, HEADERS[name].length).setFontWeight('bold').setBackground('#eaf4fc');
  var room = sheet.getMaxRows() - 1;
  HEADERS[name].forEach(function (h, i) {
    if ((MONEY_COLUMNS[name] || []).indexOf(h) >= 0) sheet.getRange(2, i + 1, room, 1).setNumberFormat('0.00');
    else if (h === 'Date') sheet.getRange(2, i + 1, room, 1).setNumberFormat('yyyy-mm-dd');
  });
}

function updateSettings_(sheet, log) {
  var rows = sheet.getRange(1, 1, sheet.getLastRow(), 3).getValues();
  for (var i = rows.length - 1; i >= 1; i--) {
    if (OLD_SETTINGS.indexOf(readText(rows[i][0])) >= 0) {
      sheet.deleteRows(i + 1, 1);
      log.push('Settings: removed ' + rows[i][0] + '.');
    }
  }
  var have = settingsFromRows(sheet.getRange(1, 1, sheet.getLastRow(), 3).getValues().slice(1));
  DEFAULT_SETTINGS.forEach(function (d) {
    if (!(d[0] in have)) {
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, 3).setValues([d]);
      log.push('Settings: added ' + d[0] + '.');
    }
  });
  if (Number(have.schema_version) !== SCHEMA_VERSION) {
    setSetting_(sheet, 'schema_version', SCHEMA_VERSION);
    log.push('Settings: schema_version is now ' + SCHEMA_VERSION + '.');
  }
}

function setSetting_(sheet, key, value) {
  var keys = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues();
  for (var i = 1; i < keys.length; i++) {
    if (readText(keys[i][0]) === key) {
      sheet.getRange(i + 1, 2, 1, 1).setValues([[value]]);
      return;
    }
  }
  throw new Error('Settings has no "' + key + '" row.');
}

// ---- the Sheet menu

/** The owner's steps, in order (docs/OWNER-SETUP.md). A simple trigger: it runs before the script is approved. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Receipt Logger')
    .addItem('1. Set up', 'menuSetup')
    .addItem('2. Set passcode', 'menuSetPasscode')
    .addItem('3. How to publish', 'menuPublishSteps')
    .addItem('4. Phone link', 'menuPhoneLink')
    .addSeparator()
    .addItem('Set reader key', 'menuSetReaderKey')
    .addToUi();
}

/** setup() from the menu: the same tabs and folder, with what it did in a box instead of the editor's log. */
function menuSetup() {
  var ui = SpreadsheetApp.getUi();
  try {
    ui.alert(setup());
  } catch (err) {
    ui.alert(err && err.message ? err.message : String(err));
  }
}

/** Typed into a prompt, never into a cell. Setting a new one signs every phone and computer out. */
function menuSetPasscode() {
  if (!setUpHere_()) return;
  var ui = SpreadsheetApp.getUi();
  var random = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid(), Utilities.Charset.UTF_8);
  var problem = '';
  for (;;) {
    var answer = ui.prompt('Set the household passcode',
      (problem ? problem + '\n\n' : '') + 'At least ' + PASSCODE_MIN + ' characters. Four random words work well, for example:\n\n' +
      suggestPasscode(random) + '\n\nEvery phone and computer will have to come in again.', ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    problem = setPasscode_(answer.getResponseText());
    if (!problem) {
      ui.alert('The passcode is set. Tell it to each other in person, not in a message.\n\nNext, if the script is not published yet: Receipt Logger > 3. How to publish.');
      return;
    }
  }
}

/** The Claude key, typed into a prompt and kept in Script Properties: never in a cell, never on the page. */
function menuSetReaderKey() {
  if (!setUpHere_()) return;
  var ui = SpreadsheetApp.getUi();
  var problem = '';
  for (;;) {
    var answer = ui.prompt('Set the reader key',
      (problem ? problem + '\n\n' : '') + 'Paste the Claude API key that reads receipt photos. It is kept inside this script and is not shown again.\n\n' +
      'Leave it empty to turn reading off. Receipts can always be typed in by hand.', ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    problem = setReaderKey_(answer.getResponseText());
    if (!problem) {
      ui.alert(readProp_(PROP_READER_KEY, '') ? 'The reader key is set. Keep the monthly spending limit at Anthropic.' : 'Reading photos is off.');
      return;
    }
  }
}

// ---- publishing, and the phone link

var PROP_WEB_APP_URL = 'WEB_APP_URL';
/** The id of the spreadsheet Set up last ran in. Another id means this script came with a copy of someone's Sheet. */
var PROP_SHEET_ID = 'SHEET_ID';

/** True when this script came with a copy and Set up has not run in the copy yet (see setup step 2). */
function copiedNotSetUp_() {
  var madeFor = readProp_(PROP_SHEET_ID, '');
  return madeFor !== '' && madeFor !== spreadsheet_().getId();
}

/** For the menu steps after Set up: false, with a box saying so, while a copy still holds what came with it. */
function setUpHere_() {
  if (!copiedNotSetUp_()) return true;
  SpreadsheetApp.getUi().alert('Do step 1 first: Receipt Logger > 1. Set up.');
  return false;
}

/** The clicks that publish the script as the web app. Google keeps them in the editor, so the menu can only list them. */
var PUBLISH_STEPS = [
  'Publish the script once, so the phones can reach it:',
  '',
  '1. In the Sheet\'s menu bar click Extensions > Apps Script. The script opens in a new tab.',
  '2. Click the blue Deploy button (top right), then New deployment.',
  '3. Next to "Select type" click the gear, then Web app.',
  '4. Execute as: Me. Who has access: Anyone (not "Anyone with Google account").',
  '5. Click Deploy. If Google asks, click Authorize access and allow it as before.',
  '6. Copy the Web app URL it shows (it ends with /exec). Later, Deploy > Manage deployments shows it again.',
  '7. Click Done.',
  '',
  'Then come back here: Receipt Logger > 4. Phone link, and paste the Web app URL if it asks.'
].join('\n');

function menuPublishSteps() {
  SpreadsheetApp.getUi().alert(PUBLISH_STEPS);
}

/** Where the owner finds the address of the deployment. */
var WEB_APP_URL_CLICKS = 'In the Sheet click Extensions > Apps Script, then Deploy > Manage deployments. ' +
  'Click the Web app deployment, then Copy under Web app URL. It starts with https://script.google.com/ and ends with /exec.';

/**
 * The addresses to try, best first: the one the owner pasted (kept), then what Google says this script is at.
 * In a script bound to a Sheet, ScriptApp.getService().getUrl() can name an id that is not the deployment and answers
 * "page not found" (seen 2026-12-03), so neither is trusted until it answers like this script (answersLikeUs_).
 */
function webAppCandidates_() {
  var found = [];
  var kept = readText(readProp_(PROP_WEB_APP_URL, '')).trim();
  if (isScriptUrl(kept)) found.push(kept);
  var given = '';
  try {
    var service = ScriptApp.getService();
    given = service && service.getUrl ? String(service.getUrl() || '').trim() : '';
  } catch (err) {
    given = '';
  }
  if (isScriptUrl(given) && found.indexOf(given) < 0) found.push(given);
  return found;
}

/**
 * True when the address answers a stranger the way this script does: POST {"action":"whoami"} with no session gets
 * SIGN_IN. A 404, a Google sign-in page (access not "Anyone") or anything else is false.
 */
function answersLikeUs_(url) {
  try {
    var res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'text/plain', payload: JSON.stringify({ action: 'whoami' }),
      muteHttpExceptions: true, followRedirects: true
    });
    if (res.getResponseCode() !== 200) return false;
    var body = JSON.parse(res.getContentText());
    return !!(body && body.ok === false && body.error && body.error.code === 'SIGN_IN');
  } catch (err) {
    return false;
  }
}

/** Shown with the link when the owner pasted an address the Sheet could not check (see menuPhoneLink). */
var UNCHECKED_NOTE = 'Could not check this address from the Sheet. Open the link on your phone; if it says not connected, ' +
  'check Deploy > Manage deployments: Who has access must be Anyone.';

/** 1 while the kept WEB_APP_URL is one the owner pasted and the Sheet could not check. Such an address is trusted. */
var PROP_WEB_APP_URL_PASTED = 'WEB_APP_URL_PASTED';

/**
 * Shows the phone link with a Copy button. Says which step is missing if one is. An address the script found itself
 * (Google's, or a kept one that was checked) gives a link only if it answers like this script. When none does, it asks
 * for the Web app URL. A pasted address of the right shape is kept and shown even if the check fails, with
 * UNCHECKED_NOTE and the WEB_APP_URL_PASTED mark: a fetch from the script to its own /exec is not proven to work, and
 * the owner copied it from Manage deployments. A marked address is shown again on later runs without asking (with the
 * note while the check fails); the dialog's "Use another address" forgets it. Any address that passes the check, pasted
 * or Google's, clears the mark.
 */
function menuPhoneLink() {
  var ui = SpreadsheetApp.getUi();
  if (!spreadsheet_().getSheetByName(TAB_RECEIPTS) || copiedNotSetUp_()) {
    ui.alert('Do step 1 first: Receipt Logger > 1. Set up.');
    return;
  }
  if (!readProp_(PROP_PASSCODE, null)) {
    ui.alert('Do step 2 first: Receipt Logger > 2. Set passcode.');
    return;
  }
  var tried = webAppCandidates_();
  var url = '';
  for (var i = 0; i < tried.length && !url; i++) {
    if (answersLikeUs_(tried[i])) url = tried[i];
  }
  var note = '';
  var kept = readText(readProp_(PROP_WEB_APP_URL, '')).trim();
  if (!url && isScriptUrl(kept) && readProp_(PROP_WEB_APP_URL_PASTED, 0) === 1) {
    url = kept;
    note = UNCHECKED_NOTE;
  }
  var problem = tried.length
    ? 'The address this Sheet knows did not answer as the published script, so there is no link yet.'
    : '';
  while (!url) {
    var answer = ui.prompt('Phone link',
      (problem ? problem + '\n\n' : '') + 'Paste the Web app URL. ' + WEB_APP_URL_CLICKS + '\n\n' +
      'Not published yet? Click Cancel and do Receipt Logger > 3. How to publish first.', ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    var pasted = answer.getResponseText().trim();
    if (!isScriptUrl(pasted)) {
      problem = 'That is not a Web app URL. It ends with /exec (an address ending in /dev is only for testing).';
    } else {
      url = pasted;
      if (tried.indexOf(pasted) >= 0 || !answersLikeUs_(pasted)) note = UNCHECKED_NOTE;
    }
  }
  if (kept !== url) writeProp_(PROP_WEB_APP_URL, url);
  if (note) writeProp_(PROP_WEB_APP_URL_PASTED, 1);
  else PropertiesService.getScriptProperties().deleteProperty(PROP_WEB_APP_URL_PASTED);
  var html = HtmlService.createHtmlOutput(phoneLinkHtml_(phoneLink(url), note)).setWidth(480).setHeight(note ? 400 : 300);
  ui.showModalDialog(html, 'Phone link');
}

/** The dialog's "Use another address": forgets the kept address, so the next Phone link asks for one. */
function phoneLinkForgetAddress() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty(PROP_WEB_APP_URL);
  props.deleteProperty(PROP_WEB_APP_URL_PASTED);
}

function escapeHtml_(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The dialog: the link, a Copy button, and what to do with it. note: one calm line above the link, or ''. With a note,
 * a "Use another address" button forgets the kept address (phoneLinkForgetAddress), in case the pasted one was wrong.
 */
function phoneLinkHtml_(link, note) {
  return '<div style="font:14px/1.45 Arial,sans-serif;color:#202124">' +
    (note ? '<p>' + escapeHtml_(note) + '</p>' : '') +
    '<p>Open this link on your phone and put in the passcode. Then send the link to the other person in a private message. ' +
    'Tell each other the passcode in person, never in a message.</p>' +
    '<input id="link" readonly value="' + escapeHtml_(link) + '" style="width:100%;box-sizing:border-box;padding:8px;font-size:13px" onclick="this.select()">' +
    '<p><button id="copy" style="padding:8px 18px;font-size:14px">Copy</button> <span id="said" role="status"></span></p>' +
    '<p style="color:#5f6368">On an iPhone: open the link in Safari first, then Share > Add to Home Screen.</p>' +
    (note ? '<p><button id="other" style="padding:6px 12px">Use another address</button> <span id="gone" role="status"></span></p>' : '') +
    '<script>(function () {' +
    'var box = document.getElementById("link"), said = document.getElementById("said");' +
    'document.getElementById("copy").onclick = function () {' +
    'box.select(); var ok = false; try { ok = document.execCommand("copy"); } catch (e) {}' +
    'if (ok) { said.textContent = "Copied."; return; }' +
    'if (navigator.clipboard) navigator.clipboard.writeText(box.value).then(function () { said.textContent = "Copied."; }, function () { said.textContent = "Press Ctrl+C to copy."; });' +
    'else said.textContent = "Press Ctrl+C to copy.";' +
    '};' +
    'var other = document.getElementById("other");' +
    'if (other) other.onclick = function () {' +
    'other.disabled = true;' +
    'google.script.run.withSuccessHandler(function () { document.getElementById("gone").textContent = "Forgotten. Close this box and click Receipt Logger > 4. Phone link again."; })' +
    '.withFailureHandler(function () { other.disabled = false; }).phoneLinkForgetAddress();' +
    '};' +
    '})();</script></div>';
}
