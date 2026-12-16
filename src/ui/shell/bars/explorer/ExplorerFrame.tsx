/**
 * The parts a wide shelf's explorer stands in (the Blueprint library, the object shelf's catalog): the
 * band-wide frame with its list of entries down the left, a rule, and beside them the head row (the
 * open entry's title and count, then the head's one family of round controls ending in the fold
 * button) over the view; and the unfold square the folded strip wears at its row's end.
 */
import { Children, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { useT } from '../../../../i18n/context';
import { TOUCH_TARGET, usePx } from '../../../design/scale';
import { btnReset, cursors, interactionProfilesFor, radii, SPACE } from '../../../design/styles';
import { ACTIVE, ON_DARK, PLATE_INK, rgbaOf } from '../../../design/tokens';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { FitIcon, ShrinkIcon } from '../../../primitives/marks/line-glyphs';
import { useNameReveal } from '../../../primitives/callout/use-name-reveal';
import { CONTROL_CLEARANCE, scrollBleed } from '../../../primitives/scroll/use-scroll-row';
import { BarText } from '../bar-atoms';
import { ShelfAction } from '../shelf/strip-controls';
import { BATCH } from '../shelf/shelf-card';
import { RoundPlateButton } from '../shelf/RoundPlateButton';
import { ScrollerWithBar, useShelfScrollbar } from '../shelf/ShelfScrollbar';
import { DROP_TARGET_FILL } from '../shelf/ShelfTabs';
import { hoverBleed } from '../toolbar/swatch-strip';
import { ICON_SHARE } from '../shelf/ShelfSearchPill';
import type { Pieces } from './unfold-pieces';
import { SQUARE_RIDE } from './unfold-pieces';

/** The wide explorer's measures, in css px: its inset from the band's edges, the entry list's width
 *  and an entry's depth, the gap between its regions and between cards, and the head row's depth. */
export const EXPLORER = { inset: SPACE[12], top: SPACE[13], nav: 228, entry: 46, gap: SPACE[11], card: SPACE[8], head: 46 } as const;

/** How a hovered action grows, which a list leaves room past its entries for. */
const ENTRY_GROWS = interactionProfilesFor('pc').action.whileHover.scale;

/** The room the entry list leaves past its entries, so a hovered entry stands whole. */
const ENTRY_BLEED = scrollBleed({
  top: hoverBleed(EXPLORER.entry / 2, 0, ENTRY_GROWS), bottom: hoverBleed(EXPLORER.entry / 2, 0, ENTRY_GROWS),
  left: hoverBleed(EXPLORER.nav / 2, 0, ENTRY_GROWS), right: hoverBleed(EXPLORER.nav / 2, 0, ENTRY_GROWS),
});

/** The head family's control side and the air between its controls, in css px, for a head whose
 *  controls stand `base` px tall with a mouse: in touch mode the fingertip the touch bars' round buttons
 *  stand at, the air grown in the same proportion. */
export function headFamily(base: number, touch: boolean): { size: number; gap: number } {
  const size = touch ? Math.max(base, TOUCH_TARGET) : base;
  return { size, gap: Math.round((SPACE[6] * size) / base) };
}

/** The glyph side the list's entries draw, in css px. */
export const ENTRY_GLYPH = 20;

/** One entry of the list down the explorer's left: its glyph where it has one, its name and, where it
 *  counts something, how many it holds. `attrs` adds what its owner hears on it (a drop target, a
 *  menu); `target` while a carried card is over it. With `labelPiece` its name alone is a piece of the
 *  shelf's unfolding, hugging the word, and with `markPiece` the chosen entry's plate is one too,
 *  drawn under its glyph, name and count, so the name and the chosen mark travel as the strip's tab and mark do; then
 *  `glyphPiece` and `countPiece` mark its glyph and count, which only the list shows. */
export function ExplorerEntry({ label, icon, count, active, onPress, piece, role, attrs, target, labelPiece, markPiece, glyphPiece, countPiece }: {
  label: string; icon?: ReactNode; count?: number; active?: boolean; onPress: () => void; piece: Record<string, string>;
  role?: 'tab'; attrs?: Record<string, unknown>; target?: boolean;
  labelPiece?: Record<string, string>; markPiece?: Record<string, string>; glyphPiece?: Record<string, string>; countPiece?: Record<string, string>;
}) {
  const ink = active ? PLATE_INK : role ? rgbaOf(ON_DARK, 0.88) : rgbaOf(ON_DARK, 0.6);
  const plate = active && !!markPiece;
  const rest = active && !plate ? ACTIVE : target ? DROP_TARGET_FILL : rgbaOf(ON_DARK, 0);
  return (
    <ActionButton
      {...piece}
      {...attrs}
      interaction="action"
      {...(role ? { role, 'aria-selected': !!active } : {})}
      aria-label={label}
      fill={rest}
      hoverFill={active ? ACTIVE : target ? rest : rgbaOf(ON_DARK, 0.08)}
      onClick={onPress}
      style={{
        ...btnReset, position: 'relative', boxSizing: 'border-box', width: '100%', height: EXPLORER.entry, flex: 'none', pointerEvents: 'auto',
        cursor: cursors.clickable, borderRadius: radii.md, padding: `0 ${SPACE[8]}px`,
        display: 'flex', alignItems: 'center', gap: SPACE[6], color: ink,
      }}
    >
      {plate ? <span aria-hidden {...markPiece} style={{ position: 'absolute', inset: 0, borderRadius: radii.md, background: ACTIVE, pointerEvents: 'none' }} /> : null}
      {icon ? <span aria-hidden {...glyphPiece} style={{ display: 'flex', flex: 'none', position: 'relative' }}>{icon}</span> : null}
      <BarText role="head" color={ink} align="left" style={{ minWidth: 0, flex: '1 1 auto', position: 'relative' }}>
        <span {...labelPiece} style={{ display: labelPiece ? 'inline-block' : 'block', maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      </BarText>
      {count === undefined ? null : (
        <span {...countPiece} style={{ display: 'flex', flex: 'none', position: 'relative' }}>
          <BarText role="small" weight={500} color={active ? rgbaOf(PLATE_INK, 0.6) : rgbaOf(ON_DARK, 0.45)}>{String(count)}</BarText>
        </span>
      )}
    </ActionButton>
  );
}

/** The list down the explorer's left from the band's top: its entries as tabs named `label`, which
 *  scroll with a bar beside them while they outgrow the column, the bar wearing `barPiece`, and
 *  `after` them what stands under the list, at the column's foot once the list fills it. */
export function ExplorerNav({ label, listAttrs, barPiece, children, after }: {
  label: string; listAttrs?: Record<string, string>; barPiece?: Record<string, string>; children: ReactNode; after?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = useShelfScrollbar(ref, { id: useId(), axis: 'y', content: [Children.count(children)], reset: '' });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: SPACE[3], width: EXPLORER.nav, flex: 'none', minHeight: 0 }}>
      <ScrollerWithBar bar={scroll.bar} label={label} flex="0 1 auto" hideStill {...(barPiece ? { piece: barPiece } : {})}>
        <div ref={ref} {...scroll.row} role="tablist" aria-orientation="vertical" aria-label={label} className="pw-noscroll" {...listAttrs}
          style={{ display: 'flex', flexDirection: 'column', gap: SPACE[3], overflowY: 'auto', minHeight: 0, minWidth: 0, flex: '1 1 auto', pointerEvents: 'auto', ...ENTRY_BLEED }}>
          {children}
        </div>
      </ScrollerWithBar>
      {after}
    </div>
  );
}

/**
 * The explorer standing on the unfolded band, `height` css px tall: `nav` down the left, the rule
 * beside it, and the head row of `title` with its `count` line and `controls` over the `view`. `attrs`
 * marks its root (its piece of the chrome's morph, what its owner finds it by).
 */
export function ExplorerFrame({ height, piece, attrs, nav, title, count, gap, controls, view }: {
  height: number; piece: Pieces; attrs?: Record<string, string>; nav: ReactNode;
  title: string; count: string; gap: number; controls: ReactNode; view: ReactNode;
}) {
  return (
    <div
      {...attrs}
      style={{
        position: 'relative', width: '100%', height, boxSizing: 'border-box', pointerEvents: 'none',
        padding: `${EXPLORER.top}px ${EXPLORER.inset}px ${EXPLORER.inset}px`, display: 'flex', alignItems: 'stretch', gap: EXPLORER.gap,
      }}
    >
      {nav}
      {/* The strip has no rule beside its names, so this one fades where it stands. */}
      <span aria-hidden {...piece('folders-rule')} style={{ width: 1, flex: 'none', background: rgbaOf(ON_DARK, 0.1) }} />
      <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: SPACE[8] }}>
        <div style={{ display: 'flex', alignItems: 'center', gap, height: EXPLORER.head, flex: 'none', minWidth: 0 }}>
          <span {...piece('title')} style={{ display: 'flex', alignItems: 'baseline', gap: SPACE[6], minWidth: 0, flex: '0 1 auto' }}>
            <BarText role="title" color={ON_DARK} align="left" style={{ minWidth: 0 }}>
              <span style={{ display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
            </BarText>
            <BarText role="small" weight={500} color={rgbaOf(ON_DARK, 0.5)}>{count}</BarText>
          </span>
          <span style={{ flex: '1 1 0', minWidth: SPACE[8] }} />
          {controls}
        </div>
        {view}
      </div>
    </div>
  );
}

/** The fold control at the explorer head's end: a round button as its neighbours are, named Expand and
 *  pressed, riding the band's corner the unfold square rode (`SQUARE_RIDE`). */
export function FoldButton({ size, onFold, piece, testId }: { size: number; onFold: () => void; piece: Record<string, string>; testId: string }) {
  const t = useT();
  const label = t('blueprint.unfold');
  const name = useNameReveal(label, 'below');
  return (
    <RoundPlateButton {...name.bind} {...piece} size={size} aria-label={label} aria-pressed data-testid={testId}
      onClick={onFold} style={{ alignItems: 'center', justifyContent: 'center' }}>
      <ShrinkIcon size={Math.round(size * ICON_SHARE)} />
      {name.bubble}
    </RoundPlateButton>
  );
}

/** The glyph side the unfold square draws, in css px. */
const SQUARE_GLYPH = BATCH.glyph;

/** The unfold square's box past a row of cards `cardH` css px tall: as Generate's squares, narrowed to a
 *  rail button and half the row's height where the row would leave room for fewer than three cards. */
export function unfoldSquareBox(cardH: number, narrow: boolean, railButton: number, pairGap: number): { w: number; h: number } {
  return narrow ? { w: railButton, h: (cardH - pairGap) / 2 } : { w: cardH * BATCH.wide, h: cardH };
}

/** The square at the end of a folded strip's row that unfolds it: named Expand, it rides the band's top
 *  right corner (`SQUARE_RIDE`) into the explorer's fold button. */
export function UnfoldSquare({ width, height, onUnfold, piece, attrs, testId }: {
  width: number; height: number; onUnfold: () => void; piece: Pieces; attrs?: Record<string, string>; testId: string;
}) {
  const t = useT();
  const { px } = usePx();
  return (
    <ShelfAction label={t('blueprint.unfold')} testId={testId} busy={false} pressed={false}
      piece={{ ...piece('unfold', undefined, SQUARE_RIDE), ...attrs }}
      width={width} height={height} radius={px(BATCH.radius)} reach={{}} onPress={onUnfold} at={{ left: 0, top: 0 }}>
      <span aria-hidden style={{ display: 'flex', color: PLATE_INK }}><FitIcon size={SQUARE_GLYPH} /></span>
    </ShelfAction>
  );
}

/** The room the explorer's grid of cards leaves past them: the chosen ring's `ring` css px and, held off
 *  the layout, a hovered card `card` css px wide grown by `grows` with the focus envelope. */
export function gridBleed(card: number, ring: number, grows: number): CSSProperties {
  const grow = `calc(${((grows - 1) / 2) * card}px + ${CONTROL_CLEARANCE})`;
  return { padding: `calc(${ring}px + ${grow})`, margin: `calc(0px - ${grow})` };
}
