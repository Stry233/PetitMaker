/** What check() tells a script of a place it built: the audit's findings, the faults the audit does not see, and what an earlier check already said. */
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { isCrossing, isRamp } from '../../../../core/model/catalog/traits';
import { getCatalogItem, isDecoration } from '../../../../state/catalog/catalog';
import { getPlacedObjectSize, hasHalfStep } from '../../../../state/objects/object-geometry';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome } from '../outcome';
import { STEPS4, keyOf, pt } from '../sides';
import type { KitContext } from '../context';

/** The most cells a later check repeats for the faults of one kind it met before. */
const AGAIN_CELLS = 3;

/** The check of one run; `at` is the run's reading of one cell. */
export function createCheck(ctx: KitContext, at: (a: number | Cell, b?: number) => Record<string, unknown>) {
  const { state, region, looked, session, rectOf, invoke } = ctx;

  /** The pieces of the walk in r, largest first: paving and what carries a path over a step or water, joined cell to cell. */
  function walkPieces(r: Rect): Cell[][] {
    const walked = (c: Cell): boolean => {
      const a = at(c);
      if (a.paving !== null) return true;
      const item = typeof a.object === 'string' ? getCatalogItem(a.object) : undefined;
      return item !== undefined && isCrossing(item);
    };
    const cells = r.cells().filter(walked), on = new Set(cells.map(keyOf)), seen = new Set<string>();
    const pieces: Cell[][] = [];
    for (const start of cells) {
      if (seen.has(keyOf(start))) continue;
      const piece: Cell[] = [], stack = [start];
      seen.add(keyOf(start));
      while (stack.length > 0) {
        const c = stack.pop()!;
        piece.push(c);
        for (const d of STEPS4) {
          const n = { x: c.x + d.x, y: c.y + d.y };
          if (on.has(keyOf(n)) && !seen.has(keyOf(n))) { seen.add(keyOf(n)); stack.push(n); }
        }
      }
      pieces.push(piece);
    }
    return pieces.sort((x, y) => y.length - x.length);
  }

  async function check(target: unknown = region): Promise<Outcome> {
    const r = rectOf(target, 'check(r)');
    const result = await invoke('check_build', { x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 }, true);
    looked();
    // A near-symmetry is reported as a count to weigh, since only the designer knows whether the sides were meant to match.
    const findings = result.content.split('\n').map((line) => {
      const m = /^The layout is (\d+)% its own mirror image about the (vertical|horizontal) line (axis[XY] [\d.]+), so it was meant to match, but (\d+) cells do not: (.*)$/.exec(line);
      if (!m) return line;
      const examples = m[5]!.split('; ').slice(0, 3).join('; ');
      return `Near-symmetry (${m[1]}% about ${m[3]}): ${m[4]} cells differ, e.g. ${examples.replace(/\.+$/, '')}. Ignore unless the two sides were meant to match.`;
    });
    // Two faults the audit does not see: a thing standing where a stair is entered, and a thing beside the line of a planned place that is neither on it nor matched across it.
    const solid = [...state().objects.values()].filter((o) => {
      const { w, h } = getPlacedObjectSize(o);
      return o.position.x + w > r.x1 && o.position.x <= r.x2 && o.position.y + h > r.y1 && o.position.y <= r.y2
        && at({ x: Math.floor(o.position.x), y: Math.floor(o.position.y) }).objectId === o.id;
    });
    const mine: string[] = [];
    for (const o of solid) {
      const made = getCatalogItem(o.catalogId);
      if (!made) continue;
      const { w, h } = getPlacedObjectSize(o);
      if (isRamp(made)) {
        const x1 = Math.floor(o.position.x), y1 = Math.floor(o.position.y), x2 = Math.ceil(o.position.x + w) - 1, y2 = Math.ceil(o.position.y + h) - 1;
        const facing = ROTATION_FACING[o.rotation];
        const upDown = h !== w ? h > w : facing === 'south' || facing === 'north';
        const ends = upDown ? [new Rect(x1, y1 - 1, x2, y1 - 1), new Rect(x1, y2 + 1, x2, y2 + 1)]
          : [new Rect(x1 - 1, y1, x1 - 1, y2), new Rect(x2 + 1, y1, x2 + 1, y2)];
        // A landmark at a stair's end is what the stair leads onto, not a thing in its way.
        const inWay = ends.flatMap((e) => e.cells()).map((c) => at(c)).find((a) => typeof a.objectId === 'string' && a.objectId !== o.id && a.fixed === null && !isRamp(getCatalogItem(String(a.object)) ?? made));
        if (inWay) mine.push(`${String(inWay.object)} at (${String(inWay.x)},${String(inWay.y)}) stands where the stair at (${x1},${y1}) is entered: move it off the stair's foot and head.`);
        // A stair is on the line of the place or has its image across it.
        const way = session.line;
        if (way) {
          const centre2 = (t: typeof o): number => {
            const size = getPlacedObjectSize(t);
            return way.upright ? 2 * t.position.x + size.w : 2 * t.position.y + size.h;
          };
          const depth = (t: typeof o): number => (way.upright ? t.position.y : t.position.x);
          const matched = centre2(o) === way.mid2 || solid.some((t) => {
            const other = getCatalogItem(t.catalogId);
            return t !== o && other !== undefined && isRamp(other) && centre2(t) === 2 * way.mid2 - centre2(o) && depth(t) === depth(o);
          });
          if (!matched) mine.push(`The stair at (${o.position.x},${o.position.y}) is neither on the line of the place nor matched by a stair across it: centre it, or give the other side its image.`);
        }
        continue;
      }
      const line = session.line;
      if (!line || isDecoration(o)) continue;
      const mid2 = (t: typeof o): number => {
        const size = getPlacedObjectSize(t);
        return line.upright ? 2 * t.position.x + size.w : 2 * t.position.y + size.h;
      };
      const off = Math.abs(mid2(o) - line.mid2) / 2;
      if (off === 0 || off > 1.5) continue;
      // Half a cell is what a thing of whole cells cannot help where its width and the line differ in parity.
      if (off === 0.5 && !hasHalfStep(made)) continue;
      const level = (t: typeof o): number => (line.upright ? t.position.y : t.position.x);
      const twin = solid.some((t) => t !== o && t.catalogId === o.catalogId && mid2(t) === 2 * line.mid2 - mid2(o) && level(t) === level(o));
      if (!twin) mine.push(`${o.catalogId} at (${o.position.x},${o.position.y}) stands ${off} of a cell off the line of the place with nothing to match it across the line: centred() stands it on the line.`);
    }
    // Water this job made whose outline is a plain rectangle reads as a tank.
    const wet = new Set(session.wet ?? []);
    const seenWet = new Set<string>();
    for (const start of r.cells()) {
      if (!wet.has(keyOf(start)) || seenWet.has(keyOf(start)) || at(start).water === null) continue;
      const body: Cell[] = [], stack = [start];
      seenWet.add(keyOf(start));
      while (stack.length > 0) {
        const c = stack.pop()!;
        body.push(c);
        for (const d of STEPS4) {
          const n = { x: c.x + d.x, y: c.y + d.y };
          if (!seenWet.has(keyOf(n)) && r.contains(n.x, n.y) && at(n).water !== null) { seenWet.add(keyOf(n)); stack.push(n); }
        }
      }
      const box = boundsOf(body);
      if (!box || box.w < 4 || box.h < 4) continue;
      const rim = box.cells().filter((c) => c.x === box.x1 || c.x === box.x2 || c.y === box.y1 || c.y === box.y2);
      if (rim.every((c) => at(c).water !== null)) {
        mine.push(`The water at ${box.toString()} is a plain rectangle: give it an outline with a reason (mere() and lake() draw one, with a planted bank and an island) or it reads as a tank.`);
      }
    }
    // A place of several grounds with no group on any of them is planting round buildings and nothing to do there.
    if (session.line && Object.keys(session.groups ?? {}).length === 0 && state().objects.size > 0) {
      mine.push('No ground of this place has a group people use yet (seats at a table, a swing, a picnic): furnish(g) lays one on a ground, beside what stands there; rows of one plant are not a use.');
    }
    // A length of path that stands apart is told where it comes nearest the walk, since "not joined" alone names no mend.
    const apart = findings.map((l, i) => ({ i, m: /^\d+ path cells near \((\d+),(\d+)\) are not joined to the main network$/.exec(l) })).filter((f) => f.m);
    if (apart.length > 0) {
      const pieces = walkPieces(region);
      const main = pieces[0] ?? [];
      for (const { i, m } of apart) {
        const own = pieces.slice(1).find((p) => p.some((c) => c.x === Number(m![1]) && c.y === Number(m![2])));
        if (!own) continue;
        let from = own[0]!, to = main[0], far = Infinity;
        for (const a of own) {
          for (const b of main) {
            const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
            if (d < far) { far = d; from = a; to = b; }
          }
        }
        if (!to) continue;
        const la = at(from).level, lb = at(to).level;
        const between = new Rect(from.x, from.y, to.x, to.y).cells().filter((c) => !(c.x === from.x && c.y === from.y) && !(c.x === to.x && c.y === to.y));
        const how = between.some((c) => at(c).water !== null) ? 'with water between, so route() between them lays the bridge'
          : la === null || lb === null || la !== lb || between.some((c) => at(c).level !== la) ? 'with a step between, so route() between them lays the stair'
            : 'both on one level, so paving the cells between joins them';
        const gap = far - 1;
        findings[i] += `; it comes nearest the walk at ${pt(from)}, ${gap === 0 ? 'beside' : `${gap} cell${gap === 1 ? '' : 's'} short of`} ${pt(to)}, ${how} (paths join where paving, a stair or a bridge touch side to side)`;
      }
    }
    const clean = (l: string): boolean => /^Nothing to report|^No (issues|faults)|^No fault found/i.test(l);
    const all = [...findings.filter((l) => l.trim() !== '' && !clean(l)), ...mine];
    // A finding is printed in full once in a job; a later check that meets it again counts it, so the same lines are not read ten times over.
    const keyOfLine = (l: string): string => {
      const near = /^Near-symmetry \(\d+% about (axis[XY] [\d.]+)\)/.exec(l);
      if (near) return `near ${near[1]}`;
      const gaps = /^(\S+ along (?:row|column) [xy]=\d+) has uneven gaps/.exec(l);
      if (gaps) return `gaps ${gaps[1]}`;
      return l.replace(/^\d+ path cells near/, 'path cells near').replace(/; it comes nearest the walk at .*$/, '');
    };
    const kindOf = (l: string): [string, string] => (/^Near-symmetry/.test(l) ? ['note on symmetry', 'notes on symmetry']
      : /has uneven gaps/.test(l) ? ['note on spacing', 'notes on spacing']
        : /not joined to the main network/.test(l) ? ['length of path not joined', 'lengths of path not joined']
          : /lead nowhere/.test(l) ? ['path end that leads nowhere', 'path ends that lead nowhere']
            : /door/.test(l) ? ['door and its path', 'doors and their paths']
              : /off the line|neither on the line/.test(l) ? ['thing off the line', 'things off the line']
                : /where the stair/.test(l) ? ['thing in a stair\'s way', 'things in a stair\'s way']
                  : /group people use/.test(l) ? ['place with nothing to do in it', 'places with nothing to do in them']
                    : /plain rectangle|water is in two pieces/.test(l) ? ['fault in the water\'s outline', 'faults in the water\'s outline']
                      : /mirror image/.test(l) ? ['side that does not match its mirror', 'sides that do not match their mirror']
                        : /not centred on it|off the middle of its island/.test(l) ? ['thing off the middle of its bed', 'things off the middle of their beds']
                          : /backs to|turn it round/.test(l) ? ['seat that faces away', 'seats that face away'] : ['other finding', 'other findings']);
    const before = new Set(session.said ?? []);
    const advisory = (l: string): boolean => /^Near-symmetry|has uneven gaps/.test(l);
    const fresh = all.filter((l) => !before.has(keyOfLine(l)));
    // A note met again is passed over; a fault met again is counted, so the place is never called clean while one stands.
    const again = all.filter((l) => before.has(keyOfLine(l)) && !advisory(l));
    session.said = [...before, ...fresh.map(keyOfLine)];
    // A counted fault keeps the first cell its line names, so it is mended from the count without a search for it.
    const counts = new Map<string, { n: number; words: [string, string]; cells: string[] }>();
    for (const l of again) {
      const words = kindOf(l);
      const kind = counts.get(words[0]) ?? { n: 0, words, cells: [] };
      const cell = /\(\d+(?:\.\d+)?,\d+(?:\.\d+)?\)/.exec(l)?.[0];
      if (cell && kind.cells.length < AGAIN_CELLS && !kind.cells.includes(cell)) kind.cells.push(cell);
      counts.set(words[0], { ...kind, n: kind.n + 1 });
    }
    const tally = [...counts.values()].map(({ n, words, cells }) => `${n} ${n > 1 ? words[1] : words[0]}${cells.length > 0 ? ` at ${cells.join(' ')}` : ''}`).join(', ');
    const still = again.length > 0 ? `${again.length} finding${again.length > 1 ? 's' : ''} named by an earlier check still stand${again.length > 1 ? '' : 's'}: ${tally}.` : '';
    const body = all.length === 0 ? findings.filter((l) => l.trim() !== '').join('\n')
      : fresh.length === 0 && again.length === 0 ? 'nothing new and no fault stands; the notes on spacing and symmetry are as an earlier check gave them.'
        : `${fresh.length === 0 ? 'nothing new. ' : ''}${[...fresh, still].filter(Boolean).join('\n')}`;
    return new Outcome({ ok: !result.isError, text: `check ${r.toString()}: ${body}` });
  }

  return check;
}
