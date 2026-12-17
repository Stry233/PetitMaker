/*
 * What Save and share opens: the save file, the share picture and the build checklist in one window, the
 * first two being `ExportJsonPanel` and `ExportPanel`. The `share` modal opens at the store's `shareTarget`
 * (set by `openShare`), or at the first section. A section mounts
 * when first reached and stays mounted, its `open` being the window's, so nothing typed is lost and no
 * section's capture runs before it is asked for.
 */
import type { GridState } from '../../../../core/model/types';
import { tourTargetAttr } from '../../tour/steps';
import { useWindow } from '../use-window';
import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useT } from '../../../../i18n/context';
import { useEditorStore, type ShareSection } from '../../../../state/store';
import { SHARE_SECTIONS } from '../../../../state/slices/shell';
import { BuildChecklist } from './BuildChecklist';
import { ExportJsonPanel } from './ExportJsonModal';
import { ExportPanel } from './ExportModal';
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
/** `checkAhead` fetches the content check's files ahead of its first run: called as the picture first
 *  shows, which checks the map at once, and as a save first runs the check. */
export function ShareWindow({ open: posedOpen, section: posedSection, subject, artStyle, checkAhead }: {
  open?: boolean; section?: ShareSection; subject?: GridState; artStyle?: ReactNode; checkAhead?: () => void;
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

  // Folded while its range is framed on the map: mounted with every choice, out of sight and out of the way.
  const folded = useEditorStore((s) => s.shareFolded) && posedOpen === undefined;
  const { onEntered, hasSettled } = useModalEntered(open, section);
  const picture = open && section === 'friend';
  useEffect(() => { if (picture) checkAhead?.(); }, [picture, checkAhead]);

  return (
    <ModalShell helpTarget={{ page: section === 'keep' ? 'json' : section === 'stats' ? 'checklist' : 'share' }}
      open={open}
      onClose={close}
      onEntered={onEntered}
      motionSize={SIZE[section]}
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
          <WindowSection><ExportJsonPanel open={open} onDone={close} {...(checkAhead ? { onCheck: checkAhead } : {})} /></WindowSection>
        </div>
      )}
      {visited.includes('friend') && (
        <div style={slot(section === 'friend')}>
          <WindowSection><ExportPanel open={open} entered={hasSettled('friend')} onDone={close} artStyle={artStyle} excelTerrain /></WindowSection>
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
