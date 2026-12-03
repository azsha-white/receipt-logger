import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnvelope, isScriptUrl, parseApiResponse } from '../src/api.ts';
import { fitInside, fromBase64, LONGEST_SIDE, sniffImageFormat } from '../src/files.ts';
import { APPS_SCRIPT_URL } from '../src/config.ts';
import {
  amountProblem, savedAlready, backToEven, badAmounts, blankItem, doubtfulItem, draftOf, fillFromReading, fixFor, misreadTotal, giveItem, isBlank, moneyOf, needsPayer, newDraft, offeredTotal, partTooBig, pickPayer, pickWhose,
  dayAdded, noDateRead, withMendedDate, readBy, readingOf, readStatus, sameTyping, stillMissing, toSave, typePart, type Draft,
} from '../src/draft.ts';
import { createQueue, type QueueStore, type Waiting } from '../src/queue.ts';
import { afterClaude, firstReader, photoToRetake } from '../src/reader-pick.ts';
import type { Receipt } from '../src/shared/receipts.js';

test('only a deployed script address counts as set up', () => {
  // As a string: once a real URL is pasted in, the two literal types have no overlap and tsc refuses the build (practice H2).
  const url: string = APPS_SCRIPT_URL;
  assert.equal(isScriptUrl(url), url !== 'PASTE_APPS_SCRIPT_URL_HERE');
  assert.equal(isScriptUrl('PASTE_APPS_SCRIPT_URL_HERE'), false);
  assert.equal(isScriptUrl('https://script.google.com/macros/s/AKfy_cb-123/exec'), true);
  assert.equal(isScriptUrl('https://script.google.com/macros/s/AKfy/dev'), false);
});

test('envelope matches DATA.md section 4', () => {
  assert.deepEqual(JSON.parse(buildEnvelope('tok', 'list')), { session: 'tok', action: 'list', payload: {} });
});

test('parseApiResponse: ok, error, seconds, HTML page, wrong shape', () => {
  assert.deepEqual(parseApiResponse('{"ok":true,"data":{"saved":true}}'), { ok: true, data: { saved: true } });
  assert.deepEqual(parseApiResponse('{"ok":false,"error":{"code":"SIGN_IN","message":"no"}}'), { ok: false, error: { code: 'SIGN_IN', message: 'no' } });
  assert.deepEqual(parseApiResponse('{"ok":false,"error":{"code":"WAIT","message":"no","seconds":90}}'), { ok: false, error: { code: 'WAIT', message: 'no', seconds: 90 } });
  const html = parseApiResponse('<!DOCTYPE html><html><body>TypeError: x is not a function</body></html>');
  assert.equal(html.ok, false);
  if (!html.ok) assert.equal(html.error.code, 'NOT_JSON');
  const odd = parseApiResponse('{"hello":1}');
  assert.equal(odd.ok, false);
  if (!odd.ok) assert.equal(odd.error.code, 'BAD_ENVELOPE');
});

test('sniffImageFormat recognises JPEG, PNG, WebP and HEIC by magic bytes', () => {
  const b = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x]));
  assert.equal(sniffImageFormat(b(0xff, 0xd8, 0xff, 0xe0)), 'jpeg');
  assert.equal(sniffImageFormat(b(0x89, 'PNG', 0x0d, 0x0a)), 'png');
  assert.equal(sniffImageFormat(b('RIFF', 0, 0, 0, 0, 'WEBP')), 'webp');
  assert.equal(sniffImageFormat(b(0, 0, 0, 0x18, 'ftyp', 'heic')), 'heic');
  assert.equal(sniffImageFormat(b(0, 0, 0, 0x18, 'ftyp', 'mif1')), 'heic');
  assert.equal(sniffImageFormat(b(1, 2, 3)), 'unknown');
});

