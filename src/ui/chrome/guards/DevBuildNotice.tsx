/**
 * Signposting of a site that is not the release: a notice on arrival and a standing watermark. A dev
 * build signposts itself from its version (a build carries `-dev` unless the publish workflow stamped
 * a release marker), so the dev site, local builds and checkouts do and a published snapshot never
 * does. A published build signposts itself as a pre-release on a candidate host
 * (`platform/build/deploy-targets.ts:onCandidateSite`), read at run time, since the candidate and the
 * production host serve the same bytes.
 *
 * The notice shows on every page load and its dismissal is not persisted, so a returning visitor is
 * told again. It dismisses itself (`TimedButton`); the countdown holds while the pointer is
 * anywhere on the card, since reading happens over the sentence and the dismiss is at its far end.
 *
 * The watermark stands above everything (`z.unmissable`): it is DOM, so it never reaches an
 * exported image (exports render the Pixi scene), and `pointerEvents: none`, so it never takes a
 * click. A panel that could cover it would hide which build this is.
 */
import { useState } from 'react';
import { useReveal } from '../../primitives/callout/use-reveal';
import type { CSSProperties } from 'react';
import { AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { timedHint } from '../timed-hint';
import { APP_VERSION, IS_DEV_BUILD } from '../../../platform/build/build-info';
import { LEGAL } from '../../../legal/config';
import { onCandidateSite } from '../../../platform/build/deploy-targets';
import type { TextKey } from '../../../i18n/keys';
import { TimedButton } from '../../primitives/controls/TimedButton';
import { TouchReach } from '../../primitives/controls/TouchReach';
import { useGlidingChromeScale } from '../../design/scale';
import { useLayoutShape } from '../../design/input-mode';
import { font, z } from '../../design/styles';
import { roleWeight, roleFont } from '../../design/text-weight';
import { NoticeBar, noticeActionStyle, useNoticeZoom } from '../notices/NoticeBar';
import { useChromeLayer, useChromeLayerZoom } from '../../primitives/surface/chrome-layer';
import { MAP_LABEL, FRAME_INK } from '../../design/tokens';
import { ARRIVAL_AIR, ARRIVAL_ROW, ARRIVAL_TOAST_ROOM, DEV_NOTICE_FOOT_VAR, arrivalRow, arrivalTop, fromChromePx, toastClearance, toastRow } from '../notices/toast-band';
import { cssMotion } from '../../design/motion';
import { useGreetings } from '../../session/readings/use-greetings';
import { useObservedHeight } from '../../primitives/render/use-observed-size';
import { useRootCssVars } from '../../primitives/render/use-root-css-vars';
import { useMorph } from '../../primitives/morph';
import { useFilingBarClearance } from '../LegalBar';

/**
 * How far down the notice hangs: the toast band's third row, below the refusal toasts and the
 * arrival greeting, which appear at the same boot moment top-centre (`notices/toast-band` keeps
 * the three stacked). In chrome-zoom px like the other two tenants, so the air under the greeting's
 * foot scales with them and never closes. The greeting's
 * row is the one it measures (`notices/toast-band.ts:arrivalRow`), larger when touch mode lifts its zoom or
 * its answers wrap; `row` stands in until it does. `refusals` is the refusals' row in chrome px.
 */
function noticeTop(row: number, refusals: number, upright: boolean): string {
  return `calc(${arrivalTop(refusals, upright)} + ${arrivalRow(row)})`;
}

const linkStyle: CSSProperties = {
  position: 'relative',
  color: FRAME_INK,
  fontWeight: roleWeight('small'),
  textDecoration: 'underline',
  textUnderlineOffset: 2,
  whiteSpace: 'nowrap',
};

/** Seconds the notice stands before it dismisses itself when nobody is pointing at it; a reader's
 *  pointer on the card holds the clock. */
const NOTICE_SECONDS = 10;

const WATERMARK_BOTTOM = 10;
/** The gap between the watermark and the filing bar it stands above. */
const FILING_GAP = 4;

/*
 * The standing watermark. Its rung means nothing covers it, but the window's bottom is where a
 * full-width `DARK_PLATE` shelf sits, on which dark ink at a third of its strength is invisible.
 * So it wears `MAP_LABEL`'s treatment, pale ink with a dark edge, at the least strength that reads
 * on both map and plate.
 */
const watermarkStyle: CSSProperties = {
  position: 'fixed',
  bottom: WATERMARK_BOTTOM,
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: z.unmissable,
  pointerEvents: 'none',
  userSelect: 'none',
  fontFamily: font.family,
  ...roleFont('small'),
  letterSpacing: '0.12em',
  ...MAP_LABEL,
  opacity: 0.62,
  whiteSpace: 'nowrap',
};

/** What a site that is not the release says of itself: its notice and its watermark. */
interface Signpost { notice: TextKey; watermark: TextKey }

const DEV_SIGNPOST: Signpost = { notice: 'dev.notice', watermark: 'dev.watermark' };
const PRERELEASE_SIGNPOST: Signpost = { notice: 'prerelease.notice', watermark: 'prerelease.watermark' };

/** This page's signpost: a dev build's wherever it is served, a published build's on a candidate
 *  host, none on the release. */
function pageSignpost(): Signpost | null {
  if (IS_DEV_BUILD) return DEV_SIGNPOST;
  return onCandidateSite() ? PRERELEASE_SIGNPOST : null;
}

export function DevBuildNotice() {
  const t = useT();
  const layer = useChromeLayer();
  const watermark = useMorph('dev-watermark');
  const [dismissed, setDismissed] = useState(false);
  const [signpost] = useState(pageSignpost);
  const filing = useFilingBarClearance();
  // The layer draws zoomed, so its offset is in its own px.
  const zoom = useChromeLayerZoom();

  if (!signpost) return null;

  return (
    <>
      <AnimatePresence>
        {!dismissed && <DevNotice key="notice" text={signpost.notice} onDismiss={() => setDismissed(true)} />}
      </AnimatePresence>
      <div style={{ ...layer, ...watermarkStyle, bottom: filing > 0 ? filing / zoom + FILING_GAP : WATERMARK_BOTTOM }} data-testid="dev-watermark" {...watermark} aria-hidden>
        {t(signpost.watermark)} {APP_VERSION}
      </div>
    </>
  );
}

/** The notice itself, mounted only while it stands, so a dismissed one hears no scale change. */
function DevNotice({ text, onDismiss }: { text: TextKey; onDismiss: () => void }) {
  const t = useT();
  const morph = useMorph('dev-notice');
  const chrome = useGlidingChromeScale();
  // The notice draws at its card's zoom, which touch mode can raise past the chrome's; its place is
  // worked out in chrome px and converted to its own.
  const zoom = useNoticeZoom();
  const ratio = chrome / zoom;
  const row = ARRIVAL_ROW / ratio;
  const refusals = toastRow(ratio);
  const upright = useLayoutShape() === 'portrait';
  const reduced = useReducedMotionConfig();
  // A hold pauses the countdown; the press still lands.
  const { shown: reading, bind: readingBind } = useReveal({ keepsClick: true });
  // Upright the toasts stand over the greeting's row and this one under it, so more toasts than their
  // row holds push it down: as far as they push the greeting while it stands, else past both rows.
  const arrival = useGreetings().arrival !== null;
  const room = arrival ? ARRIVAL_TOAST_ROOM : `calc(${ARRIVAL_TOAST_ROOM} + ${fromChromePx(arrivalRow(row), ratio)})`;
  const clear: CSSProperties | undefined = upright
    ? { marginTop: toastClearance(room), transition: cssMotion('notice.make_room', ['margin-top'], reduced) }
    : undefined;
  // On a wide window the toasts stand under the greeting's row, where this stands, so they stand
  // under this as well while it stands and leaves.
  const [notice, depth] = useObservedHeight();
  useRootCssVars(upright || !depth ? {} : { [DEV_NOTICE_FOOT_VAR]: `calc(${noticeTop(row, refusals, false)} + ${(depth + ARRIVAL_AIR) / ratio}px)` });

  return (
    <NoticeBar
      ref={notice}
      role="status"
      data-testid="dev-notice"
      {...morph}
      edge="top"
      offset={fromChromePx(noticeTop(row, refusals, upright), ratio)}
      style={clear}
      stripe
      travel={12}
      {...readingBind}
    >
      <span>
        {t(text)}{' '}
        <a style={linkStyle} href={LEGAL.canonicalOrigin} target="_blank" rel="noopener noreferrer">
          {t('dev.notice_cta')} ↗
          <TouchReach zoom={zoom} />
        </a>
      </span>
      <TimedButton
        after={NOTICE_SECONDS}
        hint={timedHint(t, NOTICE_SECONDS)}
        paused={reading}
        style={noticeActionStyle}
        onPress={onDismiss}
        aria-label={t('dev.notice_dismiss')}
        data-testid="dev-notice-dismiss"
      >
        {t('dev.notice_dismiss')}
        <TouchReach zoom={zoom} />
      </TimedButton>
    </NoticeBar>
  );
}
