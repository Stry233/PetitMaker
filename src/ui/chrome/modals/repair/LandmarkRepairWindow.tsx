/**
 * What a just-opened map changes to stand within this version's rules, before it changes: repair
 * automatically, which lands the planner's proposals, or by hand. Each choice is a picture of the
 * map it leads to, offered as Change Planet offers its maps, its objects flagged as the live map
 * would flag them, and what the load changes without anything to place (terrain that gives way, a
 * road tile made whole) marked in red. A map with nothing to place by hand shows the one picture
 * and the automatic repair alone (`state/session/compatibility.ts:handRepairHelps`). Export first downloads the map as it came, before any repair, and the
 * choice stays open. Cancel, Close and Escape bring back the map that was open before.
 *
 * While the plan is still being made (`RepairSession.planning`) every picture waits, as Change
 * Planet's wait for the carry, so none rescales when the plan arrives, with a ring filling as the
 * plan is made; the automatic repair pressed meanwhile lands once the plan is made, its button busy
 * until then, and the hand repair opens at once. While the plan lands, the button's ring fills as it lands.
 */
import { useId, useMemo, useState, type CSSProperties } from 'react';
import { quantityParams, useLocale, useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { automaticRepairCounts } from '../../../../state/slices/repair-session';
import { handRepairHelps, type CompatibilityReport } from '../../../../state/session/compatibility';
import { canExportUnrepaired, exportUnrepaired, repairPreviews, unrepairedFormat } from '../../../../editor/opening/landmark-repair';
import { pressCommand } from '../../../../editor/commands/run';
import { roleFont } from '../../../design/text-weight';
import { skin } from '../../../design/window-skin';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { WindowBody, WindowFooter, WindowHeader, windowColumn, windowFrame } from '../../../primitives/window/Window';
import { useWindow } from '../use-window';
import { PictureChoices, pictureStage } from '../planet/PictureOption';
import { PlanetPreview } from '../planet/PlanetPreview';
import { ExportFirstButton } from '../ExportFirstButton';
import { useExportNotice } from '../review/ExportNotice';
import { useWindowColumns } from '../use-window-columns';

type Choice = 'auto' | 'hand';

const cancelRepair = (): void => pressCommand('repair.cancel');

/** The choice stands once its repair was pressed. */
const keepChoice = (): void => {};

/** No report, nothing moved. */
const NO_MOVES = { moved: 0, removed: 0 } as const;
const cardStyle: CSSProperties = windowFrame;
const bodyStyle: CSSProperties = { ...windowColumn, gap: 18 };
const choiceStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 18 };
const leadStyle: CSSProperties = { ...roleFont('body'), color: skin.ink, margin: 0 };
const primaryStyle: CSSProperties = { flex: '0 0 auto', minWidth: 160 };
/** In one column the confirming action takes the footer's remaining width instead. */
const stackedPrimaryStyle: CSSProperties = { flex: '1 1 auto', minWidth: 0 };

/** Each picture's side, in css px, where the two choices stand as squares on a phone: small enough
 *  that the label and the count under it keep room of their own. */
const REPAIR_SQUARE = 112;

