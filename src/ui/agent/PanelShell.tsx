/*
 * The assistant panel as a window with three places: the head (the character and the status card),
 * the body (one view at a time, which alone scrolls) and the foot (what is asked of the user, then
 * the field), assembled from the session projection. Ancestors of the character's seat stay
 * untransformed, because the fixed character is placed from their measured rectangles.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, useMotionValue, useReducedMotionConfig, useTransform } from 'framer-motion';
import { callerQuiet, composerRoute, signIn, type JobView, type RepairAct, type TakeBackFacts } from '../../agent/panel';
import { useT } from '../../i18n/context';
import { helpTargetAttr } from '../session/standings/help-targets';
import { framerMotion } from '../design/motion';
import { useUiPreviewPose } from '../design/preview';
import { ScrollArea } from '../primitives/scroll/ScrollArea';
import { useSurfaceScope } from '../primitives/surface/surface-scope';
import { useSizeGlide } from '../primitives/motion/use-size-glide';
import { CONTROL_CLEARANCE, scrollBleed } from '../primitives/scroll/use-scroll-row';
import { useViewportEpoch } from '../primitives/render/use-viewport-epoch';
import { DOCK_CHROME_W } from '../shell/dock/panel-frame';
import { HEAD_SLOT, setHeadSeat, setPanelCarriage } from './character/seat';
import { Field } from './foot/Field';
import { Foot } from './foot/Foot';
import { NoteChips } from './foot/NoteChips';
import { setPictureTaker } from '../../platform/channels/picture-offer';
import { AddMenu } from './foot/AddMenu';
import { focusByKeyboard } from '../design/focus-source';
import { GivenRow } from './foot/GivenRow';
import { OutsideRow } from './foot/OutsideRow';
import { Request } from './foot/Request';
import { GlyphSprite } from './glyphs/Glyph';
import { Head } from './head/Head';
import { PinControls } from './head/PinControls';
import {
  ASKING_BODY_FLOOR, BODY_FLOOR, bodyFloor, bodyStyle, dockedStyle, knobCarry, panelStyle, panelVariants, PLATE_HOLDER, plateVariants,
  REVEALED, WIPE_GROUND, WIPE_OPEN, WIPE_SEED,
} from './panel-window';
import { useSecondClock } from './hooks/use-clock';
import { usePanelZone } from './use-panel-zone';
import { useHeldView } from './hooks/use-held-view';
import { useRecordFocus } from './use-record-focus';
import { IconSprite } from './parts/sprite';
import { ViewSwap } from './ViewSwap';
import { bodyDepth, bodyKey, bodyOf, carriesFoot, isRecord, stagedJob } from './derive/body';
import { jobHelpers } from './derive/helpers';
import { connectedAgent, pairing as pairingOf } from './derive/outside';
import { PHASE } from './derive/phase';
import { incidentWords } from './derive/repair';
import { answersWaiting, requestKey, requestOf } from './derive/request';
import { sessionLayout } from './derive/session-layout';
import { PanelBody } from './PanelBody';
import { DesignNotesCell } from './stage/DesignNotesCell';
import { PastJobs } from './stage/PastJobs';
import type { PanelShellProps } from './panel-shell-props';
import type { SetupHandle } from './connection/SetupScreen';
import type { SetupFace } from './connection/setup-parts';
import { AwayOwner, useAway } from '../primitives/surface/away';

/** How far the body's scroll area reaches past its blocks, as padding and the margin that takes it back. */
const BODY_REACH = scrollBleed(CONTROL_CLEARANCE);

/** How far over its floor the body may stand, in px, while the window still holds the height a request asked for: whole px read under the frame's zoom are off by one. */
const NEEDS_SLACK = 2;

/** No picture chosen, and the removal a row without pictures never calls. */
const NO_PICTURES: readonly { from: 'file' | 'view'; src: string }[] = [];
const noPicture = (): void => {};

/** No records cleared, for a caller that keeps no such marks. */
const NONE_CLEARED: ReadonlySet<number> = new Set();

