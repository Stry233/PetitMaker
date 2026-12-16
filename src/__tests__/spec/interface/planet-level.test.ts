/** The planet level in Settings sets the farm-plot limit of the open map, and a map past it opens as
 *  it is with the level set to no limit. */
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { makeObject, makeState } from '../../_support/map-state';
import { readPref, removePref, writePref } from '../../../platform/storage/prefs';
import { FARM_PLOTS, farmPlotsAt } from '../../../core/game/profile';

beforeEach(() => removePref('planetLevel'));

/** A map holding `n` plots of farmland in rows across a 32 by 32 planet. */
function farmed(n: number) {
  const state = makeState(32, 32);
  for (let i = 0; i < n; i++) {
    const plot = { ...makeObject('path-farmland', i % 30, Math.floor(i / 30)), id: `plot-${i}` };
    state.objects.set(plot.id, plot);
  }
  return state;
}

describe('the planet level', () => {
  spec('UI-103', 'is the last level by default and holds a map to that level\'s plots', () => {
    const state = farmed(0);
    useEditorStore.getState().loadMap(state, createDefaultRegistry());
    expect(useEditorStore.getState().planetLevel).toBe(FARM_PLOTS.maxLevel);
    expect(state.farmPlotLimit).toBe(farmPlotsAt(FARM_PLOTS.maxLevel));
    useEditorStore.getState().setPlanetLevel(3);
    expect(state.farmPlotLimit).toBe(farmPlotsAt(3));
    expect(readPref('planetLevel')).toBe(3);
    useEditorStore.getState().setPlanetLevel('unlimited');
    expect(state.farmPlotLimit).toBeUndefined();
  });

  spec('UI-103', 'is set to no limit, with a notice, by a map holding more plots than it allows', () => {
    writePref('planetLevel', 1);
    const over = farmPlotsAt(1) + 1;
    const state = farmed(over);
    useEditorStore.getState().loadMap(state, createDefaultRegistry());
    expect(state.objects.size).toBe(over);
    expect(state.farmPlotLimit).toBeUndefined();
    expect(readPref('planetLevel')).toBe('unlimited');
    expect(useEditorStore.getState().farmLimitNotice).toBe(1);
    useEditorStore.getState().dismissFarmLimitNotice();
    expect(useEditorStore.getState().farmLimitNotice).toBeNull();

    writePref('planetLevel', 1);
    useEditorStore.getState().loadMap(farmed(farmPlotsAt(1)), createDefaultRegistry());
    expect(readPref('planetLevel')).toBe(1);
    expect(useEditorStore.getState().farmLimitNotice).toBeNull();
  });
});
