// What a picked file really is, and getting a photo ready to send.
import { MAX_PHOTO_BYTES } from './shared/receipts.js';

export type SniffedFormat = 'jpeg' | 'png' | 'webp' | 'heic' | 'unknown';

/** The real format from the first bytes: a phone can label HEIC bytes as image/jpeg. */
export function sniffImageFormat(bytes: Uint8Array): SniffedFormat {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'jpeg';
  if (at(0) === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(ascii(8, 12))) return 'heic';
  return 'unknown';
}

export const LONGEST_SIDE = 2000;

/** The size to draw a picture at: never bigger than it is. */
export function fitInside(width: number, height: number, longest = LONGEST_SIDE): [number, number] {
  const k = Math.min(1, longest / Math.max(width, height));
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

/** Turned the right way up, at most 2000 px, JPEG. What the browser cannot open is sent as it is. */
export async function readyToSend(bytes: ArrayBuffer, type: string): Promise<{ mime: string; blob: Blob }> {
  const drawn = await redraw(new Blob([bytes], { type })).catch(() => null);
  if (drawn) return { mime: 'image/jpeg', blob: drawn };
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new Error('TOO_BIG');
  const sniffed = sniffImageFormat(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  const mime = sniffed !== 'unknown' ? `image/${sniffed}` : /^image\/[a-z0-9.+-]{1,40}$/.test(type) ? type : 'application/octet-stream';
  return { mime, blob: new Blob([bytes], { type: mime }) };
}

async function redraw(blob: Blob): Promise<Blob | null> {
  const picture = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const [width, height] = fitInside(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d');
  if (!pen) return null;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, width, height);
  pen.drawImage(picture, 0, 0, width, height);
  picture.close();
  return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
}

export function toBase64(blob: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).replace(/^[^,]*,/, ''));
    reader.onerror = () => fail(reader.error ?? new Error('The photo could not be read.'));
    reader.readAsDataURL(blob);
  });
}

export function fromBase64(base64: string, mime: string): Blob {
  return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: mime });
}
