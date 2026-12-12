import { useT } from '../../../i18n/context';
import { INK, INSET } from '../../design/tokens';
import { recede } from '../panel-skin';
import { Disc } from '../parts/Disc';
import { text } from '../parts/text';

/** A stage's number disc, in px. */
const DISC = 22;

/** A plan's stages as a plain numbered list. Stages from `unreachedFrom` on were never reached. */
export function PlanStages({ stages, heading, unreachedFrom, testId = 'stage-plan' }: {
  stages: readonly { label: string }[];
  heading?: string;
  unreachedFrom?: number;
  testId?: string;
}) {
  const t = useT();
  return (
    <div data-testid={testId}>
      {heading !== undefined ? <div style={{ ...text.label, marginBottom: 10 }}>{heading}</div> : null}
      <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {stages.map((stage, i) => {
          const unreached = unreachedFrom !== undefined && i >= unreachedFrom;
          return (
            <li key={i} data-unreached={unreached} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <Disc size={DISC} fill={INSET} ink={INK} style={{ opacity: unreached ? recede.apart : 1 }}>{i + 1}</Disc>
              <span style={{ ...text.body, color: INK, lineHeight: `${DISC}px`, flex: 1, minWidth: 0, opacity: unreached ? recede.apart : 1 }}>{stage.label}</span>
              {unreached ? <span style={{ ...text.note, flex: 'none', lineHeight: `${DISC}px` }}>{t('agent.plan_not_reached')}</span> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
