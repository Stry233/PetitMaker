/** Step glyphs for panel progress and records; the operation names are `agent/panel.ts:toolVerbKey`. */
import type { GlyphId } from '../glyphs/symbols';
import { isToolName } from '../../../agent/panel';

/** The step glyph a tool wears: the set draws one under every tool's own name (`glyphs/symbols.ts`), so
 *  only a name that is no tool needs an answer here. */
export function glyphForTool(name: string): GlyphId {
  return isToolName(name) ? name : 'inspect_region';
}
