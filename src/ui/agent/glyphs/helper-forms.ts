/*
 * The forms a helper's mark takes: one bold flat shape per helper, built from circles, half and
 * quarter circles, squares and arcs in the 24-unit box and painted in `currentColor`. A form has named
 * parts, an optional knockout and two loops of its own (scripted timelines, `design/motion/timeline.ts`):
 * one it plays while its helper thinks, its own gesture as a toss, a drop or a rebound, and a quieter one
 * it plays while its helper works. A helper thinks for longer than it works, so the bolder loop is the
 * thinking one. Every thinking loop lasts `THINK_SECONDS` and ends on the pose it began in or on a turn
 * the form looks the same after, so a row of marks thinking comes round together.
 */
import { ANNOTATION_COLORS } from '../../../config/annotation-palette';
import { MASK_CUT } from '../../design/drawing-palette';
import { timeline } from '../../design/motion/timeline';
import type { Key, Loop, Track } from './loop';

interface HelperForm {
  body: string;
  /** Holes cut out of the body: markup in the mask's cut colour, drawn inside the mark's mask. */
  cut?: string;
  work: Loop;
  think: Loop;
}

const num = (n: number): string => String(Math.round(n * 100) / 100);
const INK = 'fill="currentColor"';
const HOLE = `fill="${MASK_CUT}"`;
const part = (name: string, markup: string): string => `<g data-p="${name}">${markup}</g>`;
const disc = (cx: number, cy: number, r: number, paint = INK): string => `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" ${paint}/>`;
const box = (x: number, y: number, w: number, h: number, r: number): string => `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${num(r)}" ${INK}/>`;
/** A filled outline whose corners a same-colour stroke of width `w` rounds; the drawing grows by half of `w`. */
const soft = (d: string, w: number, more = ''): string => `<path d="${d}" ${INK} stroke="currentColor" stroke-width="${w}" stroke-linejoin="round"${more}/>`;
const polar = (r: number, deg: number, cx = 12, cy = 12): string => `${num(cx + r * Math.cos((deg * Math.PI) / 180))} ${num(cy + r * Math.sin((deg * Math.PI) / 180))}`;

/** A loop of one track. */
function one(seconds: number, sel: string, keys: readonly Key[], at?: readonly [number, number]): Loop {
  return { seconds, tracks: [at ? { sel, at, keys } : { sel, keys }] };
}

const sized = (markup: string, k: number): string => (k === 1 ? markup : `<g transform="translate(${num(12 - 12 * k)} ${num(12 - 12 * k)}) scale(${k})">${markup}</g>`);

/**
 * A form drawn at `size`, the scale about the box's centre that brings it to the one optical size the
 * forms share: the diameter, 17.5 units, of the disc that weighs the same, taking a form's weight as
 * the area of its convex hull lightened by how open it is. A full form therefore spans less of the box
 * than a pointed or open one.
 */
function form(size: number, body: string, quiet: Loop, gesture: Loop, cut?: string): HelperForm {
  const base = { body: sized(body, size), work: quiet, think: gesture };
  return cut ? { ...base, cut: sized(cut, size) } : base;
}

const PETALS: readonly (readonly [number, number])[] = [[7.4, 7.4], [16.6, 7.4], [16.6, 16.6], [7.4, 16.6]];
const cloverLively: Loop = {
  seconds: 2,
  tracks: PETALS.map(([x, y], i): Track => {
    const start = 0.1 + i * 0.26;
    return { sel: `p${i}`, at: [x, y], keys: [[start, {}], [start + 0.2, { s: 1.2 }, 'punchy'], [start + 0.62, {}, 'settle']] };
  }),
};

const archLively = one(
  1.9,
  'a',
  [[0.22, { sy: 0.84, sx: 1.05 }], [0.44, { y: -2, sy: 1.04, sx: 0.97 }, 'toss'], [0.66, {}, 'gravity'], [0.76, { sy: 0.88, sx: 1.05 }, 'punchy'], [1.12, {}, 'snap']],
  [12, 21.8],
);

const STAR = Array.from({ length: 16 }, (_, i) => polar(i % 2 ? 5.3 : 9.5, i * 22.5 - 90)).join(' L ');
const starLively = one(2.1, 's', [[0.12, { r: -7 }], [0.5, { r: 45 }, 'snap'], [0.95, { r: 45 }], [0.95, {}], [1.07, { r: -7 }], [1.45, { r: 45 }, 'snap'], [2.1, { r: 45 }]]);

