/**
 * A 2D renderer's hold on what it drew of the map: let go while its view stays off screen where
 * one view is built at a time (`shared/viewport/one-view.ts`), drawn again as the view returns, and
 * drawn for a live capture asked for meanwhile.
 */

/** How long, in ms, a map drawn again for a live capture stays drawn after the last capture asked,
 *  so the captures of one export share one drawing. */
const RELEASE_AGAIN_MS = 2000;

/** What the hold asks of its renderer. */
interface MapReleaseHost {
  /** Destroys what the map's layers drew. */
  drop(): void;
  /** Draws the map whole as it stands, where the renderer has one. */
  draw(): void;
}

export class MapRelease {
  private letGo = false;
  /** The wait after which a map drawn again for a capture is let go again. */
  private again: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly host: MapReleaseHost) {}

  /** Whether the map's drawings are let go. */
  get released(): boolean {
    return this.letGo;
  }

  release(): void {
    this.stop();
    if (this.letGo) return;
    this.letGo = true;
    this.host.drop();
  }

  /** Draws the map again; nothing where its drawings were not let go. */
  restore(): void {
    this.stop();
    if (!this.letGo) return;
    this.letGo = false;
    this.host.draw();
  }

  /** Runs a live capture over the map's drawings: one asked for while they are let go draws them
   *  for it, and they go again once no capture has asked for `RELEASE_AGAIN_MS`. */
  drawnFor<T>(capture: () => T): T {
    if (!this.letGo && this.again === null) return capture();
    this.restore();
    try {
      return capture();
    } finally {
      this.again = setTimeout(() => this.release(), RELEASE_AGAIN_MS);
    }
  }

  /** Forgets the wait to let the map go again. */
  stop(): void {
    if (this.again !== null) clearTimeout(this.again);
    this.again = null;
  }
}