test('photos are made smaller, never larger, and keep their shape', () => {
  assert.deepEqual(fitInside(800, 600), [800, 600]);
  const [w, h] = fitInside(3000, 4000);
  assert.equal(h, LONGEST_SIDE);
  assert.ok(Math.abs(w / h - 0.75) < 0.01);
});

test('a photo from the script becomes a picture again', async () => {
  const bytes = new Uint8Array(100000).map((_, i) => i % 251);
  const back = fromBase64(Buffer.from(bytes).toString('base64'), 'image/png');
  assert.equal(back.type, 'image/png');
  assert.deepEqual(new Uint8Array(await back.arrayBuffer()), bytes);
});

// ---- the form

const ID = '01J0000000000000000000000A';

test('1.8 the form saves Item and Price rows, skipping empty and deleted ones', () => {
  const d = newDraft(ID, 'typed', '2026-12-01');
  d.store = ' Corner shop ';
  d.total = '12.50';
  d.items = [
    { ...blankItem([]), description: 'Milk', amount: '$4.00' },
    { ...blankItem([]), description: 'Gone', amount: '9', gone: true },
    blankItem([]),
    { ...blankItem([]), description: 'Bread', amount: 'abc' },
  ];
  const { receipt, items } = toSave(d);
  assert.equal(receipt.store, 'Corner shop');
  assert.equal(receipt.total_cents, 1250);
  assert.equal(receipt.extra_cents, null);
  assert.deepEqual(items.map((i) => [i.line, i.description, i.amount_cents]), [[1, 'Milk', 400], [2, 'Bread', null]]);
  assert.equal(badAmounts(d), 1);
});

test('1.9 the total is offered only while it is empty, and nothing is filled in by itself', () => {
  const d = newDraft(ID, 'typed', '');
  assert.equal(offeredTotal(d), null);
  d.items[0] = { ...d.items[0], description: 'Milk', amount: '4' };
  d.extra = '0.50';
  assert.equal(offeredTotal(d), '4.50');
  assert.equal(toSave(d).receipt.total_cents, null);
  d.total = '99';
  assert.equal(offeredTotal(d), null);
});

test('blank and unchanged forms are recognised', () => {
  const d = newDraft(ID, 'typed', '2026-12-01');
  assert.equal(isBlank(d), true);
  const same = structuredClone(d);
  same.sent = ['x'];
  assert.equal(sameTyping(d, same), true);
  same.store = 'A';
  assert.equal(isBlank(same), false);
  assert.equal(sameTyping(d, same), false);
});

test('a saved receipt opens as the form and goes back unchanged, parts the form does not show included', () => {
  const r: Receipt = {
    receipt_id: ID, date: '2026-12-01', store: 'A', total_cents: -500, extra_cents: 0, for: 'Split', paid_by: 'Michael', split_how: 'amount', michael_cents: -200,
    source: 'photo', checked_at: '2026-12-01T00:00:00.000Z', reading: '', added_at: '', updated_at: '', revision: 'r1', unreadable: false,
  };
  const d = draftOf(r, [{ receipt_id: ID, item_id: 'i1', line: 1, description: 'x', qty: 2, amount_cents: -500, category: 'Other', for: 'Both', unsure: false }]);
  const back = toSave(d);
  assert.equal(d.based_on, 'r1');
  assert.equal(back.receipt.total_cents, -500);
  assert.equal(back.receipt.michael_cents, -200);
  assert.equal(back.receipt.split_how, 'amount');
  assert.deepEqual(back.items, [{ item_id: 'i1', line: 1, description: 'x', qty: 2, amount_cents: -500, category: 'Other', for: 'Both', unsure: false }]);
});

test('1.10 what is still missing is said in words', () => {
  const r: Receipt = {
    receipt_id: ID, date: '', store: '', total_cents: null, extra_cents: null, for: '', paid_by: '', split_how: '', michael_cents: null,
    source: 'typed', checked_at: 'x', reading: '', added_at: '', updated_at: '', revision: 'r1', unreadable: false,
  };
  assert.deepEqual(stillMissing(r).sort(), ['the date', 'the total', 'who paid', 'whose it is']);
  assert.deepEqual(stillMissing({ ...r, date: '2026-12-01', total_cents: 1, for: 'Split', paid_by: 'Sarah' }), []);
});

