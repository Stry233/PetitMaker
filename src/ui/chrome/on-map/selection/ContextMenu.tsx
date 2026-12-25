/*
 * The menu a right-click on the map opens, or a long press in touch mode (`on-map/pointer/HoldRing.tsx` fills by
 * the finger until it does).
 *
 * The store holds which block was clicked and where; the rows it offers for that block and the card
 * they stand on are `mapMenuRows` + `ContextMenuFace` below, so the Help Center's figure of this
 * menu is this menu rather than a drawing of it. Every row is defined once (`MENU_ROWS`): its words,
 * its mark and when it is offered. A hand chooses only which rows it is offered: a finger's menu
 * carries the selection card's actions and the ways to move and multi-select that a mouse has in a
 * drag and a modifier key, and a mouse's the four facings.
 */
import type { ReactElement, ReactNode } from 'react';
import { TOUCH_TARGET } from '../../../design/scale';
import { useChromeLift, type ChromeLift } from '../../../primitives/surface/chrome-layer';
import { AnimatePresence, usePresence } from 'framer-motion';
import { useEditorStore } from '../../../../state/store';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { pressCommand } from '../../../../editor/commands/run';
import { menuTarget } from '../../../../editor/editing/object-menu';
import { MAP_MENU_ENTRY } from '../../../../editor/back/back-out';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import { iconArt } from '../../../../assets/icon-urls';
import type { InputMode } from '../../../../platform/device/input-mode';
import { z } from '../../../design/styles';
import { LINE, PLATE_INK } from '../../../design/tokens';
import { roleFont } from '../../../design/text-weight';
import { MoveIcon, MultiSelectIcon, PasteIcon, PickIcon, RotateIcon, TrashIcon } from '../../../primitives/marks/line-glyphs';
import { cellAtScreen } from '../../../../editor/editing/clipboard';
import { pasteOffered } from '../../../../state/selection/clipboard';
import { Thumb } from '../card-plate';
import { FloatMenu } from '../../../primitives/surface/FloatMenu';
import type { HelpPageId } from '../../../../editor/help/page-schema';
import { ROTATIONS, type Rotation } from '../../../../core/model/types';
import type { I18nKey, Translate } from '../../../../i18n/keys';
import { getActiveView } from '../../../../view/active-view';
import { DirectionArrow } from '../map-direction';
import { facingAngle } from './use-selection-card-place';

/** Hands `children` the chrome lift for as long as it is mounted, so the menu, closed most of the
 *  time, hears no scale or window change while closed. */
function ChromeLifted({ control, touch, children }: { control?: number; touch?: boolean; children: (lift: ChromeLift) => ReactNode }) {
  return <>{children(useChromeLift(control, touch))}</>;
}

/** The map's menu is the floating menu standing on the map: its edge and no shadow, at least this wide. */
const MENU_LEAST_WIDTH = 160;
const MENU_HELP = { page: 'select' satisfies HelpPageId, anchor: 'select-menu' };

type Resolver = Translate;

/** One row of the menu as drawn: the words on it, and how it stands. */
interface ContextMenuRow {
  id: string;
  label: string;
  /** The row's mark. */
  icon: ReactNode;
  /** Removal, in the error ink. */
  danger?: boolean;
  /** The facing the piece already stands at: ticked, and filled the way a chosen row is. */
  current?: boolean;
  /** Nothing left to act on, so the row takes no press (a cell already down to bare ground). */
  inactive?: boolean;
  /** Draws a divider above this row. */
  separated?: boolean;
}

/** What a menu's rows are read from: the hand that opened it, its target and whether a copy waits. */
interface MenuOn {
  hand: InputMode;
  /** The object it was opened on and what that object allows; none on a terrain cell. */
  object?: { rotation: number; rotatable: boolean; pickable: boolean; movable: boolean };
  /** A terrain cell with a layer left to peel. */
  peelable?: boolean;
  /** Something is copied and may be pasted (EDIT-56). */
  paste?: boolean;
  /** The screen angle, clockwise from up, a facing's front stands at; the flat map's without one. */
  angleOf?: (facing: Rotation) => number;
}

/** One row of the map's menu, the same for every hand. */
interface MenuRowDef {
  id: string;
  label: I18nKey;
  mark: (on: MenuOn) => ReactNode;
  /** Rows of one group stand together, and a mouse's menu draws a rule between groups. */
  group: 'facing' | 'act' | 'paste' | 'remove';
  offered: (on: MenuOn) => boolean;
  danger?: boolean;
  current?: (on: MenuOn) => boolean;
  inactive?: (on: MenuOn) => boolean;
}

/** A row's mark, in css px: the line set's own size, which the facing arrows take beside it. */
const MARK = 22;
const byMouse = (on: MenuOn): boolean => on.hand === 'pc';
const byFinger = (on: MenuOn): boolean => on.hand === 'touch';
const flatAngle = (facing: Rotation): number => facingAngle(facing, null, undefined);

