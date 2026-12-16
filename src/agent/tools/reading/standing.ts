/* What already stands on a map, as the assistant reads it before it plans: the landmarks the map
 * lays, each by the name the user sees with its cells, its level and how the ground meets its
 * sides, and the buildings, paving and other things already in and beside an area. */
import type { GridState, PlacedObject } from '../../../core/model/types';
import { isLaidLandmark } from '../../../core/model/planet/landmarks';
import { isCoatingItem, isCrossing, isRamp, rampDropLayers } from '../../../core/model/catalog/traits';
import { isBuildableZone } from '../../../core/game/zones';
import { getAllItems, getCatalogItem } from '../../../state/catalog/catalog';
import { doorOf, hasGate, objectElevation, objectRect } from '../../../state/objects/object-geometry';
import type { Locale } from '../../../core/model/locale';
import { localizedName } from '../../../i18n/context';
import { ruleDescription } from '../../../rules/index';
import type { Corners } from '../cells';
import { groundUnder } from './serialize';

type Side = 'north' | 'south' | 'west' | 'east';
const SIDES: readonly Side[] = ['north', 'south', 'west', 'east'];

/** How the ground just outside one side of a landmark stands to the level it is on: `step` where a
 *  row of cells at two heights lies between. */
interface Meets { kind: 'level' | 'lower' | 'higher' | 'water' | 'shore'; by: number; step: boolean }

/** Where a landmark lies to an area: `side` is the area's side it lies on or beyond. */
interface Relation { kind: 'inside' | 'partly' | 'against' | 'near' | 'far'; side?: string; gap: number }

interface FixedReading {
  name: string;
  /** Its name in the interface language, when that is another than `name`. */
  shown?: string;
  rect: Corners;
  level: number;
  sides: Record<Side, Meets>;
  relation?: Relation;
  text: string;
}

/** How far outside an area a thing still counts as beside it. */
const BESIDE = 4;
/** A landmark within this many cells of an area is near it; one with no more than a step row between lies against it. */
const NEAR = 12, AGAINST = 2;
/** The most buildings and pavings one reading lists before it counts the rest. */
const LISTED = 8, PAVINGS = 4;

const box = (r: Corners): string => `(${r.x1},${r.y1})-(${r.x2},${r.y2})`;
const cellsOf = (o: PlacedObject): Corners => {
  const r = objectRect(o);
  return { x1: Math.floor(r.x), y1: Math.floor(r.y), x2: Math.ceil(r.x + r.w) - 1, y2: Math.ceil(r.y + r.h) - 1 };
};
const list = (words: readonly string[]): string => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

let climbs: Set<number> | undefined;
/** Whether one stair of the catalogue climbs `drop` levels. */
export const stairClimbs = (drop: number): boolean => (climbs ??= new Set(getAllItems().filter((i) => isRamp(i)).map((i) => rampDropLayers(i)))).has(drop);

