import { lazy, useEffect } from 'react';
import { useEditorStore } from '../../../state/store';
import { useOpenCount } from '../../primitives/window/use-open-count';
import { WhatsNewModal } from '../../chrome/modals/whats-new/WhatsNewModal';
import { ImportModal } from '../../chrome/modals/import/ImportModal';
import { DropImportOverlay } from '../../chrome/modals/import/DropImportOverlay';
import { ShareWindow } from '../../chrome/modals/export/ShareWindow';
import { BlueprintShareWindow } from '../../chrome/modals/blueprint-share/BlueprintShareWindow';
import { EditorWindows } from './EditorWindows';
import { LazyWindow } from './LazyWindow';
import { memoLoad } from '../../../platform/async/memo-load';
import { StylizeEntry } from '../../chrome/modals/export/stylize/StylizeEntry';
import { prefetchWindowFiles } from '../warm/window-files';

/** The illustration window, opened from Export; the warm schedule shares the loader. */
export const loadStylizeWindow = memoLoad(() => import('../../chrome/modals/export/stylize/StylizeWindow'));
const StylizeWindow = lazy(() => loadStylizeWindow().then(m => ({ default: m.StylizeWindow })));
const contentCheckAhead = (): void => prefetchWindowFiles('contentCheck');

export function Windows() {
  const stylize = useEditorStore(s => s.modals.stylize);
  // The illustration window fetches its files as it first opens rather than with every visit; Save and
  // share fetches the content check's as the check comes near (`ShareWindow`'s `checkAhead`).
  useEffect(() => { if (stylize) prefetchWindowFiles('illustration'); }, [stylize]);
  // Each opening is a fresh window, even one landing while the last close is still leaving.
  const stylizeSession = useOpenCount(stylize);
  return <>
    <EditorWindows />
    <ImportModal />
    <DropImportOverlay />
    <WhatsNewModal />
    <ShareWindow artStyle={<StylizeEntry />} checkAhead={contentCheckAhead} />
    <BlueprintShareWindow />
    <LazyWindow open={stylize} keep>
      <StylizeWindow key={stylizeSession} open={stylize} />
    </LazyWindow>
  </>;
}
