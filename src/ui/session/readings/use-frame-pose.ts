import { useEditorStore } from '../../../state/store';
import { framePose, type FramePose } from '../../../state/session/frame-pose';

/** The store's frame pose (`state/session/frame-pose.ts`). */
export function useFramePose(): FramePose {
  return useEditorStore(framePose);
}
