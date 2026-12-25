/*
 * What Save and share opens: the save file, the share picture and the build checklist in one window, the
 * first two being `ExportJsonPanel` and `ExportPanel`. The `share` modal opens at the store's `shareTarget`
 * (set by `openShare`), or at the first section. A section mounts
 * when first reached and stays mounted, its `open` being the window's, so nothing typed is lost and no
 * section's capture runs before it is asked for.
 */
import type { GridState } from '../../../../core/model/types';
import type { DesignNotes } from '../../../../core/model/design-notes';
import { tourTargetAttr } from '../../tour/steps';
import { useWindow } from '../use-window';
import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useT } from '../../../../i18n/context';
import { useEditorStore, type ShareSection } from '../../../../state/store';
import { SHARE_SECTIONS } from '../../../../state/slices/shell';
import { placeDeliveries, placeSecondLink } from '../../../../editor/export/delivery/place-delivery';
import { stopLinkMapChecks } from '../../../../editor/export/delivery/link-map-check';
import { BuildChecklist } from './BuildChecklist';
import { ExportJsonPanel } from './ExportJsonModal';
import { ExportPanel } from './ExportModal';
import { settleMapTitle } from './use-attribution';
import { ModalShell, useModalEntered } from '../../../primitives/window/ModalShell';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { useTouchMode } from '../../../design/input-mode';
import { WindowBody, WindowHeader, WindowSection, useShortWindow, windowFrame } from '../../../primitives/window/Window';
import type { I18nKey } from '../../../../i18n/keys';

export type { ShareSection };
type Section = ShareSection;

/** Each section's tab name, which the blueprint share window's matching tabs also wear. */
export const SHARE_TAB_LABEL: Record<Section, I18nKey> = {
  keep: 'share.tab_keep',
  friend: 'share.tab_friend',
  stats: 'share.tab_stats',
};

/** The window's own head, title over the three purpose tabs: the live window turns its pages with
 *  it, and a Help figure poses the same head over the same panels. */
function ShareWindowHead({ section, onPick, onClose }: { section: ShareSection; onPick: (s: ShareSection) => void; onClose: () => void }) {
  const t = useT();
  const touch = useTouchMode();
  // A short card, a phone held sideways, draws the head's rows tighter.
  const short = useShortWindow();
  return (
    <>
      <WindowHeader title={t('share.title')} reserve close={{ label: t('hint.close'), onPress: onClose }} style={{ marginBottom: short ? 6 : 12, flex: '0 0 auto' }} />
      <div {...tourTargetAttr('share-tabs')} style={{ marginBottom: short ? 8 : 14, flex: '0 0 auto' }}>
        <SegmentedControl<ShareSection>
          idPrefix="share-section"
          // A finger's window draws above the chrome zoom, which leaves a phone's tabs too narrow for a whole label.
          wrapLabels={touch}
          value={section}
          options={SHARE_SECTIONS}
          render={(s) => t(SHARE_TAB_LABEL[s])}
          onChange={onPick}
        />
      </div>
    </>
  );
}

/** Each section's own card size. The share picture needs its preview column; the other two are
 *  reading width. The card morphs between them, the same motion the About window's drill-in uses. */
const SIZE: Record<Section, { width: number; height: number }> = {
  keep: { width: 560, height: 700 },
  friend: { width: 980, height: 848 },
  stats: { width: 620, height: 760 },
};

/** Keep working where no file can be saved: a sentence, the rows a link carries a choice of and one button, so the card takes their height. */
const KEEP_HELD_SIZE = { width: 560, height: 'auto' } as const;

const FOLDED = { visibility: 'hidden', pointerEvents: 'none' } as const;

/** A section's slot. Hidden rather than unmounted, since unmounting is what would cost its state. */
function slot(showing: boolean): CSSProperties {
  return showing
    ? { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }
    : { display: 'none' };
}

/** `open` and `section` picture the window for a Help figure in place of the store's flag and target. */
/** `subject` is the map a Help figure shows the checklist of, where the visitor's own map holds nothing to list. */
/** `artStyle` is the picture controls' Art style group, which the edition's own surface hands down. */
/** `checkAhead` fetches the content check's files ahead of its first run: called as the picture or Keep
 *  working first shows, each of which checks the map at once, and as a save first runs the check. */
/** `designNotes` is what the edition's assistant makes of the map for the For a friend row: the
 *  sharer's own notes, null where the map has none to carry; an edition without the assistant hands
 *  none and has no such row. */
