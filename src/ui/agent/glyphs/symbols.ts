/*
 * The filled glyphs the assistant's steps and states wear: one per tool and the few marks that stand
 * beside them, each in a 24-unit box painted in `currentColor`. A named part (`data-p`) is what a
 * loop moves (`motions.ts`); the still drawing is the same with or without the name. A drawing the
 * panel's sprite already has is taken from it by id, so its path data has one owner.
 */
import type { ToolName } from '../../../agent/panel';
import { MASK_CUT, MASK_KEEP } from '../../design/drawing-palette';
import { symbolMarkup, type SpriteId } from '../parts/sprite';

/** Every mask id of the set starts with this, so a drawing shown inline can make its own unique. */
export const MASK_HEAD = 'step-glyph-m-';

const num = (v: number): string => String(Math.round(v * 100) / 100);

/** Path data of a rounded rectangle. */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const x2 = x + w;
  const y2 = y + h;
  return `M ${num(x + r)} ${num(y)} L ${num(x2 - r)} ${num(y)} Q ${num(x2)} ${num(y)} ${num(x2)} ${num(y + r)} L ${num(x2)} ${num(y2 - r)} Q ${num(x2)} ${num(y2)} ${num(x2 - r)} ${num(y2)} L ${num(x + r)} ${num(y2)} Q ${num(x)} ${num(y2)} ${num(x)} ${num(y2 - r)} L ${num(x)} ${num(y + r)} Q ${num(x)} ${num(y)} ${num(x + r)} ${num(y)} Z`;
}

/** Path data of a circle. */
function circle(cx: number, cy: number, r: number): string {
  return `M ${num(cx - r)} ${num(cy)} A ${num(r)} ${num(r)} 0 1 1 ${num(cx + r)} ${num(cy)} A ${num(r)} ${num(r)} 0 1 1 ${num(cx - r)} ${num(cy)} Z`;
}

/** A filled shape; several sub-paths knock holes in one another under even-odd. */
const fill = (d: string, paint = 'currentColor'): string => `<path d="${d}" fill="${paint}" fill-rule="evenodd"/>`;

/** A filled shape whose corners a same-colour stroke rounds. */
const soft = (d: string, w: number, paint = 'currentColor'): string =>
  `<path d="${d}" fill="${paint}" stroke="${paint}" stroke-width="${num(w)}" stroke-linejoin="round"/>`;

