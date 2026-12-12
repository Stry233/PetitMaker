/* Which surfaces the job zone stands: where each job stands (`agent/panel.ts:jobStanding`), shown
 * through the zone and the panel's own marks. */
import {
  type FailedOn, type JobStanding, type PanelView, type PanelZone, type StorageNotice, type TroubleClass, type TroubleStanding,
  jobStanding, troubleStanding,
} from '../../../agent/panel';

/** The notices about the session's storage. */
export type StorageClass = Extract<TroubleClass, 'storage-pruned' | 'storage-full' | 'storage-corrupt'>;

interface SessionInputs {
  view: PanelView;
  connected: boolean;
  zone: PanelZone;
  cleared: ReadonlySet<number>;
  otherMap?: ReadonlySet<number>;
  unknownMap?: ReadonlySet<number>;
  /** The session is an untouched restoration. */
  restored: boolean;
  storageNotice?: StorageNotice | undefined;
  /** When the held key came from a sign-in, where it did. */
  signedInAt?: number;
  /** The armed connection, which a standing error's repair is measured against. */
  armed?: FailedOn;
  /** The welcome has proposals to offer. */
  proposals: boolean;
}

export interface SessionLayout extends JobStanding, TroubleStanding {
  /** The keyless rest, with nothing outstanding. */
  showWelcome: boolean;
  storageCls: StorageClass | null;
  /** The welcome's proposals stand nearest the field. */
  proposing: boolean;
  /** How many records a clear would remove. */
  clearable: number;
}

export function sessionLayout(input: SessionInputs): SessionLayout {
  const { view, connected, zone, storageNotice } = input;
  const standing = jobStanding({ ...input, openedSeq: zone.kind === 'record' ? zone.seq : null });
  const { incident, opened, settled } = standing;
  const showSetup = zone.kind === 'setup';
  const showWelcome = !connected && !showSetup && !standing.keyCleared;
  const covered = showSetup || showWelcome || zone.kind === 'manage';
  const storageCls: StorageClass | null = covered || opened || storageNotice == null ? null
    : storageNotice === 'corrupt' ? 'storage-corrupt' : storageNotice === 'lost' ? 'storage-full' : 'storage-pruned';
  const quiet = !covered && !opened && !view.current && !settled && incident === null;
  // A corrupt-data decision owns the rest state until it is answered.
  const proposing = input.proposals && quiet && storageCls !== 'storage-corrupt';
  return {
    ...standing,
    ...troubleStanding(standing, {
      connected,
      ...(input.signedInAt !== undefined ? { signedInAt: input.signedInAt } : {}),
      ...(input.armed ? { armed: input.armed } : {}),
    }),
    showWelcome,
    storageCls,
    proposing,
    clearable: view.jobs.filter((job) => !input.cleared.has(job.orderSeq)).length,
  };
}
