/** The rail's view kit: the 2D/3D switch, the hide toggle, fit, zoom, the turns and the 3D map's view button. */
import { useEffect, useRef, type Ref } from 'react';
import { group, RailButton } from './RailButton';
import { mapEdgeAttr } from '../../../chrome/on-map/map-edge';
import { motion } from 'framer-motion';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { hasWebGL2 } from '../../../../platform/device/device-quality';
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import type { FramePose } from '../../../../state/session/frame-pose';
import { sessionOffers } from '../../../../state/session/session-offer';
import { interfaceHideable } from '../../../../state/slices/blueprint';
import { CameraIcon, CompassIcon, FitIcon as FitGlyph, OverheadIcon, PieceIcon } from '../../../primitives/marks/line-glyphs';
import { useTransient } from '../../../primitives/motion/use-transient';
import { useUiPreview } from '../../../design/preview';
import { lensStep, lensText, walksMap, type SceneView } from '../../../../state/display/scene-view';
import { useLensMoved } from '../../../session/readings/use-lens-moved';
import {
  FIT_BOX, FIT_INK, FIT_TRIM, GLYPHS, kitIndex, viewKitCell, type ViewKitButton,
} from '../../frame';
import { apparentSize } from '../../glyph-metrics';
import type { RailPlan } from '../../frame-plan';
import { GlyphIcon } from '../../GlyphIcon';
import { usePlanGlide } from '../../frame-layout';
import { INK } from '../../../design/tokens';
import { useFrameReadableWeight } from '../../use-frame-zoom';
import { RAIL } from '../../units';
import { roleSize } from '../../../design/text-weight';
import { useRunCommand } from '../../use-shell-commands';
import { useMorphGroup } from '../../../primitives/morph';

/** Size the fit-to-view icon by its visible ink rather than its source box. */
function FitIcon() {
  const box = FIT_BOX * FIT_TRIM * (RAIL.glyph / apparentSize(FIT_INK));
  return <span style={{ display: 'flex', width: box, height: box, flex: 'none' }}><FitGlyph size={box} /></span>;
}
/** Ms between repeats while a stepper is held: zoom and the turns repeat, the toggles and fit do not. */
const STEP_REPEAT = 90;
/** The two turns, named from the visitor's side: `dir: 1` is a drag to the right, carrying the planet that way. */
const YAW_TURNS = [
  { dir: -1, direction: 'left', flip: true, labelKey: 'a11y.rotate_left', tourTarget: 'turn-left', kit: 'turn-left' },
  { dir: 1, direction: 'right', flip: false, labelKey: 'a11y.rotate_right', tourTarget: 'turn-right', kit: 'turn-right' },
] as const;
/** The commands of the kit's first two cells, the view switch and the hide toggle: a session that
 *  offers neither keeps the camera steps alone, standing where the two stood. */
const LEAD = ['view.toggle', 'view.interface_hidden'] as const;
/** Ms a name stands open after what it names changes (the view, the lens), so a finger reads it too. */
const NAME_HOLD_MS = 1800;
/** The face of the view button in each view, and how big its drawing's box stands on the button. */
const SCENE_ICONS = { free: CompassIcon, photo: CameraIcon, play: PieceIcon, build: OverheadIcon } as const satisfies Record<SceneView, unknown>;
const SCENE_ICON_BOX = RAIL.glyph + 6;
/**
 * The view kit: the 2D/3D switch, the hide toggle, fit, in the 3D view the button that steps
 * through its views, zoom and the turns. The hide toggle is the one button left standing when the
 * interface is away, dimmed until reached for, so the way back is the press that was the way out.
 */
