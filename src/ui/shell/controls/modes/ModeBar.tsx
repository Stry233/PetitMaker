/**
 * The bottom bar and the handover from one mode's bar to the next's: one presence keyed by the bar,
 * the editing toolbars sharing one key so their host morphs the controls they share. The wrappers
 * take no transform (each bar is fixed to the window) but stand at their bars' rung, since an opacity
 * under 1 makes a stacking context that would otherwise pass under the screen's vignette.
 */
import { useUiPreviewPose, type UiPreviewPose } from '../../../design/preview';
import { useEffect, useLayoutEffect, useReducer, useRef, type ReactNode } from 'react';
import type { ShelfTabId } from '../../../../config/catalog/categories';
import { AnimatePresence, motion, usePresence, useReducedMotionConfig } from 'framer-motion';
import type { BuildMode } from '../../../../state/editing/edit-mode';
import { barInFront, barUnfolded, type BarFront } from '../../../../state/keymap/toolbar';
import { useEditorStore } from '../../../../state/store';
import { arrangementFadeCss, fadeTimings } from '../../../design/motion';
import type { MotionId } from '../../../design/motion/registry';
import { useLayoutShape } from '../../../design/input-mode';
import { useBeat } from '../../../design/motion/use-motion';
import { z } from '../../../design/styles';
import { useEffectEvent } from '../../../primitives/render/use-effect-event';
import { useAfterMotion } from '../../../primitives/motion/use-after-motion';
import { useAway } from '../../../primitives/surface/away';
import { SurfaceBoundary } from '../../../chrome/guards/SurfaceBoundary';
import { BarFailure } from '../../bars/BarFailure';
import { EditToolbar } from '../../bars/toolbar/EditToolbar';
import { OBJECT_UNFOLD, ObjectShelf } from '../../bars/objects/ObjectShelf';
import { MultiSelectBar } from '../../bars/selection/MultiSelectBar';
import { planetShelfItems } from '../../../../state/catalog/object-shelf-view';
import { ScopeScreen } from '../../bars/region/ScopeScreen';
import { ObjectBrushBar } from '../../bars/objects/ObjectBrushBar';
import type { ContentType } from '../../../../state/editing/edit-mode';
import { GenerateShelf } from '../../bars/generate/GenerateShelf';
import { BLUEPRINT_UNFOLD, BlueprintShelf } from '../../bars/blueprint/BlueprintShelf';
import { FrameStep } from '../../bars/blueprint/FrameStep';
import { RangeStep } from '../../bars/share/RangeStep';
import { SaveDock } from '../../bars/blueprint/SaveDock';
import { useRunCommand } from '../../use-shell-commands';

/** What stands in the bar's place (`state/keymap/toolbar.ts:barInFront`). */
type Cover = BarFront;
const posedCover = (pose: UiPreviewPose, mode: BuildMode): Cover | null =>
  pose.regionScreen ? 'scope' : pose.blueprintSave && mode === 'blueprint' ? 'save' : pose.objectBrush && mode === 'object' ? 'brush' : null;
/** A bar that throws stands its slot's band in its place; choosing another mode or toolbar mounts that one fresh. */
const barFailure = (retry: () => void) => <BarFailure onRetry={retry} />;

/** How each mode's wide shelf folds out of its explorer, which a switch from the explorer waits out. */
const FOLDS: Partial<Record<NonNullable<BuildMode>, MotionId>> = { object: OBJECT_UNFOLD, blueprint: BLUEPRINT_UNFOLD };

/** The mode and toolbar whose bar stands. */
interface Standing { mode: BuildMode; surface: ContentType | null }

/** The handover between the bar and a screen standing in its place. */
const COVER = 'mode.bar.cover';

/** The screen in the bar's place fades on Web Animations, which start on the first frame after the
 *  commit that mounts or ends it; a Framer fade starts at the press and loses its first frames to that
 *  commit. `wait` holds its arrival until the bar it covers has gone. */
