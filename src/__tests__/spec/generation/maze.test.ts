/** What the editor says about a maze's two ends once its run has landed. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { isBuildableZone } from '../../../core/game/zones';
import type { MacroCoord } from '../../../core/model/types';
import { createMazeEnds } from '../../../editor/editing/maze-ends';
import { defaultConfig, type MazeGates } from '../../../tools/generation/recipe';
import { freshPage, generate, maze, westSquare } from './_generation';
import { TerrainType, rect, type SpecWorld } from '../_world';
import { landmarkBuildingRects, landmarkTerrainCells, templateLandmark } from '../../../core/model/planet/landmarks';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { mazeFootprint, standingMazeWay, type StandingMaze } from '../../../tools/generation/maze';
import { personBlockedMask } from '../../../tools/reading';
import { CATEGORIES } from '../../../config/catalog/categories';
import { isCoatingItem, isRug, isSurfacePrint } from '../../../core/model/catalog/traits';
import { getCatalogItem, itemRole } from '../../../state/catalog/catalog';

/** The spec's maze recipe (`_generation.ts:maze`) with its corridor width and chosen ends. */
const mazeWith = (seed: number, more: { corridorWidth?: number; mazeGates?: MazeGates }) => defaultConfig('maze', { maxElevation: 2, seed, ...more });

/** The maze's ends on a spec world, the way they draw and the notices they give, as the shelf has them. */
function watchedEnds(w: SpecWorld) {
  const drawn: (MacroCoord[] | null)[] = [];
  let said = 0;
  const ends = createMazeEnds({
    editor: () => w.sandbox.kit,
    onHistory: (listener) => w.sandbox.bus.on('history-changed', listener),
    drawWay: (cells) => { drawn.push(cells); },
    sayNoWay: () => { said += 1; },
  });
  ends.start();
  return { ends, way: (): MacroCoord[] | null => drawn.at(-1) ?? null, said: (): number => said };
}

/** A default maze whose generator walk keeps clear of the square, landed with its ends chosen. */
async function standingMaze(w: SpecWorld) {
  const watched = watchedEnds(w);
  const seed = 4;
  watched.ends.landed(await generate(w, maze(seed)), { seed });
  watched.ends.toggleEnds();
  return watched;
}