export function ViewKit({ boxRef, plan, right, hidden, onHide, pose }: {
  boxRef?: Ref<HTMLDivElement>; plan: RailPlan; right: number; hidden: boolean; onHide: () => void; pose: FramePose;
}) {
  const t = useT();
  const glide = usePlanGlide('frame.layout.adapt');
  const weightAt = useFrameReadableWeight();
  const viewMode = useEditorStore((s) => s.viewMode);
  const hideable = useEditorStore(interfaceHideable);
  const run = useRunCommand();
  const webgl2 = hasWebGL2();
  // The fill direction follows the buttons on screen, not the planned complement; a planet session keeps
  // only the camera steps. Without the steppers (`RailPlan.steppers`, touch mode) the kit is its first
  // three buttons in either view.
  const [switchOffered, hideOffered] = LEAD.map((id) => sessionOffers(pose, id));
  const veiledCells = LEAD.length - (switchOffered ? 1 : 0) - (hideOffered ? 1 : 0);
  const shown = plan.kitButtons - veiledCells;
  const sceneView = useEditorStore((s) => s.sceneView);
  const lens = useEditorStore((s) => s.sceneLens);
  const in3d = viewMode === '3d';
  const sceneOffered = sessionOffers(pose, 'view.scene_next');
  const cell = (id: ViewKitButton) => {
    const i = kitIndex(id, { steppers: plan.steppers, scene: in3d && sceneOffered, files: plan.kitFiles, shown });
    return viewKitCell(Math.max(0, i < LEAD.length && switchOffered ? i : i - veiledCells), shown, plan.kitFiles);
  };
  /** A row the upright bar or a panel open on it stands over steps aside meanwhile (`RailPlan.kitRows`);
   *  in a walking view the bar and its panel are put away and stand over nothing. */
  const under = (id: ViewKitButton) => !walksMap(sceneView) && plan.kitRows !== undefined && cell(id).row > plan.kitRows;
  const away = sceneView !== 'free';
  const sceneStands = in3d && sceneOffered && !under('scene-view');
  // The build view lasts while its button can be reached: a panel that covers the button ends it,
  // as the 2D view and a session end any view in the store. The hidden interface keeps it, since
  // the eye is the way back, and a picture of the frame covers nothing of the live one.
  const pictured = useUiPreview();
  const covered = !pictured && under('scene-view');
  useEffect(() => {
    if (away && covered) run('view.scene_next', { view: 'free' });
  }, [away, covered, run]);
  // The view's name opens by itself for a moment after the view changes, and the lens reads on the
  // zoom button of the side it moved to after every change, a wheel's included.
  const viewNamed = useTransient<SceneView>(NAME_HOLD_MS);
  const seen = useRef(sceneView);
  const { show: nameView } = viewNamed;
  useEffect(() => {
    if (seen.current === sceneView) return;
    seen.current = sceneView;
    nameView(sceneView);
  }, [sceneView, nameView]);
  const lensMoved = useLensMoved(NAME_HOLD_MS);
  const photo = sceneView === 'photo';
  /** The play camera keeps its distance and the photo lens stops at its ends; a press there says
   *  why or does nothing. At an end of the lens the button's name reads the lens, so the button
   *  dims only once that name has folded. */
  const zoomRefused = (dir: 1 | -1) => (sceneView === 'play' ? true : photo && lensStep(lens, dir) === lens ? 'folded' : false);
  const zoomName = (key: 'a11y.zoom_in' | 'a11y.zoom_out') => (photo ? t('scene.lens', { zoom: lensText(lens) }) : t(key));
  const SceneIcon = SCENE_ICONS[sceneView];
  return (
    <motion.div
      ref={boxRef}
      data-testid="shell-view-kit"
      {...useMorphGroup()}
      {...helpTargetAttr('camera')}
      {...mapEdgeAttr('right')}
      style={{
        ...group,
        top: plan.kitTop, right,
        transition: glide(['top', 'right']),
        // Explicit cells keep exiting yaw buttons from reflowing the remaining controls.
        display: 'grid',
        gridTemplateColumns: `repeat(${plan.kitFiles}, ${RAIL.button}px)`,
      }}
    >
      {/* The drawing marks the 3D view by filling this plate yellow, so the toggle is one button in
          two states rather than a pair of switches. */}
      <RailButton
        morph="view-toggle"
        label={t('a11y.toggle_view')}
        spoken={t('a11y.toggle_view_shown', { view: viewMode.toUpperCase() })}
        helpTarget="camera"
        on={viewMode === '3d'}
        files={plan.kitFiles}
        cell={cell('view-toggle')}
        grow="left"
        veiled={hidden || !switchOffered || under('view-toggle')}
        unavailable={!webgl2}
        tourTarget="view3d"
        onPress={() => run('view.toggle')}
      >
        <span style={{ fontSize: roleSize('lead'), fontWeight: weightAt(900, roleSize('lead')), color: INK }}>{viewMode.toUpperCase()}</span>
      </RailButton>
      <RailButton
        morph="hide"
        label={t(hidden ? 'a11y.show_ui' : 'a11y.hide_ui')}
        helpTarget="frame"
        files={plan.kitFiles}
        cell={cell('hide')}
        grow="left"
        dim={hidden}
        veiled={!hideOffered || (!hidden && under('hide'))}
        unavailable={!hidden && !hideable}
        onPress={onHide}
      >
        <GlyphIcon glyph={GLYPHS.hideUi} size={RAIL.glyph} />
      </RailButton>
      {/* The design source drew no fit-to-view glyph, so this is the app's own stroke icon. A text
          arrow would render as flat type on one platform and as colour emoji on the next. */}
      <RailButton
        morph="fit"
        label={t('a11y.fit_view')}
        files={plan.kitFiles}
        cell={cell('fit')}
        grow="left"
        veiled={hidden || under('fit')}
        tourTarget="fit"
        onPress={() => run('camera.fit')}
      >
        <FitIcon />
      </RailButton>
      {/* One button for the 3D map's views: a press goes to the next, and its face and its name
          are the view that is on, yellow outside the free view. */}
      <RailButton
        morph="scene-view"
        label={t(`scene.view.${sceneView}`)}
        spoken={t('scene.view_shown', { view: t(`scene.view.${sceneView}`) })}
        on={away}
        named={viewNamed.value !== null && !hidden && sceneStands}
        files={plan.kitFiles}
        cell={cell('scene-view')}
        grow="left"
        veiled={hidden || !sceneStands}
        tourTarget="scene-view"
        helpTarget="camera"
        onPress={() => run('view.scene_next')}
      >
        <SceneIcon size={SCENE_ICON_BOX} />
      </RailButton>
      {plan.steppers ? <>
      <RailButton
        morph="zoom-in"
        label={zoomName('a11y.zoom_in')}
        files={plan.kitFiles}
        cell={cell('zoom-in')}
        grow="left"
        repeat={away ? undefined : STEP_REPEAT}
        veiled={hidden || under('zoom-in')}
        named={lensMoved === 1 && !hidden}
        unavailable={zoomRefused(1)}
        tourTarget="zoom-in"
        onPress={() => run('camera.zoom_in')}
      >
        <GlyphIcon glyph={GLYPHS.zoomIn} size={RAIL.glyph} />
      </RailButton>
      <RailButton
        morph="zoom-out"
        label={zoomName('a11y.zoom_out')}
        files={plan.kitFiles}
        cell={cell('zoom-out')}
        grow="left"
        repeat={away ? undefined : STEP_REPEAT}
        veiled={hidden || under('zoom-out')}
        named={lensMoved === -1 && !hidden}
        unavailable={zoomRefused(-1)}
        tourTarget="zoom-out"
        onPress={() => run('camera.zoom_out')}
      >
        <GlyphIcon glyph={GLYPHS.zoomOut} size={RAIL.glyph} />
      </RailButton>
      </> : null}
      {/* The turns stand and leave with the zoom pair, as the input mode's morph carries them. */}
      {plan.steppers ? YAW_TURNS.map(({ dir, direction, flip, labelKey, tourTarget, kit }) => (
          <RailButton
            key={dir}
            morph={`turn-${dir}`}
            label={t(labelKey)}
            files={plan.kitFiles}
            cell={cell(kit)}
            grow="left"
            repeat={STEP_REPEAT}
            veiled={hidden || under(kit)}
            tourTarget={tourTarget}
            onPress={() => run('camera.turn', { direction })}
          >
            <GlyphIcon glyph={GLYPHS.rotate} size={RAIL.glyph} flip={flip} />
          </RailButton>
        )) : null}
    </motion.div>
  );
}
