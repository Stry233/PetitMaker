/* What the panel's body shows. One view stands at a time, and `bodyOf` names it. */
import type { JobView, PanelView, PanelZone, SetupEntry } from '../../../agent/panel';
import type { JobHelper } from './helpers';
import type { SessionLayout } from './session-layout';
import { stageReading } from './stage';

/** A record open under a job: its process by turn, or one helper's record by the call that briefed it. */
export type PanelSheet = { kind: 'process' } | { kind: 'helper'; callId: string };

/** The picture a staged job shows: the place as the work goes, the place it built, or a past job's place. */
type StageSite = 'live' | 'result' | 'past';

export type Body =
  | { kind: 'setup'; entry: SetupEntry; focusKey: boolean }
  /** The pairing step of a connection to an agent outside the app. */
  | { kind: 'pair' }
  | { kind: 'keyless' }
  | { kind: 'settings' }
  | { kind: 'welcome' }
  | { kind: 'process'; job: JobView; past: boolean }
  | { kind: 'helper'; job: JobView; past: boolean; helper: JobHelper }
  | { kind: 'stage'; job: JobView; past: boolean; site: StageSite | null };

/** How deep each view lies: the welcome, a job, a record under it, setup and the settings over them, and the pairing step over those it is reached from. */
const DEPTH: Record<Body['kind'], number> = { keyless: 0, welcome: 0, stage: 1, process: 2, helper: 2, setup: 3, settings: 3, pair: 4 };

type Standing = Pick<SessionLayout, 'opened' | 'settled' | 'offered' | 'showWelcome'>;

/** The job on the stage: a past one opened from the list, else the one in hand, the newest settled
 *  one or the one offered for continuation. */
export function stagedJob(layout: Standing, view: Pick<PanelView, 'current'>): JobView | undefined {
  return layout.opened ?? view.current ?? layout.settled ?? layout.offered;
}

/** The body's view; the first that applies wins. `sheet` is the record open under the staged job and
 *  `helpers` are that job's (`derive/helpers.ts:jobHelpers`). */
export function bodyOf({ zone, layout, view, sheet, helpers, pairing = false }: {
  /** The pairing step of an agent outside the app stands (`derive/outside.ts:pairing`), over whatever it was opened from. */
  pairing?: boolean;
  zone: PanelZone;
  layout: Standing;
  view: Pick<PanelView, 'current' | 'phase'>;
  sheet: PanelSheet | null;
  helpers: readonly JobHelper[];
}): Body {
  if (pairing) return { kind: 'pair' };
  if (zone.kind === 'setup') return { kind: 'setup', entry: zone.entry, focusKey: zone.focusKey };
  if (layout.showWelcome) return { kind: 'keyless' };
  if (zone.kind === 'manage') return { kind: 'settings' };
  const job = stagedJob(layout, view);
  if (!job) return { kind: 'welcome' };
  const past = layout.opened !== undefined;
  if (sheet?.kind === 'process') return { kind: 'process', job, past };
  const helper = sheet?.kind === 'helper' ? helpers.find((one) => one.callId === sheet.callId) : undefined;
  if (helper) return { kind: 'helper', job, past, helper };
  const { form } = stageReading(job, past ? undefined : view.phase);
  // A rewound job in hand has nothing the map does not show.
  const site: StageSite | null = form === 'answer' ? null : past ? 'past' : form === 'rewound' ? null : form === 'work' || form === 'plan' ? 'live' : 'result';
  return { kind: 'stage', job, past, site };
}

/** The view's name: another name is another view. */
export function bodyKey(body: Body): string {
  switch (body.kind) {
    case 'process': return `${body.past ? 'past' : 'job'}-${body.job.orderSeq}-process`;
    case 'helper': return `helper-${body.helper.callId}`;
    case 'stage': return `${body.past ? 'past' : 'job'}-${body.job.orderSeq}`;
    default: return body.kind;
  }
}

export function bodyDepth(body: Body): number {
  return DEPTH[body.kind];
}

/** A record stands open: a job's process, a helper's record. */
export function isRecord(body: Body): body is Extract<Body, { kind: 'process' | 'helper' }> {
  return body.kind === 'process' || body.kind === 'helper';
}

/** The view takes its own height and carries its own foot. */
export function carriesFoot(body: Body): boolean {
  return body.kind === 'setup' || body.kind === 'settings' || body.kind === 'pair';
}
