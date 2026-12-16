/*
 * The running harness, for the assistant panel's lazy boundary (`ui/agent/column/PanelColumn.tsx` and its
 * runner hook): the runner host with its session port and editor wiring, the repairs the harness
 * has a part in, the panel's session verbs and the live connection an outside agent works through. Everything else the panel reads comes from `panel.ts`.
 */
export { createRunnerHost, type PanelRunner } from './exec/runner-host';
export { outsideLink } from './exec/live-link';
export { runRepair } from './panel/repairs';
export {
  answerStandingGate, clearJobs, gateCellCount, jobsByMap, liveHandSteps, recallNote, takeBackJob, takeBackTo,
} from './panel/verbs';
