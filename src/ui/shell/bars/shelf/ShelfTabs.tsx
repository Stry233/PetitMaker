/**
 * The bottom shelves' one-line scrolling tab row: the active, focused or externally chosen tab is revealed,
 * the wheel behaves as the item row's, and `active` may be null during a search.
 */
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { CONTROL_CLEARANCE, useScrollRow } from '../../../primitives/scroll/use-scroll-row';
import { btnReset, cursors, radii } from '../../../design/styles';
import { ACTIVE, rgbaOf } from '../../../design/tokens';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import type { HelpPageId } from '../../../../editor/help/page-schema';
import { SHELF_TABS } from '../../units';
import { BarText } from '../bar-atoms';
import { TouchReach } from '../../../primitives/controls/TouchReach';
import { reveal } from './row-scroll';
import { SCROLL_FADE } from '../../../primitives/scroll/scroll-fade';
import { useFrameZoom } from '../../use-frame-zoom';
import type { FrameLayout } from '../../frame-plan';

/** The row's own box, which the shelf places a sibling (a search field, a row of actions) into. */
export const TAB_ROW: CSSProperties = {
  display: 'flex', alignItems: 'flex-end', flexWrap: 'wrap', gap: SHELF_TABS.gap,
};

/** How far a tab reaches under its name: the gap and the mark, drawn on every tab. A control set
 *  beside a row of tabs centres on the names by standing this half higher than the row's centre. */
export const TAB_MARK_DEPTH = SHELF_TABS.underlineGap + SHELF_TABS.underline;

/** How far right of a wide shelf's left padding (`SHELF_TABS.left`) its row of names starts: clear of
 *  the character's seat where the plan says she reaches down to it. */
export function namesIndent(bar: FrameLayout['bar']): number {
  return bar.tabsLeft === undefined ? 0 : bar.tabsLeft - SHELF_TABS.left;
}

/** How far the fade reaches into the last whole name instead, in css px: about one glyph of a shelf
 *  label, which is enough to see dissolve. */
const BITE = 26;

/**
 * How wide the fade at one end must be to land on a name: a fade in the gutter between names shows
 * nothing, so it stretches back to bite part of the last whole name. A name sliced at a hard edge
 * (on the object shelf, where the search field begins) reads as a drawing error, so a cut name takes
 * the scrollers' own fade.
 */
function fadeAt(row: HTMLElement, edge: number, atEnd: boolean): number {
  const tabs = [...row.children] as HTMLElement[];
  if (tabs.some((el) => el.offsetLeft < edge && el.offsetLeft + el.offsetWidth > edge)) return SCROLL_FADE;
  const near = atEnd
    ? tabs.filter((el) => el.offsetLeft + el.offsetWidth <= edge).pop()
    : tabs.find((el) => el.offsetLeft >= edge);
  if (!near) return SCROLL_FADE;
  // A tab's box carries `padX` either side of its word, so the ink stops short of both its edges.
  const ink = Math.max(0, near.offsetWidth - 2 * SHELF_TABS.padX);
  const bare = atEnd
    ? edge - (near.offsetLeft + near.offsetWidth - SHELF_TABS.padX)
    : near.offsetLeft + SHELF_TABS.padX - edge;
  return Math.max(SCROLL_FADE, bare + Math.min(BITE, ink * 0.4));
}

/** The fill of a tab, or a list entry, that something carried over it would be dropped into. */
export const DROP_TARGET_FILL = rgbaOf(ACTIVE, 0.45);

interface ShelfTabEntry<T extends string> {
  id: T;
  label: string;
  /** Which Help Center page this tab's own kind answers with, where it differs from the shelf's
   *  own page (the generator's kinds each open a different tool). */
  helpTarget?: HelpPageId;
  /** What the tab wears as a piece of a re-arrangement inside its surface (`primitives/morph:morphScope`). */
  piece?: Record<string, string>;
  /** What its name alone wears as such a piece, where the name travels apart from the tab, and its
   *  chosen mark while it is chosen. */
  labelPiece?: Record<string, string>;
  markPiece?: Record<string, string>;
  /** Attributes naming what the tab stands for to a carry that hit tests it, and handlers of its own
   *  presses beyond the select (a folder's menu). */
  attrs?: Record<string, unknown>;
  /** Whether something carried is over the tab, which a release drops into it. */
  target?: boolean;
}

