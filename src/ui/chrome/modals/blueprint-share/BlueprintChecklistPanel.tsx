/*
 * The blueprint share window's Checklist: one group of the build checklist's cards per blueprint, in
 * image order, and one Copy as text for them all.
 */
import { useSyncExternalStore, type CSSProperties } from 'react';
import { useLocale, useT } from '../../../../i18n/context';
import { costWriting } from '../../../../i18n/terms/cost-writing';
import { blueprintChecklists, type BlueprintScope } from '../../../../editor/export/blueprint-image-export';
import { blueprintLibraryVersion, watchBlueprintLibrary } from '../../../../editor/editing/blueprint';
import { buildChecklistText } from '../../../../i18n/terms/checklist-text';
import { useEditorStore } from '../../../../state/store';
import { WindowBody } from '../../../primitives/window/Window';
import { useVersioned } from '../../../primitives/render/use-versioned';
import { roleFont } from '../../../design/text-weight';
import { skin } from '../../../design/window-skin';
import { ChecklistCost, ChecklistSections, CopyChecklistButton } from '../export/BuildChecklist';

const groupHead: CSSProperties = { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 };
const groupName: CSSProperties = { ...roleFont('head'), color: skin.ink, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export function BlueprintChecklistPanel({ which }: { which: BlueprintScope }) {
  const t = useT();
  const locale = useLocale();
  // The counts stand on the open map's planet, and are read again as it or the library changes.
  const template = useEditorStore((s) => s.gridState?.template);
  const version = useSyncExternalStore(watchBlueprintLibrary, blueprintLibraryVersion);
  const groups = useVersioned(() => blueprintChecklists(which), [JSON.stringify(which), template, version]);
  const text = () => groups.map(({ name, list }) => buildChecklistText(list, locale, t, name, costWriting(locale))).join('\n\n');
  return (
    <WindowBody>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, paddingBottom: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <CopyChecklistButton text={text} />
        </div>
        {groups.map(({ id, name, list }) => (
          <section key={id} aria-label={name} data-testid="blueprint-checklist" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={groupHead}>
              <span title={name} style={groupName}>{name}</span>
            </div>
            <ChecklistCost list={list} />
            <ChecklistSections list={list} />
          </section>
        ))}
      </div>
    </WindowBody>
  );
}
