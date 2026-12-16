import type { AnnotationsState, NoteTag, NoteTextSize, ZoneNote, ZoneTextSize } from '../../../core/model/annotation/annotations';
import { zoneLabelApproxHeightCells, zoneLabelApproxWidthCells } from '../../../core/model/annotation/text-metrics';
import type { WorkZone } from '../../../tools/pointer/runtime';

/** The caption sizes a zone tries, largest first, and the share of its width and height a caption may take. */
const CAPTION_SIZES: readonly NoteTextSize[] = ['m', 's'];
const CAPTION_SHARE = 0.9;

/** The zone note a work zone is drawn as, kept while the zone stays as it is so a layer keeps what it built for it. */
interface Standing { key: string; note: ZoneNote; label: string }

/** What a notes layer is asked to draw for the work zones: the notes, and each one's caption by its tag. */
interface WorkZoneDrawing { notes: AnnotationsState; tagLabel: (tag: NoteTag) => string }

/**
 * The areas someone is at work on as the plan zones either view's notes layer draws: they are held
 * here and by no map, so nothing that reads the map's notes (a save, a picture, the notes' own
 * tools) meets them.
 */
export class WorkZoneNotes {
  private standing = new Map<string, Standing>();
  private asked: readonly WorkZone[] = [];

  /** Whether any zone is asked for. */
  get any(): boolean {
    return this.asked.length > 0;
  }

  /** Takes `zones` in place of the ones before; an empty list takes them down. */
  ask(zones: readonly WorkZone[]): void {
    this.asked = zones;
  }

  /** The zones asked for as notes whose captions are set at the ink scale `ink` the layer draws at. */
  drawing(ink: number): WorkZoneDrawing {
    const next = new Map<string, Standing>();
    for (const zone of this.asked) {
      const { x, y, w, h } = zone.rect;
      const draft: ZoneNote = { kind: 'zone', id: zone.id, color: zone.color, tag: `custom:${zone.id}`, num: 0, cells: [] };
      // A caption is sized for the whole map's picture, so a zone carries the largest one it holds, or none.
      const size: ZoneTextSize = CAPTION_SIZES.find((fit) => zoneLabelApproxWidthCells({ ...draft, size: fit }, zone.label, ink) <= w * CAPTION_SHARE
        && zoneLabelApproxHeightCells({ ...draft, size: fit }, ink) <= h * CAPTION_SHARE) ?? 'none';
      const key = `${x},${y},${w},${h},${zone.color},${size}`;
      const held = this.standing.get(zone.id);
      const note: ZoneNote = held?.key === key ? held.note : {
        ...draft, size,
        cells: Array.from({ length: Math.max(0, w) * Math.max(0, h) }, (_, i) => ({ x: x + (i % w), y: y + Math.floor(i / w) })),
      };
      next.set(zone.id, { key, note, label: zone.label });
    }
    this.standing = next;
    const labels = new Map([...next.values()].map(({ note, label }) => [note.tag, label]));
    return {
      notes: { items: [...next.values()].map(({ note }) => note), visible: true, locked: true },
      tagLabel: (tag) => labels.get(tag) ?? '',
    };
  }

  clear(): void {
    this.asked = [];
    this.standing.clear();
  }
}
