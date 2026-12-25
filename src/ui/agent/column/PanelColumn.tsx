/*
 * Live assistant integration and lazy chunk boundary. Reads the session, settings and map; owns one
 * runner; and projects the result into PanelShell. Keeping the column mounted preserves the
 * runner's abort controller and in-flight job.
 */
import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  composerRoute, helperOf, PROVIDER_SIGN_INS, type AskRecord, type OpRow, type ProviderId, type RepairAct,
} from '../../../agent/panel';
import {
  answerStandingGate, clearJobs, gateCellCount, jobsByMap, liveHandSteps, modelReadsPictures, ORDER_PICTURE_ACCEPT, ORDER_PICTURE_MAX_MB, ORDER_PICTURES_MAX,
  outsideLink, pictureFromFile, pictureOfView, recallNote, runRepair, takeBackJob, takeBackTo,
} from '../../../agent/panel-runtime';
import {
  connectionReady, connectionStamp, helperViews, isConnected, panelView, runnerSettings, useAgentConnection, useAgentSession,
} from '../../../agent/boot';
import { SUPPORTS_OUTSIDE_AGENT } from '../../../platform/build/edition';
import { showToast } from '../../../platform/channels/toast-bus';
import { useT } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { usePlanetName } from '../../session/readings/use-planet-library';
import { useMapProposals } from '../welcome/use-map-proposals';
import { useOutsideEnding } from './use-outside-ending';
import { useSignInEnding } from './use-sign-in-ending';
import { usePanelPlacement } from './use-panel-placement';
import { useHandSteps } from './use-hand-steps';
import { answersWaiting } from '../derive/request';
import { answersCellHeight } from '../foot/metrics';
import { askingHeight, holdingHeight } from '../panel-window';
import { usePanelRegion } from './use-panel-region';
import { useOrderPicture, type PictureMaker } from './use-order-picture';
import { usePanelRunner } from './use-panel-runner';
import { useUndoDepth } from '../../session/readings/use-undo-depth';
import { useCharacterChannel } from '../character/intent';
import { CELL_PICTURE } from '../parts/ActionCell';
import { MarkedShot } from '../site/map-shot';
import { atWork, jobHelpers } from '../derive/helpers';
import { connectedAgent, outsideWelcome } from '../derive/outside';
import { PanelShell } from '../PanelShell';
import type { HeldView } from '../hooks/use-held-view';
import type { GateReply, PanelOutsideProps } from '../panel-shell-props';
import { modelName } from '../connection/pretty-model';
import { useMorph } from '../../primitives/morph';
import { SiteMarks } from '../site/SiteMarks';
import { usePanelSite } from '../site/use-panel-site';

interface PanelColumnProps {
  /** Whether the mounted panel is visible. */
  open: boolean;
  /** Whether CharacterHost renders the live character outside this tree. */
  hosted?: boolean;
  /** Whether the panel should follow the frame's veil transition. */
  veiled?: boolean;
}

/** The harness's making of an order's picture, as the picture hook is handed it. */
const PICTURES: PictureMaker = {
  accept: ORDER_PICTURE_ACCEPT, maxMb: ORDER_PICTURE_MAX_MB, max: ORDER_PICTURES_MAX, fromFile: pictureFromFile, ofView: pictureOfView,
};

/** The sign-in a held key can be replaced by, with when it was issued if it came from one. */
function signInOf(provider: ProviderId, at: number | undefined): { provider: ProviderId; at?: number } {
  return at === undefined ? { provider } : { provider, at };
}

