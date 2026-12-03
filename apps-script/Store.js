/** Reading and writing the Sheet: list, receipt.save, receipt.delete. */

function spreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('This script is not attached to the Receipt Logger Sheet.');
  return ss;
}

/** A tab whose header row has been checked: { sheet, rows }. rows[i] is sheet row i + 2. */
function openTab_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) fail_('SCHEMA_MISMATCH', 'The Sheet has no "' + name + '" tab. The owner needs to run setup once.');
  var width = HEADERS[name].length;
  var values = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), Math.max(sheet.getLastColumn(), width)).getValues();
  var bad = checkHeaders(name, values[0], HEADERS[name]);
  if (bad) fail_(bad.error.code, bad.error.message);
  var rows = values.slice(1);
  // Old rows hold a date cell in the Date column: it becomes the day the cell shows (see dayOfCell_).
  var day = HEADERS[name].indexOf('Date');
  var dated = day < 0 ? [] : rows.map(function (row, i) { return isDate_(row[day]) ? i : -1; }).filter(function (i) { return i >= 0; });
  if (dated.length) {
    var shown = sheet.getRange(2, day + 1, rows.length, 1).getDisplayValues();
    dated.forEach(function (i) { rows[i][day] = dayOfCell_(rows[i][day], shown[i][0]); });
  }
  return { name: name, sheet: sheet, rows: rows };
}

/** Every tab a write can touch, all checked before anything is written. */
function openTabs_() {
  var ss = spreadsheet_();
  var settings = settingsFromRows(openTab_(ss, TAB_SETTINGS).rows);
  if (Number(settings.schema_version) !== SCHEMA_VERSION) {
    fail_('SCHEMA_MISMATCH', 'The Sheet is schema_version ' + settings.schema_version + ' but this script needs ' + SCHEMA_VERSION +
      '. The owner needs to run setup, or deploy the newer script.');
  }
  var tz = ss.getSpreadsheetTimeZone();
  return {
    ss: ss,
    settings: settings,
    dayOf: function (d) { return Utilities.formatDate(d, tz, 'yyyy-MM-dd'); },
    receipts: openTab_(ss, TAB_RECEIPTS),
    items: openTab_(ss, TAB_ITEMS),
    photos: openTab_(ss, TAB_PHOTOS),
    paidBack: openTab_(ss, TAB_PAID_BACK)
  };
}

/** Index in tab.rows of every row whose given column equals id. */
function rowsWhere_(tab, header, id) {
  var col = HEADERS[tab.name].indexOf(header);
  var out = [];
  tab.rows.forEach(function (row, i) { if (readText(row[col]) === id) out.push(i); });
  return out;
}

function writeRow_(tab, index, row) {
  tab.sheet.getRange(index + 2, 1, 1, row.length).setValues([row]);
  tab.rows[index] = asRead_(row);
}

/** A row as the Sheet would give it back: without the apostrophes of textCell. */
function asRead_(row) {
  return row.map(function (v) { return typeof v === 'string' && v.charAt(0) === "'" ? v.slice(1) : v; });
}

function appendRows_(tab, rows) {
  if (!rows.length) return;
  var first = tab.rows.length + 2;
  var room = tab.sheet.getMaxRows();
  var need = first + rows.length - 1;
  if (room < need) tab.sheet.insertRowsAfter(room, need - room + 100);
  tab.sheet.getRange(first, 1, rows.length, rows[0].length).setValues(rows);
  tab.rows = tab.rows.concat(rows.map(asRead_));
}

function deleteRows_(tab, indexes) {
  if (!indexes.length) return;
  // A sheet must keep one row under its frozen header.
  if (tab.sheet.getMaxRows() - 1 <= indexes.length) tab.sheet.insertRowsAfter(tab.sheet.getMaxRows(), 1);
  indexes.slice().sort(function (a, b) { return b - a; }).forEach(function (i, at, all) {
    if (at > 0 && all[at - 1] === i + 1) return; // part of the run above, already deleted with it
    var n = 1;
    while (at + n < all.length && all[at + n] === i - n) n++;
    tab.sheet.deleteRows(i - n + 3, n);
    tab.rows.splice(i - n + 1, n);
  });
}

