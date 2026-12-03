// Slice 2 on the script's side: reading photos, and the money rules. Check numbers are those of the plan.
// The reader is dev/fake-google.ts; nothing is sent to Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GOOD_READING, makeGoogle, MISMATCH_READING, PARTLY_READING, readerSays, type FakeGoogle, type ReadReply, type ReadRequest,
} from '../dev/fake-google.ts';
import {
  addsUp, betterReading, categoryTotals, cleanReading, difference, findDuplicate, newUlid, readingAddsUp,
  settle, splitOff, statusOf, suggestedFix, type Item, type Reading, type Receipt, type ReceiptInput,
} from '../src/shared/receipts.js';

const PASS = 'teapot lantern otter quilt';
const KEY = 'a-made-up-reader-key-0123456789';
const id = () => newUlid(Date.now(), Math.random);

function ready(key = KEY): FakeGoogle & { session: string; at: (header: string) => unknown[] } {
  const g = makeGoogle();
  Object.assign(g.ctx, { HASH_ROUNDS_MIN: 20, HASH_ROUNDS_MAX: 20 });
  g.clock.offset = Date.parse('2026-12-01T17:00:00Z') - Date.now();
  g.gas.setup();
  g.gas.setPasscode_(PASS);
  assert.equal(g.gas.setReaderKey_(key), '');
  const session = g.call('', 'sign_in', { passcode: PASS, nonce: 'ab'.repeat(32) }).data.session;
  const at = (header: string) => {
    const grid = g.tab('Receipts').grid;
    const c = (grid[0] as string[]).indexOf(header);
    return grid.slice(1).map((r) => r[c] ?? '');
  };
  return { ...g, session, at };
}
function add(g: FakeGoogle & { session: string }, receipt_id: string, text = 'picture', order = 1, mime = 'image/jpeg') {
  const r = g.call(g.session, 'photo.add', { receipt_id, photo_id: id(), order, mime, base64: Buffer.from(text).toString('base64') });
  assert.equal(r.ok, true, JSON.stringify(r));
}
const read = (g: FakeGoogle & { session: string }, receipt_id: string) => g.call(g.session, 'read', { receipt_id });
const pictures = (b: ReadRequest) => b.messages[0]!.content.filter((c) => c.type === 'image').map((c) => Buffer.from(c.source!.data, 'base64').toString());
const promptOf = (b: ReadRequest) => b.messages[0]!.content.find((c) => c.type === 'text')!.text!;
const input = (receipt_id: string, over: Partial<ReceiptInput> = {}): ReceiptInput => ({
  receipt_id, date: '2026-11-19', store: 'Corner Market', total_cents: 4886, extra_cents: 265, for: 'Split', paid_by: 'Sarah', split_how: 'even', michael_cents: null, source: 'photo', ...over,
});

test('2.1 a good reading: one Haiku call, the draft is filled in and waits for a person', () => {
  const g = ready();
  const r = id();
  add(g, r);
  const before = g.log.length;
  const a = read(g, r);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(g.reader.requests.length, 1);
  const { headers, body } = g.reader.requests[0]!;
  assert.equal(headers['x-api-key'], KEY);
  assert.equal(headers['anthropic-version'], '2026-10-21');
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.equal(body.max_tokens, 8192);
  assert.equal(body.output_config.effort, 'low');
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'output_config']);
  assert.equal(a.data.written, true);
  assert.deepEqual([a.data.receipt.store, a.data.receipt.date, a.data.receipt.total_cents, a.data.receipt.extra_cents, a.data.receipt.reading], ['Corner Market', '2026-11-19', 4886, 265, 'ok']);
  assert.equal(a.data.receipt.checked_at, '');
  assert.equal(a.data.receipt.revision, '');
  assert.equal(a.data.receipt.for, '');
  assert.equal(a.data.receipt.paid_by, '');
  assert.equal(a.data.items.length, 9);
  assert.deepEqual(g.at('Status'), ['Needs finishing']);
  assert.deepEqual(g.at('Reading'), ['ok']);
  assert.ok(!g.log.slice(before).some((l) => l.startsWith('console.error')));
  // The list gives the same, so closing the page loses nothing.
  const list = g.call(g.session, 'list').data;
  assert.equal(list.receipts[0].store, 'Corner Market');
  assert.equal(list.items.length, 9);
  // A person's Save goes through on top of it.
  const s = g.call(g.session, 'receipt.save', { receipt: input(r), items: list.items, based_on: '', revision: id() });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.deepEqual(g.at('Status'), ['Done']);
  assert.equal(s.data.receipt.reading, 'ok');
});

