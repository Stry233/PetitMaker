/**
 * What a place built by script owes its visitor: a way in to every enclosed part, a way up to every
 * raised part, water with a way round and across, a stop whose road runs through, and removals and
 * levelling that take what the order names. Each runs through the tool the assistant calls.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor as createCommandExecutor } from '../../../../state/executor';
import { createExecutor } from '../../../../agent/exec/executor';
import type { AgentToolDeps } from '../../../../agent/tools';
import { isBridge, isRamp } from '../../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { auditBuild } from '../../../../agent/tools/reading/audit';
import { groundUnder } from '../../../../agent/tools/reading/serialize';
import { ROTATION_FACING, DIR_OFFSETS } from '../../../../core/grid/directions';
import { getPlacedObjectSize } from '../../../../state/objects/object-geometry';
import { makeState, setTerrain } from '../../../_support/map-state';
import { TerrainType, type GridState } from '../../../../core/model/types';
import { terrainCellsUnder } from '../../../../core/grid/footprint';
import { ANCHOR_LANDMARK } from '../../../../core/game/profile';
import { drawShortlist, shortlistContext } from '../../../../agent/tools/reading/shortlist';
import { REMOVE_PAVING_RULE } from '../../../../agent/tools/script/api';
import { buildSystemPrompt } from '../../../../agent/prompts';
import { resultStatus } from '../../../../agent/core/tool-result';

interface Box { x1: number; y1: number; x2: number; y2: number }

function world(box: Box | null, prepare?: (state: GridState) => void, shortlist?: AgentToolDeps['shortlist']) {
  const state = makeState(64, 64);
  prepare?.(state);
  const commands = createCommandExecutor(state, createDefaultRegistry());
  const region: { x: number; y: number }[] = [];
  for (let y = box?.y1 ?? 0; box && y <= box.y2; y++) for (let x = box.x1; x <= box.x2; x++) region.push({ x, y });
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => commands, getRegion: () => region, interfaceLanguage: () => 'en', shortlist };
  const agent = createExecutor(deps);
  let n = 0;
  const run = async (code: string) => agent.execute({ name: 'run_script', args: { code }, callId: `t${n++}` } as never);
  const things = () => [...state.objects.values()];
  const item = (id: string) => getCatalogItem(id);
  const paved = new Set<string>();
  const refresh = () => {
    paved.clear();
    for (const o of things()) if (o.catalogId.startsWith('path-')) paved.add(`${Math.floor(o.position.x)},${Math.floor(o.position.y)}`);
  };
  const crossings = () => things().filter((o) => { const made = item(o.catalogId); return made !== undefined && (isBridge(made) || isRamp(made)); });
  /** Whether a walk on paving, stairs and bridges joins two cells. */
  const walks = (from: { x: number; y: number }, to: { x: number; y: number }): boolean => {
    refresh();
    const step = new Set(paved);
    for (const o of crossings()) for (let y = Math.floor(o.position.y) - 3; y <= Math.floor(o.position.y) + 3; y++) for (let x = Math.floor(o.position.x) - 6; x <= Math.floor(o.position.x) + 6; x++) step.add(`${x},${y}`);
    const seen = new Set([`${from.x},${from.y}`]);
    const queue = [from];
    while (queue.length > 0) {
      const c = queue.shift()!;
      if (c.x === to.x && c.y === to.y) return true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const k = `${c.x + dx},${c.y + dy}`;
        if (step.has(k) && !seen.has(k)) { seen.add(k); queue.push({ x: c.x + dx, y: c.y + dy }); }
      }
    }
    return false;
  };
  const ground = (x: number, y: number) => groundUnder(state, x, y);
  const cells = (b: Box) => {
    const out: { x: number; y: number }[] = [];
    for (let y = b.y1; y <= b.y2; y++) for (let x = b.x1; x <= b.x2; x++) out.push({ x, y });
    return out;
  };
  /** Each placed `id` with the middle of its footprint and the unit step its front looks along. */
  const fronts = (id: string) => things().filter((o) => o.catalogId === id).map((o) => {
    const { w: wide, h: deep } = getPlacedObjectSize(o);
    const step = DIR_OFFSETS[ROTATION_FACING[o.rotation]];
    return { x: o.position.x + wide / 2, y: o.position.y + deep / 2, dx: step.dx, dy: step.dy, faces: ROTATION_FACING[o.rotation] };
  });
  return { state, run, things, crossings, walks, ground, cells, fronts, isPaved: (x: number, y: number) => { refresh(); return paved.has(`${x},${y}`); } };
}

