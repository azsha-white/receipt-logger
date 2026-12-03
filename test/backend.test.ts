// The real apps-script files over in-memory Google services (dev/fake-google.ts). Check numbers are those of the plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { makeGoogle, type FakeGoogle } from '../dev/fake-google.ts';
import { newUlid, type Item } from '../src/shared/receipts.js';
import { batches, byReceipt, owing, type PaidBackRow } from '../src/report.ts';

const PASS = 'teapot lantern otter quilt';
const NONCE = 'ab'.repeat(32);
const id = () => newUlid(Date.now(), Math.random);
const PNG = Buffer.from('not really a picture').toString('base64');

function ready(): FakeGoogle & { session: string } {
  const g = makeGoogle();
  Object.assign(g.ctx, { HASH_ROUNDS_MIN: 20, HASH_ROUNDS_MAX: 20 }); // quick here; the real setting has its own test
  g.gas.setup();
  assert.equal(g.gas.setPasscode_(PASS), '');
  return { ...g, session: signIn(g) };
}
function signIn(g: FakeGoogle, passcode = PASS): string {
  const r = g.call('', 'sign_in', { passcode, nonce: NONCE });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.data.session;
}
const receipt = (over: Record<string, unknown> = {}) => ({
  receipt_id: id(), date: '2026-11-30', store: 'Corner Market', total_cents: 1250, extra_cents: 100,
  for: '', paid_by: '', split_how: '', michael_cents: null, source: 'typed', ...over,
});
const item = (description: string, amount_cents: number | null, over: Record<string, unknown> = {}) => ({ item_id: '', description, qty: null, amount_cents, category: 'Groceries', for: 'Both', unsure: false, ...over });
const save = (r: Record<string, unknown>, items: unknown[], based_on = '', revision = id()) => ({ receipt: r, items, based_on, revision });
const photo = (receipt_id: string, over: Record<string, unknown> = {}) => ({ receipt_id, photo_id: id(), order: 1, mime: 'image/png', base64: PNG, ...over });
const data = (g: FakeGoogle, name: string) => g.tab(name).grid.slice(1).filter((r) => r.some((v) => v !== ''));
const col = (g: FakeGoogle, name: string, header: string) => {
  const at = (g.tab(name).grid[0] as string[]).indexOf(header);
  return data(g, name).map((r) => r[at] ?? '');
};

// ---- come in

test('1.1 before sign-in every request gets the same bytes, and nothing is read from the Sheet or Drive', () => {
  const g = ready();
  g.log.length = 0;
  const expected = g.gas.doGet().text;
  assert.equal(JSON.parse(expected).error.code, 'SIGN_IN');
  const bodies = [
    '', '{', 'null', '[]', '"x"', '{"action":5}', '{"action":"list","payload":[]}',
    '{"action":"list"}', '{"action":"list","session":""}', '{"action":"list","session":"nope"}',
    JSON.stringify({ action: 'list', session: 'f'.repeat(64) }), JSON.stringify({ action: 'list', session: 7 }),
    '{"action":"who.knows"}', JSON.stringify({ action: 'constructor', session: 'f'.repeat(64) }),
    '{"action":"sign_in"}', '{"action":"sign_in","payload":{"passcode":5}}', '{"action":"sign_in","payload":{"passcode":"x"}}',
    ...['photo.add', 'photo.get', 'photo.delete', 'receipt.save', 'receipt.delete', 'read', 'reading.put', 'sign_out', 'paid_back.add', 'paid_back.undo'].map((action) => JSON.stringify({ action, payload: {} })),
  ];
  for (const b of bodies) assert.equal(g.postText(b), expected, b);
  assert.equal(g.gas.doPost(undefined).text, expected);
  assert.deepEqual(g.log, []);
  // A wrong passcode reads nothing either.
  assert.equal(g.call('', 'sign_in', { passcode: 'wrong wrong wrong', nonce: NONCE }).error.code, 'WRONG_PASSCODE');
  assert.deepEqual(g.log, []);
});

test('1.1 a made-up token costs no property read while the device list is cached', () => {
  const g = ready();
  g.propReads.length = 0;
  for (let i = 0; i < 5; i++) g.call('e'.repeat(64), 'list');
  assert.deepEqual(g.propReads, []);
  // Cache gone: the list is read again and the real device still gets in.
  g.cache.clear();
  assert.equal(g.call(g.session, 'list').ok, true);
});

test('1.2 eleven wrong tries: WAIT even for the right passcode, signed-in devices carry on, clears after 15 minutes', () => {
  const g = ready();
  g.clock.frozen = Date.now();
  for (let i = 0; i < 10; i++) {
    assert.equal(g.call('', 'sign_in', { passcode: 'guess number ' + i, nonce: NONCE }).error.code, 'WRONG_PASSCODE');
    g.clock.offset += 1000;
  }
  const eleventh = g.call('', 'sign_in', { passcode: 'guess number 11', nonce: NONCE });
  assert.equal(eleventh.error.code, 'WAIT');
  assert.equal(eleventh.error.seconds, 15 * 60 - 10);
  assert.equal(g.call('', 'sign_in', { passcode: PASS, nonce: NONCE }).error.code, 'WAIT');
  assert.equal(g.call(g.session, 'list').ok, true);
  assert.equal(g.call(g.session, 'receipt.save', save(receipt(), [])).ok, true);
  g.clock.offset += 15 * 60 * 1000;
  assert.equal(g.call('', 'sign_in', { passcode: PASS, nonce: NONCE }).ok, true);
});

test('1.2 fifty wrong tries in a day: WAIT until the day has passed; right passcodes are not charged', () => {
  const g = ready();
  g.clock.frozen = Date.now();
  for (let i = 0; i < 20; i++) signIn(g);
  for (let i = 0; i < 50; i++) {
    assert.equal(g.call('', 'sign_in', { passcode: 'guess', nonce: NONCE }).error.code, 'WRONG_PASSCODE', 'try ' + i);
    g.clock.offset += 2 * 60 * 1000;
  }
  g.clock.offset += 60 * 60 * 1000;
  assert.equal(g.call('', 'sign_in', { passcode: PASS, nonce: NONCE }).error.code, 'WAIT');
  g.clock.offset += 24 * 60 * 60 * 1000;
  signIn(g);
});

