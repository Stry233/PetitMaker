/**
 * What stands over the editor while the map on screen is not the tab's to edit. While the tab's
 * stored map is being read the page's own cover stands on, so the start goes from that cover to the
 * tab's map with no empty map between and nothing presses it; once another tab has taken the map
 * over it pales the editor, and a notice in its middle says so and offers to edit the map here again
 * or to open the window of maps (`PausedNotice.tsx`). It stands beside the frame, as the toasts do. The start's cover is
 * over the windows too; the cover of a map taken over stands over everything the page showed as the
 * map was taken, windows included, all of which takes no input until the tab has a map of its own
 * again (`primitives/surface/freeze.tsx`), and under the windows that open another map here, which
 * such a tab still opens.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useEditorStore } from '../../../state/store';
import { cssAnimation, presence } from '../../design/motion';
import { SCREEN_BLEED_BOX, SCREEN_EDGES, z } from '../../design/styles';
import { ACTIVE, PLATE, rgbaOf } from '../../design/tokens';
import { FrozenLift, freezeAround } from '../../primitives/surface/freeze';
import { useOverlayLock } from '../../primitives/surface/use-overlay-lock';
import { useTabMapStatus } from '../../session/readings/use-tab-map';
import { PausedNotice } from './PausedNotice';
import { BOOT_GROUND } from '../../../platform/build/boot-ground';
import { bootBannerUrl } from '../../../platform/build/deploy-targets';

/** The cover takes the presses itself: the planes it stands among pass theirs through. */
const cover: CSSProperties = { position: 'fixed', ...SCREEN_EDGES, zIndex: z.notice, pointerEvents: 'auto' };
const paled: CSSProperties = { ...cover, zIndex: z.frozen, background: rgbaOf(PLATE, 0.35) };

/** The entry page's cover as `index.html` draws it before any script has arrived, in css px: the
 *  masthead's box and the share of a narrow window it keeps to, the mark's diameter and the space
 *  between the two. */
const PAGE_COVER = { banner: { width: 300, height: 86, maxWidth: '70vw' }, mark: 12, gap: 28 } as const;
/** That cover drawn again on the splash's rung, over every window the start may open under it: the
 *  page's ground at the screen's edges and the column in the page's own box, where the page drew it. */
const pageCover: CSSProperties = {
  ...cover, zIndex: z.splash, padding: SCREEN_BLEED_BOX, background: PLATE,
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: PAGE_COVER.gap,
};
const pageBanner: CSSProperties = { display: 'block', maxWidth: PAGE_COVER.banner.maxWidth };
const pageMark: CSSProperties = {
  display: 'block', width: PAGE_COVER.mark, height: PAGE_COVER.mark, borderRadius: '50%', background: ACTIVE,
  animation: cssAnimation('boot.cover.pulse', 'pw-boot-pulse'),
};

/** When the entry page's own mark began to breathe, on the document's clock in ms: null where the page
 *  drew none, where it stands still, or once the first render has replaced it. */
function pageMarkBegan(): number | null {
  const began = document.querySelector(`#${BOOT_GROUND.id} > i`)?.getAnimations?.()[0]?.startTime;
  return typeof began === 'number' ? began : null;
}

/** The cover of a start that is reading the tab's map: the page's own, with nothing said. Its mark
 *  breathes from `began`, the page's own mark's beginning, so the breath goes on unbroken from one to the other. */
function PageCover({ began }: { began: number | null }) {
  const mark = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const breath = mark.current?.getAnimations?.()[0];
    if (breath && began !== null) breath.startTime = began;
  }, [began]);
  return (
    <div data-testid="map-arriving" aria-hidden style={pageCover}>
      <img src={bootBannerUrl()} alt="" width={PAGE_COVER.banner.width} height={PAGE_COVER.banner.height} draggable={false} style={pageBanner} />
      <i ref={mark} style={pageMark} />
    </div>
  );
}

export function MapHold() {
  const arriving = useEditorStore((s) => s.mapArriving);
  const paused = useTabMapStatus() === 'paused';
  // Read in the first render, while the page's own cover still stands under it.
  const [began] = useState(pageMarkBegan);
  useOverlayLock(arriving || paused);
  const pale = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (paused && pale.current ? freezeAround(pale.current) : undefined), [paused]);
  return (
    <>
      {arriving && !paused ? <PageCover began={began} /> : null}
      {paused ? <FrozenLift /> : null}
      <AnimatePresence>
        {paused ? <motion.div key="cover" ref={pale} data-testid="map-paused" aria-hidden style={paled} {...presence('notice.arrive', { opacity: 0 })} /> : null}
        {paused ? <PausedNotice key="notice" /> : null}
      </AnimatePresence>
    </>
  );
}
