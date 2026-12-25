/**
 * A development build's readout for checks on real phones (`platform/device/install/install-check.ts`),
 * opened with `?install-check` on a development site, never in a release (`App.tsx`). Its words are a
 * developer's readout, not product copy.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { onInstallWayChange } from '../../../platform/device/install/app-install';
import { installCheckFacts, watchInstallCheck } from '../../../platform/device/install/install-check';
import { z } from '../../design/styles';
import { roleFont } from '../../design/text-weight';

const panelStyle: CSSProperties = {
  position: 'fixed',
  left: 8,
  top: '28%',
  // Over every surface, the start question and the tips included, as the build mark is; it takes no press.
  zIndex: z.unmissable,
  maxWidth: 'calc(100vw - 96px)',
  padding: '8px 10px',
  borderRadius: 8,
  background: 'rgba(0, 0, 0, 0.78)',
  color: '#fff',
  ...roleFont('small'),
  fontFamily: 'ui-monospace, Menlo, monospace',
  lineHeight: 1.4,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
  pointerEvents: 'none',
};

export function InstallCheck() {
  const [facts, setFacts] = useState(installCheckFacts);
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => onInstallWayChange(() => setFacts(installCheckFacts())), []);
  useEffect(() => watchInstallCheck((line) => {
    setLines((was) => [...was.slice(-11), line]);
    setFacts(installCheckFacts());
  }), []);
  return <div style={panelStyle} data-testid="install-check">{[...facts, ...lines].join('\n')}</div>;
}
