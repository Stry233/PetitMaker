/**
 * How a character walks the map in the photo and play views: the floor under it, what blocks it,
 * the step it takes and the water it jumps. Engine-free, so the rules test headlessly.
 *
 * One floor rule serves everything: the floor at a place, for a body now at some height, is the
 * highest surface there the body can get onto. The ground may be up to a hop higher; a crossing's
 * deck or the top of anything else drawn may be up to a step higher; nothing more than a hop lower
 * counts. Water is no floor, so over water only a deck is; off the map there is none.
 */
import type { GridState } from '../../../../core/model/types';
import { CHARACTER } from '../../../../core/game/profile';
import { surfaceAt } from '../terrain/pick';
import { alongDeck, deckHeightAt, withinRect, type Deck, type GroundRect } from './walk-deck';
import { SHAPE_COLUMN, WalkShapes } from './walk-shapes';

/** The drawn ground at a world point: its height, whether it is water or sea, and whether it is the sea. */
interface GroundAt { h: number; wet: boolean; sea: boolean }

/** The floor a body stands on: its height, whether it is the top of something drawn, and the deck it is, if one. */
interface Floor { y: number; drawn: boolean; deck: Deck | null }

/** A place in the world: x and z on the ground, y up. */
export interface Place { x: number; y: number; z: number }

/** The ground of a map as the 3D view draws it. */
export function walkGround(state: () => GridState): (x: number, z: number) => GroundAt | null {
  return (x, z) => {
    const s = surfaceAt(state(), x, z);
    return s ? { h: s.h, wet: s.kind === 'water' || s.kind === 'sea', sea: s.kind === 'sea' } : null;
  };
}

/** How far overhead a roof is looked for, in cells. */
const ROOF_REACH = 64;
/** Spacing of the samples a run of water is measured with, in cells. */
const WATER_STEP = 0.25;
/** The longest step of a walk taken at once, in cells, so a slow frame never jumps a wall. */
const MAX_STRIDE = 0.2;
/** How far a place to stand is looked for round one that cannot be stood on, in cells. */
const SEEK = 20;

export class WalkWorld {
  /**
   * @param groundAt the drawn ground at a world point, null off the map.
   * @param shapes what is drawn of everything but the crossings.
   * @param crossingShapes what is drawn of the crossings, read only for the headroom under a deck.
   * @param decks the crossings as plain decks.
   * @param halls the footprints of the objects large enough to be gone into.
   */
  constructor(
    readonly groundAt: (x: number, z: number) => GroundAt | null,
    private readonly shapes: WalkShapes,
    private readonly crossingShapes: WalkShapes,
    private readonly decks: readonly Deck[],
    private readonly halls: readonly GroundRect[] = [],
  ) {}

  /** Whether anything but a crossing is drawn over world (x, z) at height `y` or above. */
  roofed(x: number, z: number, y: number): boolean {
    return this.shapes.solidBetween(x, z, y, y + ROOF_REACH);
  }

  /** Whether a body standing at height `y` at world (x, z) is indoors: within a large object's
   *  footprint with something of it drawn over its head. A model is read as its faces, so its
   *  inside is empty to these rules, and a body that arrived there from nowhere would be shut in
   *  by its walls; one that walks in through an opening is not stopped. */
  indoors(x: number, z: number, y: number): boolean {
    return this.halls.some((hall) => withinRect(hall, x, z)) && this.roofed(x, z, y + CHARACTER.height);
  }

  /** The deck whose footprint holds world (x, z), with its height there. */
  private deckAt(x: number, z: number): { h: number; deck: Deck } | null {
    for (const deck of this.decks) {
      const h = deckHeightAt(deck, x, z);
      if (h !== null) return { h, deck };
    }
    return null;
  }

