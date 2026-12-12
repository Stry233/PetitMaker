/*
 * A helper's mark: the helper's own form in its own colour (`helper-forms.ts`), the one drawing a
 * helper has in its row, on its tag on the map, on the picture of the job's place and in its record.
 * The form plays its working loop while the helper works and its other loop while it thinks; a loop
 * that is left plays its round out first. The still states keep the form and dress it, so a state reads with motion off:
 * waiting dims it, done and failed set a tick or an exclamation in a round bite out of its lower right,
 * stopped dims it behind a small square.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { MASK_CUT, MASK_KEEP } from '../../design/drawing-palette';
import { cssMotion } from '../../design/motion';
import { helperColor, helperForm } from './helper-forms';
import { useLoop } from './use-loop';

export type MarkDress = 'working' | 'thinking' | 'waiting' | 'done' | 'failed' | 'stopped';

type Badge = 'tick' | 'bang' | 'square';
const BADGE: Partial<Record<MarkDress, Badge>> = { done: 'tick', failed: 'bang', stopped: 'square' };
const BADGES: Record<Badge, ReactNode> = {
  tick: <path d="M 14.7 18.5 L 17.1 20.9 L 21.7 15.3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />,
  bang: (
    <>
      <rect x="16.7" y="13.2" width="3" height="6.6" rx="1.5" fill="currentColor" />
      <circle cx="18.2" cy="22" r="1.7" fill="currentColor" />
    </>
  ),
  square: <rect x="14.9" y="14.9" width="6.6" height="6.6" rx="1.9" fill="currentColor" />,
};
/** Where a badge sits, in box units, and the radius of the round bite the mask takes out of the form
 *  around it: a margin shaped to the badge leaves slivers of the form beside it. */
const BADGE_AT = [18.2, 18.2] as const;
const BITE = 6.4;
const BADGE_ORIGIN = `${BADGE_AT[0]}px ${BADGE_AT[1]}px`;
/** The form's opacity in the two still states that dim it. */
const FORM_DIM: Partial<Record<MarkDress, number>> = { waiting: 0.55, stopped: 0.4 };

const FRAME = { display: 'inline-block', flex: 'none', lineHeight: 0, verticalAlign: 'middle' } as const;
const DRAWING = { display: 'block', overflow: 'visible' } as const;

/**
 * The mark of the helper at place `ordinal` among a run's helpers (from 0), `size` CSS px a side.
 * `phase` (seconds) holds its loop back, so helpers side by side do not move in step.
 */
export function HelperMark({ ordinal, state, size = 24, phase = 0 }: { ordinal: number; state: MarkDress; size?: number; phase?: number }) {
  const form = helperForm(ordinal);
  const reduced = useReducedMotionConfig() === true;
  const maskId = `helper-mark-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const svg = useRef<SVGSVGElement>(null);
  const loop = state === 'working' ? form.work : state === 'thinking' ? form.think : undefined;
  const caughtUp = useLoop(svg, loop, phase) === loop;
  // The state the still dress shows: it follows `state` once a loop that was running has played out.
  const [shown, setShown] = useState(state);
  if (caughtUp && shown !== state) setShown(state);
  const badge = BADGE[shown];
  const pop = (on: boolean) => ({ transformOrigin: BADGE_ORIGIN, transform: `scale(${on ? 1 : 0})`, transition: cssMotion('panel.helper.badge', ['transform'], reduced) });
  return (
    <span style={{ ...FRAME, width: size, height: size, color: helperColor(ordinal) }} aria-hidden="true">
      <svg ref={svg} viewBox="0 0 24 24" width={size} height={size} style={DRAWING}>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36">
          <rect x="-6" y="-6" width="36" height="36" fill={MASK_KEEP} />
          <g dangerouslySetInnerHTML={{ __html: form.cut ?? '' }} />
          <circle cx={BADGE_AT[0]} cy={BADGE_AT[1]} r={BITE} fill={MASK_CUT} style={pop(badge !== undefined)} />
        </mask>
        <g
          mask={`url(#${maskId})`}
          style={{ opacity: FORM_DIM[shown] ?? 1, transition: cssMotion('panel.helper.dim', ['opacity'], reduced) }}
          dangerouslySetInnerHTML={{ __html: form.body }}
        />
        {(Object.keys(BADGES) as Badge[]).map((name) => <g key={name} style={pop(badge === name)}>{BADGES[name]}</g>)}
      </svg>
    </span>
  );
}
