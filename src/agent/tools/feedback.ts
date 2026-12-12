/**
 * What the model is told when a call is refused or reverted. Model-facing English: rule text is
 * rendered through `translateFor('en', ...)` with the rule's agent hint, so the model reasons over
 * stable feedback whatever language it converses in.
 */
import type { MacroCoord, ValidationError } from '../../core/model/types';
import { TERRAIN_GRID } from '../../core/game/profile';
import { footprintCells } from '../../core/grid/footprint';
import { regionBounds } from '../../core/grid/rect';
import { oneLine } from '../../core/base/text';
import { terrainCellRect } from '../../core/grid/grid-convert';
import { translateFor } from '../../i18n/context';
import type { Translate } from '../../i18n/keys';
import { violationToast } from '../../i18n/terms/rule-copy';
import { ruleHint } from './reading/rule-hints';
import type { ToolResultDetail } from '../core/types';
import { normalizeGeometry, missingScalars } from './geometry';
import type { ToolOutcome } from './spec';

export const dedupe = (xs: string[]): string[] => [...new Set(xs)];

/** Everything that ends a line. */
const LINE_END = /[\n\r\v\f\u0085\u2028\u2029]/;

/** A text a script passed as a name, on one line; any other value, and a text that is one line already, as it is. */
export const oneLineName = (value: unknown): unknown => (typeof value === 'string' && LINE_END.test(value) ? oneLine(value) : value);

/**
 * The one door by which text the harness did not word enters a line the harness writes, in a result, the map context or
 * an approval question: what a script threw or named, a custom tag, a label or a name the user or an earlier step
 * typed. It is folded to one line and cut to `most` characters, so it never starts a line of its own, and stands in
 * quotes unless `bare`, so it reads as quoted text and never as what the harness says.
 */
export function quotedText(text: string, most: number, bare = false): string {
  const line = oneLine(text);
  const cut = line.length <= most ? line : `${line.slice(0, most)}... [${line.length - most} more characters]`;
  return bare ? cut : `"${withoutQuoteMarks(cut)}"`;
}

/** Every mark that opens or closes a quotation in a script the app is read in: the straight mark, the curly, low and
 *  angle marks, the corner brackets and their full-width forms. */