export function PanelShell({ panel, connection, outside, records = {}, region: area = {}, attach, dock = {}, verbs, pictures = {} }: PanelShellProps) {
  const { view, open = true, visit = 0, now, maxHeight, hosted = false, veiled = false } = panel;
  const { connected, ready = true } = connection;
  /** The name of the agent outside the app that is connected, empty where it gave none; undefined where none is. */
  const agent = connectedAgent(outside?.link);
  /** Someone can take the session's work: a provider's model, or an agent outside the app. */
  const served = connected || agent !== undefined;
  const pairing = pairingOf(outside?.link);
  const { cleared = NONE_CLEARED, storageNotice, storageDown = false, restored = false, undoDepth, byHand } = records;
  const { bounds: region = null, marking = false, onMarkRegion, onClearRegion } = area;
  const { pinned = false, edge = 'left', away } = dock;
  const { onStop, onRepair } = verbs;
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  // Help figures draw the panel without taking over the live character's seams.
  const previewPose = useUiPreviewPose();
  const pictured = previewPose !== null;
  const plateRef = useRef<HTMLDivElement>(null);
  const jobFrameRef = useRef<HTMLDivElement>(null);
  const jobZoneRef = useRef<HTMLDivElement>(null);
  const setupRef = useRef<SetupHandle>(null);
  const focusField = useRef<(() => void) | null>(null);
  // One motion value drives both the plate's clip and the dock knob's carry.
  const wipe = useMotionValue(pinned ? WIPE_GROUND : reduced ? WIPE_OPEN : WIPE_SEED);
  const carry = {
    x: useTransform(wipe, (clip: string) => knobCarry(clip).x),
    y: useTransform(wipe, (clip: string) => knobCarry(clip).y),
    scale: useTransform(wipe, (clip: string) => knobCarry(clip).scale),
  };
  const { zone, dispatch, repairSteps, sheetOf, openSheet, closeSheet } = usePanelZone(
    { connected, ready, open, visit, jobInFlight: view.current !== undefined, cleared, outside: agent !== undefined }, panel.initialZone,
  );
  const [setupFace, setSetupFace] = useState<SetupFace | null>(null);
  // A dropped suggestion belongs to its order, even where a later question offers the same words.
  const [droppedGhost, setDroppedGhost] = useState<{ orderSeq: number | undefined; text: string | null } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const openRecord = useCallback((job: { orderSeq: number }) => {
    closeSheet();
    dispatch({ type: 'open-record', seq: job.orderSeq });
  }, [dispatch, closeSheet]);
  const closeRecord = useCallback(() => { closeSheet(); dispatch({ type: 'close-record' }); }, [dispatch, closeSheet]);

  const layout = sessionLayout({
    view, connected: served, zone, cleared, restored, storageNotice,
    proposals: panel.proposals !== undefined,
    ...(connection.armed ? { armed: connection.armed } : {}),
    ...(connection.signIn?.at !== undefined ? { signedInAt: connection.signIn.at } : {}),
    ...(records.otherMap ? { otherMap: records.otherMap } : {}),
    ...(records.unknownMap ? { unknownMap: records.unknownMap } : {}),
  });
  const { incident, opened, settled, keyCleared, showWelcome, owedJob } = layout;
  /** The field's words while the incident's fault stands. */
  const guidance = incident ? incidentWords(incident.cls, layout.repair).composerKey : undefined;
  const staged = stagedJob(layout, view);
  const helpers = useMemo(() => (staged ? jobHelpers(staged, panel.helperOf) : []), [staged, panel.helperOf]);
  // A Help figure of the record shows the process without a press.
  const sheet = staged ? sheetOf(staged.orderSeq) ?? (previewPose?.agentRecord === true ? { kind: 'process' as const } : null) : null;
  const body = bodyOf({ zone, layout, view, sheet, helpers, pairing });
  const showSetup = body.kind === 'setup';
  const managing = body.kind === 'settings';
  const recordOpen = isRecord(body);
  const viewport = useViewportEpoch();
  const ticked = useSecondClock(PHASE[view.phase].inFlight && now === undefined);
  const isRunning = panel.running ?? !PHASE[view.phase].atRest;
  const clock = now ?? ticked;
  /** The view standing in the body, and whether it hugs: a view that is leaving keeps the window's frame until the next one stands. */
  const [stood, setStood] = useState(() => ({ key: bodyKey(body), hugs: carriesFoot(body) }));
  const stands = (): void => {
    const next = { key: bodyKey(body), hugs: carriesFoot(body) };
    setStood((old) => (old.key === next.key && old.hugs === next.hugs ? old : next));
  };
  /** The settings and setup take their own height and carry their own foot. */
  const hugs = stood.key === bodyKey(body) ? carriesFoot(body) : stood.hugs;
  /** What every rewind the foot offers is read against. */
  const takeBack = useMemo((): TakeBackFacts => ({
    running: isRunning,
    ...(undoDepth !== undefined ? { undoDepth } : {}),
    ...(byHand ? { byHand } : {}),
    ...(records.otherMap ? { otherMap: records.otherMap } : {}),
    ...(records.unknownMap ? { unknownMap: records.unknownMap } : {}),
  }), [isRunning, undoDepth, byHand, records.otherMap, records.unknownMap]);
  /** One handler for every repair: the steps are the assistant's, the hands the panel's and its caller's. */
  const repair = (act: RepairAct): void => {
    for (const step of repairSteps(act)) {
      if (step.step === 'compose') focusField.current?.();
      // Inside the press, since the provider's window opens there; the key it returns replaces the held one.
      else if (step.step === 'sign-in') { if (connection.signIn) signIn.start(connection.signIn.provider); }
      else if (step.step === 'focus-key') setupRef.current?.focusKey();
      else if (step.step === 'zone') dispatch(step.event);
      else onRepair?.(act);
    }
  };

  /** The gear: the settings where a provider or an outside agent is connected, key entry where none is, and the way out of either, or of the pairing step, while it stands. */
  const openSettings = (): void => {
    if (pairing) outside?.onEnd();
    else if (showSetup) setupRef.current?.leave();
    else if (managing) dispatch({ type: 'manage-done' });
    else dispatch(served ? { type: 'manage' } : { type: 'setup', entry: 'key' });
  };

  // Measure the welcome before the plate starts moving. Its rows and connection cell must
  // keep their final heights while the plate reveals them.
  const [welcomeHeight, setWelcomeHeight] = useState<string>();
  useLayoutEffect(() => {
    if (stood.key === 'keyless' && !pinned && jobFrameRef.current) setWelcomeHeight(getComputedStyle(jobFrameRef.current).height);
  }, [stood.key, pinned, maxHeight]);

  // The window changes its height as the settings or setup arrive and leave, as key entry turns to another step or form, and as a mode's panel takes or gives back room under it.
  const { ref: rootRef, gliding } = useSizeGlide<HTMLElement>({ axis: 'height', motionId: 'panel.height', change: `${hugs ? `${stood.key} ${setupFace?.step ?? ''}${setupFace?.address ? ' address' : ''}` : 'job'} ${maxHeight}`, disabled: pinned, resetKey: viewport });
  // Only the live panel is the character host's moving carriage.
  useEffect(() => {
    if (pictured) return undefined;
    setPanelCarriage(plateRef.current);
    return () => setPanelCarriage(null);
  }, [pictured]);

  /** Whether the folded row of what the next order carries stands opened. */
  const [givenOpen, setGivenOpen] = useState(false);
  // The page's region bounds the next order, so it is marked and cleared only where one can be typed: a job in hand keeps the region it was ordered in.
  const ordering = composerRoute(view.phase) === 'order';
  const regionRow = region && !marking && onClearRegion ? { bounds: region, away: !ordering, onClear: onClearRegion } : undefined;
  // A picture goes with an order alone, so the chosen ones and the menu's rows stand only where one can be typed.
  const chosen = ordering && attach ? attach.chosen : NO_PICTURES;
  // More than one thing with the order stands folded; the fold closes once nothing is left to fold.
  const folds = chosen.length > 1 || (chosen.length === 1 && regionRow !== undefined);
  if (givenOpen && !folds) setGivenOpen(false);
  /** Whether an order typed now would carry the chosen pictures: a send held for one being read waits only while it would. */
  const takesGiven = ordering && attach?.reads === true;
  // A key that takes the last picture off loses the control it stood on: the focus goes to the region's control, else to the text.
  const lastTaken = useRef(false);
  const removePicture = (nth: number): void => {
    const within = document.activeElement?.closest('[data-testid="field-given-row"], [data-testid="field-picture-row"]');
    lastTaken.current = chosen.length === 1 && within != null && focusByKeyboard();
    attach?.onRemove(nth);
  };
  useLayoutEffect(() => {
    if (!lastTaken.current || chosen.length > 0) return;
    lastTaken.current = false;
    const shell = rootRef.current;
    const home = shell?.querySelector<HTMLElement>('[data-testid="field-region-chip"] [data-testid="region-chip-clear"]')
      ?? shell?.querySelector<HTMLElement>('[data-testid="field-input"]');
    home?.focus();
  });
  // One plate stands for what goes with the words, the region's alone or the pictures' with it: one key through
  // every form, so the plate changes its form in place.
  const carried = attach && chosen.length > 0 ? (
    <GivenRow
      key="carried" pictures={chosen} onRemove={removePicture} open={givenOpen} onToggle={() => setGivenOpen(!givenOpen)}
      {...(regionRow ? { region: regionRow } : {})}
      {...(attach.reads ? {} : { unsent: t('agent.add_no_pictures') })}
    />
  ) : regionRow ? <GivenRow key="carried" pictures={NO_PICTURES} onRemove={noPicture} region={regionRow} /> : null;
  // A picture dropped on the page that holds no map comes to the field while it can take one.
  const takesPictures = open && ordering && !marking && connected && attach?.reads === true;
  const takePictures = attach?.onFiles;
  useEffect(() => (takesPictures && takePictures ? setPictureTaker((file) => takePictures([file])) : undefined), [takesPictures, takePictures]);
  const notes = view.queuedSteers.length > 0
    ? <NoteChips steers={view.queuedSteers} {...(verbs.onRecallSteer ? { onRecall: verbs.onRecallSteer } : {})} />
    : null;

  // Escape leaves the record first, then the past job it was opened under.
  useSurfaceScope({ open: opened !== undefined && open, onClose: closeRecord, root: jobZoneRef });
  useSurfaceScope({ open: recordOpen && open, onClose: closeSheet, root: jobZoneRef });
  const arrived = useRecordFocus(plateRef, jobZoneRef, bodyKey(body), recordOpen || opened !== undefined);
  const request = marking || hugs ? null
    : requestOf({ view, layout, connected: served, storageDown, takeBack, recordOpen, callerQuiet: callerQuiet(view, clock) });
  // Answers to choose among stand in the foot: the body keeps the order and the window makes room for them.
  const asking = request?.kind === 'question' && answersWaiting(view) !== null;
  // A settled job's picture stands in view with the blocks that belong to it: the window makes room for them the same way.
  useHeldView(jobFrameRef, jobZoneRef, panel.onHolds);
  // The dock at the foot only deepens for it: a held height there would scroll the field out of the window with the plate.
  const held = asking || hugs || marking || (pinned && edge === 'bottom') ? undefined : panel.holds;
  const holding = held !== undefined;
  // A request in less room than it needs has the window ask for the room it is short of. A docked
  // plate takes its dock's height, answers and a held picture ask through their own paths, and with
  // no request nothing is asked: read off the layout, a cell on its way out would still hold the room.
  const { onNeeds } = panel;
  const fixedRoom = pinned || asking || holding || request === null;
  /** The height last asked for, which the foot's glide hears: the foot and the window set off together. */
  const [needed, setNeeded] = useState<number>();
  const asked = useRef<number>();
  const tellShort = useCallback((short: number): void => {
    const plate = rootRef.current;
    const frame = jobFrameRef.current;
    if (!onNeeds || !plate || !frame) return;
    // What the body stands over its floor is room the window already has to give.
    const spare = Math.max(0, frame.offsetHeight - (parseFloat(getComputedStyle(frame).minHeight) || 0));
    // A request that is short asks; one that fits asks nothing, and holds what it asked while the body still stands at its floor.
    const needs = fixedRoom ? undefined : short > 0 ? plate.offsetHeight + short - spare : spare <= NEEDS_SLACK ? asked.current : undefined;
    asked.current = needs;
    setNeeded(needs);
    onNeeds(needs);
  }, [onNeeds, fixedRoom, rootRef]);
  const floor = asking ? ASKING_BODY_FLOOR : BODY_FLOOR;
  const rewindTo = useMemo(() => {
    const { onRewind, onRewindAll } = verbs;
    if (!onRewind && !onRewindAll) return undefined;
    return (job: JobView, index: number): void => { if (index === 0 && onRewindAll) onRewindAll(job); else onRewind?.(job, index); };
  }, [verbs]);
  const pastJobs = (
    <PastJobs
      jobs={opened ? layout.past.filter((job) => job !== opened) : layout.past}
      now={clock}
      busy={isRunning}
      initialOpen={previewPose?.historyOpen ?? false}
      {...pick(records, 'otherMap', 'unknownMap')}
      onOpen={openRecord}
    />
  );
  const gone = !open || away !== undefined || veiled;
  const goneAttrs = useAway(gone);
  const plateTransition = pinned || away === 'folded' ? REVEALED : framerMotion(away === 'leaving' ? 'panel.close' : 'panel.open');
  const controls = dock.onTogglePin && edge !== 'bottom' ? (
    <PinControls
      pinned={pinned}
      dockSide={edge}
      blocked={dock.pinBlocked ?? false}
      carry={carry}
      onTogglePin={dock.onTogglePin}
      {...(dock.onSwitchSide ? { onSwitchSide: dock.onSwitchSide } : {})}
    />
  ) : null;

  return (
    // This unclipped holder carries the plate, the external knob and the hosted character together;
    // folded, leaving or veiled, it and the cards it portals take no input.
    <AwayOwner away={gone}>
      <motion.div
        ref={plateRef}
        {...goneAttrs}
        // Inline visibility hides the folded plate in the same paint as its dock-geometry change.
        style={away === 'folded' ? { ...PLATE_HOLDER, visibility: 'hidden' } : PLATE_HOLDER}
        variants={panelVariants}
        // A docked plate is revealed by the sheet around it and has no entrance of its own.
        initial={reduced || pinned ? false : 'hidden'}
        animate={away ? 'hidden' : pinned ? 'ground' : 'shown'}
        exit="gone"
        transition={plateTransition}
      >
        <motion.section
          ref={rootRef}
          data-testid="panel-shell"
          {...helpTargetAttr(showSetup || managing || pairing ? 'agent-setup' : showWelcome ? 'agent-intro' : marking ? 'agent-region' : opened ? 'agent-trail' : request?.kind === 'question' ? 'agent-oversight' : incident ? 'agent-trouble' : 'agent-run')}
          variants={plateVariants}
          // Framer transitions are not inherited, so the plate repeats the holder's.
          transition={plateTransition}
          style={{
            ...(pinned ? dockedStyle(maxHeight, edge) : panelStyle(maxHeight, hugs, asking || holding)), clipPath: wipe,
            ...(gliding && stood.key === 'keyless' && welcomeHeight
              ? { display: 'grid', gridTemplateRows: `max-content ${welcomeHeight} max-content`, gridTemplateColumns: 'minmax(0, 1fr)' } : {}),
          }}
        >
          {/* Two hidden sprites supply every symbol the panel's icons and glyphs reference. */}
          <IconSprite />
          <GlyphSprite />
          {pinned ? controls : null}
          {/* Only the head reserves the dock controls' gutter. */}
          <div data-testid="head-band" style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', paddingRight: pinned && edge !== 'bottom' ? DOCK_CHROME_W : 0 }}>
            <Head
              view={view}
              context={{
                // Setup owns the connection's status while it stands.
                connected: served && !showSetup,
                managing: managing || showSetup || pairing,
                helpers: panel.helpersWorking ?? 0,
                repair: layout.repair,
                setup: showSetup ? setupFace : null,
                ...pick(panel, 'mapName'), ...pick(connection, 'modelName'),
                ...(outside ? { link: outside.link } : {}),
                ...(opened ? { reading: opened } : {}),
                ...(marking ? { marking: region ? 'painted' as const : 'blank' as const } : {}),
                ...(area.gateCells !== undefined ? { gateCells: area.gateCells } : {}),
              }}
              now={clock}
              {...pick(panel, 'liveAt')}
              onStop={onStop}
              onManage={openSettings}
              // CharacterHost measures this empty seat and stands the live character over it.
              {...(hosted ? { characterSlot: <div ref={setHeadSeat} style={HEAD_SLOT} /> } : {})}
            />
          </div>
          <div ref={jobFrameRef} data-testid="panel-job-frame" style={{ ...bodyStyle(hugs, held?.block), minHeight: bodyFloor(maxHeight, pinned && edge === 'bottom', floor) }}>
            {/* A record's head covers what scrolls under it, so only the foot fades there. */}
            {/* The scroll area reaches past the body on every side, so its blocks keep the head's and the foot's edges and their focus rings stay whole. */}
            <ScrollArea ref={jobZoneRef} data-testid="panel-job-zone" gutter="auto" keyboard fade={recordOpen ? 'end' : 'both'}
              style={{ flex: '1 1 auto', margin: BODY_REACH.margin }}
              contentStyle={{ display: 'flex', flexDirection: 'column', padding: BODY_REACH.padding, minHeight: '100%', boxSizing: 'border-box' }}>
              {/* The body keeps its view, set aside, while a region is marked on the map. */}
              <ViewSwap showing={bodyKey(body)} depth={bodyDepth(body)} aside={marking} scroller={jobZoneRef} onStands={stands} onArrived={arrived}>
                <PanelBody
                  body={body}
                  helpers={helpers}
                  phase={view.phase}
                  turn={view.turn}
                  now={clock}
                  running={isRunning}
                  asking={asking}
                  takeBack={takeBack}
                  proposals={layout.proposing ? panel.proposals : null}
                  pastJobs={pastJobs}
                  designNotes={<DesignNotesCell focusField={() => focusField.current?.()} />}
                  pictures={pictures}
                  setupRef={setupRef}
                  clearable={layout.clearable}
                  {...pick(connection, 'liveConnection')} {...pick(verbs, 'onClearJobs')}
                  {...(outside ? { outside } : {})}
                  dispatch={dispatch}
                  onSetupFace={setSetupFace}
                  {...(rewindTo ? { onRewind: rewindTo } : {})}
                  onOpenSheet={openSheet}
                  onCloseSheet={closeSheet}
                />
              </ViewSwap>
            </ScrollArea>
          </div>
          {/* The settings and setup carry their own foot: this one goes as they stand and is back as they leave. */}
          {hugs ? null : (
            <Foot
              // The height asked of the window is among them: a request that asks for room lands with the window's own glide.
              change={`${requestKey(request)} ${connected} ${agent !== undefined} ${view.queuedSteers.length} ${view.phase === 'idle'} ${needed}`}
              // The caveat stands under the well only while the assistant waits for an order.
              fieldChange={view.phase === 'idle'}
              // The field stands only while a provider is connected; it arrives and leaves on the foot's glide. An agent
              // outside the app takes its orders in its own host, so its connection's row stands in the field's place.
              field={agent !== undefined && outside ? (
                <OutsideRow
                  agent={agent}
                  running={isRunning}
                  onEnd={outside.onEnd}
                  {...(view.phase === 'idle' ? { caveat: t('agent.caveat') } : {})}
                />
              ) : connected && <Field
                route={composerRoute(view.phase)}
                away={gone}
                marking={marking}
                {...(notes ? { notes } : {})}
                {...(carried ? { carried } : {})}
                {...(ordering && (onMarkRegion || attach) ? {
                  addSeat: (
                    <AddMenu
                      {...(attach ? { pictures: attach } : {})}
                      {...(onMarkRegion ? { region: { bounds: region, marking, onPress: onMarkRegion } } : {})}
                    />
                  ),
                } : {})}
                {...(ordering && attach?.reads ? { onPictureFiles: attach.onFiles } : {})}
                preparing={takesGiven && attach?.reading === true}
                // A held send stands only while an order typed now would go as the press meant it: with its pictures,
                // to this history, from a panel that is open and shown and that the region's brush has not taken.
                // A move to or from the dock passes through `away` and lets nothing go.
                holds={takesGiven && !marking && open && !veiled ? `${view.jobs.length} ${view.jobs[0]?.orderSeq ?? ''}` : null}
                // A standing question takes its answer in the field.
                answering={settled?.question === true}
                planning={request?.kind === 'question' && request.ask.scope === 'plan'}
                {...(guidance ? { blocked: { key: guidance, off: layout.refusesOrders } } : {})}
                suggestion={droppedGhost?.orderSeq === owedJob?.orderSeq && droppedGhost?.text === view.suggestion ? null : view.suggestion}
                onSend={verbs.onSend}
                onDropSuggestion={() => setDroppedGhost({ orderSeq: owedJob?.orderSeq, text: view.suggestion })}
                onDraftChange={setDrafting}
                {...pick(panel, 'fill', 'onDraft')}
                {...(panel.returned !== undefined && verbs.onTakeReturned ? { returned: panel.returned, onTakeReturned: verbs.onTakeReturned } : {})}
                focusRef={focusField}
                {...(view.phase === 'idle' ? { caveat: t('agent.caveat') } : {})}
              />}
            >
              <Request
                request={request}
                demoted={drafting}
                takeBack={takeBack}
                {...(pictures.gateThumb ? { gatePicture: pictures.gateThumb } : {})}
                onShort={tellShort}
                verbs={{
                  onGateAnswer: verbs.onGateAnswer,
                  onEnd: () => verbs.onEnd?.(),
                  onRepair: repair,
                  onStorage: (act) => { if (act === 'dismiss') verbs.onDismissStorage?.(); else onRepair?.(act); },
                  onBack: closeRecord,
                  // A key removed under a job is restored through that job's own repair.
                  onUseKey: () => { if (keyCleared) repair('fix-key'); else dispatch({ type: 'setup', entry: 'key' }); },
                  ...(outside ? { onOutside: outside.onPair } : {}),
                  onStop,
                  ...pick(verbs, 'onResume', 'onRetryNow'),
                  // An open record carries every rewind point, so the foot offers none beside it.
                  ...(verbs.onRewindAll && !recordOpen ? { onRewind: verbs.onRewindAll } : {}),
                  ...(verbs.onClearRecord ? { onForget: verbs.onClearRecord } : {}),
                }}
              />
            </Foot>
          )}
        </motion.section>
        {/* The free panel's tab paints after the plate so their outlines join. */}
        {pinned ? null : controls}
      </motion.div>
    </AwayOwner>
  );
}

/** The named props that are present, for spreading into a child without passing undefined. */
function pick<T extends object, K extends keyof T>(from: T, ...keys: K[]): { [P in K]?: NonNullable<T[P]> } {
  const out: { [P in K]?: NonNullable<T[P]> } = {};
  for (const key of keys) if (from[key] !== undefined) out[key] = from[key] as NonNullable<T[K]>;
  return out;
}
