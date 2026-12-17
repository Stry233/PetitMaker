import type { MacroCoord } from '../../../core/model/types';
import type { MazeField } from './maze-endpoints';

interface Site { gate: MacroCoord; inside: MacroCoord; offset: number }
interface Side {
  span: number;
  at(offset: number, depth: number): MacroCoord;
}

const distance = (a: MacroCoord, b: MacroCoord): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** A door belongs to the outer ring, leads directly into a corridor, and has a way to stand outside. */
function sitesOn(field: MazeField, side: Side): Site[] {
  const sites: Site[] = [];
  // Corners have no room directly behind them and belong to neither side's door list.
  for (let offset = 1; offset < side.span - 1; offset++) {
    const gate = side.at(offset, 0);
    const inside = side.at(offset, 1);
    if (field.laid(gate.x, gate.y) && field.walkable(inside.x, inside.y)
      && (field.canEnter?.(gate, side.at(offset, -1), inside) ?? true)) {
      sites.push({ gate, inside, offset });
    }
  }
  return sites;
}

/** All legal entrances, in side order, shared by the editor, the default pair and extra doors. */
export function mazeEntranceSides(field: MazeField): { span: number; sites: Site[] }[] {
  const { origin: { x, y }, dims: { mazeW: w, mazeH: h } } = field;
  const sides: Side[] = [
    { span: h, at: (i, d) => ({ x: x + d, y: y + i }) },
    { span: h, at: (i, d) => ({ x: x + w - 1 - d, y: y + i }) },
    { span: w, at: (i, d) => ({ x: x + i, y: y + d }) },
    { span: w, at: (i, d) => ({ x: x + i, y: y + h - 1 - d }) },
  ];
  return sides.map((side) => ({ span: side.span, sites: sitesOn(field, side) }));
}

/** Balance the entrances across the four sides, then spread openings along each side. The marked
 *  entrance uses one slot and the marked exit keeps its own cell. */
export function extraMazeEntrances(field: MazeField, count: number, entrance: MacroCoord | null, exit: MacroCoord | null): MacroCoord[] {
  const choices = mazeEntranceSides(field).map((side) => ({ ...side, selected: [] as Site[] }));
  let remaining = count;
  if (entrance) {
    for (const side of choices) {
      const marked = side.sites.find(({ gate }) => distance(gate, entrance) === 0);
      if (!marked) continue;
      side.selected.push(marked);
      remaining--;
      break;
    }
  }

  const reserved = [entrance, exit].filter((cell) => cell !== null);
  const extra: MacroCoord[] = [];
  while (extra.length < remaining) {
    let best: { side: typeof choices[number]; site: Site; space: number } | null = null;
    for (const side of choices) {
      if (best && side.selected.length > best.side.selected.length) continue;
      for (const site of side.sites) {
        // Keep a wall between openings, including openings on adjacent sides at corners.
        if (reserved.some((gate) => distance(site.gate, gate) <= 1)) continue;
        const space = Math.min(
          site.offset + 1, side.span - site.offset,
          ...side.selected.map((other) => Math.abs(other.offset - site.offset)),
        ) / side.span;
        if (!best || side.selected.length < best.side.selected.length || space > best.space) best = { side, site, space };
      }
    }
    if (!best) break;
    best.side.selected.push(best.site);
    reserved.push(best.site.gate);
    extra.push(best.site.gate);
  }
  return extra;
}
