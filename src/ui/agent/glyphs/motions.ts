/*
 * The loop of each glyph that moves: scripted timelines (`design/motion/timeline.ts`) over the parts
 * `symbols.ts` names, on the set's curves. Times are seconds. Every loop starts and ends on the still
 * drawing and rests there before it repeats; a glyph without a loop never moves.
 */
import { timeline } from '../../design/motion/timeline';
import type { Key, Loop, Pose, Track } from './loop';
import type { GlyphId } from './symbols';

type At = readonly [number, number];
const track = (sel: string, keys: readonly Key[], at?: At): Track => (at ? { sel, at, keys } : { sel, keys });
const loop = (seconds: number, ...tracks: Track[]): Loop => ({ seconds, tracks });

/** Shrinks to nothing at once, waits, and pops back at `start` seconds. */
const popIn = (sel: string, at: At, start: number): Track => track(sel, [[0.14, { s: 0 }, 'accel'], [start, { s: 0 }], [start + 0.26, {}, 'snap']], at);
/** Draws in to its left end at once, waits, and wipes back out to the right at `start` seconds. */
const wipeIn = (sel: string, at: At, start: number): Track => track(sel, [[0.14, { sx: 0 }, 'accel'], [start, { sx: 0 }], [start + 0.28, {}, 'punchy']], at);
/** One hop of `height` units starting at `start` seconds. */
const hop = (sel: string, start: number, height: number): Track => track(sel, [[start, {}], [start + 0.19, { y: -height }, 'toss'], [start + 0.4, {}, 'gravity']]);
/** Lifts away fading, then falls back into place at `start` seconds with one small bounce. */
const dropIn = (sel: string, start: number, lift: number): Track =>
  track(sel, [[0.2, { y: -lift, o: 0 }, 'accel'], [start, { y: -lift, o: 0 }], [start + 0.04, { y: -lift }], [start + 0.3, {}, 'gravity'], [start + 0.38, { y: -0.5 }, 'toss'], [start + 0.48, {}, 'gravity']]);

const ROWS_OBJECTS = [6, 12.1, 18.4];
const ROWS_PLAN = [8.2, 13, 17.8];
const ROWS_SKILLS = [6.8, 11.8, 16.8];
const SPECKS: readonly At[] = [[17, 5.6], [14.2, 11.6], [19.2, 12.6], [18, 19], [11.8, 18.2], [5.6, 18.6]];
/** The speech bubble swells from its tail and its dots sway: the assistant says something to the user. */
const BUBBLE_SPEAKS = loop(
  1.9,
  track('g[mask]', [[0.22, { s: 0.72 }], [0.56, {}, 'snap']], [7, 21.6]),
  track('mask path', [[0.56, {}], [0.76, { x: 1.4 }], [1, { x: -2.2 }, 'punchy'], [1.34, {}, 'settle']]),
);
const ARROW_WINDS = loop(1.9, track('arrow', [[0.16, { r: 12 }], [0.56, { r: -50 }, 'punchy'], [0.8, { r: -50 }], [1.24, {}, 'settle']], [12, 12.4]));

// Thinking: the two stars never move in step. Inside one loop the big star changes twice and the small one three times.
const BIG: At = [11, 12.4];
const SMALL: At = [19.2, 4.8];
const BIG_BREATHES = track('big', [[0.32, { s: 1.12, r: 16 }], [0.8, { s: 0.84, r: -6 }], [1.2, {}], [1.58, { s: 0.78, r: -18 }], [2.04, { s: 1.08, r: 8 }], [2.36, {}, 'settle']], BIG);
/** The small star goes out and comes back three times: a little lower left and turned, then upper right and larger, then home. */
const SMALL_TWINKLES = track(
  'small',
  [
    [0.06, {}],
    [0.26, { s: 0 }, 'accel'],
    [0.3, { s: 0, x: -1.2, y: 1.8, r: 45 }],
    [0.56, { s: 0.9, x: -1.2, y: 1.8, r: 45 }, 'snap'],
    [0.86, { s: 0.9, x: -1.2, y: 1.8, r: 45 }],
    [1.06, { s: 0, x: -1.2, y: 1.8, r: 45 }, 'accel'],
    [1.1, { s: 0, x: 1, y: -0.8, r: 90 }],
    [1.36, { s: 1.25, x: 1, y: -0.8, r: 90 }, 'snap'],
    [1.66, { s: 1.25, x: 1, y: -0.8, r: 90 }],
    [1.86, { s: 0, x: 1, y: -0.8, r: 90 }, 'accel'],
    [1.9, { s: 0, r: 90 }],
    [2.18, { r: 90 }, 'snap'],
    [2.4, { r: 90 }],
  ],
  SMALL,
);
/** The third star flashes twice between the others' beats: at the lower left, then at the lower right. */
const GLINT_FLASHES: Track = {
  sel: 'glint',
  at: [4.8, 19.2],
  rest: { s: 0 },
  keys: [
    [0.6, { s: 0, r: -45 }],
    [0.84, {}, 'snap'],
    [1, {}],
    [1.2, { s: 0, r: 45 }, 'accel'],
    [1.7, { s: 0, x: 13.8, y: 0.4, r: -45 }],
    [1.94, { s: 0.8, x: 13.8, y: 0.4 }, 'snap'],
    [2.06, { s: 0.8, x: 13.8, y: 0.4 }],
    [2.26, { s: 0, x: 13.8, y: 0.4, r: 45 }, 'accel'],
    [2.4, { s: 0 }],
  ],
};
const THREE_LIGHTS = loop(2.4, BIG_BREATHES, SMALL_TWINKLES, GLINT_FLASHES);