test('2.2 several photos: one request, in order; the 21st is kept but not sent', () => {
  const g = ready();
  const r = id();
  for (const n of [3, 1, 2]) add(g, r, 'part ' + n, n);
  const a = read(g, r);
  assert.equal(g.reader.requests.length, 1);
  assert.deepEqual(pictures(g.reader.requests[0]!.body), ['part 1', 'part 2', 'part 3']);
  assert.match(promptOf(g.reader.requests[0]!.body), /3 images are parts of ONE store receipt/);
  assert.deepEqual([a.data.photos_sent, a.data.photos_left], [3, 0]);

  const r21 = id();
  for (let n = 1; n <= 21; n++) add(g, r21, 'p' + n, n);
  const b = read(g, r21);
  assert.equal(pictures(g.reader.requests[1]!.body).length, 20);
  assert.equal(pictures(g.reader.requests[1]!.body)[19], 'p20');
  assert.deepEqual([b.data.photos_sent, b.data.photos_left], [20, 1]);
  assert.equal(g.files.filter((f) => !f.trashed && f.bytes.length).length, 24);
});

test('2.2 a picture kind that cannot be read, and pictures too large together, are left out and counted', () => {
  const g = ready();
  const r = id();
  add(g, r, 'raw', 1, 'image/heic');
  assert.equal(read(g, r).error.code, 'READER_FAILED');
  assert.equal(g.reader.requests.length, 0);
  add(g, r, 'a'.repeat(60), 2);
  add(g, r, 'b'.repeat(60), 3);
  Object.assign(g.ctx, { MAX_READ_BASE64: 100 });
  const a = read(g, r);
  assert.deepEqual([a.data.photos_sent, a.data.photos_left], [1, 2]);
});

