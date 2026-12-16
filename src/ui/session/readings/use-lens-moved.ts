/** Which way the photo view's lens last moved, for `holdMs` after each change while that view is
 *  on: 1 longer, -1 wider, null once the moment has passed or in any other view. */
import { useEffect, useRef } from 'react';
import { useEditorStore } from '../../../state/store';
import { useTransient } from '../../primitives/motion/use-transient';

export function useLensMoved(holdMs: number): 1 | -1 | null {
  const photo = useEditorStore((s) => s.sceneView === 'photo');
  const lens = useEditorStore((s) => s.sceneLens);
  const { value, show } = useTransient<1 | -1>(holdMs);
  const seen = useRef(lens);
  useEffect(() => {
    const was = seen.current;
    seen.current = lens;
    if (photo && was !== lens) show(lens > was ? 1 : -1);
  }, [lens, photo, show]);
  return photo ? value : null;
}
