/**
 * The save file: which sections it carries, each with its size, the map's title and description
 * under the same text check as the share picture, and the export. Section sizes are measured once
 * per opening, at both history depths, never per switch, so a long undo history never freezes the
 * panel; the total sums the measured sizes, and a choice whose file would pass the size an import
 * reads is unavailable with its reason.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { clampNotes } from '../../../../core/model/notes';
import type { MapNotes } from '../../../../core/model/types';
import { afterPaint, onAfterPaint } from '../../../../platform/async/after-paint';
import { useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import type { SectionKey } from '../../../../io/save/sections';
import { SECTION_LABELS } from '../../../../io/save/facts';
import {
  CONVERSATION_LIMIT_MB, conversationFits, conversationLeavesOut, conversationOffered, effectiveSections, estimatedTotal, exportJson, fittedSections,
  initialSections, jsonReviewParts, MAP_FILE_LIMIT_MB, mapHasNotes, measureJsonSections, notesByteLength, RECENT_HISTORY_STEPS, releaseConversation,
  sectionAvailability, sectionAvailable, sectionsReducer, sizeFit,
  type HistoryDepth, type MeasuredSections,
} from '../../../../editor/export/json-export';
import { preparedExportRevision, subscribePreparedExport, takePreparedFileChoices } from '../../../../editor/export/prepared';
import { exportUnavailable, exportWords } from '../../../../editor/export/availability';
import { copyMapLink, placeHoldsFiles, placeSecondLink, type MapLinkChoices } from '../../../../editor/export/delivery/place-delivery';
import { heldWords, wordsAnswer } from '../../../../editor/review/held-words';
import { skin } from '../../../design/window-skin';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { Expand } from '../../../primitives/controls/Expand';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { WindowBody, WindowFooter } from '../../../primitives/window/Window';
import { setMapNotes, settleMapTitle, useAttribution } from './use-attribution';
import { MapReviewStatus } from '../review/MapReviewStatus';
import { useExportNotice } from '../review/ExportNotice';
import { useMapReview } from '../review/use-map-review';
import { SEVERAL_WORDS_KEPT } from '../../../../editor/review/text-review';
import { useTextReview } from '../review/use-text-review';
import { REVIEW_FIELD_LABEL } from '../review/review-fields';
import { PrettyAndTotal, rowDesc, SectionRow } from './json/JsonParts';
import { ExportNotesFields } from './ExportControls';
import type { I18nKey } from '../../../../i18n/keys';
import type { CarriedFit } from '../../../../editor/live/map-conversation';
import { useSettledValue } from '../../../primitives/motion/use-settled-value';

/** The gap between the save options, and the room between the scroller and the rule over the footer, in css px. */
const ROW_GAP = 14;
const TOTAL_RULE_GAP = 16;

interface RowSpec { key: SectionKey; desc: I18nKey; hint?: I18nKey }

/** The plain rows, in the panel's order; the hint is what a row says while the map cannot carry it. */
const PLAIN_ROWS: readonly RowSpec[] = [
  { key: 'generation', desc: 'export.json_generation_desc', hint: 'export.json_no_generation' },
  { key: 'provenance', desc: 'export.json_provenance_desc', hint: 'export.json_no_provenance' },
];
/** The assistant's conversation, offered where the edition has the assistant: it stands after the
 *  notes, the other words a person wrote. */
const CONVERSATION_ROW: RowSpec = { key: 'conversation', desc: 'export.json_conversation_desc', hint: 'export.json_no_conversation' };
/** What that row says while a file may not carry the map's conversation; one that does not fit
 *  beside the history chosen says so apart (`export.json_conversation_no_room`). */
const CONVERSATION_UNFIT: Record<Exclude<CarriedFit, 'fits'>, I18nKey> = {
  'too-long': 'export.json_conversation_too_long',
  words: 'export.json_conversation_words',
  unchecked: 'export.json_conversation_unchecked',
  unwritable: 'export.json_conversation_unwritable',
};
const LATE_ROWS: readonly RowSpec[] = [
  { key: 'session', desc: 'export.json_session_desc' },
  { key: 'stats', desc: 'export.json_stats_desc' },
  { key: 'catalog', desc: 'export.json_catalog_desc' },
];

