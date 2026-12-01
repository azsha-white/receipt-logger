/**
 * The household passcode and device sessions.
 * Script Properties hold: PASSCODE { salt, rounds, hash }, TRIES [ms], SESSIONS [{ h, t }]. Never the passcode itself
 * and never a session token, only hashes. The Sheet holds none of it.
 */

var PROP_PASSCODE = 'PASSCODE';
var PROP_TRIES = 'TRIES';
var PROP_SESSIONS = 'SESSIONS';
var CACHE_SESSIONS = 'sessions';
var CACHE_SECONDS = 21600;

/** Rounds are measured for about this long when the passcode is set, and are never fewer than the floor. */
var HASH_TARGET_MS = 400;
var HASH_ROUNDS_MIN = 500;
var HASH_ROUNDS_MAX = 20000;

function readProp_(key, fallback) {
  var text = PropertiesService.getScriptProperties().getProperty(key);
  return text ? JSON.parse(text) : fallback;
}

function writeProp_(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(value));
}

function sha256Hex_(text) {
  return bytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}

function utf8Bytes_(text) {
  return Utilities.newBlob(text).getBytes();
}

/** PBKDF2 with HMAC-SHA-256, one block. Apps Script has no password hash of its own. */
function hashPasscode_(passcode, salt, rounds) {
  var key = utf8Bytes_(passcode);
  var u = Utilities.computeHmacSha256Signature(utf8Bytes_(salt).concat([0, 0, 0, 1]), key);
  var out = u.slice();
  for (var i = 1; i < rounds; i++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (var j = 0; j < out.length; j++) out[j] ^= u[j];
  }
  return bytesToHex(out);
}

function measureRounds_() {
  var sample = 100;
  var started = Date.now();
  hashPasscode_('measuring the speed', 'salt', sample);
  var each = (Date.now() - started) / sample;
  var rounds = each > 0 ? Math.round(HASH_TARGET_MS / each) : HASH_ROUNDS_MAX;
  return Math.min(HASH_ROUNDS_MAX, Math.max(HASH_ROUNDS_MIN, rounds));
}

/** Store a new passcode and sign every device out. Returns '' or why it was refused. */
function setPasscode_(text) {
  var passcode = normalizePasscode(text);
  var problem = passcodeProblem(passcode);
  if (problem) return problem;
  var salt = Utilities.getUuid() + Utilities.getUuid();
  var rounds = measureRounds_();
  var hash = hashPasscode_(passcode, salt, rounds);
  withLock_(function () {
    writeProp_(PROP_PASSCODE, { salt: salt, rounds: rounds, hash: hash });
    writeSessions_([]);
    writeProp_(PROP_TRIES, []);
  });
  return '';
}

/** Call under the lock. */
function writeSessions_(list) {
  writeProp_(PROP_SESSIONS, list);
  CacheService.getScriptCache().put(CACHE_SESSIONS, JSON.stringify(list), CACHE_SECONDS);
}

/** The device list. A made-up token costs a cache read and no property read. */
function readSessions_() {
  var cache = CacheService.getScriptCache();
  var text = cache.get(CACHE_SESSIONS);
  if (text) return JSON.parse(text);
  // Filled under the lock, so an old list can never replace a newer one.
  return withLock_(function () {
    var list = readProp_(PROP_SESSIONS, []);
    cache.put(CACHE_SESSIONS, JSON.stringify(list), CACHE_SECONDS);
    return list;
  });
}

/** The hash of a valid session token, or ''. Keeps the device's last-seen day up to date. */
function sessionHash_(token) {
  if (!/^[0-9a-f]{64}$/.test(token)) return '';
  var hash = sha256Hex_(token);
  var now = Date.now();
  var session = findSession(readSessions_(), hash, now);
  if (!session) return '';
  if (session.t === Math.floor(now / DAY_MS)) return hash;
  return withLock_(function () {
    // Read again from the property: the passcode may have been changed a moment ago.
    var list = readProp_(PROP_SESSIONS, []);
    var hit = findSession(list, hash, now);
    if (!hit) return '';
    hit.t = Math.floor(now / DAY_MS);
    writeSessions_(list);
    return hash;
  });
}

/** sign_in { passcode, nonce }: the only action without a session. */
function actionSignIn_(payload) {
  if (typeof payload.passcode !== 'string' || payload.passcode.length > 400 || !/^[0-9a-f]{64}$/.test(payload.nonce)) return signInResponse();
  var now = Date.now();

  // Charge the try before the slow hash, so many at once cannot slip past the limit.
  var seconds = waitSeconds(recentTries(readProp_(PROP_TRIES, []), now), now) || withLock_(function () {
    var tries = recentTries(readProp_(PROP_TRIES, []), now);
    var wait = waitSeconds(tries, now);
    if (!wait) writeProp_(PROP_TRIES, tries.concat([now]));
    return wait;
  });
  if (seconds) return errorResponse('WAIT', 'Too many wrong tries. Wait a while, then try again.', { seconds: seconds });

  // With no passcode set the same work is done, and nothing can match.
  var stored = readProp_(PROP_PASSCODE, null);
  var hash = hashPasscode_(normalizePasscode(payload.passcode), stored ? stored.salt : 'none', stored ? stored.rounds : HASH_ROUNDS_MIN);
  if (!stored || !sameHex(hash, stored.hash)) return errorResponse('WRONG_PASSCODE', 'That is not the household passcode.');

  var token = sha256Hex_(Utilities.getUuid() + Utilities.getUuid() + payload.nonce);
  var signedIn = withLock_(function () {
    // The passcode may have been changed while this try was being hashed.
    var latest = readProp_(PROP_PASSCODE, null);
    if (!latest || latest.hash !== stored.hash) return false;
    var tries = readProp_(PROP_TRIES, []);
    var mine = tries.indexOf(now);
    if (mine >= 0) tries.splice(mine, 1);
    writeProp_(PROP_TRIES, tries);
    writeSessions_(addSession(readProp_(PROP_SESSIONS, []), sha256Hex_(token), now));
    return true;
  });
  if (!signedIn) return errorResponse('WRONG_PASSCODE', 'That is not the household passcode.');
  return okResponse({ session: token });
}

function actionSignOut_(payload, hash) {
  withLock_(function () {
    writeSessions_(readProp_(PROP_SESSIONS, []).filter(function (s) { return s.h !== hash; }));
  });
  return {};
}