function findReceipt_(t, receiptId) {
  var at = rowsWhere_(t.receipts, 'Receipt ID', receiptId)[0];
  return at === undefined ? null : { index: at, receipt: receiptFromRow(t.receipts.rows[at], t.dayOf) };
}

function itemsOf_(t, receiptId) {
  return rowsWhere_(t.items, 'Receipt ID', receiptId)
    .map(function (i) { return itemFromRow(t.items.rows[i]); })
    .filter(function (it) { return it; })
    .sort(function (a, b) { return a.line - b.line; });
}

function paidBackCents_(t, receiptId) {
  var col = HEADERS[TAB_PAID_BACK].indexOf('Amount');
  return rowsWhere_(t.paidBack, 'Receipt ID', receiptId)
    .reduce(function (n, i) { return n + (readMoneyCell(t.paidBack.rows[i][col]).cents || 0); }, 0);
}

/** Rewrite the derived cells of one receipt. The cells a person types in are left as they are. */
function refreshReceipt_(t, receiptId) {
  var found = findReceipt_(t, receiptId);
  if (!found) return;
  var items = itemsOf_(t, receiptId);
  if (items.some(function (it) { return it.unreadable; })) found.receipt.unreadable = true;
  var cells = derivedReceiptCells(found.receipt, items, rowsWhere_(t.photos, 'Receipt ID', receiptId).length, paidBackCents_(t, receiptId));
  t.receipts.sheet.getRange(found.index + 2, RECEIPT_DERIVED_COL, 1, cells.length).setValues([cells]);
}

/** list: everything the page shows. Shares, status and balances are worked out again by the page from the inputs. */
function actionList_() {
  var t = openTabs_();
  var bad = {};
  var items = [];
  t.items.rows.forEach(function (row) {
    var it = itemFromRow(row);
    if (!it) return;
    if (it.unreadable) bad[it.receipt_id] = true;
    items.push(it);
  });
  var seen = {};
  var receipts = [];
  t.receipts.rows.forEach(function (row) {
    var r = receiptFromRow(row, t.dayOf);
    if (!r.receipt_id || seen[r.receipt_id]) return;
    seen[r.receipt_id] = true;
    if (bad[r.receipt_id]) r.unreadable = true;
    receipts.push(r);
  });
  return {
    receipts: receipts,
    items: items.filter(function (it) { return seen[it.receipt_id]; }).map(publicItem_),
    photos: t.photos.rows.map(photoFromRow).filter(function (p) { return p.photo_id && seen[p.receipt_id]; }).map(publicPhoto_),
    paid_back: t.paidBack.rows.filter(function (r) { return readText(r[0]); }).map(function (r) {
      return { batch_id: readText(r[0]), receipt_id: readText(r[1]), amount_cents: readMoneyCell(r[2]).cents || 0, date: isDate_(r[3]) ? t.dayOf(r[3]) : readText(r[3]) };
    }),
    categories: categoryNames_(t.ss),
    learned: learnedRules_(openLearned_(t.ss)),
    sheet_url: t.ss.getUrl(),
    reader: readerName_()
  };
}

function categoryNames_(ss) {
  return openTab_(ss, TAB_CATEGORIES).rows
    .filter(function (r) { return readText(r[0]) && readText(r[0]) !== NOT_MATCHED && r[2] !== false; })
    .map(function (r) { return readText(r[0]); });
}

/** An item as the page knows it. Whether its price cell can be read is told on the receipt. */
function publicItem_(it) {
  delete it.unreadable;
  return it;
}

function publicPhoto_(p) {
  return { photo_id: p.photo_id, receipt_id: p.receipt_id, order: p.order, mime: p.mime, saved: p.file_id !== '' };
}

