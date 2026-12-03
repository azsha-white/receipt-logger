// Learn from corrections: what a person fixes in a reading fills in the next reading of that store, marked Learned.
// The real apps-script files over in-memory Google services (dev/fake-google.ts); nothing is sent to Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOOD_READING, makeGoogle, type FakeGoogle } from '../dev/fake-google.ts';
import {
  applyLearned, learnedChanges, learnKey, storeKey, MAX_LEARNED, newUlid, type LearnedRule, type LearnItem, type Receipt,
} from '../src/shared/receipts.js';
import { draftOf, dropMark, fillFromReading, learnedCount, readBefore, readDraft, sameTyping, storeChanged, toSave, useRead } from '../src/draft.ts';
import type { SavedItem } from '../src/client.ts';

const PASS = 'teapot lantern otter quilt';
const id = () => newUlid(Date.now(), Math.random);
const CATS = ['Groceries', 'Household', 'Dining', 'Other'];

type G = FakeGoogle & { session: string };
function ready(): G {
  const g = makeGoogle();
  Object.assign(g.ctx, { HASH_ROUNDS_MIN: 20, HASH_ROUNDS_MAX: 20 });
  g.gas.setup();
  assert.equal(g.gas.setPasscode_(PASS), '');
  return { ...g, session: g.call('', 'sign_in', { passcode: PASS, nonce: 'ab'.repeat(32) }).data.session };
}
type ReadLine = [description: string, cents: number, category?: string];
/** A photo, read on the phone: a reading that waits for a person, as the page gets it. */
function readOne(g: G, store: string, lines: ReadLine[]): { receipt: Receipt; items: SavedItem[] } {
  const receipt_id = id();
  assert.equal(g.call(g.session, 'photo.add', { receipt_id, photo_id: id(), order: 1, mime: 'image/jpeg', base64: Buffer.from('pic').toString('base64') }).ok, true);
  const total = lines.reduce((n, l) => n + l[1], 0);
  const reading = { store, date: '2026-11-19', tax_cents: null, tip_cents: null, total_cents: total,
    items: lines.map(([description, amount_cents, category_guess = 'Groceries']) => ({ description, qty: null, amount_cents, category_guess, unsure: false })) };
  const r = g.call(g.session, 'reading.put', { receipt_id, revision: '', reading, photos_read: 1 });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.data;
}
/** Save the form as a person leaves it: names, categories and the store as given, who paid picked. */
function saveForm(g: G, r: Receipt, d: ReturnType<typeof draftOf>, over: Record<string, unknown> = {}) {
  d.rest.paid_by = 'Sarah';
  d.rest.for = 'Sarah';
  const body = toSave(d);
  const res = g.call(g.session, 'receipt.save', { ...body, receipt: { ...body.receipt, ...over }, based_on: r.revision, revision: id() });
  assert.equal(res.ok, true, JSON.stringify(res));
  return res.data as { receipt: Receipt; items: SavedItem[]; learned?: LearnedRule[] };
}
const learnedRows = (g: FakeGoogle) => g.tab('Learned').grid.slice(1).filter((r) => r.some((v) => v !== ''))
  .map((r) => [r[0], r[1], r[2], r[3], r[4], r[5]]);
const rules = (g: G): LearnedRule[] => g.call(g.session, 'list').data.learned;

test('learnKey: the same store or item however the receipt prints the number', () => {
  assert.equal(learnKey('WM SUPERCENTER #1234'), 'wm supercenter');
  assert.equal(learnKey('wm  supercenter # 98'), 'wm supercenter');
  assert.equal(learnKey('GV 2% MLK'), 'gv 2 mlk');
  assert.equal(learnKey('Café Été'), 'café été');
  assert.equal(learnKey(null), '');
});

