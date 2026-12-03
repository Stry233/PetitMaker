import { describe, it, expect } from 'vitest';
import { CommandType, TerrainType, type Command, type GridState, type MacroCoord, type ValidationResult } from '../../../../core/model/types';
import { DrawingTool } from '../../../../tools/pointer/paint/drawing-tool';
import type { ContentType } from '../../../../tools/pointer/paint/paint-plan';
import type { HostedToolContext } from '../../../../tools/pointer/runtime/host';
import { CommandExecutor } from '../../../../core/commands/command-executor';
import { getCatalogItem } from '../../../../state/catalog';
import { makeState, setTerrain, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, arm } from '../../../_support/tool-ctx';
import { ELEVATION_MAX } from '../../../../core/game/profile';
import { cell, point } from '../../../_support/grid';

/**
 * The cursor's refusal badge and the click must answer the same question, and two drifts show how
 * they part: a probe that asks a mountain question for a tile click (validating water as mountain),
 * and one that validates the top of an auto-stack while the click only issues its first step, which
 * badges every fresh cell as forbidden under a build floor of 2 or more. Either drift is invisible
 * to a test that exercises one side at a time.
 *
 * So this test never inspects a plan. It reads the probe's verdict, then runs the click through the
 * real CommandExecutor and compares outcomes:
 *   - actionable  => the click must not attempt commands and have them all rejected;
 *   - refused     => the click must not succeed at anything.
 * "The click does nothing at all" satisfies both: a no-op is neither a promise nor a refusal.
 */

const AT: MacroCoord = { x: 5, y: 5 };

interface Situation {
  name: string;
  setup: (state: GridState, exec: CommandExecutor) => void;
}

function placeFixture(exec: CommandExecutor, catalogId: string, at: MacroCoord): void {
  const item = getCatalogItem(catalogId)!;
  exec.execute({
    type: CommandType.PlaceObject,
    object: {
      id: `fixture-${catalogId}`, catalogId: item.id, position: at,
      rotation: 0, elevation: 0,
    },
  });
}

const SITUATIONS: Situation[] = [
  { name: 'fresh ground', setup: () => {} },
  {
    name: 'ground already built to elevation 2',
    setup: (s) => setTerrain(s, AT.x, AT.y, TerrainType.Mountain, 2),
  },
  {
    name: `a stack capped at ELEVATION_MAX (${ELEVATION_MAX})`,
    setup: (s) => setTerrain(s, AT.x, AT.y, TerrainType.Mountain, ELEVATION_MAX),
  },
  {
    name: 'a water cell',
    setup: (s) => setTerrain(s, AT.x, AT.y, TerrainType.Water, 1),
  },
  {
    name: 'a cell already carrying a road coating',
    setup: (_s, e) => placeFixture(e, 'path-overgrown-dirt', AT),
  },
  {
    name: 'a cell occupied by a building',
    setup: (_s, e) => placeFixture(e, 'other-medium-trading-rack', AT),
  },
  {
    name: 'layer 1 locked',
    setup: (s) => { s.lockedLayers.add(1); },
  },
  {
    name: 'built to elevation 2 with the layer above it locked',
    setup: (s) => {
      setTerrain(s, AT.x, AT.y, TerrainType.Mountain, 2);
      s.lockedLayers.add(3);
    },
  },
];

const CONTENT_TYPES: ContentType[] = ['mountain', 'water', 'road'];
/** Floor 1 hides the auto-stack drift (there the first step is the target), so 2 and 3 are here. */
const BUILD_FLOORS = [1, 2, 3];

type Outcome = 'applied' | 'rejected' | 'nothing';

describe('the paint cursor and the paint click answer the same question', () => {
  for (const contentType of CONTENT_TYPES) {
    for (const floor of BUILD_FLOORS) {
      for (const situation of SITUATIONS) {
        const label = `${contentType} brush at build floor ${floor} on ${situation.name}`;

        it(label, () => {
          const state = makeState(12, 12);
          const exec = makeExecutor(state);
          situation.setup(state, exec);

          let attempted = 0;
          let applied = 0;
          const ctx: HostedToolContext = {
            ...makeToolCtx(state, exec, 1),
            execute: (cmd: Command): ValidationResult => {
              attempted++;
              const result = exec.execute(cmd);
              if (result.success) applied++;
              return result;
            },
          };

          const tool = new DrawingTool();
          arm(ctx, { contentType: contentType, shape: 'free' });

          const verdict = tool.canActAt(cell(AT), ctx);
          expect(attempted, `${label}: the probe executed a command; it must only validate`).toBe(0);

          tool.onPointerDown(cell(AT), point(AT), ctx);
          tool.onPointerUp(cell(AT), point(AT), ctx);

          const outcome: Outcome = applied > 0 ? 'applied' : attempted > 0 ? 'rejected' : 'nothing';
          const detail = `${label}: the cursor said ${verdict ? 'ACTIONABLE' : 'REFUSED'} but the click `
            + `${outcome} (${applied} of ${attempted} commands applied)`;
          if (verdict) expect(outcome, detail).not.toBe('rejected');
          else expect(outcome, detail).not.toBe('applied');
        });
      }
    }
  }

  it('covers a matrix where the click genuinely does all three things, so agreement is not vacuous', () => {
    // An agreement test over situations that all end in "nothing happened" would pass with either
    // side stubbed out. These are the three outcomes, each from the matrix above.
    const outcomes = new Set<Outcome>();
    for (const contentType of CONTENT_TYPES) {
      for (const situation of SITUATIONS) {
        const state = makeState(12, 12);
        const exec = makeExecutor(state);
        situation.setup(state, exec);
        let attempted = 0;
        let applied = 0;
        const ctx: HostedToolContext = {
          ...makeToolCtx(state, exec, 1),
          execute: (cmd: Command): ValidationResult => {
            attempted++;
            const result = exec.execute(cmd);
            if (result.success) applied++;
            return result;
          },
        };
        const tool = new DrawingTool();
        arm(ctx, { contentType: contentType, shape: 'free' });
        tool.onPointerDown(cell(AT), point(AT), ctx);
        tool.onPointerUp(cell(AT), point(AT), ctx);
        outcomes.add(applied > 0 ? 'applied' : attempted > 0 ? 'rejected' : 'nothing');
      }
    }
    expect([...outcomes].sort()).toEqual(['applied', 'nothing', 'rejected']);
  });
});
