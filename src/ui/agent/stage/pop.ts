import { amplitude, framerMotion } from '../../design/motion';

/** How a new entry lands in a list already in view: spread on the entry's `motion` element. */
export const POP = {
  initial: { opacity: 0, scale: 1 - amplitude('panel.step.pop') },
  animate: { opacity: 1, scale: 1 },
  transition: framerMotion('panel.step.pop'),
};
