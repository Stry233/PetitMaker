/* Placing one object the way a click does, for the placer, the assistant and the dev API alike. */
import type { CommandExecutor, Stroke } from '../../core/commands/command-executor';
import type { CommandSink } from '../../core/commands/command-sink';
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';
import type { CatalogItem, Command, GridState, PlacedObject, ValidationError } from '../../core/model/types';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { isCoatingItem } from '../../core/model/catalog/traits';
import { viewWithout } from '../../state/objects/view-without';
import { bumpObjectsVersion, mapVersionKey } from '../../core/model/grid-model';
import { coatingStripFor } from './coatings';

/** What a placement reads and runs: the map, the pre-command rules without a report, and a stroke
 *  to fold the strip and the placement into; `plopObject` asks for the landing's squash. */
interface PlacementDoor extends CommandSink {
  validateCommand(cmd: Command): ValidationError[];
  /** The pre-command rules, to judge a coating on the map as it stands once the coatings it replaces are off. */
  registry: RuleDispatcher;
  beginStroke(): Stroke;
  plopObject?(id: string): void;
}

/** What placing one object came to: the object placed, or the rules' refusal. */
type Landing = { placed: PlacedObject } | { refused: ValidationError[] };

/** The plan of placing `obj` as a click does: refused, or legal with the coatings its footprint
 *  replaces to come off first. A coating is judged on the map without the coatings it replaces, as
 *  the road brush lays a new material over an old one (EDIT-33). Judged before anything changes, so
 *  a refusal strips nothing. */
export function placementPlan(
  door: Pick<PlacementDoor, 'state' | 'validateCommand' | 'registry'>, obj: PlacedObject, item: CatalogItem | undefined,
): { refused: ValidationError[] } | { strip: PlacedObject[] } {
  const strip = coatingStripFor(door.state, obj, item);
  const cmd = placeObjectCommand(obj);
  const errors = isCoatingItem(item) && strip.length > 0
    ? door.registry.validatePreCommand(cmd, viewWithout(door.state, strip))
    : door.validateCommand(cmd);
  return errors.length > 0 ? { refused: errors } : { strip };
}

/**
 * Lays `obj` by its `placementPlan`: refused, nothing changes; else the coatings come off and it is
 * placed, the two undoing together inside the caller's stroke. With `report`, a refusal runs the command
 * through `execute`, which leaves the map as it is and reports the refusal as any refused command.
 */
export function landPlacement(door: PlacementDoor, obj: PlacedObject, item: CatalogItem | undefined, opts: { report?: boolean } = {}): Landing {
  const cmd = placeObjectCommand(obj);
  const plan = placementPlan(door, obj, item);
  if ('refused' in plan) return { refused: opts.report ? door.execute(cmd).errors : plan.refused };
  const spot = door.beginStroke();
  try {
    for (const coating of plan.strip) door.execute(removeObjectCommand(coating));
    // Requested before the command runs: `objects-changed` fires inside it and takes the plop.
    door.plopObject?.(obj.id);
    const result = door.execute(cmd);
    if (!result.success) { spot.rollback(); return { refused: result.errors }; }
  } catch (err) {
    spot.rollback();
    throw err;
  }
  spot.collapse();
  return { placed: obj };
}

/**
 * What landing `objects` one after another by `landPlacement` would come to, without writing the map:
 * each judged by its `placementPlan` on a view of the map holding those taken before it and without
 * the coatings they strip, so a rule that counts other pieces (a region's load, an item's cap) sees
 * them as the landing does.
 */
export function landingPlan(
  door: Pick<PlacementDoor, 'state' | 'registry'>, objects: readonly { obj: PlacedObject; item: CatalogItem | undefined }[],
): Landing[] {
  const view = trialView(door.state);
  const onView = { state: view, registry: door.registry, validateCommand: (cmd: Command) => door.registry.validatePreCommand(cmd, view) };
  const touched = new Set<string>();
  try {
    return objects.map(({ obj, item }) => {
      const plan = placementPlan(onView, obj, item);
      if ('refused' in plan) return plan;
      const placed = door.registry.resolve(placeObjectCommand(obj), view).object;
      for (const coating of plan.strip) { view.objects.delete(coating.id); touched.add(coating.id); }
      view.objects.set(placed.id, placed);
      touched.add(placed.id);
      bumpObjectsVersion(view, { removed: plan.strip, added: [placed] });
      return { placed };
    });
  } finally {
    restoreTrial(view, door.state, touched);
  }
}

/** One trial view per live map, standing as the map does between plans: a copy of its objects that
 *  a plan lays on and takes back off in one step, so its object index and statistics follow by
 *  deltas instead of being built again for every plan while the map stays as it is. */
const trialViews = new WeakMap<GridState, { key: string; view: GridState }>();

function trialView(state: GridState): GridState {
  const key = `${mapVersionKey(state)}|${state.objects.size}`;
  const hit = trialViews.get(state);
  if (hit && hit.key === key) return hit.view;
  const view = viewWithout(state, []);
  trialViews.set(state, { key, view });
  return view;
}

/** `view` back to `state`'s objects wherever a plan touched it. */
function restoreTrial(view: GridState, state: GridState, touched: ReadonlySet<string>): void {
  const removed: PlacedObject[] = [];
  const added: PlacedObject[] = [];
  for (const id of touched) {
    const now = view.objects.get(id);
    const was = state.objects.get(id);
    if (now === was) continue;
    if (now) { view.objects.delete(id); removed.push(now); }
    if (was) { view.objects.set(id, was); added.push(was); }
  }
  if (removed.length > 0 || added.length > 0) bumpObjectsVersion(view, { removed, added });
}

/** The door `exec`, serving `state`, offers outside a pointer tool. */
export function executorDoor(exec: Pick<CommandExecutor, 'execute' | 'validatePre' | 'beginStroke' | 'getRegistry'>, state: GridState): PlacementDoor {
  return {
    state, registry: exec.getRegistry(),
    execute: (cmd) => exec.execute(cmd), validateCommand: (cmd) => exec.validatePre(cmd), beginStroke: () => exec.beginStroke(),
  };
}
