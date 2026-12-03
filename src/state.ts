// What the page knows: the list from the Sheet, photos still on their way, and typing that is not saved yet.
import { call, CallError, type ListData, type SavedItem } from './client.ts';
import { browserStore, createQueue, type Waiting } from './queue.ts';
import { fromBase64, readyToSend, toBase64 } from './files.ts';
import { fillFromReading, isBlank, newDraft, readBy, readDraft, readingOf, sameTyping, savedAlready, storeChanged, toSave, withMendedDate, type Draft, type MendedDate } from './draft.ts';
import { DEFAULT_CATEGORIES, MAX_READ_PHOTOS, newUlid, type PhotoEntry, type Receipt } from './shared/receipts.js';
import { today } from './dom.ts';
import { byReceipt, type Open } from './report.ts';
import { afterClaude, firstReader, photoToRetake } from './reader-pick.ts';

export const S: ListData & { loaded: boolean; problem: string } =
  { receipts: [], items: [], photos: [], paid_back: [], categories: [], sheet_url: '', reader: undefined, learned: [], loaded: false, problem: '' };

export const newId = () => newUlid(Date.now(), () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32);
export const receiptOf = (id: string): Receipt | undefined => S.receipts.find((r) => r.receipt_id === id);
export const itemsOf = (id: string): SavedItem[] => S.items.filter((i) => i.receipt_id === id).sort((a, b) => a.line - b.line);
let grouped: { from: SavedItem[]; by: Map<string, SavedItem[]> } | null = null;
/** Items of every receipt at once, worked out again only when the items change. */
export function itemsByReceipt(): Map<string, SavedItem[]> {
  if (grouped?.from !== S.items) grouped = { from: S.items, by: byReceipt(S.items) };
  return grouped.by;
}
export const categories = () => (S.categories.length ? S.categories : DEFAULT_CATEGORIES.map((c) => c[0]));

const listeners = new Set<() => void>();
/** Run fn whenever something above changed. Returns a function that stops it. */
export function onChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const announce = () => { [...listeners].forEach((fn) => fn()); };

// ---- the list

let changes = 0; // what this device changed itself, so a list asked for earlier does not undo it on screen
let loading: Promise<void> | null = null;

async function load() {
  try {
    let data: ListData;
    let before: number;
    do {
      before = changes;
      data = await call('list', {});
    } while (before !== changes);
    Object.assign(S, {
      receipts: data.receipts, items: data.items, photos: data.photos, paid_back: data.paid_back ?? [], categories: data.categories,
      sheet_url: data.sheet_url ?? '', reader: data.reader, learned: data.learned ?? [], loaded: true, problem: '',
    });
    dropSavedDrafts();
  } catch (err) {
    S.problem = err instanceof Error ? err.message : String(err);
  }
  announce();
}

export function refresh(): Promise<void> {
  loading ??= load().finally(() => { loading = null; });
  return loading;
}
async function refreshAfresh() {
  await loading;
  await refresh();
}

function forget(id: string) {
  changes++;
  S.receipts = S.receipts.filter((r) => r.receipt_id !== id);
  S.items = S.items.filter((i) => i.receipt_id !== id);
  S.photos = S.photos.filter((p) => p.receipt_id !== id);
  // Its Paid back rows stay, with no receipt: that money changed hands (the script keeps them the same way).
  S.paid_back = S.paid_back.map((p) => (p.receipt_id === id ? { ...p, receipt_id: '' } : p));
}

// ---- photos

export const queue = createQueue({
  store: browserStore(),
  async send(w) {
    const { mime, blob } = await readyToSend(w.bytes, w.type);
    const reply = await call('photo.add', { receipt_id: w.receipt_id, photo_id: w.photo_id, order: w.order, mime, base64: await toBase64(blob) });
    return reply.saved;
  },
  isFinal: (err) => err instanceof CallError && err.code === 'SIGN_IN',
  cannotSend: (err) => err instanceof Error && err.message === 'TOO_BIG',
  onSent(w, saved) {
    if (!saved) return;
    changes++;
    if (!receiptOf(w.receipt_id)) S.receipts.push(photoOnly(w.receipt_id));
    S.photos = [...S.photos.filter((p) => p.photo_id !== w.photo_id), { photo_id: w.photo_id, receipt_id: w.receipt_id, order: w.order, mime: 'image/jpeg', saved: true }];
  },
  onChange: announce,
});

