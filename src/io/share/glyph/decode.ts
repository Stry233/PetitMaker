import {
  TOP_ROWS, CURRENT_TOP_ROWS, RS_N, RS_K, HEADER_NSYM, HEADER_VERSION,
  HEADER_OFFSET, HEADER_MODULES, FINDER, CALIB_CELLS,
  TIERS, type Tier, calibrationRect, headerModuleAt, nBlocks,
  MIN_MODULE_BASE,
} from './geometry';
import { dataCellAt, KNOWN_PROFILES, planFor, type GlyphPlan } from './profiles';
import {
  PALETTE8_INDICES, HEADER_LEVELS, classify, paletteForVersion, type RGB,
} from './palette';
import { rsDecode } from './rs';
import { deinterleave, deinterleaveErasures } from './interleave';
import { bytesToSymbols, symbolsToBytes, symbolErasuresToByteErasures } from './bitpack';
import { crc32 } from '../../../core/base/crc32';
import { whiten } from './encode';
import { convolutionDecode, codedBits } from './convolution';
import { BlockRecovery, type RecoveryBudget } from './recovery';
import { fitSparse, polishSparse, readSparse, type SparseFit } from './sparse-read';
import { clusterLevels, headerBytesAt, headerBytesInSequence } from './header-read';
import { findFinders, luminance, measureRise, refineGeometry, sampleRect, type Geometry, type Raster } from './finders';

const ERASURE_CONFIDENCE = 0.2;
const NEWEST_PROFILE = Math.max(...KNOWN_PROFILES.map((profile) => profile.id));

/** What a read found: the payload, or why there is none. A header that passes its Reed-Solomon check
 *  is a PetitGlyph, so `damaged` is a code whose payload could not be recovered and `newer` one whose
 *  header names a version or profile this build does not know; `nothing` found no such header;
 *  `shrunk` found a code whose picture is smaller than any export draws one (`MIN_MODULE_BASE`). */
export type GlyphRead = { payload: Uint8Array } | { payload: null; found: 'nothing' | 'damaged' | 'shrunk' | 'newer' };

/** How far under `MIN_MODULE_BASE` a measured module must fall before the picture reads as shrunk,
 *  in pixels: the finder measure of a full-size export is within a fraction of a pixel. */
const SHRUNK_MARGIN = 0.5;

/** The headers the finder candidates of one read carried; `module` is the largest module, in pixels,
 *  of a current code whose header this build read, 0 for none. */
interface HeaderEvidence { known: boolean; newer: boolean; module: number }

/** A Reed-Solomon-valid header this build cannot parse because a later build wrote it. */
function isNewerHeader(bytes: Uint8Array): boolean {
  const version = bytes[HEADER_OFFSET.version]!;
  return version > HEADER_VERSION || (version === HEADER_VERSION && bytes[HEADER_OFFSET.tier]! > NEWEST_PROFILE);
}

const HEADER_LUMAS = HEADER_LEVELS.map((color) => luminance(color));

interface HeaderBase { payloadLen: number; crc: number; palette: readonly RGB[] }
interface LegacyHeader extends HeaderBase { kind: 'legacy'; tier: Tier }
interface CurrentHeader extends HeaderBase { kind: 'current'; plan: GlyphPlan }
type Header = LegacyHeader | CurrentHeader;

interface CurrentCandidate {
  geometry: Geometry;
  header: CurrentHeader;
  centroids: readonly RGB[];
  recovery: BlockRecovery;
}

/** A sparse band's header and where a finder pair put the band. */
interface SparseCandidate { geometry: Geometry; header: CurrentHeader }

/** The fits of a sparse band that are polished, best first, for the one decoding a read spends. */
const SPARSE_POLISHED = 2;

