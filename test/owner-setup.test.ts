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
/** What getService().getUrl() gave in a real copy: an /exec address that is not the deployment and answers 404. */
const DEAD = 'https://script.google.com/macros/s/FAKE-head-id/exec';
const OTHER = 'https://script.google.com/macros/s/FAKE-other-deployment/exec';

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

test('How to publish lists the clicks: Web app, Execute as Me, Who has access Anyone, copy the Web app URL, then Phone link', () => {
  const g = quick();
  g.gas.menuPublishSteps();
  const steps = g.ui.alerts.at(-1)!;
  for (const words of ['Extensions > Apps Script', 'New deployment', 'Web app', 'Execute as: Me', 'Who has access: Anyone',
    'Copy the Web app URL', 'Manage deployments', '4. Phone link']) {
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

/** The one link the dialog shows, and that it shows no warning. */
function shownLink(g: FakeGoogle): string {
  const d = g.ui.dialogs.at(-1)!;
  assert.equal(d.title, 'Phone link');
  assert.doesNotMatch(d.html, /did not answer|b3261e/);
  return /value="([^"]+)"/.exec(d.html)![1]!;
}
const NOTE = /Could not check this address from the Sheet\. Open the link on your phone; if it says not connected, check Deploy &gt; Manage deployments: Who has access must be Anyone\./;
const kept = (g: FakeGoogle) => JSON.parse(g.props.get('WEB_APP_URL') ?? 'null') as string | null;

test('Phone link, published: Google\'s address answers, so the link opens the page connected to this script, with a Copy button', () => {
  const g = ownerCopy();
  g.service.url = EXEC;
  g.service.deployedAt = EXEC;
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 0);
  const d = g.ui.dialogs.at(-1)!;
  assert.ok(d.html.includes('value="' + phoneLink(EXEC) + '"'));
  assert.match(d.html, /<button id="copy"/);
  assert.match(d.html, /in person, never in a message/);
  assert.ok(!d.html.includes(PASS));
  assert.equal(kept(g), EXEC);
  // It asked the address the way the page does, as a stranger: POST whoami, answered SIGN_IN.
  assert.deepEqual(g.service.requests.map((r) => [r.url, r.method, JSON.parse(r.payload).action]), [[EXEC, 'post', 'whoami']]);
  // What the phone does with it.
  assert.equal(connect(shownLink(g), null, 'PASTE_APPS_SCRIPT_URL_HERE', () => true).url, EXEC);
});

test('Phone link: Google\'s address is dead (seen on a real copy), so it asks for the Web app URL and shows no link until one answers', () => {
  const g = ownerCopy();
  g.service.url = DEAD;
  g.service.deployedAt = EXEC;
  g.ui.answers = [EXEC];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 1);
  assert.match(g.ui.prompts[0]!, /did not answer as the published script, so there is no link yet/);
  assert.match(g.ui.prompts[0]!, /Extensions > Apps Script, then Deploy > Manage deployments.*Copy under Web app URL/);
  assert.equal(shownLink(g), phoneLink(EXEC));
  assert.doesNotMatch(g.ui.dialogs.at(-1)!.html, NOTE);
  assert.ok(!g.ui.dialogs.some((d) => d.html.includes(encodeURIComponent(DEAD)) || d.html.includes(DEAD)));
  assert.equal(kept(g), EXEC);
  // Next time the pasted address wins over Google's, and nothing is asked.
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 1);
  assert.equal(shownLink(g), phoneLink(EXEC));
});

const pastedMark = (g: FakeGoogle) => g.props.get('WEB_APP_URL_PASTED') ?? null;

