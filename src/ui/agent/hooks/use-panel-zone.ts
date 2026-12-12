import { useCallback, useReducer, useState } from 'react';
import {
  initialZone, reduceZone, repairSteps, sameFacts, sendZoneEvent,
  type PanelZone, type RepairAct, type RepairStep, type ZoneEvent, type ZoneFacts,
} from '../../../agent/panel';
import type { PanelSheet } from '../derive/body';

/** The job zone's one value, and beside it the record open under a job; a change in the facts the
 *  zone answers to is applied as it renders. */
export function usePanelZone(facts: ZoneFacts, initial?: PanelZone): {
  zone: PanelZone;
  dispatch(event: ZoneEvent): void;
  /** What a repair does as the zone stands now, in order. */
  repairSteps(act: RepairAct): readonly RepairStep[];
  /** The record open under the job of this order, if one is. */
  sheetOf(orderSeq: number | undefined): PanelSheet | null;
  openSheet(orderSeq: number, sheet: PanelSheet): void;
  closeSheet(): void;
} {
  const [state, reduce] = useReducer(reduceZone, undefined, () => initialZone(facts, initial));
  if (!sameFacts(state.facts, facts)) reduce({ type: 'facts', facts });
  const dispatch = useCallback((event: ZoneEvent) => sendZoneEvent(reduce, event), []);
  // Held here, outside the views, so a fold or a dock change keeps the record that was open.
  const [open, setOpen] = useState<{ seq: number; sheet: PanelSheet } | null>(null);
  const openSheet = useCallback((orderSeq: number, sheet: PanelSheet) => setOpen({ seq: orderSeq, sheet }), []);
  const closeSheet = useCallback(() => setOpen(null), []);
  return {
    zone: state.zone, dispatch, repairSteps: (act) => repairSteps(act, state),
    sheetOf: (orderSeq) => (open !== null && open.seq === orderSeq ? open.sheet : null),
    openSheet, closeSheet,
  };
}