export function ShareWindow({ open: posedOpen, section: posedSection, subject, artStyle, checkAhead, designNotes }: {
  open?: boolean; section?: ShareSection; subject?: GridState; artStyle?: ReactNode; checkAhead?: () => void; designNotes?: DesignNotes | null;
} = {}) {
  const t = useT();
  const { open, close } = useWindow('share', { open: posedOpen });
  const target = useEditorStore((s) => s.shareTarget);
  const setShareTarget = useEditorStore((s) => s.setShareTarget);
  const [section, setSection] = useState<Section>('keep');
  const [visited, setVisited] = useState<readonly Section[]>([]);

  // Chosen during the render that opens, so the card takes the section's size at its first frame.
  const [openEdge, setOpenEdge] = useState(false);
  if (open !== openEdge) {
    setOpenEdge(open);
    if (open) {
      const first: Section = posedSection ?? target ?? 'keep';
      setSection(first);
      setVisited([first]);
    }
  }
  useEffect(() => { if (open && target) setShareTarget(null); }, [open, target, setShareTarget]);

  const show = useCallback((next: Section) => {
    setSection(next);
    setVisited((seen) => (seen.includes(next) ? seen : [...seen, next]));
  }, []);

  // Where no download reaches the player, the picture and the map leave the ways that work there.
  const place = placeDeliveries();
  const deliveries = place?.pictures.map(({ id, labelKey, tapKey, doneKey, volatile, send }) => ({
    id, label: t(labelKey), tapLabel: t(tapKey), doneKey, volatile, available: true, send,
  }));
  const link = place?.link ? { label: t(place.link.labelKey), share: place.link.share, inPress: place.link.inPress } : undefined;
  // Where a download is started and the page cannot tell that it arrives, the link stands beside the export.
  const second = placeSecondLink();
  const secondLink = second ? { label: t(second.labelKey), share: second.share, inPress: second.inPress } : undefined;

  // Folded while its range is framed on the map: mounted with every choice, out of sight and out of the way.
  const folded = useEditorStore((s) => s.shareFolded) && posedOpen === undefined;
  const { onEntered, hasSettled } = useModalEntered(open, section);
  const picture = open && section === 'friend';
  // Keep working checks the map as it settles too, so the check's files come as the picture's do.
  const keep = open && section === 'keep';
  useEffect(() => { if (picture || keep) checkAhead?.(); }, [picture, keep, checkAhead]);
  // A link press's map check ends with the window, so no link lands after it closed.
  useEffect(() => (open ? () => stopLinkMapChecks() : undefined), [open]);
  // The title written in the window is settled among the stored maps as the window closes.
  useEffect(() => (open ? settleMapTitle : undefined), [open]);

  return (
    <ModalShell helpTarget={{ page: section === 'keep' ? 'json' : section === 'stats' ? 'checklist' : 'share' }}
      open={open}
      onClose={close}
      onEntered={onEntered}
      motionSize={section === 'keep' && place ? KEEP_HELD_SIZE : SIZE[section]}
      size="panel"
      cardStyle={{ ...windowFrame, position: 'relative', overflow: 'hidden' }}
      ariaLabel={t('share.title')}
      passive={folded}
      lockOverlay={!folded}
      {...(folded ? { backdropStyle: FOLDED } : {})}
    >
      <ShareWindowHead section={section} onPick={show} onClose={close} />

      {visited.includes('keep') && (
        <div style={slot(section === 'keep')}>
          <WindowSection><ExportJsonPanel open={open} entered={hasSettled('keep')} onDone={close} {...(checkAhead ? { onCheck: checkAhead } : {})} /></WindowSection>
        </div>
      )}
      {visited.includes('friend') && (
        <div style={slot(section === 'friend')}>
          <WindowSection>
            <ExportPanel open={open} entered={hasSettled('friend')} onDone={close} artStyle={artStyle} excelTerrain
              {...(deliveries ? { deliveries } : {})} {...(link ? { link } : {})} {...(secondLink ? { secondLink } : {})}
              {...(designNotes !== undefined ? { designNotes } : {})} />
          </WindowSection>
        </div>
      )}
      {visited.includes('stats') && (
        <div style={slot(section === 'stats')}>
          <WindowSection><WindowBody><BuildChecklist {...(subject ? { subject } : {})} /></WindowBody></WindowSection>
        </div>
      )}
    </ModalShell>
  );
}
