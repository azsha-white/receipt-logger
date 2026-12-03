// The screens: the list underneath, and what opens on top of it (add, form, receipt, saved).
import { button, h, longDay, placeToast, shortDay, title, toast, today } from './dom.ts';
import { CallError, canForget, forgetSheet, isSetUp, isSignedIn, signIn } from './client.ts';
import {
  addPhotos, categories, catchUp, deletePhoto, deleteReceipt, draftFor, dropDraft, hasReplaced, isAllThereIs, isReading, isUnread, itemsOf, keepDraft, newId, onChange,
  itemsByReceipt, markPaidBack, photosOf, pictureOf, queue, readReceipt, readStateOf, rebase, receiptOf, refresh, retake, rows, S, saveDraft, typeInstead, undoPaidBack,
  readingDraft, storeRefill, undoRetake, untouched,
  type Row, type ShownPhoto,
} from './state.ts';
import {
  batches, counted, finder, isPreset, netText, owing, partOf, range, rangeText, report, WHEN, type Counted, type Person, type Preset, type Report,
} from './report.ts';
import {
  amountProblem, asDollars, badAmounts, blankItem, misreadTotal, dayAdded, doubtfulItem, dropMark, fillFromReading, learnedCount, readBefore, useRead, fixFor, giveItem, hasItems, isBadAmount, kept, moneyOf, needsPayer, noDateRead, offeredTotal, readBy, readingOf, readStatus,
  stillMissing, type Draft, type DraftItem,
} from './draft.ts';
import { choice, owesLine, whoseBlock } from './whose.ts';
import { pose, tibia, topBanner } from './art.ts';
import { categoryTotals, findDuplicate, formatMoney, isDay, MAX_READ_PHOTOS, NOT_MATCHED, owedOf, settle, splitOff, statusOf, type Receipt } from './shared/receipts.js';

const app = document.getElementById('app')!;
const sheet = document.getElementById('sheet') as HTMLDialogElement;

// ---- moving around: what is on top is in the address, so Back closes it

type Place = { name: string; id: string };
const place = (): Place => {
  const [name, id] = location.hash.slice(1).split('-');
  return { name: name || 'home', id: id ?? '' };
};
let fresh = ''; // a receipt being made that has nothing in it yet
let saved: { receipt: Receipt; unread: number } | null = null;
let asked = false; // signed out in the middle of a visit

function go(name: string, id = '', replace = false) {
  const to = '#' + name + (id ? '-' + id : '');
  if (replace) history.replaceState(history.state, '', to);
  else history.pushState({ on: true }, '', to);
  show();
}
function close() {
  if (history.state?.on) return history.back();
  history.replaceState(null, '', '#home');
  show();
}

let stopLive: (() => void)[] = [];
/** Keep a piece of the open screen up to date until another screen opens. */
function live(fn: () => void) {
  stopLive.push(onChange(fn));
}

function exists(id: string): boolean {
  return id === fresh || ((S.loaded || S.problem !== '') && rows().some((r) => r.id === id));
}

// What had the focus when the sheet opened, so closing it gives the focus back (bug hunt L-F).
let opener: { el: HTMLElement; text: string } | null = null;
function closeSheet() {
  const was = sheet.open;
  if (sheet.open) sheet.close();
  placeToast();
  sheet.replaceChildren();
  if (was) focusOpener();
}
function focusOpener() {
  const o = opener;
  opener = null;
  if (!o) return;
  // The page may have been drawn again meanwhile: then the button with the same words, else Add a receipt.
  const same = o.el.isConnected ? o.el : [...document.querySelectorAll<HTMLElement>('button')].find((b) => !sheet.contains(b) && b.textContent === o.text);
  (same ?? document.querySelector<HTMLElement>('.addbtn'))?.focus({ preventScroll: true });
}

function show() {
  stopLive.forEach((stop) => stop());
  stopLive = [];
  document.body.classList.toggle('locked', !isSignedIn());
  if (!isSignedIn()) {
    closeSheet();
    app.replaceChildren(lockScreen());
    drawnHome = '';
    drawFoot();
    return;
  }
  drawHome();
  const at = place();
  const over =
    at.name === 'add' ? addScreen() :
    at.name === 'photos' && exists(at.id) ? photosScreen(at.id) :
    at.name === 'reading' && exists(at.id) ? readingScreen(at.id) :
    at.name === 'form' && exists(at.id) ? formScreen(at.id) :
    at.name === 'receipt' && receiptOf(at.id) ? receiptScreen(at.id) :
    at.name === 'saved' && saved ? savedScreen(saved.receipt, saved.unread) : null;
  if (!over) return closeSheet();
  sheet.replaceChildren(h('div', { class: 'dtop' }, button('Close', 'link', close)), over);
  if (!sheet.open) {
    const a = document.activeElement;
    opener = a instanceof HTMLElement && a !== document.body && !sheet.contains(a) ? { el: a, text: a.textContent ?? '' } : null;
    sheet.showModal();
  }
  placeToast();
  sheet.scrollTop = 0;
  sheet.querySelector('h1')?.focus({ preventScroll: true });
}

export function start() {
  addEventListener('popstate', show);
  sheet.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  onChange(() => { if (isSignedIn()) drawHome(); });
  listenForPictures();
  show();
  if (isSignedIn()) void opened();
}

async function opened() {
  await queue.start();
  queue.kick();
  if (isSignedIn()) await refresh();
  if (isSignedIn() && place().name !== 'home' && !sheet.open) show(); // a receipt that was open before a reload
}

/** The script no longer knows this device. Typing and unsent photos stay in this browser. */
export function signedOut() {
  asked = true;
  show();
}

const words = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.');
const count = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);

// ---- come in

const OWNER_GUIDE = 'https://github.com/azsha-white/receipt-logger/blob/main/docs/OWNER-SETUP.md';

/** Opened from the Home Screen as its own app: no address bar, so a phone link cannot be opened in it. */
const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function lockScreen(): HTMLElement {
  if (!isSetUp) {
    return h('main', { class: 'lockpage' }, tibia('peek', 'peek'), title('Bark & Budget'),
      ...(installed() ? [
        h('p', {}, 'This Home Screen icon is not connected to your household\u2019s Google Sheet.'),
        h('p', {}, 'Remove the icon from the Home Screen. Open the phone link from the owner of the Sheet in Safari (Chrome on Android), come in, and add it to the Home Screen again.'),
      ] : [
        h('p', {}, 'This page is not connected to your household\u2019s Google Sheet yet.'),
        h('p', {}, 'Open the phone link that the owner of the Sheet sent you. You only need it once on each phone or computer.'),
      ]),
      h('p', { class: 'quiet' }, 'Own the Sheet and setting it up? Follow the ', h('a', { href: OWNER_GUIDE, target: '_blank', rel: 'noopener noreferrer' }, 'owner setup guide'), '.'));
  }
  const problem = h('p', { class: 'err', id: 'codeerr', role: 'alert' }, asked ? 'Please put in the household passcode again.' : '');
  const code = h('input', { id: 'code', type: 'password', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  const enter = h('button', { class: 'main', type: 'submit' }, 'Come in');
  const dog = tibia('peek', 'peek');
  const form = h('form', { class: 'lock' },
    title('Bark & Budget'), h('label', { for: 'code' }, 'Household passcode'), code, problem, enter,
    h('p', { class: 'quiet' }, 'You only do this once on each phone or computer.'),
    canForget ? button('Connected to another Sheet?', 'link', () => {
      if (confirm('Forget this household\u2019s Sheet on this device? Receipts and photos it has not sent yet are dropped. ' + (installed()
        ? 'This Home Screen icon connects to it again when it opens next. For another Sheet, remove the icon and add it again from that Sheet\u2019s phone link.'
        : 'To come back, open the phone link from the Sheet owner again.'))) forgetSheet();
    }) : null);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!code.value.trim() || enter.disabled) return;
    enter.disabled = true;
    enter.textContent = 'One moment…';
    problem.textContent = '';
    pose(dog, 'peek');
    code.removeAttribute('aria-invalid');
    try {
      await signIn(code.value);
      asked = false;
      show();
      await opened();
    } catch (err) {
      const c = err instanceof CallError ? err.code : '';
      problem.textContent =
        c === 'WRONG_PASSCODE' ? 'That passcode is not right. Please try again.' :
        c === 'WAIT' && err instanceof CallError ? `Too many tries. Please wait ${count(Math.max(1, Math.ceil(err.seconds / 60)), 'minute')}, then try again.` :
        words(err);
      enter.disabled = false;
      enter.textContent = 'Come in';
      pose(dog, 'tilt');
      if (c === 'WRONG_PASSCODE') {
        code.setAttribute('aria-invalid', 'true');
        code.setAttribute('aria-describedby', 'codeerr');
      }
      code.focus();
    }
  });
  return h('main', { class: 'lockpage' }, dog, form);
}

