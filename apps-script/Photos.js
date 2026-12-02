/** Receipt photos: one Drive folder made by setup, one file per photo, named with the photo id. */

var UPLOADING_SECONDS = 360;

/** photo.add { receipt_id, photo_id, order, mime, base64 }. Sending the same photo_id again is safe. */
function actionPhotoAdd_(p) {
  if (!isUlid(p.receipt_id) || !isUlid(p.photo_id) || typeof p.base64 !== 'string' || !p.base64 ||
      !/^(image\/[a-z0-9.+-]{1,40}|application\/octet-stream)$/.test(p.mime) || p.base64.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4) {
    fail_('BAD_REQUEST', 'This photo is too big or is not a picture.');
  }
  var bytes = Utilities.base64Decode(p.base64);
  var cache = CacheService.getScriptCache();
  var busyKey = 'up:' + p.photo_id;

  // 1. Note the photo, and the receipt if it is new, so it shows up even if the rest fails.
  var state = withLock_(function () {
    var t = openTabs_();
    var at = rowsWhere_(t.photos, 'Photo ID', p.photo_id)[0];
    var retry = at !== undefined;
    if (retry && photoFromRow(t.photos.rows[at]).file_id) return { done: true };
    if (cache.get(busyKey)) fail_('PHOTO_FAILED', 'This photo is still being saved.');
    var folder = readText(t.settings.photo_folder_id);
    if (!folder) fail_('PHOTO_FAILED', 'There is no photo folder yet. The owner needs to run setup once.');
    if (!findReceipt_(t, p.receipt_id)) appendDraft_(t, p.receipt_id);
    if (!retry) {
      appendRows_(t.photos, [[textCell(p.photo_id), textCell(p.receipt_id), Math.max(1, Math.floor(Number(p.order)) || 1), '', p.mime, '', textCell(new Date().toISOString())]]);
      refreshReceipt_(t, p.receipt_id);
    }
    cache.put(busyKey, '1', UPLOADING_SECONDS);
    SpreadsheetApp.flush();
    return { done: false, retry: retry, folder: folder };
  });
  if (state.done) return { saved: true };

  // 2. The file itself. A retry first looks for the file an earlier try may have made.
  try {
    var made = (state.retry && findFile_(state.folder, p.photo_id)) || createFile_(state.folder, p.photo_id, p.mime, bytes);

    // 3. Remember where it is, unless someone deleted the photo meanwhile.
    var kept = withLock_(function () {
      var t = openTabs_();
      var at = rowsWhere_(t.photos, 'Photo ID', p.photo_id)[0];
      if (at === undefined) return false;
      t.photos.sheet.getRange(at + 2, HEADERS[TAB_PHOTOS].indexOf('File ID') + 1, 1, 1).setValues([[textCell(made.id)]]);
      t.photos.sheet.getRange(at + 2, HEADERS[TAB_PHOTOS].indexOf('Link') + 1, 1, 1).setValues([[textCell(made.webViewLink || '')]]);
      SpreadsheetApp.flush();
      return true;
    });
    if (!kept) trashFile_(made.id);
    return { saved: kept };
  } finally {
    cache.remove(busyKey);
  }
}

/** A receipt that has photos and nothing else yet. Its revision stays blank until a person saves it. */
function appendDraft_(t, receiptId) {
  var now = new Date().toISOString();
  var draft = cleanReceipt({ receipt_id: receiptId, source: 'photo' });
  draft.checked_at = '';
  draft.reading = '';
  draft.added_at = now;
  draft.updated_at = now;
  draft.revision = '';
  draft.unreadable = false;
  appendRows_(t.receipts, [receiptRow(draft, [], 0, 0)]);
}

/** photo.get { photo_id }: the picture, only for ids in the Photos tab. */
function actionPhotoGet_(p) {
  var t = openTabs_();
  var at = isUlid(p.photo_id) ? rowsWhere_(t.photos, 'Photo ID', p.photo_id)[0] : undefined;
  var photo = at === undefined ? null : photoFromRow(t.photos.rows[at]);
  if (!photo || !photo.file_id) fail_('NOT_FOUND', 'This photo is not here.');
  return { mime: photo.mime, base64: Utilities.base64Encode(photoBytes_(photo.file_id)) };
}

/** photo.delete { photo_id }. The last photo of a receipt with nothing filled in takes the receipt with it. */
function actionPhotoDelete_(p) {
  if (!isUlid(p.photo_id)) fail_('BAD_REQUEST', 'No such photo.');
  var find = function (t) {
    var at = rowsWhere_(t.photos, 'Photo ID', p.photo_id)[0];
    return at === undefined ? null : photoFromRow(t.photos.rows[at]);
  };
  var before = find(openTabs_());
  if (!before) return { receipt_deleted: false };
  if (before.file_id) trashFile_(before.file_id);
  var result = withLock_(function () {
    var t = openTabs_();
    var photo = find(t);
    if (!photo) return { receipt_deleted: false, late: '' };
    deleteRows_(t.photos, rowsWhere_(t.photos, 'Photo ID', p.photo_id));
    var found = findReceipt_(t, photo.receipt_id);
    var empty = !!found && neverFilled(found.receipt, itemsOf_(t, photo.receipt_id)) && !rowsWhere_(t.photos, 'Receipt ID', photo.receipt_id).length;
    if (empty) deleteRows_(t.receipts, [found.index]);
    else refreshReceipt_(t, photo.receipt_id);
    SpreadsheetApp.flush();
    return { receipt_deleted: empty, late: photo.file_id !== before.file_id ? photo.file_id : '' };
  });
  if (result.late) trashFile_(result.late);
  return { receipt_deleted: result.receipt_deleted };
}

// ---- Drive (advanced service v3, scope drive.file: only files this script made)

function findFile_(folder, name) {
  var found = Drive.Files.list({
    q: "name = '" + name + "' and '" + folder + "' in parents and trashed = false",
    fields: 'files(id,webViewLink)',
    pageSize: 1
  });
  return found.files && found.files.length ? found.files[0] : null;
}

function photoBytes_(fileId) {
  var resp = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() === 404) fail_('NOT_FOUND', 'This photo is not in the Drive folder any more.');
  if (resp.getResponseCode() !== 200) fail_('PHOTO_FAILED', 'The photo could not be opened. Try again.');
  return resp.getContent();
}

function createFile_(folder, name, mime, bytes) {
  try {
    return Drive.Files.create({ name: name, parents: [folder], mimeType: mime }, Utilities.newBlob(bytes, mime, name), { fields: 'id,webViewLink' });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    fail_('PHOTO_FAILED', 'Google Drive did not take the photo.');
  }
}

/** Drive trash, about 30 days. Already trashed, or gone for good, is fine. */
function trashFile_(fileId) {
  try {
    Drive.Files.update({ trashed: true }, fileId);
  } catch (err) {
    if (/not found/i.test(String(err && err.message))) return;
    console.error(err && err.stack ? err.stack : err);
    fail_('PHOTO_FAILED', 'Google Drive did not move the photo to its trash. Nothing else was deleted. Try again.');
  }
}
