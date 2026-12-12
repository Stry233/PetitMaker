/** Versioned save contracts. Pure migrations run before decoding. */
import type { SerializedProvenance } from '../../../core/provenance/serialize';
import type { ImageAttribution } from '../../../core/model/types';
import type { SerializedTemplate } from '../planet-codec';
import type { MapNotes } from '../../../core/model/types';

export type { MapNotes };

/** What an exported map file names itself as, beside a planet file's and a blueprint file's names.
 *  A file without it, as every file written before the marker, is a map by its name or type. */
export const MAP_FILE_FORMAT = 'petitmaker.map';

/** The on-disk save-format version this build writes. Bump on every breaking
 *  change and add a matching migration in ./migrations. */
export const CURRENT_VERSION = 3;

/** A persisted object record (current wire shape). Mirrors the encoder in json-codec. */
export interface SaveObject {
  id: string;
  catalogId: string;
  x: number;
  y: number;
  rotation: number;
  elevation?: number;
  spanLength?: number;
  corners?: string;
  patchOnly?: boolean;
}

/** Camera poses are stored separately because the 2D and 3D views use different coordinates. The
 *  wire shape of `state/view-camera.ts:ViewCameras`, restated so a written version stays fixed
 *  when the editor's own type changes. */
export interface PersistedCamera {
  view2d?: { x: number; y: number; zoom: number; rotation?: number };
  view3d?: { az: number; el: number; dist: number; tx?: number; tz?: number };
}

/** The current on-disk save envelope. */
export interface SaveFile {
  /** `MAP_FILE_FORMAT` on an exported file; a save record kept by the app carries none. */
  format?: string;
  version: number; // always CURRENT_VERSION when freshly written
  templateId: string;
  /** The embedded planet, present only for custom templates. */
  template?: SerializedTemplate;
  cells: string;
  objects: SaveObject[];
  /** The footprints of the items in `objects` that differ from the baseline (`save/footprints.ts`). */
  footprints?: unknown;
  metadata: { savedAt: string };
  provenance?: SerializedProvenance;
  /** Additive sections need no version bump. Their owning codecs validate unknown input. */
  notes?: MapNotes;
  imageAttribution?: ImageAttribution;
  /** Optional annotation data, validated and bounded by json-codec. */
  annotations?: unknown;
  /** Placed blueprints kept as groups (`save/groups-codec.ts`), validated against the decoded map. */
  groups?: unknown;
  generation?: unknown;
  session?: unknown;
  history?: unknown;
  stats?: unknown;
  catalogInfo?: unknown;
  manifest?: unknown;
  /** Optional per-view camera state for autosave. */
  camera?: PersistedCamera;
}

/** Untrusted JSON envelope. Migrations depend on this wire shape rather than mutable domain types. */
export type RawSave = Record<string, unknown> & { version?: number };

/** Lifts a save from version `from` to `from + 1`. Pure JSON → JSON: treat the input as
 *  read-only and return a fresh (or shallow-copied) object — the engine copies the result
 *  before stamping the version, but it cannot protect nested data a migration mutates. */
export interface Migration {
  /** The version this migration consumes. */
  readonly from: number;
  /** What changed and why — surfaced in code review and the migration list. */
  readonly description: string;
  migrate(raw: RawSave): RawSave;
}