function parseHeader(bytes: Uint8Array): Header | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(HEADER_OFFSET.version);
  const transportId = view.getUint8(HEADER_OFFSET.tier);
  const payloadLen = view.getUint16(HEADER_OFFSET.payloadLen, true);
  const crc = view.getUint32(HEADER_OFFSET.crc, true);
  if (version === 1 || version === 2) {
    const palette = paletteForVersion(version);
    const tier = TIERS[transportId];
    if (!palette || !tier || payloadLen > tier.payloadCap) return null;
    return { kind: 'legacy', palette, tier, payloadLen, crc };
  }
  if (version !== HEADER_VERSION) return null;
  const profile = KNOWN_PROFILES.find((item) => item.id === transportId);
  if (!profile || profile.id !== transportId) return null;
  const plan = planFor(payloadLen, profile);
  if (!plan) return null;
  return { kind: 'current', palette: profile.palette, plan, payloadLen, crc };
}

function decodeLegacy(
  img: Raster,
  geometry: Geometry,
  header: LegacyHeader,
  centroids: readonly RGB[],
): Uint8Array | null {
  const { ox, oy, module } = geometry;
  const { tier, payloadLen, crc } = header;
  const blockCount = nBlocks(tier);
  const streamBytes = blockCount * RS_N;
  const symbolCount = Math.ceil((streamBytes * 8) / tier.bits);
  const size = module / tier.div;
  const dataY = oy + TOP_ROWS * module;
  const palette = tier.colors === 8 ? PALETTE8_INDICES.map((index) => centroids[index]!) : centroids;
  const symbols: number[] = new Array(symbolCount);
  const erased: number[] = [];
  for (let k = 0; k < symbolCount; k++) {
    const col = k % tier.dataCols;
    const row = Math.floor(k / tier.dataCols);
    const sample = sampleRect(img, { x0: ox + col * size, y0: dataY + row * size, w: size, h: size });
    if (!sample) return null;
    const hit = classify(sample, palette);
    symbols[k] = hit.idx;
    if (hit.confidence < ERASURE_CONFIDENCE) erased.push(k);
  }

  const stream = whiten(symbolsToBytes(symbols, tier.bits, streamBytes));
  const byteErasures = symbolErasuresToByteErasures(erased, tier.bits, streamBytes);
  const blocks = deinterleave(stream, blockCount, RS_N);
  const blockErasures = deinterleaveErasures(byteErasures, blockCount, RS_N);
  const full = new Uint8Array(blockCount * RS_K);
  for (let block = 0; block < blockCount; block++) {
    if (blockErasures[block]!.length > RS_N - RS_K) return null;
    const decoded = rsDecode(blocks[block]!, RS_N - RS_K, blockErasures[block]!);
    if (!decoded) return null;
    full.set(decoded, block * RS_K);
  }
  if (payloadLen > full.length) return null;
  const payload = full.slice(0, payloadLen);
  return (crc32(payload) >>> 0) === (crc >>> 0) ? payload : null;
}

function decodeCurrent(
  img: Raster, geometry: Geometry, header: CurrentHeader, centroids: readonly RGB[], recovery: BlockRecovery,
): Uint8Array | null {
  const still = { dx: 0, dy: 0, gain: 1, sharpen: 0, radius: 1 };
  return recoverCurrent(img, { geometry, header, centroids, recovery }, still, { attempts: 1000 });
}

/** The luma of each header module as the mean of nine bilinear samples across its middle half. */
function headerMeans(img: Raster, geometry: Geometry): number[] {
  const { rgba, width, height } = img;
  const { ox, oy, module } = geometry;
  const at = (x: number, y: number): number => {
    const sx = Math.max(0, Math.min(width - 1.001, x - 0.5)), sy = Math.max(0, Math.min(height - 1.001, y - 0.5));
    const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
    const pixel = (px: number, py: number): number => {
      const p = (py * width + px) * 4;
      return luminance([rgba[p]!, rgba[p + 1]!, rgba[p + 2]!]);
    };
    return (1 - fy) * ((1 - fx) * pixel(ix, iy) + fx * pixel(ix + 1, iy)) + fy * ((1 - fx) * pixel(ix, iy + 1) + fx * pixel(ix + 1, iy + 1));
  };
  const means: number[] = [];
  for (let k = 0; k < HEADER_MODULES; k++) {
    const { col, row } = headerModuleAt(k);
    let sum = 0;
    for (const dy of [-0.25, 0, 0.25]) for (const dx of [-0.25, 0, 0.25]) sum += at(ox + (col + 0.5 + dx) * module, oy + (row + 0.5 + dy) * module);
    means.push(sum / 9);
  }
  return means;
}

