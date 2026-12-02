// The lower part of the form: whose it is, the split with both amounts, and who paid.
import { button, h } from './dom.ts';
import { backToEven, moneyOf, partTooBig, pickPayer, pickWhose, typePart, type Draft } from './draft.ts';
import { formatMoney, plainMoney, type Payer } from './shared/receipts.js';

/** A row of buttons of which one is pressed. */
export function choice<T extends string>(label: string, cls: string, options: readonly (readonly [T, string])[], current: () => string, pick: (v: T) => void) {
  const buttons = options.map(([v, text]) => ({ v, el: button(text, 'pick pick-' + v.toLowerCase(), () => { pick(v); sync(); }) }));
  const sync = () => buttons.forEach((b) => b.el.setAttribute('aria-pressed', String(current() === b.v)));
  sync();
  return { el: h('div', { class: cls, role: 'group', 'aria-label': label }, ...buttons.map((b) => b.el)), sync };
}

/** "Michael owes Sarah $x for this one." '' while it cannot be known. */
export function owesLine(whose: string, payer: string, owed: number | null): string {
  if (!whose || !payer || owed === null) return '';
  if (!owed) return 'Nobody owes anything for this one.';
  return (owed > 0 ? 'Michael owes Sarah ' : 'Sarah owes Michael ') + formatMoney(Math.abs(owed)) + ' for this one.';
}

/**
 * changed: something was picked or typed here. toItems: show the items so they can be given to one person.
 * Call sync after anything else on the form changes.
 */
export function whoseBlock(d: Draft, changed: () => void, toItems: () => void): { el: HTMLElement; sync: () => void; askPayer: () => void } {
  let out = false; // what was typed cannot be a part of the total
  const touched = () => { changed(); sync(); };

  const whose = choice('Whose is it?', 'whopick', [['Sarah', 'Sarah'], ['Michael', 'Michael'], ['Split', 'Split']] as const, () => d.rest.for, (v) => {
    out = false;
    pickWhose(d, v);
    touched();
  });
  const paidNote = h('p', { class: 'err', id: 'fpaiderr', role: 'alert' });
  const paid = h('select', { id: 'fpaid', onchange: () => { pickPayer(d, paid.value as Payer); touched(); } },
    h('option', { value: '' }, 'Choose who paid'), h('option', { value: 'Sarah' }, 'Sarah'), h('option', { value: 'Michael' }, 'Michael'));

  const part = (who: 'Sarah' | 'Michael') => {
    const input = h('input', {
      id: who === 'Sarah' ? 'fS' : 'fM', inputmode: 'decimal', autocomplete: 'off',
      oninput: () => { out = !typePart(d, who, input.value); touched(); },
      onchange: () => sync(true),
    });
    return { who, input, label: h('label', {}, who, input) };
  };
  const parts = [part('Sarah'), part('Michael')];
  const boxes = h('div', { class: 'two2in' }, ...parts.map((p) => p.label));
  const note = h('span', {});
  const even = button('Back to half and half', 'link', () => { out = false; backToEven(d); touched(); });
  const byItem = button('Split it by item', 'link', toItems);
  const line = h('p', { class: 'quiet', role: 'status' }, note);
  const split = h('div', { class: 'split' }, boxes, line, h('div', { class: 'pair' }, byItem, even));
  const owes = h('p', { class: 'owes', role: 'status' });

  function sync(all = false) {
    whose.sync();
    paid.value = d.rest.paid_by;
    if (d.rest.paid_by) {
      paid.removeAttribute('aria-invalid');
      paid.removeAttribute('aria-describedby');
      paidNote.textContent = '';
    }
    const { receipt, settled } = moneyOf(d);
    const T = receipt.total_cents;
    const off = partTooBig(d); // kept as typed, counted as the nearest end of 0..total: Check split
    split.hidden = d.rest.for !== 'Split';
    boxes.hidden = T === null;
    if (settled) {
      const m = off && T !== null && d.rest.michael_cents !== null ? d.rest.michael_cents : settled.michael;
      const shown = { Michael: m, Sarah: off && T !== null ? T - m : settled.sarah };
      for (const p of parts) if (all || document.activeElement !== p.input) p.input.value = plainMoney(shown[p.who]);
    }
    const bad = out || off;
    line.className = bad ? 'warn' : 'quiet';
    parts.forEach((p) => { if (out && document.activeElement === p.input && !all) p.input.setAttribute('aria-invalid', 'true'); else p.input.removeAttribute('aria-invalid'); });
    const how = d.rest.split_how;
    note.textContent =
      T === null ? 'Half and half. Both amounts show once there is a total.' :
      off && settled ? `Each part must be between ${formatMoney(Math.min(0, T))} and ${formatMoney(Math.max(0, T))}. Until it is, Michael's part counts as ${formatMoney(settled.michael)} and Sarah's as ${formatMoney(settled.sarah)}, and the list says Check split.` :
      bad ? `Each part must be between ${formatMoney(Math.min(0, T))} and ${formatMoney(Math.max(0, T))}. It is half and half again.` :
      how === 'by_item' ? 'From the items you marked.' :
      how === 'amount' ? `Adds up to ${formatMoney(T)}.` : 'Half and half. Type a different amount if you like.';
    if (all) out = false;
    even.hidden = how !== 'by_item' && how !== 'amount';
    owes.textContent = owesLine(d.rest.for, d.rest.paid_by, settled ? settled.owed : null);
    owes.hidden = !owes.textContent;
  }
  sync();
  return {
    el: h('div', { class: 'whose' },
      h('h2', { class: 'q' }, 'Whose is it?'), whose.el, split,
      h('div', { class: 'paidrow' }, h('label', { for: 'fpaid' }, 'Who paid?'), paid, paidNote, owes)),
    sync: () => sync(),
    /** Save needs Who paid: say so where it is chosen, and go there. */
    askPayer: () => {
      paid.setAttribute('aria-invalid', 'true');
      paid.setAttribute('aria-describedby', 'fpaiderr');
      paidNote.textContent = 'Choose who paid to save';
      paid.focus();
      paid.scrollIntoView({ block: 'center' });
    },
  };
}
