import type { ReactNode } from 'react';
import type { AskRecord, FailedOn, JobView, LinkState, LiveConnection, PanelView, PanelZone, ProviderId, RepairAct, StorageNotice } from '../../agent/panel';
import type { RegionBounds } from '../../core/grid/rect';
import type { DockEdge } from '../shell/dock/panel-frame';
import type { HelperOf } from './derive/helpers';
import type { HeldView } from './hooks/use-held-view';

/** The projection and the shell's own state: what is shown, and whether the panel is open. */
export interface PanelViewProps {
  view: PanelView;
  /** Runner activity; inferred from the phase when omitted. */
  running?: boolean;
  /** Whether the panel is open; management and an opened record close with it. */
  open?: boolean;
  /** Counts the panel's openings, so a reopening during the close finds them closed too. */
  visit?: number;
  /** The zone a standalone mount opens on; the panel moves it from there itself. */
  initialZone?: PanelZone;
  /** Clock override used by deterministic mounts. */
  now?: number;
  /** When the in-flight turn's parts last moved, as the session store stamps it. */
  liveAt?: number;
  /** Maximum height supplied by the surrounding frame. */
  maxHeight?: string;
  /** The stage's block the window holds in view, where one stands, and what stands around the body (`hooks/use-held-view.ts`). */
  holds?: HeldView;
  /** Told both as they are laid out, and undefined once nothing is held. */
  onHolds?(held: HeldView | undefined): void;
  /** Told the height the floating window needs to show the foot's request whole over the body's floor, and undefined while it has that room. */
  onNeeds?(height: number | undefined): void;
  /** Current map name, the status card's fact where no model is chosen. */
  mapName?: string;
  /** How many helpers are at work, which the head's word says. */
  helpersWorking?: number;
  /** Finds the helper a hand-over row briefed: one at work, kept outside the replayable PanelView, or
   *  one its record kept. */
  helperOf?: HelperOf;
  /** The welcome's proposals, already rendered by the caller. */
  proposals?: ReactNode;
  /** Text handed to the field; seq distinguishes repeated identical text. */
  fill?: { text: string; seq: number };
  /** Told the field's text as it changes, which the welcome reads its chosen order from. */
  onDraft?(text: string): void;
  /** Notes their job never read, waiting in the session for the field to take them as text. */
  returned?: string;
  /** Whether CharacterHost owns the live character outside this tree. */
  hosted?: boolean;
  /** The interface is hidden, and the panel with it. */
  veiled?: boolean;
}

/** The connection the panel runs on. */
export interface PanelConnectionProps {
  /** Whether a credential is available. */
  connected: boolean;
  /** Whether the credential, endpoint and model form a usable connection. */
  ready?: boolean;
  /** Armed model display name. */
  modelName?: string;
  /** Connection captured by the running job. */
  liveConnection?: LiveConnection;
  /** The armed provider where the user can sign in with it, and when its held key came from a sign-in. */
  signIn?: { provider: ProviderId; at?: number };
  /** The armed connection as an incident records it; a standing error's repair is measured against it. */
  armed?: FailedOn;
}

/** The live connection an agent outside the app works through (`agent/panel-runtime.ts:outsideLink`), where the
 *  edition has one: its state and its verbs. A mount handed none shows nothing of it. */
export interface PanelOutsideProps {
  link: LinkState;
  /** What the prompt for the user's own agent names: the server's name in the agent host's configuration, its
   *  configuration entry as one line of JSON, the same start as a plain command, and the tool that gives the code. */
  setup: { server: string; config: string; command: string; tool: string };
  /** `typed` as the code field shows it, in the code's groups. */
  grouped(typed: string): string;
  /** Whether `typed` reads as a whole pairing code. */
  whole(typed: string): boolean;
  /** Opens the pairing step. */
  onPair(): void;
  /** Begins a connection with the code the user typed. */
  onBegin(code: string): void;
  /** Ends the connection, gives up one being made, or leaves the pairing step. */
  onEnd(): void;
}

/** The records: which are cleared or belong to another map, and how storage holds them. */
export interface PanelRecordProps {
  /** The map history's depth, which a rewind's reach and cost are measured against. */
  undoDepth?: number;
  /** Whose each entry of the map's history is (`agent/panel.ts:TakeBackFacts.byHand`). */
  byHand?: readonly (boolean | undefined)[];
  /** Record identities removed from both the active card and history. */
  cleared?: ReadonlySet<number>;
  /** Records tied to another known map. */
  otherMap?: ReadonlySet<number>;
  /** Records with no map identity. */
  unknownMap?: ReadonlySet<number>;
  /** Whether the session is an untouched restoration. */
  restored?: boolean;
  /** Session-storage health reported by the store. */
  storageNotice?: StorageNotice;
  /** The store put the standing storage notice down. */
  storageDown?: boolean;
}

