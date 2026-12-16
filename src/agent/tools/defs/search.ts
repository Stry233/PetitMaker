/**
 * Read-only search tools: the sites the model can act on, worded from the scans of
 * `tools/placement/sites.ts` (flat areas a footprint fits, legal bridge anchors, validated ramp
 * anchors). None changes the map.
 */
import { placeObjectCommand } from '../../../core/model/command-build';
import { type MacroCoord, type Rotation, ROTATIONS } from '../../../core/model/types';
import type { ToolOutcome } from '../spec';
import { SAND_ZONE } from '../../../core/game/zones';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { hasGate } from '../../../state/objects/object-geometry';
import { doorGroundRule } from '../../../rules/placement/door-ground';
import { getRotatedSize } from '../../../core/grid/footprint';
import { findTrait } from '../../../core/model/catalog/traits';
import type { AgentToolDeps } from '../deps';
import { argError, namedId } from '../feedback';
import { nearPoint, pointInput } from '../geometry';
import { ELEVATION_MAX } from '../../../core/game/profile';
import { int, obj, oneOf, str } from '../schema';
import { defineTool } from '../spec';
import { BUILDABLE_ZONES, bridgeSpanText, zoneName } from '../reading/game-terms';
import { levelAnchors, narrowestBridgeId, scanBridgeSites, scanRampSites } from '../../../tools/placement';

const nearX = int({ description: 'Prefer sites close to (nearX,nearY).' });

/* ── search: flat areas a footprint fits on ─────────────────────────── */

export const findFlatAreasTool = defineTool({
  description: `Search the whole map for flat buildable spots where a footprint of minWidth x minHeight fits (${BUILDABLE_ZONES} zone, uniform elevation, no water, no objects; includes the +1 right/bottom margin the flat trait checks, so place_object at a returned anchor will pass). Pass catalogId (and rotation) to search for that item: its own turned footprint, ${zoneName(SAND_ZONE)} as well where its groundZones allow it, and for a house the level ground its door side needs (V-PLACE-DOOR). Use this instead of guessing where things fit.`,
  input: obj({
    minWidth: int({ min: 1, description: 'Footprint width; taken from catalogId when given.' }),
    minHeight: int({ min: 1, description: 'Footprint height; taken from catalogId when given.' }),
    catalogId: str({ description: 'The item to be placed: its footprint, ground zones and door decide the fit.' }),
    rotation: oneOf([...ROTATIONS]),
    elevation: int({ min: 0, max: ELEVATION_MAX, description: 'Terrain elevation to search on (default 0 = flat ground).' }),
    nearX: int({ description: 'Prefer anchors close to (nearX,nearY).' }),
    nearY: int(),
    near: nearPoint,
    limit: int({ min: 1, max: 10, description: 'Max anchors to return (default 5, spread apart).' }),
  }),
  access: 'read',
  example: 'minWidth: 3, minHeight: 3',
  run: findFlatAreas,
});

type FlatQuery = {
  minWidth?: number; minHeight?: number; catalogId?: string; rotation?: Rotation; elevation?: number; limit?: number;
};

function findFlatAreas(deps: AgentToolDeps, input: FlatQuery): ToolOutcome {
  const state = deps.getState();
  const { width, height } = state.template;
  const item = input.catalogId ? getCatalogItem(input.catalogId) : undefined;
  if (input.catalogId && !item) return argError(`unknown catalogId ${namedId(input.catalogId)}; use an id from the CATALOG section.`);
  const rotation = input.rotation ?? 0;
  const size = item ? getRotatedSize(item, rotation) : undefined;
  const minW = size?.w ?? input.minWidth;
  const minH = size?.h ?? input.minHeight;
  if (!minW || !minH) return argError('give minWidth and minHeight, or a catalogId.');
  const elevation = input.elevation ?? 0;
  const limit = input.limit ?? 5;
  const near = pointInput(input, 'near') ?? { x: Math.floor(width / 2), y: Math.floor(height / 2) };
  // The flat trait's check area at a whole anchor, the terrain cells the footprint rests on: its
  // side + 1 cell right/bottom, or its whole part + 1 for a side holding a half cell.
  const anchors = levelAnchors(state, { w: Math.floor(minW) + 1, h: Math.floor(minH) + 1, elevation, ...(item ? { item } : {}) });
  anchors.sort((a, b) => (Math.abs(a.x - near.x) + Math.abs(a.y - near.y)) - (Math.abs(b.x - near.x) + Math.abs(b.y - near.y)));
  // A house's door side is judged by the rule itself, nearest first, so a returned anchor holds.
  const doorHolds = (a: MacroCoord): boolean => !item || !hasGate(item)
    || doorGroundRule.validate(placeObjectCommand({ id: 'probe', catalogId: item.id, position: a, rotation, elevation }), state).length === 0;
  const picked: MacroCoord[] = [];
  let fits = 0;
  const minGap = Math.max(minW, minH);
  for (const a of anchors) {
    if (!doorHolds(a)) continue;
    fits++;
    if (picked.length < limit && picked.every((p) => Math.abs(p.x - a.x) > minGap || Math.abs(p.y - a.y) > minGap)) picked.push(a);
  }
  const what = item ? `${item.id} at rotation ${rotation} (${minW}x${minH})` : `a ${minW}x${minH} footprint`;
  if (picked.length === 0) {
    return { isError: false, content: `No flat spot for ${what} at elevation ${elevation}. Try a smaller footprint, another rotation or elevation, or flatten an area first.` };
  }
  return {
    isError: false,
    content: `${fits} anchor(s) fit ${what} at elevation ${elevation}. Nearest (spread apart): ${picked.map((p) => `(${p.x},${p.y})`).join(' ')}`,
  };
}

