import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import { cursors } from '../../design/styles';
import { INK, INSET, MUTED } from '../../design/tokens';
import { ActionButton } from '../../primitives/ActionButton';
import { Glyph } from '../glyphs/Glyph';
import { CELL_RADIUS } from '../panel-skin';
import { text } from '../parts/text';

/** The lines of an order the stage shows at rest. */
const ORDER_LINES = 2;

const BUBBLE: CSSProperties = {
  alignSelf: 'flex-end', maxWidth: '86%', boxSizing: 'border-box', border: 'none', textAlign: 'left',
  background: INSET, padding: '8px 14px',
  // The square corner points to the user's side of the window.
  borderRadius: `${CELL_RADIUS}px ${CELL_RADIUS}px 0 ${CELL_RADIUS}px`,
};

const PICTURE: CSSProperties = { width: 72, height: 72, objectFit: 'cover', borderRadius: CELL_RADIUS, background: INSET, display: 'block' };

const CLAMP: CSSProperties = { display: '-webkit-box', WebkitLineClamp: ORDER_LINES, WebkitBoxOrient: 'vertical', overflow: 'hidden' };

/** What the user asked for, as their side of a conversation, and under it that the job was given a region.
 *  An order longer than the bubble's lines opens in full on a press, and its title holds all of it until then. */
export function OrderLine({ order, inRegion = false, pictures }: {
  order: string;
  /** The order was given a marked region to work in. */
  inRegion?: boolean;
  /** Thumbnails of the pictures attached to the order, standing above its words. */
  pictures?: readonly string[];
}) {
  const t = useT();
  const words = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (el && !open) setOver(el.scrollHeight > el.clientHeight + 1);
  }, [order, open]);
  const body = <div ref={words} data-testid="stage-order" style={{ ...text.body, color: INK, ...(open ? { overflowWrap: 'anywhere' } : CLAMP) }}>{order}</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {pictures && pictures.length > 0 && (
        <div data-testid="stage-order-pictures" style={{ alignSelf: 'flex-end', display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6, maxWidth: '86%' }}>
          {pictures.map((src, i) => <img key={i} src={src} alt="" style={PICTURE} />)}
        </div>
      )}
      {over || open ? (
        <ActionButton interaction="row" aria-expanded={open} title={open ? t('agent.says_less') : order} onClick={() => setOpen(!open)} style={{ ...BUBBLE, cursor: cursors.clickable }}>
          {body}
        </ActionButton>
      ) : <div style={BUBBLE}>{body}</div>}
      {inRegion ? (
        <div data-testid="stage-region" style={{ alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: MUTED, display: 'inline-flex', flex: 'none' }}><Glyph id="region-scope" size={15} /></span>
          <span style={text.note}>{t('agent.stage_in_region')}</span>
        </div>
      ) : null}
    </div>
  );
}