// ---- the list

const needsFinishing = (r: Row) => !r.receipt || stillMissing(r.receipt).length > 0;
/** Only who paid is missing: the list asks just that. */
const onlyPayer = (r: Row) => !!r.receipt && stillMissing(r.receipt).join() === 'who paid';
/** Check split or Check prices: saved and counted, but something to look at. */
const checkChip = (status: string) => (status === 'Check split' || status === 'Check prices' ? h('span', { class: 'chip' }, status) : null);

function notSaved(photos: readonly ShownPhoto[]): string {
  const big = photos.filter((p) => p.state === 'too big').length;
  if (big) return `${count(big, 'photo')} too big to keep (10 MB at most)`;
  const n = photos.filter((p) => p.state === 'failed').length;
  if (n) return n === 1 ? 'Photo not saved yet, trying again' : `${n} photos not saved yet, trying again`;
  const sending = photos.filter((p) => p.state === 'sending').length;
  return sending ? (sending === 1 ? 'Saving photo…' : `Saving ${sending} photos…`) : '';
}

let drawnHome = '';

// What the home page shows. Kept on this device so a reload opens the same view.
type Show = Person | 'Owes';
const VIEW_KEY = 'receipt-logger.view';
const view = { show: 'Both' as Show, preset: 'm3' as Preset, from: '', to: '', pane: 'r' as 'r' | 'c', cat: '', q: '', filters: false, who: '', fcat: '', order: 'new', ask: false, busy: false, problem: '' };
try {
  const kept = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<typeof view>;
  if (kept.show && ['Michael', 'Sarah', 'Both', 'Owes'].includes(kept.show)) view.show = kept.show;
  if (kept.preset && isPreset(kept.preset)) view.preset = kept.preset;
  if (typeof kept.from === 'string' && isDay(kept.from)) view.from = kept.from;
  if (typeof kept.to === 'string' && isDay(kept.to)) view.to = kept.to;
} catch { /* nothing kept */ }
function setView(change: Partial<typeof view>) {
  Object.assign(view, change);
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ show: view.show, preset: view.preset, from: view.from, to: view.to })); } catch { /* this visit only */ }
  drawHome();
}

const NAME = { Michael: 'Michael', Sarah: 'Sarah', Split: 'Split' } as const;
const whoChip = (r: Receipt) => (r.for ? h('span', { class: 'who w' + r.for[0] }, NAME[r.for]) : null);
const dateOf = (d: string) => (d ? shortDay(d) : 'No date');