/** A receipt as the script makes it when a photo arrives first. */
function photoOnly(receiptId: string): Receipt {
  const now = new Date().toISOString();
  return {
    receipt_id: receiptId, date: '', store: '', total_cents: null, extra_cents: null, for: '', paid_by: '', split_how: '', michael_cents: null,
    source: 'photo', checked_at: '', reading: '', added_at: now, updated_at: now, revision: '', unreadable: false,
  };
}

export type ShownPhoto = { photo_id: string; receipt_id: string; order: number; state: 'kept' | 'sending' | 'failed' | 'too big' | 'elsewhere' };

function stateOf(w: Waiting): ShownPhoto['state'] {
  const err = queue.errorOf(w.photo_id);
  if (!err) return 'sending';
  return err instanceof Error && err.message === 'TOO_BIG' ? 'too big' : 'failed';
}

/** All photos of a receipt, in order: those in Drive and those still in this browser. */
export function photosOf(receiptId: string): ShownPhoto[] {
  const mine = queue.list().filter((w) => w.receipt_id === receiptId);
  const there = S.photos.filter((p: PhotoEntry) => p.receipt_id === receiptId && !mine.some((w) => w.photo_id === p.photo_id));
  return [
    ...there.map((p): ShownPhoto => ({ photo_id: p.photo_id, receipt_id: receiptId, order: p.order, state: p.saved ? 'kept' : 'elsewhere' })),
    ...mine.map((w): ShownPhoto => ({ photo_id: w.photo_id, receipt_id: receiptId, order: w.order, state: stateOf(w) })),
  ].sort((a, b) => a.order - b.order || (a.photo_id < b.photo_id ? -1 : 1));
}

export async function addPhotos(receiptId: string, files: File[]): Promise<number> {
  let added = 0;
  for (const f of files) {
    if (!f.size) continue;
    const order = photosOf(receiptId).reduce((n, p) => Math.max(n, p.order), 0) + 1;
    await queue.add({ photo_id: newId(), receipt_id: receiptId, order, type: f.type, bytes: await f.arrayBuffer(), tries: 0 });
    added++;
  }
  return added;
}

const pictures = new Map<string, Promise<string>>();
/** An address for an <img>: from this browser while the photo is here, otherwise from the script. */
export function pictureOf(photoId: string): Promise<string> {
  const known = pictures.get(photoId);
  if (known) return known;
  const w = queue.list().find((x) => x.photo_id === photoId);
  const made = w
    ? Promise.resolve(URL.createObjectURL(new Blob([w.bytes], { type: w.type })))
    : call('photo.get', { photo_id: photoId }).then((p) => URL.createObjectURL(fromBase64(p.base64, p.mime)));
  pictures.set(photoId, made);
  made.catch(() => pictures.delete(photoId));
  return made;
}

/** True when this photo is all there is of its receipt, so deleting it takes the receipt too. */
export function isAllThereIs(receiptId: string): boolean {
  const r = receiptOf(receiptId);
  const d = draftFor(receiptId);
  const filled = r && (r.checked_at || r.store || r.date || r.total_cents !== null || r.extra_cents !== null || r.unreadable || itemsOf(receiptId).length);
  return photosOf(receiptId).length === 1 && !filled && (!d || isBlank(d));
}

export async function deletePhoto(p: ShownPhoto): Promise<void> {
  await queue.hold(p.receipt_id);
  try {
    const w = queue.list().find((x) => x.photo_id === p.photo_id);
    if (!w || w.tries > 0) {
      const reply = await call('photo.delete', { photo_id: p.photo_id });
      changes++;
      S.photos = S.photos.filter((x) => x.photo_id !== p.photo_id);
      if (reply.receipt_deleted) forget(p.receipt_id);
    }
    await queue.remove(p.photo_id);
  } finally {
    queue.release(p.receipt_id);
  }
  announce();
}

// ---- typing that is not saved yet, kept in this browser so that nothing typed is lost

const DRAFTS_KEY = 'receipt-logger.drafts';
let drafts: Record<string, Draft> = {};
try { drafts = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}') as Record<string, Draft>; } catch { /* none, or storage is blocked */ }