/** Both bands run two waves to the right inside their window and rest there, where the water is the same again. */
const WATER_RUNS = loop(2.1, track('w1', [[0.1, {}], [1.4, { x: 36 }], [2.1, { x: 36 }]]), track('w2', [[0.1, {}], [1.4, { x: 36 }], [2.1, { x: 36 }]]));

// Draw area: the three sheets have the same keys, a beat apart. A sheet lifts off, top one first; later it falls
// 5 units from six tenths of its size, flattens onto its near corner as it hits and springs back, and the sheets
// already under it dip with the hit.
const SHEETS = ['low', 'mid', 'top'] as const;
const HIT_BEAT = 0.38;
const FIRST_HIT = 0.62;
const LIFT_BEAT = 0.1;
const HIT_DIP = 0.6;
const sheetLifts = (i: number): number => 0.05 + (SHEETS.length - 1 - i) * LIFT_BEAT;
const sheetHits = (i: number): number => FIRST_HIT + i * HIT_BEAT;
/** Each sheet's near corner, which it flattens onto. */
const SHEET_FEET: readonly At[] = [[12, 20.1], [12, 16], [12, 11.6]];
function sheetFalls(sel: string, i: number): Track {
  const lift = sheetLifts(i);
  const hit = sheetHits(i);
  const above: Pose = { y: -5, s: 0.6 };
  const keys: Key[] = [
    [lift, {}],
    [lift + 0.1, { y: -1.6, o: 0 }, 'accel'],
    [hit - 0.24, { ...above, o: 0 }],
    [hit - 0.2, above],
    [hit, {}, 'gravity'],
    [hit + 0.08, { sy: 0.78, sx: 1.06, y: HIT_DIP }, 'punchy'],
    [hit + HIT_BEAT, {}, 'bouncy'],
  ];
  for (let later = i + 1; later < SHEETS.length; later++) keys.push([sheetHits(later) + 0.08, { y: HIT_DIP }, 'punchy'], [sheetHits(later) + HIT_BEAT, {}, 'bouncy']);
  return track(sel, keys, SHEET_FEET[i]!);
}
/** The rest of a lower sheet is out from just before sheet `above` lifts off until that sheet hits it: at the hit both are in place, and only then may the lower one move under the mask. */
function farUntilHit(sel: string, above: number): Track {
  const out = sheetLifts(above) - 0.01;
  const back = sheetHits(above);
  return { sel, rest: { s: 0 }, keys: [[out, { s: 0 }], [out, {}], [back, {}], [back, { s: 0 }]] };
}
/** The mask's cut over a lower sheet follows the sheet above it, key for key. */
const SHEETS_FALL = loop(2.3, ...SHEETS.map((sel, i) => sheetFalls(sel, i)), sheetFalls('midshade', 1), sheetFalls('topshade', 2), farUntilHit('lowfar', 1), farUntilHit('midfar', 2));

