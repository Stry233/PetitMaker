import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import type { DesignNotes } from '../../../core/model/design-notes';
import { pressAndAwait, pressCommand } from '../../../editor/commands/run';
import { useT } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { designNotesRefused, designNotesUnanswered, onTextVerdicts, shownDesignNotes, textVerdictsVersion } from '../../../state/text-check/text-verdicts';
import { waapiTiming } from '../../design/motion';
import { INK, MUTED } from '../../design/tokens';
import { Disclosure } from '../../primitives/controls/Disclosure';
import { Pill } from '../../primitives/controls/Pill';
import { useSizeGlide } from '../../primitives/motion/use-size-glide';
import { PANEL_GAP } from '../panel-skin';
import { ACTION_ROW } from '../parts/actions';
import { useAskFirst } from '../parts/ask-first';
import { Fold } from '../parts/Fold';
import { Cell } from '../parts/Cell';
import { ModelProse } from '../parts/model-prose';
import { Icon } from '../parts/sprite';
import { FIGURES, text } from '../parts/text';
import { THOUGHT_LINE } from '../parts/ThoughtStream';

/** The lines of the notes the cell shows at rest: the newest job's order and the start of its closing words. */
const REST_LINES = 5;

/** An order, as its author's own words: set off by a rule at its side. */
const ORDER: CSSProperties = { ...text.body, color: INK, paddingLeft: 10, borderLeft: `2px solid ${MUTED}`, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };

/** A number for each notes object a map was opened with: another map's notes are another cell. */
const NOTES_IDS = new WeakMap<DesignNotes, number>();
let lastNotesId = 0;
const notesId = (notes: DesignNotes | undefined): number => {
  if (!notes) return 0;
  if (!NOTES_IDS.has(notes)) NOTES_IDS.set(notes, ++lastNotesId);
  return NOTES_IDS.get(notes)!;
};

/** How `map`'s design notes stand with the text check now. */
const standingOf = (map: Parameters<typeof shownDesignNotes>[0]) => ({
  id: notesId(map?.designNotes), held: map?.designNotes?.jobs.length ?? 0,
  shown: shownDesignNotes(map), refused: designNotesRefused(map), unread: designNotesUnanswered(map),
});

/** The design notes the open map was opened with: `held` says the map holds some, `shown` is their
 *  text once the text check approved every text of them, `refused` that it refused one, and
 *  `unread` that it could not finish reading one; read again as the map's notes change and as the
 *  check answers. */
function useDesignNotes(): ReturnType<typeof standingOf> {
  const map = useEditorStore((s) => s.gridState);
  const epoch = useEditorStore((s) => s.mapNotesEpoch);
  const verdicts = useSyncExternalStore(onTextVerdicts, textVerdictsVersion);
  // The notes leave the map in place, which `epoch` tells; a verdict changes what may be shown.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => standingOf(map), [map, epoch, verdicts]);
}

/**
 * The design notes a shared map brought, as one cell: whose they are, the newest job's order and
 * the start of the assistant's closing words, all of them from the control under them, and the
 * control that removes them. The line under the cell says where they go while they stay. Notes the
 * check has not approved stand as the same cell without their text, which says whether they wait for
 * the check or did not pass it, so that what a map brought can always be removed. Nothing stands for
 * a map without notes. The cell unfolds into a body already in view when a map brings notes and folds
 * away when they are removed, as a part of the panel's settings does; the gap after it is part of
 * what moves, so the rows under it travel once.
 */
export function DesignNotesCell({ focusField }: {
  /** Puts the keyboard in the panel's field: where focus goes when the control that held it leaves and nothing of the cell stays to take it. */
  focusField?: () => void;
}) {
  const { id, held, shown, refused, unread } = useDesignNotes();
  return (
    <AnimatePresence initial={false}>
      {held > 0 ? (
        <Disclosure key="design-notes" testId="design-notes-seat" spaceAfter={PANEL_GAP} style={{ marginBottom: -PANEL_GAP }}>
          {/* Another map's notes are a cell of their own: no reading in hand and no opened fold carries over. */}
          <Notes key={id} held={held} notes={shown} refused={refused} unread={unread} {...(focusField ? { focusField } : {})} />
        </Disclosure>
      ) : null}
    </AnimatePresence>
  );
}

/** A control that joins a row of actions already standing: with `play` it grows to its width and fades in where
 *  it stands, on the element's own animation, and the row's gap after it arrives with it, so the control beside
 *  it travels once and nothing in the row jumps. */
function Joining({ play, children }: { play: boolean; children: ReactNode }) {
  const reduced = useReducedMotionConfig() === true;
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!play || reduced || !el || typeof el.animate !== 'function') return;
    el.animate([
      { width: '0px', marginRight: `-${ACTION_ROW.gap}px`, opacity: 0, overflow: 'hidden' },
      { width: `${el.offsetWidth}px`, marginRight: '0px', opacity: 1, overflow: 'hidden' },
    ], waapiTiming('panel.repaint'));
    // Only the arrival plays: what `play` and the reader's motion setting are later changes nothing that stands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <span ref={ref} style={{ display: 'inline-flex' }}>{children}</span>;
}

