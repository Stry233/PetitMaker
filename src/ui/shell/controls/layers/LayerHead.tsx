/**
 * The layer panel's head, standing outside the scrolling floors: the content switch and the layer
 * numbers switch at the left (facts about the map) and the size arrows at the right (the way back
 * walks toward the edge the plate hangs from). The head and its pills take layout projection so the
 * plate's resize moves rather than squashes them.
 */
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { CONTENT_VIEWS } from '../../../../state/map/content-view';
import { useTransition } from '../../../design/motion/use-motion';
import { btnReset, cursors, radii, UNAVAILABLE } from '../../../design/styles';
import { ACTIVE, INK, INSET, PLATE_INK } from '../../../design/tokens';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { useNameReveal } from '../../../primitives/callout/use-name-reveal';
import { ChevronLeftIcon, ChevronRightIcon, ContentIcon } from '../../../primitives/marks/line-glyphs';
import { stepLayerMode, type LayerMode } from '../../frame';
import { roleSize } from '../../../design/text-weight';
import { useFrameReadableWeight, useFrameZoom, useZoomedLayoutTransform } from '../../use-frame-zoom';
import { LEAD_X, PANEL, headDepth, headOf, tileOf } from './layer-plate';
import { useTouchMode } from '../../../design/input-mode';
import { TouchReach } from '../../../primitives/controls/TouchReach';
import { useRunCommand } from '../../use-shell-commands';

/** The press area round a head control, drawn larger than it: up to the plate's edge above, the floors
 *  below and halfway to its neighbour. A finger takes `TouchReach`. */
function HeadReach({ dir }: { dir?: -1 | 1 }) {
  const zoom = useFrameZoom();
  const touch = useTouchMode();
  const side = PANEL.arrowGap / 2;
  if (!touch) return <span aria-hidden style={{ position: 'absolute', inset: `${-PANEL.pad}px ${-side}px ${-PANEL.headGap}px` }} />;
  // The arrows touch, so each grows away from the other.
  return dir === undefined ? <TouchReach zoom={zoom} />
    : <TouchReach h={headDepth(touch)} zoom={zoom} sides={dir > 0 ? { right: false } : { left: false }} />;
}

/**
 * One step of the size ladder. The plate grows leftward into the map, so the arrow pointing left
 * opens it and the one pointing right, which wears the count's yellow, puts it away; a spent arrow
 * dims so both directions always show.
 */
function SizeArrow({ dir, mode, onMode }: { dir: -1 | 1; mode: LayerMode; onMode: (mode: LayerMode) => void }) {
  const t = useT();
  const next = stepLayerMode(mode, dir);
  const spent = next === mode;
  const label = t(dir < 0 ? 'a11y.layer_smaller' : 'a11y.layer_bigger');
  const name = useNameReveal(label);
  const { headPadX, headPadY, headGlyph } = headOf(useTouchMode());
  return (
    <ActionButton
      interaction="tile"
      {...name.bind}
      aria-label={label}
      data-testid={dir < 0 ? 'shell-layer-smaller' : 'shell-layer-bigger'}
      disabled={spent}
      onClick={() => onMode(next)}
      style={{
        ...btnReset, position: 'relative', display: 'flex', alignItems: 'center',
        padding: `${headPadY}px ${headPadX}px`, borderRadius: radii.pill,
        background: ACTIVE, color: INK,
        opacity: spent ? UNAVAILABLE : 1,
        cursor: spent ? cursors.blocked : cursors.clickable,
        // As tall as the head declares, so the plate is as deep as `plateDepth` says.
        lineHeight: 1, height: roleSize('head'), boxSizing: 'content-box',
      }}
    >
      {dir < 0 ? <ChevronRightIcon size={headGlyph} /> : <ChevronLeftIcon size={headGlyph} />}
      <HeadReach dir={dir} />
      {name.bubble}
    </ActionButton>
  );
}

/** One switch at the head's left. Its name is its hover title (`useNameReveal`), so nothing opens over
 *  the arrows beside it; `named` keeps the name beside the mark in touch mode, where nothing hovers. */