/** receipt.save { receipt, items, based_on, revision }: replaces what a person can fill in. Never refused over prices. */
function actionReceiptSave_(p) {
  var input = p.receipt;
  if (!input || typeof input !== 'object' || !isUlid(input.receipt_id) || !isUlid(p.revision) ||
      typeof p.based_on !== 'string' || !Array.isArray(p.items) || p.items.length > MAX_ITEMS) {
    fail_('BAD_REQUEST', 'This receipt could not be read by the script.');
  }
  return withLock_(function () {
    var t = openTabs_();
    var found = findReceipt_(t, input.receipt_id);
    if (found && found.receipt.revision === p.revision) return { receipt: found.receipt, items: itemsOf_(t, input.receipt_id).map(publicItem_) };
    if (!found && p.based_on !== '') fail_('NOT_FOUND', 'This receipt was deleted on the other device.');
    if (found && found.receipt.revision !== p.based_on) fail_('STALE', 'This receipt was changed on the other device.');

    var now = new Date().toISOString();
    var before = found ? found.receipt : null;
    // The first Save of a read receipt teaches what was fixed: what the reader wrote is still in the rows here.
    var read = before && !before.checked_at && /^(phone-)?(ok|partly)$/.test(before.reading)
      ? { store: before.store, items: itemsOf_(t, before.receipt_id) } : null;
    var receipt = cleanReceipt(input);
    if (before) receipt.source = before.source;
    receipt.checked_at = before && before.checked_at ? before.checked_at : now;
    receipt.reading = before ? before.reading : '';
    receipt.added_at = before && before.added_at ? before.added_at : now;
    receipt.updated_at = now;
    receipt.revision = p.revision;
    receipt.unreadable = false;

    var newId = function () { return newUlid(Date.now(), Math.random); };
    var used = {};
    var items = cleanItems(p.items);
    items.forEach(function (it) {
      if (!it.item_id || used[it.item_id]) it.item_id = newId();
      used[it.item_id] = true;
      it.receipt_id = receipt.receipt_id;
    });
    if (!addsUp(receipt, settle(receipt, items))) {
      fail_('MONEY_INVARIANT', 'The amounts of this receipt did not add up inside the script. Nothing was saved. Please report this.');
    }

    // The new item rows go in before the old ones come out, and the receipt row last: a run that dies half way
    // loses nothing, and sending it again puts it right.
    var oldItems = rowsWhere_(t.items, 'Receipt ID', receipt.receipt_id);
    appendRows_(t.items, itemRows(receipt, items, newId));
    deleteRows_(t.items, oldItems);
    var row = receiptRow(receipt, items, rowsWhere_(t.photos, 'Receipt ID', receipt.receipt_id).length, paidBackCents_(t, receipt.receipt_id));
    if (found) writeRow_(t.receipts, found.index, row);
    else appendRows_(t.receipts, [row]);
    SpreadsheetApp.flush();
    var learned = read ? learn_(t.ss, read, { store: receipt.store, items: items }, now) : null;
    return learned ? { receipt: receipt, items: items, learned: learned } : { receipt: receipt, items: items };
  });
}

/** The Learned tab, or null when the Sheet has none yet (set up before it) or its header was changed: nothing is learned then. */
function openLearned_(ss) {
  var sheet = ss.getSheetByName(TAB_LEARNED);
  if (!sheet) return null;
  var width = HEADERS[TAB_LEARNED].length;
  var values = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), Math.max(sheet.getLastColumn(), width)).getValues();
  if (checkHeaders(TAB_LEARNED, values[0], HEADERS[TAB_LEARNED])) return null;
  return { name: TAB_LEARNED, sheet: sheet, rows: values.slice(1) };
}

/** The rules for the page, oldest first, so that of two with the same key the newer wins. */
function learnedRules_(tab) {
  if (!tab) return [];
  return tab.rows.map(function (r) {
    return { kind: readText(r[0]), store: readText(r[1]), read: readText(r[2]), use: readText(r[3]), at: readText(r[6]) };
  }).filter(function (r) {
    return (r.kind === 'store' || r.kind === 'item' || r.kind === 'category') && r.read && r.use;
  }).sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; }).map(function (r) {
    return { kind: r.kind, store: r.store, read: r.read, use: r.use };
  });
}

