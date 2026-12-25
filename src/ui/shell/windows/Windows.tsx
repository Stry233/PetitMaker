import { lazy, useEffect } from 'react';
import { useEditorStore } from '../../../state/store';
import { useOpenCount } from '../../primitives/window/use-open-count';
import { WhatsNewModal } from '../../chrome/modals/whats-new/WhatsNewModal';
import { ImportModal } from '../../chrome/modals/import/ImportModal';
import { LinkImport } from '../../chrome/modals/import/LinkImport';
import { takeArrivingMapCode } from '../../../editor/opening/link-import';
import { DropImportOverlay } from '../../chrome/modals/import/DropImportOverlay';
import { ShareWindow } from '../../chrome/modals/export/ShareWindow';
import { BlueprintShareWindow } from '../../chrome/modals/blueprint-share/BlueprintShareWindow';
import { EditorWindows } from './EditorWindows';
import { StandsFrozen } from '../../primitives/surface/freeze';
import { LazyWindow } from './LazyWindow';
import { memoLoad } from '../../../platform/async/memo-load';
import { KEEPS_SEVERAL_MAPS, ON_OWN_SITE } from '../../../platform/build/edition';
import { loadMapsWindow } from '../../chrome/loaders';
import { StylizeEntry } from '../../chrome/modals/export/stylize/StylizeEntry';
import { prefetchWindowFiles } from '../warm/window-files';
import { useOwnDesignNotes } from './use-own-design-notes';

/** The illustration window, opened from Export; the warm schedule shares the loader. */
export const loadStylizeWindow = memoLoad(() => import('../../chrome/modals/export/stylize/StylizeWindow'));
const StylizeWindow = lazy(() => loadStylizeWindow().then(m => ({ default: m.StylizeWindow })));
/** The Maps window, kept out of an edition that keeps one map. */
const MapsWindow = KEEPS_SEVERAL_MAPS ? lazy(() => loadMapsWindow().then(m => ({ default: m.MapsWindow }))) : null;
const contentCheckAhead = (): void => prefetchWindowFiles('contentCheck');

export function Windows() {
  const stylize = useEditorStore(s => s.modals.stylize);
  const maps = useEditorStore(s => s.modals.maps);
  // The illustration window fetches its files as it first opens rather than with every visit; Save and
  // share fetches the content check's as the check comes near (`ShareWindow`'s `checkAhead`).
  useEffect(() => { if (stylize) prefetchWindowFiles('illustration'); }, [stylize]);
  // Each opening is a fresh window, even one landing while the last close is still leaving.
  const stylizeSession = useOpenCount(stylize);
  const designNotes = useOwnDesignNotes();
  return <>
    <EditorWindows />
    {/* With New map and the repair's question, the windows that stand through a tab's freeze. */}
    <StandsFrozen>
      <ImportModal />
      {/* A link to the app's own site carries a map in its address. */}
      {ON_OWN_SITE && <LinkImport arriving={takeArrivingMapCode} />}
      {MapsWindow && (
        <LazyWindow open={maps} keep>
          <MapsWindow />
        </LazyWindow>
      )}
    </StandsFrozen>
    <DropImportOverlay />
    <WhatsNewModal />
    <ShareWindow artStyle={<StylizeEntry />} checkAhead={contentCheckAhead} designNotes={designNotes} />
    <BlueprintShareWindow />
    <LazyWindow open={stylize} keep>
      <StylizeWindow key={stylizeSession} open={stylize} />
    </LazyWindow>
  </>;
}
