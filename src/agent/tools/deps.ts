/** What every tool handler receives: the map, its executor and the seams the host wires. */
import type { DesignNotes } from '../../core/model/design-notes';
import type { GridState, MacroCoord } from '../../core/model/types';
import type { CustomTag, MapAnnotation } from '../../core/model/annotation/annotations';
import type { CommandExecutor } from '../../core/commands/command-executor';
import type { CellSet } from '../../core/grid/grids';
import type { CommandInfo, CommandOutcome } from '../../editor/commands/run';
import type { AdmitNested } from '../core/types';
import type { JobShortlist } from './reading/shortlist';
import type { TakenBack } from './stroke';

/** The user's single-block selection (mirrors state/store BlockRef). The editor's selection is a
 *  set; this surface has no vocabulary for a group, so a plural selection arrives here as null. */
type SelectedBlock = { kind: 'object'; id: string } | { kind: 'terrain'; x: number; y: number } | null;

/** What a map picture includes beyond the map: `notes` draws the planning annotations over it. */
export interface SnapshotOptions { notes?: boolean }

/** One job's script state: whose tools its scripts reach, what they keep between runs, and whether
 *  the reading legend has been shown. The executor makes one per job. */
export interface ScriptSession {
  role: 'lead' | 'district' | 'helper';
  /** The script's `S`: whatever its runs keep for later runs of the same job. */
  store: Record<string, unknown>;
  legendShown: boolean;
  /** The side a place of several parts is composed from, where its main thing fixed it; else read from the site. */
  front?: 'north' | 'south' | 'west' | 'east';
  /** The line a planned place is composed on: twice the coordinate of its middle across the way in, and whether it runs north to south. */
  line?: { upright: boolean; mid2: number };
  /** The cells this job made water, and the furniture group each ground was given, keyed by where the ground lies along the line. */
  wet?: string[];
  groups?: Record<string, string>;
  /** The grounds that were given a group, the ground the script named wild, each as x1, y1, x2, y2, and the wild plants set so far. */
  furnished?: [number, number, number, number][];
  wild?: [number, number, number, number][];
  /** The findings a check of this job has printed in full, so a later check counts them instead of printing them again. */
  said?: string[];
  wildCount?: number;
  /** The undo depth before each run that wrote, oldest first, so `undo` takes back whole runs. */
  runs: number[];
  /** How many undo entries each run taken back held, for `redo` to bring whole runs back. */
  undone: number[];
  /** Whether a script is running now: its own undo counts single writes. */
  running: boolean;
  /** The writes in a row this job was refused because the user's own stroke stayed open. */
  heldOff: number;
}

/** The planning annotations layer of one map, as a job's flow moves it. */
export interface AnnotationsLayer {
  shown(): boolean;
  /** Shows or hides the layer as the user's own control does. */
  set(shown: boolean): void;
  /** Calls `listener` after every edit of what is built on the map; returns the unsubscribe. */
  onBuilt(listener: () => void): () => void;
}

