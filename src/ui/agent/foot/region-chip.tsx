/*
 * The field's controls for the store's active region. Counts and bounds use the same region
 * derivation as the agent tool lock, and clearing the row clears the shared selection.
 */
import { useRef, useState, type CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import type { RegionBounds } from '../../../core/grid/rect';
import { ACTIVE, INK, rgbaOf } from '../../design/tokens';
import { FloatMenu } from '../../primitives/FloatMenu';
import { PlusIcon } from '../../primitives/line-glyphs';
import { ActionButton } from '../../primitives/ActionButton';
import { useNameReveal } from '../../primitives/use-name-reveal';
import { Glyph } from '../glyphs/Glyph';
import { FieldRow, ROW_GLYPH } from './FieldRow';
import { SEAT_STYLE } from './metrics';

const BUTTON_BASE: CSSProperties = { ...SEAT_STYLE, position: 'relative', color: INK, padding: 0 };

export interface RegionAction {
  bounds: RegionBounds | null;
  onPress(): void;
}

/** Offer a menu only when both actions apply. In particular, the active brush always stops in one click. */
export function OrderTools({ region, marking, onAttach, full }: {
  region?: RegionAction;
  marking: boolean;
  onAttach?: () => void;
  full: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const lit = !!region?.bounds || marking;
  const scope = region?.bounds ? t('agent.region_in', { n: region.bounds.count }) : t('agent.region_mark');
  const picture = t('agent.composer_attach');
  const both = !!region && !!onAttach;
  const label = both ? `${scope} / ${picture}` : region ? scope : picture;
  const name = useNameReveal(label);
  return (
    <>
      <ActionButton
        ref={trigger}
        data-testid={both ? 'field-tools' : region ? 'field-region-mark' : 'field-attach'}
        data-lit={lit}
        aria-label={label}
        {...name.bind}
        {...(both ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': open } : { 'aria-pressed': marking })}
        disabled={!region && full}
        onClick={both ? () => setOpen(!open) : region?.onPress ?? onAttach}
        fill={lit || (both && open) ? ACTIVE : rgbaOf(ACTIVE, 0)}
        hoverFill={ACTIVE}
        style={BUTTON_BASE}
      >
        {both ? <PlusIcon size={18} /> : <Glyph id={region ? 'region-scope' : 'attach-picture'} size={18} />}
        {(!both || !open) && name.bubble}
      </ActionButton>
      {both && (
        <FloatMenu row={null} trigger={{ ref: trigger, align: 'end', gap: 6, minWidth: 180 }}
          aria-label={label} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
          items={[
            { id: 'region', label: scope, icon: <Glyph id="region-scope" size={18} />, attrs: { 'data-testid': 'field-region-mark' } },
            { id: 'picture', label: picture, icon: <Glyph id="attach-picture" size={18} />, disabled: full, attrs: { 'data-testid': 'field-attach' } },
          ]}
          onPick={(id) => { if (id === 'region') region.onPress(); else onAttach(); }}
        />
      )}
    </>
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
