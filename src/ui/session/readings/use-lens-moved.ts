/** Which way the walking views' lens last moved, for `holdMs` after each change while one of them
 *  is on: 1 longer, -1 wider, null once the moment has passed or in any other view. */
import { useEffect, useRef } from 'react';
import { walksMap } from '../../../state/display/scene-view';
import { useEditorStore } from '../../../state/store';
import { useTransient } from '../../primitives/motion/use-transient';

export function useLensMoved(holdMs: number): 1 | -1 | null {
  const walking = useEditorStore((s) => walksMap(s.sceneView));
  const lens = useEditorStore((s) => s.sceneLens);
  const { value, show } = useTransient<1 | -1>(holdMs);
  const seen = useRef(lens);
  useEffect(() => {
    const was = seen.current;
    seen.current = lens;
    if (walking && was !== lens) show(lens > was ? 1 : -1);
  }, [lens, walking, show]);
  return walking ? value : null;
}