const ringLively: Loop = {
  seconds: 2,
  tracks: [
    { sel: 'hole', keys: [[0.12, {}], [0.5, { s: 0.1 }], [0.72, { s: 0.1 }], [1.1, {}, 'snap']] },
    { sel: 'r', keys: [[0.12, {}], [0.5, { s: 0.92 }], [0.72, { s: 0.92 }], [1.1, {}, 'snap']] },
  ],
};

const glassLively = one(2.2, 'h', [[0.2, { r: -16 }], [0.86, { r: 180 }, 'snap'], [2.2, { r: 180 }]]);

const flowerLively: Loop = {
  seconds: 2.2,
  tracks: [
    { sel: 'f', keys: [[0.1, {}], [1.0, { r: 72 }], [2.2, { r: 72 }]] },
    { sel: 'hole', keys: [[0.1, {}], [0.55, { s: 1.7 }], [1.0, {}, 'settle']] },
  ],
};


const plusLively: Loop = {
  seconds: 2.2,
  tracks: [
    { sel: 'v', keys: [[0.1, {}], [0.4, { sy: 0.4 }], [0.56, { sy: 0.4 }], [0.88, {}, 'snap']] },
    { sel: 'h', keys: [[0.96, {}], [1.26, { sx: 0.4 }], [1.42, { sx: 0.4 }], [1.74, {}, 'snap']] },
  ],
};

const bowLively: Loop = {
  seconds: 2,
  tracks: ['b0', 'b1'].map((sel, i): Track => {
    const start = 0.1 + i * 0.24;
    return { sel, keys: [[start, {}], [start + 0.2, { y: -1.7 }, 'toss'], [start + 0.4, {}, 'gravity'], [start + 0.48, { y: -0.4 }, 'toss'], [start + 0.58, {}, 'gravity']] };
  }),
};

const leafLively = one(2, 'l', [[0.15, {}], [0.52, { sx: -1 }], [0.92, { sx: -1 }], [1.3, {}]]);
const wheelLively = one(2, 'w', [[0.18, { r: -14 }], [0.74, { r: 90 }, 'snap'], [2, { r: 90 }]]);
const TRI: readonly [number, number] = [12, 12.6];
const triLively = one(2.1, 't', [[0.2, { r: -12 }], [0.8, { r: 120 }, 'snap'], [2.1, { r: 120 }]], TRI);
const gemLively = one(2, 'g', [[0.12, {}], [0.4, { sx: 0.1 }, 'accel'], [0.7, {}, 'punchy'], [0.84, {}], [1.1, { sx: 0.1 }, 'accel'], [1.42, {}, 'snap']]);

/** The length of every thinking loop, in seconds. */
const THINK_SECONDS = 1.3;

/** A hop from the foot: a crouch, a toss, a squashed landing and one small rebound. */
const HOP: readonly Key[] = [
  [0.06, {}], [0.2, { sx: 1.1, sy: 0.78 }], [0.42, { y: -4.6, sx: 0.94, sy: 1.1 }, 'toss'], [0.62, {}, 'gravity'],
  [0.7, { sx: 1.1, sy: 0.82 }, 'punchy'], [0.86, { y: -1.3 }, 'toss'], [0.98, {}, 'gravity'],
];
/** The foot a hopping form stands on. */
const FOOT: readonly [number, number] = [12, 21.8];

