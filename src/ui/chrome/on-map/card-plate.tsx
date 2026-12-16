/*
 * The plate of a card that stands on the map and points at what it names: the selection card's
 * header row, and every card that wears its look. One row with half-circle ends, the arrow on the
 * edge facing its subject, a round thumb, and the name in the head role.
 */
import type { CSSProperties, ReactNode } from 'react';
import { type IconArt } from '../../../assets/icon-urls';
import { radii } from '../../design/styles';
import { INK, INSET, PLATE, PLATE_INK } from '../../design/tokens';
import { ShapeEdge, isWebKitEngine } from '../../design/shape-edge';
import { roleFont } from '../../design/text-weight';
import { CalloutOutline, type CalloutAim, type CalloutAimer } from '../../primitives/callout/CalloutOutline';
import { calloutArrow } from '../../primitives/callout/callout-shape';
import { useGlidingChromeLift, type ChromeLift } from '../../primitives/surface/chrome-layer';
import { IconImage } from '../../primitives/media/IconImage';

/** The row's height in css px; its ends are half-circles. */
export const CARD_ROW = 48;
/** The plate's arrow at full size. */
export const CARD_ARROW = calloutArrow();
/** What a card's placement reads of its plate. */
export const CARD_SHAPE = { row: CARD_ROW, arrow: CARD_ARROW };
/** The side of a card's round buttons, in css px: the control a fingertip must cover in touch mode. */
export const CARD_BUTTON = 40;
/** The thumb's side, in css px. */
const CARD_THUMB = 36;
/** A line glyph's size on the thumb's plate. */
export const CARD_THUMB_GLYPH = 24;
/** The longest the row's name may run, and the least it shortens to for a narrow map area, in css px. */
export const CARD_NAME_MAX = 220;
export const CARD_NAME_MIN = 48;
/** The name's text. */
export const CARD_NAME: CSSProperties = { ...roleFont('head'), color: PLATE_INK };
/** The name on two lines inside the row's height before it is cut, where nothing is read by hovering. */
export const CARD_NAME_WRAPPED: CSSProperties = {
  display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, lineHeight: 1.15, overflowWrap: 'break-word', textAlign: 'left',
};

/** The zoom every card that wears the plate is drawn at on the window, with the weights resolved for
 *  it: the chrome lift of the card's buttons, so a card without buttons is the size of one with them. */
export function useCardLift(): ChromeLift {
  return useGlidingChromeLift(CARD_BUTTON);
}

/** The arrow's first aim, which stands only until the card's owner places it. */
const FIRST_AIM: CalloutAim = { side: 'down', at: 'centre' };

/** The plate and its arrow as one silhouette under the map's hairline, behind the content of a
 *  positioned host that draws no background of its own; `aimer` re-aims the arrow as the card moves. */
export function CardPlate({ aimer }: { aimer: CalloutAimer }) {
  // ShapeEdge paints WebKit at double size.
  return (
    <ShapeEdge style={{ position: 'absolute', inset: 0 }}>
      <CalloutOutline aim={FIRST_AIM} aimer={aimer} radius={CARD_ROW / 2} arrow={CARD_ARROW} fill={PLATE} scale={isWebKitEngine() ? 2 : 1} />
    </ShapeEdge>
  );
}

/** The round picture a card's subject is named by: an item's icon or colour, a count for a group, or a glyph. */
export function Thumb({ art, color, count, glyph }: { art?: IconArt; color?: string; count?: number; glyph?: ReactNode }) {
  return (
    <span data-testid="selection-thumb" style={{ position: 'relative', width: CARD_THUMB, height: CARD_THUMB, flex: 'none', borderRadius: '50%', background: INSET, color: INK, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {glyph ?? (art ? <IconImage art={art} width={CARD_THUMB * 0.8} height={CARD_THUMB * 0.8} style={{ pointerEvents: 'none' }} />
        : color ? <span style={{ width: '56%', height: '56%', borderRadius: radii.sm, background: color }} /> : null)}
      {count !== undefined && (
        <span style={{ position: 'absolute', right: -3, bottom: -3, minWidth: 18, height: 18, padding: '0 4px', borderRadius: radii.pill, background: INK, color: PLATE, ...roleFont('small'), display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{count}</span>
      )}
    </span>
  );
}
