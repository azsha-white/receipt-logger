// Connecting a phone to the household's script: the owner's phone link, what the phone keeps, and what it refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bareAddress, connect, CONNECT_KEY, forgetHousehold, type Store } from '../src/connect.ts';
import { isScriptUrl, PAGE_URL, phoneLink } from '../src/shared/receipts.js';

// Made-up deployment ids: nothing real is ever in this repository.
const A = 'https://script.google.com/macros/s/FAKE-household-one_123/exec';
const B = 'https://script.google.com/macros/s/FAKE-household-two_456/exec';
const PLACEHOLDER = 'PASTE_APPS_SCRIPT_URL_HERE';
const PAGE = PAGE_URL;
const withQuery = (url: string, hash = '') => PAGE + '?connect=' + encodeURIComponent(url) + hash;

class FakeStore implements Store {
  map = new Map<string, string>();
  constructor(init: Record<string, string> = {}) { for (const [k, v] of Object.entries(init)) this.map.set(k, v); }
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
const never = () => { throw new Error('askSwitch should not be asked'); };

test('the phone link connects: kept on the phone, the hash leaves the address, the address carries the script', () => {
  const store = new FakeStore();
  const c = connect(phoneLink(A), store, PLACEHOLDER, never);
  assert.deepEqual(c, { url: A, from: 'link', address: withQuery(A), switched: false });
  assert.equal(store.getItem(CONNECT_KEY), A);
  assert.equal(new URL(c.address!).hash, '');
});

test('the link the script makes is the page with #connect=, and the page reads it back', () => {
  assert.equal(phoneLink(A), PAGE + '#connect=' + A);
  assert.equal(connect(phoneLink(A), new FakeStore(), PLACEHOLDER, never).url, A);
  // A messenger that escapes the link changes nothing.
  assert.equal(connect(PAGE + '#connect=' + encodeURIComponent(A), new FakeStore(), PLACEHOLDER, never).url, A);
});

test('a reload, an update reload and the bare page all keep the connection', () => {
  const store = new FakeStore();
  const first = connect(phoneLink(A), store, PLACEHOLDER, never);
  // "Update available" reloads the same address.
  assert.deepEqual(connect(first.address!, store, PLACEHOLDER, never), { url: A, from: 'device', address: null, switched: false });
  // The page opened without anything in its address: the phone remembers, and the address shows it again.
  assert.deepEqual(connect(PAGE, store, PLACEHOLDER, never), { url: A, from: 'device', address: withQuery(A), switched: false });
  // A screen in the hash stays.
  assert.equal(connect(PAGE + '#home', store, PLACEHOLDER, never).address, withQuery(A, '#home'));
  assert.equal(connect(withQuery(A, '#receipt-01ABC'), store, PLACEHOLDER, never).address, null);
});

test('an iPhone Home Screen app starts with empty storage: the address it was added from connects it', () => {
  const homeScreen = new FakeStore();
  const c = connect(withQuery(A), homeScreen, PLACEHOLDER, never);
  assert.deepEqual(c, { url: A, from: 'address', address: null, switched: false });
  assert.equal(homeScreen.getItem(CONNECT_KEY), A);
});

test('Add to Home Screen saves an address that names the script, whatever screen is open', () => {
  // The Home Screen app opens with the address it was added from (the manifest has no start_url) and empty storage.
  const store = new FakeStore();
  const shown = connect(phoneLink(A), store, PLACEHOLDER, never).address!;
  // Moving between screens changes only the hash (history.pushState('#form-01ABC')), so ?connect= stays.
  for (const screen of ['#home', '#add', '#form-01ABC', '#receipt-01ABC']) {
    const added = new URL(screen, shown).href;
    assert.deepEqual(connect(added, new FakeStore(), PLACEHOLDER, never), { url: A, from: 'address', address: null, switched: false }, screen);
  }
  // A later visit without anything in its address puts it back before anyone can add the icon.
  assert.equal(new URL(connect(PAGE, store, PLACEHOLDER, never).address!).searchParams.get('connect'), A);
});

test('blocked storage: the link still connects this visit, and the address carries it to the next', () => {
  const c = connect(phoneLink(A), null, PLACEHOLDER, never);
  assert.equal(c.url, A);
  assert.equal(connect(c.address!, null, PLACEHOLDER, never).url, A);
});

test('anything that is not a script address is refused and taken out of the address', () => {
  const bad = [
    'https://evil.example/macros/s/x/exec',
    'http://script.google.com/macros/s/FAKE-x/exec',
    'https://script.google.com/macros/s/FAKE-x/dev',
    'https://script.google.com.evil.example/macros/s/FAKE-x/exec',
    'https://script.google.com/macros/s/FAKE-x/exec?x=1',
    'https://script.google.com/macros/s/FAKE-x/exec/more',
    'https://script.google.com/macros/s/../exec',
    'https://user@script.google.com/macros/s/FAKE-x/exec',
    'javascript:alert(1)',
    '',
    '%E0%A4%A',
  ];
  for (const url of bad) {
    assert.equal(isScriptUrl(url), false, url);
    const store = new FakeStore();
    const c = connect(PAGE + '#connect=' + url, store, PLACEHOLDER, never);
    assert.deepEqual({ url: c.url, from: c.from }, { url: '', from: 'none' }, url);
    assert.equal(c.address, PAGE, url);
    assert.equal(store.getItem(CONNECT_KEY), null, url);
    const q = connect(PAGE + '?connect=' + encodeURIComponent(url), new FakeStore(), PLACEHOLDER, never);
    assert.deepEqual({ url: q.url, address: q.address }, { url: '', address: PAGE }, url);
  }
  // A bad link does not undo a good connection.
  const store = new FakeStore({ [CONNECT_KEY]: A });
  assert.equal(connect(PAGE + '#connect=https://evil.example/exec', store, PLACEHOLDER, never).url, A);
  assert.equal(store.getItem(CONNECT_KEY), A);
  // Junk kept on the phone is ignored.
  assert.equal(connect(PAGE, new FakeStore({ [CONNECT_KEY]: 'https://evil.example/exec' }), PLACEHOLDER, never).url, '');
});

test('a Google Workspace script address is accepted', () => {
  const W = 'https://script.google.com/a/macros/example.org/s/FAKE-work_1/exec';
  assert.equal(isScriptUrl(W), true);
  assert.equal(connect(phoneLink(W), new FakeStore(), PLACEHOLDER, never).url, W);
});

test('src/config.ts comes last, for developers, and never goes into the address', () => {
  assert.deepEqual(connect(PAGE, new FakeStore(), PLACEHOLDER, never), { url: '', from: 'none', address: null, switched: false });
  assert.deepEqual(connect(PAGE, new FakeStore(), B, never), { url: B, from: 'config', address: null, switched: false });
  assert.equal(connect(PAGE, new FakeStore({ [CONNECT_KEY]: A }), B, never).url, A);
  // A link to another script than config's asks, like one to another kept script (next tests).
  assert.deepEqual(connect(phoneLink(A), new FakeStore(), B, () => true), { url: A, from: 'link', address: withQuery(A), switched: true });
  assert.deepEqual(connect(phoneLink(B), new FakeStore(), B, never), { url: B, from: 'link', address: withQuery(B), switched: false });
});

/** What client.ts does with a connection: a switch forgets the old household's session, typing and photos. */
function load(href: string, store: FakeStore, config: string, answer: boolean) {
  let asked = 0, dropped = 0;
  const c = connect(href, store, config, () => { asked++; return answer; });
  if (c.switched) forgetHousehold(store, false, () => { dropped++; });
  return { ...c, asked, dropped };
}
const householdA = () => ({ 'receipt-logger.session': 'tokA', 'receipt-logger.drafts': '{"r1":{}}', 'receipt-logger.view': '{}' });

test('Round 13 M1: a device on src/config.ts asks before a link to another script, and a switch drops its session, typing and photos', () => {
  // No: it stays on config's script with everything it had, and keeps no address of its own.
  const stay = new FakeStore(householdA());
  const no = load(phoneLink(B), stay, A, false);
  assert.deepEqual([no.url, no.from, no.address, no.switched, no.asked, no.dropped], [A, 'config', PAGE, false, 1, 0]);
  assert.equal(stay.getItem('receipt-logger.session'), 'tokA');
  assert.equal(stay.getItem(CONNECT_KEY), null);

  // Yes: exactly like switching from a kept script.
  const go = new FakeStore(householdA());
  const yes = load(phoneLink(B), go, A, true);
  assert.deepEqual([yes.url, yes.from, yes.switched, yes.asked, yes.dropped], [B, 'link', true, 1, 1]);
  assert.deepEqual([...go.map.keys()], [CONNECT_KEY]);
  assert.equal(go.getItem(CONNECT_KEY), B);
  const kept = new FakeStore({ [CONNECT_KEY]: A, ...householdA() });
  const fromKept = load(phoneLink(B), kept, PLACEHOLDER, true);
  assert.deepEqual([fromKept.switched, fromKept.dropped, [...kept.map.keys()]], [true, 1, [CONNECT_KEY]]);

  // A ?connect= address to another script than config's asks too (an icon or a crafted address).
  const viaAddress = new FakeStore(householdA());
  const q = load(withQuery(B), viaAddress, A, false);
  assert.deepEqual([q.url, q.from, q.asked, viaAddress.getItem('receipt-logger.session')], [A, 'config', 1, 'tokA']);
  // The same script as config's: nothing to ask, nothing dropped.
  const same = new FakeStore(householdA());
  const s = load(phoneLink(A), same, A, false);
  assert.deepEqual([s.url, s.from, s.switched, s.asked, same.getItem('receipt-logger.session')], [A, 'link', false, 0, 'tokA']);
});

test('Round 13 M1: a link on a device whose kept address is unreadable, or that holds a session with no address, drops them without asking', () => {
  const broken = new FakeStore({ [CONNECT_KEY]: 'not a script address', ...householdA() });
  const b = load(phoneLink(B), broken, PLACEHOLDER, false);
  assert.deepEqual([b.url, b.switched, b.asked, b.dropped, [...broken.map.keys()]], [B, true, 0, 1, [CONNECT_KEY]]);
  const orphan = new FakeStore(householdA());
  const o = load(phoneLink(B), orphan, PLACEHOLDER, false);
  assert.deepEqual([o.url, o.switched, o.asked, [...orphan.map.keys()]], [B, true, 0, [CONNECT_KEY]]);
  // A fresh phone has nothing to drop.
  const fresh = load(phoneLink(B), new FakeStore(), PLACEHOLDER, false);
  assert.deepEqual([fresh.switched, fresh.dropped], [false, 0]);
});

test('a link to another household asks first; yes switches, no keeps the old one', () => {
  let asked = 0;
  const yes = () => { asked++; return true; };
  const no = () => { asked++; return false; };
  const store = new FakeStore({ [CONNECT_KEY]: A });
  assert.deepEqual(connect(phoneLink(A), store, PLACEHOLDER, never), { url: A, from: 'link', address: withQuery(A), switched: false });
  assert.deepEqual(connect(phoneLink(B), store, PLACEHOLDER, no), { url: A, from: 'device', address: withQuery(A), switched: false });
  assert.equal(store.getItem(CONNECT_KEY), A);
  assert.deepEqual(connect(phoneLink(B), store, PLACEHOLDER, yes), { url: B, from: 'link', address: withQuery(B), switched: true });
  assert.equal(store.getItem(CONNECT_KEY), B);
  assert.equal(asked, 2);
  // An old Home Screen icon with ?connect=A does not move the phone back, and does not ask.
  assert.equal(connect(withQuery(A), store, PLACEHOLDER, never).url, B);
});

test('forgetting: the household\'s session, typing and waiting photos go; other sites\' keys stay', () => {
  const kept = { [CONNECT_KEY]: A, 'receipt-logger.session': 'f'.repeat(64), 'receipt-logger.drafts': '{}', 'receipt-logger.view': '{}', 'other.app': 'x' };
  let dropped = 0;
  const store = new FakeStore(kept);
  forgetHousehold(store, false, () => { dropped++; });
  assert.deepEqual([...store.map.keys()].sort(), ['other.app', CONNECT_KEY]);
  forgetHousehold(store, true, () => { dropped++; });
  assert.deepEqual([...store.map.keys()], ['other.app']);
  assert.equal(dropped, 2);
  // No storage and no IndexedDB: nothing to forget, and no error.
  forgetHousehold(null, true, () => { throw new Error('no IndexedDB'); });
});

test('the bare page address has no script and no screen', () => {
  assert.equal(bareAddress(withQuery(A, '#home')), PAGE);
  assert.equal(bareAddress(PAGE + '?fake=ok&connect=x#receipt-1'), PAGE + '?fake=ok');
});
