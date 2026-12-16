/*
 * A picture of a job's place, for what the map behind the window cannot show: the place while it is
 * out of sight (`live`), and the place at another time, which is the finished job against how it was
 * before (`result`), a past job as it left the place (`past`) or the place a take-back restored
 * (`undone`). No press on it reaches the map. Where the place before the job is kept, the picture is
 * a control that shows it while held down, in this picture alone and at one size; otherwise it is a
 * picture and no control.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import type { CellFrame } from '../../../core/grid/capture-frame';
import { cssMotion } from '../../design/motion';
import { cursors } from '../../design/styles';
import { ACTIVE, INK } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { ChevronRightIcon } from '../../primitives/marks/line-glyphs';
import { useReveal } from '../../primitives/callout/use-reveal';
import { HelperMark } from '../glyphs/HelperMark';
import { usePointed } from './marks';
import { CellImage, pictureFrame } from './PictureFrame';
import { CAPTION, captionPlate, tagPlate } from './skin';
import { SITE_ASPECT, type CellPicture, type RunsOn, type SiteHelper } from './site';

type SiteMode = 'live' | 'result' | 'past' | 'undone';

/** Each mode's caption, alone and where a hold shows the place before. */
const CAPTIONS: Record<SiteMode, { plain: I18nKey; hold: I18nKey }> = {
  live: { plain: 'agent.site_away', hold: 'agent.site_away' },
  result: { plain: 'agent.site_result', hold: 'agent.site_result_hold' },
  past: { plain: 'agent.site_past', hold: 'agent.site_past_hold' },
  undone: { plain: 'agent.site_undone', hold: 'agent.site_undone' },
};

/** A helper's mark on the picture: a disc of the plate with the mark inside, and its least distance
 *  from the picture's edges and from the caption, in px. */
const MARK = { disc: 26, glyph: 18, clear: 4 } as const;

/** The mark at an edge the job's change runs on past: a disc of the plate with an arrow out of the picture, and its distance from that edge, in px. */
const REACH = { disc: 20, glyph: 12, inset: 6 } as const;

/** The arrow's turn from pointing right, in degrees, for each edge. */
const REACH_TURN: Record<RunsOn['side'], number> = { right: 0, bottom: 90, left: 180, top: 270 };

interface SitePictureProps {
  mode: SiteMode;
  /** The cells the picture holds. */
  frame: CellFrame;
  /** The place as the mode shows it; null while it is being taken. */
  picture: CellPicture | null;
  /** The place before the job, where one is kept: what a hold shows. */
  before?: CellPicture | null;
  /** The helpers at work, each marked at its area. */
  helpers?: readonly SiteHelper[];
  /** The edges the job's change runs on past, where the picture holds the dense part of its place alone. */
  runsOn?: readonly RunsOn[];
}

const BOX: CSSProperties = { ...pictureFrame, aspectRatio: `${SITE_ASPECT}`, border: 'none', padding: 0 };