test('1.2 a try is charged before the hash is worked out', () => {
  const g = ready();
  const counts: number[] = [];
  const real = g.gas.hashPasscode_;
  (g.ctx as any).hashPasscode_ = (...a: unknown[]) => { counts.push(JSON.parse(g.props.get('TRIES') ?? '[]').length); return real(...a); };
  g.call('', 'sign_in', { passcode: 'wrong', nonce: NONCE });
  assert.deepEqual(counts, [1]);
});

test('1.3 changing the passcode signs both devices out; no passcode or token is in the Sheet or the properties', () => {
  const g = ready();
  const other = signIn(g);
  assert.notEqual(other, g.session);
  g.call(g.session, 'receipt.save', save(receipt(), [item('Milk', 400)]));
  assert.equal(g.call(g.session, 'list').ok, true);
  assert.equal(g.call(other, 'list').ok, true);
  g.ui.answers = ['bonnet cricket maple drawer'];
  g.gas.menuSetPasscode();
  const refused = g.gas.doGet().text;
  for (const s of [g.session, other]) assert.equal(g.postText(JSON.stringify({ session: s, action: 'list' })), refused);
  assert.equal(g.call('', 'sign_in', { passcode: PASS, nonce: NONCE }).error.code, 'WRONG_PASSCODE');
  const third = signIn(g, '  Bonnet  CRICKET maple drawer ');

  const everything = JSON.stringify([g.sheets.map((s) => s.grid), [...g.props], [...g.cache], g.ui.alerts]).toLowerCase();
  for (const secret of [PASS, 'bonnet cricket', g.session, other, third]) assert.equal(everything.includes(secret), false);
});

test('1.3 at the real setting the passcode is hashed at least 500 rounds, and still lets its owner in', () => {
  const g = makeGoogle();
  g.gas.setup();
  assert.equal(g.gas.setPasscode_(PASS), '');
  const { rounds } = JSON.parse(g.props.get('PASSCODE')!);
  assert.equal(rounds >= 500 && rounds <= 20000, true, String(rounds));
  assert.match(signIn(g), /^[0-9a-f]{64}$/);
});

test('1.3 the repo holds no key, token, Sheet id or script address', () => {
  const root = new URL('..', import.meta.url);
  const names = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter((n) => n && !/package-lock|\.(png|jpg)$/.test(n));
  const patterns = [/sk-ant-[\w-]{20,}/, /AIza[\w-]{30,}/, /ya29\.[\w-]{20,}/, /GOCSPX-[\w-]{10,}/, /spreadsheets\/d\/[\w-]{30,}/, /AKfycb[\w-]{20,}/];
  for (const n of names) {
    let text = '';
    try { text = readFileSync(new URL(n, root), 'utf8'); } catch { continue; }
    for (const p of patterns) assert.equal(p.test(text), false, n + ' matches ' + p);
  }
});

test('1.4 no passcode set: nobody gets in, with the message of a wrong one', () => {
  const g = makeGoogle();
  g.gas.setup();
  const r = g.call('', 'sign_in', { passcode: PASS, nonce: NONCE });
  assert.equal(r.error.code, 'WRONG_PASSCODE');
  assert.equal(g.call('', 'sign_in', { passcode: '', nonce: NONCE }).error.code, 'WRONG_PASSCODE');
  const h = ready();
  assert.deepEqual(h.call('', 'sign_in', { passcode: 'nope nope nope', nonce: NONCE }), r);
});

test('weak passcodes are refused in the prompt, and cancel changes nothing', () => {
  const g = makeGoogle();
  g.gas.setup();
  g.ui.answers = ['short', '123456789012345', 'abcabcabcabcabc', 'aaaaaaaaaaaab', 'Password1234', null];
  g.gas.menuSetPasscode();
  assert.equal(g.ui.prompts.length, 6);
  assert.match(g.ui.prompts[1], /at least 12/);
  assert.match(g.ui.prompts[2], /only numbers/);
  assert.match(g.ui.prompts[3], /repeats/);
  assert.match(g.ui.prompts[4], /few different/);
  assert.match(g.ui.prompts[5], /easy to guess/);
  assert.match(g.ui.prompts[0], /\n\n[a-z]+ [a-z]+ [a-z]+ [a-z]+\n/);
  assert.equal(g.props.has('PASSCODE'), false);
});

test('the app name is too easy to guess as a passcode, however it is typed', () => {
  const g = makeGoogle();
  g.gas.setup();
  g.ui.answers = ['Bark & Budget', 'BARK  AND  BUDGET', 'barkandbudget', 'Our Receipts', null];
  g.gas.menuSetPasscode();
  assert.equal(g.ui.prompts.length, 5);
  // "bark budget" is refused too, though at 11 characters it is already too short.
  assert.equal(g.gas.passcodeProblem('bark budget'), 'It needs at least 12 characters.');
  assert.ok((g.ctx as any).COMMON_PASSCODES.includes('bark budget'));
  for (const i of [1, 2, 3, 4]) assert.match(g.ui.prompts[i], /easy to guess/, 'answer ' + (i - 1));
  assert.equal(g.props.has('PASSCODE'), false);
});

test('sessions: sign_out forgets one device, 20 at most, 180 days idle', () => {
  const g = ready();
  g.clock.frozen = Date.now();
  const second = signIn(g);
  assert.equal(g.call(second, 'sign_out').ok, true);
  assert.equal(g.call(second, 'list').error.code, 'SIGN_IN');
  assert.equal(g.call(g.session, 'list').ok, true);
  g.clock.offset += 170 * 86400000;
  assert.equal(g.call(g.session, 'list').ok, true, 'used within 180 days');
  g.clock.offset += 170 * 86400000;
  assert.equal(g.call(g.session, 'list').ok, true, 'use keeps it alive');
  g.clock.offset += 182 * 86400000;
  assert.equal(g.call(g.session, 'list').error.code, 'SIGN_IN');
  const first = signIn(g);
  for (let i = 0; i < 20; i++) signIn(g);
  assert.equal(g.call(first, 'list').error.code, 'SIGN_IN');
  assert.equal(JSON.parse(g.props.get('SESSIONS')!).length, 20);
});

