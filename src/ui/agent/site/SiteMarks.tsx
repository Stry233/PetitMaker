/*
 * The layer of what the panel marks on the map itself (`marks.tsx` is how a part asks for a mark): the map's own look-here outline around the one place a
 * step, a question or a helper's record names, each working helper's area as a plan zone with its tag
 * beside it (`HelperTags.tsx`). The marks stand in the
 * canvas-controls layer under the zoom their mount stands in, cut to the part of the window the map
 * shows in, and take no pointer input.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { CellBox } from '../../../agent/panel';
import { host } from '../../../editor/host/host';
import { useSurfaceZoom } from '../../design/scale';
import { z } from '../../design/styles';
import type { DockEdge } from '../../shell/dock/panel-frame';
import { visualRect } from '../../design/visual-rect';
import { HelperTags, useHelperZones } from './HelperTags';
import { mapPart } from './map-part';
import { MarksContext, PointedContext, type Marks } from './marks';
import { showPlace } from './show-place';
import { boxKey, rectOf, type SiteHelper } from './site';

/**
 * The marks' one mount: hands `children` the marks context and draws the layer. `shown` is
 * whether the panel is in front; `cover` is the panel's own box, under which no tag stands; `dock` is
 * the window edge a docked panel stands at, where the map ends at the panel's inner edge.
 */
export function SiteMarks({ shown, helpers, cover, dock = null, children }: {
  shown: boolean;
  helpers: readonly SiteHelper[];
  cover?: RefObject<Element | null>;
  dock?: DockEdge | null;
  children: ReactNode;
}) {
  const zoom = useSurfaceZoom();
  const [pointed, setPointed] = useState<CellBox | null>(null);
  const marks = useMemo<Marks>(() => ({ look: setPointed, go: (box) => showPlace(box, cover?.current) }), [cover]);

  const lit = shown ? pointed : null;
  const litKey = boxKey(lit);
  const litBox = useRef(lit);
  litBox.current = lit;
  useEffect(() => {
    if (litKey === '' || !litBox.current) return undefined;
    host.place.mark(rectOf(litBox.current));
    return () => host.place.mark(null);
  }, [litKey]);

  const tagged = shown ? helpers : NO_HELPERS;
  useHelperZones(tagged);
  const anchorEl = useRef<HTMLDivElement>(null);
  const planeEl = useRef<HTMLDivElement>(null);
  const seat = useCallback(() => {
    const anchor = anchorEl.current, plane = planeEl.current;
    if (!anchor || !plane) return;
    const { left, right, bottom } = mapPart(cover?.current, dock);
    // The layer's own corner on the window, which is not the window's under a containing ancestor.
    const origin = visualRect(anchor);
    plane.style.transform = `translate(${(left - origin.left) / zoom}px, ${-origin.top / zoom}px)`;
    plane.style.width = `${Math.max(0, right - left) / zoom}px`;
    plane.style.height = `${Math.max(0, bottom) / zoom}px`;
  }, [zoom, cover, dock]);
  useLayoutEffect(seat);

  // The plane itself is laid again for a window or a panel that changed, which its tags stand in.
  const following = tagged.length > 0;
  useEffect(() => {
    if (!following) return undefined;
    let frame = 0;
    const off = host.place.watch(() => {
      if (frame === 0) frame = requestAnimationFrame(() => { frame = 0; seat(); });
    });
    return () => { off(); cancelAnimationFrame(frame); };
  }, [following, seat]);

  return (
    <MarksContext.Provider value={marks}>
      <PointedContext.Provider value={lit}>{children}</PointedContext.Provider>
      <div ref={anchorEl} data-testid="site-marks" aria-hidden style={{ position: 'fixed', left: 0, top: 0, zIndex: z.canvasControls, pointerEvents: 'none' }}>
        <div ref={planeEl} style={{ position: 'absolute', left: 0, top: 0, overflow: 'hidden' }}>
          <HelperTags helpers={tagged} plane={zoom} cover={cover} dock={dock} />
        </div>
      </div>
    </MarksContext.Provider>
  );
}

const NO_HELPERS: readonly SiteHelper[] = [];