// ---- a reading, whose it is, the split

const READ: Receipt = {
  receipt_id: ID, date: '2026-11-19', store: 'Corner Market', total_cents: 4886, extra_cents: 265, for: '', paid_by: '', split_how: '', michael_cents: null,
  source: 'photo', checked_at: '', reading: 'ok', added_at: 'a', updated_at: 'u2', revision: '', unreadable: false,
};
const readItem = (n: number, amount_cents: number | null, unsure = false) =>
  ({ receipt_id: ID, item_id: 'i' + n, line: n, description: 'Item ' + n, qty: null, amount_cents, category: 'Groceries', for: 'Both' as const, unsure });
const readDraft = (...items: ReturnType<typeof readItem>[]): Draft => draftOf(READ, items);
const withTotal = (total: string): Draft => ({ ...newDraft(ID, 'typed', '2026-12-01'), total });

test('no date printed: the form starts from the day the photo was added, marked; Claude and the phone alike', () => {
  const at = new Date(2026, 10, 30, 21, 15).toISOString(); // Nov 30 on this computer's calendar
  const r: Receipt = { ...READ, date: '', added_at: at };
  assert.equal(dayAdded(r), '2026-11-30');
  assert.equal(noDateRead(r), true);
  assert.equal(draftOf(r, []).date, '2026-11-30');
  assert.equal(draftOf({ ...r, reading: 'phone-partly' }, []).date, '2026-11-30');
  // A date that was read, a saved receipt, a failed or no reading: nothing is filled in.
  assert.equal(noDateRead({ ...r, date: '2026-11-19' }), false);
  assert.equal(draftOf({ ...r, date: '2026-11-19' }, []).date, '2026-11-19');
  assert.equal(draftOf({ ...r, checked_at: '2026-12-01T10:00:00Z' }, []).date, '');
  assert.equal(draftOf({ ...r, reading: 'phone-failed' }, []).date, '');
  assert.equal(draftOf({ ...r, reading: '' }, []).date, '');
  assert.equal(dayAdded({ ...r, added_at: 'not a time' }), '');
  // Into a form: an empty date box takes it; a date someone typed stays.
  const old = newDraft(ID, 'photo', '');
  const d = structuredClone(old);
  fillFromReading(d, old, draftOf(r, [readItem(1, 100)]));
  assert.equal(d.date, '2026-11-30');
  const typed = structuredClone(old);
  typed.date = '2026-11-28';
  fillFromReading(typed, old, draftOf(r, [readItem(1, 100)]));
  assert.equal(typed.date, '2026-11-28');
});

test('2.4 and 2.6 a reading fills in only what nobody typed', () => {
  const old = newDraft(ID, 'photo', '');
  const d = structuredClone(old);
  d.store = 'What I typed';
  d.rest.for = 'Sarah';
  fillFromReading(d, old, readDraft(readItem(1, 4621)));
  assert.deepEqual([d.store, d.date, d.total, d.extra, d.items.length, d.items[0]!.amount, d.rest.for], ['What I typed', '2026-11-19', '48.86', '2.65', 1, '46.21', 'Sarah']);

  const mine = structuredClone(old);
  mine.items[0]!.description = 'Bread';
  mine.total = '5';
  fillFromReading(mine, old, readDraft(readItem(1, 4621), readItem(2, 1)));
  assert.deepEqual([mine.total, mine.items.map((i) => i.description)], ['5', ['Bread']]);

  const partly = structuredClone(old);
  fillFromReading(partly, old, draftOf({ ...READ, reading: 'partly', date: '', total_cents: null }, [readItem(1, 100)]));
  assert.deepEqual([partly.store, partly.date, partly.total, partly.read_at], ['Corner Market', '', '', 'u2']);
});

