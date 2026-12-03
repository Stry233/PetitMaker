/**
 * The 3D legend's font holds every glyph a chunk label can need, so no label on any map falls back
 * to FontLoader's `?`, and holds the `?` itself, so a label it lacked would still draw.
 */
import { describe, expect, it } from 'vitest';
import legendBold from '../../../../assets/fonts/legend-bold.typeface.json';
import { chunkColumnLabel, chunkRowLabel } from '../../../../core/grid/map-chunks';

const glyphs = new Set(Object.keys(legendBold.glyphs));

describe('the 3D legend font', () => {
  it('draws every row and column label of any map in its own glyphs', () => {
    const labels = Array.from({ length: 1000 }, (_, i) => [chunkRowLabel(i), chunkColumnLabel(i)]).flat();
    const missing = [...new Set(labels.flatMap((label) => [...label]))].filter((char) => !glyphs.has(char));
    expect(missing).toEqual([]);
  });

  it('holds the glyph FontLoader draws for a character a font lacks', () => {
    expect(glyphs.has('?')).toBe(true);
  });
});
