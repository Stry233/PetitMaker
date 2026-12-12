import type { CSSProperties, ReactNode } from 'react';
import { font } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { FIGURES } from './text';

/** A round mark holding a number or a glyph, `size` px across. */
export function Disc({ size, fill, ink, style, children }: {
  size: number;
  fill: string;
  ink?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      style={{
        width: size, height: size, flex: 'none', borderRadius: '50%', background: fill, display: 'grid', placeItems: 'center',
        ...roleFont('small'), fontFamily: font.family, ...FIGURES, ...(ink !== undefined ? { color: ink } : {}), ...style,
      }}
    >
      {children}
    </span>
  );
}