test('2.4 a second reading replaces the first one where it was left as it was', () => {
  const first = draftOf({ ...READ, updated_at: 'u1', store: 'Comer Market' }, [readItem(1, 1)]);
  const d = structuredClone(first);
  d.date = '2026-11-20';
  fillFromReading(d, first, readDraft(readItem(1, 4621)));
  assert.deepEqual([d.store, d.date, d.items[0]!.amount], ['Corner Market', '2026-11-20', '46.21']);
});

test('2.5 the doubtful line, its fix, and nothing doubtful once it adds up', () => {
  const d = readDraft(readItem(1, 2000), readItem(2, 3321, true));
  const it = doubtfulItem(d);
  assert.equal(it, d.items[1]);
  assert.equal(moneyOf(d).diff, -700);
  assert.equal(fixFor(d, it!), '26.21');
  it!.amount = '26.21';
  assert.equal(doubtfulItem(d), null);
  assert.equal(fixFor(d, it!), null);
  assert.equal(doubtfulItem(readDraft(readItem(1, 2000, true), readItem(2, 3321, true))), null);
});

test('bug hunt L-A: an amount that cannot be kept says why, next to its box', () => {
  assert.equal(amountProblem(''), '');
  assert.equal(amountProblem('12.50'), '');
  assert.equal(amountProblem('$99,999.99'), '');
  assert.equal(amountProblem('99999999999'), 'Too large: $99,999.99 at most.');
  assert.equal(amountProblem('$100,000.00'), 'Too large: $99,999.99 at most.');
  assert.equal(amountProblem('10.005'), 'Use 2 decimals at most, like 10.05.');
  assert.equal(amountProblem('ten'), 'Not an amount. Type it like 12.50.');
});

test('bug hunt L-C: a draft whose save reached the Sheet is done; one typed on after, or another version, is kept', () => {
  const items = [readItem(1, 2000), readItem(2, 2621)];
  const saved: Receipt = { ...READ, for: 'Michael', paid_by: 'Sarah', checked_at: 'now', revision: 'rev2' };
  const d = { ...draftOf(saved, items), sent: ['rev1', 'rev2'] };
  assert.equal(savedAlready(d, saved, items), true);
  assert.equal(savedAlready({ ...d, sent: ['rev1'] }, saved, items), false, 'the other phone saved this version');
  assert.equal(savedAlready({ ...d, store: 'Other' }, saved, items), false, 'typed on after');
  assert.equal(savedAlready({ ...d, items: [...d.items.slice(0, 1)] }, saved, items), false);
  assert.equal(savedAlready(d, { ...saved, checked_at: '' }, items), false, 'only a reading so far');
});

test('bug hunt M2: a total read far too big offers what the items and tax come to, never an item price bigger than all of them', () => {
  // IHOP b4-014: printed 37.70, read 37170.00; items and tax come to it exactly.
  const items = [readItem(1, 2000), readItem(2, 2621, true)];
  assert.equal(moneyOf(draftOf(READ, items)).diff, 0);
  const readAs = (cents: number) => draftOf({ ...READ, total_cents: cents }, items);
  let d = readAs(4818600);
  assert.equal(misreadTotal(d), '48.86');
  assert.equal(doubtfulItem(d), null, 'no "Change it to $48,159.79" on an item');
  assert.equal(misreadTotal(readAs(48860)), '48.86', 'a slipped point too');
  // Not when the digits are other ones, nor when the total is only a little off: then the unsure line is still the fix.
  assert.equal(misreadTotal(readAs(9999900)), null);
  d = readAs(5586);
  assert.equal(misreadTotal(d), null);
  assert.equal(doubtfulItem(d), d.items[1]);
  assert.equal(fixFor(d, d.items[1]!), '33.21');
  // Typed by hand with no total: "Use $X" as before; nothing read, nothing offered.
  assert.equal(misreadTotal(newDraft(ID, 'typed', '')), null);
});

