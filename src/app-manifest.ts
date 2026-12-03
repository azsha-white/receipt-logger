// The Home Screen manifest. public/manifest.webmanifest is the one the bare page links to: it has no start_url, so an
// icon opens the address it was added from. Once the page knows its household's script, client.ts points the manifest
// link at appManifestHref(): the same manifest with start_url set to this page with ?connect=<script>, so the Home Screen
// app (which starts with storage of its own on an iPhone) opens connected. Chrome installs a page as an app only when its
// manifest names a start_url, so this is also what makes it its own app on Android.

export const MANIFEST = {
  name: 'Bark & Budget',
  short_name: 'Bark & Budget',
  scope: './',
  display: 'standalone',
  background_color: '#CFE6F8',
  theme_color: '#CFE6F8',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

/** The manifest of a page at `page` (its folder, e.g. https://…/receipt-logger/) connected to `script`. Addresses are
 * whole, as a data: manifest has no address of its own to resolve them against. */
export function appManifest(page: string, script: string) {
  const start = new URL(page);
  start.search = '';
  start.hash = '';
  start.searchParams.set('connect', script);
  return {
    ...MANIFEST,
    start_url: start.href,
    scope: new URL(MANIFEST.scope, page).href,
    icons: MANIFEST.icons.map((i) => ({ ...i, src: new URL(i.src, page).href })),
  };
}

export function appManifestHref(page: string, script: string): string {
  return 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(appManifest(page, script)));
}
