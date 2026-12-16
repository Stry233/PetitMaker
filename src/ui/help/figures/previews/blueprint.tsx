/*
 * The Blueprint library's figures: its explorer cut from the pictured shell in Blueprint mode,
 * holding the reader's own library, the menus a blueprint and a folder open, and the share window
 * the head's Share opens.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useT } from '../../../../i18n/context';
import { EXAMPLES_FOLDER } from '../../../../io/blueprint/facts';
import { HELP_SHARE_EXAMPLES, shippedExamples } from '../../../../editor/editing/blueprint';
import type { BlueprintScope } from '../../../../editor/export/blueprint-image-export';
import { DEFAULT_BLUEPRINT_IMAGE_OPTIONS } from '../../../../io/export/facts';
import { FloatMenu } from '../../../primitives/surface/FloatMenu';
import { BlueprintShareWindow } from '../../../chrome/modals/blueprint-share/BlueprintShareWindow';
import { blueprintMenuItems, folderMenuItems } from '../../../shell/bars/blueprint/blueprint-asks';
import { FrameCut } from './frame-overview';
import { PicturedWindow, PreviewFrame } from './PreviewFrame';

const noop = () => {};

const CARDS = '[data-testid="blueprint-explorer-cards"] > *';
/** The folders down the explorer's side and the cards beside them, down to the last card. */
const EXPLORER = ['[data-testid="blueprint-explorer"] > div:first-child button', CARDS];
/** The details list's head and rows, its columns in view. */
const LIST = ['[data-blueprint-view] > :first-child', CARDS];
const GRID = { view: 'grid' } as const;
const LIST_VIEW = { view: 'list' } as const;

/** The strip unfolded into the explorer, in its grid. */
export function BlueprintExplorerPreview() {
  return <FrameCut corner="bar" mode="blueprint" blueprintExplorer={GRID} targets={EXPLORER} />;
}

/** The explorer in its details list. */
export function BlueprintListPreview() {
  return <FrameCut corner="bar" mode="blueprint" blueprintExplorer={LIST_VIEW} targets={LIST} />;
}

/** The explorer's head from New folder to the fold button, Share ringed. */
const HEAD = ['[data-testid="shell-blueprint-new-folder"]', '[data-testid="shell-blueprint-fold"]'];
const SHARE = ['[data-testid="shell-blueprint-share"]'];

export function BlueprintSharePreview() {
  return <FrameCut corner="bar" mode="blueprint" blueprintExplorer={GRID} targets={HEAD} highlight={SHARE} />;
}

/** The share window at Image on six of the app's own examples, read from the app's example file so the
 *  picture is the same whatever the reader's library holds, at the image choices' defaults, so it
 *  composes one image headed as the Examples folder. */
const IMAGE_CARD = { width: 980, height: 848 };

export function BlueprintShareWindowPreview() {
  const [subject, setSubject] = useState<{ which: BlueprintScope } | null>(null);
  useEffect(() => {
    let live = true;
    void shippedExamples(HELP_SHARE_EXAMPLES).then((given) => { if (live) setSubject({ which: { given } }); });
    return () => { live = false; };
  }, []);
  return (
    <PicturedWindow width={IMAGE_CARD.width} height={IMAGE_CARD.height} below={28}>
      {subject && <BlueprintShareWindow open section="image" subject={subject} imageOptions={DEFAULT_BLUEPRINT_IMAGE_OPTIONS} />}
    </PicturedWindow>
  );
}

/** A blueprint's menu beside the Examples folder's, each offering what the live one offers. */
export function BlueprintMenusPreview() {
  const t = useT();
  // Pictured, a menu stands in the figure's flow rather than hanging from its trigger.
  const anchor = useRef<HTMLElement>(null) as RefObject<HTMLElement>;
  return (
    <PreviewFrame height={240} fit width="max-content">
      <div style={{ display: 'flex', gap: 34, alignItems: 'flex-start' }}>
        <FloatMenu row={null} trigger={{ ref: anchor, align: 'start', onMap: true }} open onOpen={noop} onClose={noop}
          items={blueprintMenuItems(t, 1)} />
        <FloatMenu row={null} trigger={{ ref: anchor, align: 'start', onMap: true }} open onOpen={noop} onClose={noop}
          items={folderMenuItems(t, EXAMPLES_FOLDER)} />
      </div>
    </PreviewFrame>
  );
}