test('an unknown action on a signed-in device, and a crash, answer in plain words', () => {
  const g = ready();
  assert.equal(g.call(g.session, 'toString').error.code, 'BAD_REQUEST');
  g.ss.getSheetByName = () => { throw new Error('secret detail'); };
  const r = g.call(g.session, 'list');
  assert.equal(r.error.code, 'INTERNAL');
  assert.equal(r.error.message.includes('secret'), false);
});

// ---- photos

test('1.5 three photos make one receipt that needs finishing, with three photos', () => {
  const g = ready();
  const rid = id();
  for (const order of [1, 2, 3]) assert.deepEqual(g.call(g.session, 'photo.add', photo(rid, { order })), { ok: true, data: { saved: true } });
  const list = g.call(g.session, 'list').data;
  assert.equal(list.receipts.length, 1);
  assert.equal(list.receipts[0].receipt_id, rid);
  assert.deepEqual(list.photos.map((p: any) => [p.receipt_id, p.order, p.saved]), [[rid, 1, true], [rid, 2, true], [rid, 3, true]]);
  assert.deepEqual(col(g, 'Receipts', 'Status'), ['Needs finishing']);
  assert.deepEqual(col(g, 'Receipts', 'Photos'), [3]);
  assert.equal(g.files.filter((f) => f.parents.length).length, 3);
  const got = g.call(g.session, 'photo.get', { photo_id: list.photos[0].photo_id }).data;
  assert.deepEqual(got, { mime: 'image/png', base64: PNG });
  assert.equal(g.call(g.session, 'photo.get', { photo_id: id() }).error.code, 'NOT_FOUND');
});

test('1.6 a send that dies after Drive has the file: the retry finds it, one copy in Drive', () => {
  const g = ready();
  const p = photo(id());
  g.hooks.afterCreate = () => { throw new Error('execution killed'); };
  assert.equal(g.call(g.session, 'photo.add', p).error.code, 'PHOTO_FAILED');
  assert.equal(g.call(g.session, 'list').data.photos[0].saved, false, 'noted, not saved yet');
  g.hooks.afterCreate = undefined;
  assert.deepEqual(g.call(g.session, 'photo.add', p).data, { saved: true });
  assert.equal(g.files.filter((f) => f.name === p.photo_id).length, 1);
  assert.equal(g.call(g.session, 'list').data.photos[0].saved, true);
});

test('1.6 a second send while the first is still running does not make a second copy', () => {
  const g = ready();
  const p = photo(id());
  let during: any;
  g.hooks.beforeCreate = () => { g.hooks.beforeCreate = undefined; during = g.call(g.session, 'photo.add', p); };
  assert.equal(g.call(g.session, 'photo.add', p).ok, true);
  assert.equal(during.error.code, 'PHOTO_FAILED');
  assert.equal(g.files.filter((f) => f.name === p.photo_id).length, 1);
  assert.equal(data(g, 'Photos').length, 1);
});

test('Drive refuses: the photo is noted and the same send works later', () => {
  const g = ready();
  const p = photo(id());
  g.hooks.beforeCreate = () => { throw new Error('quota'); };
  assert.equal(g.call(g.session, 'photo.add', p).error.code, 'PHOTO_FAILED');
  assert.equal(g.lock.held, false);
  g.hooks.beforeCreate = undefined;
  assert.equal(g.call(g.session, 'photo.add', p).ok, true);
});

test('a photo deleted while it was being sent ends up in the trash', () => {
  const g = ready();
  const p = photo(id());
  g.hooks.beforeCreate = () => { g.hooks.beforeCreate = undefined; g.call(g.session, 'receipt.delete', { receipt_id: p.receipt_id }); };
  assert.deepEqual(g.call(g.session, 'photo.add', p).data, { saved: false });
  assert.equal(g.files.find((f) => f.name === p.photo_id)!.trashed, true);
  assert.equal(g.call(g.session, 'list').data.receipts.length, 0);
});

test('photo.add refuses what is not a picture or is too big', () => {
  const g = ready();
  for (const bad of [{ mime: 'text/html' }, { base64: '' }, { base64: 5 }, { photo_id: 'x' }, { base64: 'A'.repeat(14_000_000) }]) {
    assert.equal(g.call(g.session, 'photo.add', photo(id(), bad)).error.code, 'BAD_REQUEST');
  }
  assert.equal(data(g, 'Receipts').length, 0);
});

// ---- same request twice

test('1.7 the same photo.add, receipt.save and receipt.delete sent twice: same answer, done once', () => {
  const g = ready();
  const p = photo(id());
  const a1 = g.call(g.session, 'photo.add', p);
  assert.deepEqual(g.call(g.session, 'photo.add', p), a1);
  assert.equal(data(g, 'Photos').length, 1);
  assert.equal(g.files.filter((f) => f.name === p.photo_id).length, 1);

  const s = save(receipt({ receipt_id: p.receipt_id }), [item('Milk', 400), item('Bread', 750)]);
  const s1 = g.call(g.session, 'receipt.save', s);
  const s2 = g.call(g.session, 'receipt.save', s);
  assert.deepEqual(s2, s1);
  assert.equal(data(g, 'Receipts').length, 1);
  assert.equal(data(g, 'Items').length, 2);

  const d1 = g.call(g.session, 'receipt.delete', { receipt_id: p.receipt_id });
  assert.deepEqual(g.call(g.session, 'receipt.delete', { receipt_id: p.receipt_id }), d1);
  for (const name of ['Receipts', 'Items', 'Photos']) assert.equal(data(g, name).length, 0, name);
  assert.equal(g.files.find((f) => f.name === p.photo_id)!.trashed, true);
});

// ---- saving

