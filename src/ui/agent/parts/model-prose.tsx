/*
 * Renders model-authored Markdown through the constrained parser and emitter legal documents use, in
 * the panel's own look (`MODEL_LOOK`). Raw HTML is unsupported and model-authored links retain their
 * text without becoming navigable.
 * `ModelProse` emits block layout for long answers and reasoning. App-authored labels and user input
 * remain plain.
 */
import { Fragment, useMemo, type CSSProperties } from 'react';
import { displayAgentText } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { parseLegalMarkdown } from '../../../legal/markdown';
import { radii } from '../../design/styles';
import { roleFont, roleSize, roleWeight, LINE_HEIGHT } from '../../design/text-weight';
import { MUTED, PLATE } from '../../design/tokens';
import { recede } from '../panel-skin';
import { markdownBlocks, type MarkdownLook } from '../../primitives/LegalMarkdown';

/** A code span, a rung under the prose round it. */
const CODE: CSSProperties = {
  fontFamily: 'monospace',
  fontSize: roleSize('chip'),
  fontWeight: 400,
  background: PLATE,
  borderRadius: radii.sm,
  padding: '2px 4px',
};

const EMPHASIS: CSSProperties = { fontWeight: `var(--model-emphasis-weight, ${roleWeight('label')})` };

const BLOCK: CSSProperties = { margin: 0 };
/** Model headings use a lead line, a rung under the panel's own headings. */
const LEAD: CSSProperties = { ...BLOCK, ...roleFont('head'), lineHeight: LINE_HEIGHT.snug, marginTop: 4 };
/** A table's cells keep their row: the header leads and each row's cells share the width. */
const CELL: CSSProperties = { padding: '0 8px 4px 0', textAlign: 'left', verticalAlign: 'top' };

/** The model's prose in the panel's look: links keep their visible text but not their href. */
const MODEL_LOOK: MarkdownLook = {
  heading: () => ({ tag: 'h3', style: LEAD }),
  p: BLOCK,
  list: { ...BLOCK, paddingLeft: 20 },
  blockquote: { ...BLOCK, paddingLeft: 10, borderLeft: `2px solid ${MUTED}`, opacity: recede.near },
  hr: { border: 'none', borderTop: `1px solid ${MUTED}`, opacity: recede.rule, margin: 0 },
  tableWrap: BLOCK,
  table: { borderCollapse: 'collapse', tableLayout: 'fixed', width: '100%' },
  th: { ...CELL, ...EMPHASIS },
  td: CELL,
  code: CODE,
  strong: EMPHASIS,
  link: (node, key) => <Fragment key={key}>{node.text}</Fragment>,
};

/** The model's text as blocks, in whatever rung the caller's own `style` sets. */
export function ModelProse({ text, style, testId }: {
  text: string;
  /** The seat's own type rung and ink; the block spacing is this component's. */
  style?: CSSProperties;
  testId?: string;
}) {
  const t = useT();
  const nodes = useMemo(() => parseLegalMarkdown(displayAgentText(text, t)), [text, t]);
  return (
    <div
      {...(testId !== undefined ? { 'data-testid': testId } : {})}
      // `overflow-wrap` inherits to every block, so a long URL or id with no space breaks inside the panel.
      style={{ ...roleFont('body'), display: 'flex', flexDirection: 'column', gap: 8, overflowWrap: 'anywhere', ...style }}
    >
      {markdownBlocks(nodes, MODEL_LOOK)}
    </div>
  );
}
