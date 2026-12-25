/**
 * The frame 10 map stream: terrain and objects as raster planes, as `map-coder.ts` holds them, with
 * every decision predicted from several decoded neighbours at once (`mix-coder.ts`). An item is
 * named by its place in the map's own palette, the items in order of first use, so a map pays for
 * the catalog only once per item it holds. One routine walks the map in both directions.
 */
import { MixIo, MixRefusal } from './mix-coder';
import type { CellFields } from './grid-io';
import { SHARE_CATALOG_ORDER, SHARE_CATALOG_LIMIT, shareCatalogIndex } from './catalog-order';
import type { MapTemplate } from '../../../core/model/types';
import type { SaveObject } from '../../save/format';
import { MAX_OBJECTS_PER_CELL } from '../../save/admission/limits';
import { ROTATIONS } from '../../../core/model/types';
import { structuralTop } from '../../../core/domain/terrain/terrain-surface';
import { CORNER_CODE } from '../../../core/model/terrain-text';

/** Corner codes in their persisted index order. */
const CORNERS = Object.values(CORNER_CODE).join('');
const ROTS: readonly number[] = ROTATIONS;

/** Decision sites: each has its own mixer weights. The numbers are wire identities. */
const enum Site {
  Has, Type, SameHeight, SameHeightNorth, Height, Patch, HasPatchBase, PatchBase, Cut, Corner,
  Occupied, RepeatedItem, SameItem, SameItemNorth, Item, StackedSame, StackedSameNorth, StackedItem, NewItem,
  Rotation, Half, Unusual, HasHeight, OnSurface, ObjectHeight, HasSpan, Span, HasCorners, ObjectCorner, ObjectPatch, More,
  Count,
}
export const MAP_MIX_SITES = Site.Count;

/** Bits of a catalog index (`SHARE_CATALOG_LIMIT` entries). */
const CATALOG_BITS = 11;
/** Bit lengths `MixIo.uint` may take for a height or a span, as `bitio.ts:UintModel` allows. */
const UINT_BITS = 31;
/** How far west and north an item looks for the nearest item before it. */
const REACH = 6;
/** A run of this many cells seen before, in coded order, names the cell that followed it as the guess for the next. */
const REPEAT_ORDER = 3;
const REPEAT_BITS = 16;
/** Planes carry this margin of empty cells, so a neighbour is always in range. */
const PAD = 6;

const h2 = (a: number, b: number): number => (Math.imul(a, 0x2f0b4c47) + b) | 0;
const h3 = (a: number, b: number, c: number): number => h2(h2(a, b), c);
const h4 = (a: number, b: number, c: number, d: number): number => h2(h2(h2(a, b), c), d);
/** How many items of a subtree are in use, as a context. */
const crowd = (used: number): number => (used < 2 ? used : used < 4 ? 2 : used < 8 ? 3 : 4);
/** Which of two heights is the higher, as a context. */
const slope = (a: number, b: number): number => (a < b ? 0 : a === b ? 1 : 2);

/**
 * Finds, among the cells coded so far, the last run of `REPEAT_ORDER` cells that the newest cells
 * repeat, and guesses that the cell which followed it comes again. A stamped blueprint or a pattern
 * with a long period is a run no neighbour context reaches.
 */
class Repeats {
  /** The cells in coded order: where each lies, and a mark of what it holds (0: nothing). */
  private readonly where: Int32Array;
  private readonly marks: Int32Array;
  private readonly followed = new Int32Array(1 << REPEAT_BITS).fill(-1);
  private coded = 0;
  private repeat = -1;
  private held = 0;

  constructor(cells: number) {
    this.where = new Int32Array(cells);
    this.marks = new Int32Array(cells);
  }

  /** The plane index of the cell guessed to come again, or -1. */
  get guess(): number { return this.repeat < 0 ? -1 : this.where[this.repeat]!; }

  /** How long the guess has held, as a context: 0 for no guess. */
  get sure(): number { return this.repeat < 0 ? 0 : this.held < 1 ? 1 : this.held < 4 ? 2 : this.held < 16 ? 3 : 4; }