  /** The floor under world (x, z) for a body now at height `fromY`, or null where there is none it can get onto. */
  floorFrom(x: number, z: number, fromY: number): Floor | null {
    const ground = this.groundAt(x, z);
    if (!ground) return null;
    const top = this.shapes.topUnder(x, z, fromY + CHARACTER.step);
    // A body at a deck's height is on that deck: the deck is its floor, and ground a hop over the
    // deck inside the crossing's footprint is the deck's side, not a place to hop to.
    const d = this.deckAt(x, z);
    if (d && d.h <= fromY + CHARACTER.step && d.h >= fromY - CHARACTER.hop) {
      const under = !ground.wet && ground.h <= fromY + CHARACTER.step ? ground.h : -Infinity;
      return { y: Math.max(d.h, under, top ?? -Infinity), drawn: true, deck: d.deck };
    }
    let y = !ground.wet && ground.h <= fromY + CHARACTER.hop ? ground.h : -Infinity, drawn = false;
    if (top !== null && top > y) { y = top; drawn = true; }
    return y === -Infinity || y < fromY - CHARACTER.hop ? null : { y, drawn, deck: null };
  }

  /** Whether a body standing at height `y` at world (x, z) stands on a crossing's deck. */
  onDeck(x: number, z: number, y: number): boolean {
    return !!this.floorFrom(x, z, y + 0.05)?.deck;
  }

  /** The floor at world (x, z) for a body that comes from nowhere: the ground where it is dry,
   *  else the deck over the water. */
  floorAt(x: number, z: number): Floor | null {
    const ground = this.groundAt(x, z);
    if (!ground) return null;
    if (!ground.wet) return { y: ground.h, drawn: false, deck: null };
    const d = this.deckAt(x, z);
    return d ? { y: d.h, drawn: true, deck: d.deck } : null;
  }

  /** Whether anything drawn stands in a body's height band at world (x, z), its feet at `y`. A
   *  crossing's drawn shape counts only inside its footprint where its deck is overhead, which is
   *  the headroom under it; its rails and posts are never read, since its sides are plain walls. */
  blocked(x: number, z: number, y: number): boolean {
    const low = y + CHARACTER.bandLow, high = y + CHARACTER.height - CHARACTER.headClear;
    if (this.shapes.solidBetween(x, z, low, high)) return true;
    const d = this.deckAt(x, z);
    return !!d && d.h > y + CHARACTER.step + 0.01 && this.crossingShapes.solidBetween(x, z, low, high);
  }

  /** Whether anything drawn, a crossing included, stands at world (x, z) between heights `low` and `high`. */
  drawnBetween(x: number, z: number, low: number, high: number): boolean {
    return this.shapes.solidBetween(x, z, low, high) || this.crossingShapes.solidBetween(x, z, low, high);
  }

  /** The floor a body centred at world (x, z) would stand on, coming from height `fromY`, or null
   *  where it cannot stand: there must be a floor under its centre it can get onto, nothing drawn
   *  in its height band anywhere within its radius, and within that radius no end of the map and
   *  no ground more than a hop over its floor. On a deck its two long sides are walls: the body
   *  stays between them, and nothing beside a deck gets onto it but at its ends. */
  standAt(x: number, z: number, fromY: number): Floor | null {
    const floor = this.floorFrom(x, z, fromY);
    if (!floor || this.blocked(x, z, floor.y)) return null;
    for (const [share, points] of [[1, 12], [0.5, 6]] as const) {
      for (let i = 0; i < points; i++) {
        const a = (i * 2 * Math.PI) / points;
        const px = x + Math.cos(a) * CHARACTER.radius * share, pz = z + Math.sin(a) * CHARACTER.radius * share;
        const ground = this.groundAt(px, pz);
        if (!ground || (!ground.wet && ground.h > floor.y + CHARACTER.hop)) return null;
        if (floor.deck) {
          const { s, lat } = alongDeck(floor.deck, px, pz);
          if (s >= 0 && s <= floor.deck.len && Math.abs(lat) > floor.deck.half) return null;
        } else {
          const d = this.deckAt(px, pz);
          if (d && Math.abs(d.h - floor.y) <= CHARACTER.hop) {
            const { s } = alongDeck(d.deck, x, z);
            if (s > 0 && s < d.deck.len) return null;
          }
        }
        // Where the body's edge lies over a terrace it could hop onto, its band is measured from
        // that terrace, so what stands low on the terrace does not stop the hop from below.
        if (this.blocked(px, pz, !ground.wet && ground.h > floor.y && !floor.deck ? ground.h : floor.y)) return null;
      }
    }
    return floor;
  }

