/*
 * The harness as the assistant panel reads it: the projection, its labels, the provider metadata and
 * catalog. The runner, the session store and the tool surface are `panel-runtime.ts`, which only the
 * panel's lazy boundary imports, so a card or a Help figure never pulls the running harness in.
 * Turn budgets come from `limits.ts`, not from here.
 */
export type {
  AskRecord, JobView, OpRow, PanelView, SessionPhase, ThoughtTurn,
} from './core/view/project-view';
export { emptyJob, emptyView, type GateVerdict } from './core/view/view-types';
export type { PhaseTraits } from './core/phase/session-phase';
export type { ErrorClass, FailedOn, JobStopCause, OrderPicture } from './core/types';
export type { GivenPicture } from './core/view/view-types';
export type { OrderPictureFault } from './exec/order-picture';
export { OVERSIGHTS, type Oversight } from './core/types';
export type { LiveConnection } from './exec/runner';
export type { LinkState } from './exec/live-link';
export {
  firstRepair, incidentNotice, noticeOffer, REPAIR_POLICY, repairPolicy, standingActions, troubleStanding,
  type NoticeClass, type RepairAct, type RepairPolicy, type RepairStanding, type TroubleClass, type TroubleStanding,
} from './core/view/repair-policy';
export { describeToolSubject, describeWorkSubject } from './tools/describe';
export { workTools } from './core/tool-result';
export { isRegionSplit, PROVIDER_IDS, PROVIDER_META, providerBaseUrls, QUIRKS, type ProviderId } from './providers/defaults';
export { DISCLOSED_PROVIDERS } from './providers/disclosed';
export { defaultListModels, forgetKeyAndRosters, type ListModels } from './connection/model-discovery';
export { createEndpointReading } from './connection/endpoint-reading';
export { type KeyShape } from './connection/key-grammar';
export { createKeyReading, IDLE_MS, type SetupEntry, type SetupRepair } from './connection/key-reading';
export { signIn } from './connection/sign-in-round';
export { PROVIDER_SIGN_INS } from './providers/sign-in';
export { catalogModelName, catalogVersion, subscribeCatalog } from './providers/model-catalog';
export { offeredThinking, thinkingChoiceKey } from './providers/reasoning';
export { composerRoute, type ComposerRoute } from './core/loop/input/composer-routing';
export type { StorageNotice } from './session/session-store';
export { sitePictures, type CellPicture, type PictureTaking, type SitePictures } from './panel/site-pictures';
export { displayAgentText, toolVerbKey } from './tools/labels';
export { isToolName, type ToolName } from './tools/names';
export { PROTOCOL } from './core/protocol';
export { helperOf, type HelperState, type HelperView } from './core/view/helper-view';
export { stallReading } from './core/loop/stream/stream-idle';
export { jobFocus, jobFootprint, unionBox, type CellBox } from './tools/geometry';
export {
  callerQuiet, CALLER_QUIET_MS, editCount, isAnswerJob, isRewound, jobStanding, keyGone, readCount, rewindBlock, settledAs, type SettledAs,
  takeBackStanding, timeWorked, type JobStanding, type RollbackCost, type TakeBackFacts, type TakeBackStanding,
} from './core/view/job-readings';
export {
  initialZone, reduceZone, repairSteps, sameFacts, sendZoneEvent, type PanelZone, type RepairStep, type ZoneEvent, type ZoneFacts,
} from './panel/zone';
export { skillTitleKey } from './skills/titles';
export { proposeSketches, type SketchDir, type SketchKind, type SketchProposal } from './panel/sketch';