describe('places built by script', () => {
  it('opens a framed square on the side asked and joins it to the edge of the selection', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 32 });
    const done = await w.run("S.c = court(R(12, 12, 28, 26), { open: ['south'] }); approach(S.c, 'south'); print(S.c.centre.cx, S.c.centre.cy);");
    expect(done.isError, done.content).toBe(false);
    const [cx, cy] = done.content.split('\n')[0]!.split(' ').map(Number);
    expect(w.walks({ x: 20, y: 32 }, { x: cx!, y: cy! }), done.content).toBe(true);
  });

  it('gives raised ground a stair, so its top is reached from below', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const done = await w.run("S.t = terrace(R(16, 14, 34, 24), 1, { stair: ['south'] }); print(S.t.text);");
    expect(done.isError, done.content).toBe(false);
    expect(w.ground(25, 18)).toMatchObject({ kind: 'mountain', elevation: 1 });
    expect(w.crossings().length, done.content).toBeGreaterThanOrEqual(1);
    expect(done.content).toMatch(/stair on the south/);
  });

  it('makes a water place with a bank that curves, a bridge, a walk round and a way in', async () => {
    const box = { x1: 10, y1: 8, x2: 33, y2: 39 };
    const w = world(box);
    const done = await w.run('S.l = lake(region); print(S.l.text); print(S.l.centre.cx, S.l.centre.cy, S.l.gates[0].rect.x1, S.l.gates[0].rect.y1, S.l.bays.length);');
    expect(done.isError, done.content).toBe(false);
    const wet = w.cells(box).filter((c) => w.ground(c.x, c.y).kind === 'water');
    expect(wet.length).toBeGreaterThan(60);
    const xs = wet.map((c) => c.x), ys = wet.map((c) => c.y);
    const bounding = (Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1);
    expect(wet.length, 'the water is not a rectangle').toBeLessThan(bounding * 0.85);
    expect(done.content).toMatch(/a bridge across its waist/);
    const [cx, cy, gx, gy, bays] = done.content.split('\n')[1]!.split(' ').map(Number);
    expect(bays).toBe(2);
    expect(w.walks({ x: gx!, y: gy! }, { x: cx!, y: cy! - 2 }), done.content).toBe(true);
    // Both banks are one walk: the mirror image of a bank cell is reached from it.
    const westBank = w.cells(box).find((c) => c.x < 21 && w.isPaved(c.x, c.y) && c.y > 20)!;
    expect(w.walks(westBank, { x: box.x1 + box.x2 - westBank.x, y: westBank.y })).toBe(true);
  });

  it('edges a water place with a fence and climbs a step at its head by a stair', async () => {
    const box = { x1: 10, y1: 6, x2: 33, y2: 46 };
    const w = world(box);
    const done = await w.run('raise(R(10, 6, 33, 11), 1); S.l = lake(R(10, 12, 33, 46), { head: "north" }); print(S.l.text);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/a stair at its north end/);
    expect(w.crossings().some((o) => isRamp(getCatalogItem(o.catalogId)!)), done.content).toBe(true);
    const fenced = w.things().filter((o) => Math.floor(o.position.x) === box.x1 && !o.catalogId.startsWith('path-'));
    expect(fenced.length, 'a fence line down the west side').toBeGreaterThan(10);
  });

  it('runs a stop\'s road the whole length with a bay beside it and stands its shelter on the platform', async () => {
    const box = { x1: 8, y1: 20, x2: 33, y2: 34 };
    const w = world(box);
    const done = await w.run("S.s = stop(region); const sh = find('shelter')[0]; print(S.s.lane.y1, S.s.lane.y2, S.s.bay.cx, S.s.bay.cy, S.s.platform.cx, S.s.platform.cy); print(centred(sh.id, S.s).text);");
    expect(done.isError, done.content).toBe(false);
    const [y1, y2, bx, by, px, py] = done.content.split('\n')[0]!.split(' ').map(Number);
    const surface = (x: number, y: number) => w.things().find((o) => o.catalogId.startsWith('path-') && Math.floor(o.position.x) === x && Math.floor(o.position.y) === y)?.catalogId;
    const lane = surface(box.x1, y1!);
    expect(lane).toBeDefined();
    for (let x = box.x1; x <= box.x2; x++) for (let y = y1!; y <= y2!; y++) expect(surface(x, y), `lane at ${x},${y}`).toBe(lane);
    expect(surface(Math.floor(bx!), Math.floor(by!))).toBe(lane);
    expect(surface(Math.floor(px!), Math.floor(py!))).not.toBe(lane);
    expect(w.walks({ x: box.x1, y: y1! }, { x: Math.floor(px!), y: Math.floor(py!) })).toBe(true);
    expect(done.content).toMatch(/put \S*shelter\S* at/);
  });

  it('makes a waterfall place whose top, pond and way in are one walk', async () => {
    const box = { x1: 8, y1: 8, x2: 41, y2: 34 };
    const w = world(box);
    const done = await w.run('S.c = cascade(region); print(S.c.text); print(S.c.gates[0].rect.x1, S.c.gates[0].rect.y1, S.c.top.x1 + 1, S.c.top.cy);');
    expect(done.isError, done.content).toBe(false);
    const wetAt = (elevation: number) => w.cells(box).some((c) => { const g = w.ground(c.x, c.y); return g.kind === 'water' && g.elevation === elevation; });
    expect(wetAt(1), 'water on the terrace').toBe(true);
    expect(wetAt(0), 'water below').toBe(true);
    expect(w.crossings().length).toBeGreaterThanOrEqual(2);
    const [gx, gy, tx, ty] = done.content.split('\n')[1]!.split(' ').map(Number);
    expect(w.walks({ x: gx!, y: gy! }, { x: tx!, y: Math.floor(ty!) }), done.content).toBe(true);
  });

  it('stands a house on raised ground and joins its door to the way in', async () => {
    const box = { x1: 10, y1: 10, x2: 43, y2: 36 };
    const w = world(box);
    const done = await w.run('const id = find("cabin")[0].id; S.h = home(region, id); print(S.h.text); print(S.h.house.front.x, S.h.house.front.y, S.h.gates[0].rect.x1, S.h.gates[0].rect.y1, S.h.yards.length);');
    expect(done.isError, done.content).toBe(false);
    const [fx, fy, gx, gy, yards] = done.content.split('\n')[1]!.split(' ').map(Number);
    expect(yards).toBe(2);
    expect(w.walks({ x: gx!, y: gy! }, { x: fx!, y: fy! }), done.content).toBe(true);
  });

  it('reads the site and joins several parts to the way in by paths that branch', async () => {
    const box = { x1: 10, y1: 10, x2: 43, y2: 40 };
    const w = world(box);
    const code = 'print(site().text); S.a = court(R(12, 12, 20, 20)); S.b = court(R(32, 12, 40, 20));'
      + ' const p = paths([S.a, S.b, { x: 26, y: 30 }], { from: { x: 26, y: 40 } }); print(p.text); print(p.joined, p.missed);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/level ground at 0/);
    const [joined, missed] = done.content.split('\n').find((l) => /^\d+ \d+$/.test(l))!.split(' ').map(Number);
    expect([joined, missed], done.content).toEqual([3, 0]);
    expect(w.walks({ x: 26, y: 40 }, { x: 16, y: 16 }), done.content).toBe(true);
    expect(w.walks({ x: 26, y: 40 }, { x: 36, y: 16 }), done.content).toBe(true);
  });

  it('plants free ground in groups and leaves paving clear', async () => {
    const box = { x1: 10, y1: 10, x2: 33, y2: 33 };
    const w = world(box);
    const done = await w.run('pave(R(10, 20, 33, 21)); const g = grove(region); print(g.text); print(g.groups);');
    expect(done.isError, done.content).toBe(false);
    const planted = w.things().filter((o) => !o.catalogId.startsWith('path-'));
    expect(planted.length, done.content).toBeGreaterThan(20);
    expect(planted.every((o) => Math.floor(o.position.y) < 20 || Math.floor(o.position.y) > 21)).toBe(true);
  });

  it('composes a place on the line from the way in: a house two steps up at its head, a floor on the line, matched houses on a step each, every door walked to', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const w = world(box);
    const code = 'const hs = find("cabin").filter((h) => fits(h.id, region).length > 0); const p = parts(region.inset(1), 4, { main: hs[0].id }); print(p.text);'
      + ' S.hall = stand(hs[0].id, p.head, { toward: p.front, tiers: 2 }); print(S.hall.text); S.sq = plaza(p.middle);'
      + ' const [a, b] = p.twins[0]; S.h1 = stand(hs[1].id, a, { toward: p.walk }); S.h2 = stand(hs[2].id, b, { toward: p.walk }); print(S.h1.text);'
      + ' const made = paths([S.hall, S.sq, S.h1, S.h2], { trunk: p }); print(made.text);'
      + ' print("grounds", p.length, p.front, a.x1 + b.x2 === p.walk.x1 + p.walk.x2, a.y1 === b.y1 && a.y2 === b.y2, p.middle.x1 + p.middle.x2 === p.walk.x1 + p.walk.x2);'
      + ' print("doors", S.hall.front.x, S.hall.front.y, S.h1.front.x, S.h1.front.y, S.h2.front.x, S.h2.front.y, p.walk.x1, p.walk.y2, at(S.hall.front).level, at(S.h1.front).level, p.walk.x1 + p.walk.x2);'
      + ' print(check(region).text);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content.split('\n').find((l) => l.startsWith('grounds')), done.content).toBe('grounds 4 south true true true');
    const [hx, hy, ax, ay, bx, by, wx, wy, top, low, line] = done.content.split('\n').find((l) => l.startsWith('doors'))!.split(' ').slice(1).map(Number);
    // The main thing stands two steps above the walk and each house of the pair one, so the place is not flat.
    expect([top, low], done.content).toEqual([2, 1]);
    const way = { x: wx!, y: wy! };
    for (const door of [{ x: hx!, y: hy! }, { x: ax!, y: ay! }, { x: bx!, y: by! }]) expect(w.walks(way, door), done.content).toBe(true);
    // The matched houses stand as mirror images across the walk, door to door.
    expect([ay, ax! + bx!], done.content).toEqual([by, line]);
    expect(done.content).not.toMatch(/no path to its door|beside the middle|half a cell (north|south|east|west) of the middle/);
  });

  it('lays water alike on both sides of its line, and the walk up the line goes round it to the head', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const w = world(box);
    const code = 'const p = parts(region.inset(1), 2); S.top = terrace(p.head); S.w = mere(p.middle); print(S.w.text);'
      + ' let odd = 0, wet = 0; const r = p.middle; for (const c of r.cells()) { const here = at(c).water !== null, there = at(r.x1 + r.x2 - c.x, c.y).water !== null; if (here) wet++; if (here !== there) odd++; }'
      + ' const made = paths([S.top, S.w], { trunk: p }); print(made.text);'
      + ' const g = S.top.gates[0].rect; print("water", wet, odd, S.w.shore.length, made.missed, p.walk.x1, p.walk.y2, g.x1, g.y1);'
      + ' print(check(region).text);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/water with a free outline/);
    const [wet, odd, shore, missed, wx, wy, gx, gy] = done.content.split('\n').find((l) => l.startsWith('water'))!.split(' ').slice(1).map(Number);
    expect(wet, done.content).toBeGreaterThan(40);
    expect([odd, missed], done.content).toEqual([0, 0]);
    expect(shore, done.content).toBeGreaterThan(0);
    expect(w.walks({ x: Math.floor(wx!), y: wy! }, { x: Math.floor(gx!), y: Math.floor(gy!) }), done.content).toBe(true);
    expect(done.content).not.toMatch(/lead nowhere/);
  });

  it('plans stepped ground from its levels: matched grounds on each, and a walk that climbs every step', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const w = world(box);
    const code = 'raise(region.top(26), 1); raise(region.top(13), 2); const p = parts(region.inset(1), 5); print(p.text);'
      + ' const flat = (g) => new Set(g.cells().map((c) => at(c).level)).size === 1;'
      + ' const alike = p.twins.every(([a, b]) => a.y1 === b.y1 && a.h === b.h && a.w === b.w && a.x1 - region.x1 === region.x2 - b.x2 && flat(a) && flat(b) && at(a.x1, a.y1).level === at(b.x1, b.y1).level);'
      + ' const made = paths([], { trunk: p }); print(made.text);'
      + ' print("plan", p.twins.length, alike ? 1 : 0, new Set(p.twins.map(([a]) => at(a.x1, a.y1).level)).size, Math.floor(p.walk.x1), p.walk.y1, p.walk.y2);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/planned from what is there/);
    const [pairs, alike, levels, wx, wy1, wy2] = done.content.split('\n').find((l) => l.startsWith('plan'))!.split(' ').slice(1).map(Number);
    expect(pairs, done.content).toBeGreaterThanOrEqual(2);
    expect([alike, levels], done.content).toEqual([1, 2]);
    expect(w.walks({ x: wx!, y: wy1! }, { x: wx!, y: wy2! }), done.content).toBe(true);
  });

  it('plans a site with water on its line as matched grounds on the two banks, and names a ground left as lawn', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const w = world(box);
    const code = 'const [, canal] = region.cols("*", 4, "*"); water(canal); const p = parts(region.inset(1), 5); print(p.text);'
      + ' const dry = p.twins.every(([a, b]) => [...a.cells(), ...b.cells()].every((c) => at(c).water === null) && a.x1 - region.x1 === region.x2 - b.x2 && a.y1 === b.y1);'
      + ' const [a, b] = p.twins[0]; const c1 = court(a), c2 = court(b);'
      + ' print("banks", p.twins.length, dry ? 1 : 0, p.walk === null ? 1 : 0, c1.ok && c2.ok ? 1 : 0);'
      + ' print(grove(a).text); if (p.twins[1]) print("second " + grove(p.twins[1][0]).text);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/water lies on the line/);
    const [pairs, dry, noWalk, courts] = done.content.split('\n').find((l) => l.startsWith('banks'))!.split(' ').slice(1).map(Number);
    expect(pairs, done.content).toBeGreaterThanOrEqual(2);
    expect([dry, noWalk, courts], done.content).toEqual([1, 1, 1]);
    expect(done.content.split('\n').find((l) => l.startsWith('grove'))!).not.toMatch(/nothing yet but its frame/);
    expect(done.content.split('\n').find((l) => l.startsWith('second'))!).toMatch(/nothing yet but its frame/);
  });

  it('names a thing set beside the line of a planned place, and not one stood on the line', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const build = 'const p = parts(region.inset(1), 4); S.sq = plaza(p.middle); const f = find("fountain")[0];';
    const on = await world(box).run(build + ' centred(f.id, S.sq); print(check(region).text);');
    expect(on.isError, on.content).toBe(false);
    expect(on.content).not.toMatch(/off the line of the place/);
    const off = await world(box).run(build + ' put(f.id, S.sq.centre.x1 + 1, S.sq.centre.y1); print(check(region).text);');
    expect(off.isError, off.content).toBe(false);
    expect(off.content).toMatch(/off the line of the place/);
  });

  it('furnishes raised ground on both sides of the line alike, a pair of grounds with one kind of group, and other grounds with another', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const w = world(box);
    const code = 'const houses = find("cabin"); const p = parts(region.inset(1), 5, { main: houses[0].id });'
      + ' S.hall = stand(houses[0].id, p.head, { toward: p.front, tiers: 2 }); const top = furnish(S.hall); print(top.text);'
      + ' const [a, b] = p.twins[0]; const fa = furnish(a), fb = furnish(b); print(fa.text); print(fb.text);'
      + ' print("groups", top.ok ? 1 : 0, fa.ok && fb.ok ? 1 : 0, fa.kind === fb.kind ? 1 : 0, fa.kind !== top.kind ? 1 : 0);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/and the same at .* across the line/);
    expect(done.content.split('\n').find((l) => l.startsWith('groups')), done.content).toBe('groups 1 1 1 1');
  });

  it('lays no group on the ground before a house door, even where that is the only clear ground', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const code = 'const houses = find("cabin"); const p = parts(region.inset(1), 3, { main: houses[0].id }); const [a] = p.twins[0];'
      + ' const h = stand(houses[0].id, a, { toward: p.walk }).house; const dx = h.front.x - h.door.x, dy = h.front.y - h.door.y;'
      + ' const xs = [h.front.x - 3 * dy, h.front.x + 4 * dx + 3 * dy], ys = [h.front.y - 3 * dx, h.front.y + 4 * dy + 3 * dx];'
      + ' const f = furnish(R(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))); print(f.text);'
      + ' let open = 0; for (let k = 0; k < 4; k++) if (at({ x: h.front.x + dx * k, y: h.front.y + dy * k }).object === null) open++;'
      + ' print("door", h.ok ? 1 : 0, open);';
    const done = await world(box).run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content.split('\n').find((l) => l.startsWith('door')), done.content).toBe('door 1 4');
  });

  it('names a place of several grounds that holds no group people use, and not one that has been furnished', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const build = 'const houses = find("cabin"); const p = parts(region.inset(1), 3, { main: houses[0].id }); S.hall = stand(houses[0].id, p.head, { toward: p.front });';
    const empty = await world(box).run(build + ' print(check(region).text);');
    expect(empty.isError, empty.content).toBe(false);
    expect(empty.content).toMatch(/No ground of this place has a group people use yet/);
    const used = await world(box).run(build + ' print(furnish(S.hall).text); print(check(region).text);');
    expect(used.isError, used.content).toBe(false);
    expect(used.content).not.toMatch(/No ground of this place has a group people use yet/);
  });

  it('names water made as a plain rectangle, and not water with a drawn outline', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const plain = await world(box).run('water(region.inset(14), { plain: true }); print(check(region).text);');
    expect(plain.isError, plain.content).toBe(false);
    expect(plain.content).toMatch(/plain rectangle/);
    const drawn = await world(box).run('mere(region.inset(8)); print(check(region).text);');
    expect(drawn.isError, drawn.content).toBe(false);
    expect(drawn.content).not.toMatch(/plain rectangle/);
  });

  it('draws water asked for over a large rectangle with a form unless the script asks for the plain rectangle', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const formed = await world(box).run('const w = water(region.inset(12)); print(w.text); print(check(region).text);');
    expect(formed.isError, formed.content).toBe(false);
    expect(formed.content).toMatch(/drawn with a form/);
    expect(formed.content).not.toMatch(/plain rectangle/);
    const pooled = await world(box).run('const w = pool(region.inset(12)); print(w.text); print(check(region).text);');
    expect(pooled.isError, pooled.content).toBe(false);
    expect(pooled.content).toMatch(/drawn with a form/);
  });

  it('declines wild planting off ground named wild, and takes a little of it on such ground', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const code = 'const id = "decoration-wildgrass"; const off = plant(R(20, 20, 23, 21), id); print("off", off.ok ? 1 : 0, off.text);'
      + ' const one = put(id, 30, 30); print("one", one.ok ? 1 : 0); print("named", wild(R(20, 20, 27, 27)).ok ? 1 : 0, wild(region).ok ? 1 : 0);'
      + ' const few = plant(R(20, 20, 22, 21), id); print("few", few.ok ? 1 : 0); const more = plant(R(20, 23, 27, 24), id); print("more", more.ok ? 1 : 0, more.text);';
    const done = await world(box).run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/^off 0 .*not named wild: plant /m);
    expect(done.content).toMatch(/^one 0$/m);
    expect(done.content).toMatch(/^named 1 0$/m);
    expect(done.content).toMatch(/^few 1$/m);
    expect(done.content).toMatch(/^more 0 .*12 wild plants in all/m);
  });

  it('gives each ground of a plan a group as the walk is laid, once, and none where the script says why not', async () => {
    const box = { x1: 8, y1: 6, x2: 55, y2: 57 };
    const build = 'const houses = find("cabin"); const p = parts(region.inset(1), 3, { main: houses[0].id }); S.hall = stand(houses[0].id, p.head, { toward: p.front, tiers: 2 });';
    const laid = await world(box).run(build + ' print(paths([S.hall], { trunk: p }).text); print(furnish(p.twins[0][0]).text); print(check(region).text);');
    expect(laid.isError, laid.content).toBe(false);
    expect(laid.content).toMatch(/each ground was given a group people use/);
    expect(laid.content).toMatch(/this ground has its group already/);
    expect(laid.content).not.toMatch(/No ground of this place has a group people use yet/);
    const bare = await world(box).run(build + ' print(paths([S.hall], { trunk: p, bare: "the order asks for lawns" }).text);');
    expect(bare.isError, bare.content).toBe(false);
    expect(bare.content).not.toMatch(/each ground was given a group/);
  });

  it('plants and lights the two sides of the line alike', async () => {
    const box = { x1: 10, y1: 10, x2: 43, y2: 40 };
    const w = world(box);
    const code = 'const p = parts(region.inset(1), 3); paths([], { trunk: p }); const lamp = find("lamp")[0]; const f = flank(lamp.id, p); print(f.text); const g = grove(region, { pitch: 6 }); print(g.text);'
      + ' print("pairs", f.pairs, g.groups, p.walk.x1 + p.walk.x2);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    const [pairs, groups, sum] = done.content.split('\n').find((l) => l.startsWith('pairs'))!.split(' ').slice(1).map(Number);
    expect(pairs, done.content).toBeGreaterThan(1);
    expect(groups, done.content).toBeGreaterThan(5);
    const stood = w.things().filter((o) => !o.catalogId.startsWith('path-'));
    const key = (id: string, x: number, y: number): string => `${id} ${x} ${y}`;
    const seen = new Set(stood.map((o) => key(o.catalogId, o.position.x, o.position.y)));
    const lone = stood.filter((o) => !seen.has(key(o.catalogId, sum! - o.position.x - getPlacedObjectSize(o).w + 1, o.position.y)));
    expect(lone.map((o) => key(o.catalogId, o.position.x, o.position.y)), done.content).toEqual([]);
  });

  it('lays a round floor a house stands on and a path reaches', async () => {
    const box = { x1: 10, y1: 10, x2: 43, y2: 40 };
    const w = world(box);
    const code = 'S.p = plaza(R(14, 12, 34, 30)); print(S.p.text); const id = find("cabin")[0].id; S.h = centred(id, S.p, { toward: "south" }); print(S.h.text);'
      + ' const p = paths([S.h], { from: { x: 26, y: 40 } }); print(p.text); print(S.h.front.x, S.h.front.y);';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/a round floor over \d+ cells/);
    // The corners of its ground stay open: the floor is not a rectangle.
    expect(w.isPaved(15, 13)).toBe(false);
    expect(w.isPaved(24, 14)).toBe(true);
    const [fx, fy] = done.content.split('\n').find((l) => /^\d+ \d+$/.test(l))!.split(' ').map(Number);
    expect(w.walks({ x: 26, y: 40 }, { x: fx!, y: fy! }), done.content).toBe(true);
  });

  it('turns a house to face the side asked and leads a path to its door', async () => {
    const box = { x1: 10, y1: 10, x2: 43, y2: 40 };
    const w = world(box);
    const code = 'const id = find("cabin")[0].id; S.h = centred(id, R(14, 12, 30, 26), { toward: "east" }); print(S.h.text);'
      + ' print(S.h.front.x - S.h.house.door.x, S.h.front.y - S.h.house.door.y); const p = paths([S.h], { from: { x: 43, y: 34 } }); print(p.text); print(S.h.front.x, S.h.front.y);'
      + ' print("way", S.h.house.way.cells().map((c) => at(c).paving !== null).join(" "));';
    const done = await w.run(code);
    expect(done.isError, done.content).toBe(false);
    const nums = done.content.split('\n').filter((l) => /^-?\d+ -?\d+$/.test(l)).map((l) => l.split(' ').map(Number));
    expect(nums[0], done.content).toEqual([1, 0]);
    // The walk lies on the house's centre line: both cells before the middle of its door side are paved.
    expect(done.content).toMatch(/^way true true$/m);
    expect(w.walks({ x: 43, y: 34 }, { x: nums[1]![0]!, y: nums[1]![1]! }), done.content).toBe(true);
  });

  it('reports a walk cut off inside the selection, and not the selection\'s walks for a longer walk elsewhere', async () => {
    const w = world({ x1: 0, y1: 0, x2: 63, y2: 63 });
    const done = await w.run('pave(R(2, 2, 60, 3), palette.main); pave(R(20, 30, 30, 31), palette.main); pave(R(20, 36, 24, 36), palette.main); print("laid");');
    expect(done.isError, done.content).toBe(false);
    const found = auditBuild(w.state, { x1: 15, y1: 25, x2: 35, y2: 40 }).join('\n');
    expect(found).toMatch(/5 path cells near \(20,36\) are not joined to the main network/);
    expect(found).not.toMatch(/22 path cells/);
  });

  it('leaves a fence open where a path crosses it', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run('pave(R(19, 20, 21, 30)); print(hedge(region).text);');
    expect(done.isError, done.content).toBe(false);
    // Nothing closes the path where it crosses the line; the fence's own gate may stand across it.
    const gate = (id: string): boolean => getCatalogItem(id)?.traits?.some((t) => t.type === 'joinsAtEnds') === true;
    const onPath = w.things().filter((o) => !o.catalogId.startsWith('path-') && !gate(o.catalogId) && Math.floor(o.position.y) === 30
      && Math.floor(o.position.x) >= 19 && Math.floor(o.position.x) <= 21);
    expect(onPath).toHaveLength(0);
    expect(w.things().some((o) => !o.catalogId.startsWith('path-') && Math.floor(o.position.y) === 30)).toBe(true);
  });
});

