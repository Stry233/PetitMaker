/*
 * A small legend for the spawn overlays: the enabled tags, their colours and counts, on the left
 * under the assistant's block, fish above bugs. It stands only while an overlay is on and gives way
 * to the assistant's panel.
 */
import { useEffect, useState } from 'react';
import { useT } from '../../../../i18n/context';
import type { I18nKey } from '../../../../i18n/keys';
import { SPAWN_TINT } from '../../../../config/spawn/spawn-tints';
import { FISH_TAGS } from '../../../../state/display/fish-overlay';
import { useEditorStore } from '../../../../state/store';
import { z } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { HAIRLINE, PLATE_INK } from '../../../design/tokens';
import { cozyPanel } from '../../../design/window-skin';
import { CHARACTER_SEAT } from '../../dock/panel-frame';
import { ASSISTANT_INK, MODE_ROW_LEFT } from '../../frame';
import { useFrameLayout } from '../../frame-layout';
import { BUG_TINT } from '../../../../config/spawn/bug-rules';
import { useMapRevision } from '../../../session/readings/use-map-revision';
import { DEFAULT_WATER_PARAMS, FISH_PER_LOCATION, RIVER_LAYERS, bugTagsFor, countFish, readBugSpots, readSpawns, type BugReading, type FishCounts } from '../../../../tools/spawn/facts';

/** Air between the assistant's block and the legend, in css px. */
const GAP = 14;
/** The count waits this long after an edit, so a brush stroke is read once per pause. */
const RECOUNT_MS = 200;

/** The most fish each location can hold on the open map, recounted a moment after it changes. */
function useFishCounts(active: boolean): FishCounts | null {
  const gridState = useEditorStore((s) => s.gridState);
  const revision = useMapRevision(active);
  const [counts, setCounts] = useState<FishCounts | null>(null);
  useEffect(() => {
    if (!active || !gridState) return;
    const timer = setTimeout(() => setCounts(countFish(readSpawns(gridState, DEFAULT_WATER_PARAMS))), RECOUNT_MS);
    return () => clearTimeout(timer);
  }, [active, gridState, revision]);
  return counts;
}

/** How many spots of each kind the open map holds, read a moment after it changes. */
function useBugCounts(active: boolean): BugReading['counts'] | null {
  const gridState = useEditorStore((s) => s.gridState);
  const revision = useMapRevision(active);
  const [counts, setCounts] = useState<BugReading['counts'] | null>(null);
  useEffect(() => {
    if (!active || !gridState) return;
    const timer = setTimeout(() => setCounts(readBugSpots(gridState).counts), RECOUNT_MS);
    return () => clearTimeout(timer);
  }, [active, gridState, revision]);
  return counts;
}

function Row({ colour, label, count }: { colour: string; label: string; count: string | null }) {
  return (
    <span style={{ ...roleFont('caption'), color: PLATE_INK, display: 'flex', alignItems: 'center', gap: 6 }}>
      <span style={{ width: 12, height: 12, borderRadius: 3, background: colour, border: `1px solid ${HAIRLINE}`, flex: 'none' }} />
      <span style={{ flex: 1 }}>{label}</span>
      {count === null ? null : <span style={{ marginLeft: 8 }}>{count}</span>}
    </span>
  );
}

export function SpawnLegend() {
  const t = useT();
  const overlay = useEditorStore((s) => s.fishOverlay);
  const assistantOpen = useEditorStore((s) => s.assistantOpen);
  // The legend travels with the assistant's seat, as her block does (`frame-plan.ts:planFrame`).
  const seat = useFrameLayout()?.character ?? CHARACTER_SEAT;
  const bugs = useEditorStore((s) => s.bugOverlay);
  const templateId = useEditorStore((s) => s.gridState?.template.id);
  const fishShown = overlay.on && !assistantOpen;
  const bugsShown = bugs.on && !assistantOpen;
  const counts = useFishCounts(fishShown);
  const bugCounts = useBugCounts(bugsShown);
  if (!fishShown && !bugsShown) return null;
  const top = ASSISTANT_INK.top + ASSISTANT_INK.h + GAP + (seat.top - CHARACTER_SEAT.top);
  const left = MODE_ROW_LEFT + (seat.left - CHARACTER_SEAT.left);
  return (
    <div
      data-testid="spawn-legend"
      role="group"
      aria-label={t(fishShown ? 'shortcut.toggle_fish' : 'shortcut.toggle_bug')}
      style={{
        ...cozyPanel, position: 'fixed', top, left, zIndex: z.panel, padding: '8px 10px',
        display: 'flex', flexDirection: 'column', gap: 4, pointerEvents: 'none',
      }}
    >
      {fishShown ? FISH_TAGS.filter((tag) => overlay.tags[tag]).map((tag) => (
        <Row key={tag} colour={SPAWN_TINT[tag]} label={t(`spawn.class_${tag}` as I18nKey)}
          count={counts ? `${counts[tag]}/${tag === 'river' ? FISH_PER_LOCATION * RIVER_LAYERS : FISH_PER_LOCATION}` : null} />
      )) : null}
      {bugsShown ? (
        <div data-testid="bug-legend" style={{ display: 'flex', flexDirection: 'column', gap: 4, ...(fishShown ? { borderTop: `1px solid ${HAIRLINE}`, paddingTop: 4 } : null) }}>
          {bugTagsFor(templateId).filter((tag) => bugs.tags[tag]).map((tag) => (
            <Row key={tag} colour={BUG_TINT[tag]} label={t(`spawn.bug_${tag}`)} count={bugCounts ? String(bugCounts[tag]) : null} />
          ))}
          <span style={{ ...roleFont('caption'), color: PLATE_INK }}>{t('spawn.bug_caps')}</span>
        </div>
      ) : null}
    </div>
  );
}