/** A chunky round-capped line. */
const line = (d: string, w: number, paint = 'currentColor'): string =>
  `<path d="${d}" fill="none" stroke="${paint}" stroke-width="${num(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** `body` with `holes` (drawn in `MASK_CUT`) knocked out of it. */
const cut = (name: string, holes: string, body: string): string =>
  `<mask id="${MASK_HEAD}${name}"><rect width="24" height="24" fill="${MASK_KEEP}"/>${holes}</mask><g mask="url(#${MASK_HEAD}${name})" data-p="masked">${body}</g>`;

/** Names a group of elements so a loop can address it; a plain group draws nothing of its own. */
const part = (name: string, markup: string): string => `<g data-p="${name}">${markup}</g>`;

/** Names the elements of a flat run of self-closing elements by index, inside the run's one outer group if it has one. */
function named(markup: string, names: Record<number, string>): string {
  const outer = /^(<g [^>]*>)(.*)(<\/g>)$/.exec(markup);
  let i = 0;
  const inner = (outer ? outer[2]! : markup).replace(/<(?:path|circle)\b[^>]*\/>/g, (el) => {
    const name = names[i++];
    return name ? part(name, el) : el;
  });
  return outer ? outer[1]! + inner + outer[3]! : inner;
}

/** A pencil from its point to its blunt end: a pointed barrel, a gap, an end cap. */
function pencil(tx: number, ty: number, ex: number, ey: number, w: number): string {
  const len = Math.hypot(ex - tx, ey - ty);
  const ux = (ex - tx) / len;
  const uy = (ey - ty) / len;
  const h = w / 2 - 0.6;
  const at = (t: number, side: number): string => `${num(tx + ux * t - uy * h * side)} ${num(ty + uy * t + ux * h * side)}`;
  const cone = w * 0.9;
  const band = len - w * 0.62;
  return (
    soft(`M ${num(tx)} ${num(ty)} L ${at(cone, 1)} L ${at(band - 1.5, 1)} L ${at(band - 1.5, -1)} L ${at(cone, -1)} Z`, 1.2) +
    soft(`M ${at(band, 1)} L ${at(len, 1)} L ${at(len, -1)} L ${at(band, -1)} Z`, 1.2)
  );
}

/** A map pin whose point lands on (x, y); `r` is its head's radius. */
function pinPath(x: number, y: number, r: number): string {
  const cy = y - r * 1.5;
  return `M ${num(x)} ${num(y)} C ${num(x - r * 0.36)} ${num(y - r * 0.55)} ${num(x - r)} ${num(cy + r * 0.57)} ${num(x - r)} ${num(cy)} A ${num(r)} ${num(r)} 0 1 1 ${num(x + r)} ${num(cy)} C ${num(x + r)} ${num(cy + r * 0.57)} ${num(x + r * 0.36)} ${num(y - r * 0.55)} ${num(x)} ${num(y)} Z ${circle(x, cy, r * 0.39)}`;
}
const pin = (x: number, y: number, r: number): string => fill(pinPath(x, y, r));

/** A drawing the panel's sprite owns, with the elements a loop moves named by their index in it. */
const carried = (id: SpriteId, parts: Record<number, string> = {}): string => named(symbolMarkup(id, MASK_HEAD), parts);

const ZONE = fill(`${roundRect(2.8, 2.8, 15.8, 15.8, 3.6)} ${roundRect(5.5, 5.5, 10.4, 10.4, 1.5)}`);
const HOUSE = soft('M 3.8 10.6 L 16.6 10.6 L 10.2 4.2 Z', 2.6) + fill(roundRect(4.4, 10.2, 11.6, 9.6, 2.2));
const CORNERS =
  line('M 3.4 9.2 L 3.4 6.4 Q 3.4 3.4 6.4 3.4 L 9.2 3.4', 3.3) +
  line('M 14.8 3.4 L 17.6 3.4 Q 20.6 3.4 20.6 6.4 L 20.6 9.2', 3.3) +
  line('M 20.6 14.8 L 20.6 17.6 Q 20.6 20.6 17.6 20.6 L 14.8 20.6', 3.3) +
  line('M 9.2 20.6 L 6.4 20.6 Q 3.4 20.6 3.4 17.6 L 3.4 14.8', 3.3);
const BRIDGE = soft('M 4.6 14.6 L 19.4 14.6 Q 21 14.6 21 16.2 L 21 20.8 L 15.8 20.8 A 3.8 3.8 0 0 0 8.2 20.8 L 3 20.8 L 3 16.2 Q 3 14.6 4.6 14.6 Z', 1.2);
/** The sprite's undo arrow, moved 1.4 right and 0.9 down so it sits in the middle of the box. */
const UNDO_ARROW = `<g transform="translate(1.4 0.9)">${part('arrow', carried('pw-undo-arrow'))}</g>`;

/** The top sheet of the layers glyph, from its left corner clockwise. */
const SHEET = 'M 4 7.4 L 12 3.2 L 20 7.4 L 12 11.6 Z';
/** Its outline as an open stroke back to the start: a closed stroke drawn in full as one dash is not the same pixels as the stroke undashed. */
const SHEET_EDGE = 'M 4 7.4 L 12 3.2 L 20 7.4 L 12 11.6 L 4 7.4';
/** The outline of a sheet of that glyph whose side corners are at height `y`. */
const sheetAt = (y: number): string => `M 4 ${num(y)} L 12 ${num(y - 4.2)} L 20 ${num(y)} L 12 ${num(y + 4.2)} Z`;
/** How far from the outline of the sheet above a lower sheet is cut away, in units: past the 3.24 at which the last of it outside its near edges lies. */
const SHEET_SHADE = 3.4;
/**
 * A lower sheet of the stack. The still drawing shows its two near edges; the rest of the sheet, its
 * face and its two far edges with butt ends that stay inside the near edges' round ones, is scaled to
 * nothing there and a loop brings it out. That rest lies under a mask that cuts it wherever the sheet
 * above is, margin included, so a sheet that lands hides what is behind it and no surface colour is
 * painted. The mask's cut is the part `<above>shade`.
 */
function lowerSheet(name: string, y: number, above: string, aboveY: number): string {
  const far = `<g data-p="${name}far" transform="scale(0)">${fill(sheetAt(y))}<path d="M 4 ${num(y)} L 12 ${num(y - 4.2)} L 20 ${num(y)}" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/></g>`;
  const id = `${MASK_HEAD}draw-area-${name}`;
  const shade = part(`${above}shade`, soft(sheetAt(aboveY), SHEET_SHADE * 2, MASK_CUT));
  return part(
    name,
    line(`M 4 ${num(y)} L 12 ${num(y + 4.2)} L 20 ${num(y)}`, 2.3) +
      `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="${MASK_KEEP}"/>${shade}</mask><g mask="url(#${id})">${far}</g>`,
  );
}
/** The stack of three sheets: the top one as an outline and a fill of one path, then the two lower ones. */
const SHEETS = part('top', part('edge', line(SHEET_EDGE, 2.2)) + part('fill', fill(SHEET))) + lowerSheet('mid', 11.8, 'top', 7.4) + lowerSheet('low', 15.9, 'mid', 11.8);

/**
 * A band of water 3.8 units deep whose top edge is at `y`, as waves 18 units long and 3.2 high from
 * `from` to `to`. Both ends are 3 plus a whole number of waves, so every such band shows the same
 * water between 3 and 21.
 */
function waveBand(y: number, from: number, to: number): string {
  let top = `M ${from} ${num(y)} Q ${from + 4.5} ${num(y - 3.2)} ${from + 9} ${num(y)}`;
  for (let x = from + 18; x <= to; x += 9) top += ` T ${x} ${num(y)}`;
  let back = `L ${to} ${num(y + 3.8)} Q ${to - 4.5} ${num(y + 7)} ${to - 9} ${num(y + 3.8)}`;
  for (let x = to - 18; x >= from; x -= 9) back += ` T ${x} ${num(y + 3.8)}`;
  return `${top} ${back} Z`;
}
const RIVER_Y = [5.9, 14.1];
/*
 * Each band is five waves long and shows through a window from 3 to 21, so the water can run two
 * waves to the right with water still beyond both edges. The window's two end strips are as tall as
 * a band at rest and rounded, which gives the still bands the round ends of a band drawn alone.
 */
const RIVER = `<mask id="${MASK_HEAD}carve-river"><rect x="3" width="18" height="24" fill="${MASK_KEEP}"/>${RIVER_Y.map((y) => fill(roundRect(2.25, y - 0.75, 19.5, 5.3, 0.75), MASK_KEEP)).join('')}</mask><g mask="url(#${MASK_HEAD}carve-river)">${RIVER_Y.map((y, i) => part(`w${i + 1}`, soft(waveBand(y, -51, 39), 1.5))).join('')}</g>`;

/** A third, smaller star at the thinking glyph's lower left, scaled to nothing: the still drawing has two stars, and the loop lets this one flash. */
const GLINT = `<g data-p="glint" transform="scale(0)">${soft('M 4.8 16.4 L 5.55 18.45 L 7.6 19.2 L 5.55 19.95 L 4.8 22 L 4.05 19.95 L 2 19.2 L 4.05 18.45 Z', 1.2)}</g>`;

/** One glyph per tool, under the tool's own name: a tool without one does not compile. */
const TOOL_GLYPHS: Record<ToolName, string> = {
  // Reading the map
  inspect_region:
    part('glass', fill(`${circle(10.4, 10.4, 7.6)} ${circle(10.4, 10.4, 4.9)}`) + line('M 16.7 16.7 L 19.6 19.6', 3.8)) + fill(roundRect(8.3, 8.3, 4.2, 4.2, 1)),
  get_objects:
    part('b1', fill(circle(5.6, 6, 2.7))) + part('b2', fill(roundRect(3.1, 9.6, 5, 5, 1.4))) + part('b3', soft('M 3.9 19.9 L 7.3 19.9 L 5.6 16.8 Z', 1.7)) +
    part('l1', fill(roundRect(10.6, 4.6, 10.6, 2.8, 1.4))) + part('l2', fill(roundRect(10.6, 10.7, 10.6, 2.8, 1.4))) + part('l3', fill(roundRect(10.6, 16.8, 7.2, 2.8, 1.4))),
  get_selection:
    fill(roundRect(2.8, 2.8, 5.4, 2.8, 1.4)) + fill(roundRect(10.4, 2.8, 5, 2.8, 1.4)) + fill(roundRect(17.6, 2.8, 3.6, 2.8, 1.4)) +
    fill(roundRect(2.8, 2.8, 2.8, 5.4, 1.4)) + fill(roundRect(2.8, 10.4, 2.8, 5, 1.4)) + fill(roundRect(2.8, 17.6, 2.8, 3.6, 1.4)) +
    part('cursor', soft('M 9.6 9.6 L 20.4 13.4 L 15.5 15.5 L 13.4 20.4 Z', 2.4)),
  get_catalog_item:
    fill(roundRect(3.4, 2.8, 3.2, 18.4, 1.6)) +
    part('cover', fill(`${roundRect(8, 2.8, 12.6, 18.4, 2.6)} M 14.3 6.9 L 18 10.5 L 17.1 10.5 L 17.1 14.3 L 11.5 14.3 L 11.5 10.5 L 10.6 10.5 Z`)),
  view_map: carried('pw-snapshot', { 0: 'button', 2: 'lens' }),
  evaluate_map:
    cut(
      'evaluate-map',
      part('star', fill('M 12 5.63 L 13.76 10.29 L 18.73 10.53 L 14.86 13.64 L 16.16 18.44 L 12 15.71 L 7.84 18.44 L 9.14 13.64 L 5.27 10.53 L 10.24 10.29 Z', MASK_CUT)),
      fill(roundRect(3.2, 3.2, 17.6, 17.6, 4.4)),
    ),
  check_build:
    cut('check-build', part('tick', line('M 11 15.6 L 14.4 19 L 20.4 11.4', 7.4, MASK_CUT)), HOUSE) + part('tick', line('M 11 15.6 L 14.4 19 L 20.4 11.4', 3.6)),
  get_annotations:
    cut('get-annotations', fill(circle(6.4, 6.4, 5.4), MASK_CUT), fill(`${roundRect(4.4, 4.4, 17, 17, 3.6)} ${roundRect(7.1, 7.1, 11.6, 11.6, 1.5)}`)) +
    part('pin', fill(circle(6.4, 6.4, 3.8))) + part('l1', fill(roundRect(12.4, 10, 4.4, 2.4, 1.2))) + part('l2', fill(roundRect(9.4, 14.2, 7.4, 2.4, 1.2))),
  set_annotation: cut('set-annotation', part('pen', line('M 9.6 9.6 L 19.4 19.4', 7.8, MASK_CUT)), ZONE) + part('pen', pencil(8.8, 8.8, 20.2, 20.2, 4.8)),
  remove_annotation:
    cut('remove-annotation', fill(circle(16.6, 16.6, 7), MASK_CUT), part('zone', ZONE)) + part('badge', fill(`${circle(16.6, 16.6, 5.5)} ${roundRect(13.5, 15.35, 6.2, 2.5, 1.25)}`)),
  update_plan:
    cut(
      'update-plan',
      [8.2, 13, 17.8].map((y, i) => part(`b${i + 1}`, fill(circle(7.9, y, 1.55), MASK_CUT)) + part(`l${i + 1}`, fill(roundRect(10.8, y - 1.1, i === 2 ? 4.8 : 7, 2.2, 1.1), MASK_CUT))).join(''),
      fill(roundRect(3.4, 2.8, 17.2, 18.4, 3.6)),
    ),

  // The app
  list_app_actions:
    cut(
      'list-app-actions',
      part('k1', fill(circle(8.6, 7.4, 5.2), MASK_CUT)) + part('k2', fill(circle(15.4, 16.6, 5.2), MASK_CUT)),
      fill(roundRect(2.8, 5.9, 18.4, 3, 1.5)) + fill(roundRect(2.8, 15.1, 18.4, 3, 1.5)),
    ) +
    part('k1', fill(circle(8.6, 7.4, 3.8))) + part('k2', fill(circle(15.4, 16.6, 3.8))),
  run_app_action: cut('run-app-action', part('knob', fill(circle(15.6, 12, 3.5), MASK_CUT)), fill(roundRect(2.6, 6.2, 18.8, 11.6, 5.8))),
  suggest_reply: carried('pw-reply-bubble'),
  // A question put to the user is the assistant speaking to them: the reply's bubble.
  ask_user: carried('pw-reply-bubble'),

  // Ground
  paint_terrain: carried('pw-terrain-raise', { 0: 'mound', 1: 'arrow', 2: 'arrow' }),
  carve_river: RIVER,
  erase_terrain:
    part('slab', fill(roundRect(2.6, 13.6, 10.8, 7.6, 2.8))) + part('arrow', fill(roundRect(16.1, 2.8, 3.8, 8.6, 1.9)) + soft('M 14.6 11.2 L 21.4 11.2 L 18 17 Z', 2.4)),
  raise_platform:
    cut(
      'raise-platform',
      part('hole', soft('M 9.5 11 L 14.5 11 L 12 7.9 Z', 1.2, MASK_CUT) + fill(roundRect(10.8, 10.4, 2.4, 4.4, 1.2), MASK_CUT)),
      soft('M 3.5 20.5 L 3.5 17.4 Q 3.5 16 4.9 16 L 6.6 16 L 6.6 7.4 Q 6.6 5.2 8.8 5.2 L 15.2 5.2 Q 17.4 5.2 17.4 7.4 L 17.4 16 L 19.1 16 Q 20.5 16 20.5 17.4 L 20.5 20.5 Z', 1.4),
    ),
  // Three columns standing in one another's shadow: their union is the sprite's one stair outline.
  sculpt_terrace:
    soft('M 3 21 L 3 17.4 Q 3 15.4 5 15.4 L 21 15.4 L 21 21 Z', 1.6) +
    part('s2', soft('M 8.6 21 L 8.6 11.6 Q 8.6 9.6 10.6 9.6 L 21 9.6 L 21 21 Z', 1.6)) +
    part('s3', soft('M 14.2 21 L 14.2 6.4 Q 14.2 4.4 16.2 4.4 L 19 4.4 Q 21 4.4 21 6.4 L 21 21 Z', 1.6)),
  sculpt_wall:
    part('b1', fill(roundRect(3, 2.8, 8.8, 5.2, 1.8))) + part('b2', fill(roundRect(3, 9.2, 8.8, 5.2, 1.8))) + fill(roundRect(3, 15.6, 18.2, 5.6, 1.9)),
  sink_pool:
    part('drop', fill('M 12 2.4 C 13.5 4.7 15.7 6.6 15.7 9.2 A 3.7 3.7 0 0 1 8.3 9.2 C 8.3 6.6 10.5 4.7 12 2.4 Z')) +
    part('basin', soft('M 3.5 20.5 L 3.5 13 Q 3.5 11.7 4.8 11.7 L 5.2 11.7 Q 6.5 11.7 6.5 13 L 6.5 14.4 Q 6.5 16.8 8.9 16.8 L 15.1 16.8 Q 17.5 16.8 17.5 14.4 L 17.5 13 Q 17.5 11.7 18.8 11.7 L 19.2 11.7 Q 20.5 11.7 20.5 13 L 20.5 20.5 Z', 1.4)),
  trim_corner: carried('pw-trim-corner', { 1: 'chip' }),

  // Things
  place_object: carried('pw-object-place'),
  place_set:
    part('table', fill(roundRect(2.6, 8.4, 12.2, 3.2, 1.6)) + fill(roundRect(4, 10.4, 2.8, 10.8, 1.4)) + fill(roundRect(10.6, 10.4, 2.8, 10.8, 1.4))) +
    part('chair', fill(roundRect(18.6, 5, 2.8, 16.2, 1.4)) + fill(roundRect(15.4, 13.2, 6, 2.8, 1.4)) + fill(roundRect(15.4, 13.2, 2.8, 8, 1.4))),
  remove_object: carried('pw-object-remove'),
  rotate_object:
    part('box', fill(roundRect(3, 10.8, 9.8, 9.8, 2.6))) + part('arc', line('M 7 6 A 9.7 9.7 0 0 1 17.2 13', 3) + soft('M 14.5 13.7 L 19.9 12.3 L 18 16.8 Z', 1.8)),
  replace_objects:
    part('a', fill(circle(6, 7.2, 3.3))) + part('to', fill(roundRect(10.6, 5.8, 6, 2.8, 1.4)) + soft('M 16.8 4.5 L 16.8 9.9 L 20.2 7.2 Z', 1.8)) +
    part('from', soft('M 7.2 14.1 L 7.2 19.5 L 3.8 16.8 Z', 1.8) + fill(roundRect(7.4, 15.4, 6, 2.8, 1.4))) + part('b', fill(roundRect(14.8, 13.6, 6.4, 6.4, 1.7))),
  scatter_objects:
    part('t2', fill(circle(12, 7.4, 4.5)) + fill(roundRect(10.7, 10.4, 2.6, 10.8, 1.3))) +
    part('t1', fill(circle(5.5, 13.4, 3.1)) + fill(roundRect(4.4, 15.4, 2.2, 5.8, 1.1))) +
    part('t3', fill(circle(18.5, 13.4, 3.1)) + fill(roundRect(17.4, 15.4, 2.2, 5.8, 1.1))),
  copy_area: part('front', fill(roundRect(8.6, 8.6, 12.6, 12.6, 3.2))) + part('back', line('M 4.4 15 L 4.4 7.2 Q 4.4 4.4 7.2 4.4 L 15 4.4', 3.2)),
  mirror_area:
    soft('M 8.2 5.8 L 8.2 18.2 L 3.6 12 Z', 2) + part('twin', soft('M 15.8 5.8 L 15.8 18.2 L 20.4 12 Z', 2)) +
    fill(roundRect(10.9, 2.6, 2.2, 4.2, 1.1)) + fill(roundRect(10.9, 9.9, 2.2, 4.2, 1.1)) + fill(roundRect(10.9, 17.2, 2.2, 4.2, 1.1)),
  clear_area: carried('pw-clear', { 0: 'lid', 1: 'lid', 2: 'bin' }),
  draw_area: SHEETS,
  run_script: SHEETS,

  // Ways
  build_road:
    cut(
      'build-road',
      part('far', fill(roundRect(10.35, 7.3, 3.3, 4.6, 1.65), MASK_CUT)) + part('near', fill(roundRect(10.1, 14.3, 3.8, 3.95, 1.9), MASK_CUT)),
      fill('M 8.05 5.16 Q 8.9 2.7 11.5 2.7 L 12.5 2.7 Q 15.1 2.7 15.95 5.16 L 20.65 18.84 Q 21.5 21.3 18.9 21.3 L 5.1 21.3 Q 2.5 21.3 3.35 18.84 Z'),
    ),
  lay_route:
    part('a', fill(circle(6, 18, 3.5))) + part('way', line('M 6 15.4 C 6 8.2 18 15.8 18 9.6', 3.4)) + part('b', fill(`${circle(18, 6, 3.7)} ${circle(18, 6, 1.4)}`)),
  find_flat_areas: part('pin', pin(12, 14, 4.6)) + part('ground', fill(roundRect(2.6, 16.2, 18.8, 5, 2.4))),
  find_ramp_sites: part('pin', pin(7.2, 12.6, 4.2)) + part('ground', soft('M 5.4 19 L 19 19 L 19 8.8 Z', 4.4)),
  find_bridge_sites: part('pin', pin(7.2, 12.2, 4)) + part('ground', BRIDGE),
  find_speckle:
    part('pin', pin(7.6, 13.2, 4.4)) + part('d1', fill(circle(17, 5.6, 2.3))) + part('d2', fill(circle(14.2, 11.6, 1.5))) + part('d3', fill(circle(19.2, 12.6, 1.9))) +
    part('d4', fill(circle(18, 19, 1.7))) + part('d5', fill(circle(11.8, 18.2, 2.6))) + part('d6', fill(circle(5.6, 18.6, 2.1))),

  // Techniques, helpers, history
  list_skills:
    part('bulb', fill(circle(7.6, 9.2, 4.9)) + fill(roundRect(5.2, 15, 4.8, 2.6, 1.3)) + fill(roundRect(6, 18.4, 3.2, 2.4, 1.2))) +
    part('l1', fill(roundRect(14.8, 5.4, 6.6, 2.8, 1.4))) + part('l2', fill(roundRect(14.8, 10.4, 6.6, 2.8, 1.4))) + part('l3', fill(roundRect(14.8, 15.4, 4.4, 2.8, 1.4))),
  load_skill: carried('pw-skill', { 0: 'bulb', 1: 'ray', 2: 'ray', 3: 'ray' }),
  delegate_task: carried('pw-subagent', { 0: 'lead', 1: 'lead', 2: 'helper', 3: 'helper' }),
  undo: UNDO_ARROW,
  redo: `<g transform="matrix(-1 0 0 1 24 0)">${UNDO_ARROW}</g>`,
};

/** The marks beside the steps: the model at thought, a rewind, a region. */
const STATE_GLYPHS = {
  // The sprite's spark, brought to the set's optical size; the sprite draws it 22 units wide as a badge.
  thinking: `<g transform="translate(12 12) scale(0.86) translate(-12.25 -11.45)">${carried('pw-badge-spark', { 0: 'big', 1: 'small' })}${GLINT}</g>`,
  rewound: carried('pw-rewind'),
  // A framed landscape, distinct from the camera used for the assistant's map snapshots.
  'attach-picture': line(roundRect(3, 4, 18, 16, 3.6), 3) + fill(circle(8.2, 9.2, 1.8))
    + line('M 4 17 L 8 13.6 L 10.6 15.8 L 15.6 10.8 L 20.6 16', 2.8),
  'region-scope': CORNERS + fill(roundRect(8.5, 8.5, 7, 7, 2.1)),
};

export type GlyphId = ToolName | keyof typeof STATE_GLYPHS;

/** Glyph id to the markup inside its 24-unit symbol. */
export const GLYPH_MARKUP: Readonly<Record<GlyphId, string>> = { ...TOOL_GLYPHS, ...STATE_GLYPHS };