describe('a maze with chosen ends', () => {
  spec('GEN-07', 'draws the way through the corridors as soon as the ends are chosen, over open ground only', async () => {
    freshPage();
    const w = world();
    const { way, said } = await standingMaze(w);
    const cells = way();
    expect(cells?.length ?? 0, 'the way is drawn with the ends').toBeGreaterThan(1);
    const square = new Set(landmarkTerrainCells(w.state).map(({ x, y }) => `${x},${y}`));
    const blocked = (cells ?? []).filter(({ x, y }) => personBlockedMask(w.state)[y * w.state.template.width + x]
      || (w.state.cells[y]![x]!.terrain && !square.has(`${x},${y}`)));
    expect(blocked).toEqual([]);
    expect(said()).toBe(0);
  });

  spec('GEN-07', 'takes the way down and says so once when something laid after the run blocks it', async () => {
    freshPage();
    const w = world();
    // A range clear of the square, whose own ground would give the way a second route.
    const west = westSquare(w.state, 16);
    const { ends, way, said } = watchedEnds(w);
    ends.landed(await generate(w, mazeWith(3, {}), west), { seed: 3 });
    ends.toggleEnds();
    const cells = way()!;
    const target = cells[Math.floor(cells.length / 2)]!;
    expect(w.stroke([target], TerrainType.Mountain, 1).refusedBy, 'a mountain goes on the corridor').toEqual([]);
    expect(way()).toBeNull();
    expect(said()).toBe(1);
    const other = cells[Math.floor(cells.length / 3)]!;
    w.stroke([other], TerrainType.Mountain, 1);
    expect(said(), 'a second edit that leaves it blocked says nothing more').toBe(1);
    w.sandbox.undo();
    w.sandbox.undo();
    expect(way(), 'the way returns once the corridor is clear').toEqual(cells);
  });

  spec('GEN-07', 'says the ends are not connected when no way through the maze joins them, and nothing when one does', async () => {
    freshPage();
    const w = world();
    const side = 12;
    const west = westSquare(w.state, side);
    // A second patch a gap of open ground away: a range of two pieces the maze cannot cross between.
    const east = west.map(({ x, y }) => ({ x: x + side + 8, y }))
      .filter(({ x, y }) => isBuildableZone(w.state.cells[y]![x]!.zone));
    expect(east.length, 'the second patch is on buildable ground').toBe(side * side);
    const middle = (cells: MacroCoord[]): MacroCoord => cells[Math.floor(cells.length / 2) + side / 2]!;
    const region = [...west, ...east];

    const apart = watchedEnds(w);
    apart.ends.landed(await generate(w, mazeWith(3, { mazeGates: { entrance: middle(west), exit: middle(east) } }), region), { seed: 3 });
    apart.ends.toggleEnds();
    expect(apart.way()).toBeNull();
    expect(apart.said()).toBe(1);

    const together = watchedEnds(w);
    together.ends.landed(await generate(w, mazeWith(3, { mazeGates: { entrance: west[0]!, exit: middle(west) } }), region), { seed: 3 });
    together.ends.toggleEnds();
    expect(together.way()?.length ?? 0).toBeGreaterThan(1);
    expect(together.said()).toBe(0);
  });

  spec('GEN-07', 'draws the way for ends chosen before the first run, over the ground the run left raised beside the square', async () => {
    const drawnFor: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      freshPage();
      const w = world();
      const watched = watchedEnds(w);
      watched.ends.toggleEnds();
      const gates = watched.ends.gates({ maze: true, gridState: w.state, scope: null, corridorWidth: 1 })!;
      watched.ends.landed(await generate(w, mazeWith(seed, { mazeGates: gates })), { seed });
      if (watched.way()) drawnFor.push(seed);
    }
    expect(drawnFor.length, 'recipes whose way keeps clear of the square draw it').toBeGreaterThan(0);
  });

  spec('GEN-07', 'draws the way of a whole-planet run over the square, where a person walks round its building', async () => {
    const missed: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      freshPage();
      const w = world();
      const watched = watchedEnds(w);
      watched.ends.landed(await generate(w, maze(seed)), { seed });
      watched.ends.toggleEnds();
      const cells = watched.way() ?? [];
      const building = new Set(landmarkBuildingRects(w.state).flatMap(terrainCellsUnder).map(({ x, y }) => `${x},${y}`));
      if (!cells.length || cells.some(({ x, y }) => building.has(`${x},${y}`)) || watched.said()) missed.push(seed);
    }
    expect(missed, 'recipes with no way, or one through the building').toEqual([]);
  });

  spec('GEN-07', 'keeps the way over a paving tile laid on its corridor, and leads it beside an object a person walks round', async () => {
    freshPage();
    const w = world();
    // Two cells wide: a tile needs flat ground beside it, which a one-cell corridor between walls lacks.
    const { ends, way, said } = watchedEnds(w);
    ends.landed(await generate(w, mazeWith(4, { corridorWidth: 2 })), { seed: 4 });
    ends.toggleEnds();
    const cells = way()!;
    const items = CATEGORIES.flatMap((c) => c.items).filter((i) => !i.disabled && i.width === 1 && i.height === 1);
    const tryEach = (pool: typeof items, at: MacroCoord[]): boolean => pool.some((i) => at.some((c) => w.place(i.id, c.x, c.y).ok));
    const middle = cells.slice(Math.floor(cells.length / 3), Math.floor((2 * cells.length) / 3));
    expect(tryEach(items.filter((i) => isCoatingItem(i) && !isSurfacePrint(i)), middle), 'a paving tile goes down on the way').toBe(true);
    expect(way(), 'paving is walked on').toEqual(cells);
    // The game's flat-ground rule keeps an object off at least one cell of a two-wide corridor, so a
    // person passes beside it and the way takes no cell under it.
    const decor = items.filter((i) => !isCoatingItem(i) && !isRug(i) && itemRole(i) === 'decor');
    expect(tryEach(decor, middle), 'an object goes down on the way').toBe(true);
    const under = new Set([...w.state.objects.values()].filter((o) => itemRole(getCatalogItem(o.catalogId)) === 'decor')
      .map((o) => `${Math.floor(o.position.x)},${Math.floor(o.position.y)}`));
    expect(way()?.length ?? 0).toBeGreaterThan(1);
    expect((way() ?? []).filter(({ x, y }) => under.has(`${x},${y}`))).toEqual([]);
    expect(said()).toBe(0);
  });

  spec('GEN-07', 'keeps the way through ground cover planted on its corridor, which a person walks through', async () => {
    freshPage();
    const w = world();
    const { ends, way, said } = watchedEnds(w);
    ends.landed(await generate(w, mazeWith(4, { corridorWidth: 2 })), { seed: 4 });
    ends.toggleEnds();
    const cells = way()!;
    const cover = CATEGORIES.flatMap((c) => c.items).filter((i) => !i.disabled && i.width === 1 && i.height === 1 && itemRole(i) === 'groundcover');
    const middle = cells.slice(Math.floor(cells.length / 3), Math.floor((2 * cells.length) / 3));
    expect(cover.some((i) => middle.some((c) => w.place(i.id, c.x, c.y).ok)), 'ground cover goes down on the way').toBe(true);
    expect(way(), 'ground cover is walked through').toEqual(cells);
    expect(said()).toBe(0);
  });

  spec('GEN-07', 'moves an end nobody has placed off its cell when an object laid there takes it', () => {
    freshPage();
    const w = world();
    const { ends } = watchedEnds(w);
    ends.toggleEnds();
    // A range of open ground clear of the square, where an object may go down.
    const inputs = { maze: true, gridState: w.state, scope: westSquare(w.state, 16), corridorWidth: 1 };
    const exit = ends.gates(inputs)!.exit!;
    const stands = ({ x, y }: MacroCoord): boolean => !personBlockedMask(w.state)[y * w.state.template.width + x];
    expect(stands(exit), 'the exit starts where a person can stand').toBe(true);
    const solid = CATEGORIES.flatMap((c) => c.items).filter((i) => !i.disabled && i.width === 1 && i.height === 1 && itemRole(i) === 'decor' && !isRug(i));
    // An object one cell wide rests on the terrain cells at and after its own, on both axes.
    const over = [{ x: exit.x, y: exit.y }, { x: exit.x - 1, y: exit.y }, { x: exit.x, y: exit.y - 1 }, { x: exit.x - 1, y: exit.y - 1 }];
    expect(solid.some((i) => over.some((c) => w.place(i.id, c.x, c.y).ok)), 'an object goes down over the exit').toBe(true);
    expect(stands(exit), 'the object took the cell').toBe(false);
    const moved = ends.gates(inputs)!.exit!;
    expect(moved, 'the exit left the cell').not.toEqual(exit);
    expect(stands(moved), 'for a cell a person can stand on').toBe(true);
  });

  spec('GEN-07', 'keeps every wall of a maze at its seed wherever its entrance is moved, opening only the doors', async () => {
    const side = 16;
    const walls = async (entrance: (cells: MacroCoord[]) => MacroCoord) => {
      freshPage();
      const w = world();
      const west = westSquare(w.state, side);
      const exit = west[Math.floor(west.length / 2) + side / 2]!;
      const outcome = await generate(w, mazeWith(3, { mazeGates: { entrance: entrance(west), exit } }), west);
      const gates = outcome.detail?.kind === 'maze' ? outcome.detail.gates : null;
      const raised = west.filter(({ x, y }) => w.state.cells[y]![x]!.terrain).map(({ x, y }) => `${x},${y}`);
      return { raised, opened: [gates?.entrance, gates?.exit].flatMap((c) => (c ? [`${c.x},${c.y}`] : [])) };
    };
    const corner = await walls((cells) => cells[0]!);
    const across = await walls((cells) => cells[cells.length - 1]!);
    expect(corner.opened.length, 'both ends opened').toBe(2);
    expect(across.opened.length, 'both ends opened').toBe(2);
    expect(corner.opened[0], 'the entrance moved').not.toBe(across.opened[0]);
    const doors = new Set([...corner.opened, ...across.opened]);
    const apart = (cells: string[]) => cells.filter((c) => !doors.has(c));
    expect(apart(across.raised)).toEqual(apart(corner.raised));
  });

  spec('GEN-07', 'says the ends are not connected when the run opened only one of them', async () => {
    freshPage();
    const w = world();
    const side = 12;
    const west = westSquare(w.state, side);
    const one = watchedEnds(w);
    one.ends.landed(await generate(w, mazeWith(3, { mazeGates: { entrance: west[0]!, exit: null } }), west), { seed: 3 });
    one.ends.toggleEnds();
    expect(one.way()).toBeNull();
    expect(one.said()).toBe(1);
  });

  /** A straight corridor `wide` cells across and `long` cells down, laid as a run's ground, with its
   *  ends at the middle of its top and bottom rows. */
  function corridor(w: SpecWorld, wide: number, long: number) {
    const at = w.openGround(wide, long, 4);
    const cells = rect(at, wide, long);
    const footprint = mazeFootprint(w.state, cells, 1)!;
    const mid = at.x + Math.floor(wide / 2);
    const maze: StandingMaze = { footprint, cells, gates: { entrance: { x: mid, y: at.y }, exit: { x: mid, y: at.y + long - 1 } } };
    return { at, maze, cells };
  }

  spec('GEN-07', 'leads the way up and down the ramps a person climbs, and over a wall top only between them', () => {
    freshPage();
    const w = world();
    const { at, maze } = corridor(w, 6, 22);
    const block = rect({ x: at.x, y: at.y + 8 }, 6, 6);
    expect(w.stroke(block, TerrainType.Mountain, 1).refusedBy, 'a wall across the corridor').toEqual([]);
    expect(standingMazeWay(w.state, maze), 'the wall stops the way').toBeNull();
    const up = w.place('ramp-grassy', at.x + 2, at.y + 14);
    expect(up.refusedBy, 'a ramp onto the wall from below').toEqual([]);
    expect(standingMazeWay(w.state, maze), 'one ramp climbs onto the wall, with no way down').toBeNull();
    const down = w.place('ramp-grassy', at.x + 2, at.y + 7, { rotation: 180 });
    expect(down.refusedBy, 'a ramp down off the wall on its far side').toEqual([]);
    const way = standingMazeWay(w.state, maze);
    expect(way, 'the two ramps join the ends over the wall').not.toBeNull();
    const top = new Set(block.map(({ x, y }) => `${x},${y}`));
    expect(way!.some(({ x, y }) => top.has(`${x},${y}`)), 'the way crosses the wall top').toBe(true);
  });

  spec('GEN-07', "leads no way down from a wall top onto the landmark's ground beside it, where no ramp comes down", () => {
    freshPage();
    const w = world();
    const anchor = templateLandmark(w.state)!;
    // A strip six cells wide from the square's court south over open ground, the exit on the court.
    const x = Math.floor(anchor.position.x + anchor.width! / 2) - 3;
    const south = anchor.position.y + anchor.height! + 1;
    const cells = rect({ x, y: south - 4 }, 6, 26);
    const maze: StandingMaze = {
      footprint: mazeFootprint(w.state, cells, 1)!, cells,
      gates: { entrance: { x: x + 3, y: south + 21 }, exit: { x: x + 3, y: south - 3 } },
    };
    expect(standingMazeWay(w.state, maze), 'open ground joins the ends over the court').not.toBeNull();
    // Two steps up toward the square: a terrace, then a wall top one layer above the square's ground.
    expect(w.stroke(rect({ x, y: south }, 6, 12), TerrainType.Mountain, 1).refusedBy, 'a terrace across the strip').toEqual([]);
    expect(w.stroke(rect({ x, y: south }, 6, 6), TerrainType.Mountain, 2).refusedBy, 'a wall on the terrace, against the square').toEqual([]);
    expect(standingMazeWay(w.state, maze), 'the terrace stops the way').toBeNull();
    expect(w.place('ramp-grassy', x + 2, south + 12).refusedBy, 'a ramp onto the terrace').toEqual([]);
    expect(w.place('ramp-grassy', x + 2, south + 6).refusedBy, 'a ramp onto the wall').toEqual([]);
    expect(standingMazeWay(w.state, maze), 'the wall top stands a layer above the court, with no ramp down').toBeNull();
  });

  spec('GEN-07', 'leads the way over a bridge across water laid on the corridor', () => {
    freshPage();
    const w = world();
    const { at, maze } = corridor(w, 6, 22);
    // Wider than any bridge spans, so the bridge takes the short way across.
    const pool = rect({ x: at.x - 2, y: at.y + 9 }, 10, 3);
    expect(w.stroke(pool, TerrainType.Water, 0).refusedBy, 'water across the corridor').toEqual([]);
    expect(standingMazeWay(w.state, maze), 'the water stops the way').toBeNull();
    const bridge = w.place('bridge-iron', at.x + 2, at.y + 10);
    expect(bridge.refusedBy, 'a bridge across the water').toEqual([]);
    const way = standingMazeWay(w.state, maze);
    expect(way, 'the bridge carries the way over the water').not.toBeNull();
  });

  spec('GEN-08', 'takes the way down when undo takes the maze back, and a drop then lays nothing', async () => {
    freshPage();
    const w = world();
    const { ends, way } = await standingMaze(w);
    expect(way()).not.toBeNull();
    w.sandbox.undo();
    expect(way()).toBeNull();
    expect(ends.standingSeed()).toBeNull();
  });

  spec('GEN-08', 'brings the way back when redo puts the run back, and not after an edit replaced the redo', async () => {
    freshPage();
    const w = world();
    const { ends, way, said } = await standingMaze(w);
    const before = way();
    w.sandbox.undo();
    w.sandbox.redo();
    expect(way(), 'redo puts the run and its way back').toEqual(before);
    expect(ends.standingSeed()).toBe(4);
    w.sandbox.undo();
    expect(w.stroke([westSquare(w.state, 16)[40]!], TerrainType.Mountain, 1).refusedBy, 'an edit replaces the redo').toEqual([]);
    w.sandbox.redo();
    expect(way()).toBeNull();
    expect(ends.standingSeed()).toBeNull();
    expect(said()).toBe(0);
  });

  spec('GEN-07', 'shows the ends a run opened where it opened them, and opens each chosen end on the cell its mark shows at every corridor width', async () => {
    const missed: string[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const corridorWidth of [1, 2]) {
        freshPage();
        const w = world();
        const ends = createMazeEnds();
        // The pair a default run opened becomes the chosen pair when the ends are switched on.
        const first = await generate(w, mazeWith(seed, { corridorWidth: 1 }));
        ends.landed(first, { seed });
        ends.toggleEnds();
        const said = (c: MacroCoord | null | undefined) => (c ? `${c.x},${c.y}` : '-');
        const pair = (g: { entrance?: MacroCoord | null; exit?: MacroCoord | null } | null | undefined) => `${said(g?.entrance)} ${said(g?.exit)}`;
        const openedBy = (o: typeof first) => pair(o.detail?.kind === 'maze' ? o.detail.gates : null);
        const standing = { maze: true, gridState: w.state, scope: null, corridorWidth: 1 };
        const marked = pair(ends.gates(standing));
        if (marked !== openedBy(first)) missed.push(`seed ${seed}: marks ${marked} over the run's openings ${openedBy(first)}`);
        const inputs = { ...standing, corridorWidth };
        const shown = pair(ends.gates(inputs));
        const outcome = await generate(w, mazeWith(seed, { corridorWidth, mazeGates: ends.gates(inputs)! }));
        if (shown !== openedBy(outcome)) missed.push(`seed ${seed} width ${corridorWidth}: shown ${shown}, opened ${openedBy(outcome)}`);
      }
    }
    expect(missed).toEqual([]);
  });
});