test('gate L18: a number that is part of a store name stays; only a branch number goes', () => {
  // Branch numbers: "#12", after STORE or NO, or 4 digits and more.
  assert.equal(learnKey('WALMART STORE 1234'), 'walmart');
  assert.equal(learnKey('WALMART STORE 12'), 'walmart');
  assert.equal(learnKey('SAFEWAY NO. 0457'), 'safeway');
  assert.equal(learnKey('SHELL OIL 57410'), 'shell oil');
  // Part of the name: kept, so different stores stay apart.
  assert.equal(learnKey('99 RANCH MARKET'), '99 ranch market');
  assert.notEqual(learnKey('99 RANCH MARKET'), learnKey('RANCH MARKET'));
  assert.equal(learnKey('7-ELEVEN #3321'), '7 eleven');
  assert.equal(learnKey('76'), '76');
  assert.equal(learnKey('STORE 24'), 'store 24');
  assert.notEqual(learnKey('STORE 24'), learnKey('STORE 7'));
  assert.equal(learnKey('1234 5678'), '1234 5678');
  // "76" is learned, and only for "76".
  const ops = learnedChanges({ store: '76', items: [] }, { store: '76 Gas', items: [] }, []);
  assert.deepEqual(ops.map((o) => [o.op, o.read, o.use]), [['add', '76', '76 Gas']]);
  const rules: LearnedRule[] = [{ kind: 'store', store: '', read: 'STORE 24', use: 'Corner Shop' }];
  assert.equal(applyLearned('STORE 24', [], rules).store?.use, 'Corner Shop');
  assert.equal(applyLearned('STORE 7', [], rules).store, undefined);
  assert.equal(applyLearned('RANCH MARKET', [], [{ kind: 'store', store: '', read: '99 RANCH MARKET', use: '99 Ranch' }]).store, undefined);
});

test('practice M1: "Pebble Mart 12" taught, "Pebble Mart 98" filled: the phone reader drops the "#" of a branch number', () => {
  assert.equal(storeKey('Pebble Mart 12'), 'pebble mart');
  assert.equal(storeKey('Pebble Mart 98'), 'pebble mart');
  assert.equal(storeKey('PEBBLE MART #12'), 'pebble mart');
  // A number that is the name, or the start of it, stays.
  assert.equal(storeKey('76'), '76');
  assert.equal(storeKey('STORE 24'), 'store 24');
  assert.notEqual(storeKey('STORE 24'), storeKey('STORE 7'));
  assert.equal(storeKey('99 RANCH MARKET'), '99 ranch market');
  // Item names keep their numbers: a 12 pack is not a 24 pack.
  assert.equal(learnKey('COKE 12'), 'coke 12');
  // r1 as the phone read it, fixed and saved.
  const ops = learnedChanges(
    { store: 'Pebble Mart 12', items: [{ item_id: 'a', description: 'EGGS LG', category: 'Groceries' }] },
    { store: 'Pebble Mart', items: [{ item_id: 'a', description: 'Eggs', category: 'Household' }] }, []);
  const rules: LearnedRule[] = ops.map((o) => ({ kind: o.kind, store: o.store, read: o.read, use: o.use }));
  // r2 as the phone read it.
  const fill = applyLearned('Pebble Mart 98', [{ item_id: 'b', description: 'EGGS LG', category: 'Groceries' }], rules);
  assert.deepEqual(fill.store, { read: 'Pebble Mart 98', use: 'Pebble Mart' });
  assert.deepEqual(fill.items.b, { name: { read: 'EGGS LG', use: 'Eggs' }, category: { read: 'Groceries', use: 'Household' } });
});

