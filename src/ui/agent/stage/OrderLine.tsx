import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { cursors, radii } from '../../design/styles';
import { INK, INSET, MUTED } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import type { GivenPicture } from '../../../agent/panel';
import { Glyph } from '../glyphs/Glyph';
import { Saw } from '../parts/Saw';
import { ChevronIcon } from '../../primitives/marks/line-glyphs';
import { PicturePile, turned } from '../foot/GivenRow';
import { Arrive } from '../parts/Arrive';
import { Disclosure } from '../../primitives/controls/Disclosure';
import { CELL_RADIUS } from '../panel-skin';
import { FIGURES, text } from '../parts/text';

/** The lines of an order the stage shows at rest. */
const ORDER_LINES = 2;

const BUBBLE: CSSProperties = {
  alignSelf: 'flex-end', maxWidth: '86%', boxSizing: 'border-box', border: 'none', textAlign: 'left',
  background: INSET, padding: '8px 14px',
  // The square corner points to the user's side of the window.
  borderRadius: `${CELL_RADIUS}px ${CELL_RADIUS}px 0 ${CELL_RADIUS}px`,
};

/** The line under an order whose pictures are no longer sent, for one picture and for several. */
const UNSENT_WORDS = {
  size: ['agent.picture_unsent_size', 'agent.pictures_unsent_size'],
  check: ['agent.picture_unsent_check', 'agent.pictures_unsent_check'],
} as const;

/** Several pictures folded under their order: the pile, their count and the mark that it opens. */
const FOLD: CSSProperties = {
  alignSelf: 'flex-end', display: 'inline-flex', alignItems: 'center', gap: 8, border: 'none', background: INSET, borderRadius: radii.pill,
  padding: '5px 10px 5px 7px', cursor: cursors.clickable, ...text.note, ...FIGURES, color: INK,
};

const CLAMP: CSSProperties = { display: '-webkit-box', WebkitLineClamp: ORDER_LINES, WebkitBoxOrient: 'vertical', overflow: 'hidden' };

/** What the user asked for, as their side of a conversation, and under it the pictures they gave with it and that
 *  the job was given a region. An order longer than the bubble's lines opens in full on a press, and its title holds
 *  all of it until then. Several pictures stand folded as a pile with their count, as they stood in the field, and
 *  a press shows them in a row. */
export function OrderLine({ order, pictures = [], given = pictures.length, unsent, inRegion = false }: {
  order: string;
  /** The job stopped sending the order's pictures: a provider refused a request for its size, or the device's check did not pass one. */
  unsent?: 'size' | 'check';
  /** The pictures given with the order: one in a cell of its own as a look of the assistant's stands in the record,
   *  several folded, then as one row of small cuts, each shown large on a press. */
  pictures?: readonly GivenPicture[];
  /** How many pictures the order was given, which holds where the page no longer has them. */
  given?: number;
  /** The order was given a marked region to work in. */
  inRegion?: boolean;
}) {
  const t = useT();
  const words = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const folds = pictures.length > 1;
  const countId = useId();
  const reduced = useReducedMotionConfig() === true;
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (el && !open) setOver(el.scrollHeight > el.clientHeight + 1);
  }, [order, open]);
  const row = (
    <div data-testid="stage-order-pictures" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 }}>
      {pictures.map((picture, nth) => (
        <Saw
          key={nth} small={pictures.length > 1} testId="stage-order-picture"
          src={picture.src} words={t(picture.from === 'view' ? 'agent.picture_view_alt' : 'agent.picture_file_alt')}
        />
      ))}
    </div>
  );
  const body = <div ref={words} data-testid="stage-order" style={{ ...text.body, color: INK, ...(open ? { overflowWrap: 'anywhere' } : CLAMP) }}>{order}</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {over || open ? (
        <ActionButton interaction="row" aria-expanded={open} title={open ? t('agent.says_less') : order} onClick={() => setOpen(!open)} style={{ ...BUBBLE, cursor: cursors.clickable }}>
          {body}
        </ActionButton>
      ) : <div style={BUBBLE}>{body}</div>}
      {folds ? (
        // The pile and the row it opens are one part of the record: the row unfolds under it with its own room above.
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <ActionButton
            interaction="row" data-testid="stage-order-pile" aria-expanded={shown} aria-label={t('agent.order_pictures_show')}
            aria-describedby={countId} onClick={() => setShown(!shown)} style={FOLD}
          >
            <PicturePile pictures={pictures} ring={INSET} />
            <span id={countId}>{pictures.length}</span>
            <span style={{ color: MUTED, display: 'grid', ...turned(shown, reduced) }}><ChevronIcon size={16} /></span>
          </ActionButton>
          <Disclosure open={shown} spaceBefore={6}>{row}</Disclosure>
        </div>
      ) : pictures.length > 0 ? row : null}
      <AnimatePresence initial={false}>
        {unsent ? (
          <Arrive key="unsent" testId="stage-picture-unsent" style={{ ...text.note, alignSelf: 'flex-end', textAlign: 'right', maxWidth: '86%' }}>
            {t(UNSENT_WORDS[unsent][given > 1 ? 1 : 0])}
          </Arrive>
        ) : null}
      </AnimatePresence>
      {inRegion ? (
        <div data-testid="stage-region" style={{ alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: MUTED, display: 'inline-flex', flex: 'none' }}><Glyph id="region-scope" size={15} /></span>
          <span style={text.note}>{t('agent.stage_in_region')}</span>
        </div>
      ) : null}
    </div>
  );
}
