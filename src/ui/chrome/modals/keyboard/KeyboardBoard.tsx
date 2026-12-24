/**
 * The keyboard board: the main block, the navigation cluster and the numeric keypad, each key tinted
 * by its command's category at the engaged modifier layer. It assembles itself just after the card
 * lands (clusters staggered, the main block row by row) and never moves under reduced motion.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { motion, AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import { framerMotion, seconds } from '../../../design/motion';
import { font, radii, cursors } from '../../../design/styles';
import { inkTint } from '../../../design/tokens';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { useWeightVars } from '../../../design/scale';
import { COMMAND_BY_ID } from '../../../../editor/commands/commands';
import { commandOnCombo } from '../../../../state/keymap/resolve';
import type { ToolbarContext } from '../../../../state/keymap/toolbar';
import { BOARD_IN, CLUSTER_IN, ROW_IN, ROW_IN_REDUCED } from './motion';
import { KEY_ROWS, NUMPAD, NUMPAD_COLS, NUMPAD_ROWS_N, NAV, NAV_COLS, NAV_ROWS_N, CATEGORY_COLOR, comboFor, rowsForLayout, type KeyboardLayout, type KeyDef, type Layer } from './layout';
import { useInteractionProfiles } from '../../../design/input-mode';

// Keycap metrics, sized so the labels stay legible after the chrome zoom shrinks the card.
const UNIT = 60;
const GAP = 6;
const KEY_H = 58;
const BOARD_GAP = 24;

/** The board's width and height in CSS px at zoom 1: a flex row renders to units*`UNIT` + (units-1)*`GAP`
 *  whatever the key count, and the widest main row sets the board. */
const clusterW = (units: number): number => units * UNIT + (units - 1) * GAP;
const BOARD_UNITS = Math.max(...KEY_ROWS.map((r) => r.reduce((s, k) => s + (k.w ?? 1), 0)));
const KEYBOARD_W = clusterW(BOARD_UNITS) + BOARD_GAP * 2 + clusterW(NAV_COLS) + clusterW(NUMPAD_COLS);
const NAV_X = clusterW(BOARD_UNITS) + BOARD_GAP;
const NUMPAD_X = NAV_X + clusterW(NAV_COLS) + BOARD_GAP;
const NUMPAD_Y = KEY_H + GAP;
const NAV_TAG = 98;
const NUMPAD_TAG = 99;
export const KEYBOARD_H = KEY_ROWS.length * KEY_H + (KEY_ROWS.length - 1) * GAP;
/** Room above and beside the keys for a key's hover lift and the selection ring, in board px. */
export const BOARD_RING = 6;
/** The board's laid-out width at zoom 1, its ring included. */
export const BOARD_OUTER_W = KEYBOARD_W + 2 * BOARD_RING;

/** A keycap and its slot, in board pixels. Spacers have no visible keycap. */
interface PositionedKey { key: KeyDef; x: number; y: number; slot: string }
interface MovingKey { from?: PositionedKey; to?: PositionedKey }
interface BoardView { layout: KeyboardLayout; layer: Layer; index: Map<string, string>; toolbar: ToolbarContext }
interface KeyTransition { keys: MovingKey[]; before: BoardView; after: BoardView; id: number }

function keyPositions(rows: KeyDef[][]): PositionedKey[] {
  const positions: PositionedKey[] = [];
  rows.forEach((row, ri) => {
    let x = 0;
    row.forEach((key, ki) => {
      if (!key.spacer) positions.push({ key, x, y: ri * (KEY_H + GAP), slot: `${ri}-${ki}` });
      x += (key.w ?? 1) * UNIT + ((key.w ?? 1) - 1) * GAP + GAP;
    });
  });
  return positions;
}

function gridPositions(keys: KeyDef[], tag: number, x: number, y: number): PositionedKey[] {
  return keys.map((key, i) => ({ key, slot: `${tag}-${i}`,
    x: x + (key.col! - 1) * (UNIT + GAP), y: y + (key.row! - 1) * (KEY_H + GAP) }));
}

