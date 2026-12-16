/**
 * The Blueprint strip on an upright window: the dark panel the bar raises, in the upright object
 * panel's grammar. The seam handle in its top padding, the folder names with New folder and search
 * as round buttons at the row's end, and under them one scrolling row of cards led by New blueprint. The handle alone
 * unfolds it, exactly as it draws the object panel taller: the panel's top follows the finger, stays
 * where it is let go and keeps that height for the session (`slices/blueprint.ts:uprightHeight`), and
 * let go below the turn it rests as the strip; unfolded, the cards travel into the explorer's grid.
 * While a card or stack is carried, the delete target stands at the head's end in place of New folder
 * and search, crossfading with them as the wide strip's unfold square does.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { tourTargetAttr } from '../../../chrome/tour/steps';
import { useEditorStore } from '../../../../state/store';
import { useUiPreview } from '../../../design/preview';
import { TOUCH_TARGET, usePx } from '../../../design/scale';
import { mapEdgeAttr } from '../../../chrome/on-map/map-edge';
import { MORPHING_ATTR, morphScope, type MorphFirst } from '../../../primitives/morph';
import { MorphOnChange } from '../../../primitives/motion/MorphOnChange';
import { SEAM_HANDLE, SeamHandle } from '../../../primitives/controls/SeamHandle';
import { scrollBleed, useScrollRow } from '../../../primitives/scroll/use-scroll-row';
import { useFrameLayout } from '../../frame-layout';
import { useFrameZoom } from '../../use-frame-zoom';
import { SHELF_TABS, UPRIGHT_SPACE } from '../../units';
import { PanelTone, useBarSurface } from '../upright/bar-panel';
import { useHandleFollow } from '../upright/use-handle-follow';
import { TAB_MARK_DEPTH } from '../shelf/ShelfTabs';
import { CHOSEN } from '../shelf/shelf-card';
import { UPRIGHT_GRID } from '../shelf/object-shelf';
import { ShelfSearchPill, underOpenSearch } from '../shelf/ShelfSearchPill';
import { GRID_SURROUND, uprightGridHeight } from '../objects/upright-grid-size';
import { CarryCancel } from '../shelf/CarryCancel';
import { useTouchMode } from '../../../design/input-mode';
import { BLUEPRINT_CARD_ASPECT, cardBleed, libraryCard, stripCard } from './BlueprintCard';
import { NewFolderButton } from './blueprint-asks';
import { StripCards } from './StripCards';
import { BinSquare, SwapFace } from './BinSquare';
import { radii } from '../../../design/styles';
import { FolderTabs } from './FolderTabs';
import { UprightBlueprintExplorer, uprightExplorerLeast } from './UprightBlueprintExplorer';
import { explorerViewIn, libraryLine, VIEW_BLEED } from './BlueprintExplorer';
import { ExplorerKept, type ShelfChange } from '../explorer/UnfoldingShelf';
import { useShelfChange, type BlueprintShelfModel } from './use-blueprint-shelf';
import { usePieces } from '../explorer/unfold-pieces';
import { BLUEPRINT_ORDER_ATTR, BLUEPRINT_SHELF_ATTR, CARRY_EDGE_ATTR, useReorderGlide } from './use-blueprint-carry';

/** A drag as the handle reads it: the panel's rubber band, not a clamp, holds it near its ends. */
const keepDrag = (dy: number) => dy;

