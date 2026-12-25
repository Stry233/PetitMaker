import { useEditorStore } from '../../state/store';
import { PixiCanvas } from '../../view/map2d/PixiCanvas';
import { Editor3DCanvas } from '../../view/map3d/Editor3DCanvas';
import type { ViewSwitch } from '../../view/shared/viewport/one-view';
import { useTabMapStatus } from '../session/readings/use-tab-map';
import { cssMotion, fadeVisibilityCss, framerMotion, seconds } from '../design/motion';

// The 2D↔3D crossfade and the restore fade share one motion: "the map view changes underneath you".
const VIEW_FADE = 'map.view.crossfade';
const viewFade = (visible: boolean): string => fadeVisibilityCss(VIEW_FADE, visible);
/** How long a view left stays on screen: its visibility flips this long after the switch (`fadeVisibilityCss`). */
const VIEW_FADE_MS = seconds(VIEW_FADE) * 1000;

/**
 * Both map views, mounted together in every edition: the view mode picks the visible one with a
 * crossfade, its visibility flipping after the fade so the hidden canvas takes no pointer events,
 * and the hidden 2D view remains the capture and export engine. The outer wrapper is the restore
 * fade (`hidden`): it fades whichever view is visible, since the other is already at opacity 0. The
 * hide carries no transition, landing in the frame of the restore it covers; the release animates.
 * On a touch phone with a large map the view left lets go of what it built once it has faded out
 * (`view/shared/viewport/one-view.ts`); the 2D renderer itself stays for the captures.
 */
export function MapViews({ hidden = false }: { hidden?: boolean }) {
  const viewMode = useEditorStore((s) => s.viewMode);
  // A tab whose map another tab took over keeps everything it had built (`chrome/guards/MapHold.tsx`).
  const viewSwitch: ViewSwitch = { fadeMs: VIEW_FADE_MS, keepBuilt: useTabMapStatus() === 'paused' };
  return (
    <div style={{ opacity: hidden ? 0 : 1, transition: hidden ? 'none' : cssMotion(VIEW_FADE, ['opacity']) }}>
      <div
        style={{
          opacity: viewMode === '3d' ? 0 : 1,
          visibility: viewMode === '3d' ? 'hidden' : undefined,
          transition: viewFade(viewMode !== '3d'),
        }}
      >
        <PixiCanvas reveal={framerMotion('canvas.reveal')} viewSwitch={viewSwitch} />
      </div>
      <Editor3DCanvas fade={viewFade} viewSwitch={viewSwitch} />
    </div>
  );
}