/** Follow the editable binding, so its tinted keycap travels even when the printed legend stays put. */
function bindingMoves(before: BoardView, after: BoardView): MovingKey[] {
  const positions = [...keyPositions(rowsForLayout(after.layout)),
    ...gridPositions(NAV, NAV_TAG, NAV_X, 0), ...gridPositions(NUMPAD, NUMPAD_TAG, NUMPAD_X, NUMPAD_Y)];
  const primaryKeys = (view: BoardView) => {
    const keys = new Map<string, PositionedKey>();
    for (const position of positions) {
      const combo = comboFor(position.key, view.layer);
      const id = combo && view.index.get(combo);
      if (id && !keys.has(id)) keys.set(id, position);
    }
    return keys;
  };
  const oldKeys = primaryKeys(before);
  const newKeys = primaryKeys(after);
  const changed = new Set<string>();
  for (const [combo, id] of before.index) if (after.index.get(combo) !== id) changed.add(id);
  for (const [combo, id] of after.index) if (before.index.get(combo) !== id) changed.add(id);
  return [...changed].flatMap((id) => {
    const from = oldKeys.get(id);
    const to = newKeys.get(id);
    return from?.slot === to?.slot ? [] : [{ from, to }];
  });
}

/** Match unchanged slots first, then travelling letters, then the same physical key. Remaining
 *  changed legends pair with the nearest free slot, so even punctuation vacated by a letter gets a
 *  complete transition; ISO-only keys enter or leave on their own. */
function layoutMoves(before: PositionedKey[], after: PositionedKey[]): MovingKey[] {
  const oldFree = new Set(before.map((_, i) => i));
  const newFree = new Set(after.map((_, i) => i));
  const moving: MovingKey[] = [];
  const pair = (i: number, j: number, animate: boolean) => {
    oldFree.delete(i); newFree.delete(j);
    if (animate) moving.push({ from: before[i]!, to: after[j]! });
  };
  for (const i of oldFree) {
    const a = before[i]!;
    const j = [...newFree].find((n) => {
      const b = after[n]!;
      return a.key.base === b.key.base && a.key.label === b.key.label && a.x === b.x && a.y === b.y && (a.key.w ?? 1) === (b.key.w ?? 1);
    });
    if (j !== undefined) pair(i, j, false);
  }
  for (const i of oldFree) {
    const a = before[i]!;
    if (!/^[A-Z]$/.test(a.key.label)) continue;
    const j = [...newFree].find((n) => after[n]!.key.label === a.key.label);
    if (j !== undefined) pair(i, j, true);
  }
  for (const i of oldFree) {
    const j = [...newFree].find((n) => after[n]!.key.base === before[i]!.key.base);
    if (j !== undefined) pair(i, j, true);
  }
  for (const i of oldFree) {
    const a = before[i]!;
    const nearest = [...newFree].sort((m, n) => {
      const distance = (b: PositionedKey) => Math.hypot(a.x - b.x, a.y - b.y);
      return distance(after[m]!) - distance(after[n]!);
    })[0];
    if (nearest !== undefined) pair(i, nearest, true);
  }
  for (const i of oldFree) moving.push({ from: before[i]! });
  for (const j of newFree) moving.push({ to: after[j]! });
  return moving;
}


