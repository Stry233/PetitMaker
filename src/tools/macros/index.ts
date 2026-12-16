/** Smart Build builders, scratch execution and previews. Pointer tools register through runtime. */
export { SHELF_MACRO_IDS, macroForShelfCategory, macroForSurface, macroLabel, type MacroId } from './registry';
export type { MacroOpts } from './options';
export { applyMacro, buildMacroRun, MacroRunnerUnavailable, type MacroBuild } from './run';
export type {  MacroOffThread } from './context';

// The bodies the agent's terraform tools call.
export { buildRiver, RIVER_WIDTH_MAX } from './terrain/river';
export { layDrawnGround, type GroundAsk } from './terrain/drawn-ground';
export { sculptTerrace, sculptWall, sinkPoolCourt, wallRectAtEdge, ISLET_PITCH } from './terrain/sculpt';
export { holdingFloors } from './terrain/holding-floors';
export { clearingPlan, lockedObjectCells } from './terrain/clearing';
export { PLATFORM_SIDES, landingDepth, raiseSteppedPlatform, topRect } from './terrain/stepped-platform';
// The live-map terrain stroke the Help figures paint with.
export { paint } from './terrain/terrain';
// The point-to-point route the agent's route tool lays.
export { layRoadLink } from './roads/road-link';
// The walk a script's paths search over level ground.
export { cheapestWalk } from './roads/walk-search';

export { detachedContext } from './runtime/scratch';
export { previewMacro, type MacroPreview } from './runtime/preview';