function learnedRow_(kind, store, read, use, kept, changed, at) {
  return [textCell(kind), textCell(store), textCell(read), textCell(use), kept, changed, textCell(at)];
}

/**
 * Under the lock, after the receipt is written. Writes what learnedChanges says; returns the rules as they are now, or
 * null when there is no Learned tab. A problem here never undoes or fails the Save.
 */
function learn_(ss, read, saved, now) {
  try {
    var tab = openLearned_(ss);
    if (!tab) return null;
    var ops = learnedChanges(read, saved, learnedRules_(tab));
    var keyOf = function (r) { return learnRuleKey(readText(r[0]), readText(r[1]), readText(r[2])); };
    ops.forEach(function (op) {
      var key = learnRuleKey(op.kind, op.store, op.read);
      var at = [];
      tab.rows.forEach(function (r, i) { if (keyOf(r) === key) at.push(i); });
      at.sort(function (a, b) { return readText(tab.rows[a][6]) < readText(tab.rows[b][6]) ? -1 : 1; });
      var last = at.length ? at[at.length - 1] : -1;
      if (op.op === 'delete') deleteRows_(tab, at);
      else if (op.op === 'add' || last < 0) appendRows_(tab, [learnedRow_(op.kind, op.store, op.read, op.use, 0, 0, now)]);
      else {
        var r = tab.rows[last];
        var kept = (Number(r[4]) || 0) + (op.op === 'kept' ? 1 : 0);
        var changed = (Number(r[5]) || 0) + (op.op === 'changed' ? 1 : 0);
        writeRow_(tab, last, learnedRow_(readText(r[0]), readText(r[1]), readText(r[2]), op.use, kept, changed, now));
      }
    });
    var filled = [];
    tab.rows.forEach(function (r, i) { if (readText(r[0])) filled.push(i); });
    if (filled.length > MAX_LEARNED) {
      filled.sort(function (a, b) { return readText(tab.rows[a][6]) < readText(tab.rows[b][6]) ? -1 : readText(tab.rows[a][6]) > readText(tab.rows[b][6]) ? 1 : a - b; });
      deleteRows_(tab, filled.slice(0, filled.length - MAX_LEARNED));
    }
    if (ops.length) SpreadsheetApp.flush();
    return learnedRules_(tab);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return null;
  }
}

/**
 * What each finished receipt still adds to Who owes: { receipt_id: cents }. Needs finishing: not there (counted nowhere).
 * Worked out in one pass over each tab, so a payback of many receipts stays quick.
 */
function stillOwedById_(t) {
  var items = {};
  t.items.rows.forEach(function (row) {
    var it = itemFromRow(row);
    if (it) (items[it.receipt_id] = items[it.receipt_id] || []).push(it);
  });
  var back = {};
  var amount = HEADERS[TAB_PAID_BACK].indexOf('Amount');
  t.paidBack.rows.forEach(function (row) {
    var id = readText(row[1]);
    if (id) back[id] = (back[id] || 0) + (readMoneyCell(row[amount]).cents || 0);
  });
  var out = {};
  t.receipts.rows.forEach(function (row) {
    var r = receiptFromRow(row, t.dayOf);
    if (!r.receipt_id || Object.prototype.hasOwnProperty.call(out, r.receipt_id)) return;
    var its = (items[r.receipt_id] || []).sort(function (a, b) { return a.line - b.line; });
    if (its.some(function (it) { return it.unreadable; })) r.unreadable = true;
    if (statusOf(r, its) === 'Needs finishing') return;
    out[r.receipt_id] = settle(r, its).owed - (back[r.receipt_id] || 0);
  });
  return out;
}

/**
 * paid_back.add { batch_id, rows: [{ receipt_id, still_owed }] }: one Paid back row per receipt, of what it still owed.
 * Anything different from what the page showed (the other phone paid back first, or changed a receipt): STALE and
 * nothing is written. The same batch sent again is done once.
 */
