/* Style directions grouped into local and provider-backed rows. Each row shows its sample, name,
 * AI status and relative render cost; the list scrolls independently of `DirectionPane`. */
import { ActionButton } from '../../../../primitives/controls/ActionButton';
import { STYLIZE_PAPER } from '../../../../design/tokens';
import type { CSSProperties } from 'react';
import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { cursors, radii } from '../../../../design/styles';
import { pickedRing, skin } from '../../../../design/window-skin';
import { roleFont } from '../../../../design/text-weight';
import { useT } from '../../../../../i18n/context';
import {
  CUSTOM_DIRECTION_ID, PROC_PACK_META, PROVIDER_TAKE_COST, STYLE_PACKS,
  type DirectionId, type ProcPackMeta, type StylePack, type StylizeDirection,
} from '../../../../../pipelines/stylize/facts';
import { neuralPacksUsable, offeredDirections } from '../../../../../editor/export/stylize';
import { packSampleUrl } from '../../../../../assets/style-sample-urls';
import { useScrollFade } from '../../../../primitives/scroll/scroll-fade';
import { SampleTile, entering } from './stylize-parts';
import { cssMotion } from '../../../../design/motion';
import type { SampleArt } from './sample-art';
import type { I18nKey } from '../../../../../i18n/keys';
import { useEffectEvent } from '../../../../primitives/render/use-effect-event';

interface DirectionRow {
  id: StylizeDirection;
  nameKey: I18nKey;
  /** `model` rows use a connected provider; `proc` rows draw locally and may name a neural pack. */
  kind: 'model' | 'proc';
  /** Relative render cost from 1 to 5. */
  cost: 1 | 2 | 3 | 4 | 5;
  /** Provider preset, or null for a custom prompt and local packs. */
  pack: StylePack | null;
  /** Local pack metadata. */
  proc: ProcPackMeta | null;
  /** Placeholder art used when no sample image is available. */
  art: SampleArt;
}

/** Palette placeholder for the custom direction, which has no fixed sample. */
const CUSTOM_ART: SampleArt = {
  paper: STYLIZE_PAPER.custom,
  palette: STYLE_PACKS.map((p) => p.palette[0]!),
};

const DIRECTIONS: readonly DirectionRow[] = [
  ...PROC_PACK_META.map((proc): DirectionRow => ({
    id: proc.id,
    nameKey: proc.nameKey,
    kind: 'proc',
    cost: proc.cost,
    pack: null,
    proc,
    art: { paper: proc.palette.paper, palette: [proc.palette.ground[0]!, proc.palette.water, proc.palette.road, proc.palette.dark] },
  })),
  ...STYLE_PACKS.map((pack): DirectionRow => ({
    id: pack.id as DirectionId,
    nameKey: pack.nameKey,
    kind: 'model',
    cost: pack.cost,
    pack,
    proc: null,
    art: { paper: pack.paper, palette: pack.palette },
  })),
  {
    id: CUSTOM_DIRECTION_ID,
    nameKey: 'stylize.dir_custom',
    kind: 'model',
    cost: PROVIDER_TAKE_COST,
    pack: null,
    proc: null,
    art: CUSTOM_ART,
  },
];

export function directionRow(id: StylizeDirection): DirectionRow {
  return DIRECTIONS.find((d) => d.id === id) ?? DIRECTIONS[0]!;
}

/** A direction's own picture wherever the window shows one: the committed sample, else its palette art. */
export function DirectionSample({ id, radius, style }: { id: StylizeDirection; radius?: number; style?: CSSProperties }) {
  return <SampleTile url={packSampleUrl(id)} art={directionRow(id).art} {...(radius === undefined ? {} : { radius })} {...(style ? { style } : {})} />;
}

/** The directions on offer (`offeredDirections`), read again once the engine's probe has answered,
 *  so an engine that can run the model-drawn local packs never sees the list change. */
function useOfferedDirections(): readonly StylizeDirection[] {
  const [offered, setOffered] = useState(offeredDirections);
  useEffect(() => {
    let live = true;
    void neuralPacksUsable().then(() => { if (live) setOffered(offeredDirections()); });
    return () => { live = false; };
  }, []);
  return offered;
}

