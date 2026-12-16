/** One cell of a grid of object cards (the upright panel's, the wide explorer's): the card, and under
 *  it its name in one line cut short with an ellipsis, shown while `shown`; the card's own label names
 *  it to assistive technology. `piece` is what the cell wears as a piece of its grid's morph. */
import type { ReactNode } from 'react';
import { ON_DARK } from '../../../design/tokens';
import { roleSize } from '../../../design/text-weight';
import { useFrameReadableWeight } from '../../use-frame-zoom';
import { BAR_LINE_HEIGHT } from '../bar-atoms';
import { UPRIGHT_GRID } from '../shelf/object-shelf';

/** The name line's depth under a card, in css px. */
export const CELL_NAME_H = roleSize('small') * BAR_LINE_HEIGHT;

export function ShelfGridCell({ name, shown, piece, children }: { name: string; shown: boolean; piece: Record<string, string>; children: ReactNode }) {
  const weightAt = useFrameReadableWeight();
  return (
    <div {...piece} style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: UPRIGHT_GRID.gap / 2, minWidth: 0 }}>
      {children}
      <span
        data-testid="shell-card-name"
        aria-hidden
        title={shown ? name : undefined}
        style={{
          display: 'block', width: '100%', height: CELL_NAME_H, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          textAlign: 'center', fontSize: roleSize('small'), lineHeight: BAR_LINE_HEIGHT, fontWeight: weightAt(800, roleSize('small')),
          color: ON_DARK, pointerEvents: 'none',
        }}
      >
        {shown ? name : ''}
      </span>
    </div>
  );
}