function writeDrafts() {
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch { /* kept for this visit only */ }
}
export const draftFor = (id: string): Draft | undefined => (Object.hasOwn(drafts, id) ? drafts[id] : undefined);

/** A receipt as its form opens, with what earlier fixes at this store fill in while it is an unsaved reading. */
export const readingDraft = (r: Receipt): Draft => withMendedDate(readDraft(r, itemsOf(r.receipt_id), S.learned ?? [], categories()), r, mendedDates[r.receipt_id]);

/** Dates this device put right from a faint print (see withMendedDate), kept until the receipt is saved. */
const MENDED_KEY = 'receipt-logger.mended-dates';
let mendedDates: Record<string, MendedDate> = {};
try { mendedDates = JSON.parse(localStorage.getItem(MENDED_KEY) ?? '{}') as Record<string, MendedDate>; } catch { /* none, or storage is blocked */ }
function keepMended(id: string, m: MendedDate | null) {
  if (m) mendedDates[id] = m;
  else delete mendedDates[id];
  for (const k of Object.keys(mendedDates)) {
    const x = receiptOf(k);
    if (k !== id && (!x || x.checked_at)) delete mendedDates[k];
  }
  try { localStorage.setItem(MENDED_KEY, JSON.stringify(mendedDates)); } catch { /* this visit only */ }
}
/** The store box changed: item fills of another store go, this store's come (only while it is an unsaved reading). */
export function storeRefill(d: Draft): boolean {
  const r = receiptOf(d.receipt_id);
  return storeChanged(d, r && !r.checked_at && readBy(r) ? itemsOf(r.receipt_id) : null, S.learned ?? [], categories());
}

/** The form as it is before anyone types. A photo alone has no date: today would only be a guess. */
export function untouched(id: string): Draft {
  const r = receiptOf(id);
  if (r) return readingDraft(r);
  const photo = photosOf(id).length > 0;
  return newDraft(id, photo ? 'photo' : 'typed', photo ? '' : today());
}
export function keepDraft(d: Draft) {
  if (sameTyping(d, untouched(d.receipt_id))) delete drafts[d.receipt_id];
  else drafts[d.receipt_id] = d;
  writeDrafts();
  announce();
}
/** Drafts whose save reached the Sheet though its answer was lost (a reload in between): nothing is left to save. */
function dropSavedDrafts() {
  let gone = false;
  for (const [id, d] of Object.entries(drafts)) {
    const r = receiptOf(id);
    if (r && savedAlready(d, r, itemsOf(id))) { delete drafts[id]; gone = true; }
  }
  if (gone) writeDrafts();
}
export function dropDraft(id: string) {
  delete drafts[id];
  writeDrafts();
}

// ---- reading a photo

/** How a reading is going on this device. 'failed' carries words for the person; 'unclear': the phone could not read
 *  this photo clearly enough (no total, or an unsure one), so the page asks for another photo. */
export type ReadState = { phase: 'reading' | 'done' | 'failed' | 'unclear'; text: string; left: number };
const readings = new Map<string, ReadState>();
/** Claude said no key or a refused key on this device: until the page is opened again, the phone reads. */
let claudeRefused = false;
export const readStateOf = (id: string) => readings.get(id);
export const isReading = (id: string) => readings.get(id)?.phase === 'reading';

const PHOTO_WAIT_MS = 30_000;
const READ_WAIT_MS = 150_000;
/** Reading on the phone: the first time also fetches the reader's files (about 7 MB). */
const PHONE_WAIT_MS = 300_000;
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** True once no photo of this receipt is still on its way to Drive. */
function photosArrived(id: string): Promise<boolean> {
  const waiting = () => photosOf(id).some((p) => p.state === 'sending' || p.state === 'failed');
  if (!waiting()) return Promise.resolve(true);
  queue.kick();
  return new Promise((done) => {
    const end = (ok: boolean) => { stop(); clearTimeout(timer); done(ok); };
    const stop = onChange(() => { if (!waiting()) end(true); });
    const timer = setTimeout(() => end(false), PHOTO_WAIT_MS);
  });
}