/** Glyph id to its loop. */
export const GLYPH_LOOPS: Partial<Record<GlyphId, Loop>> = timeline({
  // Reading the map
  inspect_region: loop(1.9, track('glass', [[0.32, { x: -2, y: 1.4 }], [0.5, { x: -2, y: 1.4 }], [0.95, { x: 1.7, y: -1.6 }], [1.12, { x: 1.7, y: -1.6 }], [1.5, {}, 'settle']])),
  // The first row stays, so the glyph is never empty.
  get_objects: loop(
    1.9,
    track('b1', [[0.1, {}], [0.24, { s: 1.3 }, 'punchy'], [0.56, {}, 'settle']], [5.6, ROWS_OBJECTS[0]!]),
    ...ROWS_OBJECTS.slice(1).flatMap((y, i) => [popIn(`b${i + 2}`, [5.6, y], 0.42 + i * 0.26), wipeIn(`l${i + 2}`, [10.6, y], 0.48 + i * 0.26)]),
  ),
  get_selection: loop(2, track('cursor', [[0.35, { x: -3, y: -3 }], [0.5, { x: -3, y: -3 }], [1, { x: 1.3, y: 1.3 }], [1.14, { x: 1.3, y: 1.3 }], [1.5, {}, 'settle']])),
  get_catalog_item: loop(1.9, track('cover', [[0.1, {}], [0.42, { sx: 0.22 }, 'accel'], [0.54, { sx: 0.22 }], [0.95, {}, 'snap']], [8, 12])),
  view_map: loop(
    1.9,
    track('all', [[0.4, {}], [0.5, { s: 0.93 }, 'accel'], [0.84, {}, 'snap']], [12, 13.8]),
    track('button', [[0.3, {}], [0.4, { y: 1.3 }, 'accel'], [0.56, { y: 1.3 }], [0.8, {}, 'snap']]),
    track('lens', [[0.4, {}], [0.5, { s: 0.1 }, 'accel'], [0.62, { s: 0.1 }], [0.88, {}, 'snap']], [12, 13.6]),
  ),
  evaluate_map: loop(1.9, track('star', [[0.16, { s: 0, r: -50 }, 'accel'], [0.42, { s: 0, r: -50 }], [0.86, {}, 'snap']], [12, 12.35])),
  check_build: loop(1.9, track('tick', [[0.22, { d: 0 }, 'accel'], [0.5, { d: 0 }], [0.98, { d: 1 }, 'punchy']])),
  get_annotations: loop(2, popIn('pin', [6.4, 6.4], 0.34), wipeIn('l1', [12.4, 11.2], 0.6), wipeIn('l2', [9.4, 15.4], 0.84)),
  set_annotation: loop(2, track('pen', [[0.28, { r: -9 }], [0.52, { r: 7 }], [0.76, { r: -8 }], [0.98, { r: 5 }], [1.3, {}, 'settle']], [20.2, 20.2])),
  remove_annotation: loop(
    2,
    track('badge', [[0.1, {}], [0.2, { s: 0.82 }], [0.42, {}, 'snap']], [16.6, 16.6]),
    track('zone', [[0.3, {}], [0.62, { s: 0.55, o: 0 }, 'accel'], [1, { s: 0.55, o: 0 }], [1.36, {}, 'snap']], [10.7, 10.7]),
  ),
  update_plan: loop(
    2,
    ...ROWS_PLAN.flatMap((y, i) => {
      const start = 0.4 + i * 0.28;
      return [wipeIn(`l${i + 1}`, [10.8, y], start), track(`b${i + 1}`, [[start, {}], [start + 0.12, { s: 1.6 }, 'punchy'], [start + 0.4, {}, 'settle']], [7.9, y])];
    }),
  ),

  // The app
  list_app_actions: loop(
    2.2,
    track('k1', [[0.1, {}], [0.5, { x: 4.4 }], [1, { x: 4.4 }], [1.4, {}, 'snap']]),
    track('k2', [[0.3, {}], [0.7, { x: -4.4 }], [1.2, { x: -4.4 }], [1.6, {}, 'snap']]),
  ),
  run_app_action: loop(2, track('knob', [[0.12, {}], [0.44, { x: -7.2 }, 'snap'], [1, { x: -7.2 }], [1.32, {}, 'snap']])),
  suggest_reply: BUBBLE_SPEAKS,
  ask_user: BUBBLE_SPEAKS,

  // Ground
  paint_terrain: loop(
    2,
    track('mound', [[0.34, { sy: 0.62 }], [0.5, { sy: 0.62 }], [0.92, {}, 'snap']], [9.4, 21.9]),
    track('arrow', [[0.34, { y: 1.2 }], [0.5, { y: 1.2 }], [0.84, { y: -1.5 }, 'punchy'], [1.04, { y: -1.5 }], [1.4, {}, 'settle']]),
  ),
  erase_terrain: loop(
    2.1,
    track('arrow', [[0.26, { y: -1.2 }], [0.56, { y: 3 }, 'gravity'], [1.1, { y: 3 }], [1.5, {}, 'settle']]),
    track('slab', [[0.5, {}], [0.72, { sy: 0.5 }, 'punchy'], [1.1, { sy: 0.5 }], [1.5, {}, 'settle']], [8, 21.2]),
  ),
  raise_platform: loop(
    2,
    track('masked', [[0.32, { sy: 0.7 }], [0.46, { sy: 0.7 }], [0.9, {}, 'snap']], [12, 21.2]),
    track('hole', [[0.32, { y: 1.2 }], [0.46, { y: 1.2 }], [0.86, { y: -1.5 }, 'punchy'], [1.06, { y: -1.5 }], [1.42, {}, 'settle']]),
  ),
  sculpt_terrace: loop(
    1.9,
    track('s2', [[0.22, { sy: 0.54 }, 'accel'], [0.42, { sy: 0.54 }], [0.76, {}, 'snap']], [12, 21.8]),
    track('s3', [[0.22, { sy: 0.38 }, 'accel'], [0.74, { sy: 0.38 }], [1.08, {}, 'snap']], [12, 21.8]),
  ),
  sculpt_wall: loop(2.1, dropIn('b2', 0.44, 2.2), dropIn('b1', 0.84, 2)),
  sink_pool: loop(
    2,
    track('drop', [[0.14, {}], [0.5, { y: 7, s: 0.7 }, 'gravity'], [0.56, { y: 7.6, s: 0.5, o: 0 }], [0.9, { s: 0, o: 0 }], [0.94, { s: 0 }], [1.3, {}, 'snap']], [12, 8.4]),
    track('basin', [[0.5, {}], [0.62, { y: 0.9 }, 'punchy'], [0.98, {}, 'snap']]),
  ),
  carve_river: WATER_RUNS,
  trim_corner: loop(1.9, track('chip', [[0.16, { x: -0.7, y: 0.7 }], [0.5, { x: 1.7, y: -1.7, o: 0, s: 0.7 }, 'punchy'], [0.92, { o: 0, s: 0.3 }], [1.26, {}, 'snap']], [18.4, 5.6])),

  // Things
  place_object: loop(
    1.9,
    track('all', [[0.2, { sy: 0.88, sx: 1.05 }], [0.44, { y: -2.2 }, 'toss'], [0.68, {}, 'gravity'], [0.78, { sy: 0.84, sx: 1.07 }, 'punchy'], [1.14, {}, 'snap']], [12, 20.5]),
  ),
  place_set: loop(
    2.1,
    track('table', [[0.1, {}], [0.3, { y: -1.8 }, 'toss'], [0.5, {}, 'gravity'], [0.58, { sy: 0.9 }, 'punchy'], [0.8, {}, 'snap']], [8.7, 21.2]),
    track('chair', [[0.7, {}], [0.95, { x: 1.8 }], [1.12, { x: 1.8 }], [1.44, {}, 'snap']]),
  ),
  remove_object: loop(
    2,
    track('g[mask] + path', [[0.1, {}], [0.2, { s: 0.82 }], [0.42, {}, 'snap']], [17.6, 16.6]),
    track('g[mask] > path', [[0.3, {}], [0.62, { s: 0.4, o: 0 }, 'accel'], [1, { s: 0.4, o: 0 }], [1.36, {}, 'snap']], [10, 18.8]),
  ),
  rotate_object: loop(
    2,
    track('box', [[0.24, { r: -12 }], [0.8, { r: 90 }, 'snap'], [2, { r: 90 }]], [7.9, 15.7]),
    track('arc', [[0.24, { r: -9 }], [0.66, { r: 13 }, 'punchy'], [1.1, {}, 'settle']], [7.9, 15.7]),
  ),
  replace_objects: loop(
    2.1,
    track('to', [[0.1, {}], [0.34, { x: 2 }, 'punchy'], [0.7, {}, 'settle']]),
    track('b', [[0.3, {}], [0.46, { s: 1.3 }, 'punchy'], [0.8, {}, 'settle']], [18, 16.8]),
    track('from', [[0.8, {}], [1.04, { x: -2 }, 'punchy'], [1.4, {}, 'settle']]),
    track('a', [[1, {}], [1.16, { s: 1.3 }, 'punchy'], [1.5, {}, 'settle']], [6, 7.2]),
  ),
  // The middle tree stays, so the glyph is never empty.
  scatter_objects: loop(
    2,
    popIn('t1', [5.5, 21.2], 0.36),
    popIn('t3', [18.5, 21.2], 0.62),
    track('t2', [[0.9, {}], [1.04, { s: 1.1 }, 'punchy'], [1.38, {}, 'settle']], [12, 21.2]),
  ),
  copy_area: loop(1.9, track('front', [[0.1, {}], [0.4, { x: -4.2, y: -4.2 }], [0.56, { x: -4.2, y: -4.2 }], [0.96, {}, 'snap']])),
  mirror_area: loop(2, track('twin', [[0.12, {}], [0.5, { sx: -1 }], [0.8, { sx: -1 }], [1.2, {}, 'snap']])),
  clear_area: loop(2, track('lid', [[0.12, {}], [0.42, { r: 19 }, 'punchy'], [0.8, { r: 19 }], [1, {}, 'gravity'], [1.1, { r: 5 }, 'toss'], [1.22, {}, 'gravity']], [19.4, 7.4])),
  draw_area: SHEETS_FALL,
  run_script: SHEETS_FALL,

  // Ways
  build_road: loop(1.9, popIn('near', [12, 16.3], 0.42), popIn('far', [12, 9.6], 0.72)),
  lay_route: loop(
    2,
    track('way', [[0.24, { d: 0 }, 'accel'], [0.44, { d: 0 }], [1, { d: 1 }]]),
    track('b', [[0.18, { s: 0 }, 'accel'], [0.94, { s: 0 }], [1.2, {}, 'snap']], [18, 6]),
    track('a', [[0.3, {}], [0.44, { s: 1.2 }, 'punchy'], [0.7, {}, 'settle']], [6, 18]),
  ),
  find_flat_areas: loop(
    2.4,
    track('pin', [
      [0.1, {}],
      [0.3, { x: -1.8, y: -1.8 }, 'toss'],
      [0.5, { x: -3.6 }, 'gravity'],
      [0.64, { x: -3.6 }],
      [0.88, { y: -2 }, 'toss'],
      [1.12, { x: 3.6 }, 'gravity'],
      [1.26, { x: 3.6 }],
      [1.46, { x: 1.8, y: -1.6 }, 'toss'],
      [1.66, {}, 'gravity'],
    ]),
  ),
  find_ramp_sites: loop(2, track('ground', [[0.2, { s: 0.3 }, 'accel'], [0.4, { s: 0.3 }], [0.86, {}, 'snap']], [19, 21.2]), hop('pin', 0.86, 1.7)),
  find_bridge_sites: loop(2, track('ground', [[0.2, { sx: 0.2 }, 'accel'], [0.4, { sx: 0.2 }], [0.9, {}, 'punchy']], [2.4, 18]), hop('pin', 0.9, 1.7)),
  find_speckle: loop(2.1, hop('pin', 0.1, 1.7), ...SPECKS.map((at, i) => popIn(`d${i + 1}`, at, 0.4 + i * 0.14))),

  // Techniques, helpers, history
  list_skills: loop(
    2,
    track('bulb', [[0.1, {}], [0.3, { s: 1.12 }, 'punchy'], [0.62, {}, 'settle']], [7.6, 12]),
    ...ROWS_SKILLS.map((y, i) => wipeIn(`l${i + 1}`, [14.8, y], 0.4 + i * 0.24)),
  ),
  load_skill: loop(
    2,
    track('ray', [[0.24, { s: 0.55, o: 0 }, 'accel'], [0.56, { s: 0.55, o: 0 }], [0.6, { s: 0.6 }], [0.86, { s: 1.16 }, 'punchy'], [1.3, {}, 'settle']], [12, 10.8]),
    track('bulb', [[0.3, {}], [0.56, { s: 0.9 }], [0.82, { s: 1.1 }, 'punchy'], [1.2, {}, 'settle']], [12, 10.8]),
  ),
  delegate_task: loop(
    2,
    track('helper', [[0.1, {}], [0.42, { x: -7, s: 0.5 }], [0.62, { x: -7, s: 0.5 }], [1, {}, 'snap']], [18.1, 20.8]),
    track('lead', [[0.62, {}], [0.76, { sy: 0.93 }], [1.06, {}, 'snap']], [8.6, 20.8]),
  ),
  undo: ARROW_WINDS,
  redo: ARROW_WINDS,

  // States
  thinking: THREE_LIGHTS,
});