test('gate L17: the store changed on the form (Zara to H&M): item fills of Zara go back to what was read and teach H&M nothing', () => {
  const g = ready();
  // Earlier: a reading of WESTFIELD MALL was fixed to Zara, with an item name and its category.
  const a = readOne(g, 'WESTFIELD MALL', [['TSHIRT BASIC', 1299], ['SOCKS', 499]]);
  const da = readDraft(a.receipt, a.items, rules(g), CATS);
  da.store = 'Zara';
  da.items[0]!.description = 'Kids T-shirt';
  da.items[0]!.category = 'Other';
  saveForm(g, a.receipt, da);
  assert.equal(learnedRows(g).length, 3);
  // Now a receipt from H&M in the same mall: the page fills Zara and Zara's item fixes.
  const b = readOne(g, 'WESTFIELD MALL', [['TSHIRT BASIC', 999], ['SOCKS', 499]]);
  const read = b.items;
  const db = readDraft(b.receipt, read, rules(g), CATS);
  assert.deepEqual([db.store, db.items[0]!.description, db.items[0]!.category], ['Zara', 'Kids T-shirt', 'Other']);
  // The person types H&M: the Zara fills go back to what was read, unmarked.
  db.store = 'H&M';
  dropMark(db, 'store');
  assert.equal(storeChanged(db, read, rules(g), CATS), true);
  assert.deepEqual([db.items[0]!.description, db.items[0]!.category, db.learned], ['TSHIRT BASIC', 'Groceries', undefined]);
  assert.equal(learnedCount(db), 0);
  saveForm(g, b.receipt, db);
  const rows = learnedRows(g);
  assert.ok(!rows.some((r) => r[1] === 'H&M'), 'nothing learned for H&M: ' + JSON.stringify(rows));
  assert.deepEqual(rows.find((r) => r[0] === 'store'), ['store', '', 'WESTFIELD MALL', 'H&M', 0, 1]);

  // A page from before the fix saves the Zara fills under H&M: the script still teaches H&M nothing from them.
  const c = readOne(g, 'WESTFIELD MALL', [['TSHIRT BASIC', 999]]);
  const dc = readDraft(c.receipt, c.items, rules(g), CATS);
  dc.store = 'Zara';
  dropMark(dc, 'store');
  storeChanged(dc, c.items, rules(g), CATS);
  assert.equal(dc.items[0]!.description, 'Kids T-shirt', 'typing Zara fills in Zara\'s fix');
  saveForm(g, c.receipt, dc); // the store rule back to Zara, Zara's item rule kept
  const e = readOne(g, 'WESTFIELD MALL', [['TSHIRT BASIC', 999]]);
  const de = readDraft(e.receipt, e.items, rules(g), CATS);
  assert.equal(de.items[0]!.description, 'Kids T-shirt');
  de.store = 'H&M'; // no storeChanged: the old page
  saveForm(g, e.receipt, de);
  assert.ok(!learnedRows(g).some((r) => r[1] === 'H&M'), 'a fill from Zara is not a fix at H&M');
  // A fix the person makes at H&M is learned.
  const f = readOne(g, 'WESTFIELD MALL', [['TSHIRT BASIC', 999]]);
  const df = readDraft(f.receipt, f.items, rules(g), CATS);
  df.store = 'H&M';
  dropMark(df, 'store');
  storeChanged(df, f.items, rules(g), CATS);
  df.items[0]!.description = 'Basic tee';
  saveForm(g, f.receipt, df);
  assert.ok(learnedRows(g).some((r) => r[0] === 'item' && r[1] === 'H&M' && r[3] === 'Basic tee'));
  // Typing a store that has rules fills in its own fixes, marked, into items nobody typed in.
  const h = readOne(g, 'WESTFIELD MALL', [['TSHIRT BASIC', 999], ['SOCKS', 499]]);
  const dh = readDraft(h.receipt, h.items, rules(g), CATS);
  assert.deepEqual([dh.store, dh.items[0]!.description], ['H&M', 'Basic tee']);
  dh.items[1]!.description = 'Wool socks'; // typed: stays
  dh.store = 'Zara';
  dropMark(dh, 'store');
  assert.equal(storeChanged(dh, h.items, rules(g), CATS), true);
  assert.deepEqual([dh.items[0]!.description, dh.items[0]!.category, readBefore(dh, 'name', dh.items[0]), dh.items[1]!.description, dh.learned?.at],
    ['Kids T-shirt', 'Other', 'TSHIRT BASIC', 'Wool socks', 'Zara']);
  // Half typed: no store has rules, every fill goes back to what was read.
  dh.store = 'Zar';
  storeChanged(dh, h.items, rules(g), CATS);
  assert.deepEqual([dh.items[0]!.description, dh.items[0]!.category, dh.items[1]!.description, dh.learned], ['TSHIRT BASIC', 'Groceries', 'Wool socks', undefined]);  assert.equal(learnKey(null), '');
});

