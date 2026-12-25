/** place_set: lay one furniture set the shared composer makes, as one undo step of ordinary objects. */
import { fnv1a32 } from '../../../core/base/hash';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { DIRECTIONS, type Direction } from '../../../core/grid/directions';
import { cellSet } from '../../../core/grid/grids';
import { rectIntersection, rectWithin, type Rect } from '../../../core/grid/rect';
import type { CommandExecutor } from '../../../core/commands/command-executor';
import type { GridState, MacroCoord, PlacedObject, ValidationError } from '../../../core/model/types';
import { isCoatingItem, isRug, isTable } from '../../../core/model/catalog/traits';
import { FURNISHING_THEMES, type FurnishingTheme } from '../../../config/catalog/furnishing';
import { getCatalogItem, getPlaceableWhere } from '../../../state/catalog/catalog';
import { laidElevation, objectRect, placedFootprint, surfaceElevationAt } from '../../../state/objects/object-geometry';
import { ridersAmong, tableTopRect } from '../../../state/objects/table-top';
import {
  centredIn, composeSet, mirrorPlan, piecesAt, seriesFor, SET_KINDS, setSummary, setSymmetry, type SetKind, type SetPlan,
} from '../../../tools/sets';
import { levelAnchors } from '../../../tools/placement';
import type { AgentToolDeps } from '../deps';
import { argError, capLines, dedupe, formatErrors } from '../feedback';
import { corners } from '../geometry';
import { buildPlaceCmd, placeCommands } from './objects';
import { obj, oneOf, req, str } from '../schema';
import { defineTool } from '../spec';
import { outOfRegionResult, regionGuard, runStrokeBody, strayObject, strayWords, type RegionGuard } from '../stroke';

/** A set opening west or north is laid as the mirror image of one opening east or south, so a pair
 *  opening to opposite sides in mirrored frames is one set and its image, turns of pieces with no
 *  front included. */
const MIRRORED_SIDES: Partial<Record<Direction, { readonly opens: Direction; readonly axis: 'v' | 'h' }>> = {
  west: { opens: 'east', axis: 'v' }, north: { opens: 'south', axis: 'h' },
};

const partOf = (catalogId: string): string => getCatalogItem(catalogId)?.furnishing?.part ?? 'piece';

/** How far round a set's frame, in cells, the furniture already standing gives a set asked for with
 *  no series its series: the reach of one place, so the sets of a terrace match one another. */
const SERIES_REACH = 16;
/** The most other pieces of its series a set's result names. */
const SERIES_SHOWN = 10;

/** The series of `fits` most of the furniture standing within `SERIES_REACH` of `frame` belongs to, the
 *  earlier in `fits` on a tie; undefined where none stands there. `fits` holds only series of the set's
 *  own kind of place, so the furniture of another place nearby never lends it its series. */