/** The ground outside `side` of `r`, read on the first row out and, where that row is at two heights, on the one beyond it. */
function meets(state: GridState, r: Corners, level: number, side: Side): Meets {
  const row = (d: number): { x: number; y: number }[] => {
    const out: { x: number; y: number }[] = [];
    if (side === 'north' || side === 'south') for (let x = r.x1; x <= r.x2; x++) out.push({ x, y: side === 'north' ? r.y1 - d : r.y2 + d });
    else for (let y = r.y1; y <= r.y2; y++) out.push({ x: side === 'west' ? r.x1 - d : r.x2 + d, y });
    return out;
  };
  const read = (d: number): Map<string, number> => {
    const seen = new Map<string, number>();
    for (const c of row(d)) {
      const g = groundUnder(state, c.x, c.y);
      const key = g.kind === 'off' || (g.kind === 'bare' && !isBuildableZone(g.zone)) ? 'shore'
        : g.kind === 'step' ? 'step' : g.kind === 'water' || g.kind === 'bank' ? 'water'
          : `at ${g.kind === 'mountain' ? g.elevation : 0}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return seen;
  };
  const most = (seen: Map<string, number>): string => [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'shore';
  let found = most(read(1));
  const step = found === 'step';
  for (let d = 2; found === 'step' && d <= 4; d++) found = most(read(d));
  if (found === 'shore' || found === 'water' || found === 'step') return { kind: found === 'water' ? 'water' : 'shore', by: 0, step };
  const by = Number(found.slice(3)) - level;
  return { kind: by === 0 ? 'level' : by < 0 ? 'lower' : 'higher', by: Math.abs(by), step };
}

const meetsText = (m: Meets): string => (m.kind === 'level' ? 'level with it'
  : m.kind === 'water' ? 'water' : m.kind === 'shore' ? 'the shore'
    : `${m.by} level${m.by === 1 ? '' : 's'} ${m.kind}${m.step ? ' behind a step one cell wide' : ''}`);

/** The compass word for where `r` lies from `area`, and the cells between them. */
function relationOf(r: Corners, area: Corners): Relation {
  if (r.x1 >= area.x1 && r.x2 <= area.x2 && r.y1 >= area.y1 && r.y2 <= area.y2) return { kind: 'inside', gap: 0 };
  const dx = r.x2 < area.x1 ? area.x1 - r.x2 - 1 : r.x1 > area.x2 ? r.x1 - area.x2 - 1 : -1;
  const dy = r.y2 < area.y1 ? area.y1 - r.y2 - 1 : r.y1 > area.y2 ? r.y1 - area.y2 - 1 : -1;
  if (dx < 0 && dy < 0) return { kind: 'partly', gap: 0 };
  const ns = dy < 0 ? '' : r.y2 < area.y1 ? 'north' : 'south';
  const ew = dx < 0 ? '' : r.x2 < area.x1 ? 'west' : 'east';
  const gap = Math.max(dx, dy, 0);
  return { kind: gap <= AGAINST ? 'against' : gap <= NEAR ? 'near' : 'far', side: ns && ew ? `${ns}-${ew}` : ns || ew, gap };
}

const relationText = (rel: Relation): string => (rel.kind === 'inside' ? 'inside your area'
  : rel.kind === 'partly' ? 'partly inside your area'
    : rel.kind === 'against' ? `against your area's ${rel.side} side`
      : rel.kind === 'near' ? `${rel.gap} cells ${rel.side} of your area` : `far to the ${rel.side} of your area`);

/** The landmarks `state` lays, each read against `area` when one is given. */
export function fixedLandmarks(state: GridState, area?: Corners | null, locale?: string): FixedReading[] {
  return [...state.objects.values()].filter(isLaidLandmark).flatMap((o) => {
    const item = getCatalogItem(o.catalogId);
    if (!item) return [];
    const name = item.name.en;
    const shown = locale && locale !== 'en' ? localizedName(item.name, locale as Locale) : name;
    const rect = cellsOf(o);
    const level = objectElevation(state, o);
    const sides = Object.fromEntries(SIDES.map((s) => [s, meets(state, rect, level, s)])) as Record<Side, Meets>;
    const relation = area ? relationOf(rect, area) : undefined;
    const groups = new Map<string, Side[]>();
    for (const s of SIDES) groups.set(meetsText(sides[s]), [...(groups.get(meetsText(sides[s])) ?? []), s]);
    const about = groups.size === 1 ? `${[...groups.keys()][0]} on every side`
      : [...groups].map(([says, where]) => `${says} to the ${list(where)}`).join(', ');
    // A side one stair climbs is a way onto it; a level side is walked onto as it is.
    const climbed = SIDES.filter((s) => sides[s].kind === 'lower' && sides[s].step && stairClimbs(sides[s].by));
    const way = climbed.length === 0 ? '' : `; stair(ledge) on ${groups.size === 1 ? 'that step' : `the step to the ${list(climbed)}`} sets the stair that leads onto it`;
    // One far from the area is named with its place alone: its sides matter to a place beside it.
    const size = objectRect(o);
    const text = `${name}${shown !== name ? ` (${shown} to the user)` : ''}: ${size.w}x${size.h} over ${box(rect)} on level ${level}`
      + `${relation ? `, ${relationText(relation)}` : ''}${relation?.kind === 'far' ? '' : `; the ground about it is ${about}${way}`}`;
    return [{ name, ...(shown !== name ? { shown } : {}), rect, level, sides, ...(relation ? { relation } : {}), text }];
  });
}

/** What the rules say of a landmark, in the rule's own words. */
const fixedRule = (): string => ruleDescription('V-LOCK-02') ?? '';

/** The landmarks as the opening of a job reads them: each one's line, what the rules allow on them, and what a place that holds or adjoins one does with it. */
function landmarkLines(state: GridState, area?: Corners | null, locale?: string): string[] {
  const found = fixedLandmarks(state, area, locale);
  if (found.length === 0) return [];
  const used = found.filter((f) => f.relation && f.relation.kind !== 'near' && f.relation.kind !== 'far');
  const about = 'paths lead to its sides, what stands near it turns toward it, and nothing is planned on its cells';
  const use = used.length > 0 ? ` Your area ${used.some((f) => f.relation!.kind !== 'against') ? 'holds' : 'lies against'} the ${list(used.map((f) => f.name))}, so the place is built about it and makes use of it: ${about}.`
    : area ? '' : ` A place that reaches or adjoins one is built about it and makes use of it: ${about}.`;
  return [`Fixed landmarks (${found.length}), already standing. ${fixedRule()}${use}`, ...found.map((f) => `- ${f.text}.`)];
}

/** The side a unit step points to; +y is south on the map. */
const sideOf = (step: { x: number; y: number }): Side => (step.x > 0 ? 'east' : step.x < 0 ? 'west' : step.y > 0 ? 'south' : 'north');

/** What else stands in `area` and within `BESIDE` cells of it (on the whole map without one), landmarks aside: buildings with their doors, paving by material, and the rest counted by kind. */
export function standingLines(state: GridState, area?: Corners | null): string[] {
  const reach = area ? { x1: area.x1 - BESIDE, y1: area.y1 - BESIDE, x2: area.x2 + BESIDE, y2: area.y2 + BESIDE } : null;
  const within = (r: Corners, a: Corners): boolean => r.x1 <= a.x2 && r.x2 >= a.x1 && r.y1 <= a.y2 && r.y2 >= a.y1;
  const homes: string[] = [];
  const paved = new Map<string, { cells: number; x1: number; y1: number; x2: number; y2: number }>();
  const kinds = new Map<string, number>();
  for (const o of state.objects.values()) {
    if (isLaidLandmark(o)) continue;
    const r = cellsOf(o);
    if (reach && !within(r, reach)) continue;
    const item = getCatalogItem(o.catalogId);
    if (!item) continue;
    const outside = area && !within(r, area) ? ', beside your area' : '';
    if (isCoatingItem(item)) {
      const p = paved.get(o.catalogId) ?? { cells: 0, x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 };
      p.cells += (r.x2 - r.x1 + 1) * (r.y2 - r.y1 + 1);
      p.x1 = Math.min(p.x1, r.x1); p.y1 = Math.min(p.y1, r.y1); p.x2 = Math.max(p.x2, r.x2); p.y2 = Math.max(p.y2, r.y2);
      paved.set(o.catalogId, p);
    } else if (hasGate(item)) {
      const { gate, facing } = doorOf(objectRect(o, item), o.rotation);
      homes.push(`${o.catalogId} over ${box(r)}, door ${sideOf(facing)}, its path ends at (${gate.x + facing.x},${gate.y + facing.y})${outside}`);
    } else {
      const kind = isRamp(item) ? 'stair' : isCrossing(item) ? 'bridge' : item.category;
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
  }
  const lines: string[] = [];
  if (homes.length > 0) lines.push(`Buildings (${homes.length}): ${homes.slice(0, LISTED).join('; ')}${homes.length > LISTED ? `; and ${homes.length - LISTED} more` : ''}.`);
  const pavings = [...paved].sort((a, b) => b[1].cells - a[1].cells);
  if (pavings.length > 0) {
    lines.push(`Paving: ${pavings.slice(0, PAVINGS).map(([id, p]) => `${id} on ${p.cells} cells within ${box(p)}`).join('; ')}${pavings.length > PAVINGS ? `; and ${pavings.length - PAVINGS} more kinds` : ''}.`);
  }
  if (kinds.size > 0) lines.push(`Other things: ${[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ')}.`);
  const where = area ? 'in or beside your area' : 'on the map';
  return lines.length > 0 ? [`Already standing ${where}, which the place keeps and builds onto:`, ...lines.map((l) => `- ${l}`)]
    : [`Nothing else stands ${where}.`];
}

/** The whole reading for the opening of a job: the landmarks, then what else already stands. */
export function standingContext(state: GridState, area?: Corners | null, locale?: string): string {
  return [...landmarkLines(state, area, locale), ...standingLines(state, area)].join('\n');
}