function drawHome() {
  const all = rows();
  const now = JSON.stringify([all.map((r) => [r, isReading(r.id)]), S.paid_back, S.loaded, S.problem, S.sheet_url, view, today()]);
  if (now === drawnHome) return; // the same list: leave the focus where it is
  drawnHome = now;
  drawFoot();
  const unfinished = all.filter(needsFinishing);
  unfinished.sort((a, b) => ((a.receipt?.added_at ?? '9') + a.id < (b.receipt?.added_at ?? '9') + b.id ? 1 : -1));
  const unsaved = notSaved(all.flatMap((r) => r.photos).filter((p) => p.state === 'failed' || p.state === 'too big'));
  const byId = new Map(all.map((r) => [r.id, r]));
  const list = counted(S.receipts, itemsByReceipt());
  const dates = range(view.preset, today(), view.from, view.to);
  const owes = view.show === 'Owes';
  const R = report(list, view.show === 'Owes' ? 'Both' : view.show, dates);
  const michael = owes || view.show === 'Both' ? report(list, 'Michael', dates).total : 0;
  const nothing = !S.loaded && !S.problem ? 'Getting your receipts…' : S.loaded && !all.length ? 'Nothing here yet. Add your first receipt.' : '';

  const switcher = h('div', { class: 'seg four', role: 'group', 'aria-label': 'What to show' },
    ...([['Michael', 'Michael'], ['Sarah', 'Sarah'], ['Both', 'Combined'], ['Owes', 'Who owes']] as const).map(([v, t]) =>
      button(t, '', () => setView({ show: v, ask: false, problem: '', cat: '' }), { 'aria-pressed': String(view.show === v) })));
  const preset = h('select', { id: 'rpreset', onchange: () => setView({ preset: preset.value as Preset, cat: '' }) },
    ...WHEN.map(([v, t]) => h('option', { value: v, selected: v === view.preset }, t)));
  const day = (id: string, label: string, key: 'from' | 'to', value: string) => {
    const box = h('input', { type: 'date', id, value, onchange: () => { if (isDay(box.value)) setView({ [key]: box.value, cat: '' }); } });
    return h('label', {}, label, box);
  };
  const when = h('div', { class: 'when' },
    h('label', {}, h('span', { class: 'sr' }, 'Dates'), preset),
    view.preset === 'pick' ? h('div', { class: 'months' }, day('rfrom', 'From', 'from', view.from || dates[0]), day('rto', 'To', 'to', view.to || dates[1])) : null,
    h('p', { class: 'quiet dates' }, rangeText(dates)));

  const top = h('header', { class: 'top' },
    h('div', { class: 'ctl' }, switcher, when),
    h('div', { class: 'sumline' },
      h('div', {}, title(owes ? 'Who owes' : formatMoney(R.total)),
        owes ? null : h('p', { class: 'quiet' }, view.show === 'Both' ? 'Both of you together' : view.show + '’s part')),
      topBanner(),
      button('Add a receipt', 'main addbtn', () => go('add'))),
    view.show === 'Both' && R.total ? h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.max(0, Math.min(100, Math.round((michael * 100) / R.total)))}%` })) : null,
    view.show === 'Both' && R.total ? h('p', { class: 'ends' }, h('span', {}, 'Michael ', h('b', {}, formatMoney(michael))), h('span', {}, 'Sarah ', h('b', {}, formatMoney(R.total - michael)))) : null);

  const notDone = unfinished.length ? h('section', { class: 'unf' }, h('h2', {}, 'Not finished yet'),
    h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Store'), h('th', { class: 'n' }, 'Total'))),
      h('tbody', {}, ...unfinished.map(rowOf)))) : null;

  let body: HTMLElement;
  if (owes) {
    body = h('section', { class: 'only' }, owePanel());
  } else {
    const gridBox = h('div', {});
    const fill = () => gridBox.replaceChildren(...gridOf(list, dates, byId));
    fill();
    const search = h('input', { type: 'search', id: 'fq', autocomplete: 'off', placeholder: 'Find a place or a date', value: view.q,
      oninput: () => { view.q = search.value; fill(); } });
    const pick = (label: string, id: string, key: 'who' | 'fcat' | 'order', options: [string, string][]) => {
      const sel = h('select', { id, onchange: () => setView({ [key]: sel.value }) }, ...options.map(([v, t]) => h('option', { value: v, selected: v === view[key] }, t)));
      return h('label', {}, label, sel);
    };
    const finder = h('div', { class: 'finder' },
      h('label', { class: 'search' }, h('span', { class: 'sr' }, 'Find a place or a date'), search),
      button(view.filters ? 'Close' : 'Sort or filter', 'link', () => setView({ filters: !view.filters })),
      view.filters ? h('div', { class: 'findbox' },
        pick('Whose', 'fw', 'who', [['', 'Anyone'], ['Michael', 'Michael'], ['Sarah', 'Sarah'], ['Split', 'Split']]),
        pick('Category', 'fc', 'fcat', [['', 'Any'], ...categories().map((c): [string, string] => [c, c])]),
        pick('Order', 'fs', 'order', [['new', 'Newest first'], ['old', 'Oldest first'], ['big', 'Largest first'], ['store', 'Store name'], ['who', 'Whose']]),
        button('Clear', 'link', () => setView({ q: '', who: '', fcat: '', order: 'new' }))) : null);
    const panes = h('div', { class: 'pickview' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' },
      ...([['r', 'Receipts'], ['c', 'Categories']] as const).map(([v, t]) => button(t, '', () => setView({ pane: v }), { 'aria-pressed': String(view.pane === v) }))));
    body = h('div', {}, panes, h('div', { class: 'cols v' + view.pane },
      h('section', { class: 'rec' }, h('h2', { class: 'sr' }, 'Receipts'), finder, gridBox, nothing ? h('p', { class: 'quiet' }, nothing) : null),
      h('aside', {}, h('h2', {}, 'Categories'), R.categories.length ? h('p', { class: 'quiet' }, 'Tap one to see what was in it. Tax and tip are included.') : h('div', { class: 'empty' }, tibia('waiting', 'lie narrowonly'), h('p', { class: 'quiet' }, 'Nothing in these dates.')),
        catList(R))));
  }

  // The search box keeps its focus and place when the list arrives again.
  const typing = document.activeElement?.id === 'fq' ? (document.activeElement as HTMLInputElement).selectionStart : null;
  app.replaceChildren(h('main', {},
    top,
    h('div', { role: 'status' },
      unsaved ? h('p', { class: 'warn' }, unsaved + '. Keep this page open until it is done.') : null,
      S.problem ? h('div', { class: 'warn withdog' }, tibia('tilt', 'mini'), h('p', {}, S.problem + ' ', button('Try again', 'link', () => { queue.kick(); void refresh(); }))) : null),
    notDone, body,
    h('div', { class: 'bar' }, button('Add a receipt', 'main', () => go('add')))));
  if (typing !== null) {
    const box = document.getElementById('fq') as HTMLInputElement | null;
    box?.focus({ preventScroll: true });
    box?.setSelectionRange(typing, typing);
  }
}

/** The grid: the receipts in the dates (every receipt while searching), with the person's part. */
function gridOf(list: Counted[], [a, b]: [string, string], byId: Map<string, Row>): HTMLElement[] {
  const p = view.show === 'Owes' ? 'Both' : view.show;
  const searching = view.q.trim() !== '';
  const hit = finder(view.q);
  const shown = list.filter((c) =>
    (searching ? hit(c.receipt) : c.receipt.date >= a && c.receipt.date <= b) &&
    (p === 'Both' || partOf(c, p) !== 0) &&
    (!view.who || c.receipt.for === view.who) &&
    (!view.fcat || c.s.lines.some((l) => l.category === view.fcat)));
  const order: Record<string, (x: Counted, y: Counted) => number> = {
    old: (x, y) => (x.receipt.date < y.receipt.date ? -1 : x.receipt.date > y.receipt.date ? 1 : 0),
    big: (x, y) => partOf(y, p) - partOf(x, p),
    store: (x, y) => x.receipt.store.localeCompare(y.receipt.store),
    who: (x, y) => 'MSS'.indexOf(x.receipt.for[0] ?? '') - 'MSS'.indexOf(y.receipt.for[0] ?? '') || (x.receipt.date < y.receipt.date ? 1 : -1),
  };
  if (order[view.order]) shown.sort(order[view.order]);
  const both = p === 'Both';
  const sum = (who: Person) => shown.reduce((n, c) => n + partOf(c, who), 0);
  const table = h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Store'), h('th', {}, 'Whose'),
      both ? h('th', { class: 'n wide' }, 'Michael') : null, both ? h('th', { class: 'n wide' }, 'Sarah') : null,
      h('th', { class: 'n' }, both ? 'Total' : p))),
    h('tbody', {}, ...shown.map((c) => gridRow(c, p, byId.get(c.receipt.receipt_id)))),
    h('tfoot', {}, h('tr', {}, h('td', { colspan: '2' }, count(shown.length, 'receipt')), h('td', {}),
      both ? h('td', { class: 'n wide' }, formatMoney(sum('Michael'))) : null, both ? h('td', { class: 'n wide' }, formatMoney(sum('Sarah'))) : null,
      h('td', { class: 'n' }, formatMoney(sum(p))))));
  return [
    ...(searching ? [h('p', { class: 'quiet', role: 'status' }, 'Looking through every receipt, not just these dates.')] : []),
    ...(shown.length || S.loaded ? [table] : []),
    ...(!shown.length && S.loaded ? [searching ? h('p', { class: 'quiet' }, 'No receipt has that place or date.')
      : h('div', { class: 'empty' }, tibia('waiting', 'lie'), h('p', { class: 'quiet' }, 'No receipts in these dates.'))] : []),
  ];
}

function gridRow(c: Counted, p: Person, row: Row | undefined): HTMLElement {
  const r = c.receipt;
  const status = statusOf(r, itemsOf(r.receipt_id));
  const off = status === 'Check split' || status === 'Check prices';
  const open = () => go(row?.draft || off ? 'form' : 'receipt', r.receipt_id);
  const notes = [row ? notSaved(row.photos) : '', isReading(r.receipt_id) ? 'Reading it…' : '', row?.draft ? 'Typing not saved yet' : ''].filter(Boolean).join('. ');
  return h('tr', { class: 'row', onclick: open },
    h('td', {}, dateOf(r.date)),
    h('td', {},
      h('button', { type: 'button', class: 'rowbtn', onclick: (e: Event) => { e.stopPropagation(); open(); } },
        r.store || 'No store name', checkChip(status)),
      notes ? h('small', {}, notes) : null),
    h('td', {}, whoChip(r)),
    p === 'Both' ? h('td', { class: 'n wide' }, c.s.michael ? formatMoney(c.s.michael) : '') : null,
    p === 'Both' ? h('td', { class: 'n wide' }, c.s.sarah ? formatMoney(c.s.sarah) : '') : null,
    h('td', { class: 'n' }, formatMoney(partOf(c, p))));
}

/** Categories, biggest first; tap one to see the items in it. */
function catList(R: Report): HTMLElement {
  return h('ul', { class: 'drill' }, ...R.categories.map((cat) => {
    const on = view.cat === cat.name;
    return h('li', {},
      h('button', { type: 'button', class: 'catrow', 'aria-expanded': String(on), onclick: () => setView({ cat: on ? '' : cat.name }) },
        h('span', {}, cat.name), h('span', { class: 'n' }, formatMoney(cat.cents))),
      on ? h('ul', {}, ...cat.lines.map((l) => h('li', {},
        h('button', { type: 'button', onclick: () => go('receipt', l.receipt.receipt_id) },
          h('span', {}, l.name, h('small', {}, dateOf(l.receipt.date) + ', ' + (l.receipt.store || 'No store name'))),
          h('span', { class: 'n' }, formatMoney(l.cents)))))) : null);
  }));
}

/** Who owes: the net line, the receipts behind it, Mark as paid back, and what was paid back before. */
function owePanel(): HTMLElement {
  const O = owing(S.receipts, itemsByReceipt(), S.paid_back);
  const net = O.net;
  const done = batches(S.paid_back);
  const mark = async () => {
    setView({ busy: true, problem: '' });
    try {
      await markPaidBack(O.open);
      setView({ ask: false, busy: false });
      toast('Marked as paid back');
    } catch (err) {
      setView({ ask: false, busy: false, problem: words(err) });
    }
  };
  const undo = async (batchId: string) => {
    setView({ busy: true, problem: '' });
    try {
      await undoPaidBack(batchId);
      setView({ busy: false });
      toast('Paid back is undone');
    } catch (err) {
      setView({ busy: false, problem: words(err) });
    }
  };
  // Nothing in Who owes at all: Tibia sits and waits. Even (after Paid back, say): Tibia is pleased.
  const dog = !O.open.length && !done.length ? tibia('sit') : net === 0 ? tibia('even', 'fade') : null;
  const panel = h('div', { class: 'owepanel' },
    h('div', { class: 'owtop' }, dog, h('div', {}, h('h2', { class: 'owhead' }, netText(net)),
      net ? h('p', { class: 'big' }, formatMoney(Math.abs(net))) : null)),
    h('p', { class: 'quiet' }, 'This counts every receipt not paid back yet, whatever the dates above.'),
    view.problem ? h('div', { class: 'warn withdog', role: 'alert' }, tibia('tilt', 'mini'), h('p', {}, view.problem)) : null,
    O.open.length ? (view.ask
      ? h('div', { class: 'confirm', role: 'alert' },
        h('p', {}, net ? `Has ${net > 0 ? 'Michael' : 'Sarah'} paid back ${formatMoney(Math.abs(net))}?` : 'Clear these receipts?'),
        button(view.busy ? 'One moment…' : 'Yes, paid back', 'main', () => { if (!view.busy) void mark(); }),
        button('Not yet', 'second', () => setView({ ask: false })))
      : button('Mark as paid back', 'second', () => setView({ ask: true, problem: '' }))) : null,
    O.open.length ? h('table', { class: 'state owe' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Receipt'), h('th', { class: 'n' }, 'Michael owes'), h('th', { class: 'n' }, 'Sarah owes'))),
      h('tbody', {}, ...O.open.map((o) => {
        const r = o.receipt;
        const why = r.for === 'Split' ? ', split' : r.for !== r.paid_by ? ', for ' + r.for : '';
        const openIt = () => go('receipt', r.receipt_id);
        return h('tr', { class: 'row', onclick: openIt },
          h('td', {}, h('button', { type: 'button', class: 'rowbtn', onclick: (e: Event) => { e.stopPropagation(); openIt(); } }, r.store || 'No store name'),
            h('small', { class: 'blk' }, `${dateOf(r.date)}, ${r.paid_by} paid ${formatMoney(r.total_cents ?? 0)}${why}${o.paid ? ', changed after paid back' : ''}`)),
          h('td', { class: 'n' }, o.open > 0 ? formatMoney(o.open) : ''),
          h('td', { class: 'n' }, o.open < 0 ? formatMoney(-o.open) : ''));
      })),
      h('tfoot', {},
        h('tr', {}, h('td', {}, 'Total'), h('td', { class: 'n' }, formatMoney(O.michaelOwes)), h('td', { class: 'n' }, formatMoney(O.sarahOwes))),
        h('tr', {}, h('td', { colspan: '2' }, netText(net)), h('td', { class: 'n' }, formatMoney(Math.abs(net)))))) : null,
    ...done.map((b, i) => h('p', { class: 'quiet backline' }, `Paid back ${dateOf(b.date)}: ${formatMoney(Math.abs(b.net))}`,
      i === done.length - 1 ? button('Undo', 'link', () => { if (!view.busy) void undo(b.batch_id); }) : null)));
  return panel;
}

/** The foot of the page: the Sheet link once signed in, and the version (main.ts fills that in). */
function drawFoot() {
  const link = document.getElementById('sheetlink');
  if (!link) return;
  const url = isSignedIn() && /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+/.test(S.sheet_url) ? S.sheet_url : '';
  link.hidden = !url;
  link.querySelector('a')?.setAttribute('href', url || '#');
}

function rowOf(r: Row): HTMLElement {
  const reading = needsFinishing(r) && isReading(r.id);
  const check = checkChip(r.receipt ? statusOf(r.receipt, itemsOf(r.id)) : '');
  const open = () => go(reading && !r.draft ? 'reading' : isUnread(r) ? 'photos' : r.draft || needsFinishing(r) || check ? 'form' : 'receipt', r.id);
  const date = r.draft?.date || r.receipt?.date || '';
  const store = r.draft?.store.trim() || r.receipt?.store || (needsFinishing(r) ? 'Not finished yet' : 'No store name');
  const unsaved = notSaved(r.photos);
  const notes = [
    needsFinishing(r) && r.photos.length ? (unsaved || `${count(r.photos.length, 'photo')} kept`) : unsaved,
    reading ? 'Reading it…' : '',
    r.draft ? 'Typing not saved yet' : '',
  ].filter(Boolean).join('. ');
  return h('tr', { class: 'row', onclick: open },
    h('td', {}, date ? shortDay(date) : h('span', { class: 'quiet' }, 'No date')),
    h('td', {},
      h('button', { type: 'button', class: 'rowbtn', onclick: (e: Event) => { e.stopPropagation(); open(); } },
        store, onlyPayer(r) ? h('span', { class: 'chip' }, 'Who paid?') : needsFinishing(r) ? h('span', { class: 'chip' }, 'Needs finishing') : check),
      notes ? h('small', {}, notes) : null),
    h('td', { class: 'n' }, r.receipt && r.receipt.total_cents !== null ? formatMoney(r.receipt.total_cents) : ''));
}

// ---- add

const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true, id: 'picker' });
document.body.append(picker);
let pickedFor: (files: File[]) => void = () => {};
picker.addEventListener('change', () => {
  const files = [...(picker.files ?? [])];
  picker.value = '';
  if (files.length) pickedFor(files);
});
function pick(then: (files: File[]) => void) {
  pickedFor = then;
  picker.click();
}

async function startWith(files: File[]) {
  const id = newId();
  fresh = id;
  if (await addPhotos(id, files)) go('photos', id, place().name === 'add');
}

/** Photos dropped on the page or pasted: onto the open form, otherwise as a new receipt. */
function listenForPictures() {
  const take = (list: FileList | undefined) => {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name));
    if (!files.length || !isSignedIn()) return false;
    const at = place();
    if ((at.name === 'form' || at.name === 'photos') && sheet.open) void addPhotos(at.id, files);
    else if (at.name === 'add' || !sheet.open) void startWith(files);
    else return false;
    return true;
  };
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => { e.preventDefault(); take(e.dataTransfer?.files); });
  document.addEventListener('paste', (e) => { if (take(e.clipboardData?.files)) e.preventDefault(); });
}

function addScreen(): HTMLElement {
  return h('div', { class: 'add' },
    title('Add a receipt'),
    h('button', { type: 'button', class: 'bigplus', onclick: () => pick((files) => void startWith(files)) },
      h('span', { 'aria-hidden': 'true' }, '+'), h('b', {}, 'Take or choose a photo'),
      h('small', {}, 'Long receipt? Choose several photos.'),
      h('small', { class: 'desk' }, 'You can also drag a picture here, or paste a screenshot.')),
    button('No photo? Type it in by hand', 'link center', () => {
      fresh = newId();
      go('form', fresh, true);
    }));
}

// ---- photos first: kept, then read

function readNow(id: string) {
  void readReceipt(id);
  go('reading', id, true);
}

function photosScreen(id: string): HTMLElement {
  const left = h('p', { class: 'warn', role: 'status' });
  const read = button('Read it', 'main', () => readNow(id));
  const look = () => {
    const n = photosOf(id).length;
    read.hidden = !n;
    left.hidden = n <= MAX_READ_PHOTOS;
    left.textContent = `Only the first ${MAX_READ_PHOTOS} of these ${n} photos will be read. All of them are kept.`;
  };
  look();
  live(look);
  return h('div', { class: 'add' }, title('Add a receipt'), photoBlock(id, true), left, read,
    button('Type it in by hand', 'link center', () => go('form', id, true)),
    h('div', { class: 'under' }, button('Finish later', 'link', close), deleteLink(id, 'Throw this one away')));
}

function readingScreen(id: string): HTMLElement {
  const done = () => { if (!isReading(id) && place().name === 'reading' && place().id === id) go('form', id, true); };
  live(done);
  queueMicrotask(done); // not being read (after a reload, say): straight to the form
  const n = photosOf(id).length;
  // "Kept" only once the photos are in the Sheet's Drive; offline it says what is still on its way (bug hunt L-D).
  const kept = h('p', { role: 'status' });
  const say = () => {
    const unsaved = notSaved(photosOf(id));
    kept.textContent = unsaved ? unsaved + (unsaved.endsWith('…') ? '' : '.') : n === 1 ? 'Your photo is already kept.' : `Your ${n} photos are already kept.`;
  };
  say();
  live(say);
  return h('div', { class: 'add' }, title('Reading your receipt'), tibia('sniff', 'sniff fade'),
    kept,
    h('p', { class: 'quiet' }, 'This takes a few seconds, longer for a long receipt.'),
    button('Stop', 'second', () => go('form', id, true)));
}

// ---- photos of one receipt

function photoBlock(receiptId: string, editing: boolean, showFirst = false): HTMLElement {
  const block = h('div', { class: showFirst ? 'photos glance' : 'photos' });
  let open = showFirst ? photosOf(receiptId)[0]?.photo_id ?? '' : '';
  let asking = false;
  let drawn = '';
  const draw = (force = false) => {
    const photos = photosOf(receiptId);
    const now = JSON.stringify(photos);
    if (now === drawn && !force) return;
    drawn = now;
    const shown = photos.find((p) => p.photo_id === open);
    const unsaved = notSaved(photos);
    block.replaceChildren(
      h('div', { class: 'tiles' },
        ...photos.map((p, i) => h('button', {
          type: 'button', class: 'tile', 'aria-expanded': String(p === shown), 'aria-label': `Photo ${i + 1} of ${photos.length}`,
          onclick: () => { open = p === shown ? '' : p.photo_id; asking = false; block.classList.remove('glance'); draw(true); },
        }, picture(p, ''))),
        editing ? h('button', { type: 'button', class: 'tile plus', 'aria-label': photos.length ? 'Add another photo' : 'Add a photo', onclick: () => pick((files) => void addPhotos(receiptId, files)) }, h('span', {}, '+')) : null),
      shown ? zoom(shown) : '',
      photos.length
        ? h('p', { class: 'kept', role: 'status' }, unsaved ? unsaved + (unsaved.endsWith('…') ? ' ' : '. ') : photos.length === 1 ? 'Photo kept. ' : `${photos.length} photos kept. `,
            editing ? h('span', { class: 'quiet' }, 'Long receipt? Tap + for another photo.') : null)
        : h('p', { class: 'quiet' }, editing ? 'Photo, if you have one' : 'Typed in by hand. No photo.'));
  };

  const zoom = (p: ShownPhoto) => h('div', { class: 'zoom' },
    asking ? null : picture(p, 'Photo of the receipt'),
    asking
      ? h('div', { class: 'confirm', role: 'alert' },
          h('p', {}, isAllThereIs(receiptId) ? 'Delete this photo? It is all there is of this receipt, so the receipt goes too.' : 'Delete this photo? The amounts stay as they are.'),
          h('div', { class: 'two2in' },
            button('Yes, delete it', 'danger', async () => {
              try {
                await deletePhoto(p);
                toast('Photo deleted');
                if (!rows().some((r) => r.id === receiptId)) close();
              } catch (err) {
                if (isSignedIn()) toast(words(err));
              }
              open = '';
              asking = false;
              draw(true);
            }),
            button('Keep it', 'second', () => { asking = false; draw(true); })))
      : h('div', { class: 'pair' },
          button('Delete this photo', 'link', () => {
            asking = true;
            draw(true);
            block.querySelector('.confirm')!.scrollIntoView({ block: 'center' });
          }),
          button('Close photo', 'link', () => { open = ''; draw(true); })),
    asking ? picture(p, 'Photo of the receipt') : null);

  draw();
  live(draw);
  return block;
}

function picture(p: ShownPhoto, alt: string): HTMLElement {
  const box = h('span', { class: 'pic' });
  const none = (text: string) => box.replaceChildren(h('span', { class: 'nopic' }, alt ? text : 'Photo'));
  if (p.state === 'elsewhere') {
    none('This photo is still on the other phone or computer.');
    return box;
  }
  pictureOf(p.photo_id).then((src) => {
    const img = h('img', { alt, src });
    img.addEventListener('error', () => none('This photo is kept, but this browser cannot show it.'));
    box.replaceChildren(img);
  }, (err: unknown) => none(words(err)));
  return box;
}

// ---- the form

function formScreen(id: string): HTMLElement {
  catchUp(id);
  const before = receiptOf(id);
  const d: Draft = draftFor(id) ?? untouched(id);
  const box = h('div', { class: 'check' });
  const notice = h('div', { role: 'alert' });
  const touched = () => { keepDraft(d); hints(); whose.sync(); };

  const field = (key: 'store' | 'date' | 'total' | 'extra', label: string, props: Record<string, unknown> = {}) => {
    const input = h('input', {
      id: 'f' + key, value: d[key], autocomplete: 'off', ...props,
      oninput: () => {
        d[key] = input.value;
        // Item fills of another store go back to what was read; this store's come (gate L17).
        if (key === 'store') { dropMark(d, 'store'); if (storeRefill(d)) drawItems(); }
        touched();
      },
    });
    return { input, label: h('label', {}, label, input) };
  };
  const f = {
    store: field('store', 'Store'),
    date: field('date', 'Date', { type: 'date' }),
    total: field('total', 'Total', { inputmode: 'decimal' }),
    extra: field('extra', 'Tax and tip', { inputmode: 'decimal' }),
  };
  const use = button('', 'small', () => {
    const offer = offeredTotal(d) ?? misreadTotal(d);
    if (offer === null) return;
    d.total = f.total.input.value = offer;
    touched();
    f.total.input.focus();
  });
  const useLine = h('p', { class: 'useline' }, use, h('span', { class: 'quiet' }, ' Items plus tax and tip'));

  // Filled in from an earlier fix at this store: a green mark, what was read, and a way back to it.
  const learnNote = h('p', { class: 'learnnote', role: 'status' });
  const storeChip = h('span', { class: 'lchip' }, 'Learned');
  f.store.label.insertBefore(storeChip, f.store.input);
  const storeReadAs = h('p', { class: 'readas full' });
  const readAs = (was: string, what: string, back: () => void) =>
    [`${what} "${was}". `, button('Use what was read', 'readlink', back, { 'aria-label': 'Use what was read, ' + was })];
  function drawLearned() {
    const n = learnedCount(d);
    learnNote.hidden = !n;
    learnNote.textContent = `${n === 1 ? '1 thing' : n + ' things'} filled in from your past fixes. Check the ${n === 1 ? 'one' : 'ones'} marked Learned.`;
    const was = readBefore(d, 'store');
    f.store.input.classList.toggle('learned', was !== undefined);
    storeChip.hidden = storeReadAs.hidden = was === undefined;
    if (was !== undefined) {
      storeReadAs.replaceChildren(...readAs(was, 'Read as', () => {
        useRead(d, 'store');
        f.store.input.value = d.store;
        if (storeRefill(d)) drawItems();
        touched();
        f.store.input.focus();
      }));
    }
  }

  const mark = (input: HTMLInputElement, bad: boolean) => { if (bad) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); };
  const badNote = h('p', { class: 'err' });
  const dateNote = h('small', { class: 'warn full', id: 'datenote' }, 'No date on the receipt, used the day it was added.');
  const totalWhy = h('small', { class: 'warn full', role: 'status' });
  const extraWhy = h('small', { class: 'warn full', role: 'status' });
  const missed = h('p', { class: 'warn', role: 'status' });
  const twice = h('div', { role: 'status' });
  const off = h('p', { class: 'warn', role: 'status' });
  let twin = '';
  function hints() {
    const misread = misreadTotal(d);
    const offer = offeredTotal(d) ?? misread;
    useLine.hidden = offer === null;
    if (offer !== null) use.textContent = 'Use ' + asDollars(offer);
    for (const key of ['store', 'date', 'total'] as const) f[key].input.classList.toggle('need', !d[key].trim());
    // No date printed: the day it was added stands in, marked until someone changes it or saves.
    const r = receiptOf(id);
    const dayIn = !!r && noDateRead(r) && d.date === dayAdded(r);
    // A date put right from a faint print (0 read as 8): marked to check until someone changes it or saves.
    const mendIn = !!r && noDateRead(r) && !!d.date_check && d.date === d.date_check;
    // A date after today shows in no preset range (bug hunt L-B).
    const ahead = /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date > today();
    dateNote.hidden = !dayIn && !mendIn && !ahead;
    dateNote.textContent = mendIn ? 'The date was faint on the receipt. Please check it.' : dayIn ? 'No date on the receipt, used the day it was added.' : 'This date is after today. Please check it.';
    if (dayIn || mendIn || ahead) f.date.input.classList.add('need');
    totalWhy.textContent = amountProblem(d.total);
    totalWhy.hidden = !totalWhy.textContent;
    extraWhy.textContent = amountProblem(d.extra);
    extraWhy.hidden = !extraWhy.textContent;
    mark(f.total.input, isBadAmount(d.total));
    mark(f.extra.input, isBadAmount(d.extra));
    const bad = badAmounts(d);
    const read = !before?.checked_at && !!d.read_at;
    const gaps = read ? (['store', 'date', 'total'] as const).filter((k) => !d[k].trim()).map((k) => 'the ' + k) : [];
    missed.hidden = !gaps.length;
    missed.textContent = `We could not read ${gaps.join(gaps.length > 2 ? ', ' : ' and ')}. Please add ${gaps.length > 1 ? 'them' : 'it'}.`;
    const { receipt, items, diff } = moneyOf(d);
    const T = receipt.total_cents;
    off.hidden = T === null || !diff || doubtOpen(diff);
    if (T !== null && diff && misread !== null) {
      off.replaceChildren('The total reads ', h('b', {}, formatMoney(T)), ', but the prices with tax and tip come to ', h('b', {}, asDollars(misread)),
        '. The total may be misread. Please look at the photo, then tap Use ', asDollars(misread), ' or type the total.');
    } else if (T !== null && diff) {
      off.replaceChildren(...(items.length
        ? ['The receipt total is ', h('b', {}, formatMoney(T)), ', but the prices here come to ', h('b', {}, formatMoney(T - diff)), `. One of the prices may be wrong. You can save anyway: the ${formatMoney(diff)} left over shows as Not matched.`]
        : [`No items yet. You can save anyway: the whole ${formatMoney(diff)} shows as Not matched.`]));
    }
    off.className = items.length ? 'warn' : 'quiet';
    const same = before?.checked_at && before.store === receipt.store && before.date === receipt.date && before.total_cents === T;
    const other = same ? null : findDuplicate(receipt, S.receipts, Date.now());
    if ((other?.receipt_id ?? '') !== twin) {
      twin = other?.receipt_id ?? '';
      twice.replaceChildren(...(other ? [h('div', { class: 'warn' },
        h('p', {}, `You may have added this one already: ${other.store}, ${shortDay(other.date)}, ${formatMoney(other.total_cents ?? 0)}. You can keep both.`),
        deleteLink(id, 'Throw this one away'))] : []));
    }
    drawLearned();
    itemHints.forEach((fn) => fn());
    badNote.textContent = bad ? `${bad === 1 ? 'One amount does' : bad + ' amounts do'} not look like money, like 12.50. You can still save, but ${bad === 1 ? 'it is' : 'they are'} left empty.` : '';
  }

  const list = h('ul', { class: 'items' });
  const doubtBox = h('div', {});
  const foldLine = h('div', {});
  let doubt: DraftItem | null = null; // the line a misreading is most likely in
  let itemHints: (() => void)[] = [];
  let folded = false;
  /** True while the doubtful line explains the difference, so nothing else has to. */
  const doubtOpen = (diff: number | null) => !!doubt && doubt.unsure && !!diff;
  function decide() {
    doubt = doubtfulItem(d);
    folded = hasItems(d) && (!!doubt || !moneyOf(d).diff);
  }
  const showItems = (on: boolean) => { folded = !on; drawItems(); };
  const addItem = button('Add item', 'second', () => {
    d.items.push(blankItem(d.items.filter((i) => !i.gone)));
    touched();
    drawItems();
    (list.lastElementChild?.querySelector('input') as HTMLInputElement | null)?.focus();
  });
  function drawDoubt(row: HTMLElement) {
    const text = h('p', {});
    const fix = button('', 'small', () => {
      const to = fixFor(d, doubt!);
      if (to === null) return;
      doubt!.amount = to;
      doubt!.unsure = false;
      touched();
      drawItems();
    });
    itemHints.push(() => {
      const { receipt, diff } = moneyOf(d);
      const T = receipt.total_cents;
      const to = doubtOpen(diff) ? fixFor(d, doubt!) : null;
      fix.hidden = to === null;
      if (to !== null) fix.textContent = 'Change it to ' + asDollars(to);
      if (T !== null && diff && doubtOpen(diff)) {
        text.replaceChildren('The receipt says ', h('b', {}, formatMoney(T)), '. The prices we read come to ', h('b', {}, formatMoney(T - diff)),
          `, which is ${formatMoney(Math.abs(diff))} ${diff > 0 ? 'less' : 'more'}. `, h('b', {}, 'We may have misread this price.'), ' Please look at the photo.');
      } else text.textContent = diff === 0 ? 'That adds up now.' : 'It does not add up yet.';
    });
    doubtBox.replaceChildren(h('div', { class: 'doubt', role: 'status' }, text, h('ul', { class: 'items' }, row), fix));
  }

  function drawFold() {
    const others = kept(d).filter((i) => i !== doubt && (i.description.trim() || i.amount.trim()));
    const n = others.length;
    foldLine.replaceChildren();
    if (!folded && !hasItems(d)) return;
    const what = doubt ? `${n} other ${n === 1 ? 'item' : 'items'}` : count(n, 'item') + (moneyOf(d).diff === 0 ? (n === 1 ? ', adds up' : ', all add up') : '');
    foldLine.append(h('button', { type: 'button', class: 'itemline', 'aria-expanded': String(!folded), onclick: () => { showItems(folded); foldLine.querySelector('button')?.focus(); } },
      h('b', {}, what), folded ? h('small', {}, [...new Set(others.map((i) => i.category))].join(', ')) : null, h('u', {}, folded ? 'Tap to see them' : 'Close the items')));
  }

  function drawItems() {
    itemHints = [];
    if (doubt?.gone) doubt = null;
    drawFold();
    itemHints.push(() => {
      const b = foldLine.querySelector('b');
      if (b && !doubt && !folded) b.textContent = count(kept(d).filter((i) => i.description.trim() || i.amount.trim()).length, 'item');
    });
    list.hidden = folded;
    addItem.hidden = folded;
    doubtBox.replaceChildren();
    const drawn = d.items.map((it, at): HTMLElement => {
      const name = () => it.description.trim() || 'this item';
      if (it.gone) {
        return h('li', { class: 'gone' }, h('span', {}, (it.description.trim() || 'Item') + ' deleted'),
          button('Undo', 'link', () => { it.gone = false; touched(); drawItems(); }, { 'aria-label': 'Undo, bring back ' + name() }));
      }
      const wasName = readBefore(d, 'name', it);
      const wasCat = readBefore(d, 'category', it);
      const nameChip = wasName !== undefined ? h('span', { class: 'lchip' }, 'Learned') : null;
      const nameReadAs = wasName !== undefined ? h('p', { class: 'readas full' }, ...readAs(wasName, 'Read as', () => { useRead(d, 'name', it); touched(); drawItems(); })) : null;
      const catReadAs = wasCat !== undefined ? h('p', { class: 'readas full' }, ...readAs(wasCat, 'Category learned, read as', () => { useRead(d, 'category', it); touched(); drawItems(); })) : null;
      const what = h('input', { id: 'n' + at, value: it.description, autocomplete: 'off', class: wasName !== undefined ? 'learned' : undefined, oninput: () => {
        it.description = what.value;
        del.setAttribute('aria-label', 'Delete ' + name());
        if (readBefore(d, 'name', it) !== undefined) { dropMark(d, 'name', it); what.classList.remove('learned'); nameChip?.remove(); nameReadAs?.remove(); }
        touched();
      } });
      const price = h('input', { id: 'p' + at, value: it.amount, inputmode: 'decimal', autocomplete: 'off', oninput: () => { it.amount = price.value; it.unsure = false; look(); touched(); } });
      const look = () => { mark(price, isBadAmount(it.amount)); price.classList.toggle('need', it.unsure || (!!d.read_at && !it.amount.trim() && !!it.description.trim())); };
      look();
      const names = categories();
      const cat = h('select', { class: wasCat !== undefined ? 'cat learned' : 'cat', id: 'c' + at, 'aria-label': 'Category', onchange: () => {
        it.category = cat.value;
        if (readBefore(d, 'category', it) !== undefined) { dropMark(d, 'category', it); cat.classList.remove('learned'); catReadAs?.remove(); }
        touched();
      } },
        ...(names.includes(it.category) ? names : [it.category, ...names]).map((c) => h('option', { value: c }, c)));
      cat.value = it.category;
      const del = button('Delete', 'link', () => {
        if (it.description.trim() || it.amount.trim()) it.gone = true;
        else d.items.splice(at, 1);
        touched();
        drawItems();
      }, { 'aria-label': 'Delete ' + name() });
      const who = choice('Who is it for?', 'seg3', [['Both', 'Both'], ['Sarah', 'Sarah'], ['Michael', 'Michael']] as const, () => it.for, (v) => { giveItem(d, it, v); touched(); });
      const forw = h('div', { class: 'forw' }, h('span', {}, 'Who is it for?'), who.el);
      itemHints.push(() => { forw.hidden = d.rest.for !== 'Split'; who.sync(); });
      return h('li', { class: it.unsure ? 'open unsure' : 'open' }, h('label', {}, 'Item', nameChip, what), h('label', { class: 'amt' }, 'Price', price), nameReadAs,
        it.unsure && it !== doubt ? h('small', { class: 'full' }, 'Not sure we read this price right.') : null, cat, catReadAs, del, forw);
    });
    list.replaceChildren(...drawn.filter((_, at) => d.items[at] !== doubt));
    if (doubt) drawDoubt(drawn[d.items.indexOf(doubt)]!);
    hints();
  }

  const whose = whoseBlock(d, () => { keepDraft(d); hints(); }, () => {
    showItems(true);
    foldLine.scrollIntoView({ block: 'start' });
  });

  const readNote = h('div', { role: 'status' });
  let noted = '';
  function drawReadNote() {
    const r = receiptOf(id);
    const n = photosOf(id).length;
    const st = readStateOf(id);
    const open = !r?.checked_at && n > 0;
    const left = st?.left || Math.max(0, n - MAX_READ_PHOTOS);
    const now = JSON.stringify([open, r?.reading, st, left, hasReplaced(id)]);
    if (now === noted) return;
    noted = now;
    const again = (text: string) => button(text, 'link', () => readNow(id));
    const status = r ? readStatus(r) : '';
    const failed = st?.phase === 'failed' ? st.text : status === 'failed' ? 'We could not read that one. Please type in what you see.' : '';
    readNote.replaceChildren(...(!open ? [] :
      st?.phase === 'reading' ? [h('p', { class: 'quiet' }, 'Still reading your photo. What it finds fills in what is empty here.')] :
      st?.phase === 'unclear' ? [h('div', { class: 'warn retake' },
        h('p', {}, 'We could not read this one clearly.'),
        h('p', { class: 'quiet' }, n > 1
          ? 'Another photo of the last part, flat and in good light, usually reads. It takes the place of the last photo; the others stay.'
          : 'Another photo, flat and in good light, usually reads. It takes the place of this one.'),
        button('Take another photo', 'main', () => pick((files) => void retake(id, files))),
        button('Type it in', 'second', () => { typeInstead(id); f.store.input.focus(); }))] :
      st?.phase === 'done' && !status ? [] :
      failed ? [h('div', { class: 'warn' }, h('p', {}, failed), again('Try reading again'))] :
      status === 'partly' ? [again('Try reading again')] :
      status === 'ok' ? [] : [again('Read the photo')]));
    if (open && hasReplaced(id)) {
      readNote.append(h('p', { class: 'quiet' }, 'The unclear photo was taken out. ',
        button('Undo', 'link', () => void undoRetake(id), { 'aria-label': 'Undo, bring back the unclear photo' })));
    }
    if (open && left && r && readingOf(r)) readNote.append(h('p', { class: 'warn' }, `The first ${n - left} of ${n} photos were read. All of them are kept.`));
    const by = r && st?.phase !== 'reading' ? readBy(r) : '';
    if (by) readNote.append(h('p', { class: 'quiet', id: 'readby' }, by === 'phone' ? 'Read on this phone' : 'Read by Claude'));
  }

  let seen = d.read_at ?? '';
  const base = untouched(id);
  /** A reading that arrives while the form is open goes into what is still empty. */
  function arrived() {
    if (box.inert) return;
    const r = receiptOf(id);
    if (r && !r.checked_at && readingOf(r) && readingOf(r) !== d.read_at && draftFor(id) !== d) fillFromReading(d, base, readingDraft(r));
    drawReadNote();
    if ((d.read_at ?? '') === seen) return;
    seen = d.read_at ?? '';
    for (const key of ['store', 'date', 'total', 'extra'] as const) if (f[key].input.value !== d[key]) f[key].input.value = d[key];
    decide();
    drawItems();
    whose.sync();
  }

  let attempt = 0; // Save taps, so a late "online" never covers a newer message
  const saveButton = button('Save', 'main', async () => {
    // The one thing Save waits for. Prices that do not add up never stop it.
    if (needsPayer(d)) return whose.askPayer();
    saveButton.textContent = 'Saving…';
    attempt++;
    box.inert = true;
    notice.replaceChildren();
    try {
      const unread = badAmounts(d);
      saved = { receipt: await saveDraft(d), unread };
      go('saved', id, true);
      return;
    } catch (err) {
      if (!isSignedIn()) return;
      const code = err instanceof CallError ? err.code : '';
      if (code === 'STALE') changedElsewhere();
      else if (code === 'NOT_FOUND') {
        rebase(d);
        keepDraft(d);
        problem('This receipt was deleted on the other phone or computer. What you typed is still here. Tap Save again to keep it as a new receipt.');
      } else {
        problem(words(err) + ' Nothing you typed is lost.');
        // Bug hunt L-E: back online, the old message goes; Save is tapped again by a person, never by itself.
        if (code === 'NETWORK') {
          const mine = ++attempt;
          addEventListener('online', () => {
            if (mine === attempt && notice.isConnected) notice.replaceChildren(h('p', { class: 'warn', role: 'status' }, 'The connection is back. Tap Save to keep it.'));
          }, { once: true });
        }
      }
    }
    box.inert = false;
    saveButton.textContent = 'Save';
    arrived();
    notice.scrollIntoView({ block: 'center' });
  });
  const problem = (text: string, ...more: Node[]) => notice.replaceChildren(h('div', { class: 'errs withdog' }, tibia('tilt', 'mini'), h('div', {}, h('p', {}, text), ...more)));
  function changedElsewhere() {
    rebase(d);
    keepDraft(d);
    problem('This receipt was changed on the other phone or computer. What you typed is still here. Tap Save again to keep yours.',
      button('Show the other version instead', 'link', () => { dropDraft(id); show(); }));
    whose.sync();
  }

  box.append(
    title(!before && !photosOf(id).length ? 'Type it in' : !before || !before.checked_at ? (d.read_at ? 'Check it, then save' : 'Fill it in, then save') : stillMissing(before).length ? 'Finish this receipt' : 'Change this receipt'),
    notice, readNote, learnNote, missed, twice, photoBlock(id, true, !before?.checked_at && !d.read_at),
    h('div', { class: 'fields' }, f.store.label, storeReadAs, f.date.label, dateNote, f.total.label, totalWhy, useLine, f.extra.label, extraWhy),
    h('h2', { class: 'itemhead' }, 'Items'), off, doubtBox, foldLine, list, addItem, badNote,
    whose.el,
    h('div', { class: 'savebar' }, saveButton),
    h('div', { class: 'under' }, button('Finish later', 'link', close), deleteLink(id)));
  decide();
  drawItems();
  drawReadNote();
  live(arrived);
  if (draftFor(id) && before && d.based_on !== before.revision) {
    if (d.sent.includes(before.revision)) rebase(d);
    else changedElsewhere();
  }
  return box;
}

/** "Delete this receipt", which asks once. */
function deleteLink(id: string, label = 'Delete this receipt'): HTMLElement {
  const spot = h('div', { class: 'del' });
  const ask = () => spot.replaceChildren(h('div', { class: 'confirm', role: 'alert' },
    h('p', {}, photosOf(id).length ? 'Delete this receipt and its photos?' : 'Delete this receipt?'),
    deleteEffect(id) ? h('p', {}, deleteEffect(id)) : null,
    h('div', { class: 'two2in' },
      button('Yes, delete it', 'danger', async (): Promise<void> => {
        spot.inert = true;
        try {
          await deleteReceipt(id);
          if (fresh === id) fresh = '';
          close();
          toast('Receipt deleted');
        } catch (err) {
          if (isSignedIn()) toast(words(err));
          spot.inert = false;
          rest();
        }
      }),
      button('Keep it', 'second', rest))));
  const rest = () => spot.replaceChildren(button(label, 'link', () => {
    ask();
    spot.scrollIntoView({ block: 'nearest' });
  }));
  rest();
  return spot;
}

// ---- a receipt, and "Saved"

function receiptScreen(id: string): HTMLElement {
  const r = receiptOf(id)!;
  const line = (name: string, cents: number | null, note = '', cls = '') =>
    h('li', { class: cls }, h('span', {}, name, note ? h('small', {}, note) : null), h('span', { class: 'n' }, cents === null ? 'No price' : formatMoney(cents)));
  const items = itemsOf(id);
  const s = settle(r, items);
  const byItem = r.for === 'Split' && r.split_how === 'by_item';
  const FOR = { Both: 'both', Sarah: 'Sarah', Michael: 'Michael' } as const;
  return h('div', { class: 'detail' },
    title(r.store || 'No store name'), h('p', { class: 'sub1' }, r.date ? longDay(r.date) : 'No date'), h('p', { class: 'big' }, r.total_cents === null ? 'No total' : formatMoney(r.total_cents)),
    r.total_cents !== null && r.for ? h('p', {}, h('b', {}, whoseLine(r)), ' ', h('span', { class: 'quiet' }, [r.paid_by ? r.paid_by + ' paid.' : '', owesNow(r, s.owed)].filter(Boolean).join(' '))) : null,
    photoBlock(id, false),
    h('ul', { class: 'ditems' },
      ...items.map((i) => line(i.description || 'Item', i.amount_cents, i.category + (byItem ? ', ' + FOR[i.for] : ''))),
      r.extra_cents ? line('Tax and tip', r.extra_cents) : null,
      r.total_cents !== null && s.not_matched ? line(NOT_MATCHED, s.not_matched, 'The prices do not add up to the total') : null,
      line('Total', r.total_cents, '', 't')),
    r.total_cents !== null ? h('details', { class: 'fold' }, h('summary', {}, 'Totals by category'),
      h('ul', { class: 'ditems' }, ...categoryTotals(s).map((c) => line(c.category, c.cents))), h('p', { class: 'quiet' }, 'Tax and tip are included.')) : null,
    h('div', { class: 'acts' }, button('Change something', 'second', () => go('form', id, true)), deleteLink(id)));
}

const paidBackOf = (id: string) => S.paid_back.reduce((n, p) => n + (p.receipt_id === id ? p.amount_cents : 0), 0);

/** What this receipt still adds to Who owes, once some of it may have been paid back. */
function owesNow(r: Receipt, owed: number): string {
  const paid = paidBackOf(r.receipt_id);
  if (!paid || statusOf(r, itemsOf(r.receipt_id)) === 'Needs finishing') return owesLine(r.for, r.paid_by, owed);
  const open = owed - paid;
  return open === 0 ? 'Paid back.' : (open > 0 ? 'Michael owes Sarah ' : 'Sarah owes Michael ') + formatMoney(Math.abs(open)) + ' for this one, changed after it was paid back.';
}

/** What deleting a receipt does to Who owes, said in the question (SPEC: a paid-back one leaves the balance as it is). */
function deleteEffect(id: string): string {
  const r = receiptOf(id);
  if (!r) return '';
  const items = itemsOf(id);
  const open = owedOf(r, items) - (statusOf(r, items) === 'Needs finishing' ? 0 : paidBackOf(id));
  const paid = paidBackOf(id) !== 0 && statusOf(r, items) !== 'Needs finishing';
  if (paid && !open) return 'It was paid back already, so Who owes stays as it is.';
  if (paid) return `What was paid back stays paid. The ${formatMoney(Math.abs(open))} not paid back yet comes out of Who owes.`;
  return open ? `Its ${formatMoney(Math.abs(open))} comes out of Who owes.` : '';
}

/** "Michael $x, Sarah $y" or whose receipt it is. */
function whoseLine(r: Receipt): string {
  if (r.for !== 'Split') return r.for ? `${r.for}'s receipt` : '';
  const s = settle(r, itemsOf(r.receipt_id));
  return `Michael ${formatMoney(s.michael)}, Sarah ${formatMoney(s.sarah)}`;
}

