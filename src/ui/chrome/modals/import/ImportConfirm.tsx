import { windowFooterPrimary, windowFooterGhost, skin, windowTitle } from '../../../design/window-skin';
import { WindowBody, windowColumn } from '../../../primitives/window/Window';
/**
 * The look before the leap: a decoded map's picture, title and description, and the word that
 * installs it. Every import path shows this one card, whether the file came through the Import
 * window or was dropped on the page, so a map is never replaced on a drop alone.
 */
import { ActionButton } from '../../../primitives/controls/ActionButton';
import type { CSSProperties } from 'react';
import { useT } from '../../../../i18n/context';
import type { ImportPreview } from '../../../../io/import/file';
import { PlanetPreview } from '../planet/PlanetPreview';
import { radii } from '../../../design/styles';
import { DANGER_SURFACE, ERROR, ON_DARK } from '../../../design/tokens';
import { roleFont } from '../../../design/text-weight';
import { InfoLine } from '../../../primitives/marks/InfoLine';

/** The picture's height, in css px; the card is 520 wide. */
const PICTURE_HEIGHT = 300;

const confirmPanel: CSSProperties = {
  background: DANGER_SURFACE,
  borderRadius: radii.lg,
  padding: '12px 16px',
  ...roleFont('body'),
  color: skin.ink,
};

/** Where the browser keeps the map on screen, the line that says so stands where the replacement's warning would. */
const keptLine: CSSProperties = { ...roleFont('body'), color: skin.plateInk };

const dangerReplaceButton: CSSProperties = {
  ...windowFooterPrimary,
  background: ERROR,
  color: ON_DARK,
};

/** The decoded map's stage: it pans and zooms like every planet picture, sharp at any zoom. */
const pictureStage: CSSProperties = { position: 'relative', display: 'flex', height: PICTURE_HEIGHT };

/** What importing does to a map on screen that holds content: the browser keeps it beside the new
 *  one, the import replaces it, or the browser refused its newest save and the import loses what
 *  was done since; null for a map that holds none. */
type ImportLeaves = 'kept' | 'replaced' | 'unsaved' | null;

export function ImportConfirm({ preview, name, leaves, busy, onConfirm, onCancel }: {
  preview: ImportPreview;
  /** The file's own name, shown under the words for a map without a title: it names the file, and is never taken for the map's title. */
  name: string;
  leaves: ImportLeaves;
  /** The install is running: the buttons stay put but take no second press. */
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const title = preview.notes?.title;
  const replacing = leaves === 'replaced' || leaves === 'unsaved';
  return (
    <div data-testid="import-confirm" style={{ ...windowColumn, gap: 12 }}>
      {/* The confirmation stands in for the window's whole body, so its title is the window's heading. */}
      <h2 style={{ ...windowTitle, flex: 'none', margin: 0 }}>{t('import.confirm_title')}</h2>
      <WindowBody contentStyle={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div data-testid="import-picture" style={pictureStage}>
          <PlanetPreview template={preview.state.template} state={preview.state} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div data-testid="import-title" style={{ ...roleFont('lead'), color: skin.ink, overflowWrap: 'anywhere' }}>{title ?? t('maps.untitled')}</div>
          {!title && name && <div data-testid="import-file-name" style={{ ...roleFont('caption'), color: skin.muted, overflowWrap: 'anywhere' }}>{name}</div>}
          {preview.notes?.description && (
            <div style={{ ...roleFont('body'), color: skin.plateInk, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{preview.notes.description}</div>
          )}
        </div>
        {/* The notes are someone else's words, unchecked yet: the line says only that the map brings them. */}
        {preview.state.designNotes && <div data-testid="import-design-notes" style={keptLine}><InfoLine>{t('import.confirm_design_notes')}</InfoLine></div>}
        {replacing && <div role="alert" style={confirmPanel}>{t(leaves === 'unsaved' ? 'import.confirm_unsaved' : 'import.confirm_replace')}</div>}
        {leaves === 'kept' && <div data-testid="import-keeps" style={keptLine}><InfoLine>{t('import.confirm_keeps')}</InfoLine></div>}
      </WindowBody>
      <div style={{ display: 'flex', gap: 10, marginTop: 4, flex: 'none' }}>
        <ActionButton style={windowFooterGhost} onClick={onCancel}>
          {t('import.drop_cancel')}
        </ActionButton>
        <ActionButton style={replacing ? dangerReplaceButton : windowFooterPrimary} aria-busy={busy || undefined} onClick={() => { if (!busy) onConfirm(); }}>
          {t(replacing ? 'import.drop_replace' : 'import.confirm_import')}
        </ActionButton>
      </div>
    </div>
  );
}
