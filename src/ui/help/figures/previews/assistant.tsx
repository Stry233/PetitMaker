/*
 * The assistant figures: the key field's detection, the oversight control, and `PanelShell` posed at four
 * moments from fixture projections. `SetupScreen` mounts under the pictured context, which stands its
 * network asks down; `ManageScreen` never mounts (it asks for model lists), so oversight shows its row.
 */
import { useState } from 'react';
import { PreviewFrame } from './PreviewFrame';
import { FIGURE_LEAST, useFigureRoom } from '../figure-scale';
import { PanelShell } from '../../../agent/PanelShell';
import type { PanelOutsideProps } from '../../../agent/panel-shell-props';
import { SUPPORTS_OUTSIDE_AGENT } from '../../../../platform/build/edition';
import { PANEL_PAD, PANEL_WIDTH } from '../../../agent/panel-skin';
import { ErrorRequest } from '../../../agent/foot/HeldRequest';
import { useMapShot } from '../../../agent/site/map-shot';
import { useEditorStore } from '../../../../state/store';
import { SetupScreen } from '../../../agent/connection/SetupScreen';
import { OversightRow } from '../../../agent/connection/ManageScreen';
import { emptyJob, emptyView, type AskRecord, type FailedOn, type JobView, type OpRow } from '../../../../agent/panel';
import type { RegionBounds } from '../../../../core/grid/rect';
import { useT } from '../../../../i18n/context';
import { ruleToast } from '../../../../i18n/terms/rule-copy';

const noop = () => {};

/** The verbs a pictured panel never answers with anyway (`PreviewFrame` is inert). */
const VERBS = { onSend: noop, onStop: noop, onGateAnswer: noop };

/** One clock reading, taken at mount and never ticked: the pictured dock stands still, and the
 *  past-jobs day headers (which read the wall clock) agree with the fixtures' own stamps. */
function useFixedNow(): number {
  return useState(() => Date.now())[0];
}

/* ── setup: the key field, and the same detection the screen reads ──────── */

/** Shaped exactly like an Anthropic key (`sk-ant-…`) so `readKeyShape` and `keyLooksUsable` read it
 *  the same way the live screen would; never a real key. */
const SAMPLE_KEY = 'sk-ant-api03-9f2b7c4d1e6a8f3b0c5d2e7a4b1f8c3d';

/** The whole panel at its connect step: the head above, the real `SetupScreen` in the
 *  body (its network asks stand down under the ui-preview seam). `ready={false}` is what walks a
 *  connected panel into setup, the same door the live one takes. */
export function AgentSetupPreview() {
  const now = useFixedNow();
  return (
    <PreviewFrame width={PANEL_WIDTH} height={560} fit>
      <PanelShell panel={{ view: emptyView({ lastEventAt: now }), now, maxHeight: '560px' }} connection={{ connected: true, ready: false }} verbs={VERBS} />
    </PreviewFrame>
  );
}

/** The job zone's width the connection screens lay out in: the panel's, or the widest the column holds
 *  at the figure rule's least share where that is narrower, as a narrower screen would give them. */
function useZoneWidth(): number {
  const room = useFigureRoom();
  const panel = PANEL_WIDTH - 2 * PANEL_PAD;
  return room > 0 ? Math.min(panel, Math.floor(room / FIGURE_LEAST)) : panel;
}

/** The setup screen the moment a shaped key has been pasted: its field, the provider the shape
 *  names, and the note under them. The pictured screen never asks the provider or advances. */
export function AgentSetupDetectPreview() {
  const width = useZoneWidth();
  return (
    <PreviewFrame height={260} fit>
      <div style={{ width, display: 'flex', flexDirection: 'column' }}>
        <SetupScreen pasted={SAMPLE_KEY} />
      </div>
    </PreviewFrame>
  );
}

/* ── oversight: the manage screen's own oversight row, posed at the default ── */

/** The level the picture stands at: the default, whose caption explains the middle ground. */
const OVERSIGHT_SHOWN = 'checkpoint' as const;

export function AgentOversightPreview() {
  const width = useZoneWidth();
  return (
    <PreviewFrame height={150} fit>
      <div style={{ width }}>
        <OversightRow value={OVERSIGHT_SHOWN} onChange={noop} />
      </div>
    </PreviewFrame>
  );
}

/* ── plan: the panel gated on its plan, three stages, one flagged ────────── */

// Tall enough that the proposed plan and its request cell show whole.
const PANEL_FIG_HEIGHT = 600;

