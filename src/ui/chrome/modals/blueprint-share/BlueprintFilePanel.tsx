/*
 * The blueprint share window's File: the blueprints as one file, through `blueprints.export` behind the
 * export notice, with the save file's rows for what it carries, Pretty-print and its size, as the map's
 * File part shows them. Every part is on as it opens, the file Export always wrote.
 */
import { useState, useSyncExternalStore } from 'react';
import { useT } from '../../../../i18n/context';
import type { I18nKey } from '../../../../i18n/keys';
import { runCommand } from '../../../../editor/commands/run';
import {
  blueprintFileSizes, blueprintLibraryVersion, watchBlueprintLibrary, type BlueprintFilePart, type BlueprintScope,
} from '../../../../editor/editing/blueprint';
import { ActionButton } from '../../../primitives/ActionButton';
import { WindowBody, WindowFooter } from '../../../primitives/Window';
import { useVersioned } from '../../../primitives/use-versioned';
import { skin } from '../../../design/window-skin';
import { useExportNotice } from '../export/review/ExportNotice';
import { PrettyAndTotal, SectionRow } from '../export/json/JsonParts';

/** The command arguments that name `which`: blueprints given whole by the ids the library holds them under. */
const scopeArgs = (which: BlueprintScope): Record<string, string> =>
  ('folder' in which ? { folder: which.folder } : { ids: ('given' in which ? which.given.map((r) => r.id) : which).join(',') });

/** Each part's row: its name, what it carries, and what it says where these blueprints have none. */
const PARTS: readonly { key: BlueprintFilePart; name: I18nKey; desc: I18nKey; none: I18nKey }[] = [
  { key: 'authors', name: 'blueprint.file_authors', desc: 'blueprint.file_authors_desc', none: 'blueprint.file_authors_none' },
  { key: 'folders', name: 'blueprint.file_folders', desc: 'blueprint.file_folders_desc', none: 'blueprint.file_folders_none' },
  { key: 'pictures', name: 'blueprint.file_pictures', desc: 'blueprint.file_pictures_desc', none: 'blueprint.file_pictures_none' },
];

type Chosen = Record<BlueprintFilePart | 'pretty', boolean>;
const WHOLE: Chosen = { authors: true, folders: true, pictures: true, pretty: false };

export function BlueprintFilePanel({ open, which, onDone }: { open: boolean; which: BlueprintScope; onDone: () => void }) {
  const t = useT();
  const [chosen, setChosen] = useState<Chosen>(WHOLE);
  const version = useSyncExternalStore(watchBlueprintLibrary, blueprintLibraryVersion);
  const key = JSON.stringify(which);
  // Measured once per opening and library change, never per switch.
  const sizes = useVersioned(() => (open ? blueprintFileSizes(which) : null), [open, key, version]);
  const notice = useExportNotice(open, JSON.stringify([key, chosen]), null, 'json');
  const [busy, setBusy] = useState(false);
  const carried = (part: BlueprintFilePart) => chosen[part] && (sizes?.holds[part] ?? true);
  const shown = sizes ? (chosen.pretty ? sizes.pretty : sizes.compact) : null;
  const total = shown ? shown.core + PARTS.reduce((sum, { key: part }) => sum + (carried(part) ? shown[part] : 0), 0) : null;
  const press = () => {
    setBusy(true);
    const args = { ...scopeArgs(which), authors: carried('authors'), folders: carried('folders'), pictures: carried('pictures'), pretty: chosen.pretty };
    void runCommand('blueprints.export', args, { toggleMenu: () => {}, exportNotice: () => notice.request() }).then((outcome) => {
      setBusy(false);
      if (outcome.ok) onDone();
    });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice.notice}
      <WindowBody contentStyle={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <SectionRow name={t('blueprint.file_core')} desc={t('blueprint.file_core_desc')} checked disabled onToggle={() => {}} bytes={shown?.core} />
        {PARTS.map(({ key: part, name, desc, none }) => {
          const holds = sizes?.holds[part] ?? true;
          return (
            <SectionRow key={part} name={t(name)} desc={t(desc)} hint={t(none)} checked={carried(part)} disabled={!holds}
              onToggle={() => setChosen((was) => ({ ...was, [part]: !was[part] }))} bytes={holds ? shown?.[part] : undefined} />
          );
        })}
      </WindowBody>
      <WindowFooter style={{ marginTop: 16, paddingTop: 12, borderTop: `1.5px solid ${skin.line}`, rowGap: 12, flex: 'none' }}
        lead={<PrettyAndTotal pretty={chosen.pretty} onToggle={() => setChosen((was) => ({ ...was, pretty: !was.pretty }))} total={total} />}
        cancel={<ActionButton appearance="secondary" onClick={onDone}>{t('export.btn_cancel')}</ActionButton>}
        primary={<ActionButton appearance="primary" busy={busy} onClick={press}>{t('export.json_btn_export')}</ActionButton>} />
    </div>
  );
}