test('Phone link: a pasted address of the right shape that the Sheet cannot check is kept, marked and shown, with one calm line', () => {
  const g = ownerCopy();
  g.service.url = DEAD;
  g.service.deployedAt = EXEC; // the pasted OTHER does not answer the fetch, as if a fetch to its own /exec never works
  g.ui.answers = [OTHER];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 1);
  assert.equal(shownLink(g), phoneLink(OTHER));
  assert.match(g.ui.dialogs.at(-1)!.html, NOTE);
  assert.match(g.ui.dialogs.at(-1)!.html, /<button id="other"[^>]*>Use another address<\/button>/);
  assert.equal(kept(g), OTHER);
  assert.equal(pastedMark(g), '1');
  assert.ok(g.service.requests.some((r) => r.url === OTHER), 'it did try to check it');
});

test('Phone link: a marked pasted address is trusted on later runs, shown with the calm line and not asked for again', () => {
  const g = ownerCopy();
  g.service.url = DEAD;
  g.service.deployedAt = EXEC;
  g.ui.answers = [OTHER];
  g.gas.menuPhoneLink();
  for (let run = 0; run < 2; run++) {
    g.gas.menuPhoneLink();
    assert.equal(g.ui.prompts.length, 1, 'nothing asked again');
    assert.equal(shownLink(g), phoneLink(OTHER));
    assert.match(g.ui.dialogs.at(-1)!.html, NOTE);
    assert.equal(kept(g), OTHER);
    assert.equal(pastedMark(g), '1');
  }
});

test('Phone link: "Use another address" forgets a trusted address; a new paste that passes clears the mark', () => {
  const g = ownerCopy();
  g.service.url = DEAD;
  g.service.deployedAt = EXEC;
  g.ui.answers = [OTHER];
  g.gas.menuPhoneLink();
  assert.match(g.ui.dialogs.at(-1)!.html, /google\.script\.run[^<]*\.phoneLinkForgetAddress\(\)/);
  g.gas.phoneLinkForgetAddress();
  assert.deepEqual([kept(g), pastedMark(g)], [null, null]);
  g.ui.answers = [EXEC];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 2);
  assert.equal(shownLink(g), phoneLink(EXEC));
  assert.doesNotMatch(g.ui.dialogs.at(-1)!.html, NOTE);
  assert.doesNotMatch(g.ui.dialogs.at(-1)!.html, /Use another address/);
  assert.deepEqual([kept(g), pastedMark(g)], [EXEC, null]);
  // Checked, not marked: if it stops answering, it is asked for again.
  g.service.deployedAt = '';
  g.ui.answers = [null];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 3);
  assert.match(g.ui.prompts[2]!, /did not answer as the published script/);
});

test('Phone link: the mark goes when Google gives a different address that passes, or the trusted one starts to answer', () => {
  // Google's address, different from the trusted paste, answers: it replaces the paste and the mark goes.
  const g = ownerCopy();
  g.service.url = DEAD;
  g.service.deployedAt = EXEC;
  g.ui.answers = [OTHER];
  g.gas.menuPhoneLink();
  g.service.url = EXEC;
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 1);
  assert.equal(shownLink(g), phoneLink(EXEC));
  assert.doesNotMatch(g.ui.dialogs.at(-1)!.html, NOTE);
  assert.deepEqual([kept(g), pastedMark(g)], [EXEC, null]);

  // The trusted paste itself starts to answer: no note, no mark.
  const h = ownerCopy();
  h.service.deployedAt = EXEC;
  h.ui.answers = [OTHER];
  h.gas.menuPhoneLink();
  assert.equal(pastedMark(h), '1');
  h.service.deployedAt = OTHER;
  h.gas.menuPhoneLink();
  assert.equal(shownLink(h), phoneLink(OTHER));
  assert.doesNotMatch(h.ui.dialogs.at(-1)!.html, NOTE);
  assert.equal(pastedMark(h), null);
});

