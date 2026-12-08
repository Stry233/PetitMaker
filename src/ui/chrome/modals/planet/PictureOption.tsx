/**
 * A choice between maps as a radio group of pictures (`PictureChoices`): each option the picture over
 * a caption with the radio dot, the label and an optional count badge, in the danger pair where it
 * counts what the choice loses, and an optional note on a line of its own under the caption. The
 * whole option presses as one control; a press on its picture is a pan and chooses through the
 * picture's own tap. Change Planet's start step, the start question and the landmark repair's choice
 * offer their maps this way. Where the body takes one column, two options stand side by side as square
 * pictures with the caption centred under each; on a body narrower than `PAIR_STACKS_BELOW`, a phone
 * held upright, they stand one above the other across it, each picture `STACKED_PREVIEW_HEIGHT` tall.
 */
import { useCallback, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { PAIR_STACKS_BELOW, STACKED_PREVIEW_HEIGHT, useWindowColumns } from '../use-window-columns';
import { stepIn, type CycleStep } from '../../../../core/base/cycle';
import { motion } from 'framer-motion';
import { cssMotion } from '../../../design/motion';
import { cursors, font, radii } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { skin, windowChip } from '../../../design/window-skin';
import { useInteractionProfiles } from '../../../design/input-mode';
import { DANGER_INK, MUTED } from '../../../design/tokens';

const optionStyle: CSSProperties = {
  position: 'relative', flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: 10,
  borderRadius: radii.lg, outlineOffset: 2, color: skin.ink, fontFamily: font.family, cursor: cursors.clickable,
  transition: cssMotion('planet.choice.select', ['background-color', 'box-shadow']),
};
/** A picture's stage, the height every option's picture takes. */
export const pictureStage: CSSProperties = { position: 'relative', display: 'flex', height: 330 };
/** The stage where three options stand in a row, each narrower. */
const stageOfThree: CSSProperties = { ...pictureStage, height: 240 };
/** The stage of an option standing across the body above another. */
const stackedStage: CSSProperties = { ...pictureStage, height: STACKED_PREVIEW_HEIGHT };
/** The stage of an option standing beside another in one column: a square as wide as the option. */
const squareStage: CSSProperties = { position: 'relative', display: 'flex', width: '100%', aspectRatio: '1 / 1' };
const captionStyle: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, padding: '12px 8px 4px', cursor: cursors.clickable, ...roleFont('head'),
};
/** The square option's caption: the label centred, wrapping rather than cut, the choice shown by the fill. */
/** An option whose square keeps a fixed side: the picture stands clear of the option's edges and the
 *  caption below it. */
const roomySquare: CSSProperties = { padding: '14px 10px 14px', gap: 4 };
/** The square option's caption: the label and then its count, each on a centred line of its own. */
const squareCaption: CSSProperties = { ...captionStyle, flexDirection: 'column', justifyContent: 'center', textAlign: 'center', padding: '10px 2px 2px', gap: 8 };
/** The note's line starts under the label: the caption's inset, the dot and the gap after it. */
const noteStyle = (loss: boolean): CSSProperties => ({
  padding: '0 8px 2px 38px', ...roleFont('body'), color: loss ? DANGER_INK : MUTED,
});
const dotStyle = (on: boolean): CSSProperties => ({
  flex: 'none', width: 20, height: 20, borderRadius: '50%', background: skin.plate, display: 'grid', placeItems: 'center',
  boxShadow: `inset 0 0 0 2px ${on ? skin.ink : skin.track}`,
  transition: cssMotion('planet.choice.select', ['box-shadow']),
});
const dotFill = (on: boolean): CSSProperties => ({
  width: 10, height: 10, borderRadius: '50%', background: skin.ink, opacity: on ? 1 : 0,
  transition: cssMotion('planet.choice.select', ['opacity']),
});
/** The option's fill is the surface the chip stands on: the chosen yellow and the hover inset both
 *  take the plate chip, the bare plate takes the inset one; a loss keeps its danger pair on either. */
const badgeStyle = (lifted: boolean, loss: boolean): CSSProperties => ({
  ...windowChip(lifted ? 'inset' : 'plate', loss ? 'danger' : 'plain'), flex: 'none', marginInlineStart: 'auto',
  whiteSpace: 'nowrap', pointerEvents: 'none',
  transition: cssMotion('planet.choice.select', ['background-color']),
});
/* The whole option presses as one control; a press on its picture is a pan and does not. */

/** A line of words an option shows; `loss` marks one that counts what the choice leaves behind or takes away. */
interface OptionWords { text: string; loss?: boolean }

