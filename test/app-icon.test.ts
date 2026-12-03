import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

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

test('every icon and the manifest named in index.html is a file in public/, at its size', () => {
  const links = [...html.matchAll(/<link rel="([^"]+)"[^>]*href="([^"]+)"/g)].map((m) => ({ rel: m[1], href: m[2] }));
  assert.deepEqual(links.map((l) => l.rel), ['icon', 'apple-touch-icon', 'manifest']);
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
  // Not standalone: the page has never asked for it, so the Home Screen icon behaves as before.
  assert.equal(m.display, 'browser');
  assert.deepEqual(m.icons.map((i: { purpose: string; sizes: string }) => i.purpose + ' ' + i.sizes),
    ['any 192x192', 'any 512x512', 'maskable 192x192', 'maskable 512x512']);
  for (const i of m.icons) {
    assert.ok(!i.src.startsWith('/'), i.src + ' is relative to the manifest, so GitHub Pages finds it');
    const [w, h] = pngSize(i.src);
    assert.equal(w + 'x' + h, i.sizes);
  }
});

test('the page may load its manifest and nothing more than before', () => {
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
  assert.match(csp, /(^|; )default-src 'none'(;|$)/);
  assert.match(csp, /(^|; )manifest-src 'self'(;|$)/);
});
