/** A library entry's blank pictures, asked for while the entry stands in or near view. */
import { useEffect, type RefObject } from 'react';
import { askBlankThumbs } from '../../../../editor/editing/blueprint';
import type { BlueprintRecord } from '../../../../io/blueprint';

/** How near the view an entry's box comes before its pictures are asked for: about a row of cards
 *  ahead, so a picture is usually drawn by the time a scroll brings it in. */
const NEAR_MARGIN = '50%';

/** Asks for `record`'s pictures while one is blank and the box `ref` holds stands in or near view
 *  (`editor/editing/blueprint/pictures.ts:askBlankThumbs`); at once where nothing observes. */
export function useAskedPictures(ref: RefObject<HTMLElement | null>, record: BlueprintRecord): void {
  const blank = !(record.thumbs.flat && record.thumbs.lifted);
  const { id } = record;
  useEffect(() => {
    if (!blank) return undefined;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return askBlankThumbs(id);
    let release: (() => void) | null = null;
    const io = new IntersectionObserver((entries) => {
      const near = entries.some((e) => e.isIntersecting);
      if (near && !release) release = askBlankThumbs(id);
      else if (!near && release) { release(); release = null; }
    }, { rootMargin: NEAR_MARGIN });
    io.observe(el);
    return () => { io.disconnect(); release?.(); };
  }, [blank, id, ref]);
}
