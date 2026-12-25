// Plans the code of one share picture from the payload's length and the page it stands on. What a
// resize leaves of a module depends on the whole page's height, so the same payload takes a
// different band on a taller page, and a class says what the picture was measured to survive.
import { CURRENT_GRID_ROWS } from './geometry';
import { KNOWN_PROFILES, planFor, type GlyphPlan, type GlyphProfile } from './profiles';

/** What a picture's code was measured to survive: `robust` reads after a resize to a long edge of
 *  960 px and strong recompression, `ordinary` after a resize to a long edge of 1080 px. */
export type ShareClass = 'robust' | 'ordinary';

/** The page a code stands on, in the picture's own pixels: its width, and its height apart from the
 *  code's raster. */
export interface SharePage { width: number; rest: number }

/** A planned code and the class the page lets it claim. */
interface SharePlan { plan: GlyphPlan; survives: ShareClass }

const ROBUST_EDGE = 960;
const ORDINARY_EDGE = 1080;

/** The least a module may keep, in px, after the long edge of its class, for a band of `gridRows`
 *  base rows; null where a profile is not planned at that class. Each line stands one step of band
 *  height back from the last that read through every pipeline of its class at three seeds. */
interface Lines { robust: (gridRows: number) => number | null; ordinary: number | null }

const LINES = new Map<number, Lines>([
  // The ribbon at 12, 6, 4 and 3 px modules; its 2 px modules meet neither class.
  [32, { robust: () => 1.49, ordinary: null }],
  [33, { robust: () => 1.49, ordinary: null }],
  [34, { robust: () => 1.49, ordinary: null }],
  [35, { robust: () => 1.53, ordinary: null }],
  // 3 px modules: a band under 56 rows read one step short of the taller ones' line.
  [37, { robust: (gridRows) => (gridRows < 56 ? 1.2587 : 1.2435), ordinary: 1.0931 }],
  // 4 px modules, at five payload bits to a parity bit and at one.
  [38, { robust: () => 1.2657, ordinary: 1.1465 }],
  [39, { robust: () => 1.089, ordinary: null }],
]);

/** The module of `plan`, in px, after a resize that holds the picture's long edge to `edge`. */
function moduleAfter(plan: GlyphPlan, moduleBase: number, page: SharePage, edge: number): number {
  const height = page.rest + plan.gridRows * moduleBase;
  return moduleBase / plan.profile.div * Math.min(1, edge / Math.max(page.width, height));
}

function meets(plan: GlyphPlan, moduleBase: number, page: SharePage, survives: ShareClass): boolean {
  // A sparse band's equaliser takes every module for the same shape, and its pilots stand on even
  // rows and columns only: a module of a fractional size is drawn a pixel wider on every other
  // column, and such a band does not read even as exported. At an 18 px base cell (the High size)
  // only the 6 px modules of profiles 38 and 39 are whole.
  if (plan.profile.sparse && !Number.isInteger(moduleBase / plan.profile.div)) return false;
  const lines = LINES.get(plan.profile.id);
  const line = survives === 'robust' ? lines?.robust(plan.gridRows) : lines?.ordinary;
  return line !== null && line !== undefined && moduleAfter(plan, moduleBase, page, survives === 'robust' ? ROBUST_EDGE : ORDINARY_EDGE) >= line;
}

/** The code for `payloadLen` bytes on `page` at base cells of `moduleBase` px: the first profile, in
 *  wire order, whose band is robust there, else the first that is ordinary, else null for a payload
 *  no band on that page carries at either class. Wire order puts the ribbon first and the shorter
 *  bands before the taller. */
export function planShare(payloadLen: number, moduleBase: number, page: SharePage): SharePlan | null {
  const plans = KNOWN_PROFILES.map((profile: GlyphProfile) => planFor(payloadLen, profile)).filter((plan): plan is GlyphPlan => plan !== null);
  for (const survives of ['robust', 'ordinary'] as const) {
    const plan = plans.find((candidate) => meets(candidate, moduleBase, page, survives));
    if (plan) return { plan, survives };
  }
  return null;
}

/** The page of a band standing alone, for a caller that lays no page out around its code. */
export function bandAlone(moduleBase: number, width: number): SharePage {
  return { width, rest: -CURRENT_GRID_ROWS * moduleBase };
}
