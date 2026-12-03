/**
 * Change Planet's second step: the ways a map can start on the planet chosen
 * (`editor/session/planet-switch.ts:startsOffered`), each a picture of the map that would open: the
 * planet from its original terrain, from flat ground, and with the build laid onto it, every cell
 * that does not fit in red. They are radio options; a tap on a picture chooses it and a drag pans it.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { GridState, MapTemplate } from '../../../../core/model/types';
import { useT } from '../../../../i18n/context';
import {
  cachedCarryPreview, carryPreviewsVersion, requestCarryPreview, subscribeCarryPreviews,
} from '../../../../editor/operations/transfer-map';
import type { TransferPreview } from '../../../../tools/generation/run';
import type { StartChoice } from '../../../../editor/session/planet-switch';
import { planetBounds } from '../../../../view/map2d/capture/planet-painter';
import { PlanetPreview } from './PlanetPreview';
import { PictureChoices, type PictureChoice } from './PictureOption';
import { useEditorStore } from '../../../../state/store';

const liveNotesEpoch = (): number => useEditorStore.getState().annotationsEpoch;

/**
 * The build as it would arrive on `target`, or null while it is being worked out
 * (`editor/operations/transfer-map.ts:requestCarryPreview`, which waits `settleMs` where no worker
 * runs). A request whose target, map version, notes or step has moved on is cancelled.
 */
export function useCarryPreview(state: GridState | null, target: MapTemplate, active: boolean, settleMs = 0): TransferPreview | null {
  useSyncExternalStore(subscribeCarryPreviews, carryPreviewsVersion);
  const notesEpoch = useEditorStore((s) => s.annotationsEpoch);
  const ready = active && state ? cachedCarryPreview(state, notesEpoch, target) : null;
  const asking = active && !!state && !ready;
  useEffect(() => (asking && state ? requestCarryPreview(state, target, { notesEpoch: liveNotesEpoch, settleMs }) : undefined),
    [asking, state, notesEpoch, target, settleMs]);
  return ready;
}

interface PlanetStartStepProps {
  target: MapTemplate;
  /** The ways offered, in the order shown. */
  offered: readonly StartChoice[];
  /** The build as it would arrive; null while it is being worked out, or where no build is offered. */
  preview: TransferPreview | null;
  start: StartChoice;
  onStart: (start: StartChoice) => void;
  /** Whether the map holds a build, which a fresh start leaves behind. */
  hasBuild: boolean;
  /** The element naming the choice: the step's title. */
  labelledBy: string;
  /** The chosen way takes the window's first focus. */
  initialFocus?: boolean;
}

export function PlanetStartStep({ target, offered, preview, start, onStart, hasBuild, labelledBy, initialFocus = false }: PlanetStartStepProps) {
  const t = useT();
  const hasOriginal = offered.includes('original');
  const waiting = offered.includes('carry') && !preview;
  const lost = preview?.dropped.length ?? 0;
  // One box for every picture, so the choice is between planets at the same scale and centre. The
  // box needs the dropped cells, so every picture waits for the transfer and none rescales.
  const fit = useMemo(() => (waiting ? undefined : planetBounds({
    template: target, ...(hasOriginal ? { start: 'original' as const } : {}), ...(preview ? { dropped: preview.dropped } : {}),
  })), [target, hasOriginal, preview, waiting]);
  const stays = hasBuild ? { text: t('planet.build_stays') } : null;
  const choices = offered.map((way): PictureChoice<StartChoice> => (way === 'carry' ? {
    value: way, testId: 'planet-start-carry', label: t('planet.carry_option'), badge: null,
    note: lost > 0 ? { text: t('planet.cells_dropped', { n: lost }), loss: true } : null,
    picture: (onTap) => (
      <PlanetPreview template={target} fit={fit} pending={!preview} onTap={onTap}
        {...(preview ? { state: preview.state, dropped: preview.dropped } : {})} />
    ),
  } : {
    value: way, testId: `planet-start-${way}`, badge: null, note: stays,
    // On a planet with no terrain of its own the flat start is the only fresh one.
    label: way === 'original' ? t('planet.start_original') : hasOriginal ? t('planet.start_flat') : t('planet.carry_fresh'),
    picture: (onTap) => <PlanetPreview template={target} start={way} fit={fit} pending={waiting} onTap={onTap} />,
  }));
  return <PictureChoices<StartChoice> value={start} onChange={onStart} labelledBy={labelledBy} choices={choices} initialFocus={initialFocus} />;
}