function CoverFade({ wait, children }: { wait: boolean; children: ReactNode }) {
  const [present, safeToRemove] = usePresence();
  const ref = useRef<HTMLDivElement>(null);
  const fade = useRef<Animation | null>(null);
  const play = useEffectEvent((shown: boolean) => {
    const el = ref.current;
    // Leaving reports done after the commit, once the presence has marked the screen as leaving.
    if (!el || typeof el.animate !== 'function') { if (!shown) void Promise.resolve().then(() => safeToRemove?.()); return; }
    // A turn back mid-fade starts from where the screen stands, a fresh fade from its resting state.
    const was = fade.current;
    const midway = was !== null && (was.playState === 'running' || was.pending);
    const from = midway ? Number(getComputedStyle(el).opacity) : shown ? 0 : 1;
    was?.cancel();
    const fades = fadeTimings(COVER);
    fade.current = shown
      ? el.animate([{ opacity: from }, { opacity: 1 }], { delay: wait ? fades.in.delay * 1000 : 0, duration: fades.in.duration * 1000, easing: fades.in.css, fill: 'backwards' })
      : el.animate([{ opacity: from }, { opacity: 0 }], { duration: fades.out.duration * 1000, easing: fades.out.css, fill: 'forwards' });
    if (!shown) fade.current.finished.then(() => safeToRemove?.(), () => {});
  });
  useLayoutEffect(() => { play(present); }, [present]);
  useEffect(() => () => { fade.current?.cancel(); fade.current = null; }, []);
  const away = useAway();
  return <div ref={ref} {...away} style={{ position: 'relative', zIndex: z.panel }}>{children}</div>;
}

/** One bar in the handover, away from its first exit frame while it fades where it stood. */
function BarFade({ reduced, arriving, leaving, children }: {
  reduced: boolean | null; arriving: Record<string, unknown>; leaving: Record<string, unknown>; children: ReactNode;
}) {
  const away = useAway();
  return (
    <motion.div
      {...away}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1, transition: arriving }}
      exit={{ opacity: 0, transition: leaving }}
      style={{ position: 'relative', zIndex: z.panel }}
    >
      {children}
    </motion.div>
  );
}

/**
 * A region selection, Blueprint's frame or save step, or the object shelf's brush bar replaces the bar
 * on one clock (`mode.bar.cover`): what leaves fades where it stands early and what arrives fades in
 * late, so the two never stand together, and leaving the screen plays the same in reverse. The bar
 * stays mounted and inert under the screen, so it keeps its claim on what it offers and the shelf its
 * tab, and upright the band glides between the two panels' heights meanwhile. Both fades start on the
 * frame after the commit (a CSS transition and `CoverFade`). Reduced motion swaps before paint.
 */