export interface AgentToolDeps {
  getState(): GridState;
  /** Resolves catalog names for human-facing approval summaries. */
  catalogName?(id: string): string | undefined;
  /** The interface language as a locale id: preset annotation tags are lettered in it. */
  interfaceLanguage?(): string;
  /** The design notes the job's map was opened with, once the text check approved them; null while it
   *  holds none a model may read. Absent where the wiring reads none. */
  designNotes?(): DesignNotes | null;
  getExecutor(): CommandExecutor;
  /** Applies one reversible edit to the finished notes and custom tags of the job’s captured map. */
  editAnnotations?(edit: (notes: { items: MapAnnotation[]; customTags: CustomTag[] }) => { items: MapAnnotation[]; customTags: CustomTag[] }): boolean;
  getRegion(): MacroCoord[];
  /** The planning annotations layer of the job's map, which the job's flow puts away while it builds
   *  (`exec/annotations-layer.ts`); absent where the job leaves the layer alone. */
  annotationsLayer?: AnnotationsLayer;
  /** The layer as the assistant's own annotation calls meet it: `away` while a job's building, not
   *  the user, has it hidden, and `show` brings it back for the edit. */
  ownAnnotations?: { away(): boolean; show(): void };
  /** The piece of work every stroke made through these deps is recorded as part of
   *  (`SourceContext.work`): a running script names itself here, so its steps in the map's history
   *  are known as its own. Absent outside a script. */
  work?: object;
  /** Whether the running job was stopped: a wait for the user's stroke to close ends on it. Absent outside a job. */
  stopped?(): boolean;
  /** How a tool waits `ms`; absent, a timer. */
  pause?(ms: number): Promise<void>;
  /** The running job's script session; absent outside a job, where a script starts a fresh one. */
  script?: ScriptSession;
  /** The job's gate for the calls a script makes: asked before each, it lets the call run, refuses
   *  it or ends the script there. Absent outside a job, where every call runs. */
  admit?: AdmitNested;
  /** The materials drawn for the running job, which its helpers share; absent outside a job. */
  shortlist?: JobShortlist;
  /** The clicked/selected block on canvas, if any. */
  getSelectedBlock?(): SelectedBlock;
  /** Undo-stack size recorded when the running job's first write committed. `undo` stops there, so
   *  the assistant cannot reverse edits the user made before the job started. Absent means 0. */
  undoFloor?(): number;
  /** The entries the running job's own `undo` took back (`stroke.ts:TakenBack`): `redo` brings back these and no other,
   *  so the assistant never redoes a step the user undid. Absent, its redo brings nothing back. */
  takenBack?: TakenBack;
  /** Visual acknowledgment hook — flashes the edited cells on the canvas, each set on the grid the
   *  tool names (wired to the renderer's commit flash; absent in headless tests). */
  onFlash?(sets: readonly CellSet[]): void;
  /** Calls `listener` once the live map is no longer the one this job edits (another map opened, a
   *  planet session, a restore); returns the unsubscribe. The runner aborts the job on it. */
  onMapLeft?(listener: () => void): () => void;
  /** Rendered-map snapshotter; wire only when the active model supports vision
   *  (supportsVision) — absence makes view_map degrade to the token grid. */
  snapshot?(opts?: SnapshotOptions): Promise<string | null>;
  /** Rendered crop of one rect (absolute map coordinates, corners inclusive); wire only on a
   *  vision seat whose renderer can crop — absence makes a region'd view_map degrade to the
   *  token grid, whether or not the full-map snapshotter is wired. */
  snapshotRegion?(rect: { x1: number; y1: number; x2: number; y2: number }, opts?: SnapshotOptions): Promise<string | null>;
  /** The level picture of a rectangle of terrain cells, the whole map without one
   *  (`exec/snapshot.ts:takeGroundSnapshot`); wired only where `snapshot` is, so a seat that reads no
   *  pictures draws and encodes none. */
  snapshotGround?(rect?: { x1: number; y1: number; x2: number; y2: number }): Promise<{ url: string; origin: { x: number; y: number }; scale: number }>;
  /** The picture of a look for the job's record, on a seat whose model reads none: the rect in
   *  absolute map coordinates, corners inclusive, the whole map without one. Wired only where
   *  `snapshot` is not; null with no renderer to draw with. */
  scene?(look: { rect?: { x1: number; y1: number; x2: number; y2: number }; layer: 'map' | 'plan' | 'ground' }): Promise<string | null>;
  /**
   * AI provenance descriptor (provider/model + per-edit approval). Absent in headless tests
   * defaults to AI-write with no provider details.
   *
   * `toolCallId` is the call the stroke belongs to, handed in by `executeToolCall` — the stroke
   * runner is given `deps` and never the call, and the export disclosure has to name which call a
   * human approved (`AiAccepted`) as against one that ran under an approval of the rest of its job.
   */
  getProvenanceSource?(toolCallId?: string): {
    provider?: string; model?: string; toolCallId?: string; userApproved?: boolean;
  };
  /** The editor's commands with their present values; the app-action tools offer a job those their
   *  policy allows. Browser-only; absent in headless runs, where the tools report so. */
  listAppActions?(): CommandInfo[];
  /** Runs one command by id; an unknown id, a bad argument or a refusal answers with its reason. */
  runAppAction?(id: string, args: Record<string, unknown>): Promise<CommandOutcome>;
}
