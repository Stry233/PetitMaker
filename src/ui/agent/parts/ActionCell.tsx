import { createContext, useContext, useEffect, useId, type CSSProperties, type ReactNode } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { amplitude, framerMotion } from '../../design/motion';
import { visuallyHidden } from '../../design/styles';
import { DANGER_DEEP, INK, PLATE_INK } from '../../design/tokens';
import { Pill } from '../../primitives/controls/Pill';
import { ScrollArea } from '../../primitives/scroll/ScrollArea';
import { CONTROL_CLEARANCE } from '../../primitives/scroll/use-scroll-row';
import { CELL_PAD, CELL_RADIUS, nest } from '../panel-skin';
import { ACTION_ROW, PrimaryAction, QuietAction } from './actions';
import { useAskFirst, type AskFirst } from './ask-first';
import { Cell, CELL_FILL, type CellTone } from './Cell';
import { text } from './text';

/** The side of a cell's picture: as tall as its title over two lines of detail. */
export const CELL_PICTURE = 56;
/** The side of the mark a cell's leading action wears, in px. */
export const ACTION_ICON = 16;

export interface CellAction {
  label: string;
  /** A glyph or logo ahead of the label. */
  icon?: ReactNode;
  /** A run this action started is in flight. */
  busy?: boolean;
  testId?: string;
  /** The question the action asks before it acts, with what the press costs. */
  ask?: Omit<AskFirst, 'onConfirm'>;
  /** Why the action cannot run now; it stands unavailable and says so. */
  refused?: string;
  act(): void;
}

/** Where a cell says its words aloud as it arrives; the request provides it, so a cell elsewhere says nothing. */
export const CellAnnounce = createContext<((title: string) => void) | null>(null);

/** What a control that runs `action` spreads, and the card its question unrolls in: it asks first where the action carries a question. */
function useCellPress(action: CellAction) {
  const { ask, refused } = action;
  const { control, card } = useAskFirst(action.testId ?? 'cell-action', ask && refused === undefined ? { ...ask, onConfirm: action.act } : undefined);
  // The button holds the card's anchor from its first render: a motion element attaches a ref only as it mounts.
  const press = ask ? control : { ref: control.ref, 'data-testid': action.testId, onClick: action.act };
  return { press: { ...press, unavailable: refused !== undefined, title: refused }, card };
}

/** A cell's way out. */
export function CellQuietAction({ action, on = 'cell', even = false }: { action: CellAction; on?: 'plate' | 'cell'; even?: boolean }) {
  const { press, card } = useCellPress(action);
  return (
    <>
      <QuietAction row="cell" on={on} even={even} icon={action.icon} {...press}>{action.label}</QuietAction>
      {card}
    </>
  );
}

/** A quieter choice under a row of actions, centred, on the cream `on` names. */
function CellPillAction({ action, on }: { action: CellAction; on: 'plate' | 'inset' }) {
  const { press, card } = useCellPress(action);
  return (
    <div style={{ flex: 'none', marginTop: 8, display: 'flex', justifyContent: 'center' }}>
      <Pill on={on} {...press}>{action.icon}{action.label}</Pill>
      {card}
    </div>
  );
}

/** A box that gives up height before its fixed neighbours do, down to nothing. */
const YIELDS: CSSProperties = { flex: '0 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' };
/** A cell grows into place from its bottom edge, where the field it stands on is. */
const GROWS: CSSProperties = { ...YIELDS, transformOrigin: '50% 100%' };

/** The part of a cell that scrolls where the cell has less room than it needs; its controls keep their focus rings whole. */
function Scrolls({ tone, top = 0, children }: { tone: CellTone; top?: number; children: ReactNode }) {
  const bleed = `calc(0px - ${CONTROL_CLEARANCE})`;
  return (
    <ScrollArea
      gutter="auto"
      keyboard
      surface={CELL_FILL[tone]}
      style={{ flex: '0 1 auto', margin: bleed, marginTop: `calc(${top}px - ${CONTROL_CLEARANCE})` }}
      contentStyle={{ padding: CONTROL_CLEARANCE }}
    >
      {children}
    </ScrollArea>
  );
}

/**
 * A cell that asks something of the user: what it is, one sentence of consequence, the action that
 * answers it and one way out beside that, or two ways out drawn alike in a row beneath it. A question
 * whose answers are its own (options, quick answers) lays them out as `children` in place of a
 * primary, and ends on one quieter choice.
 * The cell is a group named by its title, and says its title and its sentence aloud as it arrives.
 * In less room than it needs its actions stay whole and in view: the answers scroll under the
 * title, or the words do where there are no answers.
 */