/** The save-file panel. Expensive section measurement runs only while open. */
/** `onCheck` hears each save press that runs the map check, before the check starts. `entered` says the
 *  window has settled: the map check of what the file and the link carry starts then, and holds Export
 *  and Copy map link while it runs or holds the map. */
export function ExportJsonPanel({ open, entered = open, onDone, onCheck }: { open: boolean; entered?: boolean; onDone: () => void; onCheck?: () => void }) {
  const t = useT();
  const gridState = useEditorStore((s) => s.gridState);
  const commandExecutor = useEditorStore((s) => s.commandExecutor);
  const available = sectionAvailability(gridState);
  const [chosen, dispatch] = useReducer(sectionsReducer, gridState, (map) => initialSections(available, mapHasNotes(map)));
  // Choices prepared outside the window are taken as the panel mounts and as they arrive.
  const prepared = useSyncExternalStore(subscribePreparedExport, preparedExportRevision);
  useEffect(() => {
    const choices = takePreparedFileChoices();
    if (choices) dispatch({ type: 'apply', choices });
  }, [prepared]);

  const attribution = useAttribution(open);
  const asChosen = effectiveSections(chosen, attribution.locked);
  // The title and description are the map's own, shared with the image export and the share code.
  const notesVal: MapNotes = useSettledValue(attribution.notes);
  const fileNotes = useMemo(() => clampNotes(notesVal), [notesVal]);
  // A title or a description written while the window stands open, as one typed for the picture, is carried unless the switch was turned.
  const hasNotes = fileNotes !== undefined;
  useEffect(() => { if (hasNotes) dispatch({ type: 'written' }); }, [hasNotes]);

  // A file carries the conversation only where an import would bring it in: its words past the
  // text check. Null until it is known not to; a check that could not finish is run again on a press.
  const [conversationUnfit, setConversationUnfit] = useState<Exclude<CarriedFit, 'fits'> | null>(null);
  const [fitRun, setFitRun] = useState(0);
  useEffect(() => {
    setConversationUnfit(null);
    if (!open || !available.conversation) return undefined;
    let shown = true;
    void conversationFits().then((fit) => { if (shown) setConversationUnfit(fit === 'fits' ? null : fit); });
    return () => { shown = false; };
  }, [open, available.conversation, gridState, fitRun]);
  // What was read of the conversation is held for the window alone.
  useEffect(() => (open ? releaseConversation : undefined), [open]);
  useEffect(() => { if (conversationUnfit !== null) dispatch({ type: 'set', key: 'conversation', on: false }); }, [conversationUnfit]);

  const [measured, setMeasured] = useState<MeasuredSections | null>(null);
  // What the file can carry of the choices: the history at a depth that fits under the size an import
  // reads, and the conversation where it fits beside that history. A press made while the sizes are
  // measured is overtaken where they change what the file carries (`noticeRevision`).
  const notesBytes = asChosen.notes ? notesByteLength(fileNotes, asChosen.pretty) : 0;
  const format = asChosen.pretty ? 'pretty' : 'compact';
  const fit = measured ? sizeFit(measured.sizes[format], measured.history[format], asChosen, available, notesBytes) : null;
  const sections = fit ? fittedSections(asChosen, fit) : asChosen;
  const historyFits = fit === null || fit.depths.all || fit.depths.recent;
  const [exporting, setExporting] = useState(false);
  const [composing, setComposing] = useState(false);
  const exportRun = useRef<AbortController | null>(null);
  // Where no download reaches the player the map leaves as a link, which carries the title and
  // description and the annotations by the same switches as the file.
  const held = placeHoldsFiles();
  const reviewParts = useMemo(() => jsonReviewParts(notesVal, sections.notes), [sections.notes, notesVal]);
  const textReview = useTextReview(open, reviewParts, sections.notes && composing, false, SEVERAL_WORDS_KEPT);
  const issue = textReview.issue;
  const refusedFields = issue && typeof issue === 'object' ? issue.fields : [];
  const checkingFields = textReview.pending ? reviewParts.map((part) => part.field) : [];
  // The file and the link carry the same pictures, so one check holds both.
  const mapReview = useMapReview(open, entered, false, sections.annotations);
  const mapHeld = mapReview.pending || mapReview.result?.status === 'blocked';
  // The words wait for the check's approval before Export is offered, and count only while they travel.
  const exportDisabled = exportUnavailable({
    exporting, composing: sections.notes && composing, map: { pending: mapReview.pending, blocked: mapReview.result?.status === 'blocked' },
    words: exportWords(issue, textReview.allowed),
  }, false);
  // While the check's notice stands, a refusal or a check that could not finish, every control that
  // would carry the words is unavailable and names the notice as what it waits on.
  const wordsNoticeId = useId();
  const wordsHeld = issue !== null;
  const waitsOnWords = wordsHeld ? { 'aria-describedby': wordsNoticeId } : {};
  const noticeRevision = JSON.stringify([sections, notesVal, composing]);
  const notice = useExportNotice(open, noticeRevision, gridState, 'json');

  const cancelExport = () => { exportRun.current?.abort(); exportRun.current = null; setExporting(false); };
  useEffect(() => {
    // A change of the choices, the map or its check overtakes a run; so does closing. The box, not a
    // node: the cleanup reads the same ref the effect did.
    const run = exportRun;
    return () => { run.current?.abort(); run.current = null; setExporting(false); };
  }, [open, noticeRevision, gridState, mapReview.revision]);

  // Measured in both formats and at both depths once, after the loader paints, so Pretty-print and the
  // depth only change which sizes are summed.
  useEffect(() => {
    setMeasured(null);
    if (!open || !gridState || !commandExecutor) return undefined;
    return onAfterPaint(() => setMeasured(measureJsonSections()));
  }, [open, gridState, commandExecutor]);

  const shown = measured ? { ...measured.sizes[format], history: measured.history[format][sections.historyDepth] } : null;
  const total = shown ? estimatedTotal(shown, sections, available, notesBytes) : null;

  // The link leaves once the words it carries passed the check; what the check says stands in the window.
  const [copying, setCopying] = useState(false);
  const standingNow = () => ({
    open, parts: reviewParts, composing: sections.notes && composing, notes: sections.notes, annotations: sections.annotations,
    checked: { map: gridState, key: mapReview.revision, status: mapReview.result?.status ?? null },
  });
  const standing = useRef(standingNow());
  useLayoutEffect(() => { standing.current = standingNow(); });
  /** Whether the words standing in the window passed the check, checked again whenever an edit or a
   *  switch overtook the check before it answered: a stopped check never reads as one that could not
   *  finish, and an approval is never taken for words other than those it was given. */
  async function wordsCleared(): Promise<boolean> {
    for (;;) {
      const asked = standing.current;
      const issue = await heldWords(asked.parts, (parts) => textReview.check(parts));
      const now = standing.current;
      if (!now.open) return false;
      if (now.parts === asked.parts && now.composing === asked.composing) return issue === null;
    }
  }
  async function handleCopyLink() {
    if (!open || copying || wordsHeld || mapHeld) return;
    settleMapTitle();
    setCopying(true);
    try {
      // Called before anything is awaited: the clipboard takes a write only from inside the press. The
      // switches are read as they stand once the check answered, and words changed since are checked again.
      const choices = (): MapLinkChoices => {
        const { notes, annotations, composing: typing, checked } = standing.current;
        return { notes, annotations, composing: typing, checked };
      };
      await copyMapLink(wordsCleared(), choices,
        (parts) => wordsAnswer(parts, (asked) => textReview.check(asked)));
    } finally {
      setCopying(false);
    }
  }

  async function handleExportClick() {
    if (!open || exportDisabled || exportRun.current) return;
    settleMapTitle();
    const controller = new AbortController();
    exportRun.current = controller;
    try {
      // A file carries the conversation only once it is known to fit: the press stands busy, as it
      // does while the file is written, until the check that reads so has ended.
      if (sections.conversation && available.conversation) {
        setExporting(true);
        // Read as the conversation stands at the press: a job may have added to it since the window opened.
        const fit = await conversationFits();
        if (controller.signal.aborted) return;
        if (fit !== 'fits') { setConversationUnfit(fit); return; }
      }
      onCheck?.();
      const outcome = await exportJson({ sections, notes: fileNotes ?? null }, {
        signal: controller.signal,
        checkMap: () => mapReview.check(),
        cancelMapCheck: () => mapReview.cancel(),
        checkText: (parts) => textReview.check(parts),
        confirmNotice: () => notice.request(),
        // The busy state paints before a potentially large history is serialized.
        begin: () => { setExporting(true); return afterPaint(); },
      });
      if (outcome.status === 'done') onDone();
      // No file where the conversation may not be in one: its row says why.
      else if (outcome.status === 'stopped' && outcome.conversation !== undefined) setConversationUnfit(outcome.conversation);
    } finally {
      if (exportRun.current === controller) { exportRun.current = null; setExporting(false); }
    }
  }

  // A link is not measured in the file's bytes, so its rows show no size.
  const row = ({ key, desc, hint }: RowSpec) => {
    // A conversation a file may not carry dims its row under the reason: the row's own hint speaks
    // of a map that has none.
    const unfit = key === 'conversation' && available.conversation ? conversationUnfit : null;
    // A section that does not fit in a file an import opens: the history at every depth, or the
    // conversation beside the history chosen.
    const noRoom = fit !== null && (key === 'history' ? !historyFits : key === 'conversation' && available.conversation && !fit.conversation);
    const unavailable = !sectionAvailable(key, available) || unfit !== null || noRoom;
    // Jobs of which it is unknown whether they were given on this map are in no file: the row says
    // so in place of what it holds, and in place of a map that has none.
    const leavesOut = key === 'conversation' && conversationLeavesOut();
    const says = unfit !== null ? CONVERSATION_UNFIT[unfit]
      : noRoom ? (key === 'history' ? 'export.json_history_no_room' : 'export.json_conversation_no_room')
        : leavesOut ? 'export.json_conversation_earlier' : hint;
    const sized = unfit === 'too-long' ? { size: CONVERSATION_LIMIT_MB } : noRoom ? { size: MAP_FILE_LIMIT_MB } : undefined;
    const holds = leavesOut ? 'export.json_conversation_earlier_some' : desc;
    return (
      <div key={key}>
        <SectionRow name={t(SECTION_LABELS[key])} desc={t(holds)} {...(says ? { hint: t(says, sized) } : {})}
          checked={sections[key] && !unavailable} disabled={unavailable} onToggle={() => dispatch({ type: 'toggle', key })} bytes={held ? undefined : shown?.[key]} />
        {key === 'conversation' && (
          <Expand open={unfit === 'unchecked'}>
            <ActionButton appearance="secondary" data-testid="conversation-check-again" onClick={() => setFitRun((run) => run + 1)} style={{ marginTop: 8 }}>
              {t('export.review.retry')}
            </ActionButton>
          </Expand>
        )}
      </div>
    );
  };
  const textIssue = issue && (
    <div role="alert" id={wordsNoticeId} style={rowDesc}>
      {issue === 'unavailable' ? t(!held ? 'export.review.unavailable' : attribution.locked ? 'export.review.unavailable_retry' : 'export.review.unavailable_link') : issue === 'too-long' ? t('export.review.too_long')
        : t('export.review.content', { fields: issue.fields.map(field => t(REVIEW_FIELD_LABEL[field])).join(', ') })}
      {issue === 'unavailable' && <ActionButton appearance="secondary" onClick={textReview.retry} style={{ marginTop: 8 }}>{t('export.review.retry')}</ActionButton>}
    </div>
  );
  const core = <SectionRow name={t('export.json_core')} desc={t('export.json_core_desc')} checked disabled onToggle={() => {}} bytes={held ? undefined : shown?.core} />;
  // The title and description under their switch, in the fields the picture's section has, the check's
  // notice under them. The fields share the row's flex item, so folded they add no gap.
  const notesRow = (
    <div>
      <SectionRow name={t(SECTION_LABELS.notes)} desc={t(held ? 'export.json_notes_link_desc' : 'export.json_notes_desc')} checked={sections.notes} disabled={attribution.locked}
        onToggle={() => { dispatch({ type: 'toggle', key: 'notes' }); setComposing(false); }} bytes={!held && shown ? notesBytes : undefined} />
      <Expand open={sections.notes}>
        <div onCompositionStartCapture={() => setComposing(true)} onCompositionEndCapture={() => setComposing(false)}
          style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 0 2px' }}>
          <ExportNotesFields notes={notesVal} setNotes={setMapNotes} titleLocked={attribution.titleLocked} descriptionLocked={attribution.descriptionLocked}
            checkingFields={checkingFields} refusedFields={refusedFields} reviewLabel={t('export.review.checking')} picture={false} />
          {textIssue}
        </div>
      </Expand>
    </div>
  );
  const mapStatus = <MapReviewStatus result={mapReview.result} pending={mapReview.pending} onRetry={() => { mapReview.retry(); }} />;
  const linkButton = (appearance: 'primary' | 'secondary') => (
    <ActionButton appearance={appearance} data-testid="copy-map-link" onClick={() => { void handleCopyLink(); }} disabled={!gridState || exporting || wordsHeld || mapHeld} busy={copying} {...waitsOnWords}>
      {t('delivery.copy_link')}
    </ActionButton>
  );

  if (held) {
    return (
      // The file's window with what a link carries a choice of: its rows, and the link where Export stands.
      <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
        <WindowBody contentStyle={{ display: 'flex', flexDirection: 'column', gap: ROW_GAP }}>
          <p style={{ ...rowDesc, margin: 0 }}>{t('delivery.keep_words')}</p>
          {core}
          {row({ key: 'annotations', desc: 'export.json_annotations_desc' })}
          {notesRow}
          {mapStatus}
        </WindowBody>
        <WindowFooter style={{ marginTop: TOTAL_RULE_GAP, paddingTop: 12, borderTop: `1.5px solid ${skin.line}`, rowGap: 12 }}
          cancel={<ActionButton appearance="secondary" onClick={() => { textReview.cancel(); onDone(); }}>{t('export.json_btn_cancel')}</ActionButton>}
          primary={linkButton('primary')}
        />
      </div>
    );
  }

  return (
    // One scroller holds the save options and the map check; the pretty-print and total row and, under
    // it, the buttons stand after it at the window's foot, so the window never scrolls as a whole.
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice.notice}
      <WindowBody contentStyle={{ display: 'flex', flexDirection: 'column', gap: ROW_GAP }}>
        {core}
        {row({ key: 'annotations', desc: 'export.json_annotations_desc' })}
        {notesRow}
        {conversationOffered() && row(CONVERSATION_ROW)}
        {PLAIN_ROWS.map(row)}
        <div>
          {row({ key: 'history', desc: 'export.json_history_desc' })}
          <Expand open={sections.history}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 0 4px' }}>
              <SegmentedControl<HistoryDepth>
                idPrefix="history-depth"
                value={sections.historyDepth}
                options={['all', 'recent']}
                render={(k) => (k === 'all' ? t('export.json_depth_all') : t('export.json_depth_last', { n: RECENT_HISTORY_STEPS }))}
                onChange={(depth) => dispatch({ type: 'depth', depth })}
                unavailable={(depth) => fit !== null && !fit.depths[depth]}
              />
              <span style={rowDesc}>{t('units.steps', { n: measured?.historySteps ?? 0 })}</span>
              {/* Where every step does not fit, the reason stands under the depths. */}
              <Expand open={fit !== null && !fit.depths.all && fit.depths.recent}>
                <span data-testid="history-depth-no-room" style={{ ...rowDesc, display: 'block' }}>
                  {t('export.json_depth_all_no_room', { n: RECENT_HISTORY_STEPS, size: MAP_FILE_LIMIT_MB })}
                </span>
              </Expand>
            </div>
          </Expand>
        </div>
        {LATE_ROWS.map(row)}

        {mapStatus}
      </WindowBody>
      <WindowFooter style={{ marginTop: TOTAL_RULE_GAP, paddingTop: 12, borderTop: `1.5px solid ${skin.line}`, rowGap: 12 }}
        lead={<PrettyAndTotal pretty={sections.pretty} onToggle={() => dispatch({ type: 'toggle', key: 'pretty' })} total={total} />}
        cancel={<ActionButton appearance="secondary" onClick={() => { cancelExport(); textReview.cancel(); onDone(); }}>{t('export.json_btn_cancel')}</ActionButton>}
        primary={(
          <>
            {/* Where a download may not arrive, the link stands beside the export as a second way. */}
            {placeSecondLink() && linkButton('secondary')}
            <ActionButton appearance="primary" onClick={handleExportClick} disabled={exportDisabled} busy={exporting} {...waitsOnWords}>
              {t('export.json_btn_export')}
            </ActionButton>
          </>
        )}
      />
    </div>
  );
}
