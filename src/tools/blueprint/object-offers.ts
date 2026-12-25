/*
 * The objects a blueprint body offers a map: which may be offered at all, where each stands, and
 * which are expected to land or do land under the rules.
 */
import { terrainCellsUnder } from '../../core/grid/footprint';
import { cellKey, rectWithin } from '../../core/grid/rect';
import { placeObjectCommand } from '../../core/model/command-build';
import type { CommandSink } from '../../core/commands/command-sink';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { isCoatingItem, isTable } from '../../core/model/catalog/traits';
import type { CatalogItem, Command, GridState, MacroCoord, PlacedObject, ValidationResult } from '../../core/model/types';
import type { BlueprintBody, BlueprintObject } from '../../core/model/blueprint';
import { getCatalogItem } from '../../state/catalog/catalog';
import { ridersAmong, tableTopRect } from '../../state/objects/table-top';
import { maxCountRoom } from '../../rules/placement/placement-max-count';
import { laidElevation, objectRect, snapsOwnPlacement } from '../../state/objects/object-geometry';
import type { PasteDoor } from '../objects/arrangement';

type Offer = { obj: PlacedObject; item: CatalogItem };

/** The body's objects that may be offered, standing where the body puts them, coatings first so a
 *  solid finds the road it stands on and what stands on a table last so it finds the table; the rest
 *  are counted by why they are left out. `riders` holds the ids of the offers that stand on an
 *  offered table. */
export function objectOffers(
  state: GridState, body: BlueprintBody, at: MacroCoord, base: number, ids: () => string,
): { offers: Offer[]; riders: ReadonlySet<string>; capped: number; unknown: number } {
  const room = maxCountRoom(state);
  const offers: Offer[] = [];
  let capped = 0, unknown = 0;
  for (const o of body.objects) {
    const item = getCatalogItem(o.catalogId);
    if (!item) { unknown++; continue; }
    if (!room.take(item)) { capped++; continue; }
    offers.push({ obj: objectAt(o, at, base, ids()), item });
  }
  const riders = ridersAmong(offers.map((o) => o.obj));
  const rank = (o: Offer): number => (isCoatingItem(o.item) ? 0 : riders.has(o.obj.id) ? 2 : 1);
  offers.sort((p, q) => rank(p) - rank(q));
  return { offers, riders, capped, unknown };
}

function objectAt(o: BlueprintObject, at: MacroCoord, base: number, id: string): PlacedObject {
  return {
    id, catalogId: o.catalogId, position: { x: at.x + o.x, y: at.y + o.y }, rotation: o.rotation, elevation: base + o.rise,
    ...(o.spanLength !== undefined ? { spanLength: o.spanLength } : null),
    ...(o.corners ? { corners: o.corners } : null),
  };
}

/** Whether `obj` lands where the body puts it: a bridge or ramp resolves to the same anchor, facing
 *  and span, and everything stands at the body's height for it, so nothing slides onto other ground. */
function landsAsPlanned(registry: RuleDispatcher, state: GridState, obj: PlacedObject, item: CatalogItem): boolean {
  if (!snapsOwnPlacement(item)) return laidElevation(state, obj) === obj.elevation;
  const stands = registry.resolve(placeObjectCommand(obj), state).object;
  return stands.position.x === obj.position.x && stands.position.y === obj.position.y && stands.rotation === obj.rotation
    && (stands.spanLength ?? 0) === (obj.spanLength ?? 0) && stands.elevation === obj.elevation;
}

/** Whether `obj` places as the body puts it (`landsAsPlanned`) and the rules accept it as it
 *  resolves; the preview and the placement both ask this. */
export function objectTakes(door: PasteDoor, obj: PlacedObject, item: CatalogItem): boolean {
  const { state, registry } = door;
  return landsAsPlanned(registry, state, obj, item)
    && registry.validatePreCommand(registry.resolve(placeObjectCommand(obj), state), state).length === 0;
}

/** `door` judged before it runs, so a part the rules refuse is passed over without a refusal
 *  reaching the editor's toasts. */
export function quietSink(door: PasteDoor): Pick<CommandSink, 'execute'> {
  return {
    execute(cmd: Command): ValidationResult {
      const errors = door.registry.validatePreCommand(door.registry.resolve(cmd, door.state), door.state);
      return errors.length > 0 ? { success: false, errors } : door.execute(cmd);
    },
  };
}

/** Whether an offered object is expected to land before anything is laid, given the terrain cells
 *  (keyed) the body lays: one resting on any of them is; one resting only on ground the body leaves
 *  alone is judged by the rules now. */
const expectedToLand = (door: PasteDoor, laid: ReadonlySet<string>) => ({ obj, item }: Offer): boolean =>
  terrainCellsUnder(objectRect(obj, item)).some((c) => laid.has(cellKey(c.x, c.y))) || objectTakes(door, obj, item);

/** The offers expected to land (`expectedToLand`), in the order offered, where what stands on an
 *  offered table (`riders`, as `objectOffers` names them) is expected with its table, since it is
 *  laid after it. */
export function landingOffers(door: PasteDoor, laid: ReadonlySet<string>, offers: readonly Offer[], riders: ReadonlySet<string>): Offer[] {
  const expected = new Set(offers.filter((o) => !riders.has(o.obj.id)).filter(expectedToLand(door, laid)));
  const tables = [...expected].filter((o) => isTable(o.item)).map((o) => tableTopRect(o.obj, o.item));
  return offers.filter((o) => (riders.has(o.obj.id) ? tables.some((t) => rectWithin(objectRect(o.obj, o.item), t)) : expected.has(o)));
}
