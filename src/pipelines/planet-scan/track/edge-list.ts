/** The path's edges as the tracker records them: each edge's kind, how its shift was found, and the growable list that holds them. */

export const EDGE_CONSECUTIVE = 0;
export const EDGE_CLOSURE = 1;
/** A revisit whose verified shift lay beyond the tracking gate; kept for reporting, weight 0. */
export const EDGE_GATED = 2;

/** The shift was verified on the whole tiles or the predicted overlap. */
export const SOURCE_VERIFIED = 0;
/** The shift was found by trying recovery shifts after the whole tiles did not match. */
export const SOURCE_RECOVERED = 1;
/** No match verified; the edge repeats the previous step. */
export const SOURCE_ASSUMED = 2;
/** No match verified; the two frames' own lines place the step (`lattice.ts:bridgeLostSteps`). */
export const SOURCE_LINES = 3;

/** A growable list of path edges in typed arrays. */
export class EdgeList {
  count = 0;
  a = new Int32Array(64);
  b = new Int32Array(64);
  dx = new Float64Array(64);
  dy = new Float64Array(64);
  /** Prior weight: 1 for a matched shift, the outlier weight for an assumed one, 0 when gated. */
  weight = new Float64Array(64);
  kind = new Uint8Array(64);
  source = new Uint8Array(64);
  /** Overlap correlation of the match; NaN for an assumed edge. */
  ncc = new Float64Array(64);

  add(a: number, b: number, edge: { dx: number; dy: number; weight: number; kind: number; source?: number; ncc?: number }): void {
    const { dx, dy, weight, kind, source = SOURCE_VERIFIED, ncc = Number.NaN } = edge;
    if (this.count === this.a.length) this.grow();
    const i = this.count++;
    this.a[i] = a;
    this.b[i] = b;
    this.dx[i] = dx;
    this.dy[i] = dy;
    this.weight[i] = weight;
    this.kind[i] = kind;
    this.source[i] = source;
    this.ncc[i] = ncc;
  }

  private grow(): void {
    const n = this.a.length * 2;
    const copy = <T extends Int32Array | Float64Array | Uint8Array>(src: T, make: (n: number) => T): T => {
      const out = make(n);
      out.set(src);
      return out;
    };
    this.a = copy(this.a, (k) => new Int32Array(k));
    this.b = copy(this.b, (k) => new Int32Array(k));
    this.dx = copy(this.dx, (k) => new Float64Array(k));
    this.dy = copy(this.dy, (k) => new Float64Array(k));
    this.weight = copy(this.weight, (k) => new Float64Array(k));
    this.kind = copy(this.kind, (k) => new Uint8Array(k));
    this.source = copy(this.source, (k) => new Uint8Array(k));
    this.ncc = copy(this.ncc, (k) => new Float64Array(k));
  }
}
