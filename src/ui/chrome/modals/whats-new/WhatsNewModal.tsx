/** The release notes a returning browser has not read, shown once per version as it arrives. The title
 *  names the window alone so it holds one line in every locale; the version stands centred under it, at the notes' top. */
import { useWindow } from '../use-window';
import { useMemo, type CSSProperties } from 'react';
import { useLocale, useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { parseLegalMarkdown } from '../../../../legal/markdown';
import { LegalMarkdown } from '../../../primitives/LegalMarkdown';
import { APP_VERSION } from '../../../../platform/build/build-info';
import { font } from '../../../design/styles';
import { useSurfaceZoom } from '../../../design/scale';
import { isDenseScript, roleFont } from '../../../design/text-weight';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { WindowBody, WindowFooter, WindowHeader, windowFrame } from '../../../primitives/window/Window';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { MUTED } from '../../../design/tokens';
import { windowChip } from '../../../design/window-skin';
import { currentNotes, notesLanguage } from './current';
import { localeTag } from '../../../../i18n/locale-info';
import { closeWhatsNew } from '../../../../editor/greetings/whats-new';

const card: CSSProperties = { ...windowFrame, gap: 14 };
const sections: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 };
const release: CSSProperties = { ...roleFont('chip'), fontFamily: font.family, color: MUTED };
const versionTag: CSSProperties = { ...windowChip('plate'), alignSelf: 'center', padding: '2px 10px' };

export function WhatsNewModal() {
  const t = useT();
  const { open } = useWindow('whatsNew');
  const locale = useLocale();
  const openAbout = useEditorStore((s) => s.openAbout);
  // Read as the window opens: closing records the version, after which a live reading is empty.
  const notes = useMemo(() => (open ? currentNotes(locale) : []), [open, locale]);
  const title = t('whatsnew.title');
  const lang = notesLanguage(locale);
  const zoom = useSurfaceZoom();

  const close = closeWhatsNew;
  const fullChangelog = () => { close(); openAbout('changelog'); };

  return (
    <ModalShell helpTarget={{ page: 'settings', anchor: 'settings-about' }} open={open} onClose={close} size="document" ariaLabel={title} cardStyle={card}>
      <WindowHeader title={title} reserve close={{ label: t('hint.close'), onPress: close }} />
      <WindowBody tabIndex={0} role="region" aria-label={title}
        contentStyle={sections} lang={localeTag(lang)} data-testid="whats-new-notes">
        <span data-testid="whats-new-version" lang={localeTag(locale)} style={versionTag}>{t('about.version_number', { version: APP_VERSION })}</span>
        {notes.map((n) => (
          <section key={n.version}>
            {(notes.length > 1 || n.version !== APP_VERSION) && (
              <div style={release}>{n.heading.replace(/[[\]]/g, '')}</div>
            )}
            <LegalMarkdown nodes={parseLegalMarkdown(n.body)} dense={isDenseScript(lang)} zoom={zoom} />
          </section>
        ))}
      </WindowBody>
      <WindowFooter
        tertiary={<ActionButton appearance="secondary" onClick={fullChangelog}>{t('whatsnew.full_changelog')}</ActionButton>}
        primary={<ActionButton appearance="primary" onClick={close}>{t('whatsnew.got_it')}</ActionButton>}
      />
    </ModalShell>
  );
}
