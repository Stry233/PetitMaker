/**
 * Objects shown where the map does not hold them: a move preview's destinations, and the placed
 * fences in the shapes a placement ghost or a move would leave them. Nothing here edits the map.
 */
import type { GridState, PlacedObject } from '../../../core/model/types';
import { joinPreviewOf, type JoinPreview } from '../../../state/objects/fence-joins';
import { bodyRoute } from '../geometry/objects/object-meshes';
import type { ObjectLayer3D } from '../layers/object-layer';
import type { ObjectMotion } from '../layers/object-motion';

/** What the previews read from the scene that holds them. */
interface ObjectPreviewsHost {
  /** The live map: joins are read from the map itself, never from the hidden-layer view. */
  state(): GridState;
  readonly instances: Pick<ObjectLayer3D, 'previewJoins' | 'showAt'>;
  readonly motion: Pick<ObjectMotion, 'stop'>;
  /** Rebuilds the road surfaces as `state` holds the roads. */
  rebuildRoads(state: GridState): void;
  /** A caster moved: the frozen shadows are recast and a frame is drawn. */
  changed(): void;
}

export class ObjectPreviews {
  /** The objects the last move preview showed away from their places. */
  private moved = new Set<string>();

  constructor(private readonly host: ObjectPreviewsHost) {}

  /** Shows `destinations` in place of the objects they move, and puts back those of the preview
   *  before that no longer move. Preview matrices never replace map objects; the fences the move
   *  touches show the shapes it would give them until the preview ends, while its drop would be
   *  accepted (`valid`). */
  move(destinations: readonly PlacedObject[], valid: boolean): void {
    const { instances, motion } = this.host;
    const live = this.host.state();
    instances.previewJoins(joinPreviewOf(live, destinations), valid);
    const next = new Map(destinations.map(obj => [obj.id, obj]));
    const ids = new Set([...this.moved, ...next.keys()]);
    let roads = false;
    for (const id of ids) {
      const original = live.objects.get(id);
      if (!original) continue;
      if (bodyRoute(live, id) === 'roadTrim') { roads = true; continue; }
      const obj = next.get(id) ?? original;
      if (next.has(id)) motion.stop(id);
      instances.showAt(obj);
    }
    if (roads) {
      const objects = new Map(live.objects);
      for (const obj of destinations) objects.set(obj.id, obj);
      this.host.rebuildRoads({ ...live, objects });
    }
    this.moved = new Set(next.keys());
    this.host.changed();
  }

  /** Shows the placed fences as a placement ghost would leave them (null: as they stand). */
  ghostJoins(preview: JoinPreview | null): void {
    if (!this.host.instances.previewJoins(preview)) return;
    this.host.changed();
  }
}
