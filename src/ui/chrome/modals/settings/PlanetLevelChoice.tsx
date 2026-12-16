/** The planet level: the Luca Arbor level whose farm plots a map may hold, stepped with − and + either
 *  side of it, the plots it allows read under it; + past the last level reaches no limit. */
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { AnimatePresence, animate, motion, useIsPresent, useMotionValue, useReducedMotionConfig, useTransform, type MotionValue } from 'framer-motion';
import { cursors, radii } from '../../../design/styles';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { cssMotion, framerMotion } from '../../../design/motion';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { InfinityIcon, MinusIcon, PlusIcon } from '../../../primitives/marks/line-glyphs';
import { pressCommand } from '../../../../editor/commands/run';
import { useEditorStore } from '../../../../state/store';
import { useT } from '../../../../i18n/context';
import { FARM_PLOTS, farmPlotsAt, type PlanetLevelSetting } from '../../../../core/game/profile';
import { GESTURE_TIMING, STEP_REPEAT_MS, modalityOf } from '../../../../platform/input/gesture-timing';

/** The − and + discs, in css px. */
const DISC = 28;
const disc = (off: boolean): CSSProperties => ({
  width: DISC, height: DISC, flex: 'none', borderRadius: radii.pill, border: 'none', display: 'grid', placeItems: 'center',
  background: skin.plate, color: skin.plateInk, ...(off ? {} : { cursor: cursors.clickable }),
  transition: cssMotion('control.paint', ['opacity']),
});
const panel: CSSProperties = {
  flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
  borderRadius: radii.md, background: skin.active, padding: '6px 4px', minWidth: 0,
};
const reading: CSSProperties = { ...roleFont('title'), color: skin.ink, fontVariantNumeric: 'tabular-nums', width: 44 };
/** The panel's small lines stand on the active fill, where the plate's receding brown does not read: they take the plate's body ink. */
const quiet: CSSProperties = { ...roleFont('small'), color: skin.plateInk, textAlign: 'center', minWidth: 0 };
/** Stands for the plots number in its line's copy, which is split around it. */
const PLACEHOLDER = '\u0000';
/** Line heights the values roll through, in css px: the level's, and the plots line's. */
const LEVEL_LINE = 34;
const PLOTS_LINE = 18;
const ROLL_MASK = 'linear-gradient(transparent, #000 14%, #000 86%, transparent)';
/** The window a value rolls through: both values share one place, and the rolling one fades at the
 *  window's top and bottom edges rather than being cut there. */
const rollWindow: CSSProperties = {
  display: 'grid', justifyItems: 'center', alignItems: 'start', overflow: 'hidden', maskImage: ROLL_MASK, WebkitMaskImage: ROLL_MASK,
};

/** Where the value the setting moves to stands from the one before: +1 above it, −1 below. */
const order = (s: PlanetLevelSetting): number => (s === 'unlimited' ? FARM_PLOTS.maxLevel + 1 : s);

/** One value on a reel, `key` unique for the reel's life. */
interface Line { key: number; id: string; node: ReactNode }
interface Reel { lines: Line[]; at: number; seq: number; turn: number; held: boolean; shift: number }

/** A line of a reel `height` px a line, at `index`: fully drawn at the window's middle and fading to
 *  nothing a line away, so two lines in passage always add up to one. */
function ReelLine({ y, index, height, children }: { y: MotionValue<number>; index: number; height: number; children: ReactNode }) {
  const opacity = useTransform(y, (v) => Math.max(0, 1 - Math.abs(v + index * height) / height));
  return <motion.span style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'pre', opacity }}>{children}</motion.span>;
}

/** A value on a reel that rolls to the next when `id` changes (`settings.level.roll`, or
 *  `settings.level.roll.held` for a step of a held button): a new value joins the reel below for a step
 *  up and above for a step down, the line next to the one rolled to is rolled back to, and the reel
 *  travels from wherever it stands, so a step during a roll carries on from there. At each step the
 *  reel drops the lines already a whole line out of the window. `enter` rolls the first value in from an
 *  empty line. Under reduced motion it changes at once. */
