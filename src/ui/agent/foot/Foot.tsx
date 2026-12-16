import { createContext, type ReactNode } from 'react';
import { useSizeGlide } from '../../primitives/motion/use-size-glide';

/** How far the foot's box reaches past its content, so a control's hover and focus ring are not cut by its clip. */
const REACH = 8;

/** Whether the foot is travelling to a new height: what stands in it has less room than it needs meanwhile, and clips to its own box. */
export const FootGliding = createContext(false);

/**
 * The window's foot: the request cell, then the field. It takes the height its request needs, up to
 * what the body's floor leaves, and glides there with the field on the window's bottom, so the body
 * above never jumps. What arrives under the field's well (its caption) would lift the well at once,
 * so the field's own box glides with the foot and the well travels to its place.
 */
export function Foot({ change, fieldChange, field, children }: {
  /** Everything that changes the foot's height, as one value: one glide carries each change. */
  change: string;
  /** What changes the field's height from under its well, as one value. */
  fieldChange: unknown;
  /** The field, which keeps the window's bottom. */
  field: ReactNode;
  children: ReactNode;
}) {
  const { ref, gliding } = useSizeGlide<HTMLDivElement>({ axis: 'height', motionId: 'panel.height', change });
  // After the foot's own glide, which measures the foot with the field at its new height.
  const { ref: fieldRef } = useSizeGlide<HTMLDivElement>({ axis: 'height', motionId: 'panel.height', change: fieldChange });
  return (
    <div
      ref={ref}
      data-testid="foot"
      // The glide holds the box at its measured height, padding included.
      style={{ position: 'relative', boxSizing: 'border-box', flex: '0 1 auto', minHeight: 0, overflow: 'hidden', margin: -REACH, padding: REACH, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}
    >
      <FootGliding.Provider value={gliding}>{children}</FootGliding.Provider>
      <div ref={fieldRef} style={{ flex: '0 0 auto' }}>{field}</div>
    </div>
  );
}