/** What the finder candidates of one read gave so far: the current codes still to recover, the sparse bands still to read, and the headers seen. */
interface Reading { current: CurrentCandidate[]; sparse: SparseCandidate[]; evidence: HeaderEvidence }

/** Reads the code at `geometry`. */
function decodeAt(img: Raster, geometry: Geometry, reading: Reading): Uint8Array | null {
  const { current, sparse, evidence } = reading;
  const { ox, oy, module } = geometry;
  const ink = sampleRect(img, { x0: ox, y0: oy, w: FINDER * module, h: FINDER * module });
  const paper = sampleRect(img, { x0: ox + 80 * module, y0: oy + module, w: module, h: module });
  if (!ink || !paper) return null;
  const inkY = luminance(ink);
  const paperY = luminance(paper);
  const headerReferences = HEADER_LUMAS.map((value) => inkY + (paperY - inkY) * (value / 255));

  const headerValues: number[] = [];
  for (let k = 0; k < HEADER_MODULES; k++) {
    const { col, row } = headerModuleAt(k);
    const sample = sampleRect(img, { x0: ox + col * module, y0: oy + row * module, w: module, h: module });
    if (!sample) return null;
    headerValues.push(luminance(sample));
  }
  let headerBytes = headerBytesAt(headerValues, headerReferences, HEADER_NSYM);
  let header = headerBytes && parseHeader(headerBytes);
  if (!header) {
    // A strong recompression of a small picture lightens the dark modules past the levels the
    // finder and the paper give; the modules' own four clusters still stand apart, and where a
    // resize ran the modules together, their best sequence does.
    const levels = clusterLevels(headerValues);
    // The mean of each module's middle steadies a module of a few pixels, where one pixel's recompression noise decides a median.
    const means = headerMeans(img, geometry);
    const meanLevels = clusterLevels(means);
    const readings = [
      () => headerBytesAt(headerValues, levels, HEADER_NSYM / 2),
      () => headerBytesInSequence(headerValues, levels, paperY),
      () => headerBytesAt(means, meanLevels, HEADER_NSYM / 2),
      () => headerBytesInSequence(means, meanLevels, paperY),
    ];
    for (const read of readings) {
      const bytes = read();
      const parsed = bytes && parseHeader(bytes);
      if (parsed) { headerBytes = bytes; header = parsed; break; }
    }
  }
  if (!headerBytes) return null;
  if (!header) {
    if (isNewerHeader(headerBytes)) evidence.newer = true;
    return null;
  }
  evidence.known = true;
  // Only the current transport's exports are bound to `MIN_MODULE_BASE`.
  if (header.kind !== 'legacy') evidence.module = Math.max(evidence.module, module);

  const centroids: RGB[] = [];
  for (let i = 0; i < header.palette.length; i++) {
    const { col, row } = calibrationRect(i);
    const sample = sampleRect(img, { x0: ox + col * module, y0: oy + row * module, w: CALIB_CELLS * module, h: CALIB_CELLS * module });
    if (!sample) return null;
    centroids.push(sample);
  }

  if (header.kind === 'legacy') return decodeLegacy(img, geometry, header, centroids);
  if (header.plan.profile.sparse) {
    sparse.push({ geometry, header });
    return null;
  }
  const matching = current.find((candidate) => candidate.header.crc === header.crc
    && candidate.header.payloadLen === header.payloadLen
    && candidate.header.plan.profile.id === header.plan.profile.id);
  const recovery = matching?.recovery ?? new BlockRecovery(header.plan, header.payloadLen, header.crc);
  current.push({ geometry, header, centroids, recovery });
  return decodeCurrent(img, geometry, header, centroids, recovery);
}

