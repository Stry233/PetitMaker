import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence } from 'framer-motion';
import type { HelpPageId } from '../../../editor/help/page-schema';
import { useT } from '../../../i18n/context';
import { ControlConfirm } from '../../primitives/window/ControlConfirm';
import { PANEL_CONFIRM_W } from '../panel-skin';

/** What a control asks before it acts. */
export interface AskFirst {
  /** The question, including what the press costs. */
  title: string;
  message?: string;
  /** The confirming answer's wording. */
  actLabel: string;
  /** The Help page the card's What's this answers with. */
  help: HelpPageId;
  onConfirm(): void;
}

/**
 * A control that asks before it acts: spread `control` on the button, which stays as it is, and render
 * `card` beside it. `testId` names the control, and its card and answers take `-ask`, `-confirm` and
 * `-cancel`. With no `ask` the control has nothing to ask and its press opens nothing.
 */
export function useAskFirst(testId: string, ask: AskFirst | undefined): {
  control: { ref: RefObject<HTMLButtonElement>; 'data-testid': string; 'aria-expanded': boolean; onClick(): void };
  card: ReactNode;
} {
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const asking = open && ask !== undefined;
  return {
    control: { ref, 'data-testid': testId, 'aria-expanded': asking, onClick: () => setOpen((was) => !was) },
    card: (
      <AnimatePresence>
        {asking && (
          <ControlConfirm
            key="ask"
            anchor={ref}
            floor={false}
            width={PANEL_CONFIRM_W}
            helpTarget={{ page: ask.help }}
            testId={`${testId}-ask`}
            title={ask.title}
            {...(ask.message !== undefined ? { message: ask.message } : {})}
            cancelLabel={t('agent.action_cancel')}
            confirmLabel={ask.actLabel}
            confirmTestId={`${testId}-confirm`}
            cancelTestId={`${testId}-cancel`}
            onCancel={() => setOpen(false)}
            onConfirm={() => { setOpen(false); ask.onConfirm(); }}
          />
        )}
      </AnimatePresence>
    ),
  };
}