test('2.3 failed, timed out, answered with nothing: the receipt is kept, can be read again and saved by hand', () => {
  const bad: (() => ReadReply)[] = [
    () => ({ code: 500, json: {} }),
    () => { throw new Error('Timeout'); },
    () => readerSays({ store: null, date: null, tax_cents: null, tip_cents: null, total_cents: null, items: [] }),
    () => ({ code: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sorry' }] } }),
    () => ({ code: 200, json: { stop_reason: 'end_turn' } }),
  ];
  for (const reply of bad) {
    const g = ready();
    const r = id();
    add(g, r);
    g.reader.reply = reply;
    const a = read(g, r);
    assert.equal(a.error.code, 'READER_FAILED');
    assert.equal(g.reader.requests.length, 2);
    assert.deepEqual(g.at('Reading'), ['failed']);
    assert.ok(!JSON.stringify(a).includes(KEY) && !g.log.join().includes(KEY));
    const s = g.call(g.session, 'receipt.save', { receipt: input(r), items: [], based_on: '', revision: id() });
    assert.equal(s.ok, true);
    assert.equal(s.data.receipt.reading, 'failed');
    assert.deepEqual(g.at('Status'), ['Check prices']); // no items: the whole total is Not matched
  }
  const g = ready();
  const r = id();
  add(g, r);
  g.reader.reply = () => ({ code: 529, json: {} });
  read(g, r);
  g.reader.reply = () => readerSays(GOOD_READING);
  assert.equal(read(g, r).ok, true);
  assert.deepEqual(g.at('Reading'), ['ok']);
});

test('2.3 no key: READER_OFF, nothing is asked, everything else works; the key lives only in the properties', () => {
  const g = ready('');
  const r = id();
  add(g, r);
  assert.equal(read(g, r).error.code, 'READER_OFF');
  assert.equal(g.reader.requests.length, 0);
  assert.deepEqual(g.at('Reading'), ['off']);
  assert.equal(g.call(g.session, 'receipt.save', { receipt: input(r), items: [], based_on: '', revision: id() }).ok, true);

  // The menu: typed into a prompt; a wrong one asks again, cancel changes nothing, empty turns it off.
  g.ui.answers.push('short', KEY);
  g.gas.menuSetReaderKey();
  assert.equal(g.ui.prompts.length, 2);
  assert.match(g.ui.prompts[1]!, /does not look like a key/);
  assert.equal(JSON.parse(g.props.get('ANTHROPIC_API_KEY')!), KEY);
  assert.ok(!JSON.stringify(g.sheets.map((s) => s.grid)).includes(KEY));
  assert.ok(!JSON.stringify(g.call(g.session, 'list')).includes(KEY));
  g.ui.answers.push(null);
  g.gas.menuSetReaderKey();
  assert.equal(JSON.parse(g.props.get('ANTHROPIC_API_KEY')!), KEY);
  g.ui.answers.push('');
  g.gas.menuSetReaderKey();
  assert.match(g.ui.alerts.at(-1)!, /off/);
  const r2 = id();
  add(g, r2);
  assert.equal(read(g, r2).error.code, 'READER_OFF');
});

test('2.4 partly read: both models are asked, the better reading is kept, the missing parts stay empty', () => {
  const g = ready();
  const r = id();
  add(g, r);
  const worse = { ...GOOD_READING, store: null, date: null, total_cents: null };
  g.reader.reply = (_b, n) => readerSays(n === 1 ? PARTLY_READING : worse);
  const a = read(g, r);
  assert.deepEqual(g.reader.requests.map((q) => q.body.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual([a.data.receipt.store, a.data.receipt.date, a.data.receipt.total_cents, a.data.receipt.reading], ['Corner Market', '', null, 'partly']);
  // Reading again and failing keeps what was read.
  g.reader.reply = () => ({ code: 500, json: {} });
  assert.equal(read(g, r).error.code, 'READER_FAILED');
  assert.deepEqual(g.at('Reading'), ['partly']);
  assert.deepEqual(g.at('Store'), ['Corner Market']);
});

test('2.5 a mismatch is kept as it was read, saved unfixed it says Check prices, and a fix clears it', () => {
  const g = ready();
  const r = id();
  add(g, r);
  g.reader.reply = () => readerSays(MISMATCH_READING);
  const a = read(g, r);
  assert.equal(a.data.receipt.reading, 'partly');
  const items: Item[] = a.data.items;
  const fix = suggestedFix(items, difference(a.data.receipt, items))!;
  assert.deepEqual([items[fix.index]!.description, fix.cents], ['Chicken thighs', 1184]);

  const first = id();
  const s = g.call(g.session, 'receipt.save', { receipt: input(r), items, based_on: '', revision: first });
  assert.equal(s.ok, true);
  assert.deepEqual([g.at('Status'), g.at('Not matched')], [['Check prices'], [-7]]);
  const shares = settle(s.data.receipt, s.data.items);
  assert.equal(shares.michael + shares.sarah, 4886);
  assert.equal(categoryTotals(shares).reduce((n, c) => n + c.cents, 0), 4886);
  assert.deepEqual(categoryTotals(shares).at(-1), { category: 'Not matched', cents: -700 });

  const fixed = s.data.items.map((i: Item, n: number) => (n === fix.index ? { ...i, amount_cents: fix.cents, unsure: false } : i));
  assert.equal(g.call(g.session, 'receipt.save', { receipt: input(r), items: fixed, based_on: first, revision: id() }).ok, true);
  assert.deepEqual([g.at('Status'), g.at('Not matched')], [['Done'], [0]]);
});

test('2.5 a fix is offered only for exactly one unsure line, and only when there is a difference', () => {
  const line = (amount_cents: number | null, unsure = false) => ({ amount_cents, unsure });
  assert.deepEqual(suggestedFix([line(100), line(250, true)], -50), { index: 1, cents: 200 });
  assert.deepEqual(suggestedFix([line(null, true)], 300), { index: 0, cents: 300 });
  assert.equal(suggestedFix([line(100, true), line(250, true)], -50), null);
  assert.equal(suggestedFix([line(100), line(250)], -50), null);
  assert.equal(suggestedFix([line(250, true)], 0), null);
  assert.equal(suggestedFix([line(250, true)], null), null);
  assert.equal(suggestedFix([line(9999999, true)], 1), null);
});

test('2.6 a reading that ends after a person saved, or deleted, changes nothing', () => {
  const g = ready();
  const r = id();
  add(g, r);
  g.reader.reply = () => {
    const s = g.call(g.session, 'receipt.save', { receipt: input(r, { store: 'Typed by hand', total_cents: 5000 }), items: [], based_on: '', revision: id() });
    assert.equal(s.ok, true);
    return readerSays(GOOD_READING);
  };
  const a = read(g, r);
  assert.equal(a.ok, true);
  assert.equal(a.data.written, false);
  assert.equal(a.data.receipt.store, 'Typed by hand');
  assert.deepEqual([g.at('Store'), g.at('Total'), g.at('Reading')], [['Typed by hand'], [50], ['']]);
  assert.equal(g.call(g.session, 'list').data.items.length, 0);
  assert.equal(read(g, r).error.code, 'BAD_REQUEST');

  const gone = id();
  add(g, gone);
  g.reader.reply = () => {
    g.call(g.session, 'receipt.delete', { receipt_id: gone });
    return readerSays(GOOD_READING);
  };
  assert.equal(read(g, gone).error.code, 'NOT_FOUND');
  assert.equal(g.call(g.session, 'list').data.receipts.length, 1);
  assert.equal(read(g, id()).error.code, 'NOT_FOUND');
});

test('a second read while one runs is told so, and the mark goes away even after a failure', () => {
  const g = ready();
  const r = id();
  add(g, r);
  let second: { error: { code: string } } | undefined;
  g.reader.reply = () => {
    second ??= read(g, r);
    throw new Error('Timeout');
  };
  assert.equal(read(g, r).error.code, 'READER_FAILED');
  assert.equal(second!.error.code, 'READING');
  g.reader.reply = () => readerSays(GOOD_READING);
  assert.equal(read(g, r).ok, true);
});

test('sixty readings an hour for the household, then RATE_LIMITED with the wait', () => {
  const g = ready();
  g.clock.frozen = Date.parse('2026-12-01T17:00:00Z');
  g.clock.offset = 0;
  const r = id();
  add(g, r);
  for (let i = 0; i < 60; i++) assert.equal(read(g, r).ok, true, 'reading ' + i);
  const a = read(g, r);
  assert.equal(a.error.code, 'RATE_LIMITED');
  assert.equal(a.error.seconds, 3600);
  assert.equal(g.reader.requests.length, 60);
  g.clock.offset = 3600 * 1000;
  assert.equal(read(g, r).ok, true);
});

test('L1 a blank, wordy, zero or missing hourly limit is the default sixty, never no limit', () => {
  for (const value of ['', 'sixty', 0, -5, 'Infinity', null, 5]) {
    const g = ready();
    g.clock.frozen = Date.parse('2026-12-01T17:00:00Z');
    g.clock.offset = 0;
    const grid = g.tab('Settings').grid;
    const row = grid.findIndex((x) => x[0] === 'read_limit_per_hour');
    if (value === null) grid.splice(row, 1);
    else grid[row]![1] = value;
    const r = id();
    add(g, r);
    const limit = value === 5 ? 5 : 60;
    for (let i = 0; i < limit; i++) assert.equal(read(g, r).ok, true, value + ': reading ' + i);
    assert.equal(read(g, r).error.code, 'RATE_LIMITED', String(value));
    assert.equal(g.reader.requests.length, limit);
  }
});

test('M1 a refused key (wrong, revoked, out of credit, spending limit): one call, no retry, READER_UNAVAILABLE, the hour not spent', () => {
  const refusals: ReadReply[] = [
    { code: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } },
    { code: 403, json: { type: 'error', error: { type: 'permission_error', message: 'Your API key does not have permission' } } },
    { code: 402, json: { type: 'error', error: { type: 'billing_error', message: 'Payment required' } } },
    { code: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } } },
    { code: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' } } },
    { code: 429, json: { type: 'error', error: { type: 'rate_limit_error', message: 'Workspace spend limit reached.' } } },
  ];
  for (const reply of refusals) {
    const g = ready();
    const r = id();
    add(g, r);
    g.reader.reply = () => reply;
    const a = read(g, r);
    assert.equal(a.error.code, 'READER_UNAVAILABLE', JSON.stringify(reply));
    assert.equal(g.reader.requests.length, 1, 'no second model for ' + reply.code);
    assert.deepEqual(JSON.parse(g.props.get('READS') ?? '[]'), [], 'does not count against the hour');
    assert.deepEqual(g.at('Reading'), ['failed']);
    assert.ok(!JSON.stringify(a).includes(KEY) && !g.log.join().includes(KEY));
    // The phone's reading is taken as usual after it.
    const p = g.call(g.session, 'reading.put', { receipt_id: r, revision: '', reading: GOOD_READING, photos_read: 1 });
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual(g.at('Reading'), ['phone-ok']);
  }
  // Errors worth a second try still get one: overloaded, a server error, an ordinary rate limit, a 400 about the request.
  for (const reply of [{ code: 529, json: {} }, { code: 500, json: {} }, { code: 429, json: { error: { type: 'rate_limit_error', message: 'Too many requests' } } },
    { code: 400, json: { error: { type: 'invalid_request_error', message: 'Could not process image' } } }]) {
    const g = ready();
    const r = id();
    add(g, r);
    g.reader.reply = () => reply;
    assert.equal(read(g, r).error.code, 'READER_FAILED', JSON.stringify(reply));
    assert.equal(g.reader.requests.length, 2);
    // Code bug hunt N1: only error answers, so nothing was read or paid for: the hour is given back.
    assert.equal(JSON.parse(g.props.get('READS') ?? '[]').length, 0, 'given back after ' + reply.code);
  }
  // An answer that came back but could not be used was paid for, so it counts.
  const g = ready();
  const r = id();
  add(g, r);
  g.reader.reply = () => ({ code: 200, json: { stop_reason: 'max_tokens', content: [] } });
  assert.equal(read(g, r).error.code, 'READER_FAILED');
  assert.equal(JSON.parse(g.props.get('READS') ?? '[]').length, 1);
});

test('L2 a typed split outside 0..total: kept as typed, counted as the nearest end, the Sheet says Check split', () => {
  const g = ready();
  const r = id();
  add(g, r);
  const s = g.call(g.session, 'receipt.save', { receipt: input(r, { split_how: 'amount', michael_cents: 6000 }), items: [], based_on: '', revision: id() });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.deepEqual(g.at('Status'), ['Check split']);
  assert.deepEqual(g.at('Michael amount'), [60]);
  assert.deepEqual(g.at('Michael share'), [48.86]);
  assert.deepEqual(g.at('Sarah share'), [0]);
});

test('2.10 the request names nobody; only photos, category names and the day go out', () => {
  const g = ready();
  const r = id();
  add(g, r, 'x');
  read(g, r);
  const sent = JSON.stringify(g.reader.requests[0]!.body);
  assert.doesNotMatch(sent, /sarah|michael/i);
  assert.ok(!sent.includes(KEY) && !sent.includes(r) && !sent.includes('FAKE'));
  assert.match(promptOf(g.reader.requests[0]!.body), /Today is 2026-12-01/);
  // Owner rules 2026-12-02: indented discount, savings, coupon and weight lines fold into the item above; names exactly
  // as printed; no date printed is null, never made from other numbers. Gate L11: a weight or quantity line is never
  // added to the price. Gate L13: a whole-receipt coupon or discount is its own negative item, so the receipt adds up.
  const asked = promptOf(g.reader.requests[0]!.body);
  assert.match(asked, /belongs to that item: fold it into the item above/);
  assert.match(asked, /Never make such a line its own item/);
  assert.match(asked, /exactly as printed \(FF ANIMAL stays FF ANIMAL\): never expand, correct, guess or tidy it/);
  assert.match(asked, /null if no date is printed/);
  assert.match(asked, /4 @ 0\.19, 1\.25 lb @ 2\.99\/lb\) only tells how many and at what price: never add it to the price/);
  assert.match(asked, /for the whole receipt \(not under one item, often below the subtotal\) is its own item with a negative amount_cents/);
  assert.doesNotMatch(asked, /is not an item/);
  const schema = (g.reader.requests[0]!.body.output_config.format as { type: string; schema: any });
  assert.equal(schema.type, 'json_schema');
  const closed = (s: any) => {
    assert.equal(s.additionalProperties, false);
    assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
  };
  closed(schema.schema);
  closed(schema.schema.properties.items.items);
});

test('2.10 a category nobody has becomes Other, as do hidden and reserved ones', () => {
  const read1 = (guess: unknown) => cleanReading({ ...GOOD_READING, items: [{ description: 'a', qty: 1, amount_cents: 1, category_guess: guess, unsure: false }] }, ['Groceries', 'Other', 'Not matched'], '2026-12-01')!.items[0]!.category;
  assert.deepEqual(['Groceries', ' groceries ', 'Spaceships', 'Not matched', null, 7].map(read1), ['Groceries', 'Groceries', 'Other', 'Other', 'Other', 'Other']);
});

test('2.10 the retry fires on an HTTP failure, a refusal, a cut-off and a sum that is off, and never more than once', () => {
  const firsts: (() => ReadReply)[] = [
    () => ({ code: 503, json: {} }),
    () => { throw new Error('Timeout'); },
    () => readerSays(GOOD_READING, 'refusal'),
    () => readerSays(GOOD_READING, 'max_tokens'),
    () => readerSays(MISMATCH_READING),
    () => readerSays(PARTLY_READING),
  ];
  for (const first of firsts) {
    const g = ready();
    const r = id();
    add(g, r);
    g.reader.reply = (_b, n) => (n === 1 ? first() : readerSays(GOOD_READING));
    const a = read(g, r);
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.data.receipt.reading, 'ok');
    const [one, two, ...more] = g.reader.requests.map((q) => q.body);
    assert.equal(more.length, 0);
    assert.equal(two!.model, 'claude-sonnet-5-5');
    assert.deepEqual({ ...two, model: '' }, { ...one, model: '' }); // same options otherwise
    assert.ok(!('thinking' in two!) && !('temperature' in two!));
  }
});