/** Read the photos of a receipt. It goes on when the screen is closed; the result waits in the list. */
export async function readReceipt(id: string): Promise<void> {
  if (isReading(id)) return;
  const set = (phase: ReadState['phase'], text = '', left = 0) => { readings.set(id, { phase, text, left }); announce(); };
  set('reading');
  if (!(await photosArrived(id))) return set('failed', 'The photo is still on its way to your Google Drive, so it could not be read yet. Type it in, or try again in a moment.');
  const old = untouched(id);
  const revision = receiptOf(id)?.revision;
  const tooLong = (ms: number) => pause(ms).then((): never => { throw new Error('Reading is taking too long. Type it in, or try again.'); });
  try {
    let reply: NonNullable<Awaited<ReturnType<typeof readOnPhone>>> | undefined;
    if (firstReader(S.reader, claudeRefused) === 'claude') {
      // Claude, in the script. When it cannot read this one (no key, key refused, limit reached, down, too slow),
      // this phone reads it instead; with no key or a refused key, the phone reads every photo after it too.
      reply = await Promise.race([call('read', { receipt_id: id }), tooLong(READ_WAIT_MS)]).catch((err: unknown) => {
        const next = afterClaude(err instanceof CallError ? err.code : '');
        if (!next.now) throw err;
        if (next.stop) claudeRefused = true;
        return undefined;
      });
    }
    if (!reply) {
      const mine = await Promise.race([readOnPhone(id, revision ?? ''), tooLong(PHONE_WAIT_MS)]);
      // Too unsure to fill anything in: nothing is written, and the page asks for another photo.
      if (!mine) return set(receiptOf(id)?.checked_at ? 'done' : 'unclear');
      reply = mine;
    }
    const now = receiptOf(id);
    // Saved or deleted here while it was being read: what is here is newer than this answer.
    if (!now || now.revision !== revision || now.checked_at) return set('done');
    changes++;
    S.receipts = [...S.receipts.filter((r) => r.receipt_id !== id), reply.receipt];
    S.items = [...S.items.filter((i) => i.receipt_id !== id), ...reply.items];
    takeReading(id, old);
    set('done', '', reply.photos_left);
  } catch (err) {
    const code = err instanceof CallError ? err.code : '';
    if (code === 'SIGN_IN') {
      readings.delete(id);
      return announce();
    }
    const r = receiptOf(id);
    if (code === 'READER_FAILED') {
      if (r && !readingOf(r)) r.reading = 'failed';
      return set('failed', 'We could not read that one. Please type in what you see.');
    }
    // Being read already, saved or deleted elsewhere, or only the answer was lost: the list knows.
    const before = r ? readingOf(r) : '';
    for (let n = 0; n < (code === 'READING' ? 30 : 1); n++) {
      if (code === 'READING') await pause(4000);
      await refreshAfresh();
      const now = receiptOf(id);
      if (!now || now.checked_at || readingOf(now) !== before) {
        takeReading(id, old);
        return set('done');
      }
      if (now.reading === 'failed' && code === 'READING') break;
    }
    set('failed', code === 'READING' || code === 'BAD_REQUEST' ? 'We could not read that one. Please type in what you see.' : (err instanceof Error ? err.message : '') || 'We could not read that one.');
  }
}

/** A photo's bytes: from this browser while it is here, otherwise from the script. */
async function photoBytes(photoId: string): Promise<Blob> {
  const w = queue.list().find((x) => x.photo_id === photoId);
  if (w) return new Blob([w.bytes], { type: w.type });
  const p = await call('photo.get', { photo_id: photoId });
  return fromBase64(p.base64, p.mime);
}

/**
 * Read the kept photos here, with no key and nothing sent anywhere else; the script writes what was found as it does
 * Claude's. Null when the reading is too unsure to keep (see UNCLEAR_BELOW): nothing is written then.
 */
async function readOnPhone(id: string, revision: string) {
  const kept = photosOf(id).filter((p) => p.state !== 'elsewhere').slice(0, MAX_READ_PHOTOS);
  const [{ readPhotos }, { judged }] = await Promise.all([import('./phone-reader.ts'), import('./confidence.ts')]);
  const photos = await Promise.all(kept.map((p) => photoBytes(p.photo_id)));
  const names = categories();
  const day = today();
  const { lines, read } = await readPhotos(photos, (l) => judged(l, names, day)).catch((err: unknown) => {
    console.error('Reading on the phone failed', err);
    return { lines: [], read: 0 };
  });
  const found = read && lines.length ? judged(lines, names, day) : null;
  // Read, but no total or an unsure one (or no words at all): ask for another photo rather than fill in a guess.
  if (read && (!found || found.unclear)) return null;
  // A date put right from 0s read as 8 or 9 is not sent: the Sheet gets no date (the day added, marked, everywhere),
  // and this device keeps the date it put right to show marked "check the date".
  const mended = found?.reading.date_mended ? found.reading.date : null;
  const sent = found ? { ...found.reading, date: mended ? null : found.reading.date, date_mended: undefined } : null;
  const reply = await call('reading.put', { receipt_id: id, revision, reading: sent, photos_read: read });
  keepMended(id, mended && reply.written ? { date: mended, at: reply.receipt.updated_at } : null);
  return reply;
}