test('learn: a fixed store, item name and category fill in the next reading of that store, marked; another store is not touched', () => {
  const g = ready();
  const first = readOne(g, 'WM SUPERCENTER #12', [['GV 2% MLK', 348], ['BANANAS', 129]]);
  const d = readDraft(first.receipt, first.items, rules(g), CATS);
  assert.equal(d.learned, undefined, 'nothing learned yet');
  d.store = 'Walmart';
  d.items[0]!.description = 'Milk 2%';
  d.items[0]!.category = 'Household';
  const saved = saveForm(g, first.receipt, d);
  assert.deepEqual(learnedRows(g), [
    ['store', '', 'WM SUPERCENTER #12', 'Walmart', 0, 0],
    ['item', 'Walmart', 'GV 2% MLK', 'Milk 2%', 0, 0],
    ['category', 'Walmart', 'Milk 2%', 'Household', 0, 0],
  ]);
  assert.equal(saved.learned?.length, 3, 'the save answer carries the rules, so this phone has them at once');
  assert.deepEqual(rules(g), saved.learned, 'and the other phone gets them with the list');

  const next = readOne(g, 'WM SUPERCENTER #98', [['GV 2% MLK', 348], ['EGGS', 399]]);
  const n = readDraft(next.receipt, next.items, rules(g), CATS);
  assert.equal(n.store, 'Walmart');
  assert.equal(readBefore(n, 'store'), 'WM SUPERCENTER #98');
  assert.deepEqual(n.items.map((i) => [i.description, i.category, readBefore(n, 'name', i), readBefore(n, 'category', i)]),
    [['Milk 2%', 'Household', 'GV 2% MLK', 'Groceries'], ['EGGS', 'Groceries', undefined, undefined]]);
  assert.equal(learnedCount(n), 3);
  // Amounts, the date, whose it is and who paid come only from the reading.
  assert.deepEqual([n.total, n.date, n.items[0]!.amount, n.rest.paid_by, n.rest.for], ['7.47', '2026-11-19', '3.48', '', '']);

  const elsewhere = readOne(g, 'TARGET', [['GV 2% MLK', 348]]);
  const e = readDraft(elsewhere.receipt, elsewhere.items, rules(g), CATS);
  assert.deepEqual([e.store, e.items[0]!.description, e.items[0]!.category, e.learned], ['TARGET', 'GV 2% MLK', 'Groceries', undefined]);
  // A saved receipt opens as it was saved.
  const again = readDraft(saved.receipt, saved.items, rules(g), CATS);
  assert.equal(again.learned, undefined);
});

