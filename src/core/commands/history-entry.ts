/**
 * What is read from history entries alone, with no map, stack or event: whether two steps have one
 * author, the one entry a run of entries folds into, and the entry that takes a step back.
 */
import { cellKey } from '../grid/rect';
import type { CellSnapshot, PlacedObject } from '../model/types';
import type { SourceContext } from '../provenance/types';
import type { TaintDelta } from '../provenance/tracker';
import type { HistoryEntry } from './command-apply';
import { inverseRiders, mergedRiders } from './history-riders';

/** Whether two steps have one author: the same kind of source, the same tool and piece of work, and for a model's write the same call. */
export function sameAuthor(a: SourceContext | undefined, b: SourceContext | undefined): boolean {
  return a === b || (a?.source === b?.source && a?.tool === b?.tool && a?.work === b?.work && a?.ai?.toolCallId === b?.ai?.toolCallId);
}

/**
 * One entry for a run of entries, oldest first: the earliest `before` and the latest `after` of each
 * cell, the net object adds and removes, the first `before` and last `after` of each rider the run
 * carries, and `taint` as the run's merged authorship.
 */
export function mergedEntry(group: readonly HistoryEntry[], taint: TaintDelta | undefined): HistoryEntry {
  const firstBefore = new Map<string, CellSnapshot>();
  const lastAfter = new Map<string, CellSnapshot>();
  const added = new Map<string, PlacedObject>();
  const removed = new Map<string, PlacedObject>();
  const riders = mergedRiders(group.map((e) => e.riders));
  for (const entry of group) {
    for (const s of entry.before) {
      const k = cellKey(s.coord.x, s.coord.y);
      if (!firstBefore.has(k)) firstBefore.set(k, s);
    }
    for (const s of entry.after) {
      lastAfter.set(cellKey(s.coord.x, s.coord.y), s);
    }
    // Add-then-remove within the group nets out; a remove then re-add of one id (a move, a turn,
    // an edit in place) keeps the removal, so the group is one modify of the original.
    if (!entry.objectOps) continue;
    for (const o of entry.objectOps.removed) {
      if (added.has(o.id)) added.delete(o.id);
      else removed.set(o.id, o);
    }
    for (const o of entry.objectOps.added) added.set(o.id, o);
  }
  return {
    cmd: group[group.length - 1]!.cmd,
    before: [...firstBefore.values()],
    after: [...lastAfter.values()],
    objectOps: { removed: [...removed.values()], added: [...added.values()] },
    taint,
    ...(riders ? { riders } : {}),
  };
}

/** The entry that takes `top` back when reapplied: every pre-image and post-image of it swapped. */
export function inverseEntry(top: HistoryEntry): HistoryEntry {
  const swap = <T extends { before: unknown; after: unknown }>(d: T): T => ({ ...d, before: d.after, after: d.before });
  return {
    cmd: top.cmd, before: top.after, after: top.before,
    ...(top.objectOps ? { objectOps: { added: top.objectOps.removed, removed: top.objectOps.added } } : {}),
    // The inverse carries no ops of its own: the step's ops stay applied while the step stands.
    ...(top.taint ? { taint: { cells: top.taint.cells.map(swap), objects: top.taint.objects.map(swap), opIds: [] } } : {}),
    ...(top.riders ? { riders: inverseRiders(top.riders) } : {}),
  };
}