function Roll({ id, dir, held, height, enter = false, style, children }: {
  id: string; dir: number; held: boolean; height: number; enter?: boolean; style?: CSSProperties; children: ReactNode;
}) {
  const reduced = useReducedMotionConfig();
  // An entering value starts on an empty line, below it for a step up and above it for a step down.
  const empty: Line = { key: 0, id: '', node: '' };
  const first: Line = { key: 1, id, node: children };
  const reel = useRef<Reel>(enter
    ? { lines: dir > 0 ? [empty, first] : [first, empty], at: dir > 0 ? 1 : 0, seq: 2, turn: 1, held, shift: 0 }
    : { lines: [{ ...first, key: 0 }], at: 0, seq: 1, turn: 0, held, shift: 0 });
  const r = reel.current;
  const y = useMotionValue(enter && dir <= 0 ? -height : 0);
  if (r.lines[r.at]!.id !== id) {
    const fresh: Line = { key: r.seq++, id, node: children };
    // Where the reel stands now, in lines from its first, net of a shift not yet applied.
    const shown = -y.get() / height + r.shift;
    if (dir > 0 && r.lines[r.at + 1]?.id === id) r.at += 1;
    else if (dir <= 0 && r.lines[r.at - 1]?.id === id) r.at -= 1;
    else {
      // The lines in sight and the one rolled to stay; the rest are out of the window.
      const lo = Math.max(0, Math.min(Math.floor(shown), r.at));
      const hi = Math.min(r.lines.length - 1, Math.max(Math.ceil(shown), r.at));
      const kept = r.lines.slice(lo, hi + 1);
      r.lines = dir > 0 ? [...kept, fresh] : [fresh, ...kept];
      r.at = dir > 0 ? r.lines.length - 1 : 0;
      r.shift += (dir > 0 ? 0 : 1) - lo;
    }
    r.turn += 1;
    r.held = held;
  }
  r.lines[r.at]!.node = children;
  // Before the paint, so the reel never shows a frame out of place.
  useLayoutEffect(() => {
    if (r.turn === 0) return;
    if (r.shift) { y.jump(y.get() - r.shift * height); r.shift = 0; }
    if (reduced) { y.jump(-r.at * height); return; }
    const run = animate(y, -r.at * height, framerMotion(r.held ? 'settings.level.roll.held' : 'settings.level.roll'));
    return () => run.stop();
  }, [r, r.turn, reduced, y, height]);
  return (
    <span style={{ ...rollWindow, ...style, height }} aria-hidden>
      <motion.span style={{ display: 'flex', flexDirection: 'column', y }}>
        {r.lines.map((line, index) => <ReelLine key={line.key} y={y} index={index} height={height}>{line.node}</ReelLine>)}
      </motion.span>
    </span>
  );
}

/** One digit place of a rolling number, one tabular digit (`1ch`) wide: its digit rolls when it changes,
 *  and a place the number gains opens as its digit rolls in, one it loses closes as its digit rolls out. */
function Place({ digit, dir, held, height, enter }: { digit: string; dir: number; held: boolean; height: number; enter: boolean }) {
  const present = useIsPresent();
  const reduced = useReducedMotionConfig();
  return (
    <motion.span style={{ display: 'inline-grid', justifyItems: 'center', overflow: 'hidden' }}
      initial={{ width: '0ch' }} animate={{ width: '1ch' }} exit={{ width: '0ch' }}
      transition={framerMotion(held ? 'settings.level.roll.held' : 'settings.level.roll', reduced)}>
      <Roll id={present ? digit : ''} dir={dir} held={held} height={height} enter={enter}>{present ? digit : ''}</Roll>
    </motion.span>
  );
}

/** A number whose changed digits roll while the unchanged ones stand still. Places count from the units,
 *  so 9 to 10 keeps the units place and opens the tens. */
function RollNumber({ value, dir, held, height }: { value: number; dir: number; held: boolean; height: number }) {
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; }, []);
  const digits = [...String(value)];
  return (
    <span style={{ display: 'inline-flex', fontVariantNumeric: 'tabular-nums' }}>
      <AnimatePresence initial={false}>
        {digits.map((digit, i) => <Place key={digits.length - i} digit={digit} dir={dir} held={held} height={height} enter={mounted.current} />)}
      </AnimatePresence>
    </span>
  );
}

/** The setting one step `towards` +1 or −1 from `setting`, or null where there is none; a held step
 *  stops at the last level rather than reaching no limit. */
