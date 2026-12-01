// What the page knows: the list from the Sheet, photos still on their way, and typing that is not saved yet.
import { call, CallError, type ListData, type SavedItem } from './client.ts';
import { browserStore, createQueue, type Waiting } from './queue.ts';
import { fromBase64, readyToSend, toBase64 } from './files.ts';
import { draftOf, isBlank, newDraft, sameTyping, toSave, type Draft } from './draft.ts';
import { DEFAULT_CATEGORIES, newUlid, type PhotoEntry, type Receipt } from './shared/receipts.js';
import { today } from './dom.ts';

export const S: ListData & { loaded: boolean; problem: string } =
  { receipts: [], items: [], photos: [], categories: [], loaded: false, problem: '' };

export const newId = () => newUlid(Date.now(), () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32);
export const receiptOf = (id: string): Receipt | undefined => S.receipts.find((r) => r.receipt_id === id);
export const itemsOf = (id: string): SavedItem[] => S.items.filter((i) => i.receipt_id === id).sort((a, b) => a.line - b.line);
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
    Object.assign(S, { receipts: data.receipts, items: data.items, photos: data.photos, categories: data.categories, loaded: true, problem: '' });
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

/** The form as it is before anyone types. A photo alone has no date: today would only be a guess. */
export function untouched(id: string): Draft {
  const r = receiptOf(id);
  if (r) return draftOf(r, itemsOf(id));
  const photo = photosOf(id).length > 0;
  return newDraft(id, photo ? 'photo' : 'typed', photo ? '' : today());
}
export function keepDraft(d: Draft) {
  if (sameTyping(d, untouched(d.receipt_id))) delete drafts[d.receipt_id];
  else drafts[d.receipt_id] = d;
  writeDrafts();
  announce();
}
export function dropDraft(id: string) {
  delete drafts[id];
  writeDrafts();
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
  if (r) d.rest = untouched(d.receipt_id).rest;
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
  changes++;
  S.receipts = [...S.receipts.filter((r) => r.receipt_id !== receipt.receipt_id), receipt];
  S.items = [...S.items.filter((i) => i.receipt_id !== receipt.receipt_id), ...items];
  lastSent.delete(receipt.receipt_id);
  dropDraft(receipt.receipt_id);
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
  } finally {
    queue.release(id);
  }
  announce();
}

// ---- rows of the list

export type Row = { id: string; receipt: Receipt | undefined; draft: Draft | undefined; photos: ShownPhoto[] };

/** Every receipt: in the Sheet, or so far only in this browser. */
export function rows(): Row[] {
  const ids = new Set([...S.receipts.map((r) => r.receipt_id), ...Object.keys(drafts), ...queue.list().map((w) => w.receipt_id)]);
  return [...ids].map((id) => ({ id, receipt: receiptOf(id), draft: draftFor(id), photos: photosOf(id) }));
}
