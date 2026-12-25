/**
 * Frame 10's head: everything a payload frame carries beside the map, coded into the same stream
 * the map follows in (`mix-coder.ts`), so no field pays a byte boundary or a fixed-width length.
 * A text is coded byte by byte under the bytes before it, after the coder has been taught a sample
 * of what that text usually says. The samples and the field order are wire constants.
 */
import { MixRefusal, type MixIo } from './mix-coder';
import { MAP_MIX_SITES } from './map-mix-coder';
import { frozenTemplateIds } from './template-mask';

/** Decision sites of the head, after the map's. */
const FLAG = MAP_MIX_SITES;
const NUMBER = MAP_MIX_SITES + 1;
const LENGTH = MAP_MIX_SITES + 2;
/** The first of the byte-string sites: one per `Kind`, so each kind of text keeps its own statistics. */
const BYTES = MAP_MIX_SITES + 3;
const enum Kind { Recipe, Annotations, Title, Description, Version, TemplateId, PlanetCells, Record, Count }
export const MIX_FRAME_SITES = BYTES + Kind.Count;

/** Bytes of the content hash a frame keeps: the first of the SHA-256. */
export const MIX_HASH_BYTES = 8;
/** Bits of a byte string's length: no kind is longer. */
const BYTES_MAX_BITS = 23;
/** The longest byte string of each kind: a recipe by what a writer keeps, a note by its character limit at four bytes a
 *  character, a version and an id by a one-byte length, a record by a two-byte length, as frames 4 to 9 bound them; the
 *  annotations and a planet's cells by far more than a map of the game's size writes. A reader refuses a longer one
 *  before walking it, and a writer writes the map in an earlier frame. The numbers are the frame's own, written out:
 *  a reader that followed a later, smaller note limit or planet size would refuse codes already shared. */
const LIMITS: Record<Kind, number> = {
  [Kind.Recipe]: 2048,
  [Kind.Annotations]: 256 * 1024,
  // 48 and 200 characters.
  [Kind.Title]: 192,
  [Kind.Description]: 800,
  [Kind.Version]: 0xff,
  [Kind.TemplateId]: 0xff,
  // 256 by 256 cells of eight bytes.
  [Kind.PlanetCells]: 524_288,
  [Kind.Record]: 0xffff,
  [Kind.Count]: 0,
};
/** How many bytes the head's byte strings may hold in all for a stream of `streamBytes`: what bounds the work a hostile
 *  stream makes a reader do. No real head comes near it (the corpus stays under twice its stream). */
export const mixHeadAllowance = (streamBytes: number): number => streamBytes * 32 + 4096;
/** How many decisions a frame of `streamBytes` on a planet of `cells` cells may take to read (0 cells: its head alone).
 *  The corpus stays under a fifth of it; a map past it is written in an earlier frame. */