function HeadSwitch({ mode, label, testId, on, named = false, children, ...press }: {
  mode: LayerMode; label: string; testId: string; on: boolean; named?: boolean; children: ReactNode; 'aria-pressed'?: boolean; onClick: () => void;
}) {
  const fw = useFrameReadableWeight();
  const zoomed = useZoomedLayoutTransform();
  const name = useNameReveal(label);
  const touch = useTouchMode();
  const { headPadX, headPadY, headGlyph } = headOf(touch);
  const worded = named && touch;
  return (
    <ActionButton
      interaction="tap"
      layout="position"
      layoutDependency={mode}
      transformTemplate={zoomed}
      {...(worded ? {} : name.bind)}
      {...press}
      aria-label={label}
      data-testid={testId}
      style={{
        ...btnReset, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: `${headPadY}px ${headPadX}px`, borderRadius: radii.pill, minWidth: worded ? 0 : headGlyph, flex: worded ? '0 1 auto' : 'none', cursor: cursors.clickable,
        fontSize: roleSize('small'), fontWeight: fw(900, roleSize('small')),
        background: on ? ACTIVE : INSET, color: on ? INK : PLATE_INK,
        gap: PANEL.headNameGap, lineHeight: 1, height: roleSize('head'), boxSizing: 'content-box',
      }}
    >
      {children}
      {worded && <span aria-hidden data-testid={`${testId}-name`} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.4, fontSize: roleSize('label'), fontWeight: fw(800, roleSize('label')) }}>{label}</span>}
      <HeadReach />
      {!worded && name.bubble}
    </ActionButton>
  );
}

function NumbersToggle({ mode }: { mode: LayerMode }) {
  const t = useT();
  const on = useEditorStore((s) => s.showLayerNumbers);
  const run = useRunCommand();
  return (
    <HeadSwitch mode={mode} label={t('a11y.toggle_layer_numbers')} testId="shell-layer-numbers" on={on} named aria-pressed={on} onClick={() => run('overlay.numbers')}>
      <span aria-hidden style={{ flex: 'none', minWidth: headOf(useTouchMode()).headGlyph, textAlign: 'center' }}>#</span>
    </HeadSwitch>
  );
}

const CONTENT_NAMES = { all: 'a11y.content_all', floor: 'a11y.content_floor', terrain: 'a11y.content_terrain' } as const;

/** How much of the map is drawn; each press takes the next view, from everything down to the bare ground. */
function ContentToggle({ mode }: { mode: LayerMode }) {
  const t = useT();
  const view = useEditorStore((s) => s.contentView);
  const setView = useEditorStore((s) => s.setContentView);
  const next = CONTENT_VIEWS[(CONTENT_VIEWS.indexOf(view) + 1) % CONTENT_VIEWS.length]!;
  return (
    <HeadSwitch mode={mode} label={t(CONTENT_NAMES[view])} testId="shell-layer-content" on={view !== 'all'} onClick={() => setView(next)}>
      <ContentIcon view={view} size={headOf(useTouchMode()).headGlyph} />
    </HeadSwitch>
  );
}

export function LayerHead({ mode, onMode }: { mode: LayerMode; onMode: (mode: LayerMode) => void }) {
  const resize = useTransition('layer.mode.resize');
  const zoomed = useZoomedLayoutTransform();
  const touch = useTouchMode();
  const tile = tileOf(mode, touch);
  return (
    <motion.div
      data-testid="shell-layer-head"
      layout
      layoutDependency={mode}
      transition={resize}
      transformTemplate={zoomed}
      style={{
        flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: PANEL.headSplitGap,
        // The left pill stands on the leading column at both sizes; the height is declared for `plateDepth`.
        // The arrows end where the tiles' toggles do.
        padding: `0 ${tile.padEnd ?? tile.padX}px ${PANEL.headGap}px ${LEAD_X}px`,
        height: headDepth(touch), boxSizing: 'content-box',
      }}
    >
      {/* A long name gives way on a narrow window, so the arrows keep their places. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: PANEL.arrowGap, minWidth: 0 }}>
        <ContentToggle mode={mode} />
        <NumbersToggle mode={mode} />
      </div>
      <motion.div
        layout="position"
        layoutDependency={mode}
        transition={resize}
        transformTemplate={zoomed}
        style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: PANEL.arrowGap }}
      >
        <SizeArrow dir={1} mode={mode} onMode={onMode} />
        <SizeArrow dir={-1} mode={mode} onMode={onMode} />
      </motion.div>
    </motion.div>
  );
}