describe('what a script naturally writes', () => {
  const box = { x1: 10, y1: 10, x2: 40, y2: 40 };

  it('reads the names of a found item as a list and as one string', async () => {
    const done = await world(box).run('const b = find("bench")[0]; print("names", Array.isArray(b.names), b.names.length > 0, b.names.join("/") === b.names.join("/"), typeof b.name);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/names true true true string/);
  });

  it('plants and paves with the id written before the place', async () => {
    const done = await world(box).run('const t = find("tree")[0].id; print(plant(t, [{ x: 20, y: 20 }]).text); print(pave("path-cobblestone", R(12, 30, 14, 30)).text); print("paved", at(13, 30).paving);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).not.toMatch(/expected a Rect/);
    expect(done.content).toMatch(/paved path-cobblestone/);
  });

  it('keeps a pair inside the rectangle given when nothing is selected', async () => {
    const w = world(null);
    const done = await w.run("print(pair('furniture-park-bench', R(20, 20, 35, 32), { axis: 'x' }).text);");
    expect(done.isError, done.content).toBe(false);
    const seats = w.things().filter((o) => o.catalogId === 'furniture-park-bench');
    expect(seats.length, done.content).toBe(2);
    for (const o of seats) expect(o.position.x >= 20 && o.position.x <= 35 && o.position.y >= 20 && o.position.y <= 32, done.content).toBe(true);
  });

  it('judges a fit with the facing a put will give, and stands a turned thing at the nearest cell it fits', async () => {
    const w = world(box);
    const done = await w.run(`const id = 'furniture-park-bench', to = { x: 38, y: 40 };
      print('plain', fits(id, R(12, 40, 20, 40)).length > 0, 'turned', fits(id, R(12, 40, 20, 40), { toward: to }).length);
      print(put(id, 14, 40, { toward: to }).text);`);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/plain true turned 0/);
    expect(done.content).toMatch(/put furniture-park-bench at \(1[2-6],39\) facing east[^\n]*moved from the asked \(14,40\)/);
  });

  it('answers .text on a list of sites and .cells() on a ring', async () => {
    const done = await world(box).run('const s = sites("ramp", region); print("sites", typeof s.text, s.length); print("ring", R(12, 12, 16, 16).ring().cells().length);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/sites string 0/);
    expect(done.content).toMatch(/ring 16/);
  });

  it('prints what look returns and its .text alike', async () => {
    const done = await world(box).run('const a = look(R(12, 12, 16, 16)); print("same", a.text === String(a), a.text.length > 0, a.split("\\n").length > 0);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/same true true true/);
    expect(done.content).not.toMatch(/undefined/);
  });

  it('takes what holds a rectangle where a Rect is wanted, and calls inset on a result', async () => {
    const done = await world(box).run('const gate = { side: "south", rect: R(20, 30, 21, 30), wide: 2 }; print(pave(gate, palette.main).text);'
      + ' const square = plaza(R(12, 12, 24, 24)); print("inner", square.inset(1).w > 0, square.grow(1).w > square.inset(1).w);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/inner true true/);
  });

  it('says why a grove planted nothing and what does plant there', async () => {
    const done = await world(box).run('pave(R(12, 12, 24, 24), palette.main); print(grove(R(13, 13, 23, 23)).text);');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/nothing planted\. A grove frames open ground .* 121 are paved or beside paving/);
    expect(done.content).toMatch(/plant\(cells, id\)/);
  });

  it('names the kit function an error rose in and what was passed', async () => {
    const empty = await world(box).run('print(pave({}, palette.main).text);');
    expect(empty.isError).toBe(true);
    expect(empty.content).toMatch(/pave\(\): expected a Rect or cells, got \{\}/);
    const missing = await world(box).run('const p = {}; print(plant(p.middle, palette.flowers[0]).text);');
    expect(missing.isError).toBe(true);
    expect(missing.content).toMatch(/plant\(\): expected a Rect or cells, got undefined: the value passed does not exist/);
  });
});

describe('which way things face', () => {
  const BENCH = 'furniture-park-bench';
  /** Whether a front at (x, y) looking along (dx, dy) looks toward the point (tx, ty). */
  const looksAt = (f: { x: number; y: number; dx: number; dy: number }, tx: number, ty: number): boolean => (tx - f.x) * f.dx + (ty - f.y) * f.dy > 0;

  it('turns the two seats beside a square\'s focus toward it', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 32 });
    const done = await w.run(`S.c = court(R(12, 12, 28, 26), { open: ['south'] }); print(pair('${BENCH}', S.c).text); print(S.c.centre.x1, S.c.centre.x2, S.c.centre.y1, S.c.centre.y2);`);
    expect(done.isError, done.content).toBe(false);
    const [x1, x2, y1, y2] = done.content.split('\n')[1]!.split(' ').map(Number);
    const seats = w.fronts(BENCH);
    expect(seats.length, done.content).toBe(2);
    for (const seat of seats) expect(looksAt(seat, (x1! + x2! + 1) / 2, (y1! + y2! + 1) / 2), `${done.content}\n${JSON.stringify(seat)}`).toBe(true);
  });

  it('turns the seats of a water place toward the water, on whichever sides its bays lie', async () => {
    for (const box of [{ x1: 10, y1: 8, x2: 33, y2: 39 }, { x1: 8, y1: 10, x2: 39, y2: 33 }]) {
      const w = world(box);
      const done = await w.run(`S.l = lake(region); print(pair('${BENCH}', S.l).text); print(S.l.water.x1, S.l.water.x2, S.l.water.y1, S.l.water.y2);`);
      expect(done.isError, done.content).toBe(false);
      const [x1, x2, y1, y2] = done.content.split('\n')[1]!.split(' ').map(Number);
      const seats = w.fronts(BENCH);
      expect(seats.length, done.content).toBe(2);
      for (const seat of seats) expect(looksAt(seat, (x1! + x2! + 1) / 2, (y1! + y2! + 1) / 2), `${done.content}\n${JSON.stringify(seat)}`).toBe(true);
    }
  });

  it('turns a thing toward what the script names and says which way it faces', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const done = await w.run(`pave(R(10, 24, 40, 25)); water(R(30, 12, 36, 18));
      print(put('${BENCH}', 20, 22, { toward: R(10, 24, 40, 25) }).text); print(put('${BENCH}', 20, 27, { toward: R(10, 24, 40, 25) }).text);
      print(put('${BENCH}', 27, 14, { toward: R(30, 12, 36, 18) }).text); print(put('${BENCH}', 15, 15, { toward: 'west' }).text);
      print(put('tree-apple', 12, 12, { toward: 'west' }).text); print(at(20, 22).faces, at(27, 14).faces, at(12, 12).faces); print(look(R(14, 12, 28, 28)));`);
    expect(done.isError, done.content).toBe(false);
    const faces = w.fronts(BENCH).map((f) => f.faces).sort();
    expect(faces, done.content).toEqual(['east', 'north', 'south', 'west']);
    const lines = done.content.split('\n');
    expect(lines[0]).toMatch(/at \(20,22\) facing south/);
    expect(lines[1]).toMatch(/at \(20,27\) facing north/);
    expect(lines[2]).toMatch(/facing east/);
    expect(lines[4]).toMatch(/no front/);
    expect(lines[5]).toBe('south east null');
    expect(done.content).toMatch(/Facing[^\n]*\n[^\n]*\(20,22\) south[^\n]*\(20,27\) north/);
  });

  it('turns a standing thing to face what is named, and mirrors the front of a matched pair', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const done = await w.run(`S.b = put('${BENCH}', 20, 20); print(face(S.b, { x: 20, y: 12 }).text); print(face({ x: 20, y: 20 }, 'north').text);
      print(pair('${BENCH}', R(12, 30, 16, 34), { axis: 'x', toward: { x: 25, y: 32 } }).text);`);
    expect(done.isError, done.content).toBe(false);
    const lines = done.content.split('\n');
    expect(lines[0]).toMatch(/now facing north/);
    expect(lines[1]).toMatch(/already facing north/);
    expect(lines[2]).toMatch(/facing east and west/);
    const seats = w.fronts(BENCH).filter((f) => f.y > 28).sort((a, b) => a.x - b.x);
    expect(seats.map((f) => f.faces), done.content).toEqual(['east', 'west']);
  });

  it('turns what stands on a stop toward its road, on each side the stop may wait', async () => {
    for (const [box, side] of [[{ x1: 8, y1: 20, x2: 33, y2: 34 }, 'north'], [{ x1: 8, y1: 20, x2: 33, y2: 34 }, 'south'], [{ x1: 20, y1: 8, x2: 34, y2: 33 }, 'west'], [{ x1: 20, y1: 8, x2: 34, y2: 33 }, 'east']] as const) {
      const w = world(box);
      const done = await w.run(`S.s = stop(region, { side: '${side}' }); print(pair('${BENCH}', S.s).text); print(S.s.lane.x1, S.s.lane.x2, S.s.lane.y1, S.s.lane.y2);`);
      expect(done.isError, done.content).toBe(false);
      const [x1, x2, y1, y2] = done.content.split('\n')[1]!.split(' ').map(Number);
      const seats = w.fronts(BENCH);
      expect(seats.length, `${side}: ${done.content}`).toBe(2);
      // The road runs the length of the stop, so only the step across it tells: the seat looks from the platform to the lane.
      const upright = side === 'north' || side === 'south';
      for (const seat of seats) expect(upright ? looksAt({ ...seat, dx: 0 }, seat.x, (y1! + y2! + 1) / 2) : looksAt({ ...seat, dy: 0 }, (x1! + x2! + 1) / 2, seat.y), `${side}: ${done.content}\n${JSON.stringify(seat)}`).toBe(true);
    }
  });
});