test('what the model says is cleaned: impossible dates and amounts, card numbers, odd shapes', () => {
  const clean = (over: Record<string, unknown>) => cleanReading({ ...GOOD_READING, ...over }, ['Groceries'], '2026-12-01')!;
  assert.deepEqual(['2026-12-02', '2026-12-03', '2026-02-30', '1999-12-31', 'Nov 19', null, 5].map((date) => clean({ date }).date), ['2026-12-02', '', '', '', '', '', '']);
  assert.deepEqual([4886.5, 1e12, '48.86', null, 0, -500].map((total_cents) => clean({ total_cents }).total_cents), [null, null, null, null, 0, -500]);
  assert.equal(clean({ tax_cents: 100, tip_cents: 50 }).extra_cents, 150);
  assert.equal(clean({ tax_cents: null, tip_cents: null }).extra_cents, null);
  const card = clean({ store: 'Shop 4111 1111 1111 1111', items: [{ description: 'VISA 4111-1111-1111-1111 paid', amount_cents: 1 }, 'x', null, {}] });
  assert.doesNotMatch(JSON.stringify(card), /1111/);
  assert.equal(card.items.length, 1);
  assert.equal(clean({ items: 'none' }).items.length, 0);
  assert.equal(clean({ items: [{ description: 'Torn', amount_cents: null, unsure: false }] }).items[0]!.unsure, true);
  for (const nothing of [null, undefined, 'x', 7, {}, []]) assert.equal(cleanReading(nothing, [], '2026-12-01'), null);
  assert.equal(readingAddsUp(clean({})), true);
  assert.equal(readingAddsUp(clean({ date: null })), false);
  assert.equal(readingAddsUp(clean({ total_cents: 4887 })), false);
});

