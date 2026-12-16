/**
 * The details list an explorer shows in place of its grid (the Blueprint library, the object shelf's
 * catalog): the head naming each column, and a row per entry with its picture and what it records,
 * standing on a plate that tints while chosen and lightens while carried, a rule over it and a mark at
 * its start while chosen. The picture is the piece the grid's card travels from and to; the rest of a
 * row has no match in the grid, so it fades where it stands.
 */
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode, Ref } from 'react';
import { motion } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { btnReset, cursors } from '../../../design/styles';
import { ACTIVE, ON_DARK, PLATE_INK, rgbaOf } from '../../../design/tokens';
import { useTransition } from '../../../design/motion/use-motion';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { GridIcon, ListIcon } from '../../../primitives/marks/line-glyphs';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import type { TextRole } from '../../../design/text-weight';
import { BarText } from '../bar-atoms';
import { SEARCH_RIDE, type Pieces } from './unfold-pieces';

/** A row's measures, in css px: the picture's box, at the thumbnails' shape or near it, the row's depth
 *  wide and upright, the gap between its columns and the bar marking a chosen row at its start. */
export const LIST = { thumb: { w: 64, h: 40 }, row: { wide: 56, upright: 60 }, gap: 16, mark: 4 } as const;

/** A row's plate: lightened while it is carried, tinted while it is chosen; and what a hover lays over
 *  it, over a chosen one the tint that makes its chosen hover. */
const LIFTED_PLATE = rgbaOf(ON_DARK, 0.1);
const CHOSEN_PLATE = rgbaOf(ACTIVE, 0.16);
const HOVER_TINT = rgbaOf(ON_DARK, 0.05);
const CHOSEN_HOVER_TINT = rgbaOf(ACTIVE, 0.07);

/** The details' ink: the plate's words, a step down, and the quieter heads. */
export const DETAIL_INK = rgbaOf(ON_DARK, 0.72);
export const QUIET_INK = rgbaOf(ON_DARK, 0.5);

/** A row's padding: room for the chosen mark at its start. */
export const ROW_PADDING = `0 ${LIST.gap}px 0 ${LIST.mark + LIST.gap / 2}px`;

/** The grid and details switch at the head's end, on the cream track with the yellow plate. */
export function ViewSwitch({ view, onChange, height, piece, idPrefix }: {
  view: 'grid' | 'list'; onChange: (view: 'grid' | 'list') => void; height: number; piece: Pieces; idPrefix: string;
}) {
  const t = useT();
  return (
    <span {...piece('view', undefined, SEARCH_RIDE)} style={{ display: 'flex', flex: 'none', pointerEvents: 'auto' }}>
      <SegmentedControl idPrefix={idPrefix} track="plate" value={view} options={['grid', 'list'] as const} onChange={onChange}
        label={(o) => t(o === 'grid' ? 'blueprint.view_grid' : 'blueprint.view_list')} stretch={false} height={height}
        render={(o) => <span style={{ display: 'flex', color: PLATE_INK }}>{o === 'grid' ? <GridIcon size={18} /> : <ListIcon size={18} />}</span>} />
    </span>
  );
}

/** The head row's frame over the wide list, laid out in `columns`. */
export function ListHeadRow({ columns, piece, children }: { columns: string; piece: Record<string, string>; children: ReactNode }) {
  return (
    <div {...piece} style={{ display: 'grid', gridTemplateColumns: columns, columnGap: LIST.gap, alignItems: 'center', padding: ROW_PADDING, minHeight: 30 }}>
      {children}
    </div>
  );
}

/** A column's name in the head, as plain words. */
export function HeadLabel({ label }: { label: string }) {
  return <BarText role="small" color={QUIET_INK} weight={500} align="left">{label}</BarText>;
}

/** One cell's words, cut with an ellipsis where they outgrow it, its full text on the title. */
export function ListCell({ text, role, color, weight, piece }: {
  text: string; role: TextRole; color: string; weight?: number; piece?: Record<string, string>;
}) {
  return (
    <BarText role={role} color={color} weight={weight ?? 500} align="left" style={{ minWidth: 0 }}>
      <span {...piece} title={text} style={{ display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</span>
    </BarText>
  );
}

/** One row of the list: a pressable spanning the list, laid out in `columns` wide or in one line
 *  upright, standing on its plate, rule and chosen mark, each a piece of its own by `id` so they fade
 *  with the row's words. The row's own fill is only a hover's tint, since the row's box moves at once
 *  when the rows change and only pieces travel. `attrs` adds what its owner hears on it (a carry). */
export function ListRowFrame({ id, label, chosen, lifted = false, upright, columns, piece, onPress, buttonRef, attrs, style, children }: {
  id: string; label: string; chosen: boolean; lifted?: boolean; upright: boolean; columns: string; piece: Pieces;
  onPress: (e: ReactMouseEvent) => void; buttonRef?: Ref<HTMLButtonElement>; attrs?: Record<string, unknown>; style?: CSSProperties;
  children: ReactNode;
}) {
  const liftMotion = useTransition('item.carry.lift');
  const row: CSSProperties = {
    // Isolated, so the plate standing behind the row's content stays over what stands behind the row.
    ...btnReset, position: 'relative', isolation: 'isolate', width: '100%', boxSizing: 'border-box', pointerEvents: 'auto', cursor: cursors.clickable,
    minHeight: upright ? LIST.row.upright : LIST.row.wide, padding: ROW_PADDING, textAlign: 'left', ...style,
  };
  return (
    <ActionButton
      ref={buttonRef}
      {...attrs}
      aria-label={label}
      aria-pressed={chosen}
      {...(lifted ? { 'data-lifted': '' } : {})}
      interaction="row"
      fill={rgbaOf(ON_DARK, 0)}
      hoverFill={lifted ? rgbaOf(ON_DARK, 0) : chosen ? CHOSEN_HOVER_TINT : HOVER_TINT}
      onClick={onPress}
      style={upright
        ? { ...row, display: 'flex', alignItems: 'center', gap: LIST.gap * 0.75 }
        : { ...row, display: 'grid', gridTemplateColumns: columns, columnGap: LIST.gap, alignItems: 'center' }}
    >
      <motion.span aria-hidden {...piece(`row:${id}:plate`)} initial={false}
        animate={{ backgroundColor: lifted ? LIFTED_PLATE : chosen ? CHOSEN_PLATE : rgbaOf(ON_DARK, 0) }} transition={liftMotion}
        style={{ position: 'absolute', inset: 0, zIndex: -1, pointerEvents: 'none' }} />
      <span aria-hidden {...piece(`row:${id}:rule`)} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 1, background: rgbaOf(ON_DARK, 0.08), pointerEvents: 'none' }} />
      {chosen ? <span aria-hidden {...piece(`row:${id}:mark`)} style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: LIST.mark, background: ACTIVE }} /> : null}
      {children}
    </ActionButton>
  );
}