function recoverCurrent(
  img: Raster, candidate: CurrentCandidate,
  tune: { dx: number; dy: number; gain: number; sharpen: number; radius: number }, budget: RecoveryBudget,
  spanAdjustment = 0,
): Uint8Array | null {
  const { rgba, width, height } = img;
  const { dx, dy, gain, sharpen, radius } = tune;
  const { geometry, header: { plan }, centroids, recovery } = candidate;
  const { profile } = plan;
  const size = geometry.module / profile.div;
  const pixel = (x: number, y: number): RGB => {
    const weight = (v: number): number => {
      const a = Math.abs(v);
      return a < 1 ? 1.5 * a * a * a - 2.5 * a * a + 1 : a < 2 ? -0.5 * a * a * a + 2.5 * a * a - 4 * a + 2 : 0;
    };
    const sx = x - 0.5, sy = y - 0.5;
    const color = [0, 0, 0];
    for (let iy = Math.floor(sy) - 1; iy <= Math.floor(sy) + 2; iy++) {
      for (let ix = Math.floor(sx) - 1; ix <= Math.floor(sx) + 2; ix++) {
        const w = weight(sx - ix) * weight(sy - iy);
        const p = (Math.max(0, Math.min(height - 1, iy)) * width + Math.max(0, Math.min(width - 1, ix))) * 4;
        for (let channel = 0; channel < 3; channel++) color[channel]! += rgba[p + channel]! * w;
      }
    }
    return color as unknown as RGB;
  };
  const soft = new Float32Array(codedBits(plan.streamBytes));
  const anchors = centroids.map(luminance);
  const mid = (anchors[0]! + anchors[3]!) / 2;
  const levels = anchors.map((value) => mid + (value - mid) * gain);
  for (let k = 0; k < plan.symbolCount; k++) {
    const { col, row } = dataCellAt(k, plan);
    const x = geometry.ox + (col + 0.5) * size + dx + ((col + 0.5) / profile.dataCols - 0.5) * spanAdjustment;
    const y = geometry.oy + CURRENT_TOP_ROWS * geometry.module + (row + 0.5) * size + dy;
    let value = luminance(pixel(x, y));
    if (sharpen > 0) {
      const neighbors = [pixel(x - radius, y), pixel(x + radius, y), pixel(x, y - radius), pixel(x, y + radius)];
      value += sharpen * (value - neighbors.reduce((sum, c) => sum + luminance(c), 0) / 4);
    }
    const distances = levels.map((level) => (value - level) ** 2);
    const labels = [0, 1, 3, 2];
    for (let bit = 0; bit < 2 && k * 2 + bit < soft.length; bit++) {
      let zero = Infinity, one = Infinity;
      for (let l = 0; l < 4; l++) {
        if ((labels[l]! >>> (1 - bit)) & 1) one = Math.min(one, distances[l]!);
        else zero = Math.min(zero, distances[l]!);
      }
      soft[k * 2 + bit] = Math.max(-4000, Math.min(4000, zero - one));
    }
  }
  const stream = convolutionDecode(soft, plan.streamBytes);
  return recovery.read(bytesToSymbols(stream, 2), Array(plan.streamBytes * 4).fill(1), budget);
}

/** Reads a sparse band at the candidate geometry whose pilots fit best, each taken as the finder
 *  pair gave it and as the finders' ink centres refine it; one decoding bounds a failed read. */
function readSparseBand(img: Raster, candidates: readonly SparseCandidate[]): Uint8Array | null {
  const fits: { fit: SparseFit; header: CurrentHeader }[] = [];
  for (const { geometry, header } of candidates) {
    const { ox, oy, module } = refineGeometry(img, geometry);
    for (const at of [measureRise(img, geometry, header.plan), measureRise(img, { ox, oy, module }, header.plan)]) {
      const fit = fitSparse(img.rgba, img.width, img.height, at, header.plan);
      if (fit) fits.push({ fit, header });
    }
  }
  fits.sort((a, b) => a.fit.equaliser.variance - b.fit.equaliser.variance);
  const polished = fits.slice(0, SPARSE_POLISHED).map(({ fit, header }) => ({ fit: polishSparse(fit), header }));
  polished.sort((a, b) => a.fit.equaliser.variance - b.fit.equaliser.variance);
  const best = polished[0];
  return best ? readSparse(best.fit, best.header.payloadLen, best.header.crc) : null;
}

