// Small helpers for building the page. Everything a person typed goes in as text, never as HTML.

type Props = Record<string, unknown>;
type Kid = Node | string | null | false | undefined;

/** Make an element: h('button', { class: 'main', onclick: save }, 'Save'). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (typeof value === 'function') el.addEventListener(name.slice(2), value as EventListener);
    else if (name === 'value') (el as HTMLInputElement).value = String(value);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  el.append(...kids.filter((k): k is Node | string => k !== null && k !== undefined && k !== false));
  return el;
}

export const button = (text: string, cls: string, onclick: () => void, props: Props = {}) =>
  h('button', { type: 'button', class: cls, onclick, ...props }, text);

/** The heading of a screen. It takes the focus when the screen opens. */
export const title = (text: string) => h('h1', { tabindex: '-1' }, text);

const toastBox = document.getElementById('toast')!;
const sheet = document.getElementById('sheet') as HTMLDialogElement;
/** An open dialog covers everything outside it, so the message goes inside. */
export const placeToast = () => (sheet.open ? sheet : document.body).append(toastBox);

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string) {
  placeToast();
  toastBox.textContent = text;
  toastBox.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastBox.classList.remove('on'), 4000);
}

const asDate = (day: string) => new Date(day + 'T12:00:00');
export const shortDay = (day: string) =>
  asDate(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(day.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) });
export const longDay = (day: string) => asDate(day).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

/** Today on this device, YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
