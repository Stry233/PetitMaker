/**
 * A map holding only a range of the map: the planet as it starts, with the range's cells, the objects
 * and annotations lying wholly inside it, and the map's notes; the planet's landmarks stand where it
 * places them. Where the range's terrain leans on what lies outside it, the least base outside it holds
 * it up (`tools/repair/range-footing.ts`), and whatever that leaves against a rule is repaired as an opened
 * map is, so the map opens with nothing to repair. Its origin record keeps the cells and objects it holds
 * and the operations that reached the range, so the provenance badge describes the range. A partial share
 * writes it as an ordinary map, so every reader opens it unchanged.
 */
import { annotationsWithinRect } from '../../core/model/annotation/geometry';
import type { MapFrame } from '../../core/grid/map-chunks';
import { cloneTerrain } from '../../core/model/grid-model';
import { createGridState } from '../../core/model/planet/template';
import type { GridState } from '../../core/model/types';
import type { ProvenanceState } from '../../core/provenance/types';
import { objectRect } from '../../state/objects/object-geometry';
import { standFrame } from '../../tools/repair';

export function partialMap(state: GridState, frame: MapFrame): GridState {
  const out = createGridState(state.template);
  const landmarks = new Set(out.objects.keys());
  const right = frame.x + frame.width, bottom = frame.y + frame.height;
  for (let y = Math.max(0, frame.y); y < bottom; y++) {
    for (let x = Math.max(0, frame.x); x < right; x++) {
      const from = state.cells[y]?.[x], to = out.cells[y]?.[x];
      if (from && to) to.terrain = from.terrain ? cloneTerrain(from.terrain) : null;
    }
  }
  for (const obj of state.objects.values()) {
    if (landmarks.has(obj.id)) continue;
    const r = objectRect(obj);
    if (r.x < frame.x || r.y < frame.y || r.x + r.w > right || r.y + r.h > bottom) continue;
    out.objects.set(obj.id, structuredClone(obj));
  }
  if (state.annotations) {
    const keep = new Set(annotationsWithinRect({ x: frame.x, y: frame.y, w: frame.width, h: frame.height }, state.annotations.items));
    out.annotations = { ...structuredClone(state.annotations), items: structuredClone(state.annotations.items.filter((n) => keep.has(n.id))) };
  }
  standFrame(out, frame);
  if (state.notes) out.notes = { ...state.notes };
  if (state.imageAttribution) out.imageAttribution = structuredClone(state.imageAttribution);
  if (state.provenance) out.provenance = rangeRecord(state.provenance, frame, out);
  return out;
}

/** `record` held to `frame` and to the objects `out` keeps; its summary is derived again. */
function rangeRecord(record: ProvenanceState, frame: MapFrame, out: GridState): ProvenanceState {
  const right = frame.x + frame.width, bottom = frame.y + frame.height;
  const inside = (x: number, y: number) => x >= frame.x && x < right && y >= frame.y && y < bottom;
  return {
    // A bounding box's far edges are inclusive.
    ledger: structuredClone(record.ledger.filter(({ scope: { bbox: b } }) => !b || (b.x2 >= frame.x && b.x1 < right && b.y2 >= frame.y && b.y1 < bottom))),
    cellTaint: record.cellTaint.map((row, y) => row.map((t, x) => (t && inside(x, y) ? structuredClone(t) : null))),
    objectTaint: new Map([...record.objectTaint].filter(([id]) => out.objects.has(id)).map(([id, t]) => [id, structuredClone(t)])),
    session: { ...record.session },
    summary: null,
  };
}
