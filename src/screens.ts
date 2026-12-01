// The screens: the list underneath, and what opens on top of it (add, form, receipt, saved).
import { button, h, longDay, placeToast, shortDay, title, toast } from './dom.ts';
import { CallError, isSetUp, isSignedIn, signIn } from './client.ts';
import {
  addPhotos, categories, deletePhoto, deleteReceipt, draftFor, dropDraft, isAllThereIs, itemsOf, keepDraft, newId, onChange, photosOf, pictureOf,
  queue, rebase, receiptOf, refresh, rows, S, saveDraft, untouched, type Row, type ShownPhoto,
} from './state.ts';
import { asDollars, badAmounts, blankItem, isBadAmount, offeredTotal, stillMissing, type Draft } from './draft.ts';
import { formatMoney, type Receipt } from './shared/receipts.js';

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
  const now = JSON.stringify([all, S.loaded, S.problem]);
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
  const open = () => go(r.draft || needsFinishing(r) ? 'form' : 'receipt', r.id);
  const date = r.draft?.date || r.receipt?.date || '';
  const store = r.draft?.store.trim() || r.receipt?.store || (needsFinishing(r) ? 'Not finished yet' : 'No store name');
  const unsaved = notSaved(r.photos);
  const notes = [
    needsFinishing(r) && r.photos.length ? (unsaved || `${count(r.photos.length, 'photo')} kept`) : unsaved,
    r.draft ? 'Typing not saved yet' : '',
  ].filter(Boolean).join('. ');
  return h('tr', { class: 'row', onclick: open },
    h('td', {}, date ? shortDay(date) : h('span', { class: 'quiet' }, 'No date')),
    h('td', {},
      h('button', { type: 'button', class: 'rowbtn', onclick: (e: Event) => { e.stopPropagation(); open(); } },
        store, needsFinishing(r) ? h('span', { class: 'chip' }, 'Needs finishing') : null),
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
  if (await addPhotos(id, files)) go('form', id, place().name === 'add');
}

/** Photos dropped on the page or pasted: onto the open form, otherwise as a new receipt. */
function listenForPictures() {
  const take = (list: FileList | undefined) => {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name));
    if (!files.length || !isSignedIn()) return false;
    const at = place();
    if (at.name === 'form' && sheet.open) void addPhotos(at.id, files);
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

// ---- photos of one receipt

function photoBlock(receiptId: string, editing: boolean): HTMLElement {
  const block = h('div', { class: 'photos' });
  let open = '';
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
          onclick: () => { open = p === shown ? '' : p.photo_id; asking = false; draw(true); },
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
  const before = receiptOf(id);
  const d: Draft = draftFor(id) ?? untouched(id);
  const box = h('div', { class: 'check' });
  const notice = h('div', { role: 'alert' });
  const touched = () => { keepDraft(d); hints(); };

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
  function hints() {
    const offer = offeredTotal(d);
    useLine.hidden = offer === null;
    if (offer !== null) use.textContent = 'Use ' + asDollars(offer);
    for (const key of ['store', 'date', 'total'] as const) f[key].input.classList.toggle('need', !d[key].trim());
    mark(f.total.input, isBadAmount(d.total));
    mark(f.extra.input, isBadAmount(d.extra));
    const bad = badAmounts(d);
    badNote.textContent = bad ? `${bad === 1 ? 'One amount does' : bad + ' amounts do'} not look like money, like 12.50. You can still save.` : '';
  }

  const list = h('ul', { class: 'items' });
  const addItem = button('Add item', 'second', () => {
    d.items.push(blankItem(d.items.filter((i) => !i.gone)));
    touched();
    drawItems();
    (list.lastElementChild?.querySelector('input') as HTMLInputElement | null)?.focus();
  });
  function drawItems() {
    list.replaceChildren(...d.items.map((it, at) => {
      const name = () => it.description.trim() || 'this item';
      if (it.gone) {
        return h('li', { class: 'gone' }, h('span', {}, (it.description.trim() || 'Item') + ' deleted'),
          button('Undo', 'link', () => { it.gone = false; touched(); drawItems(); }, { 'aria-label': 'Undo, bring back ' + name() }));
      }
      const what = h('input', { id: 'n' + at, value: it.description, autocomplete: 'off', oninput: () => { it.description = what.value; del.setAttribute('aria-label', 'Delete ' + name()); touched(); } });
      const price = h('input', { id: 'p' + at, value: it.amount, inputmode: 'decimal', autocomplete: 'off', oninput: () => { it.amount = price.value; mark(price, isBadAmount(it.amount)); touched(); } });
      mark(price, isBadAmount(it.amount));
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
      return h('li', { class: 'open' }, h('label', {}, 'Item', what), h('label', { class: 'amt' }, 'Price', price), cat, del);
    }));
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
    notice.scrollIntoView({ block: 'center' });
  });
  const problem = (text: string, ...more: Node[]) => notice.replaceChildren(h('div', { class: 'errs' }, h('p', {}, text), ...more));
  function changedElsewhere() {
    rebase(d);
    keepDraft(d);
    problem('This receipt was changed on the other phone or computer. What you typed is still here. Tap Save again to keep yours.',
      button('Show the other version instead', 'link', () => { dropDraft(id); show(); }));
  }

  box.append(
    title(!before && !photosOf(id).length ? 'Type it in' : !before || !before.checked_at ? 'Fill it in, then save' : stillMissing(before).length ? 'Finish this receipt' : 'Change this receipt'),
    photoBlock(id, true), notice,
    h('div', { class: 'fields' }, f.store.label, f.date.label, f.total.label, useLine, f.extra.label),
    h('h2', { class: 'itemhead' }, 'Items'), list, addItem, badNote,
    h('div', { class: 'savebar' }, saveButton),
    h('div', { class: 'under' }, button('Finish later', 'link', close), deleteLink(id)));
  drawItems();
  hints();
  if (draftFor(id) && before && d.based_on !== before.revision) {
    if (d.sent.includes(before.revision)) rebase(d);
    else changedElsewhere();
  }
  return box;
}

/** "Delete this receipt", which asks once. */
function deleteLink(id: string): HTMLElement {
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
  const rest = () => spot.replaceChildren(button('Delete this receipt', 'link', () => {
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
  return h('div', { class: 'detail' },
    title(r.store || 'No store name'), h('p', { class: 'sub1' }, longDay(r.date)), h('p', { class: 'big' }, formatMoney(r.total_cents ?? 0)),
    photoBlock(id, false),
    h('ul', { class: 'ditems' },
      ...itemsOf(id).map((i) => line(i.description || 'Item', i.amount_cents, i.category)),
      r.extra_cents ? line('Tax and tip', r.extra_cents) : null,
      line('Total', r.total_cents, '', 't')),
    h('div', { class: 'acts' }, button('Change something', 'second', () => go('form', id, true)), deleteLink(id)));
}

function savedScreen(r: Receipt, unread: number): HTMLElement {
  const missing = stillMissing(r);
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
    missing.length ? h('p', { class: 'warn' }, `Still missing: ${missing.join(' and ')}. It says Needs finishing in the list until then, and counts in no total.`) : null,
    unread ? h('p', { class: 'warn' }, `${unread === 1 ? 'One amount was' : unread + ' amounts were'} not a number and ${unread === 1 ? 'was' : 'were'} left empty.`) : null,
    where,
    button('Done', 'main', close), button('Add another', 'second', () => go('add', '', true)),
    missing.length || unread ? button('Fill it in now', 'link', () => go('form', r.receipt_id, true)) : null);
}
