/*
 * The field's controls for the store's active region. Counts and bounds use the same region
 * derivation as the agent tool lock, and clearing the row clears the shared selection.
 */
import type { CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import type { RegionBounds } from '../../../core/grid/rect';
import { ACTIVE, INK, rgbaOf } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { useNameReveal } from '../../primitives/callout/use-name-reveal';
import { Glyph } from '../glyphs/Glyph';
import { FieldRow, ROW_GLYPH } from './FieldRow';
import { SEAT_STYLE } from './metrics';

const BUTTON_BASE: CSSProperties = { ...SEAT_STYLE, position: 'relative', color: INK, padding: 0 };

/** Starts or stops region marking and remains highlighted while a region or marking session exists. */
export function RegionButton({ bounds, marking, onPress }: {
  bounds: RegionBounds | null;
  marking: boolean;
  onPress(): void;
}) {
  const t = useT();
  const lit = bounds !== null || marking;
  const label = bounds ? t('agent.region_in', { n: bounds.count }) : t('agent.region_mark');
  const name = useNameReveal(label);
  return (
    <ActionButton
      data-testid="field-region-mark"
      data-lit={lit}
      aria-label={label}
      {...name.bind}
      aria-pressed={marking}
      onClick={onPress}
      fill={lit ? ACTIVE : rgbaOf(ACTIVE, 0)}
      hoverFill={ACTIVE}
      style={BUTTON_BASE}
    >
      <Glyph id="region-scope" size={18} />
      {name.bubble}
    </ActionButton>
  );
}

/** The painted region as a row inside the capsule: what it confines, its size in cells, and the pill that clears it,
 *  which is `away` while the region may not be cleared. */
export function RegionChip({ bounds, away = false, onClear }: {
  bounds: RegionBounds;
  away?: boolean;
  onClear(): void;
}) {
  const t = useT();
  return (
    <FieldRow
      testId="field-region-chip"
      glyph={<Glyph id="region-scope" size={ROW_GLYPH} />}
      pill={{ label: t('agent.region_clear'), testId: 'region-chip-clear', act: onClear, away }}
    >
      {t('agent.region_scope', { w: bounds.x2 - bounds.x1 + 1, h: bounds.y2 - bounds.y1 + 1 })}
    </FieldRow>
  );
}