function ShelfTabButton({ label, active, onSelect, helpTarget, piece, labelPiece, markPiece, attrs, target }: {
  label: string;
  active: boolean;
  onSelect: () => void;
  helpTarget?: HelpPageId;
  piece?: Record<string, string>;
  labelPiece?: Record<string, string>;
  markPiece?: Record<string, string>;
  attrs?: Record<string, unknown>;
  target?: boolean;
}) {
  const zoom = useFrameZoom();
  return (
    <ActionButton
      interaction="tile"
      {...(helpTarget ? helpTargetAttr(helpTarget) : {})}
      {...piece}
      {...attrs}
      role="tab"
      aria-selected={active}
      onClick={onSelect}
      onFocus={(e) => reveal(e.currentTarget)}
      style={{
        ...btnReset, position: 'relative', flex: 'none', pointerEvents: 'auto',
        ...(target ? { background: DROP_TARGET_FILL, borderRadius: radii.sm } : null),
        cursor: cursors.clickable, padding: `0 ${SHELF_TABS.padX}px`,
        display: 'flex', flexDirection: 'column', alignItems: 'stretch',
        gap: SHELF_TABS.underlineGap,
      }}
    >
      {/* Drawn on the unchosen tabs too, transparent: a mark that appeared on selection would nudge
          the whole row down as the visitor moved between names. It comes first, drawn under the name,
          so a morph carrying both draws the name over the mark as they travel. */}
      <span
        data-testid="shell-shelf-tab-mark"
        {...(active ? markPiece : undefined)}
        style={{
          order: 1, height: SHELF_TABS.underline, borderRadius: SHELF_TABS.underline,
          background: active ? ACTIVE : 'transparent',
        }}
      />
      {/* On the map, not on the plate: the band starts below this row. */}
      <BarText role="title" onMap>
        <span {...labelPiece}>{label}</span>
      </BarText>
      <TouchReach zoom={zoom} />
    </ActionButton>
  );
}

export function ShelfTabs<T extends string>({ label, tabs, active, onSelect }: {
  label: string;
  tabs: readonly ShelfTabEntry<T>[];
  active: T | null;
  onSelect: (id: T) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const zoom = useFrameZoom();
  // The row re-measures on every render, so new labels in the same row box reach its fade.
  const fade = useScrollRow(rowRef, { zoom, bleed: CONTROL_CLEARANCE, pointerEvents: 'auto', fade: { fadeAt } });

  // The chosen tab is read from the row, not a ref: a persistent motion button's forwarded ref is never re-invoked.
  useLayoutEffect(() => {
    reveal(rowRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'));
  }, [active]);

  return (
    <div
      ref={rowRef}
      role="tablist"
      aria-label={label}
      className="pw-noscroll"
      style={{
        // Positioned, so a name's `offsetLeft` is measured from the row's own box and the fade can
        // be told where the words are; static, it would report against the shelf's row instead.
        position: 'relative',
        // Solid, gaps between names included: the shelf's root is pointer-transparent, so without
        // this a wheel between two names falls through to the map instead of gliding the row.
        pointerEvents: 'auto',
        display: 'flex', alignItems: 'flex-end', flexWrap: 'nowrap', gap: SHELF_TABS.gap,
        // Shrinkable to nothing, so the row gives way to whatever stands beside it rather than
        // pushing it: the search field keeps its place and the names take the shortfall.
        flex: '0 1 auto', minWidth: 0,
        ...fade,
      }}
    >
      {tabs.map((tab) => (
        <ShelfTabButton
          key={tab.id}
          label={tab.label}
          active={tab.id === active}
          onSelect={() => onSelect(tab.id)}
          {...(tab.helpTarget ? { helpTarget: tab.helpTarget } : {})}
          {...(tab.piece ? { piece: tab.piece } : {})}
          {...(tab.labelPiece ? { labelPiece: tab.labelPiece } : {})}
          {...(tab.markPiece ? { markPiece: tab.markPiece } : {})}
          {...(tab.attrs ? { attrs: tab.attrs } : {})}
          {...(tab.target ? { target: true } : {})}
        />
      ))}
    </div>
  );
}