export function KeyboardBoard({ layout, layer, index, toolbar, aliases, selectedId, label, zoom, onPick, onToggleMod }: {
  layout: KeyboardLayout;
  layer: Layer;
  /** The commands bound per combo, and the alias keys that also reach one. */
  index: Map<string, string>;
  toolbar: ToolbarContext;
  aliases: Map<string, string>;
  selectedId: string | null;
  label: (id: string) => string;
  zoom: number;
  onPick: (id: string) => void;
  onToggleMod: (mod: 'ctrl' | 'alt' | 'shift') => void;
}) {
  const reduced = useReducedMotionConfig();
  const previous = useRef<BoardView>({ layout, layer, index, toolbar });
  const nextTransitionId = useRef(0);
  const [keyTransition, setKeyTransition] = useState<KeyTransition | null>(null);
  useLayoutEffect(() => {
    const before = previous.current;
    const after = { layout, layer, index, toolbar };
    previous.current = after;
    const keys = reduced ? [] : before.layout !== layout
      ? layoutMoves(keyPositions(rowsForLayout(before.layout)), keyPositions(rowsForLayout(layout)))
      : before.toolbar === toolbar && before.index !== index ? bindingMoves(before, after) : [];
    if (!keys.length) { setKeyTransition(null); return; }
    setKeyTransition({ keys, before, after, id: ++nextTransitionId.current });
    const delay = seconds('keyboard.layout.change') * 1000 + 80;
    const timer = window.setTimeout(() => setKeyTransition(null), delay);
    return () => window.clearTimeout(timer);
  }, [layout, layer, index, toolbar, reduced]);
  // Destination slots are painted by the moving copies until they settle.
  const movingSlots = new Set(keyTransition?.keys.flatMap(({ to }) => to ? [to.slot] : []));
  const leavingSlots = new Set(keyTransition?.before.layout === layout
    ? keyTransition.keys.flatMap(({ from }) => from ? [from.slot] : []) : []);
  // The board's fitting zoom shrinks its keycap text below the card's, so it resolves its own weights.
  const weights = useWeightVars(zoom);
  const profiles = useInteractionProfiles();
  const rowIn = reduced ? ROW_IN_REDUCED : ROW_IN;
  const pick = onPick;
  const toggleMod = onToggleMod;
  const renderKey = (key: KeyDef, ri: number, ki: number, copy?: BoardView) => {
    // Physical keys keep their React identity when the ISO extra key shifts row indices. Otherwise
    // an unchanged key inherits its neighbour's animated color or mounts with a transparent fill.
    const identity = key.layerOf ? `${key.base}-${ki < 2 ? 'left' : 'right'}` : key.base;
    const w = key.w ?? key.colSpan ?? 1;
    const width = w * UNIT + (w - 1) * GAP;
    if (key.spacer) return <div key={`spacer-${ri}-${ki}`} style={{ width, height: KEY_H, flex: '0 0 auto' }} />;
    const grid = !copy && key.col != null;
    const keyLayer = copy?.layer ?? layer;
    const keyIndex = copy?.index ?? index;
    const combo = comboFor(key, keyLayer);
    const cmdId = combo ? commandOnCombo(combo, keyIndex, aliases) : undefined;
    const cmd = cmdId ? COMMAND_BY_ID.get(cmdId) : undefined;
    // An alias key (arrow→pan, backspace→delete, ctrl+y→redo) shows its command but isn't the
    // command's editable primary binding — mark it with a dashed border.
    const isAlias = !!combo && !!cmd && !keyIndex.has(combo);
    const isSelected = !!cmd && cmd.id === selectedId;
    // A key that represents a modifier layer lights up while that layer is engaged, whether or not it
    // also carries a command: `mod` (Ctrl/Alt, which toggle on click) and `layerOf` (Shift, which
    // holds the constrain binding and stays selectable) both count, in every combination.
    const layerKeyOf = key.mod ?? key.layerOf;
    const modActive = layerKeyOf ? keyLayer[layerKeyOf] : false;
    const interactive = !!key.mod || (!key.fixed);

    const st: CSSProperties = {
      position: 'relative',
      width: grid ? '100%' : width, height: grid ? '100%' : (key.rowSpan ?? 1) * (KEY_H + GAP) - GAP,
      flex: grid ? undefined : '0 0 auto',
      gridColumn: grid ? `${key.col} / span ${key.colSpan ?? 1}` : undefined,
      gridRow: grid ? `${key.row} / span ${key.rowSpan ?? 1}` : undefined,
      borderRadius: radii.md, boxSizing: 'border-box', overflow: 'hidden',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      padding: '2px 4px', textAlign: 'center', userSelect: 'none', fontFamily: font.family,
      cursor: interactive ? cursors.clickable : cursors.default,
      border: isAlias ? `1.5px dashed ${inkTint(0.35)}` : `1.5px solid ${inkTint(0.18)}`,
      // Ink, not the active yellow the rest of the window marks a choice in: two of the ten
      // category tints are that yellow, so a ring in it disappears on exactly the keys a visitor
      // reaches for most (every tool and every brush).
      boxShadow: isSelected ? `0 0 0 3px ${skin.ink}` : undefined,
      zIndex: isSelected ? 2 : undefined,
      // Keep the real key in place for hit-testing and accessibility while its copy travels.
      opacity: !copy && movingSlots.has(`${ri}-${ki}`) ? 0 : undefined,
    };

    // The fill is animated rather than set in `style`, so switching modifier layer eases the tint in
    // place instead of snapping. An engaged modifier layer wins it, so Shift reads the same as
    // Ctrl/Alt; otherwise a fixed key is muted and a bound key takes its category tint.
    const bg = modActive
      ? skin.active
      : key.fixed ? inkTint(0.07)
        : cmd ? CATEGORY_COLOR[cmd.category] : skin.plate;

    // A travelling copy mounts mid-scene: paint its color immediately instead of animating
    // from the browser's transparent default. Real keycaps still animate on layer changes.
    const isCopy = !!copy;
    if (isCopy) st.backgroundColor = bg;

    const onClick = (): void => {
      if (key.mod) { toggleMod(key.mod); return; }
      if (key.fixed) return;
      if (cmd) pick(cmd.id);
    };

    return (
      <motion.div
        key={identity}
        style={st}
        onClick={onClick}
        title={cmd ? label(cmd.id) : undefined}
        animate={isCopy ? undefined : { backgroundColor: bg }}
        whileHover={interactive ? profiles.keyboardKey.whileHover : undefined}
        whileTap={interactive ? profiles.keyboardKey.whileTap : undefined}
        transition={{ default: framerMotion('control.settle'), backgroundColor: framerMotion('control.tint') }}
     >
        {/* The engraved glyph stays in place when switching modifier layers. */}
        <span style={{ position: 'absolute', top: 4, left: 6, ...roleFont('small'), color: inkTint(key.fixed ? 0.55 : 0.5) }}>
          {key.label}
        </span>
        {/* Only the command label differs per layer, so it cross-fades inside a fixed box: the
            outgoing and incoming labels are both absolute, hence they overlap and dissolve into each
            other in place. */}
        <div style={{ position: 'absolute', left: 3, right: 3, top: 19, bottom: 2 }}>
          {/* The moving copy already carries the outgoing label, so leave no second copy behind. */}
          <AnimatePresence key={!copy && leavingSlots.has(`${ri}-${ki}`) ? keyTransition?.id : 'label'} initial={false}>
            {cmd && (
              <motion.span
                key={cmd.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={framerMotion('control.hint')}
                style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
             >
                {/* clamped inside the centred fader, so a long label still ellipsizes at two lines */}
                <span style={{
                  ...roleFont('caption'), lineHeight: 1.12, color: skin.ink, textAlign: 'center',
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                  overflow: 'hidden', wordBreak: 'break-word',
                }}>
                  {label(cmd.id)}
                </span>
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    );
  };

  const board = (rows: KeyDef[][]) => (
    <motion.div variants={CLUSTER_IN} style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: GAP, alignItems: 'flex-start' }}>
      {rows.map((row, ri) => (
        <motion.div key={ri} variants={rowIn} style={{ display: 'flex', gap: GAP }}>
          {row.map((key, ki) => renderKey(key, ri, ki))}
        </motion.div>
      ))}
    </motion.div>
  );

  // One board-wide overlay lets copies travel between the main block, arrows and numpad.
  const transitionOverlay = (
      <div aria-hidden data-testid="keyboard-transition" style={{ position: 'absolute', inset: `${BOARD_RING}px ${BOARD_RING}px 0`, zIndex: 3, pointerEvents: 'none' }}>
        {keyTransition?.keys.map(({ from, to }, i) => {
          const start = from ?? to!;
          const finish = to ?? from!;
          const transition = framerMotion('keyboard.layout.change');
          return (
            <motion.div key={`${keyTransition.id}-${i}`}
              initial={{ x: start.x, y: start.y, opacity: from ? 1 : 0 }}
              animate={{ x: finish.x, y: finish.y, opacity: to ? 1 : 0 }}
              transition={transition} style={{ position: 'absolute', top: 0, left: 0, width: UNIT, height: KEY_H }}>
              {/* Keep the destination opaque below the fading source, so their colors never reveal
                  the pale board through two partly transparent keycaps. */}
              {from && <motion.div initial={{ opacity: 1 }} animate={{ opacity: to ? 0 : 1 }} transition={transition} style={{ position: 'absolute', inset: 0, zIndex: 1 }}>
                {renderKey(from.key, -1, i, keyTransition.before)}
              </motion.div>}
              {to && <div style={{ position: 'absolute', inset: 0 }}>
                {renderKey(to.key, -2, i, keyTransition.after)}
              </div>}
            </motion.div>
          );
        })}
      </div>
  );

  // The nav + numpad clusters settle as one unit each — staggering their individual keys as well
  // would turn a short cascade into a shimmer.
  const gridBoard = (keys: KeyDef[], cols: number, rows: number, tag: number, topOffset = 0) => (
    <motion.div variants={rowIn} style={{
      display: 'grid', gap: GAP, marginTop: topOffset,
      gridTemplateColumns: `repeat(${cols}, ${UNIT}px)`,
      gridTemplateRows: `repeat(${rows}, ${KEY_H}px)`,
    }}>
      {keys.map((k, i) => renderKey(k, tag, i))}
    </motion.div>
  );

  return (
    <motion.div
      variants={BOARD_IN}
      initial="hidden"
      animate="show"
      style={{ position: 'relative', display: 'flex', gap: BOARD_GAP, alignItems: 'flex-start', width: 'max-content', flex: '0 0 auto', padding: `${BOARD_RING}px ${BOARD_RING}px 0`, zoom, ...weights }}
       >
      {board(rowsForLayout(layout))}
      {gridBoard(NAV, NAV_COLS, NAV_ROWS_N, NAV_TAG)}
      {/* numpad's NumLk row starts at the number-row level (one row down) so its bottom aligns */}
      {gridBoard(NUMPAD, NUMPAD_COLS, NUMPAD_ROWS_N, NUMPAD_TAG, NUMPAD_Y)}
      {transitionOverlay}
    </motion.div>
  );
}