test('Phone link: a wrongly shaped or test address is refused and not kept; a checked one has no note', () => {
  const g = ownerCopy();
  g.service.url = DEAD;
  g.service.deployedAt = EXEC;
  g.ui.answers = [DEV, 'https://evil.example/macros/s/FAKE-x/exec', 'script.google.com/macros/s/FAKE-x/exec', null];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 4);
  for (const p of g.ui.prompts.slice(1)) assert.match(p, /That is not a Web app URL\. It ends with \/exec/);
  assert.equal(g.ui.dialogs.length, 0);
  assert.equal(kept(g), null);
  g.ui.answers = [EXEC];
  g.gas.menuPhoneLink();
  assert.equal(shownLink(g), phoneLink(EXEC));
  assert.doesNotMatch(g.ui.dialogs.at(-1)!.html, NOTE);
});

test('Phone link, deployed for signed-in Google accounts only: Google\'s address gives no link by itself; pasted, it shows with the note', () => {
  const g = ownerCopy();
  g.service.url = EXEC; // the fetch gets a Google sign-in page, not our answer
  g.ui.answers = [null];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 1);
  assert.match(g.ui.prompts[0]!, /did not answer/);
  assert.equal(g.ui.dialogs.length, 0);
  const fetches = g.service.requests.length;
  g.ui.answers = [EXEC];
  g.gas.menuPhoneLink();
  assert.equal(shownLink(g), phoneLink(EXEC));
  assert.match(g.ui.dialogs.at(-1)!.html, NOTE);
  assert.equal(g.service.requests.length, fetches + 1, 'the pasted address, just checked, is not fetched again');
});

test('Phone link, not published yet: it asks for the Web app URL, refuses a test address, and keeps a good one', () => {
  const g = ownerCopy();
  g.service.deployedAt = EXEC;
  g.ui.answers = [DEV, 'not an address', '  ' + EXEC + '  '];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 3);
  assert.match(g.ui.prompts[0]!, /3\. How to publish/);
  assert.doesNotMatch(g.ui.prompts[0]!, /did not answer/); // nothing was known, so nothing failed
  assert.match(g.ui.prompts[1]!, /ends with \/exec/);
  assert.equal(shownLink(g), phoneLink(EXEC));
  // Next time it needs nothing pasted.
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 3);
  assert.equal(g.ui.dialogs.length, 2);
});

test('Phone link: a kept address that stopped answering (a new deployment) is asked for again and replaced', () => {
  const g = ownerCopy();
  g.service.deployedAt = EXEC;
  g.ui.answers = [EXEC];
  g.gas.menuPhoneLink();
  assert.equal(kept(g), EXEC);
  g.service.deployedAt = OTHER; // the owner archived that deployment and made a new one
  g.ui.answers = [OTHER];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.prompts.length, 2);
  assert.match(g.ui.prompts[1]!, /did not answer as the published script/);
  assert.equal(shownLink(g), phoneLink(OTHER));
  assert.equal(kept(g), OTHER);
});

test('Phone link: Google naming only the test address, or refusing to say, is the same as not knowing', () => {
  for (const setUp of [(g: FakeGoogle) => { g.service.url = DEV; }, (g: FakeGoogle) => { g.service.getUrlThrows = true; }]) {
    const g = ownerCopy();
    setUp(g);
    g.service.deployedAt = EXEC;
    g.ui.answers = [EXEC];
    g.gas.menuPhoneLink();
    assert.equal(g.ui.prompts.length, 1);
    assert.doesNotMatch(g.ui.prompts[0]!, /did not answer/);
    assert.equal(shownLink(g), phoneLink(EXEC));
  }
});

test('Phone link: Cancel shows nothing', () => {
  const g = ownerCopy();
  g.ui.answers = [null];
  g.gas.menuPhoneLink();
  assert.equal(g.ui.dialogs.length, 0);
});

test('the dialog escapes what it shows', () => {
  const html = makeGoogle().gas.phoneLinkHtml_('x"><script>alert(1)</script>', '<b>');
  assert.ok(!html.includes('"><script>alert'));
  assert.ok(html.includes('x&quot;&gt;&lt;script&gt;'));
  assert.ok(html.includes('&lt;b&gt;'));
});
