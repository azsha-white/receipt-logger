// The screens: the list underneath, and what opens on top of it (add, form, receipt, saved).
import { button, h, longDay, placeToast, shortDay, title, toast } from './dom.ts';
import { CallError, isSetUp, isSignedIn, signIn } from './client.ts';
import {
  addPhotos, categories, catchUp, deletePhoto, deleteReceipt, draftFor, dropDraft, isAllThereIs, isReading, isUnread, itemsOf, keepDraft, newId, onChange,
  photosOf, pictureOf, queue, readReceipt, readStateOf, rebase, receiptOf, refresh, rows, S, saveDraft, untouched, type Row, type ShownPhoto,
} from './state.ts';
import {
  asDollars, badAmounts, blankItem, doubtfulItem, draftOf, fillFromReading, fixFor, giveItem, hasItems, isBadAmount, kept, moneyOf, offeredTotal, readingOf,
  stillMissing, type Draft, type DraftItem,
} from './draft.ts';
import { choice, owesLine, whoseBlock } from './whose.ts';
import { categoryTotals, findDuplicate, formatMoney, MAX_READ_PHOTOS, NOT_MATCHED, settle, statusOf, type Receipt } from './shared/receipts.js';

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

function closeSheet() {
  if (sheet.open) sheet.close();
  placeToast();
  sheet.replaceChildren();
}