test('the better reading: more of store, date and total, then the smaller difference', () => {
  const x = (over: Partial<Reading>): Reading => ({ store: 'S', date: '2026-11-19', total_cents: 100, extra_cents: null, items: [{ description: 'a', qty: null, amount_cents: 100, category: 'Other', unsure: false }], ...over });
  const cases: [Reading | null, Reading | null, number][] = [
    [x({ date: '' }), x({ total_cents: 900 }), 1], [x({ total_cents: 120 }), x({ total_cents: 150 }), 0],
    [x({ total_cents: 150 }), x({ total_cents: 80 }), 1], [x({}), null, 0], [null, x({}), 1],
  ];
  for (const [a, b, want] of cases) assert.equal(betterReading(a, b), want ? b : a);
  assert.equal(betterReading(null, null), null);
});

test('2.9 the same store, date and total again within 30 days', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const other = { ...input(id()), added_at: '2026-11-20T12:00:00Z' };
  const again = (over: Record<string, unknown> = {}) => findDuplicate({ ...input(id()), ...over }, [other], now);
  assert.equal(again(), other);
  assert.equal(again({ store: ' CORNER  market. ' }), other);
  assert.equal(again({ store: 'Corner Shop' }), null);
  assert.equal(again({ store: '' }), null);
  assert.equal(again({ date: '2026-11-20' }), null);
  assert.equal(again({ date: '' }), null);
  assert.equal(again({ total_cents: 4885 }), null);
  assert.equal(again({ total_cents: null }), null);
  assert.equal(again({ receipt_id: other.receipt_id }), null);
  assert.equal(findDuplicate(input(id()), [{ ...other, added_at: '2026-10-30T12:00:00Z' }], now), null);
});

