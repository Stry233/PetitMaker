/** Smart Build executes against a detached map, then replays accepted commands as one undo step. */
import { isInBounds } from '../../core/grid/rect';
import { hashJSON } from '../../core/base/hash';
import type { MacroCoord } from '../../core/model/types';
import { ProvSource } from '../../core/provenance/types';
import { circleCells } from '../../core/grid/shapes';
import { layRoadLink } from './roads/road-link';
import type { MacroContext } from './context';
import { objectsChanged, terrainChanged } from './runtime/measure';
import { plantScopedPatch } from './planting/patch';
import { raiseTerrain } from './terrain/raise';
import { layRoadNetwork } from './roads/roads';
import { runOnScratch, type ScratchRun } from './runtime/scratch';
import { mapFingerprint } from '../../core/model/fingerprint';
import { cellKey } from '../../core/grid/rect';
import { buildRiver } from './terrain/river';
import { MACROS, plantingOf, type MacroId } from './registry';
import { requestOf, type MacroOpts, type MacroRequest } from './options';
import type { MacroOutcome, MacroReport } from './report';

const DEFAULT_RADIUS = 6;
/** How densely a planting press fills its disc. */
const PLANTING_DENSITY = 0.6;

/** The radius a raise or a planting works over. Other macros carry none and read the default. */
function heldRadius(opts: MacroOpts): number {
  return Math.max(0, ('radius' in opts ? opts.radius : undefined) ?? DEFAULT_RADIUS);
}

/** The disc an aim macro works over, clamped to the map. Off-map cells would index the analysis
 *  grid at coordinates that belong to another row. */
function aimedCells(ctx: MacroContext, at: MacroCoord, radius: number): MacroCoord[] {
  const { width, height } = ctx.state.template;
  return circleCells(at, radius, radius).filter((c) => c.x >= 0 && c.y >= 0 && c.x < width && c.y < height);
}

/** The cells of `cells` inside the painted region; all of them when none is painted. A planting
 *  analyses only the cells it is handed, so every footprint it lays stays inside them. */
function withinRegion(cells: MacroCoord[], region: readonly MacroCoord[] | undefined): MacroCoord[] {
  if (!region?.length) return cells;
  const inside = new Set(region.map((c) => cellKey(c.x, c.y)));
  return cells.filter((c) => inside.has(cellKey(c.x, c.y)));
}

/**
 * The design a macro runs, as a function over whatever context it is handed. `buildMacroRun` runs
 * it on a clone for the press, the worker and the preview alike, so a preview is never a picture
 * of something the press does not do.
 *
 * `report` is how the road adapters say more than "how much changed" — why they laid nothing, or
 * what else the run drafted; a preview ignores it.
 */
function buildMacro(
  request: MacroRequest,
  report?: (r: MacroReport) => void,
): ((scratch: MacroContext) => void) | null {
  const at = request.opts.at;
  if (MACROS[request.id].aimed && !at) return null;

  return (scratch: MacroContext): void => {
    switch (request.id) {
      case 'raise': {
        const opts = request.opts, radius = heldRadius(opts);
        const out = raiseTerrain(scratch, {
          at: at!, radius, stage: opts.stage ?? 1, steepness: opts.steepness ?? 'wide',
          held: new Set(opts.heldCells ?? []),
          // The outline is the hold's, like a planting's composition: drawn from the anchor's seed
          // where there is one, so a mound climbing under a held press keeps the rim it started
          // with instead of spreading a new lump per burst.
          seed: opts.anchorSeed ?? opts.seed,
          region: opts.region, trim: opts.trim, footing: opts.footing,
        });
        report?.({
          ...(out.blocked.length > 0 ? { blocked: out.blocked, code: 'blocked' as const } : {}),
          peak: out.peak,
        });
        return;
      }
      case 'stream': {
        const opts = request.opts;
        if (opts.from) {
          const result = buildRiver(scratch, { from: opts.from, to: at!, width: opts.width ?? 1, anchors: opts.anchors, region: opts.region, trim: opts.trim });
          report?.(result);
        }
        return;
      }
      case 'patch-tree':
      case 'patch-flora': {
        const opts = request.opts, radius = heldRadius(opts);
        const cells = withinRegion(aimedCells(scratch, at!, radius), opts.region);
        if (cells.length === 0) return;
        plantScopedPatch(scratch, {
          cells, density: PLANTING_DENSITY, seed: opts.seed, radius,
          ...(opts.stage ? { stage: opts.stage } : {}),
          anchorSeed: opts.anchorSeed,
          ...(opts.heldIds && opts.heldIds.length > 0 ? { heldIds: new Set(opts.heldIds) } : {}),
        }, plantingOf(request.id)!);
        return;
      }
      case 'roads': {
        const opts = request.opts;
        const routed = layRoadNetwork(scratch, {
          seed: opts.seed, material: opts.material, region: opts.region, trim: opts.trim, replace: opts.replace,
          ...(opts.width ? { width: opts.width } : {}),
        });
        // Always reported, unlike the refusals beside it: the caller needs the id list back from
        // every run, including the ones with nothing to complain about.
        report?.({
          ownedIds: routed.ownedIds,
          ...(routed.reason ? { reason: routed.reason } : {}),
          ...(routed.code ? { code: routed.code } : {}),
          ...(routed.at ? { at: routed.at } : {}),
          ...(routed.narrowedByPlanting ? { narrowedByPlanting: routed.narrowedByPlanting } : {}),
        });
        return;
      }
      case 'road-link': {
        const opts = request.opts;
        // A route needs both ends; without a start point there is nothing to plan.
        if (!opts.from) { report?.({ code: 'no-route' }); return; }
        const { report: rpt } = layRoadLink(scratch, {
          seed: opts.seed, to: at!, from: opts.from, offer: opts.offer, material: opts.material, region: opts.region, trim: opts.trim,
          ...(opts.width ? { width: opts.width } : {}),
        });
        report?.(rpt);
        return;
      }
    }
  };
}

