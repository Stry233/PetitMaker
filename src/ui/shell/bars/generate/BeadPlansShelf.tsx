import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from 'framer-motion';
import type { BeadPlan } from '../../../../core/model/bead-design';
import { carryCard } from '../../../../editor/editing/card-carry';
import { beadLibraryChange, deleteBeadPlan, importBeadPlan } from '../../../../editor/session/bead-art';
import { readBeadPlans } from '../../../../io/bead-facts';
import { beadChartThumbnail } from '../../../../view/shared/bead-chart';
import { SUPPORTS_JSON_FILES } from '../../../../platform/build/edition';
import { useEditorStore } from '../../../../state/store';
import { PLATE } from '../../../design/tokens';
import { amplitude, presence } from '../../../design/motion';
import { ImportFileIcon } from '../../../primitives/line-glyphs';
import { Pill } from '../../../primitives/Pill';
import { useFilePick } from '../../../primitives/use-file-pick';
import { useScrollRow } from '../../../primitives/use-scroll-row';
import { useFrameZoom } from '../../use-frame-zoom';
import { GAP, STRIP } from '../shelf-card';
import { Action } from '../bar-atoms';
import { useEntryCarry } from '../use-list-carry';
import { CandidateCard, ImportCard } from './CandidateCard';
import { beadCopy } from '../../../../i18n/terms/bead-art';

/** A click makes a chart ready for the map. A drag lifts it through the same carry as Blueprint. */
function BeadPlanCard({ plan, index, shot, selected, onSelect }: {
  plan: BeadPlan; index: number; shot: string | null; selected: boolean; onSelect: () => void;
}) {
  const hand = useEntryCarry(plan.id, { pan: 'x', lift: (id, hold) => {
    const { beadPlacement: before, setBeadPlacement } = useEditorStore.getState();
    return carryCard(id, hold, {
      arm: () => { setBeadPlacement(plan); return true; },
      giveBack: () => setBeadPlacement(before),
      dropped: onSelect,
    });
  } });
  return <CandidateCard seed={index} name={plan.name} shot={shot} selected={selected} hand={hand}
    onSelect={() => { useEditorStore.getState().setBeadPlacement(plan); onSelect(); }} />;
}

/** The old action tray may finish its exit, but only the selected card's tray can take input. */
function BeadPlanActions({ name, height, confirming, onOpen, onDelete, onCancel }: {
  name: string; height: number; confirming: boolean; onOpen: () => void; onDelete: () => void; onCancel: () => void;
}) {
  const present = useIsPresent();
  const arrive = presence('draft.actions.arrive', { opacity: 0, x: -amplitude('draft.actions.arrive'), scale: 0.92 },
    { reduced: useReducedMotionConfig() });
  return (
    <motion.div {...arrive} style={{ originX: 0, display: 'flex' }}>
      <div ref={(node) => { if (node) node.inert = !present; }} aria-hidden={!present}
        className="bead-plan-actions" role="group" aria-label={name}>
        {confirming ? <>
          <Action height={height} label={beadCopy.cancel_delete} onPress={onCancel} />
          <Action primary height={height} label={beadCopy.confirm_delete} onPress={onDelete} />
        </> : <>
          <Action primary height={height} label={beadCopy.open_plan} onPress={onOpen} />
          <Action height={height} label={beadCopy.delete_plan} onPress={onDelete} />
        </>}
      </div>
    </motion.div>
  );
}

/** Only chart cells enter the library. Editing the chart or applying it to the map is a separate action. */
export function BeadPlansShelf({ cardH, cardW, clearance }: { cardH: number; cardW: number; clearance: number }) {
  const openEditor = useEditorStore((s) => s.openBeadEditor);
  const setBeadPlacement = useEditorStore((s) => s.setBeadPlacement);
  const [plans, setPlans] = useState(readBeadPlans);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const fade = useScrollRow(row, { zoom: useFrameZoom(), pointerEvents: 'auto' });
  const thumbnails = useMemo(() => plans.map((plan) => beadChartThumbnail(plan.design, PLATE)), [plans]);
  const actionH = cardH * 0.34;
  useEffect(() => () => setBeadPlacement(null), [setBeadPlacement]);
  useEffect(() => beadLibraryChange.subscribe((change) => {
    setPlans(readBeadPlans());
    setSelected(change?.selected ?? null);
    setConfirm(null);
  }), []);
  useEffect(() => {
    row.current?.querySelector('[data-bead-selected] [role="group"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  const edit = (plan: BeadPlan | null) => {
    setSelected(plan?.id ?? null);
    setConfirm(null);
    openEditor(plan);
  };
  const file = useFilePick({ accept: '.json,application/json', onFile: (picked) => { void importBeadPlan(picked); } });

  const deleteSelected = (id: string) => {
    setBeadPlacement(null);
    if (confirm !== id) { setConfirm(id); return; }
    deleteBeadPlan(id);
  };

  return <>
    <div style={{ display: 'flex', minWidth: 0, height: cardH, gap: GAP.card, marginRight: clearance }}>
      {/* The custom entry stays reachable when the saved cards scroll. */}
      <div style={{ flex: `0 0 ${cardW}px`, position: 'relative' }}>
        <ImportCard name={null} shot={null} selected={false} emptyLabel={beadCopy.custom_plan} onPick={() => edit(null)} onSelect={() => edit(null)} />
      </div>
      <div ref={row} className="pw-noscroll" data-testid="bead-plans"
        style={{ display: 'flex', flex: 1, minWidth: 0, alignItems: 'stretch', gap: GAP.card, ...fade }}>
        {plans.map((plan, index) => <div key={plan.id} data-bead-selected={selected === plan.id ? '' : undefined}
          style={{ display: 'flex', flex: '0 0 auto', alignItems: 'stretch', gap: GAP.card }}>
          <div style={{ width: cardW }}>
            <BeadPlanCard plan={plan} index={index} shot={thumbnails[index] ?? null} selected={plan.id === selected}
              onSelect={() => { setSelected(plan.id); setConfirm(null); }} />
          </div>
          <AnimatePresence initial={false}>
            {selected === plan.id && <BeadPlanActions key="actions" name={plan.name} height={actionH}
              confirming={confirm === plan.id} onOpen={() => edit(plan)}
              onDelete={() => deleteSelected(plan.id)} onCancel={() => setConfirm(null)} />}
          </AnimatePresence>
        </div>)}
      </div>
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: STRIP.h, pointerEvents: 'auto', flexWrap: 'wrap' }}>
      <input {...file.input} data-testid="bead-plan-file" />
      {SUPPORTS_JSON_FILES && <Pill onClick={file.pick}><ImportFileIcon size={16} />{beadCopy.import_plan}</Pill>}
    </div>
  </>;
}
