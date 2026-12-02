// Tibia, the household dog, in paper cut (approved by the owner 2026-12-01). Web copies of
// .forge/graphics-designer/tibia/s3-paper, made by .forge/builder/one-page-reader2/art.mjs at twice their display size.
import { h } from './dom.ts';
import banner from './assets/tibia/banner.webp';
import bannerPhone from './assets/tibia/banner-phone.webp';
import even from './assets/tibia/even.webp';
import peek from './assets/tibia/peek.webp';
import saved from './assets/tibia/saved.webp';
import sit from './assets/tibia/sit.webp';
import sniff from './assets/tibia/sniff.webp';
import tilt from './assets/tibia/tilt.webp';
import waiting from './assets/tibia/waiting.webp';

// [file, width, height of the web copy, what Tibia is doing]
const POSES = {
  even: [even, 239, 280, 'sitting and smiling'],
  peek: [peek, 253, 280, 'peeking over the box'],
  saved: [saved, 222, 260, 'jumping for joy'],
  sit: [sit, 205, 280, 'sitting'],
  sniff: [sniff, 484, 240, 'sniffing a receipt'],
  tilt: [tilt, 142, 220, 'head tilted, puzzled'],
  waiting: [waiting, 403, 200, 'lying down, waiting'],
} as const;
export type Pose = keyof typeof POSES;

/** Tibia in one pose. Beside words that already say it all, so hidden from screen readers unless named. */
export function tibia(pose: Pose, cls = '', named = false): HTMLImageElement {
  const [src, width, height, doing] = POSES[pose];
  return h('img', {
    src, width: String(width), height: String(height), decoding: 'async', class: ('tibia ' + cls).trim(),
    alt: named ? 'Tibia, ' + doing : '', ...(named ? {} : { 'aria-hidden': 'true' }),
  });
}

/** The same picture in another pose (the lock screen's dog tilts his head at a wrong passcode). */
export function pose(img: HTMLImageElement, to: Pose) {
  const [src, width, height] = POSES[to];
  if (img.getAttribute('src') === src) return;
  img.src = src;
  img.width = width;
  img.height = height;
}

/** The banner at the top: the wide drawing, or the shorter one on a phone. */
export function topBanner(): HTMLElement {
  return h('picture', { class: 'banner' },
    h('source', { media: '(min-width: 900px)', srcset: banner, width: '552', height: '280' }),
    h('img', { src: bannerPhone, width: '359', height: '200', alt: 'Tibia, running with a receipt', decoding: 'async' }));
}
