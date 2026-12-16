import type { CSSProperties } from 'react';
import { motion } from 'framer-motion';
import { radii, cursors, shadows } from '../../../../design/styles';
import { pickedRing, skin } from '../../../../design/window-skin';
import { roleFont } from '../../../../design/text-weight';
import { useT } from '../../../../../i18n/context';
import { PROC_PACK_META, STYLE_PACKS, type StylizeDirection } from '../../../../../pipelines/stylize/facts';
import { STYLE_SAMPLE_ASPECT, packSampleUrl } from '../../../../../assets/style-sample-urls';
import { useStylizeVersions } from './use-stylize-versions';
import { amplitude, framerMotion } from '../../../../design/motion';
import type { I18nKey } from '../../../../../i18n/keys';
import { useHover, useInteractionProfiles } from '../../../../design/input-mode';
import { ChevronRightIcon } from '../../../../primitives/marks/line-glyphs';
import { pressCommand } from '../../../../../editor/commands/run';
import { exportPiece } from '../ExportControls';

const capStyle: CSSProperties = { ...roleFont('subhead'), color: skin.muted };

/** The i18n key naming a direction, custom included (STYLE_PACKS holds no entry for it). */
function directionNameKey(direction: StylizeDirection): I18nKey {
  return PROC_PACK_META.find((p) => p.id === direction)?.nameKey
    ?? STYLE_PACKS.find((p) => p.id === direction)?.nameKey
    ?? 'stylize.dir_custom';
}

/** Resting and hover poses for the three fanned sample cards. */
const FAN_TRAVEL = amplitude('stylize.entry.fan');
const FAN_POSES = [
  { left: 0, top: 6, rest: -7, spreadRotate: -13, dx: -FAN_TRAVEL, dy: 1 },
  { left: 8, top: 3, rest: 2, spreadRotate: 2, dx: 0, dy: -2 },
  { left: 16, top: 7, rest: 9, spreadRotate: 15, dx: FAN_TRAVEL, dy: 1 },
] as const;

/** Three fanned cards previewing the style packs at the samples' ratio: the real sample once the
 *  tuning rig commits it, the pack's own palette otherwise — so the entry stands before any asset
 *  exists. Purely decorative; the label beside it carries the words. */
function FannedCards() {
  return (
    <span style={{ position: 'relative', width: 56, height: 40, flex: 'none' }} aria-hidden>
      {STYLE_PACKS.slice(0, 3).map((pack, i) => {
        const url = packSampleUrl(pack.id);
        const pose = FAN_POSES[i]!;
        return (
          <motion.span
            key={pack.id}
            variants={{
              rest: { rotate: pose.rest, x: 0, y: 0 },
              spread: { rotate: pose.spreadRotate, x: pose.dx, y: pose.dy },
            }}
            transition={framerMotion('stylize.entry.fan')}
            style={{
              position: 'absolute', left: pose.left, top: pose.top, width: 40, aspectRatio: STYLE_SAMPLE_ASPECT,
              borderRadius: radii.chip, boxShadow: shadows.knob, zIndex: i, display: 'block',
              background: url ? `${skin.plate} url(${url}) center / cover no-repeat` : pack.palette[0],
            }}
          />
        );
      })}
    </span>
  );
}

/** The Art style group in export controls: one entry button that opens the stylize window, its live
 *  sub-line naming whichever take the export currently carries. Its root is the controls' `art` piece,
 *  so an edition without the group leaves no empty piece among them. */
export function StylizeEntry() {
  const t = useT();
  const profiles = useInteractionProfiles();
  const spread = useHover('spread');
  const { selected } = useStylizeVersions();

  return (
    <div {...exportPiece('art')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={capStyle}>{t('stylize.entry')}</div>
      <motion.button
        type="button"
        data-testid="stylize-entry"
        onClick={() => pressCommand('window.open', { window: 'stylize' })}
        initial="rest"
        animate="rest"
        whileHover={spread}
        // A full-width row presses as rows do; the hover's variant label also fans the cards.
        variants={{ rest: { scale: 1 }, spread: profiles.row.whileHover ?? {} }}
        whileTap={profiles.row.whileTap}
        transition={profiles.row.transition}
        style={{ ...entryBtn, boxShadow: pickedRing(!!selected) }}
      >
        <FannedCards />
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0, flex: 1 }}>
          <span style={labelStyle}>{t('stylize.entry_btn')}</span>
          <span style={subStyle}>
            {selected
              ? t('stylize.entry_version', { name: t(directionNameKey(selected.direction)), n: selected.no })
              : t('stylize.entry_default')}
          </span>
        </span>
        <span aria-hidden style={chevStyle}><ChevronRightIcon size={16} /></span>
      </motion.button>
    </div>
  );
}

const entryBtn: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left',
  background: skin.inset, border: 'none', borderRadius: radii.lg,
  padding: '10px 12px', cursor: cursors.clickable, width: '100%', boxSizing: 'border-box',
};
const labelStyle: CSSProperties = { ...roleFont('label'), color: skin.ink };
const subStyle: CSSProperties = {
  ...roleFont('caption'), color: skin.muted, maxWidth: '100%',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
};
const chevStyle: CSSProperties = { display: 'flex', color: skin.muted, flex: 'none' };