function PanelColumn({ open, hosted = false, veiled = false }: PanelColumnProps) {
  const t = useT();
  const view = useAgentSession(panelView);
  const epoch = useAgentSession((s) => s.epoch);
  const liveAt = useAgentSession((s) => s.liveAt);
  // Helpers at work are transient session state, not part of the persisted parent log.
  const helpers = useAgentSession(helperViews);
  // Storage health describes browser persistence rather than a log event.
  const storageNotice = useAgentSession((s) => s.storageNotice);
  const storageDown = useAgentSession((s) => s.storageNoticeDown);
  // Restored sessions present pending work as a resumption offer.
  const restored = useAgentSession((s) => s.restored);
  const returnedNotes = useAgentSession((s) => s.returnedNotes);
  const takeReturnedNotes = useAgentSession((s) => s.takeReturnedNotes);
  const dismissStorageNotice = useAgentSession((s) => s.dismissStorageNotice);
  const cleared = useAgentSession((s) => s.cleared);
  const clearRecord = useAgentSession((s) => s.clearRecord);
  const settings = useAgentConnection();
  const connected = isConnected(settings);
  // Readiness includes required endpoint and model fields, not only a stored key.
  const ready = connectionReady(settings);
  const model = settings.model[settings.provider] ?? '';
  const template = useEditorStore((s) => s.gridState?.template);
  const liveMapId = template?.id;
  const grid = useEditorStore((s) => s.gridState);
  const mapName = usePlanetName(template);
  const undoDepth = useUndoDepth(epoch);
  const byHand = useHandSteps(liveHandSteps, undoDepth, epoch);

  const armed = runnerSettings(settings);
  const runner = usePanelRunner(armed, model, connected);
  // A picture is offered where the connected model takes one, and goes with an order alone.
  const picture = useOrderPicture(connected && modelReadsPictures(armed, model), PICTURES, t);
  const { held: heldPicture, clear: clearPicture } = picture;
  const ordering = composerRoute(view.phase) === 'order';
  // The picture leaves the field only once an order went with it: words that came back unsent keep it there.
  const send = useCallback((text: string) => {
    const pictures = ordering ? heldPicture : undefined;
    if (runner?.send(text, pictures) && pictures) clearPicture();
  }, [runner, ordering, heldPicture, clearPicture]);
  const stop = useCallback(() => { runner?.stop(); }, [runner]);
  const end = useCallback(() => { runner?.end(); }, [runner]);
  const resume = useCallback(() => { runner?.resume(); }, [runner]);
  // Ends the runner's current backoff without starting a parallel attempt.
  const retryNow = useCallback(() => { runner?.retryNow(); }, [runner]);

  /** The repairs that reach past the panel: the held job continued or ended, a dropped key and the exported log. */
  const repair = useCallback((act: RepairAct) => { runRepair(runner, act); }, [runner]);

  useSignInEnding(connected);

  // The connection an agent outside the app works through, where the edition has one; elsewhere the panel is handed none.
  const link = useSyncExternalStore(outsideLink.subscribe, outsideLink.get);
  const endOutside = useCallback(() => outsideLink.end(), []);
  useOutsideEnding(link, endOutside);
  const outside = useMemo((): PanelOutsideProps | undefined => (SUPPORTS_OUTSIDE_AGENT ? {
    link, setup: outsideLink.setup, grouped: outsideLink.grouped, whole: outsideLink.whole,
    onPair: () => outsideLink.awaitCode(), onBegin: (code) => outsideLink.begin(code), onEnd: endOutside,
  } : undefined), [link, endOutside]);
  const agent = connectedAgent(outside?.link);
  // The live character stands outside this chunk and wakes for an outside agent as for a provider.
  const character = useCharacterChannel();
  const outsideConnected = agent !== undefined;
  useEffect(() => {
    character.setOutsideConnected(outsideConnected);
    return () => character.setOutsideConnected(false);
  }, [character, outsideConnected]);

  /** Answers the current gate; stale or duplicate answers become a localized warning. */
  const gateAnswer = useCallback((gateId: string, reply: GateReply) => {
    if (gateId === '') return;
    const answered = typeof reply === 'string' ? answerStandingGate(gateId, reply) : answerStandingGate(gateId, 'words', reply.words);
    if (!answered) showToast(t('agent.gate_stale'), 'warning');
  }, [t]);

  /** Runner activity is authoritative because restored logs have no live controller. */
  const running = runner?.active() ?? false;
  /** Connection snapshot used by the in-flight job, or undefined while idle. */
  const liveConnection = runner?.connection();

  /** Counts openings, applied as the panel renders, so its transient surfaces close with each fold. */
  const [visit, setVisit] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) { setWasOpen(open); if (open) setVisit((n) => n + 1); }

  /** Finds a hand-over's helper: one at work in this session, or the one its record kept. */
  const toolFacts = useAgentSession((s) => s.toolFacts);
  const helperFor = useCallback((row: OpRow) => helperOf(row, helpers, toolFacts), [helpers, toolFacts]);
  const helpersWorking = useMemo(() => Object.values(helpers).filter(atWork).length, [helpers]);

  /** Gate thumbnails frame the affected footprint and its surroundings, marked in place. */
  const currentOps = view.current?.ops;
  const gateThumb = useCallback((ask: AskRecord) => {
    const box = ask.call
      ? toolFacts?.footprint(ask.call.input)
      : ask.callId === undefined ? undefined : currentOps?.find((op) => op.callId === ask.callId)?.footprint;
    return box ? <MarkedShot box={box} width={CELL_PICTURE} height={CELL_PICTURE} testId="gate-shot" zoom /> : null;
  }, [currentOps, toolFacts]);

  /** Separates records from another map from records whose map identity cannot be verified. */
  const currentSeq = view.current?.orderSeq;
  const currentMapId = view.current?.mapId;
  const { otherMap, unknownMap } = useMemo(() => jobsByMap(
    currentSeq === undefined ? view.jobs : [...view.jobs, { orderSeq: currentSeq, ...(currentMapId !== undefined ? { mapId: currentMapId } : {}) }],
    liveMapId,
  ), [view.jobs, currentSeq, currentMapId, liveMapId]);

  /** Counts resolved cells for a gated write; single-cell calls omit the redundant count. */
  const gate = view.gates?.[0];
  const gateCells = useMemo(() => gateCellCount(gate, currentOps, grid), [gate, currentOps, grid]);

  const proposals = useMapProposals(
    grid, open && (connected || agent !== undefined) && view.current === undefined,
    agent !== undefined ? outsideWelcome(t, agent) : undefined,
  );
  const panelRegion = usePanelRegion(view);
  const waiting = answersWaiting(view);
  // One row an answer and one the panel's own, at their one-line height: longer answers scroll inside the cell.
  const [holds, setHolds] = useState<HeldView>();
  const [needs, setNeeds] = useState<number>();
  // Waiting answers come first: nothing of a settled job stands while a question does. Any other request asks for what it is short of.
  const asks = waiting ? askingHeight(answersCellHeight(waiting.answers + 1, waiting.following))
    : holds !== undefined ? holdingHeight(holds) : needs;
  const placement = usePanelPlacement({ t, veiled, ...(asks !== undefined ? { asks } : {}) });
  const { place } = placement;
  const inHand = view.current;
  const working = useMemo(() => (inHand ? jobHelpers(inHand, helperFor) : []), [inHand, helperFor]);
  const site = usePanelSite({ view, restored, helpers: working, cover: placement.wrapRef });

  return (
    <SiteMarks shown={open && !veiled} helpers={site.helpers} cover={placement.wrapRef} dock={placement.pinned ? placement.edge : null}>
    <AnimatePresence>
      {/* Keep one panel node through pin and fold stages; a pinned collapse stays until the sheet covers it. */}
      {(open || placement.pinned || place === 'folded') && (
        <PanelPiece key="assistant-panel" wrapRef={placement.wrapRef} style={placement.wrapper}>
          <PanelShell
            panel={{
              view, running, open, visit, hosted, veiled, liveAt,
              ...(mapName ? { mapName } : {}),
              maxHeight: placement.maxHeight,
              ...(holds !== undefined ? { holds } : {}),
              onHolds: setHolds,
              onNeeds: setNeeds,
              helperOf: helperFor,
              helpersWorking,
              ...proposals,
              ...(returnedNotes !== null ? { returned: returnedNotes } : {}),
            }}
            connection={{
              connected, ready,
              ...(PROVIDER_SIGN_INS[armed.providerId] ? { signIn: signInOf(armed.providerId, settings.signedIn[armed.providerId]) } : {}),
              ...(model ? { modelName: modelName(armed.providerId, model, armed.customBaseUrl) } : {}),
              ...(liveConnection ? { liveConnection } : {}),
              armed: connectionStamp(armed),
            }}
            {...(outside ? { outside } : {})}
            records={{
              cleared, storageNotice, storageDown, restored,
              ...(undoDepth !== undefined ? { undoDepth } : {}),
              ...(byHand ? { byHand } : {}),
              ...(otherMap.size > 0 ? { otherMap } : {}),
              ...(unknownMap.size > 0 ? { unknownMap } : {}),
            }}
            region={{ ...panelRegion.region, ...(gateCells !== undefined ? { gateCells } : {}) }}
            attach={picture.attach}
            dock={{
              pinned: placement.pinned,
              edge: placement.edge,
              ...(place === 'leaving' || place === 'folded' ? { away: place } : {}),
              pinBlocked: placement.pinBlocked,
              onTogglePin: placement.togglePin,
              onSwitchSide: placement.switchSide,
            }}
            verbs={{
              onSend: send, onStop: stop, onEnd: end, onResume: resume, onRetryNow: retryNow, onGateAnswer: gateAnswer,
              onRepair: repair, onClearRecord: clearRecord,
              onRewindAll: takeBackJob, onRecallSteer: recallNote, onRewind: takeBackTo,
              onTakeReturned: takeReturnedNotes,
              onClearJobs: clearJobs, onDismissStorage: dismissStorageNotice,
            }}
            pictures={{ gateThumb, ...site.pictures }}
          />
        </PanelPiece>
      )}
    </AnimatePresence>
    </SiteMarks>
  );
}

/** The panel's root, a piece of the chrome's morph inside the presence that closes it. Its content
 *  re-flows between a side and a bottom dock, so the old fades out as the new fades in. */
function PanelPiece({ wrapRef, style, children }: { wrapRef: Ref<HTMLDivElement>; style: CSSProperties; children: ReactNode }) {
  const morph = useMorph('assistant', undefined, { reflows: true });
  return <div ref={wrapRef} data-testid="shell-assistant-panel" {...morph} style={style}>{children}</div>;
}

/** Memoised: its host re-renders with the window and the dock, and the panel reads its own state. */
export default memo(PanelColumn);