/** The guard failures a macro can answer without building anything. Shared by the sync apply and
 *  the worker path, so an off-map press never costs a worker round trip. */
function guardMacro(ctx: MacroContext, id: MacroId, opts: MacroOpts): MacroOutcome | null {
  const at = opts.at;
  if (MACROS[id].aimed && !at) return { changes: 0, reason: `${id} needs an aim point` };

  if (plantingOf(id)) {
    if (aimedCells(ctx, at!, heldRadius(opts)).length === 0) return { changes: 0, reason: 'the aim point is off the map' };
  } else if (at) {
    const { width, height } = ctx.state.template;
    if (!isInBounds(at.x, at.y, width, height)) return { changes: 0, reason: 'the aim point is off the map' };
  }
  return null;
}

/** A macro's scratch run and what the road adapter reported, ready to be landed. */
export interface MacroBuild {
  run: ScratchRun;
  report?: MacroReport | undefined;
}

/** The build half of `applyMacro`, on whatever state it is handed: the design run on a scratch
 *  copy, nothing touched. This is what the worker executes; `applyMacro` runs the same body
 *  in-process. Null when the macro has nothing to build (guards). */
export function buildMacroRun<K extends MacroId>(ctx: MacroContext, id: K, opts: MacroOpts<K>): MacroBuild | null {
  let report: MacroReport | undefined;
  const build = buildMacro(requestOf(id, opts), (r) => { report = r; });
  if (!build) return null;
  return { run: runOnScratch(ctx, build), report };
}

/**
 * The landing half of `applyMacro`: replay a build's accepted commands on the live map inside one
 * silenced stroke group, with the macro's provenance around it. Null when the build's base no
 * longer matches the live map — the caller's cue to build again, never to land a stale answer.
 *
 * `trustBase` skips the fingerprint compare: a caller that has proved the map unchanged (the
 * version counters have not moved since the state was handed to the builder) already knows the
 * answer, and the whole-map hash is the landing's single largest cost. The commands are still
 * validated one by one either way.
 */
