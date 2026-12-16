/**
 * The level apron the plaza's plate claims round the plaza, so its trunks leave on its own ground
 * whichever plates the cut put beside it.
 */
import { flatIndex, indexBounds, type Rect } from '../../../../core/grid/rect';
import { NEIGHBORS4 } from '../../../../core/grid/directions';
import { maxRampRun } from '../ramps';
import { TRUNK_W } from '../types';
import type { Plate } from './plates';
import { splitDonors } from './plate-pieces';

/**
 * How many tiers a plate beside the plaza's own may stand above it. A flight off the apron has only
 * the apron to run on (`hubApron()`): against a wall two or three tiers high no flight fits between
 * the plaza's trunks and the step, the streets beyond it are pruned for want of a way to the plaza,
 * and which faces of the plaza met such a wall moved with every cell the plaza moved.
 */
export const HUB_STEP_MAX = 1;

/**
 * How far the plaza's own plate reaches round the plaza, in cells: the trunk against the plaza's face
 * and the cell beyond it the flat trait's window reads (`streets/board.ts:makeBoard`), a flight's dual-grid
 * margin, and the runs of a `HUB_STEP_MAX` flight with its landing (`maxRampRun()` each), so a trunk
 * crossing the apron's edge has ground to climb off it on.
 */
const hubApron = (): number => TRUNK_W + 1 + 1 + (HUB_STEP_MAX + 1) * maxRampRun();

/**
 * Gives the plaza's plate every planet cell within `hubApron()` of the plaza, so the plaza stands on
 * one level apron on every side, and returns where the plaza's plate ended up.
 *
 * The cut is blind to the plaza: it tiles the land round it like any other ground, so the plaza's
 * own plate can be a sliver along one face while the plates on its other faces are cut a terrace or
 * three up. The four trunks that ring the plaza are laid against its faces at the plaza's level, and
 * a face that stands on another plate gets no trunk at all, which leaves every street beyond it
 * unreachable and pruned. Which plates a face lands on moved with every cell the plaza moved, so the
 * network flipped between whole and almost nothing; the apron makes the ring the plaza's own whatever
 * the plaza's position. Plates the apron splits stand as plates of their own (`splitDonors`).
 */
export function claimApron(plates: Plate[], plateOf: Int16Array, size: { W: number; H: number }, hubArea: Rect, hubPlateId: number): number {
  const { W, H } = size;
  const hub = plates[hubPlateId];
  if (!hub || hubArea.w <= 0 || hubArea.h <= 0) return hubPlateId;
  const taken = new Set<number>();
  const claim = (i: number): void => {
    plateOf[i] = hubPlateId;
    taken.add(i);
  };
  const apron = hubApron();
  for (let y = Math.max(0, hubArea.y - apron); y < Math.min(H, hubArea.y + hubArea.h + apron); y++) {
    for (let x = Math.max(0, hubArea.x - apron); x < Math.min(W, hubArea.x + hubArea.w + apron); x++) {
      const i = flatIndex(x, y, W);
      const id = plateOf[i]!;
      if (id < 0 || id === hubPlateId) continue;
      claim(i);
    }
  }
  if (taken.size === 0) return hubPlateId;
  // A kerb claimed can leave the next one against the new edge, so the claim runs to a fixpoint.
  for (let kerbs = kerbCells(plateOf, W, H, hubPlateId); kerbs.length > 0; kerbs = kerbCells(plateOf, W, H, hubPlateId)) {
    for (const i of kerbs) claim(i);
  }
  for (const plate of plates) {
    if (plate.id === hubPlateId) continue;
    plate.cells = plate.cells.filter((i) => !taken.has(i));
    if (plate.cells.length > 0) plate.rect = indexBounds(plate.cells, W);
  }
  hub.cells = [...hub.cells, ...taken].sort((a, b) => a - b);
  hub.rect = indexBounds(hub.cells, W);
  return splitDonors(plates, plateOf, W, H, hubPlateId);
}

/**
 * The cells of other plates that stand one cell wide between the plaza's plate and different ground
 * beyond (another plate, the plaza's plate again, or the planet's edge), read straight out from each
 * face of the plaza's plate. No road tile's level 2x2 window fits in such a strip, so at its own tier
 * it is only a ditch or a kerb along the plateau's edge, cutting a street that runs across it.
 */
function kerbCells(plateOf: Int16Array, W: number, H: number, hubId: number): number[] {
  const out: number[] = [];
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= W || y >= H ? -1 : plateOf[flatIndex(x, y, W)]!);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (plateOf[flatIndex(x, y, W)] !== hubId) continue;
      for (const [dx, dy] of NEIGHBORS4) {
        const donor = at(x + dx, y + dy);
        if (donor < 0 || donor === hubId || at(x + 2 * dx, y + 2 * dy) === donor) continue;
        out.push(flatIndex(x + dx, y + dy, W));
      }
    }
  }
  return out;
}