export function DirectionBooklet({ value, onPick, enterIndex = 0, scrolls = true }: {
  value: StylizeDirection;
  onPick: (id: StylizeDirection) => void;
  /** Where the booklet stands in its page's arrival order. */
  enterIndex?: number;
  /** False where the page around it scrolls instead (one column): the list then stands at its full
   *  height with no scroller, gutter or fade of its own. */
  scrolls?: boolean;
}) {
  const reduced = useReducedMotionConfig() === true;
  const scrollRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade(scrollRef, 'y', { on: scrolls });
  const offered = useOfferedDirections();
  const rows = DIRECTIONS.filter((d) => offered.includes(d.id));
  const local = rows.filter((d) => d.kind === 'proc');
  const online = rows.filter((d) => d.kind === 'model');

  // Bring the persisted initial selection into view when the booklet opens; a booklet without its
  // own scroller leaves the page where it opened, picture first.
  const showSelection = useEffectEvent(() => {
    if (!scrolls) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-direction="${value}"]`);
    if (typeof el?.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    }
  });
  useEffect(() => { showSelection(); }, []);

  // This element must remain the animated flex child so `minHeight: 0` can constrain its scroller.
  return (
    <motion.div
      {...entering(enterIndex)}
      ref={scrollRef}
      data-testid="stylize-direction-scroll"
      style={scrolls ? { ...scrollStyle, ...fade } : { ...scrollStyle, overflowY: 'visible', overflowX: 'visible', scrollbarGutter: 'auto' }}
   >
      <GroupLabel textKey="stylize.group_local" count={local.length} />
      {local.map((row) => (
        <DirectionRowButton key={row.id} row={row} picked={row.id === value} onPick={onPick} />
      ))}
      <GroupLabel textKey="stylize.group_model" count={online.length} />
      {online.map((row) => (
        <DirectionRowButton key={row.id} row={row} picked={row.id === value} onPick={onPick} />
      ))}
    </motion.div>
  );
}

function GroupLabel({ textKey, count }: { textKey: I18nKey; count: number }) {
  const t = useT();
  return (
    <div aria-hidden style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 2px 2px', flex: 'none' }}>
      <b style={{ ...roleFont('caption'), color: skin.muted, whiteSpace: 'nowrap' }}>{t(textKey)}</b>
      <i style={{ flex: 1, height: 1, background: skin.line }} />
      <em style={{ ...roleFont('caption'), fontStyle: 'normal', color: skin.muted, opacity: 0.55 }}>{count}</em>
    </div>
  );
}

/** Disclosure shown on provider-backed and on-device neural rows. */
function AiChip({ picked }: { picked: boolean }) {
  const t = useT();
  return (
    <span style={{ ...roleFont('caption'), flex: 'none', padding: '0 4px', borderRadius: radii.sm, color: picked ? skin.ink : skin.muted, boxShadow: `inset 0 0 0 1px ${picked ? skin.ink : skin.muted}`, opacity: 0.85 }}>
      {t('stylize.tag_ai')}
    </span>
  );
}

/** The cost meter's scale: `DirectionRow.cost` runs from 1 to this. */
const COST_MAX = 5;
const COST_PIPS = Array.from({ length: COST_MAX }, (_, i) => i + 1);

/** Relative work meter; pips avoid presenting render time as a quality rating. */
function CostPips({ cost, picked }: { cost: number; picked: boolean }) {
  const t = useT();
  return (
    <span
      role="img"
      aria-label={t('stylize.cost_label', { n: cost, max: COST_MAX })}
      style={{ display: 'inline-flex', gap: 2, flex: 'none' }}
   >
      {COST_PIPS.map((i) => (
        <i
          key={i}
          style={{
            width: 5, height: 5, borderRadius: radii.hair, display: 'block',
            background: i <= cost ? (picked ? skin.ink : skin.muted) : skin.track,
            opacity: i <= cost ? 0.9 : 0.55,
          }}
        />
      ))}
    </span>
  );
}

function DirectionRowButton({ row, picked, onPick }: {
  row: DirectionRow;
  picked: boolean;
  onPick: (id: StylizeDirection) => void;
}) {
  const t = useT();
  return (
    <ActionButton
      data-direction={row.id}
      onClick={() => onPick(row.id)}
      style={{
        ...rowStyle,
        background: picked ? STYLIZE_PAPER.picked : skin.inset,
        boxShadow: pickedRing(picked),
      }}
   >
      <DirectionSample id={row.id} style={{ width: 60, flex: 'none' }} />
      <b style={{ ...roleFont('chip'), color: picked ? skin.ink : skin.plateInk, whiteSpace: 'nowrap', flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {t(row.nameKey)}
      </b>
      {(row.kind === 'model' || row.proc?.neural) && <AiChip picked={picked} />}
      <CostPips cost={row.cost} picked={picked} />
    </ActionButton>
  );
}



const rowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '4px 8px 4px 4px',
  border: 'none',
  borderRadius: radii.md,
  cursor: cursors.clickable,
  flex: 'none',
  transition: cssMotion('stylize.select.ring', ['box-shadow', 'background-color']),
};

const scrollStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  overflowY: 'auto',
  overflowX: 'hidden',
  scrollbarGutter: 'stable',
  /* Clip room for hover scaling and the selection ring. */
  padding: '6px 8px 6px 8px',
  margin: '-6px -2px -6px -8px',
};
