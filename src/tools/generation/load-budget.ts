import { CHUNK_LOAD_LIMIT } from '../../core/game/profile';
import { exceedsLoadBudget, isChunkLoadEnforced, roundLoad } from '../../core/model/load';
import type { GridState, PlacedObject } from '../../core/model/types';
import { chunkShares, getMapStats, placedLoad } from '../../state/map/map-stats';

/** A detached load ledger for planning whole layouts before issuing placement commands. */
export class LoadBudget {
  private readonly base: Map<string, number>;
  private readonly changes = new Map<string, number>();

  constructor(private readonly state: GridState) {
    this.base = new Map([...getMapStats(state).chunks].map(([key, value]) => [key, value.load]));
  }

  change(object: PlacedObject, sign: 1 | -1): void {
    if (object.patchOnly) return;
    const load = placedLoad(object);
    for (const { key, share } of chunkShares(object, this.state.template)) {
      this.changes.set(key, roundLoad((this.changes.get(key) ?? 0) + sign * roundLoad(load * share)));
    }
  }

  get fits(): boolean {
    return !isChunkLoadEnforced(this.state) || [...this.changes].every(([key, change]) => !exceedsLoadBudget(this.base.get(key) ?? 0, change));
  }

}

/**
 * A ledger for one kind of object (`counts`) that also holds that kind to `share` of every region's
 * load limit, whatever the map's own enforcement: what fits fits both the whole limit and the share.
 */
export class ShareBudget {
  private readonly whole: LoadBudget;
  private readonly base = new Map<string, number>();
  private readonly changes = new Map<string, number>();

  constructor(private readonly state: GridState, private readonly share: number, private readonly counts: (object: PlacedObject) => boolean) {
    this.whole = new LoadBudget(state);
    for (const o of state.objects.values()) if (counts(o)) this.add(this.base, o, 1);
  }

  change(object: PlacedObject, sign: 1 | -1): void {
    this.whole.change(object, sign);
    if (this.counts(object)) this.add(this.changes, object, sign);
  }

  get fits(): boolean {
    const limit = this.share * CHUNK_LOAD_LIMIT;
    return this.whole.fits && [...this.changes].every(([key, change]) => change <= 0 || roundLoad((this.base.get(key) ?? 0) + change) <= limit);
  }

  private add(into: Map<string, number>, object: PlacedObject, sign: 1 | -1): void {
    if (object.patchOnly) return;
    const load = placedLoad(object);
    for (const { key, share } of chunkShares(object, this.state.template)) into.set(key, roundLoad((into.get(key) ?? 0) + sign * roundLoad(load * share)));
  }
}