test('1.8 a receipt with store, date, total and two rows, no photo', () => {
  const g = ready();
  const r = g.call(g.session, 'receipt.save', save(receipt(), [item('Milk', 400), item('Bread', 750)]));
  assert.equal(r.ok, true);
  const list = g.call(g.session, 'list').data;
  const got = list.receipts[0];
  assert.deepEqual([got.store, got.date, got.total_cents, got.extra_cents], ['Corner Market', '2026-11-30', 1250, 100]);
  assert.deepEqual(list.items.map((i: any) => [i.line, i.description, i.amount_cents, i.category]), [[1, 'Milk', 400, 'Groceries'], [2, 'Bread', 750, 'Groceries']]);
  assert.equal(typeof g.tab('Receipts').grid[1][3], 'number');
  assert.equal(list.categories.length, 12);
  assert.equal(list.sheet_url.startsWith('https://'), true);
});

test('1.10 no total, then no date: kept, Needs finishing, counted nowhere', () => {
  const g = ready();
  const noTotal = save(receipt({ total_cents: null, for: 'Split', paid_by: 'Sarah' }), [item('Milk', 400)]);
  const noDate = save(receipt({ date: '', for: 'Split', paid_by: 'Sarah' }), []);
  const whole = save(receipt({ for: 'Split', paid_by: 'Sarah' }), [item('Milk', 1150)]);
  for (const s of [noTotal, noDate, whole]) assert.equal(g.call(g.session, 'receipt.save', s).ok, true);
  assert.deepEqual(col(g, 'Receipts', 'Status'), ['Needs finishing', 'Needs finishing', 'Done']);
  assert.deepEqual(col(g, 'Receipts', 'Michael share'), ['', '', 6.25]);
  assert.deepEqual(col(g, 'Receipts', 'Owed'), ['', '', 6.25]);
  assert.deepEqual(col(g, 'Items', 'With tax and tip'), ['', 12.5]);
});

test('prices that do not add up never block a save; the difference becomes a Not matched row', () => {
  const g = ready();
  const r = save(receipt({ for: 'Michael', paid_by: 'Sarah', total_cents: 2000, extra_cents: null }), [item('Milk', 400), item('Coupon', -150), item('', 99999)]);
  assert.equal(g.call(g.session, 'receipt.save', r).ok, true);
  assert.deepEqual(col(g, 'Receipts', 'Status'), ['Check prices']);
  assert.deepEqual(col(g, 'Items', 'Kind'), ['item', 'item', 'item', 'not_matched']);
  assert.equal((col(g, 'Items', 'With tax and tip') as number[]).reduce((a, b) => a + Math.round(b * 100), 0), 2000);
  assert.equal(g.call(g.session, 'list').data.items.length, 3, 'the Not matched row is worked out, not read');
});

test('odd input is cleaned, never refused', () => {
  const g = ready();
  const r = save(receipt({ store: ' A\n\tB ', date: '2026-02-30', total_cents: 1e12, for: 'Bob', extra_cents: 1.5 }),
    [{ description: 'x', amount_cents: 'lots', category: 'Not matched' }, null, {}, item('', null)]);
  const res = g.call(g.session, 'receipt.save', r);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual([res.data.receipt.store, res.data.receipt.date, res.data.receipt.total_cents, res.data.receipt.for, res.data.receipt.extra_cents], ['A B', '', null, '', null]);
  assert.deepEqual(res.data.items.map((i: any) => [i.description, i.amount_cents, i.category]), [['x', null, 'Other']]);
});

test('1.11 deleting: last photo of an unfilled receipt takes the receipt, a filled one stays; files go to the trash', () => {
  const g = ready();
  const a = photo(id());
  const a2 = photo(a.receipt_id as string, { order: 2 });
  for (const p of [a, a2]) g.call(g.session, 'photo.add', p);
  assert.deepEqual(g.call(g.session, 'photo.delete', { photo_id: a.photo_id }).data, { receipt_deleted: false });
  assert.deepEqual(col(g, 'Receipts', 'Photos'), [1]);
  assert.deepEqual(g.call(g.session, 'photo.delete', { photo_id: a2.photo_id }).data, { receipt_deleted: true });
  assert.deepEqual(g.call(g.session, 'photo.delete', { photo_id: a2.photo_id }).data, { receipt_deleted: false });
  assert.equal(data(g, 'Receipts').length, 0);
  assert.equal(g.files.filter((f) => f.parents.length && f.trashed).length, 2);

  const b = photo(id());
  g.call(g.session, 'photo.add', b);
  g.call(g.session, 'receipt.save', save(receipt({ receipt_id: b.receipt_id }), []));
  assert.deepEqual(g.call(g.session, 'photo.delete', { photo_id: b.photo_id }).data, { receipt_deleted: false });
  assert.equal(data(g, 'Receipts').length, 1);
});

test('1.11 Drive refuses the trash: nothing is deleted', () => {
  const g = ready();
  const p = photo(id());
  g.call(g.session, 'photo.add', p);
  (g.ctx as any).Drive.Files.update = () => { throw new Error('backend error'); };
  assert.equal(g.call(g.session, 'receipt.delete', { receipt_id: p.receipt_id }).error.code, 'PHOTO_FAILED');
  assert.equal(g.call(g.session, 'photo.delete', { photo_id: p.photo_id }).error.code, 'PHOTO_FAILED');
  assert.equal(data(g, 'Photos').length, 1);
});

test('deleting one receipt leaves the rows of the others alone', () => {
  const g = ready();
  const saved = [1, 2, 3].map((n) => {
    const s = save(receipt({ store: 'Store ' + n }), [item('a' + n, 100), item('b' + n, 200)]);
    g.call(g.session, 'receipt.save', s);
    return s;
  });
  // Owner sorted the Items tab: rows of one receipt are no longer together.
  const grid = g.tab('Items').grid;
  grid.splice(1, grid.length - 1, ...[1, 3, 5, 2, 4, 6].map((i) => grid[i]));
  g.tab('Paid back').grid.push(['B1', String(saved[1].receipt.receipt_id), 5, '2026-11-30']);
  g.call(g.session, 'receipt.delete', { receipt_id: saved[1].receipt.receipt_id });
  assert.deepEqual(col(g, 'Receipts', 'Store'), ['Store 1', 'Store 3']);
  assert.deepEqual((col(g, 'Items', 'Description') as string[]).sort(), ['a1', 'a3', 'b1', 'b3']);
  // Its Paid back row stays, with no receipt on it (bug hunt L7): that money changed hands.
  assert.deepEqual(data(g, 'Paid back').map((r) => [r[0], r[1], r[2]]), [['B1', '', 5]]);
  // Saving again replaces that receipt's items only.
  g.call(g.session, 'receipt.save', save(receipt({ receipt_id: saved[0].receipt.receipt_id }), [item('only', 5)], saved[0].revision));
  assert.deepEqual((col(g, 'Items', 'Description') as string[]).sort(), ['a3', 'b3', 'only']);
});