function PictureOption({ checked, onSelect, onKeyDown, optionRef, testId, label, badge, note, count, square, stacked, squareSide, initialFocus, children }: {
  checked: boolean;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  optionRef: (el: HTMLDivElement | null) => void;
  testId: string;
  label: string;
  /** A count beside the label. */
  badge: OptionWords | null;
  /** A line under the caption. */
  note: OptionWords | null;
  /** How many options the group holds. */
  count: number;
  /** Standing beside the other option in one column, as a square picture over a centred caption. */
  square: boolean;
  /** Standing across the body above the other option, its picture shorter. */
  stacked: boolean;
  /** The square picture's side in css px where the owner keeps it under the option's width. */
  squareSide: number | undefined;
  /** The chosen option takes the window's first focus (`surface-scope.tsx`'s `data-initial-focus`). */
  initialFocus: boolean;
  children: (onTap: () => void) => React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  const [pressed, setPressed] = useState(false);
  const press = useInteractionProfiles().row;
  const labelId = useId();
  const badgeId = useId();
  const noteId = useId();
  const described = [badge && badgeId, note && noteId].filter(Boolean).join(' ');
  const stageRef = useRef<HTMLDivElement>(null);
  const fill = checked ? skin.active : hover ? skin.inset : 'transparent';
  // The picture answers through its tap, so a press that panned it chooses nothing.
  const click = (e: React.MouseEvent) => { if (!stageRef.current?.contains(e.target as Node)) onSelect(); };
  return (
    <motion.div ref={optionRef} role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} data-testid={testId}
      {...(initialFocus && checked ? { 'data-initial-focus': '' } : {})}
      aria-labelledby={labelId} {...(described ? { 'aria-describedby': described } : {})}
      onClick={click} onKeyDown={onKeyDown}
      onPointerEnter={() => setHover(true)} onPointerLeave={() => { setHover(false); setPressed(false); }}
      onPointerDown={(e: PointerEvent) => { if (!stageRef.current?.contains(e.target as Node)) setPressed(true); }}
      onPointerUp={() => setPressed(false)} onPointerCancel={() => setPressed(false)}
      animate={pressed ? press.whileTap : hover && press.whileHover ? press.whileHover : { scale: 1 }} transition={press.transition}
      style={{ ...optionStyle, ...(square ? (squareSide ? roomySquare : { padding: 8 }) : null), background: fill, boxShadow: checked ? 'none' : `inset 0 0 0 2px ${skin.line}` }}>
      <div ref={stageRef} style={square ? (squareSide ? { ...squareStage, width: squareSide, alignSelf: 'center' } : squareStage) : stacked ? stackedStage : count > 2 ? stageOfThree : pictureStage}>
        {children(onSelect)}
      </div>
      <div style={square ? squareCaption : captionStyle}>
        {!square && <span aria-hidden style={dotStyle(checked)}><span style={dotFill(checked)} /></span>}
        <span id={labelId} style={square ? { minWidth: 0, overflowWrap: 'anywhere' } : { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        {badge && (
          <span id={badgeId} data-testid="planet-dropped" style={square ? { ...badgeStyle(checked || hover, !!badge.loss), marginInlineStart: 0 } : badgeStyle(checked || hover, !!badge.loss)}>{badge.text}</span>
        )}
      </div>
      {note && <div id={noteId} data-testid={note.loss ? 'planet-dropped' : 'picture-note'} style={square ? { ...noteStyle(!!note.loss), padding: '0 2px 2px', textAlign: 'center' } : noteStyle(!!note.loss)}>{note.text}</div>}
    </motion.div>
  );
}

/** One option of a `PictureChoices` group. */
export interface PictureChoice<T extends string> {
  value: T;
  testId: string;
  label: string;
  badge: OptionWords | null;
  /** A line under the caption, where a count would crowd the label: three options in a row. */
  note?: OptionWords | null;
  /** The picture, which chooses this option through `onTap`. */
  picture: (onTap: () => void) => ReactNode;
}

/** The options side by side, stacked where the window body is too narrow for two columns, except that
 *  two options stay side by side as squares until the body is narrower than `PAIR_STACKS_BELOW`, where
 *  they stack across it with shorter pictures. Three squares across a phone fall to about 74 css px,
 *  too small to read a map, so three stack. Arrow keys move the choice as in any radio group, and the
 *  chosen option is the one tab stop. `columns` is the owner's reading where its footer follows the
 *  same switch; `initialFocus` gives the chosen option the window's first focus; `squareSide` keeps
 *  the squares at that side, leaving their captions room. */
export function PictureChoices<T extends string>({ choices, value, onChange, labelledBy, columns: owned, initialFocus = false, squareSide }: {
  choices: readonly PictureChoice<T>[];
  value: T;
  onChange: (value: T) => void;
  /** The element naming the choice. */
  labelledBy: string;
  columns?: 1 | 2;
  initialFocus?: boolean;
  /** Where two options stand as squares, each picture's side in css px instead of the option's width. */
  squareSide?: number;
}) {
  const [measured, columnsRef] = useWindowColumns();
  const [pairColumns, pairRef] = useWindowColumns(PAIR_STACKS_BELOW);
  const bodyRef = useCallback((el: HTMLDivElement | null) => { columnsRef(el); pairRef(el); }, [columnsRef, pairRef]);
  const columns = owned ?? measured;
  const pair = choices.length === 2;
  const stacked = pair && pairColumns === 1;
  const square = pair && !stacked && columns === 1;
  const refs = useRef(new Map<T, HTMLDivElement>());
  const keys = (at: number) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(choices[at]!.value); return; }
    const step: CycleStep | 0 = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = stepIn(choices.map((c) => c.value), choices[at]!.value, step);
    onChange(next);
    refs.current.get(next)?.focus();
  };
  return (
    <div ref={bodyRef} role="radiogroup" aria-labelledby={labelledBy} data-columns={columns}
      style={{ display: 'flex', gap: square ? 12 : 16, ...(stacked || (columns === 1 && !square) ? { flexDirection: 'column' } : null) }}>
      {choices.map((choice, i) => (
        <PictureOption key={choice.value} checked={choice.value === value} onSelect={() => onChange(choice.value)} onKeyDown={keys(i)}
          optionRef={(el) => { if (el) refs.current.set(choice.value, el); else refs.current.delete(choice.value); }}
          testId={choice.testId} label={choice.label} badge={choice.badge} note={choice.note ?? null} count={choices.length}
          square={square} stacked={stacked} squareSide={squareSide} initialFocus={initialFocus}>
          {choice.picture}
        </PictureOption>
      ))}
    </div>
  );
}
