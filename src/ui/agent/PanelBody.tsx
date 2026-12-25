/* The body's view as `derive/body.ts:bodyOf` names it: one component for each kind. */
import type { ReactNode, Ref } from 'react';
import { isRewound, type JobView, type LiveConnection, type PanelView, type SessionPhase, type TakeBackFacts, type ZoneEvent } from '../../agent/panel';
import { ManageScreen } from './connection/ManageScreen';
import { PairScreen } from './connection/PairScreen';
import { SetupScreen, type SetupHandle } from './connection/SetupScreen';
import type { SetupFace } from './connection/setup-parts';
import type { Body, PanelSheet } from './derive/body';
import type { JobHelper } from './derive/helpers';
import { PHASE } from './derive/phase';
import type { PanelOutsideProps, PanelPictureProps } from './panel-shell-props';
import { PANEL_GAP } from './panel-skin';
import { HelperSheet } from './sheets/HelperSheet';
import { ProcessSheet } from './sheets/ProcessSheet';
import { Stage } from './stage/Stage';
import { KeylessWelcome } from './welcome/KeylessWelcome';

export function PanelBody({
  body, helpers, phase, turn, now, running, asking, takeBack, proposals, pastJobs, designNotes, pictures, setupRef, clearable, liveConnection, outside,
  dispatch, onSetupFace, onClearJobs, onRewind, onOpenSheet, onCloseSheet,
}: {
  body: Body;
  /** The staged job's helpers. */
  helpers: readonly JobHelper[];
  phase: SessionPhase;
  /** The turn of the job in hand; a past job's views take none. */
  turn: PanelView['turn'];
  now: number;
  running: boolean;
  /** Answers to choose among wait in the foot, so the job in hand shows its order alone. */
  asking: boolean;
  takeBack: TakeBackFacts;
  /** The welcome's proposals, where they stand. */
  proposals: ReactNode;
  pastJobs: ReactNode;
  /** The design notes the open map was opened with, where it holds some: first where no job is staged, and with the past jobs under a settled one. */
  designNotes: ReactNode;
  pictures: PanelPictureProps;
  setupRef: Ref<SetupHandle>;
  /** The records a clear would remove. */
  clearable: number;
  liveConnection?: LiveConnection;
  outside?: PanelOutsideProps;
  dispatch(event: ZoneEvent): void;
  onSetupFace(face: SetupFace | null): void;
  onClearJobs?(): void;
  onRewind?(job: JobView, index: number): void;
  onOpenSheet(orderSeq: number, sheet: PanelSheet): void;
  onCloseSheet(): void;
}) {
  switch (body.kind) {
    case 'pair':
      return outside ? <PairScreen outside={outside} onNeedKey={() => dispatch({ type: 'setup', entry: 'key' })} /> : null;
    case 'setup':
      return (
        <SetupScreen
          ref={setupRef}
          key={body.entry}
          entry={body.entry}
          focusKey={body.focusKey}
          onDone={() => dispatch({ type: 'setup-done' })}
          onFace={onSetupFace}
          onManage={() => dispatch({ type: 'setup-to-manage' })}
          onLeave={() => dispatch({ type: 'setup-done' })}
          {...(outside ? { onOutside: outside.onPair } : {})}
        />
      );
    case 'keyless':
      // What a map brought can be read and removed before any provider is connected.
      return <>{designNotes}<KeylessWelcome /></>;
    case 'settings':
      return (
        <ManageScreen
          jobCount={clearable}
          jobInFlight={running || PHASE[phase].waiting}
          onDone={() => dispatch({ type: 'manage-done' })}
          onNeedKey={() => dispatch({ type: 'setup', entry: 'key' })}
          {...(onClearJobs ? { onClearJobs } : {})}
          {...(liveConnection ? { liveConnection } : {})}
          {...(outside ? { outside } : {})}
        />
      );
    case 'welcome':
      return (
        <>
          {designNotes}
          {/* The welcome takes the room the body has, which its list counts its rows against. */}
          {proposals ? (
            <div data-testid="proposal-seat" style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              {proposals}
            </div>
          ) : null}
          {pastJobs}
        </>
      );
    case 'process':
      return (
        <ProcessSheet
          job={body.job}
          {...(turn && !body.past ? { turn } : {})}
          moving={!body.past && PHASE[phase].running}
          helpers={helpers}
          // Later work sits on a past job's steps, so its record offers no rewind to one of them.
          rewind={{ job: body.job, facts: takeBack, ...(onRewind && !body.past ? { onRewind } : {}) }}
          onBack={onCloseSheet}
          onOpenHelper={(callId) => onOpenSheet(body.job.orderSeq, { kind: 'helper', callId })}
        />
      );
    case 'helper':
      return <HelperSheet helper={body.helper} now={now} onBack={onCloseSheet} />;
    case 'stage': {
      const { job } = body;
      // The live picture brings its own gap and takes it away, so its seat gives the stage's gap back.
      const picture = body.site === 'past' ? pictures.pastSite?.(job, isRewound(job))
        : body.site === 'result' ? pictures.resultSite?.(job)
          : body.site === 'live' && pictures.liveSite ? <div style={{ marginBottom: -PANEL_GAP }}>{pictures.liveSite(job, PANEL_GAP)}</div> : undefined;
      return (
        <Stage
          job={job}
          {...(body.past ? {} : { phase, ...(turn ? { turn } : {}) })}
          now={now}
          {...(picture ? { picture } : {})}
          inRegion={job.region !== undefined}
          asking={asking && !body.past}
          helpers={helpers}
          pastJobs={<>{body.past ? null : designNotes}{pastJobs}</>}
          onOpenProcess={() => onOpenSheet(job.orderSeq, { kind: 'process' })}
          onOpenHelper={(callId) => onOpenSheet(job.orderSeq, { kind: 'helper', callId })}
        />
      );
    }
  }
}