describe('a house and the way to its door', () => {
  const CABIN = 'building-pine-cabin';

  it('gives the cells a path ends on to meet the house on its centre, two where its front is even', async () => {
    const w = world({ x1: 10, y1: 10, x2: 50, y2: 50 });
    const done = await w.run(`S.h = put('${CABIN}', 20, 20); print(S.h.text); print(S.h.way.x1, S.h.way.x2, S.h.way.y1, S.h.way.y2);
      const big = footprint('building-myhouse', 34, 20, 0); print(big.way.x1, big.way.x2, big.way.y1, big.way.y2);
      const turned = footprint('${CABIN}', 20, 34, 270); print(turned.way.x1, turned.way.x2, turned.way.y1, turned.way.y2);`);
    expect(done.isError, done.content).toBe(false);
    const lines = done.content.split('\n');
    const house = w.things().find((o) => o.catalogId === CABIN)!;
    const { w: wide, h: deep } = getPlacedObjectSize(house);
    expect(wide % 2, 'the cabin\'s front is even-wide').toBe(0);
    // The two cells either side of the house's centre line, in the row before its door side.
    const mid = house.position.x + wide / 2;
    expect(lines[1], done.content).toBe(`${mid - 1} ${mid} ${house.position.y + deep} ${house.position.y + deep}`);
    expect(lines[0]).toMatch(/facing south; its door is in the middle of its south side, and a path 2 wide ends on/);
    // An odd-wide front has a middle cell, so one cell.
    expect(lines[2]).toBe('36 36 25 25');
    // Turned to the east the way lies beside the east side, either side of the middle row.
    expect(lines[3]).toBe('25 25 35 36');
  });

  it('finds no fault with a door whose path lies on either middle cell, and names both when there is none', async () => {
    for (const [paved, fault] of [['R(21, 25, 22, 28)', false], ['R(21, 25, 21, 28)', false], ['R(22, 25, 22, 28)', false], ['R(26, 25, 26, 28)', true]] as const) {
      const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
      const done = await w.run(`put('${CABIN}', 20, 20); pave(${paved}); print(check(region).text);`);
      expect(done.isError, done.content).toBe(false);
      expect(/no path to its door/.test(done.content), `${paved}: ${done.content}`).toBe(fault);
      if (fault) expect(done.content).toMatch(/a path ends on \(21,25\) and \(22,25\)/);
    }
  });
});

