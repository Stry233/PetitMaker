import type { ReactNode } from 'react';
import type { WindowSurface } from '../../design/window-skin';
import { Pill } from '../../primitives/controls/Pill';
import { useAskFirst, type AskFirst } from '../parts/ask-first';

/** A destructive pill that asks before it acts; the question unrolls from the pill. Its words may be
 *  the verb alone where its row names what it takes, so it is named in full by the answer it asks for. */
export function ConfirmPill({ testId, on = 'inset', disabled = false, children, ...ask }: AskFirst & {
  testId: string;
  on?: WindowSurface;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { control, card } = useAskFirst(testId, disabled ? undefined : ask);
  return (
    <>
      <Pill {...control} aria-label={ask.actLabel} variant="quiet" on={on} disabled={disabled}>{children}</Pill>
      {card}
    </>
  );
}