export function UprightBlueprintPanel({ model }: { model: BlueprintShelfModel }) {
  const t = useT();
  const zoom = useFrameZoom();
  const layout = useFrameLayout()!;
  const { scale } = usePx();
  const reduced = useReducedMotionConfig();
  const preview = useUiPreview();
  const piece = usePieces();
  const [searchOpen, setSearchOpen] = useState(false);
  const under = underOpenSearch(searchOpen, reduced);
  const setUi = useEditorStore((s) => s.setBlueprintUi);
  const asked = useEditorStore((s) => s.blueprint.uprightHeight);
  const rowRef = useRef<HTMLDivElement>(null);
  const fade = useScrollRow(rowRef, { zoom, pointerEvents: 'auto' });
  /** A finger carries one card off the row to the map: a release over the panel puts it back. */
  const touch = useTouchMode();
  const carried = touch && model.carry.carrying === 'one';
  const glide = useReorderGlide(model.carry, 'row', null, rowRef);
  const binning = model.carry.carrying !== null;

  // Cards keep the object grid's column measure, so the two panels' cards stand to one scale.
  const { w: cardW, h: cardH } = stripCard(layout, scale);
  const chosenOut = Math.ceil(cardH * CHOSEN.insetY);
  // A button's top, level with the names rather than with the names and their marks.
  const level = { top: '50%', marginTop: -(TOUCH_TARGET + TAB_MARK_DEPTH) / 2 };

  // What stands under the head: the strip's one row at rest, the explorer unfolded, which turns where
  // a let-go height passes halfway from the row to the explorer's least.
  const rowH = cardH + 2 * chosenOut;
  // The explorer's grid stands the panel's width less its chosen rings' room on either side.
  const library = libraryLine(layout.width - layout.edgeLeft - layout.edgeRight - 2 * VIEW_BLEED, libraryCard(layout, scale).w);
  const explorerLeast = uprightExplorerLeast(library.card / BLUEPRINT_CARD_ASPECT, touch);
  const turn = (rowH + explorerLeast) / 2;
  const { most, height } = uprightGridHeight({
    asked: model.unfolded ? asked : null, least: rowH, turn, resting: model.unfolded ? Infinity : rowH,
    room: layout.bar.room, reach: layout.bar.reach,
  });
  const settled = model.unfolded ? Math.max(explorerLeast, height) : rowH;
  /** Where a let-go handle rests: the strip, the explorer's least and its most. */
  const stops = [rowH, explorerLeast, Math.max(explorerLeast, most)]
    .filter((stop, i, all) => i === 0 || stop - all[i - 1]! > 1);

  const stageRef = useRef<HTMLDivElement>(null);
  /** A held handle drives the stage's height, which it writes past React on each move, and a release
   *  settles it where it was set down or, thrown, at a stop, turning the strip and the explorer as it
   *  sets off. */
  const drawer = useHandleFollow({
    settled, least: rowH, most: Math.max(most, explorerLeast), stretch: layout.height, stops, zoom,
    boxes: () => [stageRef.current],
    // Set down slowly: the strip below the turn, else the explorer at that height, no lower than its least.
    free: (next) => (next < turn ? rowH : Math.max(explorerLeast, next)),
    // A turn between the strip and the explorer lands at once and travels on the band's glide: under a
    // spring the stage would still stand at the height it left as the turn aims its pieces, which then
    // land where the other arrangement no longer stands.
    onSettle: (next) => {
      const turns = model.unfolded !== next >= turn;
      settle(next);
      return turns ? 'lands' : undefined;
    },
  });
  const { following } = drawer;
  const { root, reveal } = useBarSurface('dark', { top: 0, scroll: false, following, least: GRID_SURROUND + rowH });

  // The stage stands on the panel's foot, so its top moves with every turn's change of height.
  const [morph] = useState(() => morphScope({ lift: true, carried: false }));
  useEffect(() => () => morph.stop(), [morph]);
  /** A turn measured as the handle let go, while the stage still stood at the height the finger held. */
  const released = useRef<MorphFirst | null>(null);
  const shelfChange = useShelfChange(model);
  const changing = useRef<ShelfChange>('unfold');
  const measureTurn = (): MorphFirst | null => {
    const was = released.current;
    released.current = null;
    changing.current = shelfChange.changing();
    if (was || preview || !stageRef.current) return was;
    const view = changing.current === 'arrange' ? explorerViewIn(stageRef.current) : stageRef.current;
    return view ? morph.measure(view) : null;
  };
  // A release measured for a turn its commit did not make is dropped with the hold it set on the stage.
  useLayoutEffect(() => {
    if (!released.current) return;
    released.current = null;
    stageRef.current?.removeAttribute(MORPHING_ATTR);
  });

  /** Settles the stage at `next` frame px: unfolded at that height past the turn, else the strip. A turn
   *  is measured where the stage stands drawn, as its settle sets off. */
  const settle = (next: number) => {
    const unfolded = next >= turn;
    if (unfolded !== model.unfolded && !preview && stageRef.current) released.current = morph.measure(stageRef.current);
    if (!unfolded) { if (model.unfolded) model.unfold(false); return; }
    const choice = { uprightHeight: Math.max(explorerLeast, next) };
    if (model.unfolded) setUi(choice); else model.unfold(true, choice);
  };
  /** The turn's travel: the strip unfolding or folding on the band's own glide, the handle's turns as
   *  every other, and an explorer re-arranging on its own. */
  const playTurn = (first: MorphFirst) => {
    morph.play(first, changing.current === 'arrange' ? 'blueprint.library.arrange' : 'shell.bar.expand');
  };

  return (
    <motion.div
      {...helpTargetAttr('blueprint')}
      {...mapEdgeAttr('bottom')}
      {...reveal}
      {...root}
      {...{ [CARRY_EDGE_ATTR]: '', [BLUEPRINT_SHELF_ATTR]: '' }}
      data-testid="shell-blueprint-shelf"
      style={{ ...root.style, display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: UPRIGHT_SPACE.row }}
    >
      <PanelTone tone="dark">
        <SeamHandle
          label={t('blueprint.resize')}
          zoom={zoom}
          value={{ now: Math.round(settled), min: Math.round(rowH), max: Math.round(most) }}
          clamp={keepDrag}
          onDrag={drawer.follow}
          onRelease={drawer.release}
          onGrab={drawer.grab}
          onTap={drawer.tap}
          onCancel={drawer.cancel}
          onStep={drawer.step}
          follows
          plate="dark"
          testId="shell-blueprint-handle"
          marks={tourTargetAttr('blueprint-unfold')}
          reach={null}
          gripReach={{ bottom: false, top: most - settled >= TOUCH_TARGET }}
          // The panel's column gap stands under it; the handle's own strip is the air over the head.
          style={{ position: 'relative', flex: 'none', height: SEAM_HANDLE.h, marginBottom: -UPRIGHT_SPACE.row, zIndex: 1 }}
        />
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', minHeight: TOUCH_TARGET }}>
          {/* The names give way to the open field as the object panel's do. */}
          <div {...under.attrs} {...tourTargetAttr('blueprint-folders')} style={{
            flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'flex-end', gap: SHELF_TABS.gap,
            marginRight: 2 * (TOUCH_TARGET + UPRIGHT_GRID.gap), ...under.style,
          }}>
            <FolderTabs model={model} />
          </div>
          {/* While anything is carried New folder and search give way to the delete target, crossfading where they stand. */}
          <SwapFace shown={!binning}>
            <div {...under.attrs} style={under.style}>
              <NewFolderButton model={model} size={TOUCH_TARGET} piece={piece('new-folder')}
                style={{ position: 'absolute', right: TOUCH_TARGET + UPRIGHT_GRID.gap, ...level }} />
            </div>
            <ShelfSearchPill size={TOUCH_TARGET} open={searchOpen} onOpenChange={setSearchOpen} query={model.query}
              setQuery={model.setQuery} reduced={reduced} style={level} />
          </SwapFace>
          <SwapFace shown={binning}>
            <BinSquare over={model.carry.overBin} width={2 * TOUCH_TARGET + UPRIGHT_GRID.gap} height={TOUCH_TARGET} radius={radii.pill}
              glyph={TOUCH_TARGET / 2} style={{ left: 'auto', right: 0, ...level }} />
          </SwapFace>
        </div>
        <MorphOnChange<MorphFirst> change={shelfChange.change} measure={measureTurn}
          play={playTurn}>
            <div ref={stageRef} style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: settled, minHeight: 0 }}>
              {!model.unfolded && carried ? <CarryCancel style={{ position: 'absolute', left: 0, right: 0, top: 0, height: rowH }} /> : null}
              {/* Kept under a finger's hold only: a settle's turn must find the arrangement it lands in alone. */}
              {model.unfolded || model.carry.keepsExplorer || drawer.held ? (
                <ExplorerKept hidden={!model.unfolded} holds={model.carry.keepsExplorer}><UprightBlueprintExplorer model={model} /></ExplorerKept>
              ) : null}
              {model.unfolded ? null : (
                <div
                  ref={rowRef}
                  className="pw-noscroll"
                  data-testid="blueprint-cards"
                  {...{ [BLUEPRINT_ORDER_ATTR]: 'row' }}
                  style={{
                    position: 'relative', display: 'flex', alignItems: 'center', gap: UPRIGHT_GRID.gap, minWidth: 0, flex: 'none',
                    height: rowH, ...scrollBleed(cardBleed(cardW, cardH)), ...fade,
                    // The carried card stays mounted, out of sight, under the cancel line.
                    ...(carried ? { visibility: 'hidden' } : null),
                  }}
                >
                  <StripCards model={model} glide={glide} cardW={cardW} />
                </div>
              )}
            </div>
        </MorphOnChange>
      </PanelTone>
    </motion.div>
  );
}