describe('faults a check names', () => {
  const BENCH = 'furniture-park-bench', CABIN = 'building-pine-cabin';

  it('names two seats that have their backs to the thing between them, until they are turned to it', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const wrong = await w.run(`pave(R(16, 16, 30, 26)); put('decoration-floradise-wishing-fountain', 22, 20);
      put('${BENCH}', 19, 20, { toward: 'west' }); put('${BENCH}', 26, 20, { toward: 'east' }); print(check(region).text);`);
    expect(wrong.isError, wrong.content).toBe(false);
    expect(wrong.content).toMatch(/furniture-park-bench at \(19,20\) and \(26,20\) have their backs to decoration-floradise-wishing-fountain between them/);
    const right = await w.run("face({ x: 19, y: 20 }, { x: 22, y: 20 }); face({ x: 26, y: 20 }, { x: 22, y: 20 }); print(check(region).text);");
    expect(right.isError, right.content).toBe(false);
    expect(right.content).not.toMatch(/have their backs/);
  });

  it('names a seat that looks into a fence with the path behind it, and not one that looks at the path', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const done = await w.run(`pave(R(12, 22, 38, 23)); const fence = palette.fence; for (const c of R(14, 19, 22, 19).cells()) put(fence, c);
      put('${BENCH}', 16, 20, { toward: 'north' }); put('${BENCH}', 20, 20, { toward: 'south' }); pave(R(14, 20, 22, 21)); print(check(region).text);`);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/furniture-park-bench at \(16,20\) faces north into a fence with the path at its back/);
    expect(done.content).not.toMatch(/at \(20,20\) faces/);
  });

  it('leaves alone seats that look at their own tables, and a seat that looks out over a drop', async () => {
    const w = world({ x1: 10, y1: 10, x2: 44, y2: 40 });
    const done = await w.run(`pave(R(12, 18, 42, 24)); put('${BENCH}', 22, 20, { toward: 'west' }); put('decoration-floradise-wishing-fountain', 19, 20);
      put('utility-golden-orb-floor-lamp', 25, 20); put('${BENCH}', 28, 20, { toward: 'east' }); put('decoration-floradise-wishing-fountain', 30, 20); print(check(region).text);`);
    expect(done.isError, done.content).toBe(false);
    // Each seat looks at a thing of its own, so the lamp between them is not what they turn from.
    expect(done.content).not.toMatch(/have their backs/);
    const below = world({ x1: 10, y1: 10, x2: 44, y2: 40 });
    const edge = await below.run(`raise(R(12, 12, 42, 20), 1); pave(R(12, 18, 42, 19)); print(put('${BENCH}', 20, 20, { toward: 'south' }).text); print(at(20, 21).edge); print(check(region).text);`);
    expect(edge.isError, edge.content).toBe(false);
    expect(edge.content.split('\n')[1], edge.content).toBe('step');
    expect(edge.content).not.toMatch(/into higher ground/);
  });

  it('names a path and a stair that miss the middle of a house, and neither when they are in line', async () => {
    const off = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const wrong = await off.run(`raise(R(14, 12, 30, 22), 1); put('${CABIN}', 20, 14); pave(R(22, 19, 22, 22)); print(put('ramp-park-steps', 22, 23).text); print(check(region).text);`);
    expect(wrong.isError, wrong.content).toBe(false);
    expect(wrong.content).toMatch(/the path to the door of building-pine-cabin at \(20,14\) is 1 wide and half a cell east of the middle of the house; a path on \(21,19\) and \(22,19\) is in line/);
    expect(wrong.content).toMatch(/the stair at \(22,23\) before the door of building-pine-cabin at \(20,14\) stands 1 cell east of the middle of the house; in line it covers x 21-22/);
    const on = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const right = await on.run(`raise(R(14, 12, 30, 22), 1); S.h = put('${CABIN}', 20, 14); pave(R(S.h.way.x1, 19, S.h.way.x2, 22)); print(put('ramp-park-steps', S.h.way.x1, 23).text); print(check(region).text);`);
    expect(right.isError, right.content).toBe(false);
    expect(right.content).not.toMatch(/middle of the house/);
  });
});

describe('a check read more than once', () => {
  it('prints a finding in full once, counts it afterwards, and never calls the place clean while it stands', async () => {
    const box = { x1: 10, y1: 10, x2: 40, y2: 40 };
    const w = world(box);
    const first = await w.run('const m = palette.main; pave(R(12, 20, 30, 21), m); pave(R(20, 26, 21, 34), m); print(check(region).text);');
    expect(first.isError, first.content).toBe(false);
    expect(first.content).toMatch(/not joined to the main network; it comes nearest the walk at \(2[01],26\), 4 cells short of \(2[01],21\), both on one level/);
    const second = await w.run('print(check(region).text);');
    // Counted, not printed again, and still placed: a fault met again is mended from this line alone.
    expect(second.content).toMatch(/nothing new\. 1 finding named by an earlier check still stands: 1 length of path not joined at \(2[01],2[6-9]\)\./);
    expect(second.content).not.toMatch(/No fault found/);
    const mended = await w.run('pave(R(20, 22, 21, 25), palette.main); print(check(region).text);');
    expect(mended.content).toMatch(/No fault found|no fault stands/);
    expect(mended.content).not.toMatch(/still stand/);
  });
});

describe('things on half cells', () => {
  const BENCH = 'furniture-laneway-iron-bench';

  it('stands an even thing on the exact middle of an odd place, and keeps a thing that takes whole cells on one', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const done = await w.run(`pave(R(12, 12, 20, 20)); print(centred('${BENCH}', R(12, 12, 20, 20)).text); const t = find('tree')[0]; print(put(t.id, 30.5, 30).at.x);`);
    expect(done.isError, done.content).toBe(false);
    const [seat] = w.fronts(BENCH);
    expect({ x: seat!.x, y: seat!.y }, done.content).toEqual({ x: 16.5, y: 16.5 });
    expect(done.content).toMatch(/on the exact middle/);
    expect(done.content.split('\n')[1]).toBe('31');
  });

  it('keeps the half a script asks for, and refuses one where the thing cannot stand on it', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const done = await w.run(`print(put('${BENCH}', 14.5, 14).at.x); const t = find('tree')[0]; print(tools.place_object({ catalogId: t.id, x: 30.5, y: 30 }).text); print(tools.place_object({ catalogId: '${BENCH}', x: 20.25, y: 30 }).text);`);
    expect(done.isError, done.content).toBe(false);
    const lines = done.content.split('\n');
    expect(lines[0]).toBe('14.5');
    expect(lines[1]).toMatch(/x must be a whole number, got 30\.5/);
    expect(lines[2]).toMatch(/x must be a whole number or end in \.5, got 20\.25/);
  });

  it('stands a stair on the middle of a raised side, odd or even, on each of the four sides', async () => {
    for (const side of ['south', 'north', 'east', 'west'] as const) {
      for (const far of [40, 39]) {
        const w = world({ x1: 10, y1: 10, x2: 54, y2: 54 });
        const done = await w.run(`S.t = terrace(R(22, 22, ${far}, ${far}), 1, { stair: ['${side}'] }); const g = S.t.gates[0]; print(S.t.text); print(g.wide, g.rect.x1, g.rect.y1, g.rect.x2, g.rect.y2);`);
        expect(done.isError, done.content).toBe(false);
        const [stair] = w.crossings();
        const { w: wide, h: deep } = getPlacedObjectSize(stair!);
        const across = side === 'south' || side === 'north' ? stair!.position.x + wide / 2 : stair!.position.y + deep / 2;
        expect(across, `${side} ${far}: ${done.content}`).toBe((22 + far + 1) / 2);
        const [way, x1, y1, x2, y2] = done.content.split('\n')[1]!.split(' ').map(Number);
        expect(way, `${side} ${far}`).toBe(far === 40 ? 3 : 2);
        expect(w.cells({ x1: x1!, y1: y1!, x2: x2!, y2: y2! }).every((c) => w.isPaved(c.x, c.y)), `${side} ${far}: ${done.content}`).toBe(true);
      }
    }
  });
});