  /** The floor a body can stand on at world (x, z) coming from nowhere, or null; never indoors. */
  standFresh(x: number, z: number): Floor | null {
    const floor = this.floorAt(x, z);
    return floor && !this.indoors(x, z, floor.y) ? this.standAt(x, z, floor.y) : null;
  }

  /** The places round world (x, z) where a body that comes from nowhere can stand, the place
   *  itself first and then outward in widening squares, half a cell apart. */
  *standsNear(x: number, z: number): Generator<Place> {
    const at = (px: number, pz: number): Place | null => { const f = this.standFresh(px, pz); return f ? { x: px, y: f.y, z: pz } : null; };
    const here = at(x, z);
    if (here) yield here;
    for (let r = 0.5; r <= SEEK; r += 0.5) {
      for (let a = -r; a <= r; a += 0.5) {
        for (const [px, pz] of [[x + a, z - r], [x + a, z + r], [x - r, z + a], [x + r, z + a]] as const) { const p = at(px, pz); if (p) yield p; }
      }
    }
  }

  /** The place nearest world (x, z) where a body can stand; the place asked where none is found. */
  nearestStand(x: number, z: number): Place {
    for (const place of this.standsNear(x, z)) return place;
    return { x, y: this.floorAt(x, z)?.y ?? this.groundAt(x, z)?.h ?? 0, z };
  }

  /**
   * The far bank a walk into water jumps to, heading (vx, vz), a unit vector, from `from`: the
   * first place a body can stand, no more than a hop up or down, past a run of water no longer
   * than the limit. The run is measured along the heading itself, so a river crossed at an angle
   * counts by the length of the crossing: it is sampled every quarter cell, each wet sample counts
   * a quarter, and one sample over the limit is let through, since where the samples fall on the
   * banks is chance. The sea, a longer run and a far side that cannot be stood on give null.
   */
  private farBank(from: Place, vx: number, vz: number): Place | null {
    let wet = 0, entered = false;
    for (let s = WATER_STEP; s <= CHARACTER.waterJump + CHARACTER.radius * 2 + 2; s += WATER_STEP) {
      const px = from.x + vx * s, pz = from.z + vz * s;
      const ground = this.groundAt(px, pz);
      if (!ground || ground.sea) return null;
      if (ground.wet && !this.floorFrom(px, pz, from.y)?.deck) {
        entered = true;
        wet += WATER_STEP;
        if (wet > CHARACTER.waterJump + WATER_STEP + 1e-6) return null;
      } else if (entered) {
        // Dry again: the first place from here a body can stand, within a body's width of the bank.
        for (let more = 0; more <= CHARACTER.radius * 2 + 0.5; more += WATER_STEP) {
          const lx = px + vx * more, lz = pz + vz * more;
          const floor = this.standAt(lx, lz, from.y);
          if (floor) return { x: lx, y: floor.y, z: lz };
        }
        return null;
      } else if (s > CHARACTER.radius + 0.75) {
        return null; // no water just ahead: something else is in the way
      }
    }
    return null;
  }

  /**
   * Where a body that walks off the edge of what it stands on comes down, heading (vx, vz): the
   * first place along the heading, within a body's width past the edge, where it can stand more
   * than a step and no more than a hop below. A body cannot stand against the side of what it has
   * just left, so it comes down clear of it. Null where anything stands in its way at the level
   * it leaves, or there is nothing to come down onto.
   */
  private stepOff(from: Place, vx: number, vz: number): Place | null {
    for (let s = SHAPE_COLUMN / 2; s <= CHARACTER.radius * 2 + SHAPE_COLUMN * 2 + 1e-6; s += SHAPE_COLUMN / 2) {
      const x = from.x + vx * s, z = from.z + vz * s;
      const under = this.floorFrom(x, z, from.y);
      if (!under || this.blocked(x, z, from.y)) return null;
      if (under.y >= from.y - CHARACTER.step) continue;
      const floor = this.standAt(x, z, from.y);
      if (floor) return { x, y: floor.y, z };
    }
    return null;
  }

