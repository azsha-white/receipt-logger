/**
 * Pure logic for the Receipt Logger backend: no Google services are used in this file, so node can test it.
 * The money, status, date and cleaning rules are in Shared.js (generated, see its first line).
 *
 * Apps Script loads every file into one global scope, so these are plain globals. Nothing here may use another
 * file's values while loading, only inside functions.
 */

var SCHEMA_VERSION = 2;

var TAB_RECEIPTS = 'Receipts';
var TAB_ITEMS = 'Items';
var TAB_PHOTOS = 'Photos';
var TAB_PAID_BACK = 'Paid back';
var TAB_SETTINGS = 'Settings';
var TAB_CATEGORIES = 'Categories';
/** Fixes the app learned (Shared.js learnedChanges). Optional: a Sheet set up before it works without, and setup adds it. */
var TAB_LEARNED = 'Learned';

/** Row 1 of every tab. Checked before every write. */
var HEADERS = {
  'Receipts': ['Receipt ID', 'Date', 'Store', 'Total', 'Tax and tip', 'For', 'Paid by', 'Split how', 'Michael amount',
    'Checked at', 'Source', 'Reading', 'Added at', 'Updated at', 'Revision',
    'Status', 'Michael share', 'Sarah share', 'Not matched', 'Owed', 'Paid back', 'Still owed', 'Items', 'Categories', 'Photos'],
  'Items': ['Item ID', 'Receipt ID', 'Line', 'Kind', 'Description', 'Qty', 'Amount', 'Category', 'For', 'Unsure',
    'Date', 'Store', 'With tax and tip', 'Michael share', 'Sarah share'],
  'Photos': ['Photo ID', 'Receipt ID', 'Order', 'File ID', 'Type', 'Link', 'Added at'],
  'Paid back': ['Batch ID', 'Receipt ID', 'Amount', 'Date'],
  'Settings': ['Key', 'Value', 'Notes'],
  'Categories': ['Name', 'Keywords', 'Active'],
  'Learned': ['Kind', 'Store', 'Read as', 'Use', 'Kept', 'Changed', 'Updated']
};

/** First derived column of Receipts (1-based): everything from here on is rewritten by the script. */
var RECEIPT_DERIVED_COL = 16;

/** Columns that hold dollars, and the one that holds a day, for number formats. */
var MONEY_COLUMNS = {
  'Receipts': ['Total', 'Tax and tip', 'Michael amount', 'Michael share', 'Sarah share', 'Not matched', 'Owed', 'Paid back', 'Still owed'],
  'Items': ['Amount', 'With tax and tip', 'Michael share', 'Sarah share'],
  'Paid back': ['Amount']
};

/** Default Settings rows: [key, value, note]. */
var DEFAULT_SETTINGS = [
  ['schema_version', SCHEMA_VERSION, 'Do not edit. The script refuses a newer version than it knows.'],
  ['photo_folder_id', '', 'Drive folder for receipt photos. Filled in by setup.'],
  ['reader_model', 'claude-haiku-5-5', 'Receipt reader.'],
  ['reader_retry_model', 'claude-sonnet-5-5', 'Second try, only when the first reading does not add up.'],
  ['read_limit_per_hour', 60, 'Receipt readings per hour for the household.']
];

/** Settings keys of the M0 version that no longer exist. */
var OLD_SETTINGS = ['member_1_name', 'member_1_email', 'member_2_name', 'member_2_email', 'google_client_id',
  'allowed_origin', 'extract_rate_limit_per_hour'];
var M0_TEST_STORE = 'TEST ROW (M0)';

// ---- replies

function okResponse(data) {
  return { ok: true, data: data === undefined ? {} : data };
}

function errorResponse(code, message, extra) {
  var error = { code: code, message: message };
  Object.keys(extra || {}).forEach(function (k) { error[k] = extra[k]; });
  return { ok: false, error: error };
}

/** Stop here and answer with this error. doPost turns it into the reply. */
function fail_(code, message, extra) {
  var err = new Error(code);
  err.response = errorResponse(code, message, extra);
  throw err;
}

/** The one answer to everything before sign-in. It must not differ by a single byte. */
function signInResponse() {
  return errorResponse('SIGN_IN', 'Come in with the household passcode.');
}

/** Parse the request body. Returns { session, action, payload } or null. */
function parseEnvelope(text) {
  var body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') return null;
  var payload = body.payload === undefined || body.payload === null ? {} : body.payload;
  if (typeof payload !== 'object' || Array.isArray(payload)) return null;
  return { session: typeof body.session === 'string' ? body.session : '', action: body.action, payload: payload };
}