describe('levelling and removal by script', () => {
  it('flattens raised ground together with the stair that joined its levels', async () => {
    const box = { x1: 10, y1: 10, x2: 40, y2: 40 };
    const w = world(box);
    expect((await w.run("terrace(R(16, 14, 34, 24), 1, { stair: ['south'] });")).isError).toBe(false);
    expect(w.crossings().length).toBeGreaterThanOrEqual(1);
    const done = await w.run('print(flatten(region).text);');
    expect(done.isError, done.content).toBe(false);
    expect(w.cells(box).filter((c) => w.ground(c.x, c.y).kind !== 'bare')).toHaveLength(0);
    expect(w.crossings()).toHaveLength(0);
  });

  it('keeps the paving when things are removed from a part, and takes it when the whole selection is cleared', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    expect((await w.run("pave(R(12, 12, 20, 20)); const t = find('tree')[0]; put(t.id, 24, 24); put(t.id, 14, 14);")).isError).toBe(false);
    const part = await w.run('print(remove(R(12, 12, 20, 20)).text);');
    expect(part.isError, part.content).toBe(false);
    expect(w.isPaved(13, 13)).toBe(true);
    expect(w.things().filter((o) => !o.catalogId.startsWith('path-'))).toHaveLength(1);
    const whole = await w.run('print(remove(region).text);');
    expect(whole.isError, whole.content).toBe(false);
    expect(w.things()).toHaveLength(0);
  });

  it('says in its own help what a removal does with the paving, as the instructions do', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const help = await w.run("print(help('remove'));");
    expect(help.content).toContain(REMOVE_PAVING_RULE);
    expect(buildSystemPrompt(createDefaultRegistry())).toContain(REMOVE_PAVING_RULE);
  });

  it('takes nothing when kinds and item ids are named together, and says to remove each on its own', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    expect((await w.run("const t = find('tree')[0]; put(t.id, 24, 24); put(t.id, 14, 14);")).isError).toBe(false);
    const id = JSON.stringify(w.things()[0]!.catalogId);
    const mixed = await w.run(`const r = remove(R(12, 12, 26, 26), {kind: ['flora', ${id}]}); print(r.ok, r.text);`);
    expect(mixed.content).toContain('false');
    expect(mixed.content).toContain('a call of its own');
    expect(w.things()).toHaveLength(2);
    const each = await w.run(`print(remove(R(12, 12, 26, 26), {kind: ${id}}).ok);`);
    expect(each.content).toContain('true');
    expect(w.things()).toHaveLength(0);
  });
});

describe('a script that fails', () => {
  it('returns the error of a callback it did not wait for as its result', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run("pave(R(12, 12, 14, 14));\n[1, 2].forEach(async (n) => { const made = pave(R(16, 16, 18, 18)); print(made.nothing.here); });\nprint('after');");
    expect(done.isError).toBe(true);
    expect(done.content).toMatch(/Script error at line 2: "TypeError/);
    expect(done.content).toMatch(/taken back: the map and S are as they were/);
    expect(w.isPaved(13, 13)).toBe(false);
  });

  it('leaves the map and what it kept as they were, and the corrected script builds whole', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const kept = await w.run('S.first = pave(R(12, 12, 13, 13)).text; print("kept");');
    expect(kept.isError, kept.content).toBe(false);
    const broken = await w.run('S.second = pave(R(16, 16, 18, 18)).text; put("no-such-thing-at-all", 20, 20); print(S.missing.nothing.here);');
    expect(broken.isError).toBe(true);
    expect(broken.content).toMatch(/taken back/);
    expect(broken.detail).toMatchObject({ cells: 0, objects: 0 });
    expect(w.isPaved(17, 17)).toBe(false);
    expect(w.isPaved(12, 12)).toBe(true);
    const after = await w.run('print("second", S.second === undefined ? "gone" : "kept", S.first ? "first kept" : "first gone"); pave(R(16, 16, 18, 18));');
    expect(after.isError, after.content).toBe(false);
    expect(after.content).toMatch(/second gone first kept/);
    expect(w.isPaved(17, 17)).toBe(true);
  });
});

describe('what the record keeps of a script', () => {
  it('lists the edits the script made by kind, with how much each changed and the things it named', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run("pave(R(12, 12, 20, 13)); const t = find('tree')[0]; put(t.id, 24, 24); put(t.id, 14, 18); S.tree = t.id; print(look(region));");
    expect(done.isError, done.content).toBe(false);
    const work = done.detail?.work ?? [];
    const edits = work.filter((entry) => entry.write);
    expect(edits.map((entry) => entry.name)).toEqual(['build_road', 'place_object']);
    expect(edits[0]).toMatchObject({ calls: 1, objects: 18 });
    expect(edits[1]).toMatchObject({ calls: 2, objects: 2 });
    expect(edits[1]!.items).toEqual([w.things().find((o) => !o.catalogId.startsWith('path-'))!.catalogId]);
    expect(edits.reduce((n, entry) => n + entry.cells + entry.objects, 0)).toBe((done.detail?.cells ?? 0) + (done.detail?.objects ?? 0));
  });

  it('keeps the place of a script as the cells its edits changed between them', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run("pave(R(12, 12, 20, 13)); const t = find('tree')[0]; put(t.id, 24, 24);");
    expect(done.isError, done.content).toBe(false);
    const place = done.detail?.changed;
    expect(place).toMatchObject({ origin: { x: 12, y: 12 } });
    expect(place!.origin.x + place!.width).toBeGreaterThan(24);
    expect(place!.origin.y + place!.height).toBeGreaterThan(24);
    expect((await w.run('print(look(region));')).detail?.changed).toBeUndefined();
  });

  it('lists only what it looked at for a script that changed nothing', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run('print(look(region)); print(check().text);');
    expect(done.isError, done.content).toBe(false);
    const work = done.detail?.work ?? [];
    expect(work.length).toBeGreaterThan(0);
    expect(work.some((entry) => entry.write)).toBe(false);
  });

  it('files a script that read the map through the kit alone as one reading, and one that broke before any call as nothing', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const read = await w.run('print(look(region)); print(at(12, 12).level);');
    expect(read.isError, read.content).toBe(false);
    expect(read.detail?.work).toEqual([{ name: 'inspect_region', calls: 1, cells: 0, objects: 0 }]);
    const broke = await w.run('print(nothing.here);');
    expect(broke.isError).toBe(true);
    expect(broke.detail?.work).toEqual([]);
  });

  it('keeps an edit that was refused as one the script made with nothing landed', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run("const t = find('tree')[0]; put(t.id, 50, 50);");
    expect(done.detail?.work).toEqual([{ name: 'place_object', write: true, calls: 0, cells: 0, objects: 0 }]);
  });

  it('keeps the picture of a look for the record where the model reads none, and sends the model none', async () => {
    const state = makeState(40, 40);
    const commands = createCommandExecutor(state, createDefaultRegistry());
    const region = [{ x: 10, y: 10 }, { x: 30, y: 30 }];
    const picture = 'data:image/png;base64,SCENE';
    const asked: unknown[] = [];
    const deps: AgentToolDeps = {
      getState: () => state, getExecutor: () => commands, getRegion: () => region, interfaceLanguage: () => 'en',
      scene: (look) => { asked.push(look); return Promise.resolve(picture); },
    };
    const agent = createExecutor(deps);
    const looked = await agent.execute({ name: 'run_script', args: { code: 'pave(R(12, 12, 14, 12)); print(view(R(10, 10, 20, 20)).text);' }, callId: 'look' });
    expect(looked.isError, looked.content).toBe(false);
    expect(looked.image).toBeUndefined();
    expect(looked.scene).toBe(picture);
    expect(asked).toEqual([{ rect: { x1: 10, y1: 10, x2: 20, y2: 20 }, layer: 'map' }]);
    expect(looked.content).not.toMatch(/picture attached/);
    const blind = await agent.execute({ name: 'run_script', args: { code: 'print(look(region));' }, callId: 'read' });
    expect(blind.scene).toBeUndefined();
  });
});

describe('a script kept to the selection', () => {
  it('[ASST-11] lands the part of an edit inside the selection, says what it skipped and goes on, as an ordinary step', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run('print(raise(R(28, 28, 33, 33), 1)); print(pave(R(40, 40, 42, 42))); print(raise(R(12, 12, 14, 14), 1));');
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/outside the selection/);
    expect(w.ground(29, 29)).toMatchObject({ kind: 'mountain' });
    expect(w.ground(32, 32).kind).not.toBe('mountain');
    expect(w.isPaved(41, 41)).toBe(false);
    expect(w.ground(13, 13)).toMatchObject({ kind: 'mountain' });
    expect(resultStatus(done)).toBe('ok');
  });
});