export function SitePicture({ mode, frame, picture, before = null, helpers = [], runsOn = [] }: SitePictureProps) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  const compares = (mode === 'result' || mode === 'past') && before !== null;
  const hold = useReveal({ by: 'hold' });
  const held = compares && hold.shown;
  // The place a step or a helper names is outlined here as on the map, which this picture stands in for.
  const pointed = usePointed();
  const caption = t(held ? 'agent.site_before' : CAPTIONS[mode][compares ? 'hold' : 'plain']);
  const reach = t('agent.site_runs_on');
  // The caption's height as laid out: a helper's mark stands above it, never under it.
  const captionEl = useRef<HTMLSpanElement>(null);
  const [captionHeight, setCaptionHeight] = useState<number>(CAPTION.height);
  useLayoutEffect(() => {
    const height = captionEl.current?.offsetHeight ?? 0;
    if (height > 0 && height !== captionHeight) setCaptionHeight(height);
  }, [caption, captionHeight]);
  const near = MARK.disc / 2 + MARK.clear;
  const foot = CAPTION.inset + captionHeight + near;
  const marks = { 'data-testid': 'site-picture', 'data-site': mode, 'data-held': held };
  const inner: ReactNode = (
    <>
      {picture ? <CellImage picture={picture} frame={frame} /> : null}
      {compares ? (
        <CellImage picture={before} frame={frame} style={{ opacity: held ? 1 : 0, transition: cssMotion('panel.repaint', ['opacity'], reduced) }} />
      ) : null}
      {pointed && !held && mode !== 'undone' ? (
        <span
          data-testid="site-pointed"
          style={{
            position: 'absolute', boxSizing: 'border-box', pointerEvents: 'none', borderRadius: 4,
            left: `${((pointed.origin.x - frame.x) / frame.width) * 100}%`, top: `${((pointed.origin.y - frame.y) / frame.height) * 100}%`,
            width: `${(pointed.width / frame.width) * 100}%`, height: `${(pointed.height / frame.height) * 100}%`,
            boxShadow: `0 0 0 2px ${INK}, inset 0 0 0 2px ${ACTIVE}`,
          }}
        />
      ) : null}
      {helpers.map((helper) => (
        <span
          key={helper.id}
          style={{
            ...tagPlate, position: 'absolute', display: 'grid', placeItems: 'center', pointerEvents: 'none',
            left: `clamp(${near}px, ${((helper.box.origin.x + helper.box.width / 2 - frame.x) / frame.width) * 100}%, calc(100% - ${near}px))`,
            top: `clamp(${near}px, ${((helper.box.origin.y + helper.box.height / 2 - frame.y) / frame.height) * 100}%, calc(100% - ${foot}px))`,
            width: MARK.disc, height: MARK.disc, marginLeft: -MARK.disc / 2, marginTop: -MARK.disc / 2,
          }}
        >
          <HelperMark ordinal={helper.ordinal} state={helper.state} size={MARK.glyph} />
        </span>
      ))}
      {runsOn.map(({ side, at }) => {
        const along = `clamp(${REACH.inset + REACH.disc / 2}px, ${at * 100}%, calc(100% - ${REACH.inset + REACH.disc / 2}px))`;
        // The caption stands along the foot, so the foot's mark stands above it.
        const off = side === 'bottom' ? CAPTION.inset + captionHeight + REACH.inset : REACH.inset;
        const level = side === 'top' || side === 'bottom';
        return (
          <span
            key={side}
            data-testid="site-runs-on" data-side={side} role="img" aria-label={reach}
            style={{
              ...tagPlate, position: 'absolute', display: 'grid', placeItems: 'center', pointerEvents: 'none',
              width: REACH.disc, height: REACH.disc, [side]: off, [level ? 'left' : 'top']: along,
              [level ? 'marginLeft' : 'marginTop']: -REACH.disc / 2, transform: `rotate(${REACH_TURN[side]}deg)`,
            }}
          >
            <ChevronRightIcon size={REACH.glyph} />
          </span>
        );
      })}
      <span
        ref={captionEl}
        data-testid="site-caption"
        style={{ ...captionPlate, position: 'absolute', left: CAPTION.inset, bottom: CAPTION.inset, maxWidth: `calc(100% - ${2 * CAPTION.inset}px)` }}
      >
        {caption}
      </span>
    </>
  );
  // The caption names the control: what a hold shows, and while held what is shown.
  return compares ? (
    <ActionButton interaction="compare" {...marks} {...hold.bind} style={{ ...BOX, cursor: cursors.clickable, touchAction: 'pan-y', userSelect: 'none', WebkitTouchCallout: 'none' }}>
      {inner}
    </ActionButton>
  ) : <span role="img" aria-label={runsOn.length > 0 ? `${caption} (${reach})` : caption} {...marks} style={BOX}>{inner}</span>;
}