function nearbySeries(state: GridState, frame: Rect, fits: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const o of state.objects.values()) {
    const from = getCatalogItem(o.catalogId)?.furnishing?.series;
    if (from === undefined || !fits.includes(from)) continue;
    const r = objectRect(o);
    const near = r.x < frame.x + frame.w + SERIES_REACH && r.x + r.w > frame.x - SERIES_REACH
      && r.y < frame.y + frame.h + SERIES_REACH && r.y + r.h > frame.y - SERIES_REACH;
    if (near) counts.set(from, (counts.get(from) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const id of fits) if ((counts.get(id) ?? 0) > (best === undefined ? 0 : counts.get(best)!)) best = id;
  return best;
}

/** The set's series in words, with the pieces of it the set did not lay, for loose pieces beside it
 *  to match; or why it holds to none. */
function seriesWords(series: string | null, how: 'named' | 'near' | 'drawn', standing: readonly PlacedObject[], theme: FurnishingTheme): string {
  if (series === null) return `Its series: none, since no ${theme} series holds its core; it was filled with plain pieces where the catalog has them.`;
  const used = new Set(standing.map((o) => o.catalogId));
  const rest = getPlaceableWhere((i) => i.furnishing?.series === series && !used.has(i.id)).map((i) => `${i.furnishing!.part} ${i.id}`);
  const why = how === 'near' ? ', as the furniture of this kind of place standing near it' : how === 'drawn' ? ', drawn for this kind of place' : '';
  const shown = rest.slice(0, SERIES_SHOWN).join(', ') + (rest.length > SERIES_SHOWN ? ` and ${rest.length - SERIES_SHOWN} more` : '');
  return `Its series: ${series}${why}. Lay loose pieces beside it (benches, lamps, planters) from ${series} where it has them, else plain ones`
    + `${rest.length > 0 ? `; ${series} also has: ${shown}` : ''}.`;
}

/** The versions of a `kind` set of `theme` opening to `facing`, largest first. Its pieces follow from
 *  the kind, the theme and the series alone, so sets asked alike are alike wherever they stand and
 *  whichever way they open. */
function versionsOf(kind: SetKind, theme: FurnishingTheme, facing: Direction, series?: string): SetPlan[] {
  const image = MIRRORED_SIDES[facing];
  return composeSet({ kind, opens: image?.opens ?? facing, themes: [theme], ...(series !== undefined ? { series } : {}), seed: fnv1a32(`${kind}|${theme}`) })
    .map((plan) => (image ? mirrorPlan(plan, image.axis) : plan));
}

/** The largest whole `kind` set laid over every theme and series, as `kind`'s line in the tool's list. */
function kindLine(kind: SetKind): string {
  let across = 0, along = 0;
  for (const theme of FURNISHING_THEMES) {
    for (const series of [undefined, ...seriesFor(kind, [theme])]) {
      const whole = versionsOf(kind, theme, 'south', series)[0];
      if (whole) [across, along] = [Math.max(across, whole.w), Math.max(along, whole.h)];
    }
  }
  return `${kind}: ${setSummary(kind)}${across > 0 ? `, up to ${across} cells across its axis and ${along} along it` : ''}`;
}

/** `objects` in words, a run of one item said once: `2 seat leisurely-chair at (3,4) (6,4)`. */
function pieceLines(objects: readonly Pick<PlacedObject, 'catalogId' | 'position'>[]): string[] {
  const runs = new Map<string, MacroCoord[]>();
  for (const o of objects) runs.set(o.catalogId, [...runs.get(o.catalogId) ?? [], o.position]);
  return [...runs].map(([id, at]) => `${at.length} ${partOf(id)} ${id} at ${at.map((c) => `(${c.x},${c.y})`).join(' ')}`);
}

/** How many of `items` each key names, as `2 seat, 1 parasol`, in the order the keys first come. */
function tally(items: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const k of items) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${k}`).join(', ');
}

/** Place `o` as `place_object` places it, in a stroke of its own judged as that placement is when it
 *  lands: the object as it stands and the coatings it took up, or the rules that refused it, or the
 *  placement's own refusal of the piece before any rule ran, the map then left as it was. */
function placePiece(
  deps: AgentToolDeps, exec: CommandExecutor, o: PlacedObject,
): { stood: PlacedObject; cleared: number } | { refused: ValidationError[] } | { reason: string } {
  const cmd = buildPlaceCmd(deps, o.catalogId, o.position, o.rotation);
  if (typeof cmd === 'string') return { reason: cmd };
  const state = deps.getState();
  const registry = exec.getRegistry();
  const { commands, cleared } = placeCommands(deps, cmd);
  return exec.transaction({}, (tx) => {
    for (const c of commands) {
      const r = exec.execute(c);
      if (!r.success) { tx.rollback(); return { refused: r.errors }; }
    }
    if (registry.validatePostStroke(state, { firstOnly: true }).length > 0) {
      const refused = registry.validatePostStroke(state);
      tx.rollback();
      return { refused };
    }
    return { stood: state.objects.get(cmd.object.id) ?? cmd.object, cleared };
  });
}

/** What one candidate's pieces did, laid one by one in laying order: the objects that stood, keyed by
 *  the piece, the coatings they took up, and why the rest did not, as lines for the result. */
interface PiecesLaid { stood: Map<string, PlacedObject>; cleared: number; lost: string[] }

/**
 * Lay `wanted` one by one through the ordinary placement, a table before what stands on its top. The
 * set stands on one level, the ground under its first piece that is neither a rug nor on a table (its
 * focal piece where it has one, since a plan lays its rugs first), so a piece whose ground there is
 * another is not placed, nor is one whose table did not stand.
 */
function layPieces(deps: AgentToolDeps, exec: CommandExecutor, wanted: readonly PlacedObject[]): PiecesLaid {
  const riders = ridersAmong(wanted);
  const tableOf = (o: PlacedObject): PlacedObject | undefined =>
    wanted.find((t) => t.id !== o.id && isTable(getCatalogItem(t.catalogId)) && rectWithin(objectRect(o), tableTopRect(t)));
  const stood = new Map<string, PlacedObject>();
  const onLostTable: PlacedObject[] = [], unknown: PlacedObject[] = [];
  const offLevel = new Map<number, PlacedObject[]>(), declined = new Map<string, PlacedObject[]>();
  const errors: ValidationError[] = [];
  const focal = wanted.find((o) => !riders.has(o.id) && !isRug(getCatalogItem(o.catalogId)));
  const level = focal ? laidElevation(deps.getState(), focal) : 0;
  let cleared = 0;
  for (const o of wanted) {
    const table = riders.has(o.id) ? tableOf(o) : undefined;
    if (table && !stood.has(table.id)) { onLostTable.push(o); continue; }
    const ground = laidElevation(deps.getState(), o);
    if (ground !== level) { offLevel.set(ground, [...offLevel.get(ground) ?? [], o]); continue; }
    const placed = placePiece(deps, exec, o);
    if ('stood' in placed) {
      stood.set(o.id, placed.stood);
      cleared += placed.cleared;
    } else if ('reason' in placed) declined.set(placed.reason, [...declined.get(placed.reason) ?? [], o]);
    else if (placed.refused.length > 0) errors.push(...placed.refused);
    else unknown.push(o);
  }
  const missing = wanted.filter((o) => !stood.has(o.id));
  const lost = missing.length === 0 ? [] : [
    `Did not stand: ${pieceLines(missing).join('; ')}.`,
    ...(errors.length > 0 ? formatErrors(errors).split('\n') : []),
    ...[...declined].map(([reason, at]) => `${pieceLines(at).join('; ')}: ${reason}`),
    ...[...offLevel].map(([ground, at]) => `${pieceLines(at).join('; ')}: the ground there is at elevation ${ground} and the set stands at elevation ${level}.`),
    ...(onLostTable.length > 0 ? [`${pieceLines(onLostTable).join('; ')}: their table did not stand.`] : []),
    ...(unknown.length > 0 ? [`${pieceLines(unknown).join('; ')}: the cause could not be found.`] : []),
  ];
  return { stood, cleared, lost };
}

/** Where `plan`, a candidate with outer rings dropped, stands so that each of its pieces keeps its
 *  place in `larger` laid at `largerAt`; null where that would put its frame off the whole cells. */
function keptPlace(plan: SetPlan, larger: SetPlan, largerAt: MacroCoord): MacroCoord | null {
  const first = plan.pieces[0];
  if (!first) return null;
  const same = (a: SetPlan['pieces'][number], b: SetPlan['pieces'][number], dx: number, dy: number): boolean =>
    a.catalogId === b.catalogId && a.rotation === b.rotation && a.x + dx === b.x && a.y + dy === b.y;
  for (const q of larger.pieces) {
    const dx = q.x - first.x, dy = q.y - first.y;
    if (!Number.isInteger(dx) || !Number.isInteger(dy) || !same(first, q, dx, dy)) continue;
    if (plan.pieces.every((p) => larger.pieces.some((r) => same(p, r, dx, dy)))) return { x: largerAt.x + dx, y: largerAt.y + dy };
  }
  return null;
}

/** The set's mirror line in map words, for a path or a mirrored pair to keep to. */
function axisWords(kind: SetKind, opens: Direction, plan: SetPlan, at: MacroCoord): string {
  const column = at.x + (plan.w - 1) / 2, row = at.y + (plan.h - 1) / 2;
  const line = (v: number, along: 'column' | 'row'): string => {
    const before = Math.floor(v), lines = along === 'column' ? 'columns' : 'rows';
    return before === v ? `the middle of ${along} ${v}` : `the line between ${lines} ${before} and ${before + 1}`;
  };
  if (setSymmetry(kind) === 'four') return `it is mirrored about ${line(column, 'column')} and ${line(row, 'row')}`;
  const across = opens === 'north' || opens === 'south' ? line(column, 'column') : line(row, 'row');
  return `its way in is on the ${opens} side and it is mirrored about ${across}`;
}

/** Where `plan` laid at `at` left an odd spare cell of `frame` across its axis, in words, or null: a
 *  set opening the same way in a mirrored frame then stands one cell off its mirror image. */
function oddSpare(plan: SetPlan, at: MacroCoord, frame: Rect, opens: Direction): string | null {
  const acrossX = opens === 'north' || opens === 'south';
  const before = acrossX ? at.x - frame.x : at.y - frame.y;
  const after = acrossX ? frame.x + frame.w - at.x - plan.w : frame.y + frame.h - at.y - plan.h;
  if ((before + after) % 2 === 0) return null;
  const side = after > before ? (acrossX ? 'east' : 'south') : (acrossX ? 'west' : 'north');
  return `An odd spare cell across the set's axis was left on the frame's ${side} side, so a set opening the same way in a mirrored frame `
    + 'stands one cell off its mirror image; give such a pair frames with an even spare across the axis.';
}

/** What a candidate passed over lost: why, and where it left the painted region when that refused it. */
interface Lost { lost: string[]; stray?: string }

/** What a candidate laid whole: the ids its pieces stand as, in laying order, and the coatings they took up. */
interface SetLaid { placed: string[]; cleared: number }

/** Lay `plan` at `at` in its own stroke and keep it only when every piece stood; what it lost otherwise. */
function tryLay(deps: AgentToolDeps, exec: CommandExecutor, guard: RegionGuard | null, plan: SetPlan, at: MacroCoord): { laid: SetLaid } | Lost {
  const wanted = piecesAt(plan, at);
  const stray = guard ? strayObject(guard, wanted) : null;
  if (stray) return { lost: [`This version reaches ${strayWords(stray, guard!)}.`], stray };
  return exec.transaction({}, (tx) => {
    const { stood, cleared, lost } = layPieces(deps, exec, wanted);
    if (lost.length === 0) return { laid: { placed: wanted.map((o) => stood.get(o.id)!.id), cleared } };
    tx.rollback();
    return { lost };
  });
}

/** The pieces of `whole` that `plan`, a smaller version of it, drops, counted by part. */
function dropped(whole: SetPlan, plan: SetPlan): string[] {
  const kept = plan.pieces.map((p) => partOf(p.catalogId));
  return whole.pieces.map((p) => partOf(p.catalogId)).filter((part) => {
    const i = kept.indexOf(part);
    if (i < 0) return true;
    kept.splice(i, 1);
    return false;
  });
}

/** `r` as the corners a call names it by. */
const rectWords = (r: Rect): string => `(${r.x},${r.y})-(${r.x + r.w - 1},${r.y + r.h - 1})`;

/** Up to three frames of `whole`'s size near `anchor`, apart from one another, where the whole set
 *  stands: level open ground as find_flat_areas finds it (paving no obstacle), each then laid in a
 *  trial the map is rolled back from. */
function nearbyFrames(deps: AgentToolDeps, exec: CommandExecutor, guard: RegionGuard | null, whole: SetPlan, anchor: MacroCoord): Rect[] {
  const state = deps.getState();
  const ignore = (o: PlacedObject): boolean => isCoatingItem(getCatalogItem(o.catalogId));
  const levels = [...new Set([surfaceElevationAt(state, anchor.x, anchor.y), 0])];
  const spots = levels.flatMap((elevation) => levelAnchors(state, { w: whole.w + 1, h: whole.h + 1, elevation, ignore }))
    .map((c): Rect => ({ x: c.x, y: c.y, w: whole.w, h: whole.h }))
    .filter((r) => !guard || !strayObject(guard, piecesAt(whole, r)))
    .sort((a, b) => Math.abs(a.x - anchor.x) + Math.abs(a.y - anchor.y) - Math.abs(b.x - anchor.x) - Math.abs(b.y - anchor.y));
  const found: Rect[] = [];
  let trials = 0;
  for (const r of spots) {
    if (found.length === 3 || trials === 12) break;
    if (found.some((f) => Math.abs(f.x - r.x) < r.w && Math.abs(f.y - r.y) < r.h)) continue;
    trials++;
    const stands = exec.transaction({}, (tx) => {
      const tried = tryLay(deps, exec, guard, whole, r);
      tx.rollback();
      return 'laid' in tried;
    });
    if (stands) found.push(r);
  }
  return found;
}

/** Where the whole set stands instead, as one line. */
function nearbyWords(whole: SetPlan, frames: readonly Rect[]): string {
  return frames.length > 0
    ? `Frames of ${whole.w} by ${whole.h} nearby where the whole set stands: ${frames.map(rectWords).join(', ')}.`
    : `No frame of ${whole.w} by ${whole.h} nearby holds the whole set; clear or level ground for it first.`;
}

/** What was asked of a set: its kind, the side it opens to, the frame as given, as cut to the map and
 *  as used (grown where the whole set did not fit), why the whole set did not fit where it did not,
 *  and the line naming the series that hold its core. */
interface SetAsk { kind: SetKind; facing: Direction; asked: Rect; frame: Rect; used: Rect; short: string | null; fitting: string }

/** The result of a set laid: where it stands and its mirror line, its pieces, what it left out and
 *  why, and where its pieces come from. */
function laidWords(
  { kind, facing, asked, frame, used, short, fitting }: SetAsk,
  { whole, attempts }: { whole: SetPlan; attempts: readonly Lost[] },
  { plan, at, cleared, standing }: { plan: SetPlan; at: MacroCoord; cleared: number; standing: readonly PlacedObject[] },
  { theme, how }: { theme: FurnishingTheme; how: 'named' | 'near' | 'drawn' },
): string {
  const notes: string[] = [];
  if (asked.w !== frame.w || asked.h !== frame.h) notes.push(`The frame was cut to the map: ${rectWords(frame)}.`);
  if (used !== frame) notes.push(`The frame ${rectWords(frame)} was too small for the whole set (${whole.w} by ${whole.h}) and was grown to ${rectWords(used)}.`);
  if (plan !== whole) {
    notes.push(`Left out: ${tally(dropped(whole, plan))}. Why: ${short ?? 'a larger version did not stand whole here, so its outer pieces went together.'}`);
    if (attempts.length > 0) notes.push(`What refused the larger version:\n${capLines(attempts[0]!.lost).join('\n')}`);
  }
  const odd = oddSpare(plan, at, used, facing);
  if (odd) notes.push(odd);
  if (cleared > 0) notes.push(`Cleared ${cleared} road tile(s) under its pieces that cannot support them.`);
  const drawn = tally(standing.map((o) => {
    const from = getCatalogItem(o.catalogId)?.furnishing?.series;
    return from ? `from ${from}` : 'of no series';
  }));
  return `Laid the ${kind} set in (${at.x},${at.y})-(${at.x + plan.w - 1},${at.y + plan.h - 1}), ${axisWords(kind, facing, plan, at)}: `
    + `${standing.length} pieces.\n${pieceLines(standing).join('\n')}${notes.length > 0 ? `\n${notes.join('\n')}` : ''}\n`
    + `Its pieces: ${drawn}. ${seriesWords(plan.series, how, standing, theme)}\n${fitting}`;
}

export const placeSetTool = defineTool({
  description: 'Lay one furniture set in one step, composed for you: a focal piece (a table, a fountain, a farm piece), the seats facing it, '
    + 'what stands on its tables, lights, a rug under it, planters and a canopy, mirrored about the line through the focal piece and the side it opens to. '
    + 'Give the frame x1,y1,x2,y2 it may take, the side it opens to (facing, where its way in and its view are), the kind of place it serves (theme), '
    + 'and optionally a series of the game to draw its pieces from. The set is centred in the frame; a frame too small grows from its top-left corner to the whole set where it stands there, else the largest version that stands whole in the frame is laid; '
    + 'sets asked alike are alike, so two in mirrored frames opening to opposite sides mirror each other exactly; '
    + 'the result names what it laid, what it left out and why, its mirror line, its series and the series that hold its core. '
    + 'Its pieces are placed one by one as place_object places them, all on one level, and stand as ordinary objects; the set undoes in one step. '
    + 'Lay sets after the ground and the paving, before the planting round them.',
  input: obj({
    kind: req(oneOf(SET_KINDS, { description: `${SET_KINDS.map(kindLine).join('; ')}.` })),
    ...corners,
    facing: req(oneOf(DIRECTIONS, { description: 'The side the set opens to: its way in, its view, the door path of a house front.' })),
    theme: req(oneOf(FURNISHING_THEMES, { description: 'The kind of place the set serves, which its pieces come from.' })),
    series: str({ description: 'A series id from get_catalog_item or an earlier place_set result that holds the set\'s core; left out, the series of the furniture of this theme standing near the frame is taken where it holds the core, else one of the theme\'s series is drawn.' }),
  }),
  access: 'write',
  example: 'kind: "dining", x1: 12, y1: 8, x2: 18, y2: 12, facing: "south", theme: "cafe"',
  async run(deps, input) {
    const { kind, facing, theme, series } = input;
    const fits = seriesFor(kind, [theme]);
    const fitting = `Series of ${theme} that hold the core of a ${kind} set: ${fits.join(', ') || 'none'}.`;
    if (series !== undefined && !fits.includes(series)) return argError(`series "${series}" cannot hold the core of a ${kind} set of ${theme} pieces. ${fitting}`);
    const { width, height } = deps.getState().template;
    const asked: Rect = {
      x: Math.min(input.x1, input.x2), y: Math.min(input.y1, input.y2),
      w: Math.abs(input.x2 - input.x1) + 1, h: Math.abs(input.y2 - input.y1) + 1,
    };
    const frame = rectIntersection(asked, { x: 0, y: 0, w: width, h: height });
    if (frame.w <= 0 || frame.h <= 0) return argError(`the frame lies off the map, which is ${width} by ${height} cells; give a frame on it.`);
    const near = series === undefined ? nearbySeries(deps.getState(), frame, fits) : undefined;
    const how = series !== undefined ? 'named' : near !== undefined ? 'near' : 'drawn';
    const all = versionsOf(kind, theme, facing, series ?? near);
    if (all.length === 0) return { isError: true, content: `No ${kind} set can be made of ${theme} pieces: the catalog lacks a piece its core needs. Try another theme.` };
    const whole = all[0]!, core = all[all.length - 1]!;
    const versions = all.filter((p) => p.w <= frame.w && p.h <= frame.h);
    // A frame too small for the whole set grows from its top-left corner to the smallest that holds it.
    const grown: Rect | null = whole.w > frame.w || whole.h > frame.h
      ? { x: frame.x, y: frame.y, w: Math.max(frame.w, whole.w), h: Math.max(frame.h, whole.h) }
      : null;
    const exec = deps.getExecutor();
    const guard = regionGuard(deps);
    // What each version tried and passed over lost, largest first.
    const attempts: Lost[] = [];
    // Why the whole set did not fit the frame, with frames nearby where it stands.
    let short: string | null = null;
    const stroke = await runStrokeBody(deps, 'the set', () => {
      const anchor = { x: frame.x, y: frame.y };
      if (grown) {
        const at = centredIn(whole, grown, facing);
        const tried = grown.x + grown.w <= width && grown.y + grown.h <= height ? tryLay(deps, exec, guard, whole, at) : null;
        if (tried && 'laid' in tried) return { plan: whole, at, laid: tried.laid, used: grown };
        const why = !tried ? 'it would leave the map' : tried.stray ? `it would reach ${strayWords(tried.stray, guard!)}` : `it did not stand there: ${tried.lost.slice(0, 2).join(' ').replace(/\.$/, '')}`;
        short = `the whole set needs ${whole.w} by ${whole.h} cells and the frame is ${frame.w} by ${frame.h}; grown from its top-left to ${rectWords(grown)}, ${why}. `
          + nearbyWords(whole, nearbyFrames(deps, exec, guard, whole, anchor));
      }
      const largest = versions[0], largestAt = largest ? centredIn(largest, frame, facing) : anchor;
      for (const plan of versions) {
        // A smaller version drops rings where they stood, so what the larger one laid keeps its place.
        const at = keptPlace(plan, largest!, largestAt) ?? centredIn(plan, frame, facing);
        const tried = tryLay(deps, exec, guard, plan, at);
        if ('laid' in tried) return { plan, at, laid: tried.laid, used: frame };
        attempts.push(tried);
      }
      return { elsewhere: short ?? nearbyWords(whole, nearbyFrames(deps, exec, guard, whole, anchor)) };
    });
    if ('refusal' in stroke) return stroke.refusal;
    if ('elsewhere' in stroke.result) {
      if (versions.length === 0) {
        return { isError: true, content: `Laid nothing: ${stroke.result.elsewhere} Its smallest version needs at least ${core.w} by ${core.h} cells.\n${fitting}` };
      }
      const first = attempts[0]!, last = attempts[attempts.length - 1]!;
      if (!grown && attempts.every((a) => a.stray)) return outOfRegionResult(first.stray!, guard!);
      const why = capLines(dedupe([...first.lost, ...last.lost]));
      return {
        isError: true,
        content: `Laid nothing: not even the core of the ${kind} set (${core.pieces.length} pieces, ${core.w} by ${core.h}) stands whole centred in ${rectWords(frame)}.\n`
          + `${why.join('\n')}\n${stroke.result.elsewhere}\nMove the frame onto open, level ground, or clear what stands there first. ${fitting}`,
      };
    }
    const { plan, at, laid, used } = stroke.result;
    const state = deps.getState();
    const standing = laid.placed.map((id) => state.objects.get(id)).filter((o): o is PlacedObject => !!o);
    deps.onFlash?.([cellSet(PLACEMENT_GRID, standing.flatMap(placedFootprint))]);
    return {
      isError: false,
      content: laidWords(
        { kind, facing, asked, frame, used, short, fitting }, { whole, attempts }, { plan, at, cleared: laid.cleared, standing }, { theme, how },
      ),
      ...(stroke.detail ? { detail: stroke.detail } : {}),
    };
  },
});