describe('ground that steps', () => {
  const box = { x1: 10, y1: 10, x2: 40, y2: 40 };
  const hill = 'raise(R(14, 12, 30, 22), 1);';

  it('reads the ground by level and names each stretch where it steps', async () => {
    const done = await world(box).run(`${hill} const ls = ledges(region); print(ls.length, ls.map((l) => l.down).sort().join(','), ls.every((l) => l.high === 1 && l.low === 0)); print(ls.text); print(levels(region).text);`);
    expect(done.isError, done.content).toBe(false);
    expect(done.content.split('\n')[0]).toBe('4 east,north,south,west true');
    expect(done.content).toMatch(/level 1 down to 0 going south, along y=\d+, x \d+ to \d+ \(\d+ cells\), no stair/);
    expect(done.content).toMatch(/^y\d+(-\d+)? +0+\^1+\^0+$/m);
    expect(done.content).toMatch(/level 0: \d+ cells within .*; level 1: \d+ cells within/);
  });

  it('answers under .levels too, the name a script that read site() reaches for', async () => {
    const done = await world(box).run(`${hill} for (const l of levels(region).levels) print(l.level, l.cells > 0);`);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toContain('0 true\n1 true');
  });

  it('sets a stair on the middle of a step and gives the cells below and above it', async () => {
    const w = world(box);
    const done = await w.run(`${hill} const l = ledges(region).find((l) => l.down === 'south'); S.s = stair(l); print(S.s.text);`
      + ' print(at(S.s.foot.x1, S.s.foot.y1).level, at(S.s.head.x1, S.s.head.y1).level, S.s.foot.cx, l.mid.x, ledges(region).find((l) => l.down === "south").stairs.length);');
    expect(done.isError, done.content).toBe(false);
    expect(w.crossings()).toHaveLength(1);
    expect(done.content).toContain('on the middle of the step');
    const [low, high, footX, midX, stairs] = done.content.split('\n')[1]!.split(' ').map(Number);
    expect([low, high, stairs]).toEqual([0, 1, 1]);
    expect(footX).toBe(midX);
  });

  it('gives a stair on any side of raised ground a foot on the lower level and a head on the upper', async () => {
    for (const side of ['north', 'south', 'west', 'east']) {
      const w = world(box);
      const done = await w.run(`raise(R(18, 18, 32, 30), 1); const s = stair(ledges(region).find((l) => l.down === '${side}')); print(s.text); print(s.ok, s.foot.cells().map((c) => at(c).level).join(''), s.head.cells().map((c) => at(c).level).join(''));`
        + ' print(pave(s.foot).ok, pave(s.head).ok);');
      expect(done.isError, done.content).toBe(false);
      const [, first, second] = done.content.split('\n');
      expect(first, `${side}: ${done.content}`).toMatch(/^true 0+ 1+$/);
      expect(second, side).toBe('true true');
      expect(w.crossings(), side).toHaveLength(1);
    }
  });

  it('sets a stair in line with a cell named beside the step, and a path from below reaches the top by it', async () => {
    const w = world(box);
    const done = await w.run(`${hill} S.s = stair({ x: 18, y: 24 }); print(S.s.text); print(route({ x: S.s.foot.x1, y: 34 }, { x: S.s.foot.x1, y: S.s.foot.y1 }).ok, pave(R(S.s.head.x1, 16, S.s.head.x2, S.s.head.y1)).ok);`);
    expect(done.isError, done.content).toBe(false);
    expect(w.crossings()).toHaveLength(1);
    expect(Math.abs(w.crossings()[0]!.position.x - 18)).toBeLessThanOrEqual(1);
    expect(done.content.split('\n')[1]).toBe('true true');
    expect(w.walks({ x: Math.floor(w.crossings()[0]!.position.x), y: 34 }, { x: Math.floor(w.crossings()[0]!.position.x), y: 16 })).toBe(true);
  });

  it('takes what a put returned as the end of a route, a house by the cell its path ends on', async () => {
    const w = world(box);
    const done = await w.run("const id = find('cabin').filter((h) => fits(h.id, region).length > 0)[0].id; S.h = put(id, 20, 14, { toward: 'south' });"
      + ' print(route({ x: S.h.front.x, y: 36 }, S.h).ok, route(S.h.way, { x: 14, y: S.h.front.y }).ok); print(S.h.front.x, S.h.front.y);');
    expect(done.isError, done.content).toBe(false);
    const [oks, front] = done.content.split('\n');
    expect(oks).toBe('true true');
    const [fx, fy] = front!.split(' ').map(Number);
    // One path comes up from the south to the door, the other leaves the door's cells for the west.
    expect(w.isPaved(fx!, 28) || w.isPaved(fx! - 1, 28)).toBe(true);
    expect(w.isPaved(16, fy!) || w.isPaved(16, fy! + 1)).toBe(true);
  });

  it('lays no route that leaves the ground named for it, and says where the ground steps between', async () => {
    const w = world(box);
    const done = await w.run(`${hill} print(route({ x: 22, y: 32 }, { x: 22, y: 16 }, { within: R(21, 26, 23, 32) }).text);`);
    const far = done.content.split('\n')[0]!;
    expect(far).toContain('nothing laid');
    expect(far).toContain('goes far round');
    expect(far).toContain('level 1 down to 0 going south');
    expect(w.things()).toHaveLength(0);
  });

  it('sets the stair a route needs where the step between its ends has none, and lays the route', async () => {
    const w = world({ x1: 8, y1: 8, x2: 41, y2: 44 });
    // Two dry rows lie below the step before the bank, so the lower end stands where the stair must lie and the route alone finds a way only far round.
    const done = await w.run("water(R(14, 35, 36, 40), { plain: true }); raise(R(18, 18, 32, 30), 1); const way = route({ x: 25, y: 33 }, { x: 25, y: 24 }); print(way.ok, way.text);");
    expect(done.isError, done.content).toBe(false);
    const line = done.content.split('\n')[0]!;
    expect(line).toMatch(/^true /);
    expect(line).toContain('a stair was set first');
    expect(w.crossings()).toHaveLength(1);
  });

  it('says what stands where a stair was set for a route that still could not be laid', async () => {
    const w = world({ x1: 8, y1: 8, x2: 41, y2: 44 });
    const done = await w.run("raise(R(18, 18, 32, 30), 1); const way = route({ x: 25, y: 24 }, { x: 25, y: 50 }); print(way.ok, way.text);");
    expect(done.isError, done.content).toBe(false);
    const line = done.content.split('\n')[0]!;
    expect(line).toMatch(/^false /);
    expect(line).toContain('a stair now stands');
    expect(line).not.toMatch(/Nothing was (changed|applied)/);
    expect(w.crossings()).toHaveLength(1);
  });

  it('ends a way out of a court at the nearest path, or a few cells out, where nothing is selected', async () => {
    const lone = world(null);
    const far = await lone.run("S.c = court(R(20, 20, 34, 32), { open: ['north'] }); const a = approach(S.c, 'north'); print(a.text); print(a.path.h);");
    expect(far.isError, far.content).toBe(false);
    const [said, deep] = far.content.split('\n');
    expect(said).toContain('nothing is selected');
    expect(Number(deep)).toBeLessThanOrEqual(3);
    const led = world(null);
    const near = await led.run("pave(R(10, 12, 50, 12), palette.main); S.c = court(R(20, 20, 34, 32), { open: ['north'] }); const a = approach(S.c, 'north'); print(a.text); print(a.path.y1);");
    expect(near.isError, near.content).toBe(false);
    expect(near.content.split('\n')[0]).toContain('joined to the path at');
    expect(near.content.split('\n')[1]).toBe('13');
  });

  it('keeps room for the stair of ground raised by hand, on whichever side has it, whatever is set round it afterwards', async () => {
    const lamp = 'utility-golden-orb-floor-lamp';
    for (const side of ['north', 'south', 'west', 'east']) {
      const w = world({ x1: 8, y1: 8, x2: 44, y2: 44 });
      // Lamps bar a stair on the three other sides before the ground rises, so the room is kept on this one.
      const bars = { north: 'R(18, 15, 32, 15)', south: 'R(18, 33, 32, 33)', west: 'R(15, 18, 15, 30)', east: 'R(35, 18, 35, 30)' };
      const barred = Object.entries(bars).filter(([name]) => name !== side).map(([, r]) => `for (const c of ${r}.cells()) put('${lamp}', c.x, c.y);`).join(' ');
      const done = await w.run(`${barred} S.up = raise(R(18, 18, 32, 30), 1); print(S.up.text); print(S.up.ledge.down, S.up.landing.toString());`
        + ` let kept = 0, set = 0; for (const c of R(13, 13, 37, 35).cells()) { if (at(c).level !== 0 || at(c).edge !== null || at(c).object !== null) continue; const made = put('${lamp}', c.x, c.y); if (made.ok) set++; else if (/kept for the stair/.test(made.text)) kept++; }`
        + ' print(kept > 0, set > 100); const s = stair(S.up.ledge); print(s.text); print(s.ok, at(s.foot.x1, s.foot.y1).level, at(s.head.x1, s.head.y1).level);');
      expect(done.isError, done.content).toBe(false);
      const lines = done.content.split('\n');
      expect(lines[0], side).toContain('Room is kept for the stair between level 1 and level 0');
      expect(lines[1]!.split(' ')[0], `${side}: ${done.content}`).toBe(side);
      expect(lines[2], side).toBe('true true');
      expect(lines[4], `${side}: ${done.content}`).toBe('true 0 1');
      expect(w.crossings(), side).toHaveLength(1);
    }
  });

  it('keeps water and planting off the room of a stair, and frees it once the levels have their stair', async () => {
    const w = world({ x1: 8, y1: 8, x2: 44, y2: 44 });
    const done = await w.run("S.up = raise(R(18, 18, 32, 30), 1); const room = S.up.landing; const d = S.up.ledge.down;"
      + " const beside = d === 'south' ? R(14, 32, 36, 37) : d === 'north' ? R(14, 11, 36, 16) : d === 'west' ? R(11, 14, 16, 34) : R(34, 14, 39, 34);"
      + ' const pond = water(beside, { plain: true }); print(pond.ok, /kept for the stair/.test(pond.text), room.cells().filter((c) => at(c).water !== null).length);'
      + ' const s = stair(S.up.ledge); print(s.ok, s.text); print(/Room is kept/.test(raise(R(20, 20, 30, 28), 1).text));');
    expect(done.isError, done.content).toBe(false);
    const lines = done.content.split('\n');
    expect(lines[0]).toBe('true true 0');
    expect(lines[1]).toMatch(/^true stair /);
    expect(lines[2]).toBe('false');
    expect(w.crossings()).toHaveLength(1);
  });

  it('names the things that stand where a stair would lie, where none fits on a step', async () => {
    const w = world({ x1: 8, y1: 8, x2: 41, y2: 40 });
    // The lamps stand before the ground rises: after it the kit would keep the stair's room clear of them.
    const done = await w.run("const id = 'utility-golden-orb-floor-lamp'; let n = 0; for (let x = 18; x <= 32; x++) n += put(id, x, 33).ok ? 1 : 0; print(n > 7);"
      + " raise(R(18, 18, 32, 30), 1); const l = ledges(region).find((l) => l.down === 'south'); print(stair(l).text); print(remove(R(l.rect.x1, l.rect.y1 + 2, l.rect.x2, l.rect.y1 + 2)).ok, stair(l).ok);");
    expect(done.isError, done.content).toBe(false);
    const [planted, refusal, after] = done.content.split('\n');
    expect(planted).toBe('true');
    expect(refusal).toContain('nothing placed');
    expect(refusal).toMatch(/utility-golden-orb-floor-lamp stands at \(\d+,\d+\)/);
    expect(after).toBe('true true');
    expect(w.crossings()).toHaveLength(1);
  });

  it('says how deep the lower ground lies before water, where a stair has no room below its step', async () => {
    const w = world({ x1: 8, y1: 8, x2: 41, y2: 44 });
    // The water lies off the step whose room the kit keeps dry for the stair.
    const done = await w.run("const kept = raise(R(18, 18, 32, 30), 1).ledge.down; const l = ledges(region).find((l) => l.down === (kept === 'north' ? 'south' : 'north')); const out = l.down === 'north' ? -1 : 1;"
      + ' print(water(R(14, l.rect.y1 + 2 * out, 36, l.rect.y1 + 7 * out), { plain: true }).ok); print(stair(l).text);');
    expect(done.isError, done.content).toBe(false);
    const [dug, refusal] = done.content.split('\n');
    expect(dug).toBe('true');
    expect(refusal).toContain('nothing placed');
    expect(refusal).toMatch(/water/);
    expect(refusal).not.toMatch(/something stands or is paved/);
    expect(w.crossings()).toHaveLength(0);
  });

  it('names what bars a stair on the step between the ends of a route that laid nothing', async () => {
    const w = world({ x1: 8, y1: 8, x2: 41, y2: 40 });
    const done = await w.run("for (let x = 18; x <= 32; x++) put('utility-golden-orb-floor-lamp', x, 33); raise(R(18, 18, 32, 30), 1);"
      + ' print(route({ x: 25, y: 36 }, { x: 25, y: 24 }).text);');
    expect(done.isError, done.content).toBe(false);
    const text = done.content.split('\n')[0]!;
    expect(text).toContain('nothing laid');
    expect(text).toContain('level 1 down to 0 going south');
    expect(text).toMatch(/utility-golden-orb-floor-lamp stands at \(\d+,\d+\)/);
    expect(text).not.toMatch(/There (paving|bare ground)|water may be too wide/);
    expect(w.crossings()).toHaveLength(0);
  });

  it('says of a step no stair climbs that it is too high, where a route across it finds no way', async () => {
    const w = world(box);
    const done = await w.run('raise(R(14, 12, 30, 22), 2); print(ledges(region).text.split("\\n")[0]); print(stair(ledges(region)[0]).text); print(route({ x: 22, y: 32 }, { x: 22, y: 16 }).text);');
    expect(done.content).toContain('2 levels in one step, which no stair climbs');
    expect(done.content).toContain('raise a landing at level 1');
    expect(w.crossings()).toHaveLength(0);
  });
});

