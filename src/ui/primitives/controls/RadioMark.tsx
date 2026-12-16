import { cssMotion } from '../../design/motion';
import type { MotionId } from '../../design/motion/registry';
import { skin } from '../../design/window-skin';

/** The ring's side, in px; its centre is half of it. */
const SIDE = 20;

/**
 * The ring one choice among several wears ahead of its words: its edge darkens and its centre fills
 * while the choice is the one chosen. It keeps its size either way, so the words never shift.
 * `motionId` names the repaint between the two, which `reduced` drops.
 */
export function RadioMark({ checked, motionId, reduced = false }: { checked: boolean; motionId: MotionId; reduced?: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{
        flex: 'none', width: SIDE, height: SIDE, borderRadius: '50%', background: skin.plate, display: 'grid', placeItems: 'center',
        boxShadow: `inset 0 0 0 2px ${checked ? skin.ink : skin.track}`,
        transition: cssMotion(motionId, ['box-shadow'], reduced),
      }}
    >
      <span style={{ width: SIDE / 2, height: SIDE / 2, borderRadius: '50%', background: skin.ink, opacity: checked ? 1 : 0, transition: cssMotion(motionId, ['opacity'], reduced) }} />
    </span>
  );
}
