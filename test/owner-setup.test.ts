// The owner's menu in the Sheet: Set up from a copy of the template, the publish steps and the Phone link.
// The real apps-script files over in-memory Google services (dev/fake-google.ts). Nothing here is a real address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGoogle, type FakeGoogle } from '../dev/fake-google.ts';
import { phoneLink } from '../src/shared/receipts.js';
import { connect } from '../src/connect.ts';

const PASS = 'teapot lantern otter quilt';
const NONCE = 'ab'.repeat(32);
const EXEC = 'https://script.google.com/macros/s/FAKE-deployment_789/exec';
const DEV = 'https://script.google.com/macros/s/FAKE-script-id/dev';

function quick(): FakeGoogle {
  const g = makeGoogle();
  Object.assign(g.ctx, { HASH_ROUNDS_MIN: 20, HASH_ROUNDS_MAX: 20 });
  return g;
}
/** A copy of the template, set up, with a passcode. */
function ownerCopy(): FakeGoogle {
  const g = quick();
  g.gas.menuSetup();
  assert.equal(g.gas.setPasscode_(PASS), '');
  return g;
}
const signIn = (g: FakeGoogle, passcode = PASS) => g.call('', 'sign_in', { passcode, nonce: NONCE });

test('the menu lists the owner\'s steps in order, and each one is a function of the script', () => {
  const g = quick();
  g.gas.onOpen();
  assert.deepEqual(g.ui.menu, [
    '1. Set up = menuSetup', '2. Set passcode = menuSetPasscode', '3. How to publish = menuPublishSteps', '4. Phone link = menuPhoneLink',
    'Set reader key = menuSetReaderKey',
  ]);
  for (const line of g.ui.menu) assert.equal(typeof g.gas[line.split(' = ')[1]!], 'function', line);
});

test('Set up from the menu makes the tabs and the folder, and says the next step in a box', () => {
  const g = quick();
  g.gas.menuSetup();
  assert.ok(g.ss.getSheetByName('Receipts') && g.ss.getSheetByName('Settings'));
  assert.equal(g.files.filter((f) => f.name === 'Receipt Logger photos').length, 1);
  assert.match(g.ui.alerts.at(-1)!, /Next: Receipt Logger > 2\. Set passcode\./);
  g.gas.menuSetup();
  assert.match(g.ui.alerts.at(-1)!, /Everything was already set up/);
  assert.equal(g.files.length, 1);
});

test('Set up that must stop says why in a box, and does not throw', () => {
  const g = quick();
  g.ss.insertSheet('Receipts').getRange(1, 1, 2, 2).setValues([['Not', 'ours'], ['a real', 'row']]);
  g.gas.menuSetup();
  assert.match(g.ui.alerts.at(-1)!, /Setup stopped and changed nothing/);
});

test('a copy that came with a passcode, devices or a key loses them at Set up; a set-up Sheet keeps its own', () => {
  const g = quick();
  // As if the template's script had been given a passcode and a key before it was copied.
  assert.equal(g.gas.setPasscode_('somebody else knows this'), '');
  g.gas.setReaderKey_('not-a-real-key-template');
  g.props.set('WEB_APP_URL', JSON.stringify('https://script.google.com/macros/s/FAKE-template/exec'));
  g.gas.menuSetup();
  assert.deepEqual([...g.props.keys()], ['SHEET_ID']);
  assert.match(g.ui.alerts.at(-1)!, /Cleared a passcode, devices or reader key that came with the copy/);
  assert.equal(signIn(g, 'somebody else knows this').error.code, 'WRONG_PASSCODE');

  // The household's own passcode survives Set up run again.
  assert.equal(g.gas.setPasscode_(PASS), '');
  g.gas.menuSetup();
  assert.equal(signIn(g).ok, true);
  assert.doesNotMatch(g.ui.alerts.at(-1)!, /Cleared/);
});

test('Round 13 L26: a copy of a Sheet that was set up loses the passcode, devices and key at Set up; the owner\'s re-run keeps them', () => {
  // The template, wrongly set up and given a passcode, a key and an address, then copied: tabs and properties came along.
  const g = quick();
  g.gas.menuSetup();
  assert.equal(g.gas.setPasscode_('the template passcode'), '');
  g.gas.setReaderKey_('not-a-real-key-template');
  g.props.set('WEB_APP_URL', JSON.stringify('https://script.google.com/macros/s/FAKE-template/exec'));
  g.sheetFile.id = 'FAKE-sheet-copy';
  g.service.url = null;

  // Before Set up in the copy, the later steps send the owner back to step 1 and change nothing.
  const before = [...g.props.entries()];
  g.gas.menuSetPasscode();
  assert.match(g.ui.alerts.at(-1)!, /Do step 1 first/);
  g.gas.menuSetReaderKey();
  assert.match(g.ui.alerts.at(-1)!, /Do step 1 first/);
  g.gas.menuPhoneLink();
  assert.match(g.ui.alerts.at(-1)!, /Do step 1 first/);
  assert.deepEqual([g.ui.prompts.length, g.ui.dialogs.length], [0, 0]);
  assert.deepEqual([...g.props.entries()], before);

  g.gas.menuSetup();
  assert.match(g.ui.alerts.at(-1)!, /Cleared a passcode, devices or reader key that came with the copy/);
  assert.deepEqual([...g.props.keys()], ['SHEET_ID']);
  assert.equal(signIn(g, 'the template passcode').error.code, 'WRONG_PASSCODE');

  // The copy's owner sets their own, and Set up run again keeps it.
  assert.equal(g.gas.setPasscode_(PASS), '');
  g.gas.menuSetup();
  assert.doesNotMatch(g.ui.alerts.at(-1)!, /Cleared/);
  assert.equal(signIn(g).ok, true);
});