describe('a map that already holds things', () => {
  const ANCHOR = ANCHOR_LANDMARK!.id;
  /** The anchor landmark over (20,20)-(29,31) on ground one level above the rest. */
  const landmark = (state: GridState): void => {
    for (const t of terrainCellsUnder({ x: 20, y: 20, w: 10, h: 12 })) setTerrain(state, t.x, t.y, TerrainType.Mountain, 1);
    state.objects.set(ANCHOR, { id: ANCHOR, catalogId: ANCHOR, position: { x: 20, y: 20 }, width: 10, height: 12, rotation: 0, elevation: 0, locked: true });
  };
  const south = { x1: 14, y1: 32, x2: 36, y2: 50 };

  it('sets a stair that leads onto a landmark, and no check asks for the landmark to be moved', async () => {
    const w = world(south, landmark);
    const done = await w.run("const up = ledges(R(18, 30, 32, 34)).find((l) => l.down === 'south'); S.st = stair(up); print(S.st.text); print(check(region).text);");
    expect(done.isError, done.content).toBe(false);
    expect(w.crossings()).toHaveLength(1);
    expect(done.content).toContain('on the Neighbor Center, which it leads onto');
    expect(done.content).not.toMatch(/stands where the stair/);
    expect(done.content).not.toContain(ANCHOR);
  });

  it('points a search for stair sites that stops short of a landmark at the step beside it, where a stair is then set', async () => {
    const w = world({ x1: 6, y1: 18, x2: 19, y2: 34 }, landmark);
    const done = await w.run("print(sites('ramp', R(15, 20, 19, 31)).text); const up = ledges(region).find((l) => l.down === 'west'); print(stair(up).text);");
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toContain('but the ground steps here: ledges(r) names the step and stair(ledge) sets a stair on one');
    expect(done.content).toContain('on the Neighbor Center, which it leads onto');
    expect(w.crossings()).toHaveLength(1);
  });

  it('names a landmark as the user knows it where a write on it is refused and where it is read', async () => {
    const w = world({ x1: 14, y1: 14, x2: 40, y2: 40 }, landmark);
    const done = await w.run("print(pave(R(22, 22, 24, 24)).text); print(look(R(18, 18, 31, 33))); print(site().text);");
    expect(done.content).toContain('on the Neighbor Center, a landmark of the map that nothing is built on');
    expect(done.content).toContain('Neighbor Center: 10x12 over (20,20)-(29,31) on level 1, inside your area');
    expect(done.content).not.toContain(ANCHOR);
  });

  it('reads what already stands in and beside the selection: a house by its door, paving by its material', async () => {
    const w = world({ x1: 10, y1: 10, x2: 40, y2: 40 });
    const made = await w.run("pave(R(20, 30, 21, 40), 'path-simple-brick'); S.h = put('building-pine-cabin', 14, 14); print(S.h.text);");
    expect(made.isError, made.content).toBe(false);
    const read = await w.run('print(site().text);');
    expect(read.content).toContain('Buildings (1): building-pine-cabin over (14,14)-(17,18), door south, its path ends at (16,19)');
    expect(read.content).toContain('Paving: path-simple-brick on 22 cells within (20,30)-(21,40)');
    const empty = await world({ x1: 10, y1: 10, x2: 40, y2: 40 }).run('print(site().text);');
    expect(empty.content).toContain('Nothing else stands in or beside your area.');
  });
});

describe('the paving a job is built from', () => {
  const BOX = { x1: 8, y1: 8, x2: 44, y2: 44 };
  const drawn = () => {
    let seed = 7;
    return drawShortlist(() => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; });
  };
  /** The paving that covers the most cells. */
  const floor = (w: ReturnType<typeof world>): string | undefined => {
    const count = new Map<string, number>();
    for (const o of w.things()) if (o.catalogId.startsWith('path-')) count.set(o.catalogId, (count.get(o.catalogId) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };

  it('offers the order two paving sets about different floors, and builds the job from the second once a script takes it', async () => {
    const shortlist = drawn();
    const first = shortlist.paving[0]!, second = shortlist.other![0]!;
    expect(second).not.toBe(first);
    const order = shortlistContext(shortlist);
    expect(order).toContain(`1: main paving ${first}`);
    expect(order).toContain(`2: main paving ${second}`);
    const w = world(BOX, undefined, shortlist);
    const taken = await w.run('const m = materials(2);\nprint(m.main === palette.main, m.main);\ncourt(R(14, 14, 30, 30));');
    expect(taken.content).toContain(`true ${second}`);
    expect(floor(w)).toBe(second);
    const later = await w.run('print(palette.main);\ncourt(R(14, 34, 30, 42));');
    expect(later.content).toContain(second);
    expect(shortlistContext(shortlist)).not.toContain('2:');
  });

  it('keeps the first set for the whole job once anything is built from it', async () => {
    const shortlist = drawn();
    const first = shortlist.paving[0]!;
    const w = world(BOX, undefined, shortlist);
    await w.run('court(R(14, 14, 30, 30));');
    const late = await w.run('const m = materials(2);\nprint(m.ok, m.main);\ncourt(R(14, 34, 30, 42));');
    expect(late.content).toContain(`false ${first}`);
    expect(floor(w)).toBe(first);
  });
});
