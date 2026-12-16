/**
 * A map leaving the editor and coming back the way a person moves it: the JSON export the export
 * window writes, the file Import reads by content, the share code a Share Image carries, and the
 * message Import shows for a file it refuses. Maps compare as a person sees them (cells and objects
 * where they stand, whatever their runtime ids).
 */
import { serializeWithSections, carrying, type ExportJsonOptions, type SectionKey } from '../../../io/save/sections';
import { inspectImportFile, type ImportFileDeps, type ImportInspection } from '../../../io/import/file';
import { canonicalize } from '../../../io/save/canonical';
import { CURRENT_VERSION } from '../../../io/save/format';
import { buildShareCode, importFromRaster, type ImportResult } from '../../../io/share';
import { reportImport } from '../../../editor/editing/import-report';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { createExecutor } from '../../../state/executor';
import { createDefaultRegistry } from '../../../rules';
import { isLegalMap } from '../../../rules/legality';
import { applyRelocation, type LandmarkClearance } from '../../../tools/repair';
import { rectGap } from '../../../core/grid/rect';
import type { CommandExecutor } from '../../../core/commands/command-executor';
import type { PersistedCamera } from '../../../io/save/format';
import type { GridState, MacroCoord } from '../../../core/model/types';
import { exportable } from '../../_support/exportable';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog/catalog';
import { objectRect } from '../../../state/objects/object-geometry';
import { TerrainType, rect, world, type SpecWorld } from '../_world';

/** The map as a person sees it: every cell and every object where it stands, runtime ids aside. */
export const seen = (state: GridState): string => JSON.stringify(canonicalize(state));

/** A built-in planet with a person's work on it: a mountain block, two trees on open ground and a
 *  numbered zone note. */
export function builtMap(templateId?: string): SpecWorld {
  const w = world(templateId);
  const at = w.openGround(10, 6);
  if (!w.stroke(rect(at, 4, 4), TerrainType.Mountain, 1).ok) throw new Error('the mountain stroke was refused');
  for (const dx of [6, 8]) if (!w.place('tree-apple', at.x + dx, at.y + 2).ok) throw new Error('the tree was refused');
  w.sandbox.addNote({ kind: 'zone', id: 'zone-1', cells: rect({ x: at.x + 6, y: at.y }, 3, 2), color: '#FF8A7A', tag: null, num: 1, size: 'm' });
  return w;
}

/** The built map with the player's house on open ground ringed by gems; `grow` widens the house by a
 *  cell each side and deepens it by two, so a file read afterwards stands it on some of the gems, and
 *  returns the restore of the catalog. */
export function houseInGems(): { w: SpecWorld; grow: () => () => void } {
  const w = builtMap();
  const at = w.openGround(14, 13);
  const placed = w.place('building-myhouse', at.x + 4, at.y + 4);
  if (!placed.ok) throw new Error(`the house was refused: ${placed.refusedBy.join(', ')}`);
  const r = objectRect(w.state.objects.get(placed.id!)!);
  const [x0, y0, x1, y1] = [Math.floor(r.x) - 1, Math.floor(r.y) - 1, Math.ceil(r.x + r.w), Math.ceil(r.y + r.h)];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) if (x === x0 || x === x1 || y === y0 || y === y1) w.place('decoration-amberfall-blue-gems', x, y);
  }
  const house = getCatalogItem('building-myhouse')!;
  return { w, grow: () => { __setCatalogItem({ ...house, width: house.width + 2, height: house.height + 2 }); return () => __setCatalogItem(house); } };
}

/** The built map with a house and three saplings west of it, placed as a release in which a sapling
 *  kept no cell from a house took them: one at the house's side, one at its corner and one a cell
 *  clear. `house` and `clear` are where the house and the clear sapling stand. */