export function AgentPlanPreview() {
  const t = useT();
  const now = useFixedNow();
  const ask: AskRecord = {
    gateId: 'help-fig-plan',
    scope: 'plan',
    summary: t('help.fig.plan_job'),
    stages: [
      { label: t('help.fig.plan_s1') },
      { label: t('help.fig.plan_s2') },
      { label: t('help.fig.plan_s3') },
    ],
  };
  const job = emptyJob({ orderText: t('help.fig.plan_job'), orderAt: now - 50_000, asks: [ask] });
  const view = emptyView({
    phase: 'gated',
    gates: [{ gateId: 'help-fig-plan', scope: 'plan', summary: t('help.fig.plan_job') }],
    current: job,
    lastEventAt: now,
  });
  return (
    <PreviewFrame width={PANEL_WIDTH} height={PANEL_FIG_HEIGHT} fit>
      <PanelShell panel={{ view, now, maxHeight: `${PANEL_FIG_HEIGHT}px` }} connection={{ connected: true }} verbs={VERBS} />
    </PreviewFrame>
  );
}

/* ── steer: the panel mid-run, one read, one landed write, a note queued ── */

// Enough for the stage's steps, the queued note and the field.
const STEER_FIG_HEIGHT = 520;

export function AgentSteerPreview() {
  const t = useT();
  const now = useFixedNow();
  const job = emptyJob({
    orderText: t('help.fig.steer_job'),
    orderAt: now - 40_000,
    ops: [
      fixtureOp({ callId: 'help-fig-steer-read', name: 'view_map', isRead: true }),
      fixtureOp({ callId: 'help-fig-steer-write', name: 'paint_terrain', detail: { cells: 23 } }),
    ],
  });
  const view = emptyView({
    phase: 'executing',
    current: job,
    queuedSteers: [{ seq: 2, text: t('help.fig.steer_note') }],
    lastEventAt: now,
  });
  return (
    <PreviewFrame width={PANEL_WIDTH} height={STEER_FIG_HEIGHT} fit>
      <PanelShell panel={{ view, now, maxHeight: `${STEER_FIG_HEIGHT}px` }} connection={{ connected: true }} verbs={VERBS} />
    </PreviewFrame>
  );
}

/* ── region: the real field with its region chip over the live map ──────── */

const FIXTURE_BOUNDS: RegionBounds = { x1: 6, y1: 6, x2: 18, y2: 14, count: 117 };
const REGION_FIG_HEIGHT = 340;

export function AgentRegionPreview() {
  const now = useFixedNow();
  return (
    <PreviewFrame width={PANEL_WIDTH} height={REGION_FIG_HEIGHT} fit>
      <PanelShell
        panel={{ view: emptyView({ lastEventAt: now }), now, maxHeight: `${REGION_FIG_HEIGHT}px` }}
        connection={{ connected: true }}
        region={{ bounds: FIXTURE_BOUNDS, marking: false, onMarkRegion: noop, onClearRegion: noop }}
        verbs={VERBS}
      />
    </PreviewFrame>
  );
}

/* ── undo: the panel with its past-jobs list open, one job rolled back ───── */

function fixtureOp(over: Partial<OpRow>): OpRow {
  return { callId: 'help-fig-op', name: 'place_object', status: 'ok', summary: '', isRead: false, ...over };
}

/* ── intro: the keyless welcome, the panel's own no-key rest ─────────────── */

/** A ceiling above the window's own height, which the keyless welcome stands at; its list shows the rows that height holds. */
const KEYLESS_FIG_HEIGHT = 920;

/** The way in for an agent outside the app, unpaired, where the edition offers it. The figure never opens the
 *  pairing step, so what only that step reads is inert. */
const DREAM_OUTSIDE: PanelOutsideProps | undefined = SUPPORTS_OUTSIDE_AGENT ? {
  link: { phase: 'off' }, setup: { server: '', config: '', command: '', tool: '' }, grouped: (typed) => typed, whole: () => false,
  onPair: noop, onBegin: noop, onEnd: noop,
} : undefined;

export function AgentDreamPreview() {
  const now = useFixedNow();
  // The whole disconnected panel, exactly as it first unfolds: the head above, the keyless
  // welcome in the job zone (the character's seat stands empty in a figure; the live character is
  // the panel's own singleton and never mounts here).
  return (
    <PreviewFrame width={PANEL_WIDTH} height={KEYLESS_FIG_HEIGHT} fit>
      <PanelShell
        panel={{ view: emptyView({ lastEventAt: now }), now, maxHeight: `${KEYLESS_FIG_HEIGHT}px` }} connection={{ connected: false }} verbs={VERBS}
        {...(DREAM_OUTSIDE ? { outside: DREAM_OUTSIDE } : {})}
      />
    </PreviewFrame>
  );
}

/* ── trail: a job's record mid-run, every kind of step at once ───────────── */

