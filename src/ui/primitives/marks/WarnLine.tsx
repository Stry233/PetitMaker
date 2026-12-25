/**
 * A caution a window states beside what it concerns: the warning mark in the caution ink before the
 * words, on the accent's pale plate.
 */
import type { CSSProperties } from 'react';
import { radii } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { ACCENT, CAUTION_INK, rgbaOf } from '../../design/tokens';
import { skin } from '../../design/window-skin';
import { WarningIcon } from './line-glyphs';

const plate: CSSProperties = {
  display: 'flex', gap: 6, alignItems: 'flex-start', ...roleFont('note'), lineHeight: 1.4,
  color: skin.ink, background: rgbaOf(ACCENT, 0.26),
  borderRadius: radii.sm, padding: '6px 8px',
};

export function WarnLine({ text }: { text: string }) {
  return (
    <div style={plate}>
      <span style={{ display: 'flex', flex: 'none', marginTop: 2, color: CAUTION_INK }}><WarningIcon size={15} /></span>
      <span>{text}</span>
    </div>
  );
}