/** The cell itself, of what it is given: a cell that is leaving keeps the notes it held. */
function Notes({ held, notes, refused, unread, focusField }: {
  held: number; notes: DesignNotes | null; refused: boolean; unread: boolean; focusField?: () => void;
}) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  // What the check says of the notes changes what the cell holds: its height travels, and what it holds now fades in where it stands.
  const standing = notes ? 'shown' : refused ? 'refused' : 'withheld';
  const { ref: root, gliding } = useSizeGlide<HTMLDivElement>({ axis: 'height', motionId: 'panel.detail.unfold', change: standing });
  // The cell arrives whole; what takes another's place in it fades in on the element's own animation, since a
  // cell that stood when its presence mounted hands Framer's `initial` to nothing under it.
  const page = useRef<HTMLDivElement>(null);
  const sent = useRef<HTMLDivElement>(null);
  const stood = useRef(standing);
  useLayoutEffect(() => {
    if (stood.current === standing) return;
    stood.current = standing;
    if (reduced) return;
    for (const el of [page.current, sent.current]) el?.animate?.([{ opacity: 0 }, { opacity: 1 }], waapiTiming('panel.repaint'));
  }, [standing, reduced]);
  /** Focus that a leaving control held goes to the cell's Remove where it stays, else to its fold's control, else to the panel's field: never to the body. */
  const rehome = (): void => {
    const cell = root.current;
    const next = cell?.closest('[inert]') ? null
      : cell?.querySelector<HTMLElement>('[data-testid="design-notes-remove"]') ?? cell?.querySelector<HTMLElement>('[data-testid="design-notes-fold-toggle"]');
    if (next) next.focus({ preventScroll: true });
    else focusField?.();
  };
  const unfocused = (): boolean => document.activeElement === null || document.activeElement === document.body;
  const [checking, setChecking] = useState(false);
  const pressedCheck = useRef(false);
  const checkAgain = (): void => {
    pressedCheck.current = true;
    setChecking(true);
    void pressAndAwait('map.design_notes_check').finally(() => setChecking(false));
  };
  const offered = notes === null && !refused && (unread || checking);
  useLayoutEffect(() => {
    if (offered || !pressedCheck.current) return;
    pressedCheck.current = false;
    if (unfocused()) rehome();
    // `rehome` reads the cell as it stands after the control left.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered]);
  // A control that joins the cell after it stood fades in where it stands; one the cell arrives with does not.
  const seated = useRef(false);
  useEffect(() => { seated.current = true; }, []);
  const remove = useAskFirst('design-notes-remove', {
    title: t('agent.design_notes_remove_title'), message: t('agent.design_notes_remove_message'), actLabel: t('agent.design_notes_remove'),
    help: 'agent-run',
    // The cell leaves with its Remove, which the closing question would hand focus back to.
    onConfirm: () => { pressCommand('map.design_notes_remove'); requestAnimationFrame(() => { if (unfocused() || root.current?.contains(document.activeElement)) rehome(); }); },
  });
  const heading = (
    <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8, rowGap: 2 }}>
      <span style={{ ...text.label, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: MUTED, display: 'inline-flex' }}><Icon id="pw-note" size={15} /></span>
        {t('export.design_notes')}
      </span>
      <span data-testid="design-notes-count" style={{ ...text.note, ...FIGURES }}>{t('agent.history_count', { n: held })}</span>
      <span style={text.note}>{t('agent.design_notes_from')}</span>
    </div>
  );
  return (
    <div ref={root} data-testid="design-notes" {...(notes ? {} : { 'data-withheld': '' })} style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 8, ...(gliding ? { overflow: 'hidden' } : {}) }}>
      <Cell testId="design-notes-cell" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {heading}
        {notes ? (
          <div key="shown" ref={page} data-testid="design-notes-page">
            <Fold
              testId="design-notes-fold" restLines={REST_LINES} surface="inset" more={t('agent.design_notes_show')} less={t('agent.design_notes_hide')}
              actions={<><Pill {...remove.control} variant="quiet" on="inset">{t('agent.design_notes_remove')}</Pill>{remove.card}</>}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {notes.jobs.map((job, index) => (
                  <div key={index} data-testid="design-notes-job" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {job.order !== '' ? <div style={ORDER}>{job.order}</div> : null}
                    {job.summary !== '' ? <ModelProse text={job.summary} style={{ ...text.body, lineHeight: `${THOUGHT_LINE}px` }} /> : null}
                  </div>
                ))}
              </div>
            </Fold>
          </div>
        ) : (
          <div key={standing} ref={page} data-testid="design-notes-page" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div data-testid="design-notes-withheld" style={text.body}>{t(refused ? 'agent.design_notes_refused' : 'agent.design_notes_withheld')}</div>
            <div style={ACTION_ROW}>
              {/* A check that could not finish is run again only when asked; the control stands while that reading runs. */}
              {offered ? (
                <Joining play={seated.current}>
                  <Pill variant="quiet" on="inset" busy={checking} onClick={checkAgain} data-testid="design-notes-check">{t('export.review.retry')}</Pill>
                </Joining>
              ) : null}
              <Pill {...remove.control} variant="quiet" on="inset">{t('agent.design_notes_remove')}</Pill>
              {remove.card}
            </div>
          </div>
        )}
      </Cell>
      {notes ? <div ref={sent} data-testid="design-notes-sent" style={{ ...text.note, textAlign: 'center' }}>{t('agent.design_notes_sent')}</div> : null}
    </div>
  );
}
