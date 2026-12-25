import { describe, expect } from 'vitest';
import { spec } from '../../../_support/spec';
import { makeState } from '../../../_support/map-state';
import { ONE_VIEW_MIN_OBJECTS, oneViewAtATime } from '../../../../view/shared/viewport/one-view';
import type { GridState, PlacedObject } from '../../../../core/model/types';

/** A map holding `count` placed objects; the rule reads only how many there are. */
function mapOf(count: number): GridState {
  const state = makeState(4, 4);
  for (let i = 0; i < count; i++) state.objects.set(`o${i}`, { id: `o${i}` } as PlacedObject);
  return state;
}

describe('one view built at a time', () => {
  spec('UI-125', 'a phone builds one view at a time from 2,000 placed objects', () => {
    expect(ONE_VIEW_MIN_OBJECTS).toBe(2000);
    expect(oneViewAtATime(mapOf(1999), true)).toBe(false);
    expect(oneViewAtATime(mapOf(2000), true)).toBe(true);
    expect(oneViewAtATime(mapOf(6060), true)).toBe(true);
  });

  spec('UI-125', 'every other device keeps both views built, whatever the map holds', () => {
    expect(oneViewAtATime(mapOf(6060), false)).toBe(false);
    expect(oneViewAtATime(mapOf(0), false)).toBe(false);
  });

  spec('UI-125', 'no map is no large map', () => {
    expect(oneViewAtATime(null, true)).toBe(false);
  });
});