/**
 * Every row the map's menu has, in the order it stands. A mouse gets the four facings where the
 * piece turns at all, each marked with the arrow the selection card draws for it; a finger gets the
 * selection card's turn and pick, then move and multi-select. Paste joins both once something is
 * copied (EDIT-56), and removal ends both; Copy is no row, since Pick arms one object again (EDIT-53).
 */
const MENU_ROWS: readonly MenuRowDef[] = [
  ...ROTATIONS.map((angle): MenuRowDef => ({
    id: `rotate_${angle}`, label: `context.rotate_${angle}`, group: 'facing',
    mark: (on) => <DirectionArrow facing={String(angle)} deg={(on.angleOf ?? flatAngle)(angle)} size={MARK} />,
    offered: (on) => byMouse(on) && !!on.object?.rotatable,
    current: (on) => on.object?.rotation === angle,
  })),
  { id: 'rotate', label: 'a11y.rotate', group: 'act', mark: () => <RotateIcon size={MARK} />, offered: (on) => byFinger(on) && !!on.object?.rotatable },
  { id: 'pick', label: 'a11y.pick_material', group: 'act', mark: () => <PickIcon size={MARK} />, offered: (on) => byFinger(on) && !!on.object?.pickable },
  { id: 'move', label: 'menu.move', group: 'act', mark: () => <MoveIcon size={MARK} />, offered: (on) => byFinger(on) && !!on.object?.movable },
  { id: 'multi_select', label: 'shortcut.multi_select', group: 'act', mark: () => <MultiSelectIcon size={MARK} />, offered: (on) => byFinger(on) && !!on.object },
  { id: 'paste', label: 'context.paste', group: 'paste', mark: () => <PasteIcon size={MARK} />, offered: (on) => !!on.paste },
  {
    id: 'delete', label: 'context.delete', group: 'remove', danger: true, mark: () => <TrashIcon size={MARK} />, offered: () => true,
    // Removal peels a terrain cell by one layer, so bare ground has nothing to give.
    inactive: (on) => !on.object && !on.peelable,
  },
];

/** The rows the menu offers `on` what it was opened on, each as its one definition reads. A finger's
 *  rows stand a fingertip apart and take no rule between their groups. */
export function mapMenuRows(t: Resolver, on: MenuOn): ContextMenuRow[] {
  const offered = MENU_ROWS.filter((row) => row.offered(on));
  return offered.map((row, i) => ({
    id: row.id, label: t(row.label), icon: row.mark(on),
    ...(row.danger ? { danger: true } : {}),
    ...(row.current?.(on) ? { current: true } : {}),
    ...(row.inactive?.(on) ? { inactive: true } : {}),
    ...(byMouse(on) && i > 0 && offered[i - 1]!.group !== row.group ? { separated: true } : {}),
  }));
}

/** The head of a finger's menu: the object's picture and name over a rule. Nothing hovers in touch
 *  mode, so a long name wraps in full rather than ending in an ellipsis. */
export function MenuHeader({ item, name }: { item: ReturnType<typeof getCatalogItem>; name: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 0 8px', marginBottom: 4, borderBottom: `1px solid ${LINE}` }}>
      <Thumb art={item?.icon ? iconArt(item.icon) : undefined} {...(item?.color ? { color: item.color } : {})} />
      <span data-testid="context-menu-name" style={{ ...roleFont('head'), color: PLATE_INK, maxWidth: 220, lineHeight: 1.15, overflowWrap: 'break-word' }}>{name}</span>
    </div>
  );
}

/** The menu itself: the floating menu at `anchor`, a point in visual px, drawn at `zoom`, with the
 *  rows the target offers; `header` stands over them and `touch` raises each to a fingertip. Inside
 *  `AnimatePresence` it plays the card's exit before it goes. A Help figure hands no anchor and
 *  pictures it in its flow. */
export function ContextMenuFace({ rows, onPick, anchor, zoom = 1, onDismiss, header, touch = false, backId }: {
  anchor?: { x: number; y: number };
  /** The back-stack entry of the state the menu shows, whose place it takes (`useSurfaceScope`). */
  backId?: string;
  zoom?: number;
  onDismiss?: () => void;
  rows: readonly ContextMenuRow[];
  onPick: (id: string) => void;
  header?: ReactNode;
  touch?: boolean;
}) {
  const [present, safeToRemove] = usePresence();
  const current = rows.find((row) => row.current)?.id;
  return (
    <FloatMenu
      row={null}
      open={present}
      onOpen={() => {}}
      onClose={onDismiss ?? (() => {})}
      onPick={onPick}
      items={rows.map((row) => ({
        id: row.id, label: row.label, icon: row.icon, danger: row.danger, disabled: row.inactive, separated: row.separated,
      }))}
      {...(current ? { activeId: current } : {})}
      header={header}
      touch={touch}
      point={{ ...(anchor ?? { x: 0, y: 0 }), zoom, overlap: touch, minWidth: MENU_LEAST_WIDTH, onMap: true }}
      helpTarget={MENU_HELP}
      layer={z.contextMenu}
      {...(backId ? { backId } : {})}
      {...(safeToRemove ? { onExitComplete: safeToRemove } : {})}
    />
  );
}

