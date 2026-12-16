/*
 * The brush bar standing in the object shelf's place (EDIT-64), as the region bar stands in the
 * generate shelf's: Place and Paint where the terrain bar keeps its tools, the brush shape and the
 * spacing for Paint, and Done, which gives the shelf back with the card still armed.
 */
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { spacingApplies } from '../../../../state/catalog/object-shelf-view';
import { useNameReveal } from '../../../primitives/callout/use-name-reveal';
import { useUiPreviewPose } from '../../../design/preview';
import { OBJECT_SPACING } from '../../../../state/editing/vocabulary';
import { contextKeysDoing, toolbarLabel } from '../../../../state/keymap/toolbar';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { QUAD } from '../../units';
import { Action, BarText } from '../bar-atoms';
import { BrushSizeControl } from '../toolbar/BrushSizeControl';
import { MapCaption } from '../toolbar/MapCaption';
import { ShapeOptions } from '../toolbar/ShapeOptions';
import { CAPTION_TOP, ToolPill, toolPillCentre } from '../toolbar/ToolPill';
import { ToolbarHost, type ToolbarSlot } from '../toolbar/toolbar-morph';
import { commandLabel } from '../toolbar/tool-cells';
import { BRUSH_GLYPHS } from './brush-glyphs';
import { useRunCommand } from '../../use-shell-commands';

const HELP = { page: 'objects' as const, anchor: 'objects-batch' };

/** Each way to place, in key order: its name here and the toolbar command its key runs. */
const BRUSHES = contextKeysDoing('objects', 'object-brush').map(({ id, action: { brush } }) => ({
  id: brush, labelKey: toolbarLabel('objects', id) ?? commandLabel(id), commandId: id,
}));

export function ObjectBrushBar({ onDone }: { onDone: () => void }) {
  const t = useT();
  const posed = useUiPreviewPose()?.objectBrush;
  const liveBrush = useEditorStore((s) => s.objectBrush);
  const brush = posed?.brush ?? liveBrush;
  const run = useRunCommand();
  const liveShape = useEditorStore((s) => s.objectPaintShape);
  const shape = posed?.shape ?? liveShape;
  const painting = brush === 'paint';
  const active = BRUSHES.findIndex((b) => b.id === brush);
  const pills: ToolbarSlot[] = BRUSHES.map(({ id, labelKey, commandId }, index) => ({
    id: `brush-${id}`,
    node: <ToolPill helpTarget={HELP} glyph={BRUSH_GLYPHS[id]} label={t(labelKey)} commandId={commandId}
      active={brush === id} centre={toolPillCentre(index, active)} onSelect={() => run(commandId)} />,
  }));
  return <ToolbarHost testId="shell-object-brush" mapEdge={false} tone="dark" spec={{
    frameAttrs: helpTargetAttr('objects', 'objects-batch'),
    rows: [],
    pills,
    options: painting ? [{ id: 'shape', node: <ShapeOptions value={shape} onChange={(next) => run('tool.shape', { value: next })} /> }] : [],
    trailing: [
      { id: 'brush-done', node: <span style={{ display: 'flex', alignItems: 'center', marginLeft: 22 - QUAD.gap }}>
        <Action label={t('objects.brush_done')} primary onPress={onDone} />
      </span> },
      ...(painting ? [{ id: 'size', end: true, sizeSlider: true, node: <Spacing /> }] : []),
    ],
  }} />;
}

/** The spacing slider, in the size slider's place and on its stops, named under it as the shape group
 *  is. With a joining fence armed, which Paint lays with no gaps (EDIT-69), it stands unavailable at
 *  none and its name says so. */
function Spacing() {
  const t = useT();
  const posed = useUiPreviewPose()?.objectBrush;
  const liveSpacing = useEditorStore((s) => s.objectPaintSpacing);
  const applies = useEditorStore(spacingApplies);
  const spacing = !applies ? OBJECT_SPACING.min : posed?.spacing ?? liveSpacing;
  const run = useRunCommand();
  const label = t('objects.spacing');
  const reason = applies ? null : t('objects.spacing_joined');
  const name = useNameReveal(reason ?? label, 'above', reason ?? '');
  // A root of its own, so the slider's lift stays inside the box the caption is measured from.
  return <div {...(reason ? name.bind : {})} style={{ position: 'relative', width: '100%', display: 'flow-root' }}>
    <BrushSizeControl value={spacing} disabled={!applies} onChange={(next) => run('brush.size', { value: next })}
      of={{ ...OBJECT_SPACING, label: reason ?? label }} />
    <MapCaption top={CAPTION_TOP}><BarText onMap role="chip">{label}</BarText></MapCaption>
    {reason ? name.bubble : null}
  </div>;
}