export function landMacroRun(
  ctx: MacroContext, id: MacroId, opts: MacroOpts, built: MacroBuild,
  { trustBase = false }: { trustBase?: boolean } = {},
): MacroOutcome | null {
  const { executor } = ctx;
  if (!trustBase && mapFingerprint(ctx.state) !== built.run.base) return null;
  const atomic = 'from' in opts && opts.from !== undefined;
  const countObjects = objectsChanged(ctx.state);
  const source = {
    source: ProvSource.Procedural,
    tool: `macro:${id}`,
    procedural: { seed: opts.seed, algorithm: id, configHash: hashJSON(opts) },
  };
  return executor.transaction({ source }, (tx): MacroOutcome => {
    let landed = true;
    executor.transaction({ silent: true }, () => {
      for (const cmd of built.run.commands) {
        if (!executor.execute(cmd).success && atomic) { landed = false; break; }
      }
    });
    if (!landed) {
      tx.rollback();
      return { changes: 0, reason: 'the complete build could not be replayed', code: built.report?.code ?? 'blocked' };
    }
    const violations = tx.commit({ atomic });
    const changes = terrainChanged(ctx.state, tx.entries(), atomic).length + countObjects();
    const report = built.report;
    const narrated: Pick<MacroOutcome, 'code' | 'at' | 'blocked' | 'narrowedByPlanting' | 'offers' | 'ownedIds' | 'peak' | 'ends'> = {
      ...(report?.ends ? { ends: report.ends } : {}),
      ...(report?.code ? { code: report.code } : {}),
      ...(report?.at ? { at: report.at } : {}),
      ...(report?.blocked && report.blocked.length > 0 ? { blocked: report.blocked } : {}),
      ...(report?.narrowedByPlanting ? { narrowedByPlanting: report.narrowedByPlanting } : {}),
      ...(report?.offers && report.offers.length > 0 ? { offers: report.offers } : {}),
      ...(report?.ownedIds ? { ownedIds: report.ownedIds } : {}),
      peak: report?.peak,
    };
    if (violations.length > 0) {
      return { changes, reason: changes === 0 ? 'post-stroke rules rolled the run back' : 'post-stroke rules rolled part of the run back', ...narrated };
    }
    return changes === 0
      ? { changes: 0, reason: report?.reason ?? MACROS[id].emptyReason, ...narrated }
      : { changes, ...narrated };
  });
}

/** What an off-thread runner rejects with when it can no longer answer at all (its worker
 *  pool is gone). Only this retires a runner; any other rejection is one failed job, which this call
 *  answers in-process while the runner stays for the next. */
export class MacroRunnerUnavailable extends Error {}

/** Clears `retire` when `err` says the runner can no longer answer. */
export function retireOn(err: unknown, retire: () => void): void {
  if (err instanceof MacroRunnerUnavailable) retire();
}

/** Build without landing, so a gesture can cancel an outstanding worker request. */
async function prepareMacro<K extends MacroId>(ctx: MacroContext, id: K, opts: MacroOpts<K>): Promise<MacroBuild | null> {
  const port = ctx.offThread;
  if (port?.build) {
    try {
      const built = await port.build(ctx.state, id, opts, ctx.registry);
      if (built) return built;
    } catch (err) { retireOn(err, () => { port.build = null; }); }
  }
  return buildMacroRun(ctx, id, opts);
}

/**
 * Builds `id` on `ctx` and hands the build to `land`, a throw from either reaching `failed`. Without
 * an off-thread runner (`MacroContext.offThread`) it all runs before this returns, as tests and
 * headless callers expect, and the answer is null; with one the build runs on the worker, after
 * `queue` settles when one is given, and the answer is the promise that settles after `land` or
 * `failed`. `fresh` says the map `ctx` holds has not moved since the build read it, so a landing on
 * that same map can trust its base (`landMacroRun`).
 */
export function buildMacroThen<K extends MacroId>(ctx: MacroContext, id: K, opts: MacroOpts<K>, { land, failed, queue }: {
  land: (built: MacroBuild | null, fresh: boolean) => void;
  failed: (error: unknown) => void;
  queue?: Promise<unknown> | undefined;
}): Promise<void> | null {
  if (!ctx.offThread?.build) {
    try { land(buildMacroRun(ctx, id, opts), true); } catch (error) { failed(error); }
    return null;
  }
  const run = async (): Promise<void> => {
    const { cellsVersion, objectsVersion } = ctx.state, ignoreLoad = !!ctx.state.ignoreChunkLoad;
    const built = await prepareMacro(ctx, id, opts);
    land(built, ctx.state.cellsVersion === cellsVersion && ctx.state.objectsVersion === objectsVersion && !!ctx.state.ignoreChunkLoad === ignoreLoad);
  };
  return (queue ? queue.then(run) : run()).catch(failed);
}

export function applyMacro<K extends MacroId>(ctx: MacroContext, id: K, opts: MacroOpts<K>): MacroOutcome {
  const guarded = guardMacro(ctx, id, opts);
  if (guarded) return guarded;
  const built = buildMacroRun(ctx, id, opts);
  if (!built) return { changes: 0, reason: `${id} needs an aim point` };
  // Built on this map in this tick, so the base matches and the landing never refuses.
  return landMacroRun(ctx, id, opts, built, { trustBase: true })!;
}
