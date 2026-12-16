/** A key drawn as its cap, the one drawing of a key: Help's key rows and a speech bubble's line use it. */
import type { CSSProperties } from 'react';
import { radii } from '../../design/styles';
import { useReadableWeight } from '../../design/scale';
import { roleFont, roleSize } from '../../design/text-weight';
import { ACTIVE, FRAME_INK, ON_DARK, inkTint } from '../../design/tokens';

/** The keys one marked run of a line of text names: each a combo, its keys pressed together. */
export type KeyRun = readonly (readonly string[])[];

export const keyCapStyle: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  minWidth: 22, height: 22, padding: '0 6px', borderRadius: radii.chip,
  background: ON_DARK, border: `1.5px solid ${inkTint(0.18)}`, borderBottomWidth: 3,
  ...roleFont('small'), color: FRAME_INK, lineHeight: 1, position: 'relative',
};

const badgeStyle: CSSProperties = {
  position: 'absolute', top: -6, right: -7, background: ACTIVE,
  border: `1.5px solid ${FRAME_INK}`, borderRadius: radii.pill, fontSize: roleSize('small'),
  padding: '0 2px', lineHeight: 1.1,
};

/** The mark of a key or a button pressed twice. */
export function RepeatBadge() {
  const weightAt = useReadableWeight();
  return <span style={{ ...badgeStyle, fontWeight: weightAt(900, roleSize('small')) }}>×2</span>;
}

export function KeyCap({ label, x2 }: { label: string; x2?: boolean }) {
  return (
    <span style={keyCapStyle}>
      {label}
      {x2 && <RepeatBadge />}
    </span>
  );
}