const QUOTE_MARKS = /["\u00ab\u00bb\u201c-\u201f\u2039\u203a\u300c-\u300f\u301d-\u301f\uff02\uff62\uff63]/g;

/** `text` holding no mark that could close the quotation it is set into, whichever marks the door writes around it. */
export const withoutQuoteMarks = (text: string): string => text.replace(QUOTE_MARKS, '\'');

/** The most a refusal repeats of an id a call named, in characters. */
const NAMED_ID_CHARS = 80;

/** An id a call named, as a refusal of it repeats it. */
export const namedId = (id: unknown): string => quotedText(String(id), NAMED_ID_CHARS);

/* ── error formatting (the LLM feedback) ─────────────────────────────── */

/**
 * Every argument-shape refusal: it names the missing or invalid parameter and, where one helps,
 * shows a minimal valid call in the tool's own schema shape. `reason` ends in its own punctuation.
 */
export function argError(reason: string, example?: string): ToolOutcome {
  return { isError: true, content: `Arguments: ${reason}${example ? ` Example: ${example}` : ''}` };
}

/** The minimal valid flat call per shape family — what every geometry refusal shows. */
const RECT_EXAMPLE = 'shape: "rect", x1: 10, y1: 10, x2: 20, y2: 18';
const LINE_EXAMPLE = 'shape: "line", x1: 10, y1: 10, x2: 20, y2: 10';

/** The shared refusal for a shape-taking tool called with no geometry at all. `'area'` is the
 *  rect/circle/line/cells family (paint_terrain, erase_terrain, clear_area); `'path'` is the
 *  line/cells pair (build_road). */
function noCellsError(shapes: 'area' | 'path'): ToolOutcome {
  return shapes === 'path'
    ? argError('no cells given, pass shape "line" with flat endpoint coordinates, or cells.', LINE_EXAMPLE)
    : argError('no cells given, pass shape ("rect", "circle", or "line") with its flat coordinates, or cells.', RECT_EXAMPLE);
}

/**
 * The argument refusal for a shape-taking call that resolved to no cells: names exactly what the
 * given shape still lacks. The example uses the flat form, which every guided decoder can emit.
 */
export function geometryError(input: Record<string, unknown>, shapes: 'area' | 'path'): ToolOutcome {
  const shape = typeof input.shape === 'string' ? input.shape : undefined;
  if (shape === 'rect' || shape === 'line') {
    const missing = missingScalars(input, ['x1', 'y1', 'x2', 'y2']);
    if (missing.length > 0) {
      return argError(
        `shape "${shape}" needs the ${shape === 'rect' ? 'corner' : 'endpoint'} coordinates, missing ${missing.join(', ')}.`,
        shape === 'rect' ? RECT_EXAMPLE : LINE_EXAMPLE,
      );
    }
  } else if (shape === 'circle') {
    const missing = missingScalars(input, ['cx', 'cy', 'r']);
    if (missing.length > 0) {
      return argError(`shape "circle" needs the center and radius, missing ${missing.join(', ')}.`, 'shape: "circle", cx: 15, cy: 12, r: 5');
    }
  } else if (shape === 'cells') {
    if (!Array.isArray(input.cells) || input.cells.length === 0) {
      return argError('shape "cells" needs the cells array.', 'cells: [{"x":10,"y":10},{"x":11,"y":10}]');
    }
  } else if (shape !== undefined) {
    return argError(`unknown shape "${shape}", use rect, circle, line, or cells.`, RECT_EXAMPLE);
  }
  const norm = normalizeGeometry(input, shapes === 'path' ? 'line' : 'rect');
  if (norm.rect || norm.circle || norm.line || (Array.isArray(norm.cells) && norm.cells.length > 0)) {
    return argError('the given shape covers no cell on the map, use coordinates inside it.');
  }
  return noCellsError(shapes);
}

/** The widest patch of cited ground named as one span, in cells on a side. */
const GROUND_SPAN_MAX = 12;

/** One piece of ground named by the object cells that rest on it, since the model names object cells only. */
function groundText(c: MacroCoord): string {
  const r = terrainCellRect(c);
  const over = footprintCells(r.x, r.y, r.w, r.h);
  const a = over[0]!, b = over[over.length - 1]!;
  return `the ground between cells (${a.x},${a.y})-(${b.x},${b.y})`;
}

/** Ground cited in one small patch reads as that patch in the model's own cells; a sample of pairs
 *  between cells left it to piece the patch together. Null for scattered ground. */
function groundSpan(cited: readonly MacroCoord[]): string | null {
  const over = cited.flatMap((c) => { const r = terrainCellRect(c); return footprintCells(r.x, r.y, r.w, r.h); });
  if (over.length === 0) return null;
  const { x1, y1, x2, y2 } = regionBounds(over)!;
  if (x2 - x1 >= GROUND_SPAN_MAX || y2 - y1 >= GROUND_SPAN_MAX) return null;
  return `the ground under cells x ${x1}..${x2}, y ${y1}..${y2} (${cited.length} ${cited.length === 1 ? 'place' : 'places'})`;
}

/** Terrain cells as the model reads them, in the object cells resting on them: one small patch as
 *  its span, scattered ground as a sample of `shown` pieces and how many more. */
export function groundPlaces(cited: readonly MacroCoord[], shown = 4): string {
  return groundSpan(cited) ?? cited.slice(0, shown).map(groundText).join(' ')
    + (cited.length > shown ? ` and ${cited.length - shown} more places` : '');
}

export function formatErrors(errors: ValidationError[]): string {
  // A bare translator: the model reads quantities as plain digits, whatever the locale would group.
  const inEnglish: Translate = (key, params) => translateFor('en', key, params);
  // One line per distinct refusal (rule and sentence), with the evidence merged across errors: a
  // region-sized stroke over a forbidden zone returns one error per cell.
  const groups = new Map<string, { e: ValidationError; rects: NonNullable<ValidationError['rects']>; cells: MacroCoord[] }>();
  for (const e of errors) {
    const text = violationToast(inEnglish, e);
    const key = `${e.ruleId}|${text}`;
    const g = groups.get(key) ?? { e, rects: [], cells: [] };
    if (e.rects) g.rects.push(...e.rects);
    g.cells.push(...e.cells);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ e, rects, cells }) => {
      const text = violationToast(inEnglish, e);
      const terrain = e.grid === TERRAIN_GRID;
      // Rect evidence (an object's drawn body) is quoted whole: a 4-cell sample of a building's footprint
      // reads as a thin bar, and the model then probes "free" cells that are inside the same
      // blocker. Cell evidence keeps the sample but names how much of it is unshown.
      const at = rects.length > 0
        ? rects.slice(0, 4).map((r) => `footprint (${r.x},${r.y})-(${r.x + r.w},${r.y + r.h})`).join(' ')
          + (rects.length > 4 ? ` and ${rects.length - 4} more` : '')
        : terrain ? groundPlaces(cells)
          : cells.slice(0, 4).map((c) => `(${c.x},${c.y})`).join(' ') + (cells.length > 4 ? ` and ${cells.length - 4} more cells` : '');
      const advice = ruleHint(e.ruleId);
      const hint = advice ? ` Hint: ${advice}` : '';
      return `[${e.ruleId}] ${text}${at ? ` at ${at}` : ''}.${hint}`;
    })
    .join('\n');
}

// A batch rejects per command, so even grouped lines multiply by the command count. The model acts
// on the first few refusals; past that the list is weight, not information.
export function capLines(lines: string[], max = 12): string[] {
  return lines.length <= max
    ? lines
    : [...lines.slice(0, max), `…and ${lines.length - max} more rejections like these.`];
}

/** The opening words of each rollback and region refusal; the system prompt quotes them. */
export const BANNERS = {
  reverted: 'REVERTED:',
  partial: 'PARTIALLY REVERTED:',
  outOfRegion: 'OUT OF REGION:',
} as const;

/** The outcome of a post-stroke rollback: the retained state beside the rule text and correction hints. */
export function revertedOutcome(what: string, violations: ValidationError[], detail: ToolResultDetail | undefined): ToolOutcome {
  const content = detail?.partialRevert
    ? `${BANNERS.partial} ${what} violated post-stroke rules. Only the commands needed to restore a legal map were rolled back. `
      + `Retained changes: ${detail.cells ?? 0} cell(s), ${detail.objects ?? 0} object(s). Inspect the current map before retrying.\n${formatErrors(violations)}`
    : `${BANNERS.reverted} ${what} violated post-stroke rules and was rolled back. The map is unchanged.\n${formatErrors(violations)}`;
  return { isError: true, content, detail: { ...detail, reverted: true, banner: true } };
}

/** The outcome of a batch whose every command was refused before it applied. */
export function allRejectedOutcome(failures: string[], detail: ToolResultDetail | undefined): ToolOutcome {
  return {
    isError: true,
    detail: { ...detail, banner: true },
    content: `All commands rejected:\n${capLines(dedupe(failures)).join('\n')}`,
  };
}
