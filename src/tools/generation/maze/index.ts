/**
 * The maze module's door: a labyrinth carved into the buildable region.
 *
 * Behind it:
 *
 *   maze-generator.ts  the recursive-backtracker carve, its footprint on a template, the maze a run
 *                      leaves standing, and `latticeField`: the seed-independent room skeleton every
 *                      carve opens, which is what lets a mark be snapped before a run exists
 *   maze-endpoints.ts  the two ends the visitor asks for: where a dropped mark stands, and the pair a
 *                      run opens when none is asked
 *   standing-way.ts    the way between a standing maze's ends, read off the map as it stands
 *
 * What crosses it is what the editor's ends read (`editor/editing/maze-ends.ts`): the footprint and the
 * lattice field its marks are snapped on, and the standing way it draws. The facade (`../generate.ts`)
 * runs the carve, but it is a peer inside `tools/` and imports `maze-generator.ts` directly, as peers
 * do so that no barrel closes a cycle, so `generateMaze` does not cross this door: a caller runs a
 * maze through the generation door.
 */
export { defaultMazeGates, latticeField, mazeFootprint, type MazeFootprint, type StandingMaze } from './maze-generator';
export { resolveEnd, resolveEntrance, type MazeEnd, type MazeField } from './maze-endpoints';
export { standingMazeWay } from './standing-way';