  /** Notes the cell at `p` and its mark, keeps the guess while it holds, else looks the newest run up. */
  close(p: number, mark: number): void {
    const { where, marks, followed, coded } = this;
    where[coded] = p;
    marks[coded] = mark;
    if (this.repeat >= 0 && marks[this.repeat] === mark) { this.held++; this.repeat++; } else { this.held = 0; this.repeat = -1; }
    if (coded >= REPEAT_ORDER - 1) {
      let key = 0;
      for (let k = 0; k < REPEAT_ORDER; k++) key = h2(key, marks[coded - k]!);
      key = (key ^ (key >>> 15)) & ((1 << REPEAT_BITS) - 1);
      if (this.repeat < 0) this.repeat = followed[key]!;
      followed[key] = coded + 1;
    }
    this.coded = coded + 1;
  }
}

/** The sub-cell offset of an anchor: bit 0 = half a cell along x, bit 1 = along y, 0 = whole. */
function halfOffsetOf(o: SaveObject): number {
  const off = (v: number) => {
    const f = v - Math.floor(v);
    if (f === 0) return 0;
    if (f === 0.5) return 1;
    throw new MixRefusal(`map-mix-coder: position ${v} is off the half grid`);
  };
  return off(o.x) | (off(o.y) << 1);
}

/** What the stream is told beside the map: whether items stand off the whole-cell grid. */
interface MapMixOpts { half: boolean }

interface MapPlanes { cells: (CellFields | null)[]; objects: SaveObject[] }

/**
 * Writes `map` to `io`, or reads a map from it when `map` is absent. `mask` is the frozen
 * buildable mask the frame names, or null: a cell outside it is neither written nor read.
 */
