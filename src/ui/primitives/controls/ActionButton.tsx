import { forwardRef, useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { LoadingDots } from '../marks/LoadingDots';
import { ReadingRing } from '../marks/ProgressRing';
import { motion, press, type HTMLMotionProps, type TargetAndTransition, type Transition, type Variant } from 'framer-motion';
import { cursors, UNAVAILABLE, type InteractionProfile } from '../../design/styles';
import { useHover, useInteractionProfiles, useTouchMode } from '../../design/input-mode';
import { TouchReach } from './TouchReach';
import { useInWindow } from '../window/window-parts';
import { skin, windowFooterGhost, windowFooterPrimary, windowFooterTertiary, windowPrimary } from '../../design/window-skin';
import { hoverFillMotion, reportStyleFill } from './hover-fill';

const appearances = { plain: {}, primary: windowFooterPrimary, secondary: windowFooterGhost, tertiary: windowFooterTertiary, centered: windowPrimary };
/** The hover fill an appearance brings, where a caller names none: the tertiary's clear face tints to the inset. */
const appearanceHover: Partial<Record<keyof typeof appearances, string>> = { tertiary: skin.inset };

/** The variant labels a grouped `ActionButton` or a `PressGroup` runs: at rest, under a hover (PC mode
 *  only) and while pressed. A descendant declaring `variants` of these names answers the same hover and
 *  press, on the profile's transition unless it states its own. */
export type PressVariants = { rest?: Variant; hover?: Variant; press?: Variant };

export interface ActionButtonProps extends Omit<HTMLMotionProps<'button'>, 'whileHover' | 'whileTap'> {
  appearance?: keyof typeof appearances;
  interaction?: InteractionProfile;
  /** A run in flight: the label gives way to the loading dots in the same box, the button keeps its
   *  colour and focus, wears the busy cursor and refuses presses until the run ends. */
  busy?: boolean;
  /** While `busy`, how far the run stands, 0 to 1, read at each frame from `performance.now()`: the
   *  dots give way to a ring filling to it. */
  progress?: (now: number) => number;
  /** Refuses its action but stays focusable and named (`aria-disabled`), for a control whose press would only say why. */
  unavailable?: boolean;
  /** Where the dimming is drawn: on the button, or by the caller on a part of its drawing. */
  dim?: 'self' | 'caller';
  /** What a hover tints the fill to, by default the appearance's own (`appearanceHover`). The resting fill then comes from `fill` or the appearance (`hover-fill.ts`);
   *  one in `style` is still drawn, and development builds report it. */
  hoverFill?: string;
  /** The resting fill a hover returns to, written as Framer's `animate` (replacing any passed). */
  fill?: string;
  /** How `fill` changes: a registry motion through `useTransition`. */
  fillTransition?: Transition;
  /** Descendants join the button's hover and press: the profile runs as the `PressVariants` labels,
   *  which a descendant's `variants` answer. */
  group?: boolean;
  /** A part inside the button whose presses are its own, such as a picture that pans: a press starting
   *  there leaves the button unpressed, and its click still reaches `onClick`, which tells them apart. */
  pressApart?: RefObject<HTMLElement | null>;
}

/** Layout and action order belong to the surface; input feedback and unavailable states belong here. */
export const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(function ActionButton({
  appearance = 'plain', interaction = 'action', busy = false, progress, disabled = false, unavailable: refusing, dim = 'self',
  hoverFill, fill, fillTransition, group = false, pressApart, style, onClick, children, ...props
}, ref) {
  hoverFill ??= appearanceHover[appearance];
  const refused = !busy && (disabled || !!refusing);
  const unavailable = busy || refused;
  const profile = useInteractionProfiles()[interaction];
  // Once a hover has tinted the fill, Framer owns it for the button's life, so the latch never lets go.
  const [tinted, setTinted] = useState(hoverFill !== undefined);
  if (hoverFill !== undefined && !tinted) setTinted(true);
  const own = style as CSSProperties | undefined;
  if (hoverFill !== undefined && fill === undefined) reportStyleFill(own, String((props as Record<string, unknown>)['data-testid'] ?? props['aria-label'] ?? 'ActionButton'));
  // A window's controls answer a fingertip in touch mode however small the window draws them (UI-34).
  const inWindow = useInWindow();
  const reach = useTouchMode() && inWindow;
  const state: CSSProperties = busy ? { position: 'relative', cursor: cursors.busy }
    : refused ? { ...(dim === 'self' ? { opacity: UNAVAILABLE } : {}), cursor: cursors.blocked } : {};
  const drawn: CSSProperties = { ...appearances[appearance], ...(reach ? { position: 'relative' } : null), ...state, ...own };
  const owned = fill !== undefined || tinted;
  const { background, backgroundColor, ...undrawn } = drawn;
  const resting = fill ?? (typeof (backgroundColor ?? background) === 'string' ? String(backgroundColor ?? background) : undefined);
  const filled = owned ? hoverFillMotion({ fill: resting, hoverFill, transition: fillTransition }) : null;
  // A finger never hovers, so touch mode drops the hover fill with the profile's hover growth.
  const hover: TargetAndTransition | undefined = useHover({ ...profile.whileHover, ...filled?.whileHover });
  const tap: TargetAndTransition | undefined = 'whileTap' in profile ? profile.whileTap : undefined;
  usePressApart(pressApart);
  // Grouped, the same targets run as labels, which descendants inherit; the press label stands even
  // where the profile draws no press, so a key's press still presses what the button groups.
  const grouped: HTMLMotionProps<'button'> | null = group ? {
    initial: props.initial ?? false,
    animate: props.animate ?? 'rest',
    variants: { rest: filled?.animate ?? {}, hover: hover ?? {}, press: tap ?? {} } satisfies PressVariants,
  } : null;
  return <motion.button {...profile} {...props} {...(filled ? { initial: filled.initial, animate: filled.animate } : {})} {...grouped} ref={ref} type={props.type ?? 'button'}
    disabled={!busy && disabled} aria-busy={busy || props['aria-busy']}
    aria-disabled={busy || (refusing ?? props['aria-disabled'])}
    whileHover={unavailable || !hover ? undefined : group ? 'hover' : hover}
    whileTap={unavailable ? undefined : group ? 'press' : tap}
    onClick={unavailable ? undefined : onClick}
    style={owned ? undrawn : drawn}>
    {/* The label stands in one span busy or not, so turning busy never removes a text node, which a
        page translator may have replaced; hidden, it keeps the button's size while it waits. */}
    <span style={{ display: 'contents', ...(busy ? { visibility: 'hidden' } : null) }}>{children as ReactNode}</span>
    {busy && (
      <span aria-hidden style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {progress
          ? <ReadingRing read={progress} size={BUSY_RING_PX} color="currentColor" trackColor="color-mix(in srgb, currentColor 30%, transparent)" />
          : <LoadingDots color="currentColor" />}
      </span>
    )}
    {reach && <TouchReach />}
  </motion.button>;
});

/** Keeps presses that start on `part` from pressing the motion ancestors around it, by Framer's own
 *  claim (`propagate={{ tap: false }}`): the part's press takes the event first, and the event still
 *  reaches every listener. */
function usePressApart(part: RefObject<HTMLElement | null> | undefined): void {
  useEffect(() => {
    const el = part?.current;
    if (!el) return undefined;
    const focusable = el.hasAttribute('tabindex');
    const release = press(el, () => undefined, { stopPropagation: true });
    // `press` makes its element a tab stop, which a part of a button must not be.
    if (!focusable) el.removeAttribute('tabindex');
    return release;
  }, [part]);
}

/** The hover and press of a card whose face holds more than one control, since a button holds no
 *  button: the group runs the profile's `PressVariants` for everything inside it, growing under a hover
 *  and pressing with a press that starts on any control in it. A control whose press is its own passes
 *  Framer's `propagate={{ tap: false }}`; the card's own button joins with `group` and the profile
 *  `still`, so a key's press on it presses the group. */
export const PressGroup = forwardRef<HTMLDivElement, Omit<HTMLMotionProps<'div'>, 'whileHover' | 'whileTap' | 'variants'> & {
  interaction?: InteractionProfile;
}>(function PressGroup({ interaction = 'action', ...props }, ref) {
  const profile = useInteractionProfiles()[interaction];
  const hover = useHover('hover' as const);
  const variants: PressVariants = { rest: {}, hover: profile.whileHover ?? {}, press: 'whileTap' in profile ? profile.whileTap : {} };
  // Framer makes an element with a press a tab stop; the group's controls are the stops, so it takes none.
  return <motion.div ref={ref} tabIndex={-1} transition={profile.transition} {...props} initial={false} animate="rest"
    variants={variants} whileHover={hover} whileTap="press" />;
});

/** A busy button's ring, about a line of its label across, in its label's colour. */
const BUSY_RING_PX = 18;

