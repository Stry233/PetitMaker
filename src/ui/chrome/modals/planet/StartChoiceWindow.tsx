/**
 * The start question (`editor/greetings/start-choice.ts`): how the open map starts on its planet, from
 * its original terrain or from flat ground, as Change Planet's start step pictures them. The original
 * terrain stands chosen and takes the first focus, and a close answers it too.
 */
import { useId, useState, type CSSProperties } from 'react';
import type { PlanetStart } from '../../../../core/model/planet/template';
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { pressCommand } from '../../../../editor/commands/run';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { WindowBody, WindowFooter, WindowHeader, windowColumn, windowFrame } from '../../../primitives/window/Window';
import { roleFont } from '../../../design/text-weight';
import { font } from '../../../design/styles';
import { skin } from '../../../design/window-skin';
import { useWindow, type WindowProps } from '../use-window';
import { PlanetStartStep } from './PlanetStartStep';

const OFFERED = ['original', 'flat'] as const;
const cardStyle: CSSProperties = windowFrame;
const bodyStyle: CSSProperties = { ...windowColumn, gap: 18 };
const contentStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 14 };
const noteStyle: CSSProperties = { ...roleFont('body'), fontFamily: font.family, color: skin.muted, margin: 0 };
const primaryStyle: CSSProperties = { flex: '0 0 auto', minWidth: 200 };

interface StartChoiceWindowProps extends WindowProps {
  /** Stands in for the answer where the window is a picture, which must not move the visitor's map. */
  onAnswer?: (start: PlanetStart) => void;
}

export function StartChoiceWindow({ onAnswer, ...props }: StartChoiceWindowProps) {
  const t = useT();
  const answer = onAnswer ?? ((value: PlanetStart) => { pressCommand('planets.first_start', { value }); });
  const { open } = useWindow('startChoice', props);
  const close = props.onClose ?? (() => answer('original'));
  return (
    <ModalShell helpTarget={{ page: 'planet' }} open={open} onClose={close} size="panel" width={720} cardStyle={cardStyle} ariaLabel={t('planet.start_question_title')}>
      <StartChoiceBody onAnswer={answer} onClose={close} />
    </ModalShell>
  );
}

function StartChoiceBody({ onAnswer, onClose }: { onAnswer: (start: PlanetStart) => void; onClose: () => void }) {
  const t = useT();
  const template = useEditorStore((s) => s.gridState?.template);
  const [start, setStart] = useState<PlanetStart>('original');
  const titleId = useId();
  if (!template) return null;
  return (
    <div style={bodyStyle} data-testid="start-choice">
      <WindowHeader reserve titleId={titleId} title={t('planet.start_question_title')} close={{ label: t('hint.close'), onPress: onClose }} />
      <WindowBody contentStyle={contentStyle}>
        <p style={noteStyle}>{t('planet.start_question_note')}</p>
        <PlanetStartStep target={template} offered={OFFERED} preview={null} start={start}
          onStart={(way) => { if (way !== 'carry') setStart(way); }} hasBuild={false} labelledBy={titleId} initialFocus />
      </WindowBody>
      <WindowFooter primary={(
        <ActionButton appearance="primary" data-testid="start-choice-go" style={primaryStyle} onClick={() => onAnswer(start)}>
          {t('tour.start')}
        </ActionButton>
      )} />
    </div>
  );
}