export function saplingsByHouse(): { w: SpecWorld; house: MacroCoord; clear: MacroCoord } {
  const w = builtMap();
  const at = w.openGround(12, 10);
  const placed = w.place('building-bamboo-cabin', at.x + 5, at.y + 4);
  if (!placed.ok) throw new Error(`the house was refused: ${placed.refusedBy.join(', ')}`);
  const house = { ...w.state.objects.get(placed.id!)!.position };
  const sapling = getCatalogItem('tree-apple-sapling')!;
  __setCatalogItem({ ...sapling, traits: sapling.traits.filter((t) => t.type !== 'exclusionRadius') });
  try {
    for (const [dx, dy] of [[-1, 0], [-1, -1], [-2, 0]] as const) {
      const outcome = w.place(sapling.id, house.x + dx, house.y + dy);
      if (!outcome.ok) throw new Error(`the sapling was refused: ${outcome.refusedBy.join(', ')}`);
    }
  } finally {
    __setCatalogItem(sapling);
  }
  return { w, house, clear: { x: house.x - 2, y: house.y } };
}

/** The catalog ids of what opening a map set aside for the repair, sorted. */
export const setAside = (cleared: LandmarkClearance | undefined): string[] =>
  (cleared?.report?.objects ?? []).map((a) => a.object.catalogId).sort();

/** Whether `state`, opened from `saplingsByHouse` and repaired, holds the house and the clear
 *  sapling where they stood and all three saplings a cell or more from the house and within two
 *  cells of it, on a map every rule accepts. */
export function saplingsStandClear(state: GridState, house: MacroCoord, clear: MacroCoord): boolean {
  const objects = [...state.objects.values()];
  const cabin = objects.find((o) => o.catalogId === 'building-bamboo-cabin');
  const saplings = objects.filter((o) => o.catalogId === 'tree-apple-sapling');
  return !!cabin && cabin.position.x === house.x && cabin.position.y === house.y
    && saplings.length === 3
    && saplings.some((o) => o.position.x === clear.x && o.position.y === clear.y)
    && saplings.every((o) => { const gap = rectGap(objectRect(o), objectRect(cabin)); return gap >= 1 && gap <= 2; })
    && isLegalMap(state, createDefaultRegistry());
}

/** `state` as Repair automatically leaves it: the plan of what opening it set aside, landed. */
export function repaired(state: GridState, cleared: LandmarkClearance | undefined): GridState {
  if (!cleared?.report) throw new Error('opening the map set nothing aside');
  applyRelocation(createExecutor(state, createDefaultRegistry()), state, cleared.report.plan);
  return state;
}

/** The ramps `rampsOnCliffs` lays, one climbing each side of the plateau: rotations 0, 90, 180 and 270,
 *  the one-cell-wide ramp on a half cell. */
export const CLIFF_RAMPS = ['ramp-grassy', 'ramp-park-steps', 'ramp-plank', 'ramp-teak-stair'] as const;

/** A one-level plateau on open ground with five cells of low ground on every side, and a ramp
 *  climbing each of its four sides. */
export function rampsOnCliffs(): SpecWorld {
  const w = world();
  const at = w.openGround(16, 16);
  const top = { x: at.x + 5, y: at.y + 5 };
  if (!w.stroke(rect(top, 6, 6), TerrainType.Mountain, 1).ok) throw new Error('the plateau stroke was refused');
  const anchors = [[top.x + 2, top.y + 6], [top.x + 6, top.y + 2], [top.x + 2.5, top.y - 1], [top.x - 1, top.y + 2]] as const;
  CLIFF_RAMPS.forEach((id, i) => {
    const placed = w.place(id, anchors[i]![0], anchors[i]![1]);
    if (!placed.ok) throw new Error(`the ramp ${id} was refused: ${placed.refusedBy.join(', ')}`);
  });
  return w;
}

/** Two ramps climbing a two-level staircase on open ground, one above the other, facing `down` (the
 *  way down, a unit step): the lower from the ground to level 1, the upper from level 1 to level 2
 *  across a tread as deep as it needs. */