export function ModeBar({ mode, surface }: { mode: BuildMode; surface: ContentType | null }) {
  const pose = useUiPreviewPose();
  const run = useRunCommand();
  // Each Done presses its command's off, whose body stands beside the state's back-out row (`editor/back/back-out.ts`).
  const coverScreen = (cover: Cover) => (cover === 'brush' ? <ObjectBrushBar onDone={() => run('objects.brush_bar', { on: false })} />
    : cover === 'frame' ? <FrameStep /> : cover === 'range' ? <RangeStep /> : cover === 'save' ? <SaveDock />
      : <ScopeScreen onDone={() => run('region.paint', { on: false })} />);
  const liveCover = useEditorStore(barInFront);
  // A picture stands the region screen or the brush bar where its pose says and never the live editor's cover.
  const cover: Cover | null = pose ? posedCover(pose, mode) : liveCover;
  const covered = cover !== null;
  // The screen leaving keeps its face until its exit ends.
  const shownCover = useRef<Cover>(cover ?? 'scope');
  if (cover) shownCover.current = cover;
  const beatOut = useBeat('mode.switch', 'bar.leaving');
  const beatIn = useBeat('mode.switch', 'bar.arriving');
  // A bar arriving with no travel must not paint a frame at its starting value.
  const reduced = useReducedMotionConfig();
  // A wide shelf left unfolded folds back into its strip before the handover: its bar stands until the
  // fold has landed, and only then does the next bar mount, so the cost of that commit never eats the
  // fold's frames. Coming back to the held mode meanwhile keeps its bar.
  const wide = useLayoutShape() === 'landscape';
  const unfolded = useEditorStore(barUnfolded) && wide && !reduced;
  const stood = useRef({ mode, surface, unfolded });
  const held = useRef<Standing | null>(null);
  if (stood.current.mode !== mode) {
    if (stood.current.unfolded) held.current = { mode: stood.current.mode, surface: stood.current.surface };
    else if (held.current?.mode === mode) held.current = null;
  }
  useLayoutEffect(() => { stood.current = { mode, surface, unfolded }; });
  const [, release] = useReducer((n: number) => n + 1, 0);
  const heldMode = held.current?.mode;
  useAfterMotion(heldMode ?? null, heldMode ? FOLDS[heldMode] : undefined, false, () => { held.current = null; release(); });
  const standing: Standing = held.current ?? { mode, surface };
  // Touch multi-select stands in whatever bar the mode shows until Done.
  const multi = useEditorStore((s) => s.multiSelectLatched);
  // Multi-select unmounts the object shelf without leaving the mode, so Done gives it back on the same tab.
  const shelfTab = useRef<ShelfTabId | null>(null);
  useEffect(() => { if (mode !== 'object') shelfTab.current = null; }, [mode]);
  const toolbar = multi ? null : standing.surface ?? (standing.mode === 'annotate' ? 'notes' : null);
  // A picture of the region screen or the save step stands nothing under it: the live bar there is hidden and only holds its claim.
  const bar = pose?.regionScreen || pose?.blueprintSave ? null
    : multi ? <MultiSelectBar />
    : toolbar ? <EditToolbar bar={toolbar} />
    : standing.mode === 'object' ? <ObjectShelf source={planetShelfItems} leftTab={shelfTab} />
      : standing.mode === 'generate' ? <GenerateShelf />
        : standing.mode === 'blueprint' ? <BlueprintShelf /> : null;
  const hasBar = bar !== null;
  const barKey = multi ? 'multi-select' : toolbar ? 'toolbar' : standing.mode;
  const surfaceKey = multi ? 'multi-select' : toolbar ?? standing.mode;
  const coveredAway = useAway(covered);

  return (
    <>
      <div
        data-testid="shell-mode-bar"
        {...coveredAway}
        style={{
          position: 'relative', zIndex: z.panel, display: reduced && covered ? 'none' : undefined,
          opacity: covered ? 0 : 1, visibility: covered ? 'hidden' : undefined,
          transition: arrangementFadeCss(COVER, !covered, ['opacity', 'visibility'], reduced),
        }}
      >
        {/* Nothing beside the bar moves by layout projection, so its presence re-renders nothing around it. */}
        <AnimatePresence presenceAffectsLayout={false}>
          {bar ? (
            <BarFade key={barKey} reduced={reduced} arriving={beatIn} leaving={beatOut}>
              <SurfaceBoundary name={`${surfaceKey} bar`} resetKey={surfaceKey} fallback={barFailure}>{bar}</SurfaceBoundary>
            </BarFade>
          ) : null}
        </AnimatePresence>
      </div>
      {reduced ? (
        cover && coverScreen(cover)
      ) : (
        <AnimatePresence>
          {covered && (
            // A screen arriving where no bar stands has nothing to wait out.
            <CoverFade key={shownCover.current} wait={hasBar}>{coverScreen(shownCover.current)}</CoverFade>
          )}
        </AnimatePresence>
      )}
    </>
  );
}
