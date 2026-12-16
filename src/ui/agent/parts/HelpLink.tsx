import type { CSSProperties } from 'react';
import type { HelpPageId } from '../../../editor/help/page-schema';
import { useT } from '../../../i18n/context';
import { cursors } from '../../design/styles';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { openHelp } from '../../session/standings/help-targets';

const HELP_LINK: CSSProperties = {
  border: 'none', background: 'none', padding: 0, font: 'inherit', color: 'inherit',
  textDecoration: 'underline', textUnderlineOffset: 2, cursor: cursors.clickable,
};

/** An inline "Learn more" that opens the Help Center on the page a line is about. */
export function HelpLink({ page, anchor }: { page: HelpPageId; anchor?: string }) {
  const t = useT();
  return (
    <ActionButton interaction="quietLink" style={HELP_LINK} onClick={() => openHelp(page, anchor)}>
      {t('agent.learn_more')}
    </ActionButton>
  );
}
