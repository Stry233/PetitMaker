import { DANGER_INK, INK, MUTED, PLATE_INK } from '../../design/tokens';
import { roleFont } from '../../design/text-weight';
import { Spinner } from '../../primitives/marks/Spinner';
import { Icon } from '../parts/sprite';
import type { Mark } from './SetupKeyField';
import type { RowFace } from './setup-copy';

/** The provider row's face: the refusal's cross, the name with its status, and the wait's spinner. */
export function SetupProviderFace({ row, mark }: { row: RowFace; mark: Mark }) {
  return (
    <span
      data-testid="setup-prov-face"
      data-provider={row.id ?? undefined}
      data-dim={row.dim || undefined}
      style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}
    >
      {/* Provider verdict marks remain fully opaque while row text can recede. */}
      {mark === 'cross' ? (
        <span data-testid="setup-row-cross" style={{ color: DANGER_INK, display: 'inline-flex', flex: '0 0 auto' }}>
          <Icon id="pw-cross" size={15} />
        </span>
      ) : null}
      {/* The name and its status share a line where both fit; the status drops under the name where they do not. */}
      <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 8, whiteSpace: 'normal' }}>
        <span style={{ color: row.dim ? MUTED : PLATE_INK }}>{row.name}</span>
        <span data-testid="setup-prov-sub" style={{ ...roleFont('caption'), color: MUTED }}>{row.sub}</span>
      </span>
      {mark === 'spin' ? (
        <span data-testid="setup-row-spin" style={{ display: 'inline-flex', flex: '0 0 auto' }}>
          <Spinner size={13} color={INK} />
        </span>
      ) : null}
    </span>
  );
}
