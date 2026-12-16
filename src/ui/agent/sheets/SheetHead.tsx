import type { ReactNode } from 'react';
import { useT } from '../../../i18n/context';
import { PLATE, rgbaOf } from '../../design/tokens';
import { CONTROL_CLEARANCE } from '../../primitives/scroll/use-scroll-row';
import { WindowBack } from '../../primitives/window/Window';
import { FIGURES, ONE_LINE, text } from '../parts/text';

/** The fade under the head, over what scrolls beneath it, in px. */
const FADE_H = 12;
/** The least room the title keeps on the head's line, in px. */
const TITLE_MIN = 64;

/** A record's head stays at the top of the window while the record scrolls under it, so the way back
 *  is always in reach. It reaches to the scroll area's edges and covers what passes beneath. */
export function SheetHead({ title, note, noteTitle, mark, extra, onBack }: {
  title: string;
  note?: string;
  /** What the note leaves unsaid, read while the pointer rests on it. */
  noteTitle?: string;
  /** A mark before the title. */
  mark?: ReactNode;
  /** A control at the head's end; it takes a line of its own where the title would have too little room beside it. */
  extra?: ReactNode;
  onBack(): void;
}) {
  const t = useT();
  const bleed = `calc(0px - ${CONTROL_CLEARANCE})`;
  return (
    <div data-testid="sheet-head" style={{ position: 'sticky', top: bleed, zIndex: 1, margin: `${bleed} ${bleed} 0`, padding: `${CONTROL_CLEARANCE} ${CONTROL_CLEARANCE} 6px`, background: PLATE, display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '6px 10px' }}>
      <WindowBack label={t('agent.action_back')} onPress={onBack} data-testid="sheet-back" />
      {mark}
      <h3 data-testid="sheet-title" title={title} style={{ ...text.title, flex: `1 1 ${TITLE_MIN}px`, minWidth: 0, ...ONE_LINE }}>{title}</h3>
      {note !== undefined && note !== '' ? <span data-testid="sheet-note" title={noteTitle} style={{ ...text.note, flex: 'none', ...FIGURES }}>{note}</span> : null}
      {extra}
      <span aria-hidden style={{ position: 'absolute', left: 0, right: 0, top: '100%', height: FADE_H, background: `linear-gradient(to bottom, ${PLATE}, ${rgbaOf(PLATE, 0)})`, pointerEvents: 'none' }} />
    </div>
  );
}
