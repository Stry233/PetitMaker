/**
 * A map that reads through to `base` and keeps its own writes and deletions apart, so a copy of a
 * large map that changes a few keys costs those keys, not the map. It answers every Map question as
 * a copy of `base` with those changes would, iteration order included, as long as `base` does not
 * change while the overlay is read. A structured clone or a posted message carries only its own
 * writes, so one that travels is copied into a plain Map first.
 */
export class OverlayMap<K, V> extends Map<K, V> {
  /** Keys of `base` this map has deleted and not set again; made at the first deletion, since most
   *  overlays are probes that delete nothing from most of their maps. */
  private gone: Set<K> | undefined;
  /** Keys of `base` deleted and set again: a copy iterates them where they were set, after `base`'s. */
  private moved: Set<K> | undefined;
  /** How many of its own keys `base` does not hold. */
  private added = 0;

  constructor(private readonly base: ReadonlyMap<K, V>) {
    super();
  }

  override get(key: K): V | undefined {
    if (super.has(key)) return super.get(key);
    return this.gone?.has(key) ? undefined : this.base.get(key);
  }

  override has(key: K): boolean {
    return super.has(key) || (!this.gone?.has(key) && this.base.has(key));
  }

  override set(key: K, value: V): this {
    if (this.gone?.delete(key)) (this.moved ??= new Set()).add(key);
    else if (!super.has(key) && !this.base.has(key)) this.added++;
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    const had = this.has(key);
    if (this.base.has(key)) {
      (this.gone ??= new Set()).add(key);
      this.moved?.delete(key);
    } else if (super.has(key)) this.added--;
    super.delete(key);
    return had;
  }

  override clear(): void {
    super.clear();
    this.moved?.clear();
    this.added = 0;
    for (const key of this.base.keys()) (this.gone ??= new Set()).add(key);
  }

  override get size(): number {
    return this.base.size - (this.gone?.size ?? 0) + this.added;
  }

  override *entries(): MapIterator<[K, V]> {
    for (const [key, value] of this.base) {
      if (this.gone?.has(key) || this.moved?.has(key)) continue;
      yield [key, super.has(key) ? super.get(key)! : value];
    }
    for (const [key, value] of super.entries()) if (this.moved?.has(key) || !this.base.has(key)) yield [key, value];
  }

  override *keys(): MapIterator<K> {
    for (const [key] of this.entries()) yield key;
  }

  override *values(): MapIterator<V> {
    for (const [, value] of this.entries()) yield value;
  }

  override [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }

  override forEach(fn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void {
    for (const [key, value] of this.entries()) fn.call(thisArg, value, key, this);
  }
}