/** Read a PetitGlyph from a larger RGBA image, saying why when there is no payload. */
export function readGlyph(rgba: Uint8Array, width: number, height: number): GlyphRead {
  const evidence: HeaderEvidence = { known: false, newer: false, module: 0 };
  const payload = searchGlyph(rgba, width, height, evidence);
  if (payload) return { payload };
  if (evidence.known) return { payload: null, found: evidence.module > 0 && evidence.module < MIN_MODULE_BASE - SHRUNK_MARGIN ? 'shrunk' : 'damaged' };
  return { payload: null, found: evidence.newer ? 'newer' : 'nothing' };
}

function searchGlyph(rgba: Uint8Array, width: number, height: number, evidence: HeaderEvidence): Uint8Array | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
    || width * height * 4 !== rgba.length) return null;
  const img: Raster = { rgba, width, height };
  let candidates: Geometry[];
  try {
    candidates = findFinders(img);
  } catch {
    return null;
  }
  const current: CurrentCandidate[] = [];
  const sparse: SparseCandidate[] = [];
  const reading: Reading = { current, sparse, evidence };
  for (const geometry of candidates) {
    try {
      const payload = decodeAt(img, geometry, reading);
      if (payload) return payload;
    } catch {
      // A malformed candidate does not prevent testing the remaining finder pairs.
    }
  }
  if (!evidence.known) {
    // A header a resize shrank to a few pixels a module is read only from the finders' ink centres,
    // and the finders of a shrunken band may need the second look.
    const further = findFinders(img, true);
    const refined = (geometry: Geometry) => (): Geometry => {
      const { ox, oy, module } = refineGeometry(img, geometry);
      return { ox, oy, module };
    };
    const places = [...further.map((geometry) => () => geometry), ...candidates.map(refined), ...further.map(refined)];
    for (const place of places) {
      try {
        const payload = decodeAt(img, place(), reading);
        if (payload) return payload;
      } catch {
        // As above.
      }
    }
  }
  const fromSparse = readSparseBand(img, sparse);
  if (fromSparse) return fromSparse;
  for (const candidate of current.slice()) {
    const { ox, oy, module } = refineGeometry(img, candidate.geometry);
    const geometry = { ox, oy, module };
    const centroids = candidate.centroids.map((_, i): RGB => {
      const rect = calibrationRect(i);
      const x = Math.floor(geometry.ox + (rect.col + CALIB_CELLS / 2) * geometry.module);
      const y = Math.floor(geometry.oy + (rect.row + CALIB_CELLS / 2) * geometry.module);
      const p = (y * width + x) * 4;
      return [rgba[p]!, rgba[p + 1]!, rgba[p + 2]!];
    });
    current.push({ ...candidate, geometry, centroids });
  }
  // A pass spends a few attempts on each block it cannot repair; the budget bounds a ribbon that never reads.
  const budget: RecoveryBudget = { attempts: 16_000 };
  const offsets = [[0, 0], [0, -0.25], [0, 0.25], [-0.25, 0], [0.25, 0],
    [-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const;
  // Recompression changes color separation and pixel phase; the complete payload still needs its CRC.
  for (const [gain, sharpen, radius, span] of [[1, 0, 1, 0], [0.85, 0, 1, 0], [1, 0.25, 1, 0], [1, 0.5, 1, 0],
    [1, 0, 1, 1], [1, 0, 1, -1]] as const) {
    for (const [dx, dy] of offsets) for (const candidate of current) {
      const payload = recoverCurrent(img, candidate, { dx: dx, dy: dy, gain: gain, sharpen: sharpen, radius: radius }, budget, span);
      if (payload) return payload;
      if (budget.attempts <= 0) return null;
    }
  }
  return null;
}
