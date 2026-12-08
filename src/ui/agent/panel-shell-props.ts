import type { ReactNode } from 'react';
import type { AskRecord, GateOption, JobView, LiveConnection, PanelView, PanelZone, ProviderId, RepairAct, StorageNotice } from '../../agent/panel';
import type { RegionBounds } from '../../core/grid/rect';
import type { DockEdge } from '../shell/panel-frame';
import type { LaneViews } from './record/Lane';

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
  /** Current map name for the status card's metadata. */
  mapName?: string;
  /** Ephemeral helper progress, kept outside the replayable PanelView. */
  lane?: LaneViews;
  /** Optional idle sketch card, already rendered by the caller. */
  sketchbook?: ReactNode;
  /** External composer fill; seq distinguishes repeated identical text. */
  fill?: { text: string; seq: number };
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
  /** Armed provider display name. */
  providerName?: string;
  /** Armed model display name. */
  modelName?: string;
  /** Connection captured by the running job. */
  liveConnection?: LiveConnection;
  connectionMeta?: string;
  /** The armed provider where the user can sign in with it, and when its held key came from a sign-in. */
  signIn?: { provider: ProviderId; at?: number };
}

/** The records: which are filed, cleared or belong to another map, and how storage holds them. */
export interface PanelRecordProps {
  /** Live undo depth used to identify rolled-back jobs. */
  undoDepth?: number;
  /** Settled records filed into history. */
  filed?: ReadonlySet<number>;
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
  /** Live painted region. Running tickets retain their own captured JobView region. */
  bounds?: RegionBounds | null;
  /** Whether the map is currently selecting a region. */
  marking?: boolean;
  /** Cell count affected by the open gate. */
  gateCells?: number;
  onMarkRegion?(): void;
  onClearRegion?(): void;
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

/** What a gate's card answers with: a verdict, the user's words (typed, or a quick answer taken) or
 *  one of the options it offered, by index. */
export type GateReply = 'allow' | 'skip' | { words: string } | { option: number };

/** Every verb the panel routes out to the runner and the record store. */
export interface PanelVerbProps {
  onSend(text: string): void;
  onStop(): void;
  onPause(): void;
  onResume?(): void;
  onGateAnswer(gateId: string, reply: GateReply): void;
  onRetryNow?(): void;
  /** A repair from the desk card, a banner or a held offer, after the panel took its own part. */
  onRepair?(act: RepairAct): void;
  onRecallSteer?(steerSeq: number): void;
  /** Takes `job` back to its checkpoint at this index. */
  onRewind?(job: JobView, checkpointIndex: number): void;
  onRollBack?(job: JobView): void;
  onRewindAll?(job: JobView): void;
  onKeepGoing?(job: JobView): void;
  /** Settles and files a currently held job. */
  onSetAside?(orderSeq: number): void;
  onFileAway?(orderSeq: number): void;
  onClearRecord?(orderSeq: number): void;
  onClearJobs?(): void;
  onDismissStorage?(): void;
}

/** Map pictures the renderer owner draws for the panel. */
export interface PanelPictureProps {
  /** Per-ask map thumbnail. */
  gateThumb?(ask: AskRecord): ReactNode;
  /** Per-option map thumbnail. */
  optionThumb?(option: GateOption): ReactNode;
  /** Captures a live map region at the requested size. */
  regionShot?(bounds: RegionBounds, width: number, height: number): ReactNode;
  /** Captures a settled build for its receipt. */
  recordShot?(job: JobView): ReactNode;
  recordStamp?(job: JobView): string;
}

/** What the panel is handed, by group: the projection, its connection, records, region, dock,
 *  verbs and pictures. */
export interface PanelShellProps {
  panel: PanelViewProps;
  connection: PanelConnectionProps;
  records?: PanelRecordProps;
  region?: PanelRegionProps;
  dock?: PanelDockProps;
  verbs: PanelVerbProps;
  pictures?: PanelPictureProps;
}