function savedScreen(r: Receipt, unread: number): HTMLElement {
  const missing = stillMissing(r);
  const s = settle(r, itemsOf(r.receipt_id));
  const photos = photosOf(r.receipt_id);
  const where = h('p', { class: 'quiet', role: 'status' });
  const say = () => {
    const unsaved = notSaved(photosOf(r.receipt_id));
    where.textContent = 'It is in your Google Sheet' + (!photos.length ? '.' : unsaved ? '. ' + unsaved + (unsaved.endsWith('…') ? '' : '.') : photos.length === 1 ? ', with the photo.' : `, with ${photos.length} photos.`);
  };
  say();
  live(say);
  return h('div', { class: 'saved' }, tibia('saved', 'hop fade'), title('Saved'),
    h('p', { class: 'big2' }, [r.store || 'No store name', r.total_cents === null ? '' : formatMoney(r.total_cents)].filter(Boolean).join(', ')),
    r.total_cents !== null && r.for ? h('p', {}, whoseLine(r)) : null,
    r.total_cents !== null && r.for && r.paid_by ? h('p', {}, `${r.paid_by} paid. ${owesLine(r.for, r.paid_by, s.owed)}`) : null,
    !missing.length && splitOff(r) ? h('p', { class: 'warn' }, `The split is not between ${formatMoney(Math.min(0, r.total_cents ?? 0))} and ${formatMoney(Math.max(0, r.total_cents ?? 0))}, so Michael's part counts as ${formatMoney(s.michael)}. It says Check split in the list until it is fixed.`) : null,
    !missing.length && s.not_matched ? h('p', { class: 'warn' }, `The prices do not add up yet, so ${formatMoney(s.not_matched)} is Not matched. It says Check prices in the list until they do. The total counts.`) : null,
    missing.join() === 'who paid' ? h('p', { class: 'warn' }, 'Still missing: who paid. It says Who paid? in the list until then, and counts in no Who owes amount.') :
    missing.length ? h('p', { class: 'warn' }, `Still missing: ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')}. It says Needs finishing in the list until then, and counts in no total.`) : null,
    unread ? h('p', { class: 'warn' }, `${unread === 1 ? 'One amount was' : unread + ' amounts were'} not an amount that can be kept (not a number, over $99,999.99 or more than 2 decimals) and ${unread === 1 ? 'was' : 'were'} left empty.`) : null,
    where,
    button('Done', 'main', close), button('Add another', 'second', () => go('add', '', true)),
    button(missing.length || unread ? 'Fill it in now' : 'Change something', 'link', () => go('form', r.receipt_id, true)));
}
