import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { appManifest, appManifestHref, MANIFEST } from '../src/app-manifest.ts';
import { connect } from '../src/connect.ts';
import { PAGE_URL } from '../src/shared/receipts.js';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const pngSize = (name: string) => {
  const b = readFileSync(new URL('public/' + name, root));
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', name + ' is a PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('the page is called Bark & Budget, in the tab and on the iPhone Home Screen', () => {
  assert.match(html, /<title>Bark &amp; Budget<\/title>/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="Bark &amp; Budget" \/>/);
});

test('every icon named in index.html is a file in public/, at its size', () => {
  const links = [...html.matchAll(/<link rel="([^"]+)"[^>]*href="([^"]+)"/g)].map((m) => ({ rel: m[1], href: m[2] }));
  assert.deepEqual(links.map((l) => l.rel), ['icon', 'apple-touch-icon']);
  // The manifest link is the page's to add (src/client.ts): Chrome keeps the first manifest it reads.
  assert.doesNotMatch(html, /rel="manifest"/);
  const client = readFileSync(new URL('src/client.ts', root), 'utf8');
  assert.match(client, /BASE_URL \+ 'manifest\.webmanifest'/);
  assert.ok(existsSync(new URL('public/manifest.webmanifest', root)));
  for (const { href } of links) {
    assert.match(href, /^\/[\w.-]+$/, href + ' starts at the base, which Vite puts in front');
    assert.ok(existsSync(new URL('public' + href, root)), href + ' is in public/');
  }
  assert.deepEqual(pngSize('favicon-32.png'), [32, 32]);
  assert.deepEqual(pngSize('apple-touch-icon-180.png'), [180, 180]);
});

test('the manifest: the name, icons that exist, and the Home Screen opening the page it was added from', () => {
  const m = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8'));
  assert.equal(m.name, 'Bark & Budget');
  assert.equal(m.short_name, 'Bark & Budget');
  assert.equal(m.scope, './');
  // No start_url: an iPhone then opens the address it was added from, ?connect= included. "./" would drop it.
  assert.equal('start_url' in m, false);
  // Its own app, without the address bar, on iPhone and Android alike.
  assert.equal(m.display, 'standalone');
  assert.deepEqual(m.icons.map((i: { purpose: string; sizes: string }) => i.purpose + ' ' + i.sizes),
    ['any 192x192', 'any 512x512', 'maskable 192x192', 'maskable 512x512']);
  for (const i of m.icons) {
    assert.ok(!i.src.startsWith('/'), i.src + ' is relative to the manifest, so GitHub Pages finds it');
    const [w, h] = pngSize(i.src);
    assert.equal(w + 'x' + h, i.sizes);
  }
});

test('iPhone opens the Home Screen icon as its own app too, with dark status bar text on the light page', () => {
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<meta name="mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="default" \/>/);
  // No viewport-fit=cover: the page never runs under the status bar or the Home indicator.
  assert.doesNotMatch(html, /viewport-fit/);
});

test('the page may load its manifest and nothing more than before', () => {
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
  assert.match(csp, /(^|; )default-src 'none'(;|$)/);
  // data: only for the manifest the page writes itself once connected (src/app-manifest.ts).
  assert.match(csp, /(^|; )manifest-src 'self' data:(;|$)/);
});

test('connected, the Home Screen app starts at the address that names the household script', () => {
  const A = 'https://script.google.com/macros/s/FAKE-household-one_123/exec';
  // The file the bare page links to is the same manifest, less start_url.
  assert.deepEqual(JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8')), MANIFEST);
  const m = appManifest(PAGE_URL + '?connect=old#home', A);
  assert.equal(m.start_url, PAGE_URL + '?connect=' + encodeURIComponent(A));
  assert.equal(m.scope, PAGE_URL);
  assert.ok(m.start_url.startsWith(m.scope));
  assert.equal(m.display, 'standalone');
  assert.deepEqual(m.icons.map((i) => i.src), MANIFEST.icons.map((i) => PAGE_URL + i.src));
  // Opened with empty storage (an iPhone Home Screen app), that address connects to the script.
  const store = { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 };
  assert.equal(connect(m.start_url, store, 'PASTE_APPS_SCRIPT_URL_HERE', () => true).url, A);
  const href = appManifestHref(PAGE_URL, A);
  assert.ok(href.startsWith('data:application/manifest+json,'));
  assert.deepEqual(JSON.parse(decodeURIComponent(href.slice(href.indexOf(',') + 1))), appManifest(PAGE_URL, A));
});