test('learn: kept adds Kept, a new fix replaces the rule and adds Changed, "Use what was read" then Save forgets it', () => {
  const g = ready();
  const a = readOne(g, 'WM SUPERCENTER #12', [['GV 2% MLK', 348]]);
  const da = readDraft(a.receipt, a.items, rules(g), CATS);
  da.store = 'Walmart';
  da.items[0]!.description = 'Milk 2%';
  saveForm(g, a.receipt, da);

  const b = readOne(g, 'WM SUPERCENTER #13', [['GV 2% MLK', 348]]);
  saveForm(g, b.receipt, readDraft(b.receipt, b.items, rules(g), CATS));
  assert.deepEqual(learnedRows(g), [['store', '', 'WM SUPERCENTER #12', 'Walmart', 1, 0], ['item', 'Walmart', 'GV 2% MLK', 'Milk 2%', 1, 0]]);

  const c = readOne(g, 'WM SUPERCENTER #14', [['GV 2% MLK', 348]]);
  const dc = readDraft(c.receipt, c.items, rules(g), CATS);
  useRead(dc, 'store');
  assert.deepEqual([dc.store, readBefore(dc, 'store')], ['WM SUPERCENTER #14', undefined]);
  dc.items[0]!.description = 'Milk';
  dropMark(dc, 'name', dc.items[0]);
  // Saved under the store as read: the store rule goes; the item fix is of that store.
  saveForm(g, c.receipt, dc);
  assert.deepEqual(learnedRows(g), [['item', 'Walmart', 'GV 2% MLK', 'Milk 2%', 1, 0], ['item', 'WM SUPERCENTER #14', 'GV 2% MLK', 'Milk', 0, 0]]);

  const e = readOne(g, 'Walmart', [['GV 2% MLK', 348]]);
  const de = readDraft(e.receipt, e.items, rules(g), CATS);
  assert.equal(de.items[0]!.description, 'Milk 2%');
  de.items[0]!.description = 'Milk 2% gallon';
  saveForm(g, e.receipt, de);
  assert.deepEqual(learnedRows(g)[0], ['item', 'Walmart', 'GV 2% MLK', 'Milk 2% gallon', 1, 1]);
  const f = readOne(g, 'Walmart', [['GV 2% MLK', 348]]);
  const df = readDraft(f.receipt, f.items, rules(g), CATS);
  useRead(df, 'name', df.items[0]);
  assert.equal(df.items[0]!.description, 'GV 2% MLK');
  saveForm(g, f.receipt, df);
  assert.deepEqual(learnedRows(g), [['item', 'WM SUPERCENTER #14', 'GV 2% MLK', 'Milk', 0, 0]]);
});

test('learn: a reading by Claude in the script teaches the same way', () => {
  const g = ready();
  assert.equal(g.gas.setReaderKey_('a-made-up-reader-key-0123456789'), '');
  const receipt_id = id();
  assert.equal(g.call(g.session, 'photo.add', { receipt_id, photo_id: id(), order: 1, mime: 'image/jpeg', base64: Buffer.from('pic').toString('base64') }).ok, true);
  const r = g.call(g.session, 'read', { receipt_id });
  assert.equal(r.data.receipt.reading, 'ok');
  assert.equal(g.reader.requests.length, 1);
  assert.ok(!JSON.stringify(g.reader.requests).includes('Learned'), 'no rule is sent to Claude');
  const d = readDraft(r.data.receipt, r.data.items, rules(g), CATS);
  d.store = 'Corner Market Downtown';
  saveForm(g, r.data.receipt, d);
  assert.deepEqual(learnedRows(g), [['store', '', GOOD_READING.store, 'Corner Market Downtown', 0, 0]]);
});

