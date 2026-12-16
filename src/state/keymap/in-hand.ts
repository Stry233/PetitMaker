/** What the tool in hand takes under the toolbar in front (`toolbar.ts:keyContext`): its shape, its
 *  size, its thickness, its auto edge cut and what its brush lays, each read from the store's state. */
import { getRoadMaterials } from '../catalog/catalog';
import { brushSizeOf, buildShapeOf, buildToolOf, contentTypeOf, takesThickness, BRUSH_SIZE, type BuildShape } from '../editing/edit-mode';
import { OBJECT_SPACING } from '../editing/vocabulary';
import { PLANET_MATERIALS } from '../slices/planet-session';
import type { EditorStore } from '../store';
import { isNotesContext, keyContext } from './toolbar';

/** Whether the tool in hand takes an auto edge cut: a terrain surface's brush, figure or eraser. */
export function takesAutoEdgeCut(s: EditorStore): boolean {
  const tool = buildToolOf(s);
  return keyContext(s) === 'terrain' && (tool === 'brush' || tool === 'shape' || tool === 'erase');
}

/** The shape of the tool in hand, or null where the toolbar in front has no shape to set. */
export function shapeInHand(s: EditorStore): BuildShape | null {
  const context = keyContext(s);
  if (context === 'region') return s.regionTool === 'erase' ? null : s.regionTool;
  if (isNotesContext(context)) return s.annotationTool === 'zone' ? s.annotationZoneShape : s.annotationTool === 'erase' ? s.eraserShape : null;
  if (context === 'objects') return s.objectPaintShape;
  if (context !== 'terrain') return null;
  const tool = buildToolOf(s);
  return tool === 'erase' ? s.eraserShape : tool === 'brush' || tool === 'shape' ? buildShapeOf(s) : null;
}

/** The size the toolbar in front sets, with its range and its setter: the region brush's, the object
 *  brush's spacing, a route's line width, else the build brush's or eraser's. */
export function sizeInHand(s: EditorStore): { value: number; min: number; max: number; set(size: number): void } {
  const context = keyContext(s);
  if (context === 'region') return { value: s.regionBrushSize, ...BRUSH_SIZE, set: s.setRegionBrushSize };
  if (context === 'objects') return { value: s.objectPaintSpacing, ...OBJECT_SPACING, set: s.setObjectPaintSpacing };
  if (context === 'notes-route') return { value: s.annotationRouteWidth, ...BRUSH_SIZE, set: s.setAnnotationRouteWidth };
  return { value: brushSizeOf(s), ...BRUSH_SIZE, set: s.setBrushSize };
}

/** Whether the thickness group shows: a setting, as the shape is, which records no undo step. */
export function thicknessInHand(s: EditorStore): boolean {
  return keyContext(s) === 'terrain' && takesThickness(contentTypeOf(s), buildToolOf(s), s.planetSession !== null);
}

/** Whether the road bar, whose swatches the family switch changes, is the toolbar in front. */
export const roadBarInFront = (s: EditorStore): boolean => keyContext(s) === 'terrain' && s.editMode.mode === 'road';

/** Whether Generate's or the assistant's region is being painted; Blueprint's frame step is its own. */
export const paintingRegion = (s: EditorStore): boolean => s.selectingRegion && s.regionSelectionOwner !== 'blueprint';

/** What the brush of the surface in front lays, with the swatches its bar offers and its setter: a
 *  road surface or print, or the planet session's ground; null where the surface lays its own. */
export function materialInHand(s: EditorStore): { value: string; offered: readonly string[]; set(id: string): void } | null {
  if (keyContext(s) !== 'terrain') return null;
  if (s.editMode.mode === 'road') {
    return { value: s.tileMaterial, offered: [...getRoadMaterials(false), ...getRoadMaterials(true)].map((item) => item.id), set: s.setTileMaterial };
  }
  if (s.editMode.mode === 'mountain' && s.planetSession) {
    const pick = (id: string): void => { const material = PLANET_MATERIALS.find((m) => m === id); if (material) s.setPlanetMaterial(material); };
    return { value: s.planetMaterial, offered: PLANET_MATERIALS, set: pick };
  }
  return null;
}
