/**
 * The tool runtime: the interface every tool implements, naming no feature.
 *
 * `types.ts` is the contract (`Tool`, `ToolHost`, `ToolContext`) each module under `tools/` writes
 * against; `pointer.ts` resolves a pointer event to the cell a tool works on; `hand.ts` is the
 * manager's initial tool, which edits nothing; `view-seam.ts` declares what a map view implements
 * for the tools. What owns the active tool and composes the tool set is `pointer/manager`.
 * Modules inside `tools/` import these files directly.
 */
export { resolvePointer } from './pointer';
export type { Tool, ToolContext, ToolHost } from './types';
export type {
  ActiveView, EditorView, FlipAxes, GhostBlock, GhostCell, GhostPrior, GhostGround, GhostPaint, GhostRequest, GroupRotation, HoverBody,
  PlacementGhost, PlacementPaint, PreviewCell, PreviewIcon, RegionGuides, ScreenBox, ToolOverlay, TrimmedCell, ViewCamera, ViewProjection,
  WalkVerbs, WorkZone,
} from './view-seam';