export function LandmarkRepairWindow() {
  const t = useT();
  const locale = useLocale();
  const session = useEditorStore((s) => s.repairSession);
  const state = session?.phase === 'choose' ? session.pending : null;
  const { open } = useWindow('landmarkRepair', { onClose: cancelRepair });
  const report = session?.phase === 'choose' ? session.report : null;
  const [choice, setChoice] = useState<Choice>('auto');
  const titleId = useId();
  const [columns, bodyRef] = useWindowColumns();
  const making = session?.phase === 'choose' ? session.planning : undefined;
  const planning = !!making;
  // The automatic repair was chosen and is landing on the opened map: nothing is left to answer.
  const landingNow = session?.phase === 'choose' ? session.landing : undefined;
  const landing = !!landingNow;
  // The rings read the plan's own progress: the pictures while it is made, the button while it lands.
  const madeSoFar = useMemo(() => (making ? () => making.share() : undefined), [making]);
  const landedSoFar = useMemo(() => (landingNow ? () => landingNow.share() : undefined), [landingNow]);
  // The automatic repair pressed while this report's plan was being made: it lands when the plan is.
  const [askedOf, setAskedOf] = useState<CompatibilityReport | null>(null);
  const asked = askedOf !== null && askedOf === report;
  const previews = useMemo(() => (report && state && !planning ? repairPreviews(state, report) : null), [report, state, planning]);
  const { moved, removed } = report && !planning ? automaticRepairCounts(report) : NO_MOVES;
  const byHand = !!report && handRepairHelps(report);
  const autoBadge = planning ? null : removed > 0
    ? { text: t('repair.auto_remove', quantityParams(locale, { n: removed })), loss: true }
    : { text: t('repair.auto_badge', quantityParams(locale, { n: moved })) };
  const go = () => {
    const how = choice === 'auto' || !byHand ? 'automatic' : 'by_hand';
    if (planning && how === 'automatic') setAskedOf(report);
    pressCommand('repair.apply', { how });
  };
  const format = unrepairedFormat(session);
  const notice = useExportNotice(open, null, state, format);
  const exportFirst = () => exportUnrepaired({ confirmNotice: () => notice.request() });
  const canExport = canExportUnrepaired(session);

  return (
    <ModalShell helpTarget={{ page: 'save' }} open={open && !!report && (planning || !!previews)} onClose={cancelRepair} size="panel" width={900}
      cardStyle={cardStyle} ariaLabel={t('repair.title')}>
      {report && state && (previews || planning) && (
        <div ref={bodyRef} style={bodyStyle} data-testid="landmark-repair">
          <WindowHeader reserve titleId={titleId} title={t('repair.title')} close={{ label: t('hint.close'), onPress: cancelRepair, disabled: landing }} />
          <WindowBody contentStyle={choiceStyle}>
            <p style={leadStyle}>{t('repair.lead')}{byHand && <><br />{t('repair.choose')}</>}</p>
            {byHand ? (
              <PictureChoices<Choice> value={choice} onChange={asked || landing ? keepChoice : setChoice} labelledBy={titleId} columns={columns}
                initialFocus squareSide={REPAIR_SQUARE} choices={[
                {
                  value: 'auto', testId: 'repair-auto-option', label: t('repair.auto'), badge: autoBadge,
                  picture: (onTap) => (previews ? (
                    <PlanetPreview template={state.template} state={previews.auto} flagged={previews.autoFlagged} dropped={previews.ground}
                      fit={previews.fit} onTap={onTap} />
                  ) : <PlanetPreview template={state.template} pending progress={madeSoFar} onTap={onTap} />),
                },
                {
                  value: 'hand', testId: 'repair-hand-option', label: t('repair.hand'),
                  badge: { text: t('repair.hand_badge', quantityParams(locale, { n: report.objects.length })), loss: true },
                  picture: (onTap) => (previews ? (
                    <PlanetPreview template={state.template} state={previews.hand} flagged={previews.handFlagged} fit={previews.fit} onTap={onTap} />
                  ) : <PlanetPreview template={state.template} pending progress={madeSoFar} onTap={onTap} />),
                },
              ]} />
            ) : (
              <div data-testid="repair-ground" style={pictureStage}>
                {previews
                  ? <PlanetPreview template={state.template} state={previews.auto} dropped={previews.ground} fit={previews.fit} />
                  : <PlanetPreview template={state.template} pending progress={madeSoFar} />}
              </div>
            )}
          </WindowBody>
          {notice.notice}
          <WindowFooter primaryOver={columns === 1}
            tertiary={canExport ? <ExportFirstButton testId="repair-export-first" disabled={landing} onPress={() => { void exportFirst(); }} /> : undefined}
            cancel={<ActionButton appearance="tertiary" disabled={landing} onClick={cancelRepair}>{t('delete.cancel')}</ActionButton>}
            primary={(
              <ActionButton appearance="primary" data-testid="repair-go" busy={asked || landing} progress={landedSoFar} style={columns === 2 ? primaryStyle : stackedPrimaryStyle} onClick={go}>
                {choice === 'auto' || !byHand ? t('repair.auto') : t('repair.hand')}
              </ActionButton>
            )}
          />
        </div>
      )}
    </ModalShell>
  );
}