// ---- sheet headers and cells

/**
 * Compare a sheet's row 1 to the expected labels. Trailing blank cells are ignored; labels are compared after trimming.
 * Returns null when they match, or a SCHEMA_MISMATCH error response.
 */
function checkHeaders(tabName, actualRow, expected) {
  var actual = (actualRow || []).map(function (v) { return String(v === null || v === undefined ? '' : v).trim(); });
  while (actual.length && actual[actual.length - 1] === '') actual.pop();
  for (var i = 0; i < Math.max(actual.length, expected.length); i++) {
    var want = expected[i] === undefined ? '' : expected[i];
    var got = actual[i] === undefined ? '' : actual[i];
    if (want !== got) {
      return errorResponse('SCHEMA_MISMATCH',
        'The "' + tabName + '" tab header changed: column ' + columnLetter(i + 1) + ' should be "' + want +
        '" but is "' + got + '". Undo the edit to row 1 (sorting and filtering are fine; renaming or moving header cells is not).');
    }
  }
  return null;
}

/** 1 -> A, 27 -> AA. */
function columnLetter(n) {
  var s = '';
  while (n > 0) {
    var m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Settings tab rows (without the header) -> { key: value }. */
function settingsFromRows(rows) {
  var out = {};
  (rows || []).forEach(function (r) {
    var key = String(r[0] === null || r[0] === undefined ? '' : r[0]).trim();
    if (key) out[key] = r[1];
  });
  return out;
}

/**
 * Text for a cell. The leading apostrophe makes the Sheet keep it as the text it is: never a formula ("=..."), a
 * date ("May 5") or a number. The Sheet does not show the apostrophe or give it back.
 */
function textCell(v) {
  return v === '' || v === null || v === undefined ? '' : "'" + v;
}

function moneyCell(cents) {
  return cents === null || cents === undefined ? '' : cents / 100;
}

/** Cell -> whole cents. { cents: null, bad: true } when something is there that is not an amount. */
function readMoneyCell(v) {
  if (v === '' || v === null || v === undefined) return { cents: null, bad: false };
  var cents = typeof v === 'number' ? Math.round(v * 100) : parseMoney(v);
  if (cents === null || !isFinite(cents) || Math.abs(cents) > MAX_CENTS) return { cents: null, bad: true };
  return { cents: cents + 0, bad: false };
}

/**
 * A date cell as "YYYY-MM-DD": the day the cell shows. Apps Script hands a date cell over as an instant made in the
 * script's time zone, so reading it in the Sheet's moved it a day when the two differ (practice run H1). Days are
 * written as text now; this reads the rows written before. shown is the cell's display value.
 */
function dayOfCell_(v, shown) {
  var s = readText(shown);
  if (isDay(s)) return s;
  return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

function readText(v) {
  return v === null || v === undefined ? '' : isDate_(v) ? v.toISOString() : String(v).trim();
}

/** One of the allowed words, or blank; anything else sets bad. */
function readWord_(v, allowed, flag) {
  var s = readText(v);
  if (s === '' || allowed.indexOf(s) >= 0) return s;
  flag.bad = true;
  return '';
}

function byHeader_(tab, row) {
  var out = {};
  HEADERS[tab].forEach(function (h, i) { out[h] = row[i] === undefined ? '' : row[i]; });
  return out;
}

/** Receipts row -> Receipt (Shared.js). dayOf turns a Date cell into "YYYY-MM-DD". */
function receiptFromRow(row, dayOf) {
  var c = byHeader_(TAB_RECEIPTS, row);
  var flag = { bad: false };
  var money = function (v) {
    var m = readMoneyCell(v);
    if (m.bad) flag.bad = true;
    return m.cents;
  };
  var day = isDate_(c['Date']) ? dayOf(c['Date']) : readText(c['Date']);
  if (day && !isDay(day)) { flag.bad = true; day = ''; }
  var r = {
    receipt_id: readText(c['Receipt ID']),
    date: day,
    store: readText(c['Store']),
    total_cents: money(c['Total']),
    extra_cents: money(c['Tax and tip']),
    for: readWord_(c['For'], ['Michael', 'Sarah', 'Split'], flag),
    paid_by: readWord_(c['Paid by'], ['Michael', 'Sarah'], flag),
    split_how: readWord_(c['Split how'], ['even', 'amount', 'by_item'], flag),
    michael_cents: money(c['Michael amount']),
    source: readText(c['Source']) === 'photo' ? 'photo' : 'typed',
    checked_at: readText(c['Checked at']),
    reading: readText(c['Reading']),
    added_at: readText(c['Added at']),
    updated_at: readText(c['Updated at']),
    revision: readText(c['Revision'])
  };
  r.unreadable = flag.bad;
  return r;
}

/** Items row -> Item with its receipt_id, or null for a blank or derived row. */
function itemFromRow(row) {
  var c = byHeader_(TAB_ITEMS, row);
  if (!readText(c['Item ID']) || readText(c['Kind']) === 'not_matched') return null;
  var amount = readMoneyCell(c['Amount']);
  return {
    item_id: readText(c['Item ID']),
    receipt_id: readText(c['Receipt ID']),
    line: Number(c['Line']) || 0,
    description: readText(c['Description']),
    qty: typeof c['Qty'] === 'number' ? c['Qty'] : null,
    amount_cents: amount.cents,
    category: readText(c['Category']) || 'Other',
    for: readText(c['For']) === 'Michael' || readText(c['For']) === 'Sarah' ? readText(c['For']) : 'Both',
    unsure: c['Unsure'] === true,
    unreadable: amount.bad
  };
}

function photoFromRow(row) {
  var c = byHeader_(TAB_PHOTOS, row);
  return {
    photo_id: readText(c['Photo ID']),
    receipt_id: readText(c['Receipt ID']),
    order: Number(c['Order']) || 0,
    file_id: readText(c['File ID']),
    mime: readText(c['Type'])
  };
}

/** The derived columns of a Receipts row. Blank money while a receipt is not finished: it is counted nowhere. */
function derivedReceiptCells(r, items, photoCount, paidBackCents) {
  var status = statusOf(r, items);
  var counted = status !== 'Needs finishing';
  var s = settle(r, items);
  var categories = [];
  s.lines.forEach(function (l) { if (categories.indexOf(l.category) < 0) categories.push(l.category); });
  return [
    status,
    counted ? moneyCell(s.michael) : '',
    counted ? moneyCell(s.sarah) : '',
    counted ? moneyCell(s.not_matched) : '',
    counted ? moneyCell(s.owed) : '',
    counted ? moneyCell(paidBackCents) : '',
    counted ? moneyCell(s.owed - paidBackCents) : '',
    items.length,
    textCell((counted ? categories : categories.filter(function (c) { return c !== NOT_MATCHED; })).join(', ')),
    photoCount
  ];
}

function receiptRow(r, items, photoCount, paidBackCents) {
  return [
    textCell(r.receipt_id), textCell(r.date), textCell(r.store), moneyCell(r.total_cents), moneyCell(r.extra_cents),
    r.for, r.paid_by, r.split_how, moneyCell(r.michael_cents),
    textCell(r.checked_at), r.source, r.reading, textCell(r.added_at), textCell(r.updated_at), textCell(r.revision)
  ].concat(derivedReceiptCells(r, items, photoCount, paidBackCents));
}

/** Items rows of a receipt, with the Not matched line when it is counted and does not add up. */
function itemRows(r, items, newId) {
  var counted = statusOf(r, items) !== 'Needs finishing';
  var s = settle(r, items);
  var rows = items.map(function (it, i) {
    var l = s.lines[i];
    return [
      textCell(it.item_id), textCell(r.receipt_id), i + 1, 'item', textCell(it.description),
      it.qty === null ? '' : it.qty, moneyCell(it.amount_cents), textCell(it.category), it.for, it.unsure,
      textCell(r.date), textCell(r.store),
      counted ? moneyCell(l.value) : '', counted ? moneyCell(l.michael) : '', counted ? moneyCell(l.sarah) : ''
    ];
  });
  if (counted && s.not_matched !== 0) {
    var n = s.lines[s.lines.length - 1];
    rows.push([textCell(newId()), textCell(r.receipt_id), rows.length + 1, 'not_matched', textCell(NOT_MATCHED), '', moneyCell(n.value),
      textCell(NOT_MATCHED), 'Both', false, textCell(r.date), textCell(r.store), moneyCell(n.value), moneyCell(n.michael), moneyCell(n.sarah)]);
  }
  return rows;
}

/** Nothing was ever filled in: no Save by a person, and no details or items. */
function neverFilled(r, items) {
  return !r.checked_at && !r.store && !r.date && r.total_cents === null && r.extra_cents === null && !r.unreadable && !items.length;
}

// ---- passcode rules

var PASSCODE_MIN = 12;
var COMMON_PASSCODES = ['password1234', 'password12345', 'passwordpassword', 'mypassword123', 'qwertyuiop12', 'qwertyuiop123',
  'letmein12345', 'iloveyou1234', 'iloveyou12345', 'welcome12345', 'abcdefghijkl', 'abcdefghijklm', 'abcdef123456',
  'administrator', 'correct horse battery staple', 'correcthorsebatterystaple', 'receipt logger', 'receiptlogger', 'our receipts',
  'bark & budget', 'bark and budget', 'barkandbudget', 'bark budget'];

/** The same passcode typed on another keyboard must match: NFKC, lower case, single spaces. */
function normalizePasscode(text) {
  return String(text === null || text === undefined ? '' : text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Why a passcode is not good enough, or ''. Takes a normalized passcode. */
function passcodeProblem(p) {
  var packed = p.replace(/ /g, '');
  if (p.length < PASSCODE_MIN) return 'It needs at least ' + PASSCODE_MIN + ' characters.';
  if (p.length > 200) return 'It is too long.';
  if (/^\d+$/.test(packed)) return 'It cannot be only numbers.';
  if (/^(.{1,8}?)\1+$/.test(packed)) return 'It repeats the same thing.';
  if (Object.keys(packed.split('').reduce(function (o, ch) { o[ch] = 1; return o; }, {})).length < 5) return 'It uses too few different letters.';
  if (COMMON_PASSCODES.indexOf(p) >= 0 || COMMON_PASSCODES.indexOf(packed) >= 0) return 'It is too easy to guess.';
  return '';
}

var PASSCODE_WORDS = ('acorn anchor apron autumn badge bamboo barley basil beacon bicycle biscuit blanket bonnet bottle bramble breeze ' +
  'bridge bucket butter button cabin candle canyon carrot castle cedar cello chalk cherry chimney cinnamon clover ' +
  'cobalt compass copper cotton cricket crystal curtain daisy dolphin dragon drawer ember engine falcon feather fennel ' +
  'fiddle flannel forest fossil garden ginger glacier goblet granite gravel guitar hammer harbor hazel helmet hickory ' +
  'honey indigo island ivory jacket jasmine jigsaw juniper kettle kitten ladder lagoon lantern lemon lettuce lilac ' +
  'linen lizard lobster magnet maple marble meadow melon mirror mitten mosaic muffin napkin nectar nickel nutmeg ' +
  'orchard otter oyster paddle pebble pepper pigeon pillow planet pocket pumpkin puzzle quartz quilt rabbit radish ' +
  'ribbon river rocket saddle salmon sandal saucer scarf shovel silver spruce teapot thimble tulip velvet walnut').split(' ');

/** Four words picked by random bytes (0-255), one byte each. */
function suggestPasscode(bytes) {
  return [0, 1, 2, 3].map(function (i) { return PASSCODE_WORDS[(bytes[i] + 256) % 128]; }).join(' ');
}

// ---- sign-in throttle: a list of the times (ms) of tries that were wrong or are still being checked

var THROTTLE_SHORT = { tries: 10, ms: 15 * 60 * 1000 };
var THROTTLE_LONG = { tries: 50, ms: 24 * 60 * 60 * 1000 };

function recentTries(tries, now) {
  return tries.filter(function (t) { return t <= now && now - t < THROTTLE_LONG.ms; });
}

/** Seconds until the next try is allowed; 0 = go ahead. */
function waitSeconds(tries, now) {
  var wait = 0;
  [THROTTLE_SHORT, THROTTLE_LONG].forEach(function (limit) {
    var inWindow = tries.filter(function (t) { return now - t < limit.ms; }).sort(function (a, b) { return a - b; });
    if (inWindow.length >= limit.tries) {
      wait = Math.max(wait, inWindow[inWindow.length - limit.tries] + limit.ms - now);
    }
  });
  return Math.ceil(wait / 1000);
}

// ---- device sessions: a list of { h: token hash, t: last seen day number }, newest last

var MAX_DEVICES = 20;
var IDLE_DAYS = 180;
var DAY_MS = 24 * 60 * 60 * 1000;

function addSession(list, hash, now) {
  return list.concat([{ h: hash, t: Math.floor(now / DAY_MS) }]).slice(-MAX_DEVICES);
}

/** The session with this hash if it is not idle for too long, or null. */
function findSession(list, hash, now) {
  var hit = list.filter(function (s) { return s.h === hash; })[0];
  return hit && Math.floor(now / DAY_MS) - hit.t <= IDLE_DAYS ? hit : null;
}

/** Signed byte array (as Utilities gives) -> lowercase hex. */
function bytesToHex(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

/** Compares every character whatever the first difference. */
function sameHex(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
