/**
 * Web app entry points for the Receipt Logger API.
 * Deployed as: execute as the owner, access "Anyone". The household passcode (Auth.js) guards every action:
 * until a caller has a session, every request gets the same SIGN_IN answer and nothing is read from the Sheet.
 * The page POSTs with Content-Type text/plain so the browser sends no CORS preflight.
 */

var LOCK_WAIT_MS = 30000;

/** Every POST: { session, action, payload } in, { ok, data | error } out, always JSON. */
function doPost(e) {
  var result;
  try {
    result = route_(parseEnvelope(e && e.postData ? e.postData.contents : ''));
  } catch (err) {
    if (err && err.response) {
      result = err.response;
    } else {
      console.error(err && err.stack ? err.stack : err);
      result = errorResponse('INTERNAL', 'Something went wrong in the script. Try again in a minute.');
    }
  }
  return json_(result);
}

function doGet() {
  return json_(signInResponse());
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function route_(req) {
  if (!req) return signInResponse();
  if (req.action === 'sign_in') return actionSignIn_(req.payload);
  var hash = sessionHash_(req.session);
  if (!hash) return signInResponse();

  var actions = {
    'sign_out': actionSignOut_,
    'list': actionList_,
    'photo.add': actionPhotoAdd_,
    'photo.get': actionPhotoGet_,
    'photo.delete': actionPhotoDelete_,
    'receipt.save': actionReceiptSave_,
    'receipt.delete': actionReceiptDelete_,
    'read': actionRead_,
    'reading.put': actionReadingPut_,
    'paid_back.add': actionPaidBackAdd_,
    'paid_back.undo': actionPaidBackUndo_
  };
  if (!Object.prototype.hasOwnProperty.call(actions, req.action)) {
    return errorResponse('BAD_REQUEST', 'Unknown action. The page and the script may be different versions.');
  }
  return okResponse(actions[req.action](req.payload, hash));
}

/** Run fn alone: no other write happens at the same time. Never call Drive or the reader inside. */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) fail_('INTERNAL', 'Another save is still running. Try again in a few seconds.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}