test('Round 13 L26: a Sheet set up before the Sheet id was kept keeps its passcode when Set up runs again', () => {
  const g = ownerCopy();
  g.props.delete('SHEET_ID'); // as set up by an earlier version
  g.gas.menuSetup();
  assert.doesNotMatch(g.ui.alerts.at(-1)!, /Cleared/);
  assert.equal(signIn(g).ok, true);
  assert.equal(JSON.parse(g.props.get('SHEET_ID')!), 'FAKE-sheet-original');
});

test('How to publish lists the clicks: Web app, Execute as Me, Who has access Anyone, then Phone link', () => {
  const g = quick();
  g.gas.menuPublishSteps();
  const steps = g.ui.alerts.at(-1)!;
  for (const words of ['Extensions > Apps Script', 'New deployment', 'Web app', 'Execute as: Me', 'Who has access: Anyone', '4. Phone link']) {
    assert.ok(steps.includes(words), words);
  }
});

test('Phone link says which step is missing: Set up, then the passcode', () => {
  const g = quick();
  g.service.url = EXEC;
  g.gas.menuPhoneLink();
  assert.match(g.ui.alerts.at(-1)!, /1\. Set up/);
  g.gas.menuSetup();
  g.gas.menuPhoneLink();
  assert.match(g.ui.alerts.at(-1)!, /2\. Set passcode/);
  assert.equal(g.ui.dialogs.length, 0);
});

test('Phone link, published: the link opens the page connected to this script, with a Copy button', () => {
  const g = ownerCopy();
  g.service.url = EXEC;
  g.service.deployedAt = EXEC;
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 0);
  const d = g.ui.dialogs.at(-1)!;
  assert.equal(d.title, 'Phone link');
  assert.ok(d.html.includes('value="' + phoneLink(EXEC) + '"'));
  assert.match(d.html, /<button id="copy"/);
  assert.match(d.html, /in person, never in a message/);
  assert.doesNotMatch(d.html, /did not answer/);
  assert.ok(!d.html.includes(PASS));
  // What the phone does with it.
  const link = /value="([^"]+)"/.exec(d.html)![1]!;
  assert.equal(connect(link, null, 'PASTE_APPS_SCRIPT_URL_HERE', () => true).url, EXEC);
});

test('Phone link, not published yet: it asks for the Web app URL, refuses a test address, and keeps a good one', () => {
  const g = ownerCopy();
  g.service.deployedAt = EXEC;
  g.ui.answers = [DEV, 'not an address', '  ' + EXEC + '  '];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 3);
  assert.match(g.ui.prompts[0]!, /3\. How to publish/);
  assert.match(g.ui.prompts[1]!, /ends with \/exec/);
  assert.ok(g.ui.dialogs.at(-1)!.html.includes(phoneLink(EXEC)));
  // Next time it needs nothing pasted.
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 3);
  assert.equal(g.ui.dialogs.length, 2);
});

test('Phone link: Google naming only the test address, or refusing to say, is the same as not knowing', () => {
  for (const setUp of [(g: FakeGoogle) => { g.service.url = DEV; }, (g: FakeGoogle) => { g.service.getUrlThrows = true; }]) {
    const g = ownerCopy();
    setUp(g);
    g.service.deployedAt = EXEC;
    g.ui.answers = [EXEC];
    g.gas.menuPhoneLink();
    assert.equal(g.ui.prompts.length, 1);
    assert.ok(g.ui.dialogs.at(-1)!.html.includes(phoneLink(EXEC)));
  }
});

test('Phone link: Cancel shows nothing', () => {
  const g = ownerCopy();
  g.ui.answers = [null];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.dialogs.length, 0);
});

test('Phone link: an address that does not answer as Anyone still shows the link, with what to check', () => {
  const g = ownerCopy();
  g.service.url = EXEC; // deployed, but only for signed-in Google accounts: the fetch gets a sign-in page
  g.gas.menuPhoneLink();
  const d = g.ui.dialogs.at(-1)!;
  assert.ok(d.html.includes(phoneLink(EXEC)));
  assert.match(d.html, /did not answer as the published script.*Who has access: Anyone/);
  assert.ok(g.log.includes('webapp.fetch'));
});

test('the dialog escapes what it shows', () => {
  const html = makeGoogle().gas.phoneLinkHtml_('x"><script>alert(1)</script>', '<b>');
  assert.ok(!html.includes('"><script>alert'));
  assert.ok(html.includes('x&quot;&gt;&lt;script&gt;'));
  assert.ok(html.includes('&lt;b&gt;'));
});