export function codeMap(
  io: MixIo, template: Pick<MapTemplate, 'width' | 'height'>, mask: Readonly<Uint8Array> | null, opts: MapMixOpts, map?: MapPlanes,
): MapPlanes {
  const { width, height } = template;
  const stride = width + 2 * PAD;
  const size = stride * (height + 2 * PAD);
  const W = -1, N = -stride;
  const cells: (CellFields | null)[] = map ? map.cells : new Array<CellFields | null>(width * height).fill(null);
  /** The twelve cells decoded before `p` that lie nearest it, as a mask of those `plane` marks `mark` (any mark below 0). */
  const ring = (plane: Uint8Array, p: number, mark: number): number => {
    const on = (q: number): number => ((mark < 0 ? plane[q] !== 0 : plane[q] === mark) ? 1 : 0);
    return on(p + W) | (on(p + 2 * W) << 1) | (on(p + N) << 2) | (on(p + 2 * N) << 3) | (on(p + N + W) << 4) | (on(p + N - W) << 5)
      | (on(p + 3 * W) << 6) | (on(p + N + 2 * W) << 7) | (on(p + N - 2 * W) << 8) | (on(p + 2 * N + W) << 9) | (on(p + 2 * N - W) << 10)
      | (on(p + 3 * N) << 11);
  };

  // ── terrain: the cell's type + 1 (0 where it has none), height, patch flag and corners ──
  const kind = new Uint8Array(size);
  const high = new Int32Array(size);
  const top = new Int32Array(size);
  const patch = new Uint8Array(size);
  const trims = new Uint16Array(size);
  /** A neighbour's height as a context: 0 where it has no terrain. */
  const tier = (p: number): number => (kind[p] ? high[p]! + 1 : 0);
  const strata = new Repeats(size);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const c = map ? cells[i] ?? null : null;
      if (mask && mask[i] !== 1) {
        if (c) throw new MixRefusal('map-mix-coder: terrain outside the coded cells');
        continue;
      }
      const p = (y + PAD) * stride + x + PAD;
      const shape = ring(kind, p, -1);
      const near = shape & 63;
      const parity = (x & 1) | ((y & 1) << 1);
      const tw = tier(p + W), tn = tier(p + N), tnw = tier(p + N + W), tne = tier(p + N - W);
      const guess = strata.guess, sure = strata.sure;
      const again = guess < 0 ? 0 : kind[guess]! + 1;
      io.under(h4(kind[p + W]!, kind[p + N]!, tw, tn), shape, near | (parity << 6), h3(near, tw, tn), h2(again ? (again > 1 ? 2 : 1) : 0, sure));
      if (!io.bit(c ? 1 : 0, Site.Has)) {
        strata.close(p, 0);
        continue;
      }
      const againTier = again > 1 ? high[guess]! + 1 : 0;

      const kinds = h2(kind[p + W]!, kind[p + N]!);
      const diagonal = h2(kind[p + N + W]!, kind[p + N - W]!);
      const row = h4(kind[p + 2 * W]!, kind[p + 3 * W]!, kind[p + 4 * W]!, kind[p + 5 * W]!);
      const wide = h3(kinds, kind[p + 2 * W]!, kind[p + 2 * N]!);
      io.under(h4(kinds, diagonal, tw, tn), h2(kinds, diagonal), kinds, h2(ring(kind, p, 3), near), wide, h2(kinds, row), h2(again, sure));
      const type = io.sym(c ? c.type : 0, 2, Site.Type);
      kind[p] = type + 1;

      const tww = tier(p + 2 * W), tnn = tier(p + 2 * N);
      const like = (tw === tn ? 1 : 0) | (tw === tnw ? 2 : 0) | (tn === tne ? 4 : 0) | (tn === tnw ? 8 : 0)
        | (kind[p + W] === type + 1 ? 16 : 0) | (kind[p + N] === type + 1 ? 32 : 0) | (tw ? 64 : 0) | (tn ? 128 : 0);
      const slopes = h3(slope(tn, tnw) * 9 + slope(tw, tnw) * 3 + slope(tne, tn), slope(tw, tww), slope(tn, tnn));
      const levels = h3(type, tw, tn);
      const around = h3(levels, tnw, tne);
      let elevation = -1;
      if (tw || tn) {
        const beside = tw ? tw - 1 : tn - 1;
        io.under(around, levels, h2(like, slopes), like, h3(like, tww, tnn), h3(like, againTier ? (againTier === beside + 1 ? 1 : 2) : 0, sure));
        if (io.bit(c && c.elevation === beside ? 1 : 0, Site.SameHeight)) elevation = beside;
        else if (tw && tn && tn !== tw) {
          io.under(around, levels, h2(like, slopes), like);
          if (io.bit(c && c.elevation === tn - 1 ? 1 : 0, Site.SameHeightNorth)) elevation = tn - 1;
        }
      }
      if (elevation < 0) elevation = io.under(around, levels, type, h2(againTier, sure)).uint(c ? c.elevation : 0, UINT_BITS, Site.Height);
      high[p] = elevation;

      const step = (q: number): number => (!kind[q] ? 0 : high[q]! < elevation ? 1 : high[q] === elevation ? 2 : 3);
      const steps = h4(step(p + W), step(p + N), step(p + N + W), step(p + N - W));
      io.under(h3(type, steps, patch[p + W]! * 2 + patch[p + N]!), h3(type, patch[p + W]!, patch[p + N]!), h2(type, steps), h2(type, elevation));
      const patchOnly = io.bit(c?.patchOnly ? 1 : 0, Site.Patch) === 1;
      patch[p] = patchOnly ? 1 : 0;
      let patchBase: number | null = null;
      if (patchOnly && io.under(type).bit(c && c.patchBase !== null ? 1 : 0, Site.HasPatchBase)) {
        patchBase = io.under(h2(elevation, steps), elevation).uint(c?.patchBase ?? 0, UINT_BITS, Site.PatchBase);
      }
      top[p] = structuralTop({ elevation, patchOnly, patchBase });
      strata.close(p, h3(type + 1, elevation, patch[p]!) | 1);
      if (!map) cells[i] = { type, elevation, corners: null, patchOnly, patchBase };
    }
  }

  // ── corners, against the silhouette the reader now shares ──
  /** How a neighbour stands at a corner: 0 no terrain, 1 the cell's type reaching its tier, 2 the cell's type below it, 3 another type. */
  const stands = (q: number, type: number, tierTop: number): number => {
    if (!kind[q]) return 0;
    if (kind[q] !== type) return 3;
    const reach = top[q]!;
    return (type === 3 ? tierTop >= 0 && tierTop <= reach : tierTop >= 1 && tierTop <= reach) ? 1 : 2;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = cells[y * width + x];
      const p = (y + PAD) * stride + x + PAD;
      if (!c || !kind[p]) continue;
      const type = kind[p]!, tierTop = top[p]!;
      const code = map ? c.corners : null;
      // Most cells are cut nowhere: one decision says so, under how the eight cells around stand and whether the cells before are cut.
      const at = (q: number): number => stands(q, type, tierTop);
      const sides = h4(at(p + W), at(p + N), at(p - W), at(p - N));
      const diagonals = h4(at(p + N + W), at(p + N - W), at(p - N + W), at(p - N - W));
      const cut = (trims[p + W] ? 1 : 0) | (trims[p + N] ? 2 : 0);
      io.under(h3(sides, diagonals, cut), h2(sides, cut), h2(sides, patch[p]!), sides, cut);
      if (!io.bit(code ? 1 : 0, Site.Cut)) continue;
      let packed = 0;
      for (let k = 0; k < 4; k++) {
        const dx = k & 1 ? 1 : -1, dy = k & 2 ? stride : -stride;
        const edges = h4(k, stands(p + dx, type, tierTop), stands(p + dy, type, tierTop), stands(p + dx + dy, type, tierTop));
        const across = h2(stands(p - dx, type, tierTop), stands(p - dy, type, tierTop));
        // The corners of the cells decoded before this one that meet it at the same vertex.
        const facing = k === 0 ? h3((trims[p + W]! >> 3) & 7, (trims[p + N]! >> 6) & 7, (trims[p + N + W]! >> 9) & 7)
          : k === 1 ? h2((trims[p + N]! >> 9) & 7, (trims[p + N - W]! >> 6) & 7)
            : k === 2 ? (trims[p + W]! >> 9) & 7 : 0;
        const beside = h2((trims[p + W]! >> (3 * k)) & 7, (trims[p + N]! >> (3 * k)) & 7);
        io.under(h3(edges, across, packed), h2(edges, packed), h2(edges, facing), h2(edges, beside), h2(edges, patch[p]!), h2(k, packed));
        packed |= io.sym(map ? Math.max(0, CORNERS.indexOf(code?.[k] ?? 'S')) : 0, 3, Site.Corner) << (3 * k);
      }
      trims[p] = packed;
      if (!map) {
        let text = '';
        for (let k = 0; k < 4; k++) text += CORNERS[(packed >> (3 * k)) & 7] ?? 'S';
        c.corners = text === 'SSSS' ? null : text;
      }
    }
  }

  // ── objects: each cell's items, the map's commonest first ──
  const objects: SaveObject[] = map ? map.objects : [];
  /** Per cell: how many items anchor on it, and where its first sits in the item columns below. */
  const count = new Uint8Array(size);
  const first = new Int32Array(size);
  /** Item columns in coded order: palette place, rotation index, half offset, whether it is more than an item on the surface. */
  const place: number[] = [];
  const turn: number[] = [];
  const shift: number[] = [];
  const lifted: number[] = [];
  /** The palette: catalog indices in order of first use, and per place the last rotation and half offset it took. */
  const palette: number[] = [];
  const placeOf = new Map<number, number>();
  const lastTurn: number[] = [];
  const lastShift: number[] = [];
  /** How many palette items lie under each node of the catalog index's bit tree. */
  const used = new Uint16Array(1 << (CATALOG_BITS + 1));
  let ordered: SaveObject[] = [];
  let cursor = 0;
  /** Writing: how many items each cell still has to write. */
  const pending = map ? new Uint8Array(size) : null;
  if (map) {
    const uses = new Map<string, number>();
    for (const o of objects) uses.set(o.catalogId, (uses.get(o.catalogId) ?? 0) + 1);
    const keyed = objects.map((o, at) => ({ o, at, cell: Math.floor(o.y) * width + Math.floor(o.x), uses: uses.get(o.catalogId)! }));
    keyed.sort((a, b) => a.cell - b.cell || b.uses - a.uses || shareCatalogIndex(a.o.catalogId) - shareCatalogIndex(b.o.catalogId) || a.at - b.at);
    ordered = keyed.map((e) => e.o);
    for (const { cell } of keyed) {
      const x = cell % width, y = (cell - x) / width;
      if (x < 0 || y < 0 || y >= height || (mask && mask[cell] !== 1)) throw new MixRefusal('map-mix-coder: an item stands outside the coded cells');
      pending![(y + PAD) * stride + x + PAD]!++;
    }
  }
  let lastNew = 0;
  const stamps = new Repeats(size);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask && mask[y * width + x] !== 1) continue;
      const p = (y + PAD) * stride + x + PAD;
      const here = pending ? pending[p]! : 0;

      /** The nearest cell west, then north, holding more than `j` items: its item `j` and how far it is. */
      const west = (j: number): number => {
        for (let d = 1; d <= REACH; d++) if (count[p - d]! > j) return (first[p - d]! + j) * 8 + d;
        return -1;
      };
      const north = (j: number): number => {
        for (let d = 1; d <= REACH; d++) if (count[p - d * stride]! > j) return (first[p - d * stride]! + j) * 8 + d;
        return -1;
      };
      const w0 = west(0), n0 = north(0);
      const westItem = w0 < 0 ? 0 : h2(place[w0 >> 3]! + 1, w0 & 7), northItem = n0 < 0 ? 0 : h2(place[n0 >> 3]! + 1, n0 & 7);
      const filled = ring(count, p, -1);
      const near = filled & 63;
      const parity = (x & 1) | ((y & 1) << 1);
      /** Whether the ground at `q` is the ground here: the same type at the same height, or none at both. */
      const level = (q: number): number => (kind[q] === kind[p] && (!kind[p] || high[q] === high[p]) ? 1 : 0);
      const flat = level(p + W) | (level(p + N) << 1) | (level(p - W) << 2) | (level(p - N) << 3)
        | (level(p + N + W) << 4) | (level(p + N - W) << 5) | (level(p - N + W) << 6) | (level(p - N - W) << 7);
      const ground = h2(kind[p]!, flat);
      /** How many cells in a row hold an item, going west or north from `p`, up to three. */
      const run = (step: number): number => (count[p + step] ? (count[p + 2 * step] ? (count[p + 3 * step] ? 3 : 2) : 1) : 0);
      const runs = run(W) * 4 + run(N);
      const back = (count[p + 4 * W] ? 1 : 0) | (count[p + 5 * W] ? 2 : 0) | (count[p + 6 * W] ? 4 : 0);
      const rows = h4(runs, near >> 4, kind[p]!, back);
      const guess = stamps.guess, sure = stamps.sure;
      const repeated = h2(guess < 0 ? 0 : count[guess] ? 2 : 1, sure);
      io.under(h2(westItem, northItem), h2(westItem, near), h2(northItem, near), h2(ground, near), filled | (parity << 12), rows, repeated);
      if (!io.bit(here ? 1 : 0, Site.Occupied)) {
        stamps.close(p, 0);
        continue;
      }
      let mark = 1;

      first[p] = place.length;
      const surface = kind[p] ? high[p]! : 0;
      for (let j = 0; ; j++) {
        if (j >= MAX_OBJECTS_PER_CELL) throw new MixRefusal('map-mix-coder: implausible objects on one cell');
        const o = map ? ordered[cursor++]! : null;
        const wj = j === 0 ? w0 : west(j), nj = j === 0 ? n0 : north(j);
        const wPlace = wj < 0 ? 0 : place[wj >> 3]! + 1, nPlace = nj < 0 ? 0 : place[nj >> 3]! + 1;
        const wFar = wj < 0 ? 0 : wj & 7, nFar = nj < 0 ? 0 : nj & 7;
        const nwPlace = j === 0 && count[p + N + W] ? place[first[p + N + W]!]! + 1 : 0;
        const nePlace = j === 0 && count[p + N - W] ? place[first[p + N - W]!]! + 1 : 0;
        const below = j === 0 ? 0 : place[place.length - 1]! + 1;

        let index = o ? shareCatalogIndex(o.catalogId) : 0;
        if (o && index < 0) throw new MixRefusal(`map-mix-coder: unknown catalogId ${o.catalogId}`);
        const known = o ? placeOf.get(index) ?? palette.length : 0;
        const pair = h3(below, wPlace, nPlace);
        const alike = (wPlace === nPlace ? 1 : 0) | (wPlace === nwPlace ? 2 : 0) | (nPlace === nePlace ? 4 : 0) | (nPlace === nwPlace ? 8 : 0)
          | (wFar << 4) | (nFar << 7) | ((flat & 3) << 10);
        const beside = wPlace || nPlace;
        const other = wPlace && nPlace && nPlace !== wPlace ? nPlace : 0;
        let at = -1;
        /** The item the guessed cell holds at `j`, as place + 1, and its rotation + 1. */
        const again = guess >= 0 && count[guess]! > j ? place[first[guess]! + j]! + 1 : 0;
        const againTurn = again ? turn[first[guess]! + j]! + 1 : 0;
        const hint = h2(again === beside ? 1 : again === other ? 2 : again ? 3 : 0, sure);
        if (beside) {
          io.under(h2(pair, alike), pair, h2(below ? 1 : 0, alike), h3(below, wPlace, wFar), h3(below, nPlace, nFar), h2(nwPlace, nePlace), h2(alike, hint));
          if (io.bit(known === beside - 1 ? 1 : 0, j === 0 ? Site.SameItem : Site.StackedSame)) at = beside - 1;
          else if (other) {
            io.under(h2(pair, alike), pair, h2(below ? 1 : 0, alike), h2(nwPlace, nePlace), h2(alike, hint));
            if (io.bit(known === other - 1 ? 1 : 0, j === 0 ? Site.SameItemNorth : Site.StackedSameNorth)) at = other - 1;
          }
        }
        // Neither neighbour's item: the guessed cell's, where it names another.
        if (at < 0 && again && again !== beside && again !== other) {
          io.under(h2(sure, j), h2(sure, again), sure);
          if (io.bit(known === again - 1 ? 1 : 0, Site.RepeatedItem)) at = again - 1;
        }
        if (at < 0) {
          io.under(pair, h3(below, wPlace, wFar), h3(below, nPlace, nFar), h2(nwPlace, nePlace), j ? below : h2(kind[p]!, surface) + 1, 0);
          at = io.uint(known, CATALOG_BITS, j === 0 ? Site.Item : Site.StackedItem);
        }
        if (at > palette.length) throw new MixRefusal('map-mix-coder: item outside the palette');
        if (at === palette.length) {
          if (palette.length >= SHARE_CATALOG_LIMIT) throw new MixRefusal('map-mix-coder: palette out of range');
          // A new item: its catalog index, each bit under how many items in use lie on either side of it.
          let node = 1;
          for (let b = CATALOG_BITS - 1; b >= 0; b--) {
            const sides = crowd(used[node * 2]!) * 5 + crowd(used[node * 2 + 1]!);
            io.under(h2(node, sides), node, sides, h2(node, lastNew >> 4));
            node = node * 2 + io.bit((index >>> b) & 1, Site.NewItem, b);
            used[node]!++;
          }
          index = node - (1 << CATALOG_BITS);
          lastNew = index;
          placeOf.set(index, at);
          palette.push(index);
          lastTurn.push(0);
          lastShift.push(0);
        } else index = palette[at]!;
        const catalogId = SHARE_CATALOG_ORDER[index];
        if (catalogId === undefined) throw new MixRefusal('map-mix-coder: catalog index out of range');

        const wSame = wj >= 0 && place[wj >> 3] === at, nSame = nj >= 0 && place[nj >> 3] === at;
        const wTurn = wSame ? turn[wj >> 3]! + 1 : 0, nTurn = nSame ? turn[nj >> 3]! + 1 : 0;
        const turned = o ? ROTS.indexOf(o.rotation) : 0;
        if (turned < 0) throw new MixRefusal(`map-mix-coder: rotation ${o!.rotation} is not a quarter turn`);
        const againSame = again === at + 1 ? againTurn : 0;
        const belowTurn = j ? turn[turn.length - 1]! + 1 : 0;
        const around = h3(at, near, flat & 15);
        io.under(h3(at, wTurn, nTurn), h2(at, lastTurn[at]!), h2(at, wTurn), h2(at, nTurn), h2(at, belowTurn), at, h3(at, againSame, sure), around);
        const rot = io.sym(turned, 2, Site.Rotation);
        lastTurn[at] = rot + 1;
        let half = 0;
        if (opts.half) {
          io.under(h4(at, rot, wSame ? shift[wj >> 3]! + 1 : 0, nSame ? shift[nj >> 3]! + 1 : 0), h3(at, rot, lastShift[at]!), h2(at, rot), at);
          half = io.sym(o ? halfOffsetOf(o) : 0, 2, Site.Half);
          lastShift[at] = half + 1;
        }
        place.push(at);
        turn.push(rot);
        shift.push(half);

        const decoded: SaveObject = { id: 'o?', catalogId, x: x + (half & 1 ? 0.5 : 0), y: y + (half & 2 ? 0.5 : 0), rotation: ROTS[rot]! };
        // Most items stand on the surface with no span and no patch: one decision says so, the fields follow only where it does not hold.
        const wOdd = wj >= 0 ? lifted[wj >> 3]! : 0, nOdd = nj >= 0 ? lifted[nj >> 3]! : 0;
        const plain = o ? o.elevation === surface && o.spanLength === undefined && !o.patchOnly : false;
        io.under(h4(at, kind[p]!, wOdd, nOdd), h2(at, kind[p]!), h4(kind[p]!, wOdd, nOdd, j), at);
        const odd = io.bit(plain ? 0 : 1, Site.Unusual);
        lifted.push(odd);
        if (!odd) decoded.elevation = surface;
        else {
          if (io.under(at, 0).bit(o && o.elevation !== undefined ? 1 : 0, Site.HasHeight)) {
            const off = io.under(h2(at, kind[p]!), at).bit(o && o.elevation !== surface ? 1 : 0, Site.OnSurface);
            decoded.elevation = off ? io.under(h2(at, surface), surface, at).uint(o ? o.elevation! : 0, UINT_BITS, Site.ObjectHeight) : surface;
          }
          if (io.under(at, 0).bit(o && o.spanLength !== undefined ? 1 : 0, Site.HasSpan)) {
            decoded.spanLength = io.under(h2(at, rot), at).uint(o ? o.spanLength! : 0, UINT_BITS, Site.Span);
          }
          if (io.under(at, 0).bit(o?.patchOnly ? 1 : 0, Site.ObjectPatch)) decoded.patchOnly = true;
        }
        if (!map) objects.push(decoded);
        const taller = (q: number): number => (count[q]! > j + 1 ? 1 : 0);
        const stack = taller(p + W) | (taller(p + N) << 1) | (taller(p + N + W) << 2) | (taller(p + N - W) << 3);
        mark = h3(mark, at, rot);
        io.under(h3(j, at, stack), h2(j, at), h2(j, stack), h3(j, count[p + W]!, count[p + N]!), h3(j, guess >= 0 && count[guess]! > j + 1 ? 2 : 1, sure));
        if (!io.bit(j + 1 < here ? 1 : 0, Site.More)) {
          count[p] = j + 1;
          stamps.close(p, mark | 1);
          break;
        }
      }
    }
  }

  // ── item corners, against the items the reader now knows on every side ──
  const coded = map ? ordered : objects;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y + PAD) * stride + x + PAD;
      for (let j = 0; j < count[p]!; j++) {
        const at = place[first[p]! + j]!;
        const o = coded[first[p]! + j]!;
        /** Whether the cell at `q` holds this item first. */
        const like = (q: number): number => (count[q] && place[first[q]!] === at ? 1 : 0);
        const sides = like(p + W) | (like(p + N) << 1) | (like(p - W) << 2) | (like(p - N) << 3)
          | (like(p + N + W) << 4) | (like(p + N - W) << 5) | (like(p - N + W) << 6) | (like(p - N - W) << 7);
        if (!io.under(h2(at, sides), sides, at, 0).bit(map && o.corners !== undefined ? 1 : 0, Site.HasCorners)) continue;
        let text = '', packed = 0;
        for (let k = 0; k < 4; k++) {
          const dx = k & 1 ? 1 : -1, dy = k & 2 ? stride : -stride;
          const edges = like(p + dx) | (like(p + dy) << 1) | (like(p + dx + dy) << 2);
          io.under(h3(k, edges, packed), h2(k, edges), h2(k, packed), h3(k, at, edges));
          const v = io.sym(map ? Math.max(0, CORNERS.indexOf(o.corners![k]!)) : 0, 3, Site.ObjectCorner);
          packed |= v << (3 * k);
          text += CORNERS[v] ?? 'S';
        }
        if (!map) o.corners = text;
      }
    }
  }
  return { cells, objects };
}
