import type { ReactNode } from 'react';
import { font } from '../../design/styles';
import { LINE_HEIGHT, roleFont } from '../../design/text-weight';
import { MUTED } from '../../design/tokens';
import { Icon, type IconId } from '../parts/sprite';

/** A side note of a job's record (a compaction, a damper, an interruption, a note the user sent):
 *  one icon and a muted line. It takes a second line before it is cut, since it often carries the
 *  user's own words. */
export function Stamp({ icon, children }: { icon: IconId; children: ReactNode }) {
  return (
    <div
      data-testid="stamp"
      style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '2px 6px', ...roleFont('caption'), fontFamily: font.family, color: MUTED, boxShadow: 'none' }}
    >
      <span style={{ flex: '0 0 auto', display: 'inline-flex', marginTop: 2 }}>
        <Icon id={icon} size={13} />
      </span>
      <span
        data-testid="stamp-text"
        style={{
          minWidth: 0, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', lineHeight: LINE_HEIGHT.snug,
          // A note the user sent stands here as written, and a pasted token has no space to break at.
          overflowWrap: 'anywhere',
        }}
      >
        {children}
      </span>
    </div>
  );
}
