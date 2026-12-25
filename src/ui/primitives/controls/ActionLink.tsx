import { forwardRef, type CSSProperties, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import type { InteractionProfile } from '../../design/styles';
import { useHover, useInteractionProfiles, useTouchMode } from '../../design/input-mode';
import { TouchReach } from './TouchReach';
import { useInWindow } from '../window/window-parts';

export interface ActionLinkProps extends Omit<HTMLMotionProps<'a'>, 'whileHover' | 'whileTap'> {
  interaction?: InteractionProfile;
}

/** A link that presses as `ActionButton` does: the profile's hover and press, no hover in touch mode,
 *  and a window's touch reach (UI-34). Where it goes and how it opens are the caller's. */
export const ActionLink = forwardRef<HTMLAnchorElement, ActionLinkProps>(function ActionLink({
  interaction = 'action', style, children, ...props
}, ref) {
  const profile = useInteractionProfiles()[interaction];
  const hover = useHover(profile.whileHover);
  const inWindow = useInWindow();
  const reach = useTouchMode() && inWindow;
  const drawn: CSSProperties = { ...(reach ? { position: 'relative' } : null), ...(style as CSSProperties | undefined) };
  return (
    <motion.a {...profile} {...props} ref={ref} whileHover={hover} whileTap={'whileTap' in profile ? profile.whileTap : undefined} style={drawn}>
      {children as ReactNode}
      {reach && <TouchReach />}
    </motion.a>
  );
});
