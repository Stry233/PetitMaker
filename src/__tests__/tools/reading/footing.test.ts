/** Where a person cannot stand on a map for what is on its ground. */
import { describe, expect, it } from 'vitest';
import { landmarkSpec } from '../../../core/game/profile';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { templateLandmark } from '../../../core/model/planet/landmarks';
import { SandboxWorld } from '../../../editor/sandbox/demo-world';
import { objectRect } from '../../../state/objects/object-geometry';
import { personBlockedMask } from '../../../tools/reading';

describe('where a person cannot stand', () => {
  it("is every terrain cell the anchor landmark's building rests on, and none of its open ground", () => {
    const { state } = new SandboxWorld();
    const anchor = templateLandmark(state)!;
    const building = landmarkSpec(anchor.catalogId)!.building!;
    expect(anchor.rotation ?? 0, 'the template lays the landmark unturned').toBe(0);
    const key = ({ x, y }: { x: number; y: number }): string => `${x},${y}`;
    const blocked = personBlockedMask(state);
    const stands = ({ x, y }: { x: number; y: number }): boolean => !blocked[y * state.template.width + x];

    const under = terrainCellsUnder({ x: anchor.position.x + building.x, y: anchor.position.y + building.y, w: building.width, h: building.height });
    expect(under.filter(stands).map(key), 'cells under the building a person could stand on').toEqual([]);

    const walled = new Set(under.map(key));
    const open = terrainCellsUnder(objectRect(anchor)).filter((c) => !walled.has(key(c)));
    expect(open.length).toBeGreaterThan(0);
    expect(open.filter((c) => !stands(c)).map(key), 'open ground of the landmark a person could not stand on').toEqual([]);
  });
});