test('learn never: amounts, dates, who paid, split, added or deleted items, empty or long text, a typed receipt, a later edit', () => {
  const g = ready();
  const a = readOne(g, 'Corner Market', [['APPLES', 300], ['PEARS', 200], ['PLUMS', 100]]);
  const d = readDraft(a.receipt, a.items, rules(g), CATS);
  d.total = '9.99';
  d.date = '2026-11-20';
  d.items[0]!.amount = '4.00';
  d.items[1]!.gone = true; // deleted
  d.items[2]!.description = ''; // emptied
  d.items.push({ ...d.items[0]!, item_id: '', description: 'ADDED', amount: '1.00' });
  saveForm(g, a.receipt, d, { split_how: 'even' });
  assert.deepEqual(learnedRows(g), []);

  const b = readOne(g, 'Corner Market', [['APPLES', 300]]);
  const db = readDraft(b.receipt, b.items, rules(g), CATS);
  db.items[0]!.description = 'x'.repeat(81);
  db.store = 'y'.repeat(81);
  const saved = saveForm(g, b.receipt, db);
  assert.deepEqual(learnedRows(g), []);
  // A later edit of a saved receipt teaches nothing.
  const later = draftOf(saved.receipt, saved.items);
  later.store = 'Corner Market Downtown';
  later.items[0]!.description = 'Apples';
  saveForm(g, saved.receipt, later);
  assert.deepEqual(learnedRows(g), []);
  // Typed in by hand: nothing was read, nothing is learned.
  const typed = g.call(g.session, 'receipt.save', { receipt: { receipt_id: id(), date: '2026-11-19', store: 'Shop', total_cents: 100, extra_cents: null, for: 'Sarah', paid_by: 'Sarah', split_how: '', michael_cents: null, source: 'typed' },
    items: [{ item_id: '', line: 1, description: 'Thing', qty: null, amount_cents: 100, category: 'Groceries', for: 'Both', unsure: false }], based_on: '', revision: id() });
  assert.equal(typed.ok, true);
  assert.deepEqual(learnedRows(g), []);
  // What is in the Learned tab: names only. No amount, date, person or card number.
  assert.deepEqual(g.tab('Learned').grid[0], ['Kind', 'Store', 'Read as', 'Use', 'Kept', 'Changed', 'Updated']);
});

test('learn: at most 1000 rules, the oldest go; the newest of two same rules wins', () => {
  const g = ready();
  const grid = g.tab('Learned').grid;
  g.tab('Learned').setMaxRows(MAX_LEARNED + 1); // the Sheet grew as the rules came
  for (let i = 0; i < MAX_LEARNED; i++) grid.push(['item', 'Walmart', 'OLD ' + String(i).replace(/\d/g, (c) => 'abcdefghij'[+c]!), 'Old', 0, 0, '2026-01-01T00:00:' + String(i % 60).padStart(2, '0') + '.' + String(i).padStart(3, '0') + 'Z']);
  grid[1]![6] = '2025-01-01T00:00:00.000Z';
  const oldest = grid[1]![2];
  const a = readOne(g, 'WM SUPERCENTER #12', [['MLK', 100]]);
  const d = readDraft(a.receipt, a.items, rules(g), CATS);
  d.store = 'Walmart';
  saveForm(g, a.receipt, d);
  const rows = learnedRows(g);
  assert.equal(rows.length, MAX_LEARNED);
  assert.ok(!rows.some((r) => r[2] === oldest), 'the oldest went');
  assert.ok(rows.some((r) => r[0] === 'store' && r[3] === 'Walmart'), 'the new one stays');
  // Two rows for the same thing after a hand edit: the newer Updated wins on the phone.
  const two: LearnedRule[] = [{ kind: 'store', store: '', read: 'ACME #1', use: 'Acme' }, { kind: 'store', store: '', read: 'acme', use: 'Acme Market' }];
  assert.equal(applyLearned('ACME #7', [], two).store?.use, 'Acme Market');
});

test('learn: a Sheet set up before the Learned tab works without it; setup adds it and keeps every row', () => {
  const g = ready();
  g.ss.deleteSheet(g.tab('Learned'));
  const list = g.call(g.session, 'list');
  assert.equal(list.ok, true);
  assert.deepEqual(list.data.learned, []);
  const a = readOne(g, 'WM SUPERCENTER #12', [['GV 2% MLK', 348]]);
  const d = readDraft(a.receipt, a.items, [], CATS);
  d.store = 'Walmart';
  const saved = saveForm(g, a.receipt, d);
  assert.equal(saved.learned, undefined, 'saved, nothing learned');
  const receipts = JSON.stringify(g.tab('Receipts').grid);
  const log = g.gas.setup();
  assert.match(log, /Learned: tab made/);
  assert.equal(JSON.stringify(g.tab('Receipts').grid), receipts);
  assert.deepEqual(g.tab('Learned').grid, [['Kind', 'Store', 'Read as', 'Use', 'Kept', 'Changed', 'Updated']]);
  // Learning from now on; setup again keeps the learned rows.
  const b = readOne(g, 'WM SUPERCENTER #12', [['GV 2% MLK', 348]]);
  const db = readDraft(b.receipt, b.items, rules(g), CATS);
  db.store = 'Walmart';
  saveForm(g, b.receipt, db);
  assert.equal(learnedRows(g).length, 1);
  const before = JSON.stringify(g.sheets.map((s) => [s.name, s.grid]));
  assert.match(g.gas.setup(), /Nothing changed/);
  assert.equal(JSON.stringify(g.sheets.map((s) => [s.name, s.grid])), before);
  // A renamed Learned header: saving still works, nothing is learned or sent.
  g.tab('Learned').grid[0]![2] = 'Renamed';
  const c = readOne(g, 'OTHER', [['X', 1]]);
  const dc = readDraft(c.receipt, c.items, [], CATS);
  dc.store = 'Other Shop';
  saveForm(g, c.receipt, dc);
  assert.deepEqual(rules(g), []);
});