/** Photos taken out by "Take another photo", kept on this device until the page is closed so Undo can put them back. */
const replaced = new Map<string, { bytes: ArrayBuffer; type: string }[]>();
export const hasReplaced = (id: string) => replaced.has(id);

/**
 * Another photo for a receipt that could not be read clearly. The new photo is kept at once, as always; once it is in
 * Drive, the unclear photo is taken out (Undo puts it back) and the receipt is read again. Only that one photo goes:
 * the other parts of a long receipt stay (see photoToRetake).
 */
export async function retake(id: string, files: File[]): Promise<void> {
  const one = photoToRetake(photosOf(id), MAX_READ_PHOTOS);
  const old = one ? [one] : [];
  // Counted as being read from here on: a "Read" tapped meanwhile waits for this one, and never reads the photo going out.
  const was = readings.get(id);
  readings.set(id, { phase: 'reading', text: '', left: 0 });
  announce();
  let added = 0;
  try {
    const bytes = await Promise.all(old.map((p) => photoBytes(p.photo_id).then(async (b) => ({ bytes: await b.arrayBuffer(), type: b.type }), () => null)));
    added = await addPhotos(id, files);
    if (!added) return;
    replaced.delete(id);
    announce();
    // The old photo goes only after the new one has arrived: a receipt whose last photo goes is deleted with it.
    if (await photosArrived(id)) {
      const out: { bytes: ArrayBuffer; type: string }[] = [];
      for (const [i, p] of old.entries()) {
        const b = bytes[i];
        if (!b) continue; // its bytes could not be fetched: it stays, so nothing is lost
        try {
          await deletePhoto(p);
          out.push(b);
        } catch (err) {
          console.error('The unclear photo could not be taken out', err);
        }
      }
      if (out.length) replaced.set(id, out);
    }
  } finally {
    if (!added && was) readings.set(id, was);
    else readings.delete(id);
    announce();
  }
  await readReceipt(id);
}

/** Undo "Take another photo": the unclear photo comes back to the receipt. The new photo stays. */
export async function undoRetake(id: string): Promise<void> {
  const back = replaced.get(id);
  if (!back) return;
  replaced.delete(id);
  for (const b of back) {
    const order = photosOf(id).reduce((n, p) => Math.max(n, p.order), 0) + 1;
    await queue.add({ photo_id: newId(), receipt_id: id, order, type: b.type, bytes: b.bytes, tries: 0 });
  }
  announce();
}

/** "Type it in" after an unclear reading: the question goes away. */
export function typeInstead(id: string) {
  if (readings.get(id)?.phase !== 'unclear') return;
  readings.set(id, { phase: 'done', text: '', left: 0 });
  announce();
}

/** Put a new reading into typing that is under way on this device. */
function takeReading(id: string, old: Draft) {
  const r = receiptOf(id);
  const d = draftFor(id);
  if (!r || !d || r.checked_at || !readingOf(r) || d.read_at === readingOf(r)) return;
  fillFromReading(d, old, readingDraft(r));
  if (sameTyping(d, untouched(id))) delete drafts[id];
  writeDrafts();
}
/** A reading that finished while this device was not looking. */
export const catchUp = (id: string) => takeReading(id, newDraft(id, 'photo', ''));

/** Only photos so far: nothing read, typed or saved. */
export function isUnread(r: Row): boolean {
  if (!r.photos.length || (r.draft && !isBlank(r.draft))) return false;
  const x = r.receipt;
  return !x || !(x.checked_at || x.reading || x.store || x.date || x.total_cents !== null || x.extra_cents !== null || x.unreadable || itemsOf(r.id).length);
}

// ---- save and delete

