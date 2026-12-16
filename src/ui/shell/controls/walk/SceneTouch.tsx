/**
 * What the 3D map's walking views add for a finger: the stick that walks, at the window's lower
 * left, where nothing else stands while a walking view is on (the mode row and its panels are put
 * away) and where it mirrors the right-hand column (`frame-plan.ts:stickPlace`), and the photo lens
 * read over the map for a moment after a pinch changes it, since touch mode has no zoom pair to
 * read it on.
 */
import { useT } from '../../../../i18n/context';
import { lensText, walksMap } from '../../../../state/display/scene-view';
import { useEditorStore } from '../../../../state/store';
import { useTouchMode } from '../../../design/input-mode';
import { cssMotion } from '../../../design/motion';
import { z } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { MAP_LABEL } from '../../../design/tokens';
import { useLensMoved } from '../../../session/readings/use-lens-moved';
import { useFrameLayout } from '../../frame-layout';
import { stickPlace } from '../../frame-plan';
import { WalkStick } from './WalkStick';

/** Ms the lens reads after a pinch changes it. */
const LENS_MS = 1200;

export function SceneTouch() {
  const t = useT();
  const touch = useTouchMode();
  const layout = useFrameLayout();
  const sceneView = useEditorStore((s) => s.sceneView);
  const lens = useEditorStore((s) => s.sceneLens);
  const reads = useLensMoved(LENS_MS) !== null;
  if (!touch || !layout) return null;
  return (
    <>
      <div
        data-testid="scene-lens"
        aria-hidden={!reads}
        style={{
          position: 'fixed', left: 0, right: 0, top: '30%', zIndex: z.panel, textAlign: 'center', pointerEvents: 'none',
          ...MAP_LABEL, ...roleFont('lead'),
          opacity: reads ? 1 : 0, visibility: reads ? undefined : 'hidden',
          transition: cssMotion(reads ? 'frame.unveil' : 'frame.veil', ['opacity', 'visibility']),
        }}
      >
        {t('scene.lens_reading', { zoom: lensText(lens) })}
      </div>
      {/* The stick stays while the interface is hidden: it is how the view is walked. */}
      {walksMap(sceneView) ? <WalkStick {...stickPlace(layout)} label={t('scene.stick')} /> : null}
    </>
  );
}