/** The painted region a job works inside. */
export interface PanelRegionProps {
  /** Live painted region. A job keeps the region it was ordered under in its own JobView. */
  bounds?: RegionBounds | null;
  /** Whether the map is currently selecting a region. */
  marking?: boolean;
  /** Cell count affected by the open gate. */
  gateCells?: number;
  onMarkRegion?(): void;
  onClearRegion?(): void;
}

/** Giving pictures with the next order: ones the user chooses, or the view on screen. */
export interface PanelAttachProps {
  /** Whether the connected model takes pictures; where it takes none the menu's rows say so, none is added, and the
   *  ones chosen before stand dimmed under the same reason. */
  reads: boolean;
  /** Whether a chosen picture is still being read: a send asked meanwhile waits for it. */
  reading: boolean;
  /** The file types the chooser offers. */
  accept: string;
  /** The most pictures one order takes; at that many the menu's rows say so and no more is taken. */
  max: number;
  /** The pictures chosen for the next order, in the order they were chosen. */
  chosen: readonly { from: 'file' | 'view'; src: string }[];
  /** Reads chosen, pasted or dropped files as pictures of the order, as many as it still takes. */
  onFiles(files: readonly File[]): void;
  /** Takes the view on screen as a picture of the order. */
  onView(): void;
  /** Takes the chosen picture at `nth` off the order. */
  onRemove(nth: number): void;
}

/** Where the panel stands: floating, or docked to a side or the foot. */
export interface PanelDockProps {
  /** Whether the panel fills a dock region instead of floating over the map. */
  pinned?: boolean;
  /** Dock edge, read only while pinned; the foot takes no dock controls. */
  edge?: DockEdge;
  /** Intermediate dock-transition state; folded is hidden beneath the covering sheet. */
  away?: 'leaving' | 'folded';
  /** Whether the current viewport is too narrow to dock. */
  pinBlocked?: boolean;
  onTogglePin?(): void;
  onSwitchSide?(): void;
}

/** What a question's request answers with: a verdict, the approval of the rest of the job, the user's
 *  words (typed, or a quick answer taken). */
export type GateReply = 'allow' | 'allow-rest' | 'skip' | { words: string };

/** Every verb the panel routes out to the runner and the record store. */
export interface PanelVerbProps {
  onSend(text: string): void;
  /** Holds the running job at once. */
  onStop(): void;
  /** Ends the held job. */
  onEnd?(): void;
  /** Continues the held job. */
  onResume?(): void;
  onGateAnswer(gateId: string, reply: GateReply): void;
  onRetryNow?(): void;
  /** A repair from the foot's request, after the panel took its own part. */
  onRepair?(act: RepairAct): void;
  onRecallSteer?(steerSeq: number): void;
  /** Takes the returned notes from the session, which gives them up. */
  onTakeReturned?(): string | null;
  /** Takes `job` back to its checkpoint at this index. */
  onRewind?(job: JobView, checkpointIndex: number): void;
  onRewindAll?(job: JobView): void;
  onClearRecord?(orderSeq: number): void;
  onClearJobs?(): void;
  onDismissStorage?(): void;
}

/** Map pictures the renderer owner draws for the panel. */
export interface PanelPictureProps {
  /** Per-ask map thumbnail. */
  gateThumb?(ask: AskRecord): ReactNode;
  /** A running or waiting job's place, standing only while it is out of the map's view, `gap` px
   *  clear of what follows it; null for a job that has changed nothing yet. */
  liveSite?(job: JobView, gap?: number): ReactNode;
  /** A finished job's place as built, which a hold turns to the place before; null for a job that
   *  changed nothing. */
  resultSite?(job: JobView): ReactNode;
  /** A past job's place as the job left it, or with `rewound` the place its take-back restored;
   *  draws nothing where no picture is kept. */
  pastSite?(job: JobView, rewound: boolean): ReactNode;
}

/** What the panel is handed, by group: the projection, its connection, an outside agent's, records, region, dock,
 *  verbs and pictures. */
export interface PanelShellProps {
  panel: PanelViewProps;
  connection: PanelConnectionProps;
  outside?: PanelOutsideProps;
  records?: PanelRecordProps;
  region?: PanelRegionProps;
  /** Absent, the field offers no picture: a mount with no runner behind it. */
  attach?: PanelAttachProps;
  dock?: PanelDockProps;
  verbs: PanelVerbProps;
  pictures?: PanelPictureProps;
}