test('gate R1: a misread total is offered a fix only while the box holds what was read, never on a total a person typed', () => {
  // Typed by hand: $120.00 and one $12.00 item.
  const hand = withTotal('120.00');
  hand.items = [{ ...blankItem([]), description: 'Lamp', amount: '12.00' }];
  assert.equal(misreadTotal(hand), null, 'no "Use $12.00" on hand entry');
  assert.equal(doubtfulItem(hand), null);
  // Read, then the person typed another total over it.
  const items = [readItem(1, 2000), readItem(2, 2621)];
  const read = draftOf({ ...READ, total_cents: 4818600 }, items);
  assert.equal(misreadTotal(read), '48.86');
  read.total = '488.60';
  assert.equal(misreadTotal(read), null, 'typed over');
  read.total = '48186';
  assert.equal(misreadTotal(read), '48.86', 'the read value, however written');
  // Saved: the total is the person's now.
  assert.equal(misreadTotal(draftOf({ ...READ, total_cents: 4818600, checked_at: 'now' }, items)), null);
});

test('2.1 who paid starts as the person whose receipt it is; a split starts empty; a pick stays', () => {
  const d = withTotal('10');
  pickWhose(d, 'Michael');
  assert.equal(d.rest.paid_by, 'Michael');
  pickWhose(d, 'Split');
  assert.equal(d.rest.paid_by, '', 'a split is never filled in: nothing is assumed');
  pickWhose(d, 'Sarah');
  assert.equal(d.rest.paid_by, 'Sarah');
  pickPayer(d, 'Michael');
  pickWhose(d, 'Split');
  pickWhose(d, 'Sarah');
  assert.equal(d.rest.paid_by, 'Michael', 'once picked it stays');
  const saved = draftOf({ ...READ, for: 'Michael', paid_by: 'Michael' }, []);
  pickWhose(saved, 'Sarah');
  assert.equal(saved.rest.paid_by, 'Michael', 'who paid a saved receipt does not change by itself');
  const split = withTotal('10');
  pickWhose(split, 'Split');
  assert.equal(needsPayer(split), true, 'a split waits for who paid before Save');
  assert.equal(needsPayer(d), false, 'a Sarah or Michael receipt has it already');
  assert.equal(needsPayer(withTotal('')), true);
  pickPayer(split, 'Sarah');
  assert.equal(needsPayer(split), false);
  // One saved some other way (typed into the Sheet) still says what it misses.
  assert.deepEqual(stillMissing({ ...READ, ...toSave(withTotal('10')).receipt, for: 'Split', paid_by: '', checked_at: 'x' }), ['who paid']);
});

test('L9 Save waits for who paid and nothing else: not prices that do not add up, a missing total, date or store', () => {
  const d = withTotal('10');
  d.items = [{ ...blankItem([]), description: 'a', amount: '3' }];
  pickWhose(d, 'Split');
  assert.equal(needsPayer(d), true, 'Save asks who paid first');
  pickPayer(d, 'Michael');
  assert.notEqual(moneyOf(d).diff, 0, 'the prices do not add up');
  assert.equal(needsPayer(d), false, 'and Save goes ahead anyway');
  const empty = newDraft(ID, 'photo', '');
  pickWhose(empty, 'Sarah');
  assert.deepEqual([empty.total, empty.store, empty.date, needsPayer(empty)], ['', '', '', false], 'no total, store or date: still saves');
  const sheetRow = draftOf({ ...READ, for: 'Split', paid_by: '' }, []);
  assert.equal(needsPayer(sheetRow), true, 'a row from the Sheet with Who paid empty asks too');
  pickPayer(sheetRow, 'Sarah');
  assert.equal(toSave(sheetRow).receipt.paid_by, 'Sarah');
});