test('a full tab grows, and the last row under the header can go', () => {
  const g = ready();
  g.tab('Receipts').setMaxRows(2);
  g.tab('Items').setMaxRows(2);
  const s = save(receipt(), [item('a', 1), item('b', 2)]);
  assert.equal(g.call(g.session, 'receipt.save', s).ok, true);
  g.tab('Receipts').setMaxRows(2);
  g.tab('Items').setMaxRows(3);
  assert.equal(g.call(g.session, 'receipt.delete', { receipt_id: s.receipt.receipt_id }).ok, true);
  assert.equal(data(g, 'Items').length, 0);
});

// ---- two devices

test('1.12 two saves at once keep both receipts: the second waits its turn and the lock is let go', () => {
  const g = ready();
  const other = signIn(g);
  const second = save(receipt({ store: 'Second' }), [item('b', 2)]);
  let during: any;
  g.hooks.onWrite = () => { g.hooks.onWrite = undefined; during = g.call(other, 'receipt.save', second); };
  assert.equal(g.call(g.session, 'receipt.save', save(receipt({ store: 'First' }), [item('a', 1)])).ok, true);
  assert.equal(during.ok, false, 'no write inside another write');
  assert.equal(g.call(other, 'receipt.save', second).ok, true);
  assert.deepEqual(col(g, 'Receipts', 'Store'), ['First', 'Second']);
  assert.deepEqual(col(g, 'Items', 'Description'), ['a', 'b']);
});

test('1.12 a stale save is told so and writes nothing; a save of a deleted receipt is told so', () => {
  const g = ready();
  const s = save(receipt({ store: 'One' }), []);
  g.call(g.session, 'receipt.save', s);
  const mine = save({ ...s.receipt, store: 'Two' }, [], s.revision);
  assert.equal(g.call(g.session, 'receipt.save', mine).ok, true);
  const r = g.call(g.session, 'receipt.save', save({ ...s.receipt, store: 'Three' }, [], s.revision));
  assert.equal(r.error.code, 'STALE');
  assert.deepEqual(col(g, 'Receipts', 'Store'), ['Two']);
  assert.equal(g.call(g.session, 'receipt.save', save(s.receipt, [], '')).error.code, 'STALE');
  g.call(g.session, 'receipt.delete', { receipt_id: s.receipt.receipt_id });
  assert.equal(g.call(g.session, 'receipt.save', save(s.receipt, [], mine.revision)).error.code, 'NOT_FOUND');
  assert.equal(data(g, 'Receipts').length, 0);
});

test('a save that dies half way loses nothing and sending it again puts it right', () => {
  const g = ready();
  const s = save(receipt(), [item('old', 1)]);
  g.call(g.session, 'receipt.save', s);
  let writes = 0;
  g.hooks.onWrite = () => { if (++writes === 2) throw new Error('killed'); };
  const again = save(s.receipt, [item('new', 2), item('newer', 3)], s.revision);
  assert.equal(g.call(g.session, 'receipt.save', again).error.code, 'INTERNAL');
  g.hooks.onWrite = undefined;
  assert.equal(g.call(g.session, 'receipt.save', again).ok, true);
  assert.deepEqual(col(g, 'Items', 'Description'), ['new', 'newer']);
});

// ---- the Sheet

const M0_RECEIPTS = ['Receipt ID', 'Date', 'Store', 'Total', 'Tax', 'Tip', 'Paid by', 'Split rule', 'Member 1 share', 'Member 2 share', 'Items', 'Categories', 'Photo', 'Photo file ID', 'Notes', 'Added by', 'Added at', 'Updated at'];
const M0_ITEMS = ['Item ID', 'Receipt ID', 'Date', 'Store', 'Line', 'Description', 'Qty', 'Unit price', 'Amount', 'Category', 'Assigned to', 'Member 1 share', 'Member 2 share'];
function m0(rows: string[]): FakeGoogle {
  const g = makeGoogle();
  g.ss.deleteSheet(g.tab('Sheet1'));
  g.ss.insertSheet('Settings').grid.push(['Key', 'Value', 'Notes'], ['schema_version', 1, ''], ['member_1_name', '', ''], ['member_1_email', 'x@example.com', ''],
    ['member_2_name', '', ''], ['member_2_email', '', ''], ['photo_folder_id', '', ''], ['google_client_id', '', ''], ['reader_model', 'claude-haiku-5-5', ''],
    ['reader_retry_model', 'claude-sonnet-5-5', ''], ['extract_rate_limit_per_hour', 60, ''], ['allowed_origin', '', '']);
  g.ss.insertSheet('Receipts').grid.push([...M0_RECEIPTS], ...rows.map((store) => [id(), new Date(), store, 0]));
  g.ss.insertSheet('Items').grid.push([...M0_ITEMS]);
  g.ss.insertSheet('Categories').grid.push(['Name', 'Keywords', 'Active'], ['Groceries', 'mine', true]);
  return g;
}
const dump = (g: FakeGoogle) => JSON.stringify(g.sheets.map((s) => [s.name, s.grid]));

