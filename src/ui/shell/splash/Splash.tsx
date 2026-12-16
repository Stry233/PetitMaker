/*
 * The boot splash: a small map builds tile by tile while the art downloads, then slides away as the app
 * slides in beneath it. Only on a first fetch (`editor/session/boot/boot-assets.ts:splashOwedNow`); progress
 * is the asset run's, with a floor on the total time. The hand-off's transform on the app root lives only for the boot and ends at
 * `transform: none`. The brand is the deployment's readme masthead.
 */
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { SCREEN_BLEED_BOX, SCREEN_EDGES, z, radii } from '../../design/styles';
import { DEVICE_FONT_FAMILY } from '../../../assets/fonts/family';
import { FRAME_INK, HAIRLINE, MUTED, PLATE, SLIDER_YELLOW } from '../../design/tokens';
import { roleWeight, roleFont } from '../../design/text-weight';
import { useTransition, useMotionAllowed } from '../../design/motion/use-motion';
import { amplitude, cssMotion } from '../../design/motion';
import { activeTarget } from '../../../platform/build/deploy-targets';
import { warmBootAssets } from '../../../editor/session/boot/boot-assets';
import { startWarm } from '../warm/schedule';
import { useViewportSize } from '../../design/scale';
import { useEffectEvent } from '../../primitives/render/use-effect-event';
import {
  BANNER as MASTHEAD, COLUMN_GAP, DONE_BEAT_MS, HANDOFF_TRAVEL, ISLAND_SIZE, ISLAND_TILES, MIN_SHOW_MS, PILL, PILL_LABEL, PILL_WORDS, SPLASH_GROUND, TILE,
  splashFit, splashShown,
} from './splash-look';

// The boot loader's own masthead URL, already downloaded; the domain alone picks the art so no wordmark
// swaps mid-boot.
const BANNER = `${import.meta.env.BASE_URL}${activeTarget().bootBanner}`;

/** How far below its resting place the banner opens, in the column's own px: the boot loader's
 *  centred banner top (50vh - 63) minus the zoomed column's (50vh - 184 * fit). */
function bannerTravel(fit: number): number {
  return (184 * fit - 63) / fit;
}

interface SplashProps {
  /** Fired when the hand-off starts — App slides its content plane on the same clock. */
  onHandoff: () => void;
  /** Fired when the hand-off has finished and the overlay may unmount. */
  onDone: () => void;
}