export const mixWorkAllowance = (streamBytes: number, cells: number): number => 131072 + streamBytes * 256 + cells * 48;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** What the coder is taught before a text of each kind; none for the kinds with nothing typical to say. */
const SAMPLES: Partial<Record<Kind, Uint8Array>> = {
  [Kind.Recipe]: utf8(
    '{"algorithm":"designed","mode":"mixed","maxElevation":9,"seed":10000,"region":null,"richness":0.7}'
    + '{"algorithm":"designed","mode":"earth","maxElevation":8,"seed":23456,"region":[{"x":80,"y":70},{"x":81,"y":70}],"richness":0.35}'
    + '{"algorithm":"designed","mode":"water","maxElevation":9,"seed":789,"region":null,"richness":1}'
    + '{"algorithm":"maze","corridorWidth":1,"maxElevation":3,"seed":5,"region":null,"mazeGates":{"entrance":{"x":60,"y":40},"exit":null}}'
    + '{"algorithm":"maze","corridorWidth":3,"maxElevation":3,"seed":64,"region":null}'
    + '{"algorithm":"stencil","maxElevation":9,"seed":0,"region":null}',
  ),
  [Kind.Annotations]: utf8(
    '{"items":[{"kind":"zone","id":"an6z1c8qu0","cells":[],"color":"#FF8A7A","tag":"homes","num":1,"size":"s"},'
    + '{"kind":"zone","id":"anl1lvhurq","cells":[],"grid":2,"color":"#9BC53D","tag":"farm","num":2,"size":"m"},'
    + '{"kind":"zone","id":"ant4gy6fw0","cells":[],"color":"#38BDF8","tag":"garden","num":3,"size":"l"},'
    + '{"kind":"chip","id":"anxrnvnmps","x":85.25,"y":71.5,"tag":"homes","size":"l","color":"#9BC53D"},'
    + '{"kind":"chip","id":"an3kq0v7ma","x":40,"y":62.75,"tag":"water","size":"m","color":"#FFFEE3"},'
    + '{"kind":"route","id":"an0iugt2dg","points":[{"x":85,"y":70},{"x":85,"y":68},{"x":81,"y":66}],"color":"#38BDF8","dashed":true},'
    + '{"kind":"route","id":"ann72tp5fg","points":[{"x":81,"y":67},{"x":85,"y":71}],"color":"#FFFEE3","dashed":false,"width":2},'
    + '{"kind":"measure","id":"ansmcjqlr3","points":[{"x":84,"y":68},{"x":93,"y":68}],"color":"#FF8A7A"},'
    + '{"kind":"measure","id":"anwyv35s0j","points":[{"x":84,"y":70},{"x":84,"y":76}],"color":"#FFFEE3","flipped":true}],'
    + '"visible":true,"locked":false}',
  ),
  [Kind.Version]: utf8('2.5.882 2.6.1204 2.10.37-dev 3.0.5'),
};

/** How many bytes the head's byte strings may still claim (a reader's), and how many they hold so far. */
interface Budget { left: number; spent: number }

/** A byte string of `kind`: its length, then each byte under the four before it. */
function codeBytes(io: MixIo, kind: Kind, budget: Budget, data?: Uint8Array): Uint8Array {
  const sample = SAMPLES[kind];
  if (sample) io.teach(() => walkBytes(io, kind, sample));
  const length = io.under(kind).uint(data ? data.length : 0, BYTES_MAX_BITS, LENGTH);
  budget.left -= length;
  budget.spent += length;
  if (length > LIMITS[kind] || budget.left < 0) throw new MixRefusal('mix-frame: a length past its bound');
  return walkBytes(io, kind, data, length);
}

function walkBytes(io: MixIo, kind: Kind, data: Uint8Array | undefined, length = data!.length): Uint8Array {
  const out = data ?? new Uint8Array(length);
  let b1 = 0, b2 = 0, b3 = 0, b4 = 0;
  for (let i = 0; i < length; i++) {
    io.under(((b4 << 24) | (b3 << 16) | (b2 << 8) | b1) ^ 0x5bd1e995, (b3 << 16) | (b2 << 8) | b1, (b2 << 8) | b1 | 0x10000, b1 | 0x20000, 0x30000);
    const byte = io.sym(out[i]!, 8, BYTES + kind);
    out[i] = byte;
    b4 = b3; b3 = b2; b2 = b1; b1 = byte;
  }
  return out;
}

const codeText = (io: MixIo, kind: Kind, budget: Budget, text?: string): string =>
  new TextDecoder().decode(codeBytes(io, kind, budget, text === undefined ? undefined : utf8(text)));
const flag = (io: MixIo, which: number, on?: boolean): boolean => io.under(which).bit(on ? 1 : 0, FLAG, which) === 1;

/** Everything frame 10 carries before its map. */
export interface MixHead {
  /** Whether items stand off the whole-cell grid, and the frozen mask revision the map is coded under (0: none). */
  half: boolean;
  mask: number;
  canonicalVersion: number;
  /** The planet's id; empty when the frame carries the planet itself, whose record names it. */
  templateId: string;
  templateHash: number;
  catalogHash: number;
  aiUsed: boolean;
  proceduralUsed: boolean;
  saveVersion: number;
  appVersion: string;
  /** Seconds since the epoch, when the code says when it was made. */
  createdAt?: number;
  /** The first `MIX_HASH_BYTES` bytes of the content hash. */
  contentHash: Uint8Array;
  /** The generation recipe as JSON text, the annotation record as JSON text, the notes, the planet
   *  record, the planet's cells as text, the footprints record and the zone cells record, each as
   *  frames 4 to 9 hash it; empty where the map has none. */
  recipe: Uint8Array;
  annotations: Uint8Array;
  notes?: { title: string; description: string };
  templateRecord: Uint8Array;
  planetCells: Uint8Array;
  footprints: Uint8Array;
  zoneCells: Uint8Array;
}