test('1.13 a new Sheet, and M0 tabs with nothing but test rows, become schema 2; again changes nothing', () => {
  for (const g of [makeGoogle(), m0([]), m0(['TEST ROW (M0)', 'TEST ROW (M0)'])]) {
    const migrated = !!g.ss.getSheetByName('Settings');
    g.gas.setup();
    assert.deepEqual(g.sheets.map((s) => s.name).sort(), ['Categories', 'Items', 'Learned', 'Paid back', 'Photos', 'Receipts', 'Settings']);
    assert.equal(g.tab('Receipts').grid.length, 1);
    assert.equal(g.tab('Receipts').grid[0].length, 25);
    assert.equal(g.tab('Receipts').grid[0][15], 'Status');
    assert.equal(g.tab('Items').grid[0].length, 15);
    assert.deepEqual((col(g, 'Settings', 'Key') as string[]).sort(), ['photo_folder_id', 'read_limit_per_hour', 'reader_model', 'reader_retry_model', 'schema_version']);
    assert.equal(g.tab('Settings').grid.find((r) => r[0] === 'schema_version')![1], 2);
    assert.equal(data(g, 'Categories').length, migrated ? 1 : 12, 'categories already there are left alone');
    const folder = g.tab('Settings').grid.find((r) => r[0] === 'photo_folder_id')![1];
    assert.equal(g.files.length, 1);
    assert.equal(folder, g.files[0].id);
    const before = dump(g);
    assert.match(g.gas.setup(), /Nothing changed/);
    assert.equal(dump(g), before);
    assert.equal(g.files.length, 1);
  }
});

test('1.13 any other row: setup stops, changes nothing and says so', () => {
  const inReceipts = m0(['TEST ROW (M0)', 'Corner Market']);
  const inItems = m0(['TEST ROW (M0)']);
  inItems.tab('Items').grid.push([id(), id(), '', '', 1, 'Milk']);
  const strangePhotos = m0([]);
  strangePhotos.ss.insertSheet('Photos').grid.push(['Holiday', 'Place']);
  const newer = m0([]);
  newer.tab('Settings').grid[1][1] = 3;
  for (const g of [inReceipts, inItems, strangePhotos, newer]) {
    const before = dump(g);
    assert.throws(() => g.gas.setup(), /changed nothing/);
    assert.equal(dump(g), before);
    assert.equal(g.files.length, 0);
  }
});

test('1.13 setup on a working Sheet with receipts keeps them', () => {
  const g = ready();
  g.call(g.session, 'receipt.save', save(receipt(), [item('Milk', 400)]));
  const before = dump(g);
  g.gas.setup();
  assert.equal(dump(g), before);
  g.tab('Receipts').grid[0][2] = 'Shop';
  assert.throws(() => g.gas.setup(), /changed nothing/);
});

test('1.13 a renamed header stops every write and says which', () => {
  for (const [name, at, label] of [['Receipts', 2, 'Store'], ['Items', 4, 'Description'], ['Photos', 3, 'File ID'], ['Paid back', 2, 'Amount'], ['Settings', 1, 'Value']] as const) {
    const g = ready();
    const p = photo(id());
    g.call(g.session, 'photo.add', p);
    g.tab(name).grid[0][at] = 'Renamed';
    const before = dump(g);
    const files = JSON.stringify(g.files);
    for (const [action, payload] of [['receipt.save', save(receipt(), [item('a', 1)])], ['receipt.delete', { receipt_id: p.receipt_id }], ['photo.add', photo(id())], ['photo.delete', { photo_id: p.photo_id }]] as const) {
      const r = g.call(g.session, action, payload as Record<string, unknown>);
      assert.equal(r.error.code, 'SCHEMA_MISMATCH', name + ' ' + action);
      assert.match(r.error.message, new RegExp('"' + label + '" but is "Renamed"'));
    }
    assert.equal(dump(g), before);
    assert.equal(JSON.stringify(g.files), files);
  }
});

test('an M0 Sheet that has not been set up again is not written to', () => {
  const g = m0([]);
  g.gas.setPasscode_(PASS);
  const s = signIn(g);
  assert.equal(g.call(s, 'receipt.save', save(receipt(), [])).error.code, 'SCHEMA_MISMATCH');
});

test('1.14 text that looks like a formula, a date or a number stays the text it is', () => {
  const g = ready();
  for (const text of ['=HYPERLINK("http://x","y")', '+1 free', '-5 off', '@home', "'quoted", 'May 5', '3/4', '007', 'TRUE', '2026-01-01', '1e5']) {
    const r = receipt({ store: text });
    const res = g.call(g.session, 'receipt.save', save(r, [item(text, 100, { category: text })]));
    assert.equal(res.ok, true);
    const list = g.call(g.session, 'list').data;
    assert.equal(list.receipts.find((x: any) => x.receipt_id === r.receipt_id).store, text);
    const it = list.items.find((x: any) => x.receipt_id === r.receipt_id);
    assert.deepEqual([it.description, it.category], [text, text]);
  }
  for (const s of g.sheets) for (const row of s.grid) for (const v of row) assert.equal(typeof v === 'object' && 'formula' in v, false);
  for (const name of ['Receipts', 'Items']) for (const v of col(g, name, 'Store')) assert.equal(typeof v, 'string');
});

test('a cell the owner spoils in the Sheet makes the receipt Needs finishing, and other cells survive a photo change', () => {
  const g = ready();
  const s = save(receipt({ for: 'Sarah', paid_by: 'Sarah' }), [item('Milk', 1150)]);
  g.call(g.session, 'receipt.save', s);
  g.tab('Receipts').grid[1][3] = 'about ten';
  const r = g.call(g.session, 'list').data.receipts[0];
  assert.deepEqual([r.total_cents, r.unreadable], [null, true]);
  g.call(g.session, 'photo.add', photo(String(s.receipt.receipt_id)));
  assert.equal(g.tab('Receipts').grid[1][3], 'about ten');
  assert.deepEqual(col(g, 'Receipts', 'Status'), ['Needs finishing']);
});

// ---- Who owes and Mark as paid back (PLAN 3.2 to 3.4)

/** Who owes as the page works it out from the list. */
function owes(g: FakeGoogle, session: string) {
  const d = g.call(session, 'list').data;
  return { ...owing(d.receipts, byReceipt(d.items as (Item & { receipt_id: string })[]), d.paid_back), paid_back: d.paid_back as { batch_id: string; receipt_id: string; amount_cents: number }[] };
}
/** Mark as paid back exactly as the page does: what it showed, as one batch. */
function markBack(g: FakeGoogle, session: string, shown = owes(g, session), batch_id = id()) {
  return { batch_id, r: g.call(session, 'paid_back.add', { batch_id, rows: shown.open.map((o) => ({ receipt_id: o.receipt.receipt_id, still_owed: o.open })) }) };
}
const finished = (over: Record<string, unknown>, items: unknown[] = []) => save(receipt({ extra_cents: 0, ...over }), items);

