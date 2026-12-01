import './style.css';
import { isSignedIn, whenSignedOut } from './client.ts';
import { signedOut, start } from './screens.ts';
import { queue, refresh } from './state.ts';
import { mountUpdateUi } from './update-ui.ts';

declare const __BUILD_ID__: string;
declare const __APP_VERSION__: string;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Version label + "Update available" bar. version.json is only written by the production build, so the dev
// server would just get a 404 on every poll; skip it there.
if (!import.meta.env.DEV) {
  mountUpdateUi(
    { versionLabel: $('version'), bar: $('update'), label: $('update-label'), updateButton: $<HTMLButtonElement>('update-btn'), notice: $('update-notice') },
    { version: __APP_VERSION__, build: __BUILD_ID__ },
    `${import.meta.env.BASE_URL}version.json`,
  );
} else {
  $('version').textContent = `Version ${__APP_VERSION__} (dev)`;
}

whenSignedOut(signedOut);
start();

// Back on this page, or back online: send what is waiting and look for what the other phone did.
function again() {
  if (!isSignedIn()) return;
  queue.kick();
  void refresh();
}
addEventListener('online', again);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') again(); });