export function ActionCell({ tone = 'inset', title, detail, described, count, picture, primary, secondary, tertiary, demoted = false, page, testId, children }: {
  tone?: CellTone;
  title: string;
  detail?: ReactNode;
  /** A sentence the cell is described by and says as it arrives, without showing it. */
  described?: string;
  /** The cell's place among those it turns through, beside its title; what it counts is said elsewhere. */
  count?: string;
  picture?: ReactNode;
  primary?: CellAction;
  secondary?: CellAction;
  tertiary?: CellAction;
  /** Words wait in the field, so Enter belongs to them and the primary steps down. */
  demoted?: boolean;
  /** Names what a cell that turns in place now asks: its words and its answers fade over when this changes. */
  page?: string;
  testId?: string;
  children?: ReactNode;
}) {
  const danger = tone === 'danger';
  const titleId = useId();
  const describedId = useId();
  const announce = useContext(CellAnnounce);
  const said = [title, typeof detail === 'string' ? detail : described].filter(Boolean).join(' ');
  useEffect(() => { announce?.(said); }, [announce, said]);
  const reduced = useReducedMotionConfig() === true;
  // Two ways out are of one standing: they share a row of their own, under the primary.
  const ways = secondary !== undefined && tertiary !== undefined;
  const turned = { initial: reduced || page === undefined ? false : { opacity: 0 }, animate: { opacity: 1 }, transition: framerMotion('panel.repaint', reduced) } as const;
  const words = (
    <motion.div key={page} {...turned} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flex: 'none' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div id={titleId} style={{ ...text.label, lineHeight: 1.4, color: danger ? DANGER_DEEP : INK }}>{title}</div>
        {described !== undefined && <span id={describedId} style={visuallyHidden}>{described}</span>}
        {detail !== undefined && (
          <div style={{ ...text.note, lineHeight: 1.45, marginTop: 3, color: danger ? DANGER_DEEP : PLATE_INK }}>{detail}</div>
        )}
      </div>
      {count !== undefined && (
        // The title's line box, so the smaller figures sit on its baseline.
        <span aria-hidden style={{ ...text.label, lineHeight: 1.4, flex: 'none' }}>
          <span style={{ ...text.note, lineHeight: 'inherit', color: PLATE_INK }}>{count}</span>
        </span>
      )}
      {picture !== undefined && (
        <div style={{ position: 'relative', width: CELL_PICTURE, height: CELL_PICTURE, flex: 'none', overflow: 'hidden', borderRadius: nest(CELL_RADIUS, CELL_PAD) }}>
          {picture}
        </div>
      )}
    </motion.div>
  );
  return (
    <motion.div
      data-testid={testId}
      role="group"
      aria-labelledby={titleId}
      {...(described !== undefined ? { 'aria-describedby': describedId } : {})}
      initial={reduced ? false : { scale: 1 - amplitude('panel.request.enter'), opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={framerMotion('panel.request.enter', reduced)}
      style={GROWS}
    >
      <Cell tone={tone} style={YIELDS}>
        {children === undefined ? <Scrolls tone={tone}>{words}</Scrolls> : (
          <>
            {words}
            <Scrolls tone={tone} top={CELL_PAD}><motion.div key={page} {...turned}>{children}</motion.div></Scrolls>
          </>
        )}
        {(primary || (secondary && !ways)) && (
          <div style={{ ...ACTION_ROW, flex: 'none', marginTop: CELL_PAD }}>
            {primary && (demoted
              ? <QuietAction on="cell" icon={primary.icon} data-testid={primary.testId} onClick={primary.act} lead>{primary.label}</QuietAction>
              : (
                <PrimaryAction
                  row="cell" icon={primary.icon} busy={primary.busy ?? false} data-testid={primary.testId} onClick={primary.act}
                  unavailable={primary.refused !== undefined} title={primary.refused}
                >
                  {primary.label}
                </PrimaryAction>
              ))}
            {secondary && !ways && <CellQuietAction action={secondary} />}
          </div>
        )}
        {ways && (
          <div style={{ ...ACTION_ROW, flex: 'none', marginTop: primary ? ACTION_ROW.gap : CELL_PAD }}>
            <CellQuietAction action={secondary} even />
            <CellQuietAction action={tertiary} even />
          </div>
        )}
        {tertiary && !ways && <CellPillAction action={tertiary} on="inset" />}
      </Cell>
    </motion.div>
  );
}
