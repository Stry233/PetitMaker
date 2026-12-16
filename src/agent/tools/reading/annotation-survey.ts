/**
 * The annotation survey as the assistant reads it: a note's tag as a label, each zone as a line and the
 * whole survey as the read-back `get_annotations` answers with. The numbers are
 * `tools/reading/annotation-survey.ts`'s; a custom tag's text is read here alone.
 */
import { CUSTOM_TAG_TEXT_MAX, customTagOf, type AnnotationsState, type MapAnnotation } from '../../../core/model/annotation/annotations';
import { CONTENT_KINDS, type AnnotationSurvey, type ContentKind, type ZoneContent, type ZoneFact } from '../../../tools/reading';
import { quotedText } from '../feedback';

/** A note's tag as data: a preset id or the custom tag's text as it was typed. */
export function noteTag(notes: AnnotationsState | undefined, note: MapAnnotation): string | null {
  if (note.kind !== 'zone' && note.kind !== 'chip') return null;
  if (!note.tag) return null;
  return customTagOf(notes?.customTags, note.tag)?.text ?? note.tag;
}

/** A custom tag's text as a line the harness writes repeats it: the user or an earlier step typed it, so it stands in quotes. */
export const tagWords = (text: string): string => quotedText(text, CUSTOM_TAG_TEXT_MAX);

/** The label a note's tag reads as in a line the harness writes: a preset id as it is, a custom tag's text in quotes. */
export function noteLabel(notes: AnnotationsState | undefined, note: MapAnnotation): string | null {
  if (note.kind !== 'zone' && note.kind !== 'chip') return null;
  if (!note.tag) return null;
  const custom = customTagOf(notes?.customTags, note.tag);
  return custom ? tagWords(custom.text) : note.tag;
}

const box = (b: { x1: number; y1: number; x2: number; y2: number }) => `(${b.x1},${b.y1})-(${b.x2},${b.y2})`;

/** The words a zone's contents read in. */
const CONTENT_WORDS: Record<ContentKind, string> = {
  home: 'home', amenity: 'facility', canopy: 'tree', groundcover: 'flora', decor: 'decoration', crop: 'crop', surface: 'paving', crossing: 'crossing',
  water: 'water cells', mountain: 'raised cells',
};

/** Content counts as "2 home, 14 tree"; empty when there are none. */
function contentText(counts: Partial<Record<ContentKind, number>>): string {
  return CONTENT_KINDS.filter((k) => counts[k]).map((k) => `${counts[k]} ${CONTENT_WORDS[k]}`).join(', ');
}

/** One zone as a single line the model reads, with what it holds once anything stands in it. */
export function zoneLine(f: ZoneFact, content?: ZoneContent): string {
  const holds = content && content.built > 0 ? `; holds ${contentText(content.counts)} (${Math.round(content.built * 100)}% of its cells built)` : '';
  return `#${f.num} ${f.label ?? 'untagged'} ${f.color} id=${f.id}: ${f.area} cells ${box(f.bbox)}${f.width ? `, about ${f.width} wide` : ''}`
    + `${f.pieces > 1 ? `, ${f.pieces} pieces` : ''}${f.offGround ? `, ${f.offGround} off open ground` : ''}`
    + `${f.neighbours.length ? `, touches ${f.neighbours.map((n) => `#${n}`).join(' ')}` : ''}${holds}`;
}

/** The plan's shape: parcels by label, the largest one's share and what parcel edges meet. */
function shapeLine(s: AnnotationSurvey): string | null {
  const e = s.edges, total = e.parcels + e.paths + e.fixed + e.open;
  if (!total) return null;
  const share = (n: number) => `${Math.round((100 * n) / total)}%`;
  const count = s.labels.reduce((n, l) => n + l.zones, 0);
  return `Parcels (zones besides circulation): ${count}; by label ${s.labels.map((l) => `${l.label} ${l.zones}`).join(', ')}`
    + `${s.largest ? `; the largest, #${s.largest.num}, holds ${Math.round(s.largest.share * 100)}% of their cells` : ''}.`
    + ` Their edges meet other parcels ${share(e.parcels)}, circulation ${share(e.paths)}, coast or fixed ground ${share(e.fixed)},`
    + ` open unplanned ground ${share(e.open)}.`;
}

/** What a build left: zones holding nothing and what stands outside every zone, once anything is built. */
function builtLine(s: AnnotationSurvey): string | null {
  const empty = s.zones.filter((z) => !s.content.get(z.id)?.built);
  const outside = contentText(s.outside);
  if (empty.length === s.zones.length && !outside) return null;
  return `Built: ${empty.length ? `zones holding nothing ${empty.map((z) => `#${z.num}`).join(' ')}` : 'every zone holds something'}`
    + `${outside ? `; standing on open ground outside every zone: ${outside}` : ''}.`;
}

/** The survey as the compact read-back `get_annotations` answers with. */
export function surveyText(s: AnnotationSurvey): string {
  const pct = (n: number) => (s.ground ? Math.round((100 * n) / s.ground) : 0);
  const c = s.circulation;
  const lines = [
    `Zones ${s.zones.length}, chips ${s.chips}${s.chipsOnZones ? ` (${s.chipsOnZones} inside zones)` : ''}, routes ${s.routes}, measures ${s.measures}.`,
    `Open buildable ground ${s.ground} cells: ${pct(s.covered)}% inside zones, ${pct(s.overlap)}% inside two or more.`,
    c.cells
      ? `Circulation: ${c.cells} cells in ${c.pieces} piece(s); beside ${c.reaches.length ? c.reaches.join(', ') : 'no fixed landmark'}${c.landmarks.length > c.reaches.length ? ` (fixed landmarks: ${c.landmarks.join(', ')})` : ''}; ${c.apart.length} of ${s.zones.filter((z) => !z.circulation).length} other zones touch no circulation${c.apart.length ? ` (${c.apart.map((n) => `#${n}`).join(' ')})` : ''}.`
      : 'Circulation: none marked (entrance zones or routes).',
    ...[shapeLine(s), builtLine(s)].filter((l): l is string => l !== null),
    ...s.zones.map((z) => zoneLine(z, s.content.get(z.id))),
  ];
  if (s.overlaps.length) lines.push(`Overlaps: ${s.overlaps.slice(0, 8).map((o) => `#${o.a}/#${o.b} ${o.cells}`).join(', ')}${s.overlaps.length > 8 ? ` and ${s.overlaps.length - 8} more` : ''}.`);
  if (s.mixedColours.length) lines.push(`Same label, several colours: ${s.mixedColours.map((m) => `${m.label} ${m.colours.join('/')}`).join('; ')}.`);
  if (s.unplanned.length && s.unplanned[0]!.cells > 0) lines.push(`Largest unplanned ground: ${s.unplanned.map((u) => `${u.cells} cells ${box(u.bbox)}`).join(', ')}.`);
  return lines.join('\n');
}