export function rampStaircase(down: MacroCoord = { x: 0, y: 1 }): SpecWorld {
  const w = world();
  const at = w.openGround(20, 20);
  const tread = Math.ceil(getCatalogItem('ramp-teak-stair')!.height - 0.5);
  const side = 6, c = { x: at.x + 10, y: at.y + 10 };
  // The level 2 block is `side` square around the centre; level 1 reaches `tread` further toward `down`.
  const block = (reach: number) => {
    const x0 = c.x - side / 2 + Math.min(0, down.x) * reach, y0 = c.y - side / 2 + Math.min(0, down.y) * reach;
    return rect({ x: x0, y: y0 }, side + Math.abs(down.x) * reach, side + Math.abs(down.y) * reach);
  };
  if (!w.stroke(block(tread), TerrainType.Mountain, 1).ok) throw new Error('the level 1 stroke was refused');
  if (!w.stroke(block(0), TerrainType.Mountain, 2).ok) throw new Error('the level 2 stroke was refused');
  // The first low cell past each cliff, two cells off the centre line.
  const foot = (reach: number) => ({
    x: down.x === 0 ? c.x - 1 : down.x > 0 ? c.x + side / 2 + reach : c.x - side / 2 - reach - 1,
    y: down.y === 0 ? c.y - 1 : down.y > 0 ? c.y + side / 2 + reach : c.y - side / 2 - reach - 1,
  });
  for (const reach of [0, tread]) {
    const p = foot(reach);
    const placed = w.place('ramp-teak-stair', p.x, p.y);
    if (!placed.ok) throw new Error(`the ramp at ${p.x},${p.y} was refused: ${placed.refusedBy.join(', ')}`);
  }
  return w;
}

/** The JSON file the export window writes for `state` with the sections in `carry` switched on. */
export function exportJson(
  state: GridState, carry: readonly SectionKey[] = ['annotations'], extra: Omit<Partial<ExportJsonOptions>, 'carry'> = {},
): string {
  return serializeWithSections(exportable(state), { carry: carrying(...carry), pretty: false, ...extra });
}

/** Import reading `text` as a dropped file named `name`, before anything is installed. */
export function inspect(text: string, name = 'map.json'): Promise<ImportInspection> {
  return inspectImportFile(new Blob([text], { type: 'application/json' }), name);
}

/** What the import confirmation would install: the decoded map of a file Import accepts. */
export async function preview(text: string, name = 'map.json') {
  const inspection = await inspect(text, name);
  if (inspection.status !== 'ready') throw new Error(`import refused the file: ${JSON.stringify(inspection)}`);
  return inspection;
}

/** The editor a confirmed import installs into: the map, a fresh executor over it, the layers it
 *  locks and the camera it parks. */
export interface Installed {
  state: GridState | null;
  executor: CommandExecutor | null;
  locked: number[];
  camera: PersistedCamera | null;
}

/** The import wiring the live editor gives `commit`, recording what was installed. */
export function installInto(): { deps: ImportFileDeps; installed: Installed } {
  const installed: Installed = { state: null, executor: null, locked: [], camera: null };
  const deps: ImportFileDeps = {
    loadMap: (state) => { installed.state = state; installed.executor = createExecutor(state, createDefaultRegistry()); },
    getSectionDeps: () => ({
      executor: installed.executor,
      state: installed.state!,
      setLayerLocked: (layer, locked) => { if (locked) installed.locked.push(layer); },
      setCamera: (camera) => { installed.camera = camera; },
    }),
  };
  return { deps, installed };
}

/** The toasts the import surface shows for `outcome`, in order. */
export function importToasts(outcome: Parameters<typeof reportImport>[0]): { text: string; tone: string }[] {
  const shown: { text: string; tone: string }[] = [];
  const stop = setToastPresenter((text, tone) => { shown.push({ text, tone }); });
  try { reportImport(outcome); } finally { stop(); }
  return shown;
}

/** The share code a Share Image of `state` carries at the Standard width, as raw pixels. */
export async function shareCode(state: GridState) {
  const code = await buildShareCode(exportable(state), null, { appVersion: 'spec', saveVersion: CURRENT_VERSION }, 1600);
  if (!code) throw new Error('no share code at this width');
  return code;
}

/** Import reading a share code's pixels. */
export function importCode(code: { rgba: Uint8Array; width: number; height: number }): Promise<ImportResult> {
  return importFromRaster(new Uint8Array(code.rgba), code.width, code.height);
}