function actionPaidBackAdd_(p) {
  var rows = p && Array.isArray(p.rows) ? p.rows : null;
  var ok = rows && rows.length > 0 && rows.length <= 10000 && isUlid(p.batch_id) && rows.every(function (r) {
    return r && isUlid(r.receipt_id) && typeof r.still_owed === 'number' && Math.floor(r.still_owed) === r.still_owed &&
      r.still_owed !== 0 && Math.abs(r.still_owed) <= MAX_CENTS;
  });
  var seen = {};
  if (ok) rows.forEach(function (r) { if (seen[r.receipt_id]) ok = false; seen[r.receipt_id] = true; });
  if (!ok) fail_('BAD_REQUEST', 'This could not be marked as paid back. The page and the script may be different versions.');
  return withLock_(function () {
    var t = openTabs_();
    if (rowsWhere_(t.paidBack, 'Batch ID', p.batch_id).length) return { added: rows.length };
    var now = stillOwedById_(t);
    var changed = rows.some(function (r) { return now[r.receipt_id] !== r.still_owed; });
    if (changed) fail_('STALE', 'Who owes changed on the other phone, so nothing was marked. Here it is as it is now.');
    var day = t.dayOf(new Date());
    appendRows_(t.paidBack, rows.map(function (r) { return [textCell(p.batch_id), textCell(r.receipt_id), moneyCell(r.still_owed), textCell(day)]; }));
    rows.forEach(function (r) { refreshReceipt_(t, r.receipt_id); });
    SpreadsheetApp.flush();
    return { added: rows.length };
  });
}

/** paid_back.undo { batch_id }: takes that payback away again. Rows of a deleted receipt went with it. Already gone is fine. */
function actionPaidBackUndo_(p) {
  if (!p || !isUlid(p.batch_id)) fail_('BAD_REQUEST', 'This could not be undone. The page and the script may be different versions.');
  return withLock_(function () {
    var t = openTabs_();
    var at = rowsWhere_(t.paidBack, 'Batch ID', p.batch_id);
    var ids = at.map(function (i) { return readText(t.paidBack.rows[i][1]); });
    deleteRows_(t.paidBack, at);
    ids.forEach(function (id) { if (id) refreshReceipt_(t, id); });
    SpreadsheetApp.flush();
    return { removed: at.length };
  });
}

/**
 * receipt.delete { receipt_id }: the receipt, its items and photos (Drive trash). Already gone is fine. Its Paid back
 * rows stay, with no receipt on them: that money changed hands, so the history line of its batch keeps the amount paid.
 */
function actionReceiptDelete_(p) {
  if (!isUlid(p.receipt_id)) fail_('BAD_REQUEST', 'No such receipt.');
  var fileIds = function (t) {
    return rowsWhere_(t.photos, 'Receipt ID', p.receipt_id)
      .map(function (i) { return photoFromRow(t.photos.rows[i]).file_id; })
      .filter(function (id) { return id; });
  };
  // Photos first and outside the lock. If Drive refuses, nothing has gone and the person can try again.
  var trashed = fileIds(openTabs_());
  trashed.forEach(trashFile_);
  var late = withLock_(function () {
    var t = openTabs_();
    var left = fileIds(t).filter(function (id) { return trashed.indexOf(id) < 0; });
    var receiptCol = HEADERS[TAB_PAID_BACK].indexOf('Receipt ID');
    rowsWhere_(t.paidBack, 'Receipt ID', p.receipt_id).forEach(function (i) {
      t.paidBack.sheet.getRange(i + 2, receiptCol + 1, 1, 1).setValues([['']]);
      t.paidBack.rows[i][receiptCol] = '';
    });
    [t.items, t.photos, t.receipts].forEach(function (tab) {
      deleteRows_(tab, rowsWhere_(tab, 'Receipt ID', p.receipt_id));
    });
    SpreadsheetApp.flush();
    return left;
  });
  late.forEach(trashFile_);
  return { deleted: true };
}