test('M1 which reader reads a photo: no key, a key that works, a key that fails', () => {
  // No key: the list says phone, or Claude answers READER_OFF once and the phone reads this one and every one after.
  assert.equal(firstReader('phone', false), 'phone');
  assert.deepEqual(afterClaude('READER_OFF'), { now: 'phone', stop: true });
  assert.equal(firstReader('claude', true), 'phone');
  // A key that works: Claude, and nothing else is asked.
  assert.equal(firstReader('claude', false), 'claude');
  assert.equal(firstReader(undefined, false), 'claude');
  // A key that fails: refused (wrong, revoked, out of credit) moves this device to the phone; anything else falls back for this photo only.
  assert.deepEqual(afterClaude('READER_UNAVAILABLE'), { now: 'phone', stop: true });
  for (const code of ['READER_FAILED', 'RATE_LIMITED', 'INTERNAL', 'NOT_JSON', 'BAD_ENVELOPE', '']) {
    assert.deepEqual(afterClaude(code), { now: 'phone', stop: false }, code || 'no answer in time');
  }
  // Not about reading: the phone cannot help.
  for (const code of ['SIGN_IN', 'NOT_FOUND', 'BAD_REQUEST', 'READING', 'NETWORK']) assert.deepEqual(afterClaude(code), { now: null, stop: false }, code);
});

test('which reader filled it in: Claude, this phone, or none', () => {
  const by = (reading: string) => [readBy({ ...READ, reading }), readStatus({ ...READ, reading }), readingOf({ ...READ, reading }) !== ''];
  assert.deepEqual(by('ok'), ['claude', 'ok', true]);
  assert.deepEqual(by('partly'), ['claude', 'partly', true]);
  assert.deepEqual(by('phone-ok'), ['phone', 'ok', true]);
  assert.deepEqual(by('phone-partly'), ['phone', 'partly', true]);
  assert.deepEqual(by('failed'), ['', 'failed', false]);
  assert.deepEqual(by('off'), ['', 'off', false]);
  assert.deepEqual(by(''), ['', '', false]);
});

test('2.7 a split: both amounts, typing one changes the other, the odd cent is Michael\'s', () => {
  const d = withTotal('10.01');
  pickWhose(d, 'Split');
  const parts = () => { const s = moneyOf(d).settled!; return [s.michael, s.sarah]; };
  assert.deepEqual(parts(), [501, 500]);
  assert.equal(typePart(d, 'Sarah', '2.50'), true);
  assert.deepEqual([parts(), d.rest.split_how, d.rest.michael_cents], [[751, 250], 'amount', 751]);
  assert.equal(typePart(d, 'Michael', '10.01'), true);
  assert.deepEqual(parts(), [1001, 0]);
  for (const bad of ['ten', '']) {
    assert.equal(typePart(d, 'Michael', bad), false);
    assert.deepEqual([parts(), d.rest.split_how], [[501, 500], 'even'], 'not an amount: half and half');
  }
  typePart(d, 'Michael', '9');
  d.total = '8';
  assert.equal(partTooBig(d), true);
  assert.deepEqual(parts(), [800, 0], 'counts as the nearest end, never half and half');
  assert.deepEqual(toSave({ ...d, rest: { ...d.rest, for: 'Sarah' } }).receipt.michael_cents, null);
});

test('2.7 by item: Both, Sarah, Michael, and back to half and half', () => {
  const d = withTotal('10');
  d.items = [{ ...blankItem([]), description: 'a', amount: '6' }, { ...blankItem([]), description: 'b', amount: '4' }];
  pickWhose(d, 'Split');
  const parts = () => { const s = moneyOf(d).settled!; return [s.michael, s.sarah]; };
  giveItem(d, d.items[0]!, 'Sarah');
  assert.deepEqual([d.rest.split_how, parts()], ['by_item', [200, 800]]);
  giveItem(d, d.items[1]!, 'Michael');
  assert.deepEqual(parts(), [400, 600]);
  typePart(d, 'Sarah', '1');
  assert.deepEqual([parts(), d.items.map((i) => i.for)], [[900, 100], ['Both', 'Both']]);
  giveItem(d, d.items[1]!, 'Michael');
  backToEven(d);
  assert.deepEqual([d.rest.split_how, parts(), d.items[1]!.for], ['even', [500, 500], 'Both']);
});

