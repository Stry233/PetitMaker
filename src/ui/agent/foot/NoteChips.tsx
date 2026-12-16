/*
 * Every note queued for the next step, as rows inside the field's capsule above the text: three,
 * then a count that opens the rest. The rows scroll separately so the count stays in view.
 */
import { memo, useState, type CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import { INSET } from '../../design/tokens';
import { Pill } from '../../primitives/controls/Pill';
import { ScrollArea } from '../../primitives/scroll/ScrollArea';
import { Icon } from '../parts/sprite';
import { FieldRow, ROW_GLYPH } from './FieldRow';
import { WELL_PAD } from './metrics';

/** How many rows stand before the rest collapse into the count line. */
const STEER_VISIBLE_CAP = 3;

/** A row holding one line beside its pill, and the count line, in css px. */
const ROW_HEIGHT = 38;
const MORE_HEIGHT = 30;

/** The room the queue takes before its rows scroll: three one-line rows, their gaps and the count line. */
const ZONE_MAX = STEER_VISIBLE_CAP * (ROW_HEIGHT + WELL_PAD) + MORE_HEIGHT;

const ZONE_STYLE: CSSProperties = { flex: '0 1 auto', display: 'flex', flexDirection: 'column', gap: WELL_PAD, maxHeight: ZONE_MAX, minHeight: 0 };

const ROWS_STYLE: CSSProperties = { flex: '0 1 auto', minHeight: 0 };

interface NoteChipsProps {
  /** `PanelView.queuedSteers`: every note with neither a delivery nor a recall behind it. */
  steers: readonly { seq: number; text: string }[];
  /** Takes one note back, by its own seq. Absent, the rows offer no way to take one back. */
  onRecall?: (steerSeq: number) => void;
}

/** Memoised: the projection keeps `steers` while the log stands, and the panel renders every frame a turn streams. */
export const NoteChips = memo(function NoteChips({ steers, onRecall }: NoteChipsProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);

  const shown = expanded ? steers : steers.slice(0, STEER_VISIBLE_CAP);
  const hidden = steers.length - shown.length;
  // Keep the collapse control only when expansion changed what is visible.
  const more = hidden > 0 ? 'expand' : expanded && steers.length > STEER_VISIBLE_CAP ? 'collapse' : null;

  return (
    <div data-testid="field-notes" style={ZONE_STYLE}>
      <ScrollArea data-testid="note-chips" gutter="auto" keyboard fade="none" surface={INSET} style={ROWS_STYLE} contentStyle={{ display: 'flex', flexDirection: 'column', gap: WELL_PAD }}>
        {shown.map((steer) => (
          <FieldRow
            key={steer.seq}
            testId="note-chip"
            data-seq={steer.seq}
            glyph={<Icon id="pw-note" size={ROW_GLYPH} />}
            {...(onRecall ? { pill: { label: t('agent.steer_take_back'), testId: 'note-recall', act: () => onRecall(steer.seq) } } : {})}
          >
            {t('agent.steer_queued', { text: steer.text })}
          </FieldRow>
        ))}
      </ScrollArea>
      {more && (
        <Pill on="inset" data-testid="notes-more" onClick={() => setExpanded(more === 'expand')} style={{ alignSelf: 'flex-start', flex: 'none' }}>
          {more === 'expand' ? t('agent.steer_more', { n: hidden }) : t('agent.steer_fewer')}
        </Pill>
      )}
    </div>
  );
});