export function Splash({ onHandoff, onDone }: SplashProps) {
  const t = useT();
  const plopTransition = useTransition('splash.tile.plop');
  const handoffTransition = useTransition('splash.handoff');
  const [progress, setProgress] = useState(0); // 0..1, fetch-true
  const [leaving, setLeaving] = useState(false);
  // The banner opens where the boot loader drew it and slides up; the offset is arithmetic between the two
  // 50vh-centred columns, so the first frame already stands at the start.
  const [phase, setPhase] = useState<'arriving' | 'ready'>('arriving');
  const arriveAllowed = useMotionAllowed('splash.logo.travel');
  const travelTransition = useTransition('splash.logo.travel');
  const fit = splashFit(useViewportSize().h);

  const landed = phase === 'ready' || !arriveAllowed;

  /** The fade the map, the pill and the banner share once the logo has landed. */
  const contentStyle = {
    opacity: landed ? 1 : 0,
    transition: cssMotion('splash.content.fade', ['opacity']),
  } as const;

  // The asset run is joined once for the component's life; the handoff and the motion setting are read as it lands.
  const handOff = useEffectEvent(() => onHandoff());
  useEffect(() => {
    // No once-only ref: StrictMode's remount runs its own chain, and the run itself is multiplexed.
    const begun = performance.now();
    let cancelled = false;
    const subscription = new AbortController();
    void warmBootAssets(startWarm, (done, total) => {
      if (!cancelled) setProgress(total === 0 ? 1 : done / total);
    }, subscription.signal).then(async () => {
      if (cancelled) return;
      const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
      await wait(Math.max(0, MIN_SHOW_MS - (performance.now() - begun)));
      if (cancelled) return;
      // A run the deadline released fills the bar and the map during the beat instead of leaving them
      // where they stood; the fill and the tiles move on their declared motions.
      setProgress(1);
      await wait(DONE_BEAT_MS);
      if (cancelled) return;
      setLeaving(true);
      handOff();
    });
    return () => { cancelled = true; subscription.abort(); };
  }, []);

  const { tiles: shown, percent: pct } = splashShown(progress);

  return (
    <motion.div
      data-testid="boot-splash"
      initial={false}
      animate={leaving ? { y: HANDOFF_TRAVEL } : { y: 0 }}
      transition={handoffTransition}
      // The overlay unmounts once the slide has played; under reduced motion it completes at once.
      onAnimationComplete={() => { if (leaving) onDone(); }}
      style={{
        position: 'fixed',
        ...SCREEN_EDGES,
        padding: SCREEN_BLEED_BOX,
        zIndex: z.splash,
        // A cold visit registers the shipped faces while the splash stands, so its words keep the
        // device's face throughout rather than swapping mid-screen.
        fontFamily: DEVICE_FONT_FAMILY,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: SPLASH_GROUND,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: COLUMN_GAP, zoom: fit }}>
      <motion.img
        src={BANNER}
        alt={t('app.name')}
        initial={arriveAllowed ? { y: bannerTravel(fit) } : false}
        animate={{ y: 0 }}
        transition={travelTransition}
        onAnimationComplete={() => setPhase('ready')}
        // The box is reserved before the file arrives: without it the img starts 0-high and the whole
        // centred column jumps down when the art loads.
        style={{ width: MASTHEAD.width, maxWidth: MASTHEAD.maxWidth, aspectRatio: `${MASTHEAD.art.width} / ${MASTHEAD.art.height}`, display: 'block' }}
        draggable={false}
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${ISLAND_SIZE.cols}, ${TILE.size}px)`,
          gridAutoRows: TILE.size,
          gap: TILE.gap,
          ...contentStyle,
        }}
      >
        {ISLAND_TILES.map((tile) => (
          <motion.div
            key={tile.order}
            initial={false}
            animate={tile.order < shown
              ? { opacity: 1, scale: 1, y: 0 }
              : { opacity: 0, scale: 0.2, y: -amplitude('splash.tile.plop') }}
            transition={plopTransition}
            style={{
              gridColumn: tile.x + 1,
              gridRow: tile.y + 1,
              borderRadius: radii.chip,
              background: tile.hue,
              // The frame casts no shadows; the pressed edge is a bottom border instead.
              borderBottom: `${TILE.edge}px solid ${HAIRLINE}`,
              boxSizing: 'border-box',
              // A tile lands with an overshoot, and the newest must never pop up under a
              // neighbour that landed before it: later tiles stand higher.
              zIndex: tile.order + 1,
            }}
          />
        ))}
      </div>
      <div
        style={{
          position: 'relative',
          // The pill fits its words: the longest locale's wording stands whole, never clipped.
          width: 'max-content',
          minWidth: PILL.minWidth,
          maxWidth: PILL.maxWidth,
          height: PILL.height,
          borderRadius: radii.pill,
          background: PLATE,
          border: `${PILL.border}px solid ${HAIRLINE}`,
          boxSizing: 'border-box',
          overflow: 'hidden',
          ...contentStyle,
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            width: `${pct}%`,
            background: SLIDER_YELLOW,
            borderRadius: radii.pill,
            transition: cssMotion('splash.pill.fill', ['width']),
          }}
        />
        <div
          style={{
            position: 'relative',
            height: '100%',
            boxSizing: 'border-box',
            padding: `0 ${PILL_WORDS.padding}px`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: PILL_WORDS.gap,
            whiteSpace: 'nowrap',
            color: FRAME_INK,
            ...roleFont('head'),
          }}
        >
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t(PILL_LABEL)}</span>
          {/* A fixed slot sized for 100% with centred digits, so the count never moves the pill's ink. */}
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: roleWeight('small'), color: MUTED, minWidth: PILL_WORDS.countSlot, textAlign: 'center' }}>
            {pct}%
          </span>
        </div>
      </div>
      </div>
    </motion.div>
  );
}
