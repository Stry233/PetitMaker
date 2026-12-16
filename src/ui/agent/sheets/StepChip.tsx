import { useState, type CSSProperties } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { cssMotion } from '../../design/motion';
import { cursors, font, radii } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { ACTIVE, DANGER_INK, DANGER_SURFACE, INK, INSET, MUTED } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { stepReason, type StepRun } from '../derive/steps';
import { recede } from '../panel-skin';
import { StepGlyph } from '../glyphs/StepGlyph';
import { useStepWords } from '../parts/step-words';
import { FIGURES, ONE_LINE, text } from '../parts/text';
import { useTip } from '../parts/tip';
import { SeenPicture } from '../site/PictureFrame';
import { useGoThere, useLookHere } from '../site/marks';

const CHIP: CSSProperties = {
  height: 30, boxSizing: 'border-box', border: 'none', borderRadius: radii.pill, padding: '0 12px 0 8px',
  display: 'inline-grid', alignItems: 'center', columnGap: 6, maxWidth: '100%', textAlign: 'left',
};

/** The chip's columns: the glyph keeps its width, the name and the outcome take what they need of the
 *  rest and the target what is left, so the target gives way first, and then the longer of the other two. */
function chipColumns(target: boolean, came: boolean): string {
  return `auto minmax(0, max-content)${target ? ' minmax(0, 1fr)' : ''}${came ? ' auto' : ''}`;
}

/** A target shows whole or not at all: beside a first item as tall as the line, words too wide for
 *  the line wrap to a second one, which the one-line box hides. */
const NOTE_LINE = `${text.note.lineHeight}em`;
const WHOLE: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start', minWidth: 0, height: NOTE_LINE, overflow: 'hidden' };

/** One step of a turn, or a run of the same step: its glyph, what it does, what it works on and what
 *  came of it. One that names a place marks it on the map under the pointer, a hold or focus and
 *  takes the map there on a press; one without a place is not a control. A step that failed says why
 *  under it. */
export function StepChip({ run, moving = false }: { run: StepRun; moving?: boolean }) {
  const t = useT();
  const look = useLookHere();
  const go = useGoThere();
  const words = useStepWords();
  const { box } = run;
  const tip = useTip(box ? t('agent.site_show') : '', (shown) => look(shown && box ? box : null));
  const failed = run.standing === 'failed';
  const last = run.ops[run.ops.length - 1];
  const target = last && run.ops.length === 1 ? words.target(last) : '';
  // A step of several calls names its kinds of edit on the chip, so the things it placed stand under it.
  const under = target !== '' && last?.detail?.work !== undefined;
  const came = words.join([words.came(run), run.taken ? t('agent.step_rewound') : '']);
  const reason = failed && last ? stepReason(last, t) : undefined;
  const fill = failed ? DANGER_SURFACE : run.standing === 'run' ? ACTIVE : INSET;
  const face: CSSProperties = { ...CHIP, gridTemplateColumns: chipColumns(target !== '' && !under, came !== ''), color: failed ? DANGER_INK : INK };
  const note: CSSProperties = { ...text.note, color: failed ? DANGER_INK : MUTED, ...ONE_LINE, ...FIGURES };
  const inner = (
    <>
      <span style={{ display: 'inline-flex' }}><StepGlyph name={run.name} size={15} active={run.standing === 'run' && moving} /></span>
      <span style={{ ...roleFont('label'), fontFamily: font.family, color: 'inherit', whiteSpace: 'nowrap', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{words.name(run)}</span>
      {target !== '' && !under ? (
        <span data-testid="record-step-target" title={target} style={{ ...note, ...WHOLE }}>
          <span aria-hidden="true" style={{ width: 0, height: NOTE_LINE }} />
          <span style={{ whiteSpace: 'nowrap' }}>{target}</span>
        </span>
      ) : null}
      {came !== '' ? <span data-testid="record-step-came" style={note}>{came}</span> : null}
    </>
  );
  return (
    <div data-testid="record-step" data-standing={run.standing} data-taken={run.taken} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, maxWidth: '100%', minWidth: 0, opacity: run.taken || run.standing === 'unmade' ? recede.apart : 1 }}>
      {box ? (
        <ActionButton
          ref={tip.seat} {...tip.bind} interaction="pill" data-testid="record-step-go"
          onClick={() => { look(null); go(box); }}
          fill={fill} hoverFill={failed ? DANGER_SURFACE : ACTIVE} style={{ ...face, cursor: cursors.clickable }}
        >
          {inner}
          {tip.bubble}
        </ActionButton>
      ) : <span style={{ ...face, background: fill }}>{inner}</span>}
      {under ? <span data-testid="record-step-target" style={{ ...text.note, color: MUTED, lineHeight: 1.45, padding: '0 8px' }}>{target}</span> : null}
      {reason !== undefined ? <span data-testid="record-step-reason" style={{ ...text.note, color: DANGER_INK, lineHeight: 1.45, padding: '0 8px' }}>{reason}</span> : null}
    </div>
  );
}

/** The picture's width at rest, in px. */
const SAW_W = 148;

/** The map as it stood when the model looked at it: the picture alone, since the map has moved on
 *  and the model's view is not the user's. A press shows it at the record's full width. */
export function Saw({ src, taken = false }: { src: string; taken?: boolean }) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  const [large, setLarge] = useState(false);
  const label = t('agent.op_view_alt');
  return (
    <ActionButton
      interaction="row" data-testid="record-look" aria-label={label} aria-expanded={large} onClick={() => setLarge(!large)}
      style={{ position: 'relative', display: 'block', width: large ? '100%' : SAW_W, border: 'none', padding: 0, background: 'none', cursor: cursors.clickable, opacity: taken ? recede.apart : 1, transition: cssMotion('panel.repaint', ['width'], reduced) }}
    >
      <SeenPicture src={src} words={label} />
    </ActionButton>
  );
}