test('2.8 ten thousand random receipts: lines, shares and categories add to the cent', () => {
  let seed = 20261201;
  const rnd = (n: number) => { // small repeatable generator
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return Math.floor((seed / 4294967296) * n);
  };
  const pick = <T>(list: readonly T[]): T => list[rnd(list.length)]!;
  const seen = { noItems: 0, minusItem: 0, minusTotal: 0, zeroTotal: 0, notMatched: 0, exact: 0, unpriced: 0 };
  for (let n = 0; n < 10000; n++) {
    const items: Item[] = Array.from({ length: rnd(5) === 0 ? 0 : rnd(12) }, (_, i) => ({
      item_id: 'i' + i, line: i + 1, description: 'x', qty: null, amount_cents: rnd(25) === 0 ? null : rnd(6) === 0 ? -rnd(3000) : rnd(9000),
      category: pick(['Groceries', 'Health', 'Other', 'Kids']), for: pick(['Both', 'Sarah', 'Michael'] as const), unsure: rnd(9) === 0,
    }));
    const extra = pick([null, 0, rnd(900), -rnd(300)]);
    const sum = items.reduce((a, i) => a + (i.amount_cents ?? 0), 0) + (extra ?? 0);
    const total = pick([sum, sum, sum + rnd(400) - 200, rnd(20000), -rnd(5000), 0]);
    const r: Receipt = {
      ...input('r', { total_cents: total, extra_cents: extra, for: pick(['Sarah', 'Michael', 'Split', 'Split', 'Split'] as const), paid_by: pick(['Sarah', 'Michael'] as const),
        split_how: pick(['', 'even', 'amount', 'by_item'] as const), michael_cents: pick([null, 0, total, Math.trunc(total / 3), total + 1, -1]) }),
      checked_at: 'x', reading: '', added_at: '', updated_at: '', revision: '', unreadable: false,
    };
    const s = settle(r, items);
    const add = (f: (l: (typeof s.lines)[number]) => number) => s.lines.reduce((a, l) => a + f(l), 0);
    const why = JSON.stringify({ r, items });
    assert.equal(add((l) => l.value), total, why);
    assert.equal(add((l) => l.michael), s.michael, why);
    assert.equal(add((l) => l.sarah), s.sarah, why);
    assert.equal(s.michael + s.sarah, total, why);
    assert.ok(s.lines.every((l) => l.michael + l.sarah === l.value && Number.isInteger(l.michael)), why);
    assert.equal(categoryTotals(s).reduce((a, c) => a + c.cents, 0), total, why);
    assert.ok(addsUp(r, s), why);
    assert.equal(s.owed, r.paid_by === 'Sarah' ? s.michael : -s.sarah, why);
    assert.equal(statusOf(r, items), splitOff(r) ? 'Check split' : s.not_matched ? 'Check prices' : 'Done', why);
    if (r.for === 'Split' && r.split_how === 'even') assert.equal(s.michael, Math.ceil(total / 2) + 0, why); // the odd cent is Michael's
    seen.noItems += items.length ? 0 : 1;
    seen.minusItem += items.some((i) => (i.amount_cents ?? 0) < 0) ? 1 : 0;
    seen.minusTotal += total < 0 ? 1 : 0;
    seen.zeroTotal += total === 0 ? 1 : 0;
    seen.notMatched += s.not_matched ? 1 : 0;
    seen.exact += s.not_matched ? 0 : 1;
    seen.unpriced += items.some((i) => i.amount_cents === null) ? 1 : 0;
  }
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 200, kind + ': ' + count);
});