test('3.2 the owed line is the receipts under it, whatever their dates; Mark as paid back clears it, Undo brings it back', () => {
  const g = ready();
  g.call(g.session, 'receipt.save', finished({ date: '2019-05-01', total_cents: 1001, for: 'Split', split_how: 'even', paid_by: 'Sarah' })); // M owes 501
  g.call(g.session, 'receipt.save', finished({ total_cents: 300, for: 'Sarah', paid_by: 'Michael' })); // S owes 300
  g.call(g.session, 'receipt.save', finished({ total_cents: 5000, for: 'Michael', paid_by: '' })); // nobody picked: no owed amount
  g.call(g.session, 'receipt.save', finished({ total_cents: 700, for: 'Michael', paid_by: 'Michael' }));
  let O = owes(g, g.session);
  assert.deepEqual([O.michaelOwes, O.sarahOwes, O.net, O.open.length], [501, 300, 201, 2]);
  const { batch_id, r } = markBack(g, g.session, O);
  assert.deepEqual(r.data, { added: 2 });
  assert.equal(data(g, 'Paid back').length, 2);
  O = owes(g, g.session);
  assert.deepEqual([O.net, O.open.length], [0, 0]);
  // The Receipts tab shows it too.
  const still = col(g, 'Receipts', 'Still owed').map(Number);
  assert.ok(still.every((v) => v === 0), JSON.stringify(still));
  // Sent twice (a retry after a lost answer): done once.
  assert.deepEqual(g.call(g.session, 'paid_back.add', { batch_id, rows: [{ receipt_id: O.paid_back[0]!.receipt_id, still_owed: O.paid_back[0]!.amount_cents }] }).data, { added: 1 });
  assert.equal(data(g, 'Paid back').length, 2);
  // Undo: the batch goes, the line comes back.
  assert.deepEqual(g.call(g.session, 'paid_back.undo', { batch_id }).data, { removed: 2 });
  assert.equal(owes(g, g.session).net, 201);
  assert.deepEqual(g.call(g.session, 'paid_back.undo', { batch_id }).data, { removed: 0 });
});

test('3.2 a receipt changed after it was paid back opens only the difference; paying that back adds a second row', () => {
  const g = ready();
  const s = finished({ total_cents: 1000, for: 'Split', split_how: 'even', paid_by: 'Sarah' });
  g.call(g.session, 'receipt.save', s);
  markBack(g, g.session);
  g.call(g.session, 'receipt.save', save({ ...s.receipt, total_cents: 1400 }, [], s.revision));
  let O = owes(g, g.session);
  assert.deepEqual(O.open.map((o) => [o.owed, o.paid, o.open]), [[700, 500, 200]]);
  markBack(g, g.session, O);
  O = owes(g, g.session);
  assert.equal(O.net, 0);
  assert.deepEqual(O.paid_back.map((p) => p.amount_cents).sort(), [200, 500]);
});

test('3.3 deleting receipts: an unpaid one takes exactly its amount; a paid-back one leaves the line as it is', () => {
  const g = ready();
  const a = finished({ total_cents: 900, for: 'Michael', paid_by: 'Sarah' }); // M owes 900
  const b = finished({ total_cents: 400, for: 'Sarah', paid_by: 'Michael' }); // S owes 400
  const c = finished({ total_cents: 250, for: 'Michael', paid_by: 'Sarah' }); // M owes 250, paid back below
  g.call(g.session, 'receipt.save', c);
  markBack(g, g.session);
  g.call(g.session, 'receipt.save', a);
  g.call(g.session, 'receipt.save', b);
  assert.equal(owes(g, g.session).net, 500);
  g.call(g.session, 'receipt.delete', { receipt_id: c.receipt.receipt_id });
  assert.equal(owes(g, g.session).net, 500, 'paid back already: no change');
  assert.deepEqual(data(g, 'Paid back').map((r) => r[1]), [''], 'its paid-back row stays, with no receipt on it');
  g.call(g.session, 'receipt.delete', { receipt_id: b.receipt.receipt_id });
  assert.equal(owes(g, g.session).net, 900, 'unpaid: exactly its 400 left');
});

test('3.3 deleting an item of a paid-back by-item receipt opens only the difference', () => {
  const g = ready();
  const r = receipt({ extra_cents: 0, total_cents: 1000, for: 'Split', split_how: 'by_item', paid_by: 'Sarah' });
  const s = save(r, [item('Shaver', 400, { for: 'Michael' }), item('Bread', 600, { for: 'Both' })]);
  g.call(g.session, 'receipt.save', s);
  assert.equal(owes(g, g.session).net, 700);
  markBack(g, g.session);
  // The shaver line is deleted; the printed total stays, so its 400 becomes the not-matched line, shared.
  g.call(g.session, 'receipt.save', save(r, [item('Bread', 600, { for: 'Both' })], s.revision));
  const O = owes(g, g.session);
  assert.deepEqual(O.open.map((o) => [o.owed, o.paid, o.open]), [[500, 700, -200]]);
  assert.equal(O.net, -200);
});

test('3.3 Undo of a batch whose receipt was deleted removes the rest and skips it', () => {
  const g = ready();
  const a = finished({ total_cents: 900, for: 'Michael', paid_by: 'Sarah' });
  const b = finished({ total_cents: 400, for: 'Michael', paid_by: 'Sarah' });
  g.call(g.session, 'receipt.save', a);
  g.call(g.session, 'receipt.save', b);
  const { batch_id } = markBack(g, g.session);
  g.call(g.session, 'receipt.delete', { receipt_id: a.receipt.receipt_id });
  assert.deepEqual(g.call(g.session, 'paid_back.undo', { batch_id }).data, { removed: 2 });
  const O = owes(g, g.session);
  assert.deepEqual([O.net, O.open.length], [400, 1]);
  assert.equal(data(g, 'Paid back').length, 0);
});