// ---- photos waiting to be sent

function memory(): QueueStore & { kept: Map<string, Waiting> } {
  const kept = new Map<string, Waiting>();
  return {
    kept,
    all: async () => [...kept.values()].map((w) => ({ ...w })),
    put: async (w) => { kept.set(w.photo_id, { ...w }); },
    remove: async (id) => { kept.delete(id); },
  };
}
const photo = (n: number, receipt = 'r'): Waiting => ({ photo_id: 'p' + n, receipt_id: receipt, order: n, type: 'image/jpeg', bytes: new ArrayBuffer(4), tries: 0 });
const settle = () => new Promise((done) => setTimeout(done, 5));

function queueWith(store: QueueStore, send: (w: Waiting) => Promise<boolean>) {
  const planned: { fn: () => void; ms: number }[] = [];
  const sent: [string, boolean][] = [];
  const q = createQueue({
    store, send, isFinal: (e) => e instanceof Error && e.message === 'SIGN_IN', cannotSend: (e) => e instanceof Error && e.message === 'TOO_BIG', onChange: () => {},
    onSent: (w, saved) => { sent.push([w.photo_id, saved]); }, later: (fn, ms) => { planned.push({ fn, ms }); },
  });
  return { q, planned, sent };
}

test('code bug hunt N2: a photo too big to send is not tried again, not counted as sent, and the others go on', async () => {
  const store = memory();
  const tried: string[] = [];
  const { q, planned, sent } = queueWith(store, async (w) => { tried.push(w.photo_id); if (w.photo_id === 'p1') throw new Error('TOO_BIG'); return true; });
  await q.add(photo(1));
  await q.add(photo(2));
  await settle();
  assert.deepEqual(sent, [['p2', true]]);
  assert.equal(planned.length, 0, 'no retry planned for it');
  q.kick();
  await settle();
  assert.deepEqual(tried, ['p1', 'p2']);
  assert.equal(q.list().find((w) => w.photo_id === 'p1')!.tries, 0, 'deleting it needs no call to the script');
  assert.equal((q.errorOf('p1') as Error).message, 'TOO_BIG');
});

test('1.5 a photo is kept on the device before it is sent, and dropped only once the script has it', async () => {
  const store = memory();
  let answer: (v: boolean) => void = () => {};
  const seen: boolean[] = [];
  const { q, sent } = queueWith(store, (w) => new Promise((done) => { seen.push(store.kept.has(w.photo_id)); answer = done; }));
  await q.add(photo(1));
  await settle();
  assert.deepEqual(seen, [true]);
  assert.equal(store.kept.size, 1);
  answer(true);
  await settle();
  assert.equal(store.kept.size, 0);
  assert.deepEqual(sent, [['p1', true]]);
});

test('1.6 a failed photo stays and is tried again, less and less often', async () => {
  const store = memory();
  let down = true;
  const { q, planned } = queueWith(store, async () => { if (down) throw new Error('NETWORK'); return true; });
  await q.add(photo(1));
  await settle();
  assert.equal(store.kept.size, 1);
  assert.ok(q.errorOf('p1'));
  planned[0].fn();
  await settle();
  assert.equal(planned.length, 2);
  assert.ok(planned[1].ms > planned[0].ms);
  down = false;
  planned[1].fn();
  await settle();
  assert.equal(store.kept.size, 0);
  assert.equal(q.errorOf('p1'), undefined);
});