// ---- reading on the phone: no key, so the page reads the photos itself and sends what it found (reading.put)

const PHONE_READING = {
  store: 'Corner Market', date: '2026-11-19', tax_cents: 58, tip_cents: null, total_cents: 1540,
  items: [
    { description: 'BANANAS', qty: null, amount_cents: 136, category_guess: 'Groceries', unsure: false },
    { description: 'WHOLE MILK 1GAL', qty: null, amount_cents: 349, category_guess: 'Groceries', unsure: false },
    { description: 'EGGS LARGE', qty: null, amount_cents: 398, category_guess: 'Groceries', unsure: false },
    { description: 'PAPER TOWELS', qty: null, amount_cents: 699, category_guess: 'Household', unsure: false },
    { description: 'COUPON', qty: null, amount_cents: -100, category_guess: 'Household', unsure: false },
  ],
};
const put = (g: FakeGoogle & { session: string }, receipt_id: string, reading: unknown, revision = '', photos_read = 1) =>
  g.call(g.session, 'reading.put', { receipt_id, revision, reading, photos_read });

test('the list says which reader runs, and never the key', () => {
  const g = ready();
  const list = g.call(g.session, 'list');
  assert.equal(list.data.reader, 'claude');
  assert.ok(!JSON.stringify(list).includes(KEY));
  // The owner removes the key in the Sheet menu: straight back to the phone.
  assert.equal(g.gas.setReaderKey_(''), '');
  assert.equal(g.call(g.session, 'list').data.reader, 'phone');
  const none = ready('');
  assert.equal(none.call(none.session, 'list').data.reader, 'phone');
});