test('bug hunt L7: deleting a paid-back receipt leaves "Paid back" of its batch at what changed hands', () => {
  const g = ready();
  const a = finished({ total_cents: 4664, for: 'Michael', paid_by: 'Sarah' }); // Michael owes 46.64
  const b = finished({ total_cents: 2500, for: 'Sarah', paid_by: 'Michael' }); // Sarah owes 25.00
  g.call(g.session, 'receipt.save', a);
  g.call(g.session, 'receipt.save', b);
  assert.equal(owes(g, g.session).net, 2164);
  markBack(g, g.session);
  const history = () => batches(owes(g, g.session).paid_back as PaidBackRow[]).map((x) => x.net);
  assert.deepEqual(history(), [2164]);
  g.call(g.session, 'receipt.delete', { receipt_id: b.receipt.receipt_id });
  assert.deepEqual(history(), [2164], 'not 46.64: only 21.64 was paid');
  assert.equal(owes(g, g.session).net, 0);
  // A receipt made again with that id (a queued photo, say) does not pick up the old payment.
  g.call(g.session, 'receipt.save', b);
  assert.equal(owes(g, g.session).net, -2500);
});

test('3.4 two devices tap Yes, paid back together: one wins, the other is told and nothing is counted twice', () => {
  const g = ready();
  const other = signIn(g);
  g.call(g.session, 'receipt.save', finished({ total_cents: 900, for: 'Michael', paid_by: 'Sarah' }));
  g.call(g.session, 'receipt.save', finished({ total_cents: 300, for: 'Sarah', paid_by: 'Michael' }));
  const seenHere = owes(g, g.session);
  const seenThere = owes(g, other);
  assert.equal(markBack(g, g.session, seenHere).r.ok, true);
  const late = markBack(g, other, seenThere).r;
  assert.equal(late.error.code, 'STALE');
  assert.match(late.error.message, /other phone/);
  assert.equal(data(g, 'Paid back').length, 2);
  assert.equal(owes(g, other).net, 0);
});

test('3.4 a receipt changed on the other phone after this one showed Who owes: STALE, nothing written', () => {
  const g = ready();
  const s = finished({ total_cents: 900, for: 'Michael', paid_by: 'Sarah' });
  g.call(g.session, 'receipt.save', s);
  const shown = owes(g, g.session);
  g.call(g.session, 'receipt.save', save({ ...s.receipt, total_cents: 950 }, [], s.revision));
  assert.equal(markBack(g, g.session, shown).r.error.code, 'STALE');
  assert.equal(data(g, 'Paid back').length, 0);
  assert.equal(markBack(g, g.session).r.ok, true);
});

test('paid_back.add refuses anything odd and writes nothing', () => {
  const g = ready();
  const s = finished({ total_cents: 900, for: 'Michael', paid_by: 'Sarah' });
  g.call(g.session, 'receipt.save', s);
  const rid = s.receipt.receipt_id;
  for (const payload of [
    {}, { batch_id: id(), rows: [] }, { batch_id: 'x', rows: [{ receipt_id: rid, still_owed: 900 }] },
    { batch_id: id(), rows: [{ receipt_id: rid, still_owed: 0 }] }, { batch_id: id(), rows: [{ receipt_id: rid, still_owed: 9.5 }] },
    { batch_id: id(), rows: [{ receipt_id: rid, still_owed: '900' }] }, { batch_id: id(), rows: [{ receipt_id: 'nope', still_owed: 900 }] },
    { batch_id: id(), rows: [{ receipt_id: rid, still_owed: 900 }, { receipt_id: rid, still_owed: 900 }] },
  ]) assert.equal(g.call(g.session, 'paid_back.add', payload as Record<string, unknown>).error.code, 'BAD_REQUEST', JSON.stringify(payload));
  assert.equal(g.call(g.session, 'paid_back.add', { batch_id: id(), rows: [{ receipt_id: id(), still_owed: 900 }] }).error.code, 'STALE', 'no such receipt');
  assert.equal(g.call(g.session, 'paid_back.undo', { batch_id: 'x' }).error.code, 'BAD_REQUEST');
  assert.equal(data(g, 'Paid back').length, 0);
});

test('practice H1: a date stays as typed through save, list, save, list, whatever the Sheet and script time zones', () => {
  const zones: [string, string][] = [['America/Los_Angeles', 'America/New_York'], ['Asia/Tokyo', 'America/New_York'],
    ['America/New_York', 'Pacific/Auckland'], ['UTC', 'America/Los_Angeles'], ['America/New_York', 'America/New_York']];
  for (const [sheet, script] of zones) {
    const g = ready();
    g.zones.sheet = sheet;
    g.zones.script = script;
    const at = sheet + ' / ' + script;
    const r = finished({ date: '2026-12-02', total_cents: 1250, for: 'Michael', paid_by: 'Sarah' }, [item('Lamp', 1250)]);
    const listed = () => (g.call(g.session, 'list').data.receipts as { receipt_id: string; date: string; revision: string }[]).find((x) => x.receipt_id === r.receipt.receipt_id)!;
    assert.equal(g.call(g.session, 'receipt.save', r).ok, true, at);
    let got = listed();
    assert.equal(got.date, '2026-12-02', at + ': first list');
    // Changed elsewhere, the date untouched: sent back as it was listed.
    const again = g.call(g.session, 'receipt.save', save({ ...r.receipt, date: got.date, store: 'Corner Hardware' }, r.items, got.revision));
    assert.equal(again.ok, true, at + ' ' + JSON.stringify(again));
    got = listed();
    assert.equal(got.date, '2026-12-02', at + ': after the edit');
    assert.deepEqual(col(g, 'Items', 'Date'), ['2026-12-02'], at + ': the item rows too');
    // Rows written before this fix hold a date cell: read as the day the cell shows.
    const grid = g.tab('Receipts').grid;
    const dateAt = (grid[0] as string[]).indexOf('Date');
    grid[1]![dateAt] = g.makeDate(2026, 10, 15);
    assert.equal(listed().date, '2026-11-15', at + ': an old date cell');
    assert.equal(markBack(g, g.session).r.ok, true);
    const pb = g.tab('Paid back').grid;
    pb[1]![(pb[0] as string[]).indexOf('Date')] = g.makeDate(2026, 11, 2);
    assert.equal(g.call(g.session, 'list').data.paid_back[0].date, '2026-12-02', at + ': an old Paid back date cell');
  }
});