const lastSent = new Map<string, { body: string; revision: string }>();

async function sendDraft(d: Draft) {
  const body = toSave(d);
  if (!receiptOf(d.receipt_id)) body.receipt.source = photosOf(d.receipt_id).length ? 'photo' : 'typed';
  const text = JSON.stringify([body, d.based_on]);
  const last = lastSent.get(d.receipt_id);
  const revision = last && last.body === text ? last.revision : newId(); // the same thing sent again is done once
  lastSent.set(d.receipt_id, { body: text, revision });
  if (!d.sent.includes(revision)) d.sent.push(revision);
  keepDraft(d);
  return call('receipt.save', { ...body, based_on: d.based_on, revision });
}

/** Start again from the version in the Sheet, keeping what is typed. */
export function rebase(d: Draft) {
  const r = receiptOf(d.receipt_id);
  d.based_on = r ? r.revision : '';
  if (!r) return;
  const there = untouched(d.receipt_id).rest;
  d.rest = d.rest.for || d.rest.paid_by ? { ...d.rest, source: there.source } : there;
}

export async function saveDraft(d: Draft): Promise<Receipt> {
  let reply;
  try {
    reply = await sendDraft(d);
  } catch (err) {
    if (!(err instanceof CallError) || (err.code !== 'STALE' && err.code !== 'NOT_FOUND')) throw err;
    await refreshAfresh();
    const now = receiptOf(d.receipt_id);
    // Our own earlier save arrived after all and only its answer was lost.
    if (!now || !d.sent.includes(now.revision)) throw err;
    rebase(d);
    reply = await sendDraft(d);
  }
  const { receipt, items } = reply;
  if (reply.learned) S.learned = reply.learned;
  changes++;
  S.receipts = [...S.receipts.filter((r) => r.receipt_id !== receipt.receipt_id), receipt];
  S.items = [...S.items.filter((i) => i.receipt_id !== receipt.receipt_id), ...items];
  lastSent.delete(receipt.receipt_id);
  dropDraft(receipt.receipt_id);
  if (!isReading(receipt.receipt_id)) readings.delete(receipt.receipt_id);
  announce();
  return receipt;
}

export async function deleteReceipt(id: string): Promise<void> {
  await queue.hold(id);
  try {
    const mine = queue.list().filter((w) => w.receipt_id === id);
    const known = receiptOf(id) || photosOf(id).length > mine.length || mine.some((w) => w.tries > 0) || draftFor(id)?.sent.length;
    if (known) await call('receipt.delete', { receipt_id: id });
    for (const w of mine) await queue.remove(w.photo_id);
    forget(id);
    dropDraft(id);
    readings.delete(id);
  } finally {
    queue.release(id);
  }
  announce();
}

// ---- paid back

/**
 * Mark every receipt shown as paid back, each with what it still owed. When the other phone was first (or changed a
 * receipt), nothing is written: the list is fetched again and the error says so.
 */
export async function markPaidBack(open: Open[]): Promise<string> {
  const batch_id = newId();
  const sent = open.map((o) => ({ receipt_id: o.receipt.receipt_id, still_owed: o.open }));
  try {
    await call('paid_back.add', { batch_id, rows: sent });
  } catch (err) {
    if (err instanceof CallError && err.code === 'STALE') await refreshAfresh();
    throw err;
  }
  changes++;
  const day = today();
  S.paid_back = [...S.paid_back, ...sent.map((r) => ({ batch_id, receipt_id: r.receipt_id, amount_cents: r.still_owed, date: day }))];
  announce();
  return batch_id;
}

export async function undoPaidBack(batchId: string): Promise<void> {
  await call('paid_back.undo', { batch_id: batchId });
  changes++;
  S.paid_back = S.paid_back.filter((p) => p.batch_id !== batchId);
  announce();
}


// ---- rows of the list

export type Row = { id: string; receipt: Receipt | undefined; draft: Draft | undefined; photos: ShownPhoto[] };

/** Every receipt: in the Sheet, or so far only in this browser. */
export function rows(): Row[] {
  const ids = new Set([...S.receipts.map((r) => r.receipt_id), ...Object.keys(drafts), ...queue.list().map((w) => w.receipt_id)]);
  return [...ids].map((id) => ({ id, receipt: receiptOf(id), draft: draftFor(id), photos: photosOf(id) }));
}