/** Writes `head` to `io`, or reads a head from it when `head` is absent. A reader holds the byte strings to
 *  `mixHeadAllowance`; a writer learns its stream's length only at the end, so it is handed back how many bytes they hold. */
export function codeMixHead(io: MixIo, head?: MixHead): MixHead & { held: number } {
  const h = head;
  const budget: Budget = { left: mixHeadAllowance(io.size), spent: 0 };
  let which = 0;
  const half = flag(io, which++, h?.half);
  const mask = io.under(0).uint(h ? h.mask : 0, 8, NUMBER);
  const canonicalVersion = io.under(1).uint(h ? h.canonicalVersion : 0, 8, NUMBER);
  const saveVersion = flag(io, which++, h && h.saveVersion === h.canonicalVersion)
    ? canonicalVersion
    : io.under(2).uint(h ? h.saveVersion : 0, 8, NUMBER);
  const aiUsed = flag(io, which++, h?.aiUsed);
  const proceduralUsed = flag(io, which++, h?.proceduralUsed);
  const appVersion = codeText(io, Kind.Version, budget, h?.appVersion);
  const createdAt = flag(io, which++, h && h.createdAt !== undefined) ? io.raw(h?.createdAt ?? 0, 32) : undefined;

  // The planet: its own record, or its place among the planets with a frozen mask, or its id as text.
  const templateRecord = flag(io, which++, h && h.templateRecord.length > 0) ? codeBytes(io, Kind.Record, budget, h?.templateRecord) : new Uint8Array(0);
  const planetCells = templateRecord.length > 0 && flag(io, which++, h && h.planetCells.length > 0)
    ? codeBytes(io, Kind.PlanetCells, budget, h?.planetCells)
    : new Uint8Array(0);
  let templateId = '';
  if (templateRecord.length === 0) {
    const known = frozenTemplateIds();
    const place = h ? known.indexOf(h.templateId) : 0;
    const at = io.under(3).uint(place < 0 ? known.length : place, 8, NUMBER);
    templateId = at < known.length ? known[at]! : codeText(io, Kind.TemplateId, budget, h?.templateId);
  }
  const templateHash = io.raw(h ? h.templateHash : 0, 32);
  const catalogHash = io.raw(h ? h.catalogHash : 0, 32);

  const contentHash = new Uint8Array(MIX_HASH_BYTES);
  for (let i = 0; i < MIX_HASH_BYTES; i++) contentHash[i] = io.raw(h ? h.contentHash[i]! : 0, 8);

  const recipe = flag(io, which++, h && h.recipe.length > 0) ? codeBytes(io, Kind.Recipe, budget, h?.recipe) : new Uint8Array(0);
  const annotations = flag(io, which++, h && h.annotations.length > 0) ? codeBytes(io, Kind.Annotations, budget, h?.annotations) : new Uint8Array(0);
  const zoned = annotations.length > 0 && flag(io, which++, h && h.zoneCells.length > 0);
  const zoneCells = zoned ? codeBytes(io, Kind.Record, budget, h?.zoneCells) : new Uint8Array(0);
  const notes = flag(io, which++, h && h.notes !== undefined)
    ? { title: codeText(io, Kind.Title, budget, h?.notes?.title), description: codeText(io, Kind.Description, budget, h?.notes?.description) }
    : undefined;
  const footprints = flag(io, which++, h && h.footprints.length > 0) ? codeBytes(io, Kind.Record, budget, h?.footprints) : new Uint8Array(0);

  return {
    half, mask, canonicalVersion, templateId, templateHash, catalogHash, aiUsed, proceduralUsed, saveVersion, appVersion,
    ...(createdAt === undefined ? {} : { createdAt }), contentHash, recipe, annotations, ...(notes ? { notes } : {}),
    templateRecord, planetCells, footprints, zoneCells, held: budget.spent,
  };
}
