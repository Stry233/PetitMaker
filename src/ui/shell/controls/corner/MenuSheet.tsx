/*
 * What the menu button opens: the windows, and the app commands this page can run, as one menu card
 * hung from the button at the frame's own zoom. Opening a window row is the `window.open` command, so
 * every caller opens the same window; a command row presses its command within the click, which the
 * browser's install dialog needs.
 */
import type { RefObject } from 'react';
import { useT } from '../../../../i18n/context';
import type { ModalId } from '../../../../state/store';
import { PLANET_ENTRY } from '../../../../state/slices/shell';
import type { FramePose } from '../../../../state/session/frame-pose';
import { sessionOffers, sessionOpens } from '../../../../state/session/session-offer';
import { useFramePose } from '../../../session/readings/use-frame-pose';
import { useOfferedCommands } from '../../../session/readings/use-offered-commands';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import type { HelpPageId } from '../../../../editor/help/page-schema';
import { FloatMenu, type FloatMenuItem } from '../../../primitives/surface/FloatMenu';
import type { I18nKey } from '../../../../i18n/keys';
import { forEdition } from '../../../../platform/build/edition';
import { useRunCommand } from '../../use-shell-commands';

/** Where the Help Center teaches a row: a page, and a section on it. */
type RowHelp = { page: HelpPageId; anchor?: string };

/** A row: the window it opens, or the command it presses, labelled by the command's own label.
 *  `help` is where a taught row points, and `rule` draws the separator above it. */
type MenuRow = ({ modal: ModalId; labelKey: I18nKey } | { command: string }) & { help?: RowHelp; rule?: boolean };

const ROWS: readonly MenuRow[] = forEdition<MenuRow>([
  { modal: PLANET_ENTRY, labelKey: 'modal.new_title', help: PLANET_ENTRY === 'maps' ? { page: 'save', anchor: 'save-maps' } : { page: 'planet' } },
  // The Import window reads map pictures in every build that has it.
  { modal: 'import', labelKey: 'import.title', help: { page: 'save' }, needs: 'pictureImport' },
  { modal: 'settings', labelKey: 'modal.settings_title', help: { page: 'settings' }, rule: true },
  { modal: 'help', labelKey: 'modal.help_title' },
  { command: 'app.install', help: { page: 'settings', anchor: 'settings-immersive' } },
  { modal: 'about', labelKey: 'modal.about_title' },
]);

const ROW_COMMANDS: readonly string[] = ROWS.flatMap((row) => ('command' in row ? [row.command] : []));

/** A row as the menu draws it: its id, its label and the press it makes. */
interface ShownRow { id: string; labelKey: I18nKey; rule?: boolean; help?: RowHelp; press: [id: string, args?: Readonly<Record<string, unknown>>] }

/** The rows the menu offers in `pose`: the windows a session opens and the commands it runs
 *  (`state/session/session-offer.ts`), a command only where this page can run it (`offered`). */
function menuRows(pose: FramePose, offered: ReadonlyMap<string, { labelKey: I18nKey }>): ShownRow[] {
  return ROWS.flatMap((row): ShownRow[] => {
    if ('modal' in row) {
      return sessionOpens(pose, row.modal)
        ? [{ id: row.modal, labelKey: row.labelKey, rule: row.rule, help: row.help, press: ['window.open', { window: row.modal }] }]
        : [];
    }
    const control = offered.get(row.command);
    return control && sessionOffers(pose, row.command)
      ? [{ id: row.command, labelKey: control.labelKey, rule: row.rule, help: row.help, press: [row.command] }]
      : [];
  });
}

/** The card's least width, so a short language still reads as a sheet rather than a tag. */
const SHEET_MIN_W = 176;
/** Air between the menu button's ink and the card. */
const SHEET_GAP = 14;

export function MenuSheet({ open, onDismiss, trigger }: {
  open: boolean;
  onDismiss: () => void;
  /** The menu button the card hangs from. */
  trigger: RefObject<HTMLElement>;
}) {
  const t = useT();
  const run = useRunCommand();
  const rows = menuRows(useFramePose(), useOfferedCommands(ROW_COMMANDS));
  const items: FloatMenuItem[] = rows.map((row, i) => ({
    id: row.id,
    label: t(row.labelKey),
    separated: !!row.rule && i > 0,
    ...(row.help ? { attrs: helpTargetAttr(row.help.page, row.help.anchor) as Record<string, string> } : {}),
  }));
  return (
    <FloatMenu
      row={null}
      items={items}
      open={open}
      onOpen={() => {}}
      onClose={onDismiss}
      onPick={(id) => {
        const row = rows.find((shown) => shown.id === id);
        if (row) run(...row.press);
      }}
      aria-label={t('a11y.open_menu')}
      trigger={{ ref: trigger, align: 'end', gap: SHEET_GAP, minWidth: SHEET_MIN_W, onMap: true }}
    />
  );
}