function show() {
  stopLive.forEach((stop) => stop());
  stopLive = [];
  document.body.classList.toggle('locked', !isSignedIn());
  if (!isSignedIn()) {
    closeSheet();
    app.replaceChildren(lockScreen());
    drawnHome = '';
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
  if (!sheet.open) sheet.showModal();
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

function lockScreen(): HTMLElement {
  if (!isSetUp) {
    return h('main', { class: 'lockpage' }, title('Our receipts'), h('p', {}, 'This page is not connected to your Google Sheet yet. The owner of the Sheet still has to finish the setup guide.'));
  }
  const problem = h('p', { class: 'err', id: 'codeerr', role: 'alert' }, asked ? 'Please put in the household passcode again.' : '');
  const code = h('input', { id: 'code', type: 'password', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  const enter = h('button', { class: 'main', type: 'submit' }, 'Come in');
  const form = h('form', { class: 'lock' },
    title('Our receipts'), h('label', { for: 'code' }, 'Household passcode'), code, problem, enter,
    h('p', { class: 'quiet' }, 'You only do this once on each phone or computer.'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!code.value.trim() || enter.disabled) return;
    enter.disabled = true;
    enter.textContent = 'One moment…';
    problem.textContent = '';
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
      if (c === 'WRONG_PASSCODE') {
        code.setAttribute('aria-invalid', 'true');
        code.setAttribute('aria-describedby', 'codeerr');
      }
      code.focus();
    }
  });
  return h('main', { class: 'lockpage' }, form);
}

// ---- the list

const needsFinishing = (r: Row) => !r.receipt || stillMissing(r.receipt).length > 0;
/** Only who paid is missing: the list asks just that. */
const onlyPayer = (r: Row) => !!r.receipt && stillMissing(r.receipt).join() === 'who paid';
const pricesOff = (r: Row) => !!r.receipt && statusOf(r.receipt, itemsOf(r.id)) === 'Check prices';

function notSaved(photos: readonly ShownPhoto[]): string {
  const big = photos.filter((p) => p.state === 'too big').length;
  if (big) return `${count(big, 'photo')} too big to keep (10 MB at most)`;
  const n = photos.filter((p) => p.state === 'failed').length;
  if (n) return n === 1 ? 'Photo not saved yet, trying again' : `${n} photos not saved yet, trying again`;
  const sending = photos.filter((p) => p.state === 'sending').length;
  return sending ? (sending === 1 ? 'Saving photo…' : `Saving ${sending} photos…`) : '';
}

let drawnHome = '';
function drawHome() {
  const all = rows();
  const now = JSON.stringify([all.map((r) => [r, pricesOff(r), isReading(r.id)]), S.loaded, S.problem]);
  if (now === drawnHome) return; // the same list: leave the focus where it is
  drawnHome = now;
  // What needs finishing comes first, then the newest.
  const key = (r: Row) => (needsFinishing(r) ? '1' : '0') + (needsFinishing(r) ? '' : r.receipt!.date) + (r.receipt?.added_at ?? '9') + r.id;
  all.sort((a, b) => (key(a) < key(b) ? 1 : -1));
  const unsaved = notSaved(all.flatMap((r) => r.photos).filter((p) => p.state === 'failed' || p.state === 'too big'));

  const grid = h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Store'), h('th', { class: 'n' }, 'Total'))),
    h('tbody', {}, ...all.map(rowOf)));
  const nothing = !S.loaded && !S.problem ? 'Getting your receipts…' : S.loaded && !all.length ? 'Nothing here yet. Add your first receipt.' : '';

  app.replaceChildren(h('main', {},
    h('header', { class: 'top' }, h('div', { class: 'sumline' }, title('Our receipts'), button('Add a receipt', 'main addbtn', () => go('add')))),
    h('div', { role: 'status' },
      unsaved ? h('p', { class: 'warn' }, unsaved + '. Keep this page open until it is done.') : null,
      S.problem ? h('p', { class: 'warn' }, S.problem + ' ', button('Try again', 'link', () => { queue.kick(); void refresh(); })) : null),
    h('section', { class: 'rec' }, h('h2', { class: 'sr' }, 'Receipts'), all.length ? grid : null, nothing ? h('p', { class: 'quiet' }, nothing) : null),
    h('div', { class: 'bar' }, button('Add a receipt', 'main', () => go('add')))));
}

function rowOf(r: Row): HTMLElement {
  const reading = needsFinishing(r) && isReading(r.id);
  const open = () => go(reading && !r.draft ? 'reading' : isUnread(r) ? 'photos' : r.draft || needsFinishing(r) || pricesOff(r) ? 'form' : 'receipt', r.id);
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
        store, onlyPayer(r) ? h('span', { class: 'chip' }, 'Who paid?') : needsFinishing(r) ? h('span', { class: 'chip' }, 'Needs finishing') : pricesOff(r) ? h('span', { class: 'chip' }, 'Check prices') : null),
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
  return h('div', { class: 'add' }, title('Reading your receipt'),
    h('p', { role: 'status' }, n === 1 ? 'Your photo is already kept.' : `Your ${n} photos are already kept.`),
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
      oninput: () => { d[key] = input.value; touched(); },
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
    const offer = offeredTotal(d);
    if (offer === null) return;
    d.total = f.total.input.value = offer;
    touched();
    f.total.input.focus();
  });
  const useLine = h('p', { class: 'useline' }, use, h('span', { class: 'quiet' }, ' Items plus tax and tip'));

  const mark = (input: HTMLInputElement, bad: boolean) => { if (bad) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); };
  const badNote = h('p', { class: 'err' });
  const missed = h('p', { class: 'warn', role: 'status' });
  const twice = h('div', { role: 'status' });
  const off = h('p', { class: 'warn', role: 'status' });
  let twin = '';
  function hints() {
    const offer = offeredTotal(d);
    useLine.hidden = offer === null;
    if (offer !== null) use.textContent = 'Use ' + asDollars(offer);
    for (const key of ['store', 'date', 'total'] as const) f[key].input.classList.toggle('need', !d[key].trim());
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
    if (T !== null && diff) {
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
    itemHints.forEach((fn) => fn());
    badNote.textContent = bad ? `${bad === 1 ? 'One amount does' : bad + ' amounts do'} not look like money, like 12.50. You can still save.` : '';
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
      const what = h('input', { id: 'n' + at, value: it.description, autocomplete: 'off', oninput: () => { it.description = what.value; del.setAttribute('aria-label', 'Delete ' + name()); touched(); } });
      const price = h('input', { id: 'p' + at, value: it.amount, inputmode: 'decimal', autocomplete: 'off', oninput: () => { it.amount = price.value; it.unsure = false; look(); touched(); } });
      const look = () => { mark(price, isBadAmount(it.amount)); price.classList.toggle('need', it.unsure || (!!d.read_at && !it.amount.trim() && !!it.description.trim())); };
      look();
      const names = categories();
      const cat = h('select', { class: 'cat', id: 'c' + at, 'aria-label': 'Category', onchange: () => { it.category = cat.value; touched(); } },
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
      return h('li', { class: it.unsure ? 'open unsure' : 'open' }, h('label', {}, 'Item', what), h('label', { class: 'amt' }, 'Price', price),
        it.unsure && it !== doubt ? h('small', { class: 'full' }, 'Not sure we read this price right.') : null, cat, del, forw);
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
    const now = JSON.stringify([open, r?.reading, st, left]);
    if (now === noted) return;
    noted = now;
    const again = (text: string) => button(text, 'link', () => readNow(id));
    const failed = st?.phase === 'failed' ? st.text : r?.reading === 'failed' ? 'We could not read that one. Please type in what you see.' : '';
    readNote.replaceChildren(...(!open ? [] :
      st?.phase === 'reading' ? [h('p', { class: 'quiet' }, 'Still reading your photo. What it finds fills in what is empty here.')] :
      failed ? [h('div', { class: 'warn' }, h('p', {}, failed), again('Try reading again'))] :
      r?.reading === 'partly' ? [again('Try reading again')] :
      r?.reading === 'ok' ? [] : [again('Read the photo')]));
    if (open && left && r && readingOf(r)) readNote.append(h('p', { class: 'warn' }, `The first ${n - left} of ${n} photos were read. All of them are kept.`));
  }

  let seen = d.read_at ?? '';
  const base = untouched(id);
  /** A reading that arrives while the form is open goes into what is still empty. */
  function arrived() {
    if (box.inert) return;
    const r = receiptOf(id);
    if (r && !r.checked_at && readingOf(r) && readingOf(r) !== d.read_at && draftFor(id) !== d) fillFromReading(d, base, draftOf(r, itemsOf(id)));
    drawReadNote();
    if ((d.read_at ?? '') === seen) return;
    seen = d.read_at ?? '';
    for (const key of ['store', 'date', 'total', 'extra'] as const) if (f[key].input.value !== d[key]) f[key].input.value = d[key];
    decide();
    drawItems();
    whose.sync();
  }

  const saveButton = button('Save', 'main', async () => {
    saveButton.textContent = 'Saving…';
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
      } else problem(words(err) + ' Nothing you typed is lost.');
    }
    box.inert = false;
    saveButton.textContent = 'Save';
    arrived();
    notice.scrollIntoView({ block: 'center' });
  });
  const problem = (text: string, ...more: Node[]) => notice.replaceChildren(h('div', { class: 'errs' }, h('p', {}, text), ...more));
  function changedElsewhere() {
    rebase(d);
    keepDraft(d);
    problem('This receipt was changed on the other phone or computer. What you typed is still here. Tap Save again to keep yours.',
      button('Show the other version instead', 'link', () => { dropDraft(id); show(); }));
    whose.sync();
  }

  box.append(
    title(!before && !photosOf(id).length ? 'Type it in' : !before || !before.checked_at ? (d.read_at ? 'Check it, then save' : 'Fill it in, then save') : stillMissing(before).length ? 'Finish this receipt' : 'Change this receipt'),
    notice, readNote, missed, twice, photoBlock(id, true, !before?.checked_at && !d.read_at),
    h('div', { class: 'fields' }, f.store.label, f.date.label, f.total.label, useLine, f.extra.label),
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
    r.total_cents !== null && r.for ? h('p', {}, h('b', {}, whoseLine(r)), ' ', h('span', { class: 'quiet' }, [r.paid_by ? r.paid_by + ' paid.' : '', owesLine(r.for, r.paid_by, s.owed)].filter(Boolean).join(' '))) : null,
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
  const svg = 'http://www.w3.org/2000/svg';
  const tick = document.createElementNS(svg, 'svg');
  tick.setAttribute('class', 'tick');
  tick.setAttribute('viewBox', '0 0 64 64');
  tick.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(svg, 'circle');
  for (const [k, v] of [['cx', '32'], ['cy', '32'], ['r', '30']]) circle.setAttribute(k, v);
  const path = document.createElementNS(svg, 'path');
  path.setAttribute('d', 'M19 33l9 9 18-20');
  tick.append(circle, path);

  const where = h('p', { class: 'quiet', role: 'status' });
  const say = () => {
    const unsaved = notSaved(photosOf(r.receipt_id));
    where.textContent = 'It is in your Google Sheet' + (!photos.length ? '.' : unsaved ? '. ' + unsaved + (unsaved.endsWith('…') ? '' : '.') : photos.length === 1 ? ', with the photo.' : `, with ${photos.length} photos.`);
  };
  say();
  live(say);
  return h('div', { class: 'saved' }, tick, title('Saved'),
    h('p', { class: 'big2' }, [r.store || 'No store name', r.total_cents === null ? '' : formatMoney(r.total_cents)].filter(Boolean).join(', ')),
    r.total_cents !== null && r.for ? h('p', {}, whoseLine(r)) : null,
    r.total_cents !== null && r.for && r.paid_by ? h('p', {}, `${r.paid_by} paid. ${owesLine(r.for, r.paid_by, s.owed)}`) : null,
    !missing.length && s.not_matched ? h('p', { class: 'warn' }, `The prices do not add up yet, so ${formatMoney(s.not_matched)} is Not matched. It says Check prices in the list until they do. The total counts.`) : null,
    missing.join() === 'who paid' ? h('p', { class: 'warn' }, 'Still missing: who paid. It says Who paid? in the list until then, and counts in no Who owes amount.') :
    missing.length ? h('p', { class: 'warn' }, `Still missing: ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')}. It says Needs finishing in the list until then, and counts in no total.`) : null,
    unread ? h('p', { class: 'warn' }, `${unread === 1 ? 'One amount was' : unread + ' amounts were'} not a number and ${unread === 1 ? 'was' : 'were'} left empty.`) : null,
    where,
    button('Done', 'main', close), button('Add another', 'second', () => go('add', '', true)),
    button(missing.length || unread ? 'Fill it in now' : 'Change something', 'link', () => go('form', r.receipt_id, true)));
}
