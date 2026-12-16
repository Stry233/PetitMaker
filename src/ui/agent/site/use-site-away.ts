/*
 * Whether a place is out of the user's sight, which is when the window shows a picture of it: read
 * from the view through the editor's host and again, once a frame at most, as the camera moves.
 */
import { useEffect, useState, type RefObject } from 'react';
import type { CellBox } from '../../../agent/panel';
import { host } from '../../../editor/host/host';
import { visualRect } from '../../design/visual-rect';
import { useSettledValue } from '../../primitives/motion/use-settled-value';
import { boxKey, rectOf } from './site';

/** Whether `box` is drawn off the window or under `cover` (the panel itself); false with no box. */
export function useSiteAway(box: CellBox | null | undefined, cover?: RefObject<Element | null>): boolean {
  const [away, setAway] = useState(false);
  const place = useSettledValue(box ?? null, boxKey);
  useEffect(() => {
    if (!place) { setAway(false); return undefined; }
    const rect = rectOf(place);
    const read = (): void => {
      const over = cover?.current;
      setAway(!host.place.inSight(rect, over ? [visualRect(over)] : []));
    };
    let frame = 0;
    const ask = (): void => {
      if (frame === 0) frame = requestAnimationFrame(() => { frame = 0; read(); });
    };
    read();
    const off = host.place.watch(ask);
    return () => { off(); cancelAnimationFrame(frame); };
  }, [place, cover]);
  return away;
}