/** The clover's petals pop outward one after another and bounce back. */
const petalsPop: Loop = timeline({
  seconds: THINK_SECONDS,
  tracks: PETALS.map(([x, y], i): Track => {
    const start = 0.05 + i * 0.14, dx = x < 12 ? -1.7 : 1.7, dy = y < 12 ? -1.7 : 1.7;
    return { sel: `p${i}`, at: [x, y], keys: [[start, {}], [start + 0.16, { x: dx, y: dy, s: 1.25 }, 'toss'], [start + 0.34, {}, 'gravity'], [start + 0.42, { s: 0.88 }, 'punchy'], [start + 0.58, {}, 'bouncy']] };
  }),
});
/** The arch hops on its feet. */
const archHops = timeline(one(THINK_SECONDS, 'a', HOP, FOOT));
/** The star winds back and snaps an eighth of a turn past its place, twice; it looks the same after each. */
const starSnaps = timeline(one(THINK_SECONDS, 's', [
  [0.06, { r: -10, s: 0.92 }], [0.36, { r: 53, s: 1.16 }, 'snap'], [0.52, { r: 45 }, 'bouncy'], [0.52, {}],
  [0.66, { r: -10, s: 0.92 }], [0.96, { r: 53, s: 1.16 }, 'snap'], [1.12, { r: 45 }, 'bouncy'], [THINK_SECONDS, { r: 45 }],
]));
/** The ring bounces like a ball, its hole flattening further than its rim. */
const ringBounces: Loop = timeline({
  seconds: THINK_SECONDS,
  tracks: [
    { sel: 'r', at: FOOT, keys: HOP },
    { sel: 'hole', at: FOOT, keys: [[0.06, {}], [0.2, { sx: 1.3, sy: 0.5 }], [0.44, { y: -4.6, sx: 0.8, sy: 1.25 }, 'toss'], [0.64, {}, 'gravity'], [0.72, { sx: 1.3, sy: 0.55 }, 'punchy'], [0.88, { y: -1.3 }, 'toss'], [1, {}, 'gravity']] },
  ],
});
/** The hourglass is tossed over: half a turn in the air, which leaves it as it stood. */
const glassFlips = timeline(one(THINK_SECONDS, 'h', [[0.08, { r: -12 }], [0.34, { r: 90, y: -3.6, s: 1.06 }, 'toss'], [0.58, { r: 190 }, 'gravity'], [0.74, { r: 180 }, 'bouncy'], [THINK_SECONDS, { r: 180 }]]));
/** The flower twirls one petal on while its eye opens wide and springs shut. */
const flowerTwirls: Loop = timeline({
  seconds: THINK_SECONDS,
  tracks: [
    { sel: 'f', keys: [[0.06, { s: 0.9 }], [0.38, { r: 82, s: 1.16 }, 'snap'], [0.56, { r: 72 }, 'bouncy'], [THINK_SECONDS, { r: 72 }]] },
    { sel: 'hole', keys: [[0.06, {}], [0.36, { s: 1.9 }], [0.64, {}, 'bouncy']] },
  ],
});
/** The plus claps its two bars in turn: each shuts, springs past its length and settles. */
const barsClap: Loop = timeline({
  seconds: THINK_SECONDS,
  tracks: [
    { sel: 'v', keys: [[0.06, {}], [0.22, { sy: 0.45 }, 'punchy'], [0.4, { sy: 1.14 }, 'toss'], [0.56, {}, 'bouncy']] },
    { sel: 'h', keys: [[0.5, {}], [0.66, { sx: 0.45 }, 'punchy'], [0.84, { sx: 1.14 }, 'toss'], [1, {}, 'bouncy']] },
  ],
});
/** The pinwheel winds back and whirls a quarter turn past its place, twice. */
const wheelWhirls = timeline(one(THINK_SECONDS, 'w', [
  [0.06, { r: -16 }], [0.34, { r: 102 }, 'snap'], [0.5, { r: 90 }, 'bouncy'], [0.5, {}],
  [0.64, { r: -16 }], [0.92, { r: 102 }, 'snap'], [1.08, { r: 90 }, 'bouncy'], [THINK_SECONDS, { r: 90 }],
]));
/** The triangle tumbles onto its next side in the air. */
const triTumbles = timeline(one(THINK_SECONDS, 't', [[0.08, { r: -12, sy: 0.9 }], [0.36, { r: 70, y: -3.6 }, 'toss'], [0.6, { r: 127 }, 'gravity'], [0.76, { r: 120 }, 'bouncy'], [THINK_SECONDS, { r: 120 }]], TRI));
/** The diamond jumps and turns edge-on at the top of each of two jumps. */
const gemFlips = timeline(one(THINK_SECONDS, 'g', [
  [0.06, {}], [0.22, { sx: 0.1, y: -2.6 }, 'accel'], [0.4, { sx: 1.1 }, 'punchy'], [0.5, {}],
  [0.62, { sx: 0.1, y: -2.6 }, 'accel'], [0.8, { sx: 1.1 }, 'punchy'], [0.94, {}, 'bouncy'],
]));
/** The leaf flips over in one hop and back in the next. */
const leafFlips = timeline(one(THINK_SECONDS, 'l', [[0.06, {}], [0.28, { sx: -1, y: -2.4 }, 'toss'], [0.46, { sx: -1 }, 'gravity'], [0.62, { sx: -1 }], [0.84, { y: -2.4 }, 'toss'], [1.02, {}, 'gravity']]));
/** The two arches hop one after the other. */
const archesHopInTurn: Loop = timeline({
  seconds: THINK_SECONDS,
  tracks: ['b0', 'b1'].map((sel, i): Track => {
    const start = 0.06 + i * 0.2;
    return { sel, at: [12, 21.4], keys: [[start, {}], [start + 0.1, { sy: 0.86 }], [start + 0.3, { y: -4 }, 'toss'], [start + 0.5, {}, 'gravity'], [start + 0.58, { sy: 0.86 }, 'punchy'], [start + 0.74, {}, 'bouncy']] };
  }),
});