test('the form: a reading arriving fills the learned marks only into boxes nobody typed in; typing or "Use what was read" drops a mark', () => {
  const g = ready();
  const a = readOne(g, 'WM SUPERCENTER #12', [['GV 2% MLK', 348]]);
  const da = readDraft(a.receipt, a.items, [], CATS);
  da.store = 'Walmart';
  da.items[0]!.description = 'Milk 2%';
  saveForm(g, a.receipt, da);
  const b = readOne(g, 'WM SUPERCENTER #98', [['GV 2% MLK', 348]]);
  const read = readDraft(b.receipt, b.items, rules(g), CATS);
  // Someone typed a store before the reading came: it stays theirs, unmarked; the items take the reading and marks.
  const old = readDraft({ ...b.receipt, reading: '', store: '' }, [], [], CATS);
  const typing = structuredClone(old);
  typing.store = 'My store';
  fillFromReading(typing, old, read);
  assert.deepEqual([typing.store, readBefore(typing, 'store'), typing.items[0]!.description, readBefore(typing, 'name', typing.items[0])], ['My store', undefined, 'Milk 2%', 'GV 2% MLK']);
  // The marks are not typing: an untouched form is still the untouched form.
  assert.equal(sameTyping(read, readDraft(b.receipt, b.items, rules(g), CATS)), true);
  const copy = structuredClone(read);
  delete copy.learned;
  assert.equal(sameTyping(read, copy), true);
  dropMark(read, 'store');
  dropMark(read, 'name', read.items[0]);
  assert.equal(read.learned, undefined);
  assert.equal(learnedCount(read), 0);
});

// ---- does it help: receipts in date order, each fixed by hand where it is wrong, counting the boxes that needed a fix

type Visit = { store: string; shop: string; lines: [read: string, name: string, readCat: string, cat: string][] };
/** Boxes (store, item names, categories) a person had to fix, with and without learning. */
function replay(visits: Visit[]): { without: number; with: number; repeatFixes: number } {
  let rulesNow: LearnedRule[] = [];
  let without = 0;
  let withL = 0;
  let repeatFixes = 0;
  const fixed = new Set<string>();
  visits.forEach((v) => {
    const items: LearnItem[] = v.lines.map(([read, , readCat], i) => ({ item_id: 'i' + i, description: read, category: readCat }));
    const fill = applyLearned(v.store, items, rulesNow);
    const store = fill.store?.use ?? v.store;
    const boxes: [string, string, string][] = [['store|' + learnKey(v.store), v.store, v.shop], ['', store, v.shop]];
    without += Number(v.store !== v.shop);
    if (store !== v.shop) { withL++; if (fixed.has(boxes[0]![0])) repeatFixes++; }
    fixed.add(boxes[0]![0]);
    v.lines.forEach(([read, name, readCat, cat], i) => {
      const f = fill.items['i' + i];
      const nameNow = f?.name?.use ?? read;
      const catNow = f?.category?.use ?? readCat;
      without += Number(read !== name) + Number(readCat !== cat);
      for (const [key, now, want] of [['item|' + v.shop + '|' + learnKey(read), nameNow, name], ['cat|' + v.shop + '|' + learnKey(name), catNow, cat]] as const) {
        if (now !== want) { withL++; if (fixed.has(key)) repeatFixes++; }
        fixed.add(key);
      }
    });
    const ops = learnedChanges({ store: v.store, items }, { store: v.shop, items: v.lines.map(([, name, , cat], i) => ({ item_id: 'i' + i, description: name, category: cat })) }, rulesNow);
    for (const op of ops) {
      const same = (r: LearnedRule) => r.kind === op.kind && learnKey(r.store) === learnKey(op.store) && learnKey(r.read) === learnKey(op.read);
      rulesNow = rulesNow.filter((r) => !same(r));
      if (op.op !== 'delete') rulesNow.push({ kind: op.kind, store: op.store, read: op.read, use: op.use });
    }
  });
  return { without, with: withL, repeatFixes };
}

