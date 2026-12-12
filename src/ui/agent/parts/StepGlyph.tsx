import { useEffect, useRef } from 'react';
import { seconds } from '../../design/motion';
import { useTransient } from '../../primitives/use-transient';
import { AnimatedGlyph } from '../glyphs/AnimatedGlyph';
import { glyphForTool } from './tool-meta';

/** True for the length of an arrival whenever `key` changes, and on mount where `atFirst`: a step that
 *  came and went between two paints still starts its glyph, which then plays its round to the end. */
export function useKick(key: string, atFirst = false, after = 0): boolean {
  const { value, show } = useTransient<true>(seconds('panel.row.enter') * 1000);
  const first = useRef(true);
  useEffect(() => {
    const mounting = first.current;
    first.current = false;
    if (mounting && !atFirst) return undefined;
    if (after <= 0) { show(true); return undefined; }
    // A glyph that lands `after` seconds behind its neighbours starts with its own landing.
    const wait = setTimeout(() => show(true), after * 1000);
    return () => clearTimeout(wait);
  }, [key, atFirst, after, show]);
  return value === true;
}

/** A step's glyph: its drawing loops while the step runs and comes to rest on the still drawing when it ends. */
export function StepGlyph({ name, size = 15, active = false }: { name: string; size?: number; active?: boolean }) {
  return <AnimatedGlyph id={glyphForTool(name)} size={size} active={active} />;
}
