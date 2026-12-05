/**
 * The reel set's format: the forms a reel is recorded in, the two encodings and where each file of a
 * set sits. Separate from the files, so the format can be read without loading one.
 *
 * A set lives at `assets/tour/<form>/` and serves every locale, since its recordings draw the interface's words
 * in signs of no language and the captions under a reel are the app's own text: `<kind>.mp4` (H.264, which every supported engine plays), `<kind>.jpg`
 * (the poster, the reel's last frame) and `reels.json` (`{ <kind>: { end, segs: [[segId, start], ...] } }`).
 * One export tool writes the sets at `REEL_SIZE`; no set is edited by hand.
 */
/** The four arrangements a reel is recorded in: the input mode, then the screen's shape. */
export type ReelForm = 'mouse-land' | 'mouse-tall' | 'touch-tall' | 'touch-land';

/** Each form's recorded frame in video px, 720p-class: within 1280x720 landscape or 720x1280 upright. */
export const REEL_SIZE: Readonly<Record<ReelForm, { w: number; h: number }>> = {
  'mouse-land': { w: 1152, h: 720 }, 'mouse-tall': { w: 500, h: 720 }, 'touch-tall': { w: 540, h: 720 }, 'touch-land': { w: 1280, h: 590 },
};

/** Each form's recorded frame, width over height. */
export const REEL_ASPECT = Object.fromEntries(Object.entries(REEL_SIZE).map(([form, { w, h }]) => [form, w / h])) as Record<ReelForm, number>;

/** The `<source type>` the reels declare, its codecs those they are encoded with. */
export const REEL_TYPES = { mp4: 'video/mp4; codecs="avc1.640020"' } as const;

/** Where the files of reel `kind` sit in the set of `form`, as paths under `assets/tour/`. */
export function reelPaths(form: ReelForm, kind: string): { mp4: string; poster: string; timing: string } {
  return { mp4: `${form}/${kind}.mp4`, poster: `${form}/${kind}.jpg`, timing: `${form}/reels.json` };
}

/** A reel's segments: each one's id and start in seconds, in order, and where the last ends. */
export interface ReelTiming { end: number; segs: readonly (readonly [id: string, start: number])[] }

function isTiming(value: unknown): value is ReelTiming {
  const v = value as ReelTiming | null;
  return typeof v?.end === 'number' && Array.isArray(v.segs)
    && v.segs.every((s) => Array.isArray(s) && typeof s[0] === 'string' && typeof s[1] === 'number');
}

/** Reel `kind`'s timing in a set's `reels.json` as parsed, null where the table lacks it or its
 *  entry is not a timing. */
export function reelTimingIn(table: unknown, kind: string): ReelTiming | null {
  const timing = table !== null && typeof table === 'object' ? (table as Record<string, unknown>)[kind] : undefined;
  return isTiming(timing) ? timing : null;
}