test('a phone reading is written as Claude\'s is: a draft that waits for a person, marked phone-ok', () => {
  const g = ready('');
  const r = id();
  add(g, r);
  const a = put(g, r, PHONE_READING);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(g.reader.requests.length, 0, 'nothing is sent to Claude');
  assert.deepEqual([a.data.receipt.store, a.data.receipt.date, a.data.receipt.total_cents, a.data.receipt.extra_cents, a.data.receipt.reading], ['Corner Market', '2026-11-19', 1540, 58, 'phone-ok']);
  assert.deepEqual([a.data.written, a.data.photos_sent, a.data.photos_left], [true, 1, 0]);
  assert.equal(a.data.receipt.checked_at, '');
  assert.equal(a.data.receipt.paid_by, '');
  assert.equal(a.data.items.length, 5);
  assert.deepEqual(g.at('Status'), ['Needs finishing']);
  assert.deepEqual(g.at('Reading'), ['phone-ok']);
});

test('a phone reading that does not add up is phone-partly; what it is unsure of stays doubtful; card numbers go', () => {
  const g = ready('');
  const r = id();
  add(g, r);
  const items = [...PHONE_READING.items.slice(0, 4), { description: 'VISA 4111111111111111', qty: null, amount_cents: 99, category_guess: 'Toys', unsure: true }];
  const a = put(g, r, { ...PHONE_READING, items });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.data.receipt.reading, 'phone-partly');
  const last = a.data.items[4];
  assert.equal(last.unsure, true);
  assert.equal(last.category, 'Other', 'only the household\'s own category names');
  assert.ok(!JSON.stringify(g.tab('Items').grid).includes('4111111111111111'));
  assert.ok(!JSON.stringify(a).includes('4111111111111111'));
});

test('a phone reading never overwrites a saved receipt or a newer save, and nothing read is a failed reading', () => {
  const g = ready('');
  const r = id();
  add(g, r);
  const s = g.call(g.session, 'receipt.save', { receipt: input(r, { total_cents: 999 }), items: [], based_on: '', revision: id() });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(put(g, r, PHONE_READING).error.code, 'BAD_REQUEST');
  assert.deepEqual(g.at('Total'), [9.99]);
  // Nothing found: told so, and marked failed on a receipt nobody filled in.
  const r2 = id();
  add(g, r2);
  assert.equal(put(g, r2, null, '', 1).error.code, 'READER_FAILED');
  assert.equal(put(g, r2, { store: null, date: null, tax_cents: null, tip_cents: null, total_cents: null, items: [] }).error.code, 'READER_FAILED');
  assert.equal(g.call(g.session, 'list').data.receipts.find((x: Receipt) => x.receipt_id === r2).reading, 'failed');
  // An answer for an older revision is not written.
  const r3 = id();
  add(g, r3);
  const b = put(g, r3, PHONE_READING, 'some-other-revision');
  assert.equal(b.ok, true);
  assert.equal(b.data.written, false);
  assert.equal(put(g, 'not-an-id', PHONE_READING).error.code, 'BAD_REQUEST');
  assert.equal(put(g, id(), PHONE_READING).error.code, 'NOT_FOUND');
});