/** The forms in the order helpers take them: every one stays legible at 16 px, and the first five are the least alike. */
const HELPER_FORMS: readonly HelperForm[] = timeline([
  // Clover
  form(
    0.811,
    box(7.4, 7.4, 9.2, 9.2, 0) + PETALS.map(([x, y], i) => part(`p${i}`, disc(x, y, 5.4))).join(''),
    cloverLively,
    petalsPop,
  ),
  // Arch
  form(
    0.886,
    part('a', soft('M 2.8 21.4 L 2.8 11.8 A 9.2 9.2 0 0 1 21.2 11.8 L 21.2 21.4 L 15.6 21.4 L 15.6 11.8 A 3.6 3.6 0 0 0 8.4 11.8 L 8.4 21.4 Z', 0.8)),
    archLively,
    archHops,
  ),
  // Star
  form(0.98, part('s', soft(`M ${STAR} Z`, 1)), starLively, starSnaps),
  // Ring
  form(0.927, part('r', disc(12, 12, 9.8)), ringLively, ringBounces, part('hole', disc(12, 12, 4.4, HOLE))),
  // Hourglass
  form(
    0.862,
    part('h', soft('M 3 3.2 L 21 3.2 A 9 9 0 0 1 3 3.2 Z', 0.8) + soft('M 3 20.8 A 9 9 0 0 1 21 20.8 Z', 0.8)),
    glassLively,
    glassFlips,
  ),
  // Flower
  form(
    0.959,
    part('f', disc(12, 12, 5.2) + [0, 1, 2, 3, 4].map((k) => `<circle cx="${polar(5.6, k * 72 - 90).replace(' ', '" cy="')}" r="4.3" ${INK}/>`).join('')),
    flowerLively,
    flowerTwirls,
    part('hole', disc(12, 12, 2.6, HOLE)),
  ),
  // Plus
  form(0.963, part('h', box(2.4, 8.2, 19.2, 7.6, 1.7)) + part('v', box(8.2, 2.4, 7.6, 19.2, 1.7)), plusLively, barsClap),
  // Pinwheel
  form(
    0.839,
    part('w', [0, 90, 180, 270].map((a) => soft('M 3 11.4 L 3 3 A 8.4 8.4 0 0 1 11.4 11.4 Z', 1.2, ` transform="rotate(${a} 12 12)"`)).join('')),
    wheelLively,
    wheelWhirls,
  ),
  // Triangle, and Diamond after it, with sides bowed outward: straight-sided and fitted to the box they weigh too little beside the full forms.
  form(1.003, part('t', soft('M 12 2 A 31 31 0 0 1 21.18 17.9 A 31 31 0 0 1 2.82 17.9 A 31 31 0 0 1 12 2 Z', 1.4)), triLively, triTumbles),
  form(0.979, part('g', soft('M 12 2.1 A 49 49 0 0 1 21.9 12 A 49 49 0 0 1 12 21.9 A 49 49 0 0 1 2.1 12 A 49 49 0 0 1 12 2.1 Z', 1.2)), gemLively, gemFlips),
  // Leaf
  form(
    0.873,
    part('l', soft('M 12 3 L 21 3 L 21 12 A 9 9 0 0 1 12 21 L 3 21 L 3 12 A 9 9 0 0 1 12 3 Z', 0.8)),
    leafLively,
    leafFlips,
  ),
  // Arches
  form(
    0.898,
    part('b0', soft('M 8 21 L 8 12.2 A 4 4 0 0 1 16 12.2 L 16 21 Z', 0.8)) +
      part('b1', '<path d="M 4.1 21.4 L 4.1 12.2 A 7.9 7.9 0 0 1 19.9 12.2 L 19.9 21.4" fill="none" stroke="currentColor" stroke-width="3.4"/>'),
    bowLively,
    archesHopInTurn,
  ),
]);

/** The form of the helper at place `ordinal` among a run's helpers, counted from 0; past the last form the forms come round again. */
export function helperForm(ordinal: number): HelperForm {
  const count = HELPER_FORMS.length;
  return HELPER_FORMS[((Math.round(ordinal) % count) + count) % count]!;
}

/** The colour of that helper's mark: the plan notes' colours in their order, a helper's area being a zone of the plan. */
export function helperColor(ordinal: number): string {
  const count = ANNOTATION_COLORS.length;
  return ANNOTATION_COLORS[((Math.round(ordinal) % count) + count) % count]!;
}