export function AgentTrailPreview() {
  const t = useT();
  const now = useFixedNow();
  const state = useEditorStore((s) => s.gridState);
  // The look step carries the very picture a live call would send: the open map, captured by
  // its own renderer. With no renderer yet the step stands as a chip, like a reloaded one.
  const shot = useMapShot(state, 640, { hold: true });
  const job = emptyJob({
    orderText: t('help.fig.trail_job'),
    orderAt: now - 90_000,
    plan: {
      stages: [{ label: t('help.fig.plan_s1') }, { label: t('help.fig.plan_s2') }, { label: t('help.fig.plan_s3') }],
      currentIndex: 1, doneCount: 1, revision: 1,
    },
    ops: [
      fixtureOp({ callId: 'help-fig-trail-read', name: 'inspect_region', isRead: true, stageIndex: 0 }),
      fixtureOp({ callId: 'help-fig-trail-saw', name: 'view_map', isRead: true, stageIndex: 1, ...(shot ? { image: shot } : {}) }),
      fixtureOp({ callId: 'help-fig-trail-write', name: 'build_road', stageIndex: 1, detail: { cells: 26 } }),
      fixtureOp({
        callId: 'help-fig-trail-revert', name: 'place_object', status: 'revert', stageIndex: 1,
        summary: ruleToast(t, 'error.placement_not_flat'), detail: { reverted: true },
      }),
    ],
  });
  return (
    <PreviewFrame width={PANEL_WIDTH} height={PANEL_FIG_HEIGHT} fit pose={{ agentRecord: true }}>
      <PanelShell
        panel={{ view: emptyView({ phase: 'executing', current: job, lastEventAt: now }), now, maxHeight: `${PANEL_FIG_HEIGHT}px` }}
        connection={{ connected: true }}
        verbs={VERBS}
      />
    </PreviewFrame>
  );
}

/* ── trouble: one error request, the repair named on it ──────────────────── */

/** One error request alone, close enough to read: the section figure under the trouble page's lead. */
export function AgentBannerPreview() {
  return (
    <PreviewFrame height={190} fit>
      <div style={{ width: 340 }}>
        <ErrorRequest notice="auth" rewind={null} onRepair={noop} />
      </div>
    </PreviewFrame>
  );
}

const TROUBLE_FIG_HEIGHT = 520;

/** The connection the pictured job failed on, which is still the one armed: its repair stands owed. */
const TROUBLE_ON: FailedOn = { provider: 'claude', model: '', keyStamp: 1 };

export function AgentTroublePreview() {
  const t = useT();
  const now = useFixedNow();
  // The panel where trouble actually stands: a job ended by a refused key, its request in the
  // foot, the field below saying what to fix first.
  const job = emptyJob({
    orderText: t('help.fig.trail_job'),
    orderAt: now - 120_000,
    ops: [fixtureOp({ callId: 'help-fig-trouble-read', name: 'view_map', isRead: true })],
    outcome: 'incident',
    errorCls: 'auth',
    failedOn: TROUBLE_ON,
  });
  return (
    <PreviewFrame width={PANEL_WIDTH} height={TROUBLE_FIG_HEIGHT} fit>
      <PanelShell
        panel={{ view: emptyView({ phase: 'incident', jobs: [job], current: job, lastEventAt: now }), now, maxHeight: `${TROUBLE_FIG_HEIGHT}px` }}
        connection={{ connected: true, armed: TROUBLE_ON }}
        verbs={VERBS}
      />
    </PreviewFrame>
  );
}

export function AgentUndoPreview() {
  const t = useT();
  const now = useFixedNow();
  // The older job was rewound and is a row of the past-jobs list; the newer one stands finished on the stage.
  const rolled: JobView = emptyJob({
    orderSeq: 1,
    orderText: t('help.fig.undo_job2'),
    orderAt: now - 2 * 3_600_000,
    ops: [fixtureOp({ detail: { objects: 8 } })],
    checkpoints: [{ undoIndex: 0, label: 'job', rewound: true }],
    outcome: 'done',
    endUndoIndex: 0,
  });
  const standing: JobView = emptyJob({
    orderSeq: 2,
    orderText: t('help.fig.undo_job'),
    orderAt: now - 30 * 60_000,
    ops: [fixtureOp({ name: 'paint_terrain', detail: { cells: 14 } })],
    checkpoints: [{ undoIndex: 0, label: 'job' }],
    outcome: 'done',
    endUndoIndex: 12,
  });
  return (
    <PreviewFrame width={PANEL_WIDTH} height={PANEL_FIG_HEIGHT} fit pose={{ historyOpen: true }}>
      <PanelShell
        panel={{ view: emptyView({ jobs: [rolled, standing], lastEventAt: now }), now, maxHeight: `${PANEL_FIG_HEIGHT}px` }}
        connection={{ connected: true }}
        records={{ undoDepth: 12 }}
        verbs={VERBS}
      />
    </PreviewFrame>
  );
}