function stepFrom(setting: PlanetLevelSetting, towards: 1 | -1, held: boolean): PlanetLevelSetting | null {
  if (towards > 0) {
    if (setting === 'unlimited') return null;
    if (setting >= FARM_PLOTS.maxLevel) return held ? null : 'unlimited';
    return setting + 1;
  }
  if (setting === 'unlimited') return FARM_PLOTS.maxLevel;
  return setting <= 1 ? null : setting - 1;
}

/* Each step sets the level at once, so the open map's limit follows it. A press steps once and, held
   past the hold time, again every `STEP_REPEAT_MS` until it lifts or reaches an end; a keyboard press
   (a click with no pointer behind it) steps once. */
export function PlanetLevelChoice() {
  const t = useT();
  const setting = useEditorStore((s) => s.planetLevel);
  const unlimited = setting === 'unlimited';
  const label = t('modal.settings_planet_level');
  const lower = stepFrom(setting, -1, false);
  const higher = stepFrom(setting, 1, false);
  const name = (s: PlanetLevelSetting | null): string => s === 'unlimited' ? t('modal.settings_planet_level_unlimited') : `${label} ${s ?? ''}`.trim();
  // Whether the step being drawn came from a held button, written before the step is set.
  const heldStep = useRef(false);
  const step = (towards: 1 | -1, held: boolean): boolean => {
    const next = stepFrom(useEditorStore.getState().planetLevel, towards, held);
    if (next === null) return false;
    heldStep.current = held;
    pressCommand('settings.planet_level', { value: String(next) });
    return true;
  };
  const repeat = useRef<number | undefined>(undefined);
  const stop = () => { window.clearTimeout(repeat.current); repeat.current = undefined; };
  useEffect(() => stop, []);
  const press = (towards: 1 | -1) => (e: ReactPointerEvent) => {
    if (e.button > 0) return;
    stop();
    if (!step(towards, false)) return;
    const again = () => { repeat.current = step(towards, true) ? window.setTimeout(again, STEP_REPEAT_MS) : undefined; };
    repeat.current = window.setTimeout(again, GESTURE_TIMING[modalityOf(e)].holdMs);
  };
  const buttonFor = (towards: 1 | -1, target: PlanetLevelSetting | null) => ({
    'aria-label': name(target), unavailable: target === null, style: disc(target === null),
    onPointerDown: press(towards), onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
    onClick: (e: ReactMouseEvent) => { if (e.detail === 0) step(towards, false); },
  });
  // The way the last change went, and whether a held button made it, kept until the setting changes again.
  const last = useRef({ setting, dir: 1, held: false });
  if (last.current.setting !== setting) {
    last.current = { setting, dir: Math.sign(order(setting) - order(last.current.setting)) || 1, held: heldStep.current };
  }
  const { dir, held } = last.current;
  // The plots line around its number, which stands still while the number rolls.
  const [before = '', after = ''] = t('modal.settings_planet_plots', { plots: PLACEHOLDER }).split(PLACEHOLDER);
  return (
    <div style={panel} role="group" aria-label={label}>
      <span style={quiet}>{label}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <ActionButton interaction="tile" type="button" {...buttonFor(-1, lower)}>
          <MinusIcon size={13} bold />
        </ActionButton>
        <output aria-label={unlimited ? t('modal.settings_planet_level_unlimited')
          : t('modal.settings_planet_level_value', { level: setting, plots: farmPlotsAt(setting) })}>
          <Roll id={unlimited ? 'unlimited' : 'level'} dir={dir} held={held} height={LEVEL_LINE} style={reading}>
            {unlimited ? <InfinityIcon size={28} /> : <RollNumber value={setting} dir={dir} held={held} height={LEVEL_LINE} />}
          </Roll>
        </output>
        <ActionButton interaction="tile" type="button" {...buttonFor(1, higher)}>
          <PlusIcon size={13} />
        </ActionButton>
      </span>
      <Roll id={unlimited ? 'unlimited' : 'plots'} dir={dir} held={held} height={PLOTS_LINE} style={{ ...quiet, alignSelf: 'stretch' }}>
        {unlimited ? t('modal.settings_planet_level_unlimited') : <>{before}<RollNumber value={farmPlotsAt(setting)} dir={dir} held={held} height={PLOTS_LINE} />{after}</>}
      </Roll>
    </div>
  );
}