test('1.6 a photo left from an earlier visit is sent on the next one', async () => {
  const store = memory();
  store.kept.set('p1', { ...photo(1), tries: 2 });
  const { q, sent } = queueWith(store, async () => true);
  await q.start();
  q.kick();
  await settle();
  assert.deepEqual(sent, [['p1', true]]);
});

test('1.6 signed out: sending stops, nothing is lost, and it goes on after signing in', async () => {
  const store = memory();
  let out = true;
  let calls = 0;
  const { q, planned } = queueWith(store, async () => { calls++; if (out) throw new Error('SIGN_IN'); return true; });
  await q.add(photo(1));
  await q.add(photo(2));
  await settle();
  assert.equal(planned.length, 0);
  assert.equal(store.kept.size, 2);
  out = false;
  const before = calls;
  q.kick();
  await settle();
  assert.equal(calls, before + 2);
  assert.equal(store.kept.size, 0);
});

test('1.11 holding a receipt waits for its photo on the way and sends no more of it', async () => {
  const store = memory();
  let answer: (v: boolean) => void = () => {};
  const started: string[] = [];
  const { q } = queueWith(store, (w) => new Promise((done) => { started.push(w.photo_id); answer = done; }));
  await q.add(photo(1));
  await q.add(photo(2));
  let held = false;
  const holding = q.hold('r').then(() => { held = true; });
  await settle();
  assert.equal(held, false);
  answer(true);
  await holding;
  await settle();
  assert.deepEqual(started, ['p1']);
  await q.remove('p2');
  q.release('r');
  await settle();
  assert.deepEqual(started, ['p1']);
  assert.equal(store.kept.size, 0);
});

test('gate L12: a retake replaces only the unclear photo, the last one read; the other parts stay', () => {
  const p = (id: string, order: number, state = 'kept') => ({ photo_id: id, order, state });
  assert.equal(photoToRetake([p('a', 1)], 20)?.photo_id, 'a');
  assert.equal(photoToRetake([p('c', 3), p('a', 1), p('b', 2)], 20)?.photo_id, 'c');
  assert.equal(photoToRetake([p('a', 1), p('b', 2), p('c', 3, 'elsewhere')], 20)?.photo_id, 'b');
  assert.equal(photoToRetake([p('a', 1), p('b', 2), p('c', 3)], 2)?.photo_id, 'b'); // only the first 2 were read
  assert.equal(photoToRetake([p('a', 1, 'elsewhere')], 20), null);
});

test('gate L19: a date put right from a faint print starts the form on the phone that read it, marked; elsewhere the day added', () => {
  const at = new Date(2026, 10, 30, 21, 15).toISOString();
  const r: Receipt = { ...READ, date: '', added_at: at, reading: 'phone-partly' };
  const mended = { date: '2026-11-20', at: 'u2' };
  const d = withMendedDate(draftOf(r, []), r, mended);
  assert.deepEqual([d.date, d.date_check], ['2026-11-20', '2026-11-20']);
  // without it (another device), or for another reading, or once saved: the day added, marked as before
  assert.equal(withMendedDate(draftOf(r, []), r, undefined).date, '2026-11-30');
  assert.equal(withMendedDate(draftOf(r, []), r, { ...mended, at: 'u1' }).date, '2026-11-30');
  assert.equal(withMendedDate(draftOf({ ...r, checked_at: 'x' }, []), { ...r, checked_at: 'x' }, mended).date, '');
  // the mark goes with the box: typing another date drops it
  const old = newDraft(ID, 'photo', '');
  const typed = { ...structuredClone(old), date: '2026-11-21' };
  fillFromReading(typed, old, d);
  assert.deepEqual([typed.date, typed.date_check], ['2026-11-21', undefined]);
  const blank = structuredClone(old);
  fillFromReading(blank, old, d);
  assert.deepEqual([blank.date, blank.date_check], ['2026-11-20', '2026-11-20']);
});
