/** The layer panel's pinned row for the plan-notes layer. */
import { TileToggle } from './LayerTile';
import { LayerRowPlate } from './LayerRowPlate';
import { NOTES_ROW, notesPadY, tileOf } from './layer-plate';
import { TouchReach } from '../../../primitives/controls/TouchReach';
import { useTouchMode } from '../../../design/input-mode';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { useT } from '../../../../i18n/context';
import { openHelp } from '../../../session/standings/help-targets';
import { useEditorStore } from '../../../../state/store';
import { notesOpenable } from '../../../../state/onboarding/tour-gates';
import { btnReset, cursors, font, UNAVAILABLE } from '../../../design/styles';
import { roleFont, roleSize } from '../../../design/text-weight';
import { ACTIVE, INK, INSET, PLATE_INK } from '../../../design/tokens';
import { useFrameReadableWeight, useFrameZoom } from '../../use-frame-zoom';
import { useUiPreviewPose } from '../../../design/preview';
import { useRunCommand } from '../../use-shell-commands';

/**
 * The plan-notes row, pinned between the head and the floors: not a floor, so outside the scroller.
 * Selecting it enters annotation editing (and shows a hidden layer); its eye and lock press the
 * commands over the map's annotation state.
 */
export function NotesRow({ lane, selected }: { lane: number; selected: boolean }) {
  const t = useT();
  const fw = useFrameReadableWeight();
  const run = useRunCommand();
  // The data mutates in place; the epoch is what re-renders this row's count and toggles.
  useEditorStore((s) => s.annotationsEpoch);
  const data = useEditorStore((s) => s.gridState)?.annotations;
  const posed = useUiPreviewPose()?.notesRow;
  const visible = posed ? posed.visible : data?.visible !== false;
  const locked = posed ? posed.locked : data?.locked === true;
  const count = data?.items.length ?? 0;
  // The row is the door into Notes; its eye, lock and help stay live while the door is shut.
  const shut = useEditorStore((s) => !notesOpenable(s)) && !posed && !selected;
  const dim = shut ? UNAVAILABLE : 1;
  const touch = useTouchMode();
  // The file tile's own columns, at the input mode's pitch, so the eyes and locks line up down the panel.
  const tileM = tileOf('column', touch);
  const padY = notesPadY(touch);
  const zoom = useFrameZoom();
  const ink = selected ? INK : PLATE_INK;
  const line = (measurer: boolean) => (
    <div
      style={{
        position: 'relative', display: 'flex', alignItems: 'center', gap: tileM.readingGap,
        padding: `${padY}px ${tileM.padEnd ?? tileM.padX}px ${padY}px ${tileM.padX}px`, pointerEvents: 'none',
        whiteSpace: 'nowrap',
        ...(measurer ? { visibility: 'hidden' as const } : {}),
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: tileM.swatchGap }}>
        {/* The layer's help door: the export controls' own "?" bubble, opening the notes help page. */}
        <ActionButton
          interaction="tile"
          aria-label={t('a11y.help')}
          data-testid={measurer ? undefined : 'shell-layer-annotation-help'}
          tabIndex={measurer ? -1 : undefined}
          onClick={measurer ? undefined : () => openHelp('notes')}
          style={{
            // Drawn over the file's chip slot, starting on the leading column, on whole pixels so no projection measures a half-pixel box.
            ...btnReset, width: NOTES_ROW.help, height: NOTES_ROW.help, margin: `0 ${NOTES_ROW.helpMarginX}px`, flex: 'none', borderRadius: '50%',
            background: selected ? INK : INSET, color: selected ? ACTIVE : PLATE_INK,
            fontFamily: font.family, ...roleFont('small'), lineHeight: `${NOTES_ROW.help}px`,
            textAlign: 'center', pointerEvents: measurer ? 'none' : 'auto', cursor: cursors.clickable, position: 'relative',
          }}
        >
          ?
          {measurer ? null : <TouchReach zoom={zoom} />}
        </ActionButton>
        <span style={{ fontSize: roleSize('label'), fontWeight: fw(800, roleSize('label')), color: ink, opacity: dim, whiteSpace: 'nowrap', ...(measurer ? {} : { overflow: 'hidden', textOverflow: 'ellipsis' }) }}>
          {t('annot.layer')}
        </span>
      </div>
      <span style={{ minWidth: tileM.count, textAlign: 'right', fontSize: roleSize('small'), fontWeight: fw(800, roleSize('small')), color: ink, opacity: dim, fontVariantNumeric: 'tabular-nums' }}>{count}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: tileM.toggleGap }}>
        <TileToggle
          icon={`${visible ? 'eye-open' : 'eye-closed'}-selected`}
          label={t('layer.show', { layer: t('annot.layer') })}
          pressed={visible}
          testId={measurer ? 'shell-layer-annotation-eye-width' : 'shell-layer-annotation-eye'}
          pair="right"
          size={tileM.icon}
          disc={tileM.disc}
          on={selected}
          onPress={measurer || posed ? () => {} : () => run('view.annotations', { on: !visible })}
        />
        <TileToggle
          icon={`${locked ? 'lock' : 'unlock'}-selected`}
          label={t('layer.lock', { layer: t('annot.layer') })}
          pressed={locked}
          testId={measurer ? 'shell-layer-annotation-lock-width' : 'shell-layer-annotation-lock'}
          pair="left"
          size={tileM.icon}
          disc={tileM.disc}
          on={selected}
          onPress={measurer || posed ? () => {} : () => run('view.annotations_locked', { on: !locked })}
        />
      </div>
    </div>
  );
  return (
    // The hidden twin alone is in flow, bidding the plate the line's width plus the floors' scrollbar lane; the
    // visible line stops a lane short of the right edge, where the floors' content ends.
    <div style={{ position: 'relative', flex: 'none', marginBottom: NOTES_ROW.gap }}>
      <div aria-hidden style={{ pointerEvents: 'none', paddingRight: lane }}>{line(true)}</div>
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: lane }}>
      <LayerRowPlate
        selected={selected}
        unavailable={shut}
        dim="caller"
        aria-label={t('annot.layer')}
        data-testid="shell-layer-annotation"
        onClick={() => run('mode.set', { mode: selected ? 'none' : 'annotate' })}
        style={{ borderRadius: tileM.radius, pointerEvents: 'auto' }}
      />
      {/* The row reads in the file tile's own columns — the same padding, the same figure slot,
          the same pair gap — so in the 1×9 file the eyes and the locks stand in one line down the
          panel instead of the notes row sitting a few px off every floor below it. */}
      {line(false)}
      </div>
    </div>
  );
}