test('replay: twelve corrected receipts in date order, three stores visited again: fewer fixes, none twice for the same box', () => {
  const W = 'WM SUPERCENTER #', T = 'TRADER JOES #';
  const visits: Visit[] = [
    { store: W + '12', shop: 'Walmart', lines: [['GV 2% MLK', 'Milk 2%', 'Groceries', 'Groceries'], ['BNTY PPR TWL', 'Paper towels', 'Groceries', 'Household']] },
    { store: T + '552', shop: "Trader Joe's", lines: [['ORG BANANAS', 'Bananas', 'Groceries', 'Groceries'], ['DARK CHOC BAR', 'Dark chocolate', 'Groceries', 'Groceries']] },
    { store: 'SHELL OIL 5741', shop: 'Shell', lines: [['UNLEADED', 'Gas', 'Groceries', 'Transport']] },
    { store: W + '98', shop: 'Walmart', lines: [['GV 2% MLK', 'Milk 2%', 'Groceries', 'Groceries'], ['GV EGGS 12CT', 'Eggs', 'Groceries', 'Groceries']] },
    { store: 'Corner Cafe', shop: 'Corner Cafe', lines: [['LATTE', 'LATTE', 'Dining', 'Dining']] },
    { store: T + '552', shop: "Trader Joe's", lines: [['ORG BANANAS', 'Bananas', 'Groceries', 'Groceries'], ['MANDARINS', 'Mandarins', 'Groceries', 'Groceries']] },
    { store: 'SHELL OIL 5741', shop: 'Shell', lines: [['UNLEADED', 'Gas', 'Groceries', 'Transport']] },
    { store: W + '12', shop: 'Walmart', lines: [['BNTY PPR TWL', 'Paper towels', 'Groceries', 'Household'], ['GV EGGS 12CT', 'Eggs', 'Groceries', 'Groceries']] },
    { store: 'CVS/pharmacy #1023', shop: 'CVS', lines: [['ADVIL 24CT', 'Advil', 'Groceries', 'Health']] },
    { store: T + '101', shop: "Trader Joe's", lines: [['DARK CHOC BAR', 'Dark chocolate', 'Groceries', 'Groceries']] },
    { store: 'CVS/pharmacy #1023', shop: 'CVS', lines: [['ADVIL 24CT', 'Advil', 'Groceries', 'Health'], ['KLEENEX', 'Tissues', 'Groceries', 'Household']] },
    { store: W + '7', shop: 'Walmart', lines: [['GV 2% MLK', 'Milk 2%', 'Groceries', 'Groceries'], ['BNTY PPR TWL', 'Paper towels', 'Groceries', 'Household']] },
  ];
  const r = replay(visits);
  assert.ok(r.with < r.without, JSON.stringify(r));
  assert.equal(r.repeatFixes, 0, 'a box fixed once is never fixed again at that store');
  assert.deepEqual(r, { without: 37, with: 17, repeatFixes: 0 });
});