  /**
   * A walk of `dist` cells from `from`, heading (vx, vz), a unit vector. What blocks the body
   * stops only the part of a step that runs into it, so it slides along; an edge it can hop down
   * from is stepped off, and water narrow enough ahead is jumped from a bank, the walk ending
   * there with the far bank as `jump`. Neither happens from a deck, whose sides are walls.
   */
  walk(from: Place, vx: number, vz: number, dist: number): { at: Place; jump: Place | null } {
    let at = from, left = dist;
    while (left > 1e-6) {
      const stride = Math.min(left, MAX_STRIDE);
      left -= stride;
      const nx = at.x + vx * stride, nz = at.z + vz * stride;
      let floor = this.standAt(nx, nz, at.y), tx = nx, tz = nz;
      if (!floor) {
        if (!this.floorFrom(at.x, at.z, at.y)?.deck) {
          const down = this.stepOff(at, vx, vz);
          if (down) { at = down; continue; }
          const jump = this.farBank(at, vx, vz);
          if (jump) return { at, jump };
        }
        if ((floor = this.standAt(nx, at.z, at.y))) tz = at.z;
        else if ((floor = this.standAt(at.x, nz, at.y))) tx = at.x;
        else break;
      }
      at = { x: tx, y: floor.y, z: tz };
    }
    return { at, jump: null };
  }

  /** Whether a walk from the top `y` of something drawn at world (x, z) comes down to the ground
   *  by steps alone in some direction: a slope, a tread or a deck does, a table or a wall's top does not. */
  private walksToGround(x: number, z: number, y: number): boolean {
    for (let k = 0; k < 8; k++) {
      const dx = Math.sin((k * Math.PI) / 4), dz = Math.cos((k * Math.PI) / 4);
      let at = y;
      for (let s = SHAPE_COLUMN; s <= 8; s += SHAPE_COLUMN) {
        const floor = this.floorFrom(x + dx * s, z + dz * s, at);
        if (!floor || Math.abs(floor.y - at) > CHARACTER.step) break;
        if (!floor.drawn) return true;
        at = floor.y;
      }
    }
    return false;
  }

  /**
   * Where a body that arrives from nowhere (a teleport) stands at world (x, z): on what is really
   * there. The ground and the top of everything drawn there are taken from the lowest up; a
   * height with another top just over it is inside something, one with something in the body's
   * band is under something, and the top of something drawn counts only where a walk could come
   * down from it by steps. So it is the slope or the tread of a ramp, the deck of a bridge, the
   * ground under a canopy, and nowhere on water, in a wall, on a table or indoors.
   */
  landingAt(x: number, z: number): Place | null {
    const ground = this.groundAt(x, z);
    if (!ground) return null;
    const base = ground.wet ? ground.h : ground.h - 0.05;
    const d = this.deckAt(x, z);
    const tops = [...this.shapes.topsAt(x, z), ...(d ? [d.h] : [])].filter((y) => y > base);
    const floors = [...new Set([...(ground.wet ? [] : [ground.h]), ...tops].map((y) => Math.round(y * 100) / 100))].sort((a, b) => a - b);
    for (const y of floors) {
      if (floors.some((other) => other > y + 0.02 && other <= y + 0.5)) continue;
      if (this.blocked(x, z, y)) continue;
      const onGround = !ground.wet && Math.abs(y - ground.h) < 0.011;
      if (!onGround && !this.walksToGround(x, z, y)) continue;
      const floor = this.standAt(x, z, onGround ? ground.h : y);
      return floor && !this.indoors(x, z, floor.y) ? { x, y: floor.y, z } : null;
    }
    return null;
  }

  /** How the floor leans round world (x, z) for a body standing at height `y` there: its rise per
   *  cell along x and along z, read a body's radius either way. A floor more than a step off (a
   *  cliff, a drop) is left out, so a mark at an edge lies level and one on a slope leans with it. */
  leanAt(x: number, z: number, y: number): { x: number; z: number } {
    const r = Math.max(0.2, CHARACTER.radius);
    const at = (px: number, pz: number): number => {
      const f = (this.floorFrom(px, pz, y) ?? this.floorAt(px, pz))?.y ?? y;
      return Math.abs(f - y) > CHARACTER.step ? y : f;
    };
    return { x: (at(x + r, z) - at(x - r, z)) / (2 * r), z: (at(x, z + r) - at(x, z - r)) / (2 * r) };
  }
}