export function ContextMenu() {
  const t = useT();
  const menu = useEditorStore((s) => s.contextMenu);
  // The rows and their size follow the press that opened the menu, whatever the input mode becomes
  // while it stands; a finger's rows reach a fingertip.
  const hand: InputMode = menu?.mode ?? 'pc';
  const touch = hand === 'touch';
  const gridState = useEditorStore((s) => s.gridState);
  const executor = useEditorStore((s) => s.commandExecutor);
  const planetSession = useEditorStore((s) => s.planetSession);
  const canPaste = useEditorStore(pasteOffered);
  const locale = useLocale();

  const close = () => useEditorStore.getState().setContextMenu(null);
  /** One copy with its top-left on the cell the menu was opened at (EDIT-56). */
  const pasteHere = () => {
    const cell = menu ? cellAtScreen(menu.x, menu.y) : null;
    if (cell) pressCommand('selection.paste', { x: cell.x, y: cell.y });
    close();
  };

  // Build the menu content (or null) so AnimatePresence can play a close-exit.
  let content: ReactElement | null = null;
  const target = menu && executor ? menuTarget(menu.target, { gridState, planetSession }) : null;
  if (menu && target) {
    // menu.x/y are visual px (pointer event); the css coords live under the zoom, so divide it out.
    const anchor = { x: menu.x, y: menu.y };
    if (menu.target.kind === 'terrain') {
      const { x, y } = menu.target;
      const handleTerrainPick = (id: string) => {
        if (id === 'paste') { pasteHere(); return; }
        pressCommand('terrain.peel', { x, y });
        close();
      };
      content = (
        <ChromeLifted key="menu" control={TOUCH_TARGET} touch={touch}>
          {({ zoom: chrome }) => (
            <ContextMenuFace
              rows={mapMenuRows(t, { hand, peelable: target.peelable, paste: canPaste })}
              onPick={handleTerrainPick}
              touch={touch}
              anchor={anchor} zoom={chrome} onDismiss={close} backId={MAP_MENU_ENTRY}
            />
          )}
        </ChromeLifted>
      );
    } else if (target.object) {
      const obj = target.object;
      const item = getCatalogItem(obj.catalogId);
      const handleRotate = (angle: Rotation) => {
        pressCommand('selection.face', { angle: String(angle), object: obj.id });
        // A refused angle leaves the menu open on the object as it was.
        if (useEditorStore.getState().gridState?.objects.get(obj.id)?.rotation === angle) close();
      };
      const name = item ? localizedName(item.name, locale) : obj.catalogId;
      content = (
        <ChromeLifted key="menu" control={TOUCH_TARGET} touch={touch}>{({ zoom: chrome }) => (
        <ContextMenuFace
          rows={mapMenuRows(t, {
            hand, paste: canPaste, angleOf: (facing) => facingAngle(facing, obj, getActiveView()?.projection),
            object: { rotation: obj.rotation, rotatable: target.rotatable, pickable: target.pickable, movable: target.movable },
          })}
          onPick={(id) => {
            // Delete and the finger's turn press the commands that act on the menu's object: each
            // one's key command has another body (whatever stands in front for Delete, the
            // selection's or the armed ghost's turn).
            if (id === 'delete') { pressCommand('selection.delete_selected', { object: obj.id }); close(); return; }
            if (id === 'paste') { pasteHere(); return; }
            // The finger's turn is the selection card's quarter turn, and the menu stays for the next one.
            if (id === 'rotate') { pressCommand('selection.turn', { object: obj.id }); return; }
            if (id === 'pick') { pressCommand('selection.pick', { object: obj.id }); close(); return; }
            if (id === 'move') { pressCommand('selection.latch_move', { object: obj.id }); close(); return; }
            if (id === 'multi_select') { pressCommand('selection.latch_multi', { object: obj.id }); close(); return; }
            handleRotate(Number(id.slice('rotate_'.length)) as Rotation);
          }}
          anchor={anchor} zoom={chrome} onDismiss={close} backId={MAP_MENU_ENTRY}
          touch={touch}
          {...(touch ? { header: <MenuHeader item={item} name={name} /> } : {})}
        />
        )}</ChromeLifted>
      );
    }
  }

  return <AnimatePresence>{content}</AnimatePresence>;
}
