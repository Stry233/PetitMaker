import { useEffect, useState } from 'react';
import { animate, useReducedMotionConfig } from 'framer-motion';
import { framerMotion } from '../../design/motion';
import { font } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { INK } from '../../design/tokens';
import { Cell } from '../parts/Cell';
import { FIGURES, text } from '../parts/text';

/** Counts from zero on mount, or stands at the value under reduced motion. */
function CountUp({ value }: { value: number }) {
  const reduced = useReducedMotionConfig() === true;
  const [shown, setShown] = useState(() => (reduced ? value : 0));
  useEffect(() => {
    if (reduced) { setShown(value); return undefined; }
    const run = animate(0, value, { ...framerMotion('panel.stat.count'), onUpdate: (v) => setShown(Math.round(v)) });
    return () => { run.stop(); };
  }, [reduced, value]);
  return <>{shown}</>;
}

/** One figure of a finished job: a count, or a reading already in words. */
export interface Figure { key: string; value: number | string; label: string }

/** A finished job in figures. */
export function Figures({ figures }: { figures: readonly Figure[] }) {
  return (
    <div data-testid="stage-figures" style={{ display: 'grid', gridTemplateColumns: `repeat(${figures.length}, 1fr)`, gap: 8 }}>
      {figures.map(({ key, value, label }) => (
        <Cell key={key} testId="stage-figure" data-figure={key} pad="8px 0" style={{ textAlign: 'center', minWidth: 0 }}>
          <div style={{ ...roleFont('menu'), fontFamily: font.family, color: INK, lineHeight: 1.25, ...FIGURES }}>
            {typeof value === 'number' ? <CountUp value={value} /> : value}
          </div>
          <div style={{ ...text.note, marginTop: 2 }}>{label}</div>
        </Cell>
      ))}
    </div>
  );
}
