/**
 * V-FARM-01: farmland and the farm-plot limit (pre-command). Each cell of farmland is one farm plot,
 * and the map holds at most `GridState.farmPlotLimit` of them, none where it is unset: a farmland
 * placement past it is refused, and so is a crop that would need a new plot to stand on. Only crops
 * stand on farmland: any other solid whose footprint covers farmland is refused.
 *
 * V-FARM-02: a crop stands on farmland once a stroke finishes. Its repair (`farmlandRepair`) lays a
 * placed crop's own farmland and takes away farmland a crop laid that no crop stands on any more;
 * its rule (post-stroke) refuses what that repair could not do (a crop the limit or a lock left
 * bare) and farmland taken from under a crop.
 */
import { CommandType, type Command, type GridState, type PlacedObject, type StrokeScope } from '../../core/model/types';
import type { StrokeKernel } from '../../core/commands/stroke-policy';
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';
import { generateObjectId } from '../../core/model/object-id';
import { bodyEvidence } from '../../core/grid/footprint';
import { cropLays, isCoatingItem, isCrop, isCrossing, isFarmland, ridesTables } from '../../core/model/catalog/traits';
import { getCatalogItem } from '../../state/catalog/catalog';
import { objectRect } from '../../state/objects/object-geometry';
import { entriesCovering, getObjectIndex } from '../../state/objects/object-index';
import { cropAt, cropLaidFarmland, cropsAwaitingFarmland, farmlandAt, farmPlotsUsed, laidByCrop } from '../../state/objects/farmland';
import { tableUnder } from '../../state/objects/table-top';
import { definePostRule, definePreRule, defineRepair } from '../define';

/** The candidate's own earlier version, standing or lifted by the open stroke. */
const priorSelf = (state: GridState, obj: PlacedObject, scope: StrokeScope | undefined): PlacedObject | undefined =>
  state.objects.get(obj.id) ?? scope?.lifted.get(obj.id);

export const farmPlotRule = definePreRule({
  id: 'V-FARM-01',
  description: 'Each cell of farmland is one farm plot, and the map may hold at most as many plots as the planet level set allows, any number when it is set to no limit. A crop that would need a new plot past that is refused too. Only an item with crop may stand on farmland.',
  appliesTo: [CommandType.PlaceObject],

  validate(cmd, state, fail, scope) {
    const obj = cmd.object;
    const item = getCatalogItem(obj.catalogId);
    if (!item) return [];
    const evidence = bodyEvidence([objectRect(obj, item)]);
    if (isFarmland(item)) {
      if (state.farmPlotLimit === undefined) return [];
      // Laid over a plot already counted (the brush over crop-laid farmland), it adds none.
      const replaces = farmlandAt(state, obj.position);
      const used = farmPlotsUsed(state) - (replaces ? 1 : 0);
      return used >= state.farmPlotLimit ? [fail('error.farm_plot_limit', evidence, { messageParams: { max: state.farmPlotLimit } })] : [];
    }
    if (isCrop(item)) {
      if (state.farmPlotLimit === undefined || farmlandAt(state, obj.position)) return [];
      // A crop moving off the farmland it laid gives that plot back as the stroke commits.
      const prior = priorSelf(state, obj, scope);
      const freed = prior && (prior.position.x !== obj.position.x || prior.position.y !== obj.position.y) && farmlandAt(state, prior.position);
      const giving = freed && laidByCrop(freed) ? 1 : 0;
      const used = farmPlotsUsed(state) + cropsAwaitingFarmland(state, obj.id) - giving;
      return used >= state.farmPlotLimit ? [fail('error.farm_plot_limit', evidence, { messageParams: { max: state.farmPlotLimit } })] : [];
    }
    if (isCoatingItem(item) || isCrossing(item) || (ridesTables(item) && tableUnder(state, obj, item))) return [];
    const rect = objectRect(obj, item);
    const onFarmland = entriesCovering(getObjectIndex(state), rect).some((e) => e.coating && isFarmland(e.item) && e.obj.id !== obj.id);
    return onFarmland ? [fail('error.farmland_crops_only', evidence)] : [];
  },
});

export const cropOnFarmlandRule = definePostRule({
  id: 'V-FARM-02',
  description: 'A crop stands on farmland when an edit finishes. Placing a crop where there is none lays farmland under it.',

  validate(state, opts, fail) {
    const bare = getObjectIndex(state).entries.filter((e) => isCrop(e.item) && !farmlandAt(state, e.obj.position));
    if (bare.length === 0) return [];
    return [fail('error.crop_needs_farmland', bodyEvidence((opts?.firstOnly ? bare.slice(0, 1) : bare).map((e) => e.rect)))];
  },

  // The rule reads objects alone, which no terrain edit moves.
  follow(state, fail) {
    const errors = this.validate(state, undefined, fail);
    return { errors: () => errors, after: () => errors };
  },
});

/** The command laying the farmland `crop` lays under it, or null for a crop already on farmland. */
function layUnder(state: GridState, crop: PlacedObject): Command | null {
  const lays = cropLays(getCatalogItem(crop.catalogId));
  if (!lays || farmlandAt(state, crop.position)) return null;
  return placeObjectCommand({ id: generateObjectId(), catalogId: lays, position: { ...crop.position }, rotation: 0, elevation: crop.elevation });
}

/**
 * The repair half of V-FARM-02. A crop that lands on no farmland gets the farmland its item lays at
 * once, and as a stroke commits every crop still bare gets it too, while farmland a crop laid that
 * no crop stands on any more goes, wherever it is, since a move reports only the cell its object
 * arrived on. Whatever a crop could not be given (past the plot limit, on a locked layer) the rule
 * refuses with the stroke.
 */
export const farmlandRepair = defineRepair({
  id: 'R-FARMLAND',
  description: 'A crop placed where there is no farmland has the farmland of its item laid under it, and farmland a crop laid is taken away once no crop stands on it.',
  policy: () => {
    const lay = (kernel: StrokeKernel, cmd: Command | null): void => {
      if (cmd && kernel.validatePre(cmd).length === 0) kernel.execute(cmd);
    };
    return {
      afterCommand(kernel, cmd) {
        if (cmd.type !== CommandType.PlaceObject || !isCrop(getCatalogItem(cmd.object.catalogId))) return;
        const crop = kernel.state.objects.get(cmd.object.id);
        if (crop) lay(kernel, layUnder(kernel.state, crop));
      },
      beforeValidate(kernel) {
        const { state } = kernel;
        const entries = getObjectIndex(state).entries;
        const laid = cropLaidFarmland();
        const bare = entries.filter((e) => isCrop(e.item)).map((e) => layUnder(state, e.obj));
        const orphans = entries.filter((e) => laid.has(e.obj.catalogId) && !cropAt(state, e.obj.position)).map((e) => e.obj);
        for (const cmd of bare) lay(kernel, cmd);
        for (const farmland of orphans) kernel.execute(removeObjectCommand(farmland));
      },
    };
  },
});
