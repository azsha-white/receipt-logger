// Which reader reads a photo: Claude in the script when the household has a key, otherwise this phone.
// No DOM here, so the choice is tested on its own (test/frontend.test.ts).

export type ReaderName = 'claude' | 'phone';

/** Failures that are not about reading: sign in again, or the receipt was saved, deleted or is being read elsewhere. */
const NOT_THE_READER = ['SIGN_IN', 'NOT_FOUND', 'BAD_REQUEST', 'READING', 'NETWORK'];
/** Claude cannot read anything for this household now: no key, or the key was refused (wrong, revoked, out of credit). */
const CLAUDE_GONE = ['READER_OFF', 'READER_UNAVAILABLE'];

/** The first reader for a photo. listed: what the script's list said; refused: Claude already said no on this device. */
export function firstReader(listed: ReaderName | undefined, refused: boolean): ReaderName {
  return listed === 'phone' || refused ? 'phone' : 'claude';
}

/**
 * After Claude's reading failed with this code ('' when there was no answer in time).
 * now: who reads this photo instead, null when the phone cannot help. stop: ask only the phone from now on.
 */
export function afterClaude(code: string): { now: ReaderName | null; stop: boolean } {
  if (NOT_THE_READER.includes(code)) return { now: null, stop: false };
  return { now: 'phone', stop: CLAUDE_GONE.includes(code) };
}

/**
 * The photo "Take another photo" replaces (gate L12): only one, never the other parts of a long receipt. It is the last
 * photo that was read, since the retake is asked when the total, printed at the bottom, is missing or unsure. A photo
 * kept on another device is not read here and is left alone. Null when there is none.
 */
export function photoToRetake<P extends { order: number; state: string }>(photos: P[], maxRead: number): P | null {
  const read = photos.filter((p) => p.state !== 'elsewhere').sort((a, b) => a.order - b.order).slice(0, maxRead);
  return read.at(-1) ?? null;
}