/* ── search: legal bridge anchors ───────────────────────────────────── */

export const findBridgeSitesTool = defineTool({
  description: 'Search for spots where a bridge can legally be placed (a straight gap of water/void/lower ground within the bridge\'s waterSpan, with flat EQUAL-height banks). Returns anchor cells you can pass directly to place_object. ALWAYS use this before placing a bridge — valid sites are rare and invisible in the token grid.',
  input: obj({
    catalogId: str({ description: `Bridge item id (determines deck width); default ${narrowestBridgeId()}.` }),
    nearX,
    nearY: int(),
    near: nearPoint,
    limit: int({ min: 1, max: 10 }),
  }),
  access: 'read',
  example: 'nearX: 40, nearY: 30, limit: 5',
  run: findBridgeSites,
});

function findBridgeSites(deps: AgentToolDeps, input: { catalogId?: string; limit?: number }): ToolOutcome {
  const state = deps.getState();
  const catalogId = input.catalogId ?? narrowestBridgeId() ?? '';
  const item = getCatalogItem(catalogId);
  const trait = findTrait(item, 'waterSpan');
  if (!item || !trait) return argError(`"${catalogId}" is not a bridge (no waterSpan trait).`, `catalogId: "${narrowestBridgeId()}"`);
  const limit = input.limit ?? 6;
  const near = pointInput(input, 'near') ?? { x: Math.floor(state.template.width / 2), y: Math.floor(state.template.height / 2) };
  const sites = scanBridgeSites(state, item.width, trait, near, limit);
  if (sites.length === 0) {
    return {
      isError: false,
      content: `No legal bridge site on the map. A bridge needs a STRAIGHT gap of ${bridgeSpanText()} cells (water/void/lower ground) with flat, equal-height land on both ends — reshape a channel to a uniform ${bridgeSpanText()} cell width first (rect water reads better than circles for crossings).`,
    };
  }
  return {
    isError: false,
    content: `Legal ${catalogId} anchors (pass x,y straight to place_object):\n${sites.map((s) => `(${s.x},${s.y}) rot=${s.rotation} span=${s.spanLength} elev=${s.elevation}`).join('\n')}`,
  };
}

/* ── search: validated ramp anchors ─────────────────────────────────── */

export const findRampSitesTool = defineTool({
  description: 'Scan for validated ramp placements connecting elevation tiers (the ramp equivalent of find_bridge_sites). Returns anchor cells, the catalog ramp item whose heightDrop matches each cliff, and which elevations it connects. Optional nearX/nearY and limit. Use before placing ramps instead of guessing cliff edges.',
  input: obj({ nearX, nearY: int(), near: nearPoint, limit: int() }),
  access: 'read',
  example: 'nearX: 40, nearY: 30, limit: 5',
  run: findRampSites,
});

function findRampSites(deps: AgentToolDeps, input: { limit?: number }): ToolOutcome {
  const state = deps.getState();
  // The schema bounds no limit here, so an out-of-range one is clamped rather than refused.
  const limit = Math.min(Math.max(input.limit || 6, 1), 10);
  const near = pointInput(input, 'near') ??
    { x: Math.floor(state.template.width / 2), y: Math.floor(state.template.height / 2) };
  const sites = scanRampSites(deps, near, limit);
  if (sites.length === 0) {
    return {
      isError: false,
      content:
        'No ramp sites found: no cliffs match any catalog ramp\'s heightDrop. Build a terrace first (sculpt_terrace or paint_terrain mountain elev 1+), then call find_ramp_sites again.',
    };
  }
  const lines = sites.map(
    (s) => `(${s.anchor.x},${s.anchor.y}) ${s.rampId}: elev ${s.highElev} -> elev ${s.lowElev}`,
  );
  return {
    isError: false,
    content: `Validated ramp anchors (aim place_object at the anchor cell — the heightDrop snap will orient the ramp):\n${lines.join('\n')}`,
  };
}
