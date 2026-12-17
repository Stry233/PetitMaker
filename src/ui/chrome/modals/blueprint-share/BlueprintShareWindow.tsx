/*
 * Blueprint's share window, opened by `blueprints.share` on what the store's `blueprintShare` names:
 * the file, the share images and the checklist, in the save-and-share window's frame and segment
 * row. Each section mounts when first reached and stays mounted, as that window's do.
 */
import { useCallback, useState, type CSSProperties } from 'react';
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { BLUEPRINT_SHARE_SECTIONS, type BlueprintShareSection, type ShareSection } from '../../../../state/slices/shell';
import type { BlueprintScope } from '../../../../editor/export/blueprint-image-export';
import type { BlueprintImageOptions } from '../../../../io/export/types';
import { SUPPORTS_DOWNLOADS, SUPPORTS_JSON_FILES } from '../../../../platform/build/edition';
import { ModalShell, useModalEntered } from '../../../primitives/window/ModalShell';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { useTouchMode } from '../../../design/input-mode';
import { WindowHeader, WindowSection, useShortWindow, windowFrame } from '../../../primitives/window/Window';
import { useWindow } from '../use-window';
import { SHARE_TAB_LABEL } from '../export/ShareWindow';
import { BlueprintFilePanel } from './BlueprintFilePanel';
import { BlueprintImagePanel } from './BlueprintImagePanel';
import { BlueprintChecklistPanel } from './BlueprintChecklistPanel';

type Section = BlueprintShareSection;

/** The save-and-share window's section each section stands for, whose tab name it wears. */
const AS_SHARE: Record<Section, ShareSection> = { file: 'keep', image: 'friend', list: 'stats' };

/** The sections this edition offers: the file where it writes files, the images where it downloads them. */
const OFFERED: readonly Section[] = BLUEPRINT_SHARE_SECTIONS.filter((s) => (s === 'file' ? SUPPORTS_JSON_FILES : s === 'image' ? SUPPORTS_DOWNLOADS : true));

/** Each section's card size, as the save-and-share window sizes its own: the images need their preview column. */
const SIZE: Record<Section, { width: number; height: number }> = {
  file: { width: 560, height: 560 },
  image: { width: 980, height: 848 },
  list: { width: 620, height: 760 },
};

/** A section's slot. Hidden rather than unmounted, since unmounting is what would cost its state. */
function slot(showing: boolean): CSSProperties {
  return showing ? { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 } : { display: 'none' };
}

/** What the window shares: the store's target, or what a picture of it poses. */
type Shared = { which: BlueprintScope };

/** `open` pictures the window for a Help figure or a test in place of the store's flag, at `section`
 *  on `subject` in place of the section it opens at and the store's `blueprintShare`, the images
 *  composed with `imageOptions` in place of the remembered choices. */
export function BlueprintShareWindow({ open: posedOpen, section: posedSection, subject, imageOptions }: {
  open?: boolean; section?: Section; subject?: Shared; imageOptions?: BlueprintImageOptions;
} = {}) {
  const t = useT();
  const touch = useTouchMode();
  const short = useShortWindow();
  const { open, close } = useWindow('blueprintShare', { open: posedOpen });
  const live = useEditorStore((s) => s.blueprintShare);
  const target = subject ?? live;
  const [section, setSection] = useState<Section>(OFFERED[0] ?? 'list');
  const [visited, setVisited] = useState<readonly Section[]>([]);
  const [shown, setShown] = useState<Shared | null>(null);

  // Chosen during the render that opens, so the card takes the section's size at its first frame.
  const [openEdge, setOpenEdge] = useState(false);
  if (open !== openEdge) {
    setOpenEdge(open);
    if (open) {
      const first = posedSection && OFFERED.includes(posedSection) ? posedSection : OFFERED[0] ?? 'list';
      setSection(first);
      setVisited([first]);
      setShown(target);
    }
  }
  const show = useCallback((next: Section) => {
    setSection(next);
    setVisited((seen) => (seen.includes(next) ? seen : [...seen, next]));
  }, []);
  const { onEntered, hasSettled } = useModalEntered(open, section);
  // The save-and-share window's title whatever it shares: the Share that opened it names what.
  const title = t('share.title');

  return (
    <ModalShell helpTarget={{ page: 'blueprint-files' }} open={open && shown !== null} onClose={close} onEntered={onEntered}
      motionSize={SIZE[section]} size="panel" cardStyle={{ ...windowFrame, position: 'relative', overflow: 'hidden' }} ariaLabel={title}>
      <WindowHeader title={title} reserve close={{ label: t('hint.close'), onPress: close }} style={{ marginBottom: short ? 6 : 12, flex: '0 0 auto' }} />
      {OFFERED.length > 1 && (
        <div style={{ marginBottom: short ? 8 : 14, flex: '0 0 auto' }}>
          <SegmentedControl<Section> idPrefix="blueprint-share-section" wrapLabels={touch} value={section} options={OFFERED} render={(s) => t(SHARE_TAB_LABEL[AS_SHARE[s]])} onChange={show} />
        </div>
      )}
      {shown && visited.includes('file') && (
        <div style={slot(section === 'file')}><WindowSection><BlueprintFilePanel open={open} which={shown.which} onDone={close} /></WindowSection></div>
      )}
      {shown && visited.includes('image') && (
        <div style={slot(section === 'image')}>
          <WindowSection><BlueprintImagePanel open={open} entered={hasSettled('image')} which={shown.which} posed={imageOptions} onDone={close} /></WindowSection>
        </div>
      )}
      {shown && visited.includes('list') && (
        <div style={slot(section === 'list')}><WindowSection><BlueprintChecklistPanel which={shown.which} /></WindowSection></div>
      )}
    </ModalShell>
  );
}
