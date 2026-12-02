/**
 * setup(): run once by the owner from the Apps Script editor (Run > setup).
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

  // 2. Tabs.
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

  // 3. Settings: drop the keys of the M0 version, add the new ones, set the version.
  if (plans[TAB_SETTINGS] === 'keep') updateSettings_(ss.getSheetByName(TAB_SETTINGS), log);

  // 4. The empty "Sheet1" a new spreadsheet starts with.
  var blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) {
    ss.deleteSheet(blank);
    log.push('Removed the empty Sheet1 tab.');
  }

  // 5. The photo folder.
  if (!readText(settingsFromRows(openTab_(ss, TAB_SETTINGS).rows).photo_folder_id)) {
    var folder = Drive.Files.create({ name: 'Receipt Logger photos', mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' });
    setSetting_(ss.getSheetByName(TAB_SETTINGS), 'photo_folder_id', folder.id);
    log.push('Made the Drive folder "Receipt Logger photos".');
  }

  if (!log.length) log.push('Everything was already set up. Nothing changed.');
  if (!readProp_(PROP_PASSCODE, null)) log.push('Next: reload the Sheet, then menu Receipt Logger > Set passcode.');
  log.forEach(function (line) { console.log(line); });
  return log.join('\n');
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

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Receipt Logger')
    .addItem('Set passcode', 'menuSetPasscode')
    .addItem('Set reader key', 'menuSetReaderKey')
    .addToUi();
}

/** Typed into a prompt, never into a cell. Setting a new one signs every phone and computer out. */
function menuSetPasscode() {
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
      ui.alert('The passcode is set. Tell it to each other in person, not in a message.');
      return;
    }
  }
}

/** The Claude key, typed into a prompt and kept in Script Properties: never in a cell, never on the page. */
function menuSetReaderKey() {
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
