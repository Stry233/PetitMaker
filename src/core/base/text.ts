/** `v` cut to at most `max` UTF-16 units, never ending in half a surrogate pair, and trimmed before
 *  and after the cut unless `trim` is false; null when `v` is no string or nothing is left. */
export function clampText(v: unknown, max: number, { trim = true }: { trim?: boolean } = {}): string | null {
  if (typeof v !== 'string') return null;
  let text = (trim ? v.trim() : v).slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  if (trim) text = text.trim();
  return text || null;
}

/** Everything that ends or breaks a line (line ends, tabs, control characters), with the space around it. */
const BREAKS = /[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** Characters that draw nothing and change how text reads or is ordered: the soft hyphen, zero-width spaces and joiners,
 *  the marks, embeddings, overrides and isolates of text direction, and the byte-order mark. */
const UNSEEN = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const PICTOGRAPH_BEFORE = /[\udc00-\udfff\ufe0f\u2600-\u27bf]/;
const PICTOGRAPH_AFTER = /[\ud800-\udbff\u2600-\u27bf]/;

/** `text` on one line, as it is seen: no character that draws nothing stays but a joiner between two pictographs, which
 *  makes one emoji of them, and every run of line ends, control characters and space is one space, with none at either end. */
export function oneLine(text: string): string {
  const seen = text.replace(UNSEEN, (mark, at: number) => (
    mark === '\u200d' && PICTOGRAPH_BEFORE.test(text.charAt(at - 1)) && PICTOGRAPH_AFTER.test(text.charAt(at + 1)) ? mark : ''
  ));
  return seen.replace(BREAKS, ' ').trim();
}

/** `template` with every `{key}` of `vars` replaced by its value; any other brace stays as written. */
export function fillTokens(template: string, vars: Readonly<Record<string, string>>): string {
  return Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), template);
}

/** `s` with every regular-expression metacharacter escaped, so it matches itself literally. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface GraphemeSegmenter { segment(text: string): Iterable<{ segment: string }> }
type SegmenterConstructor = new (locale: undefined, options: { granularity: 'grapheme' }) => GraphemeSegmenter;
const Segmenter = (Intl as typeof Intl & { Segmenter?: SegmenterConstructor }).Segmenter;
const segmenter = Segmenter ? new Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** User-perceived characters keep combining marks, emoji modifiers and joined sequences intact. */
export function graphemes(text: string): string[] {
  if (segmenter) return Array.from(segmenter.segment(text), part => part.segment);
  const parts: string[] = [];
  let regional = 0;
  for (const ch of text) {
    const previous = parts[parts.length - 1];
    const isRegional = /\p{Regional_Indicator}/u.test(ch);
    const extension = /[\p{Mark}\p{Emoji_Modifier}\p{Grapheme_Extend}‌‍\u{e0020}-\u{e007f}]/u.test(ch);
    if (previous && (extension || previous.endsWith('‍') || (isRegional && regional % 2 === 1) || (previous === '\r' && ch === '\n'))) parts[parts.length - 1] += ch;
    else parts.push(ch);
    regional = isRegional ? regional + 1 : 0;
  }
  return parts;
}

/** A trailing number a name already carries, as `uniqueName` writes one: the stem before it and the number. */
const NUMBERED = /^(.*\S) (\d{1,9})$/u;

/** `name`, trimmed, as it can stand among `taken` (compared trimmed, exactly as written): itself while no
 *  taken name equals it, else numbered as a file browser numbers it, `name 2`, `name 3` and on, a name
 *  that ends in such a number counting on from it; the stem is cut so the whole fits in `max` UTF-16
 *  units. A blank name stays blank. */
export function uniqueName(name: string, taken: Iterable<string>, max = Number.MAX_SAFE_INTEGER): string {
  const base = clampText(name, max) ?? '';
  if (!base) return '';
  const used = new Set(Array.from(taken, (t) => t.trim()));
  if (!used.has(base)) return base;
  const numbered = NUMBERED.exec(base);
  const stem = numbered ? numbered[1]! : base;
  for (let n = numbered ? Number(numbered[2]) + 1 : 2; ; n++) {
    const suffix = ` ${n}`;
    const next = `${clampText(stem, max - suffix.length) ?? ''}${suffix}`;
    if (!used.has(next)) return next;
  }
}
