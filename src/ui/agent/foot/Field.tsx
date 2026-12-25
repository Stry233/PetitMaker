/*
 * The field: a capsule holding what goes with the words (the queued notes, the painted region and the
 * chosen pictures) and, beneath them, one textarea with its round seats. The textarea serves every route and expands into
 * a floating editor past the inline capacity; both forms share one value. Inline Enter sends;
 * modified Enter and expanded Enter insert line breaks, and an empty value with no suggestion sends nothing.
 * Suggestions are overlays: Escape drops one, Tab copies it into the value, and Send on an empty field sends it as typed. Row count is derived
 * from the value because Blink counts wrapped placeholder text in `scrollHeight`.
 */
import { type ComposerRoute, displayAgentText } from '../../../agent/panel';
import { isValidElement, useEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';
import { AnimatePresence, useIsPresent, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { Icon } from '../parts/sprite';
import { recede } from '../panel-skin';
import { text } from '../parts/text';
import { INK, INSET, MUTED, PLATE, TRACK } from '../../design/tokens';
import { cursors, font, type PwStyle } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { FIELD_INPUT_CLASS, FIELD_WRAP_CLASS } from '../../design/focus-source';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { useNameReveal } from '../../primitives/callout/use-name-reveal';
import { cssMotion, framerMotion } from '../../design/motion';
import { visualRect } from '../../design/visual-rect';
import { useObservedSize } from '../../primitives/render/use-observed-size';
import { ExpandedField, type SeatRect } from './ExpandedField';
import { useComposition } from './use-composition';
import { Disclosure } from '../../primitives/controls/Disclosure';
import { FIELD_LINE, FIELD_MAX_LINES, FIELD_RADIUS, SEAT, SEAT_STYLE, WELL_LEAD_IN, WELL_PAD } from './metrics';
import type { I18nKey } from '../../../i18n/keys';
import { useEffectEvent } from '../../primitives/render/use-effect-event';

/** Placeholder key for each routing mode, kept as literals for the i18n drift check. */
const PLACEHOLDER_KEY: Record<ComposerRoute, I18nKey> = {
  order: 'agent.composer_order',
  steer: 'agent.composer_steer',
  'gate-words': 'agent.composer_gate_words',
  'resume-note': 'agent.composer_resume_note',
};

/** Gate-words placeholder while the open question is a plan: the words guide the next plan. */
const PLAN_PLACEHOLDER_KEY = 'agent.composer_plan_words';

/** Order-route placeholder while a settled question is awaiting a reply. */
const ANSWERING_PLACEHOLDER_KEY = 'agent.composer_answer_short';

/** Placeholder while the region brush owns input. */
const MARKING_PLACEHOLDER_KEY = 'agent.composer_marking';

/** Gap between the text and the seats, also cancelled by the folded expansion door. */
const WELL_GAP = 6;

/** The capsule: what stands above the text carries its own gap below it, so the text row alone is centred. */
const WELL_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  background: INSET,
  borderRadius: FIELD_RADIUS,
  padding: WELL_PAD,
  boxSizing: 'border-box',
  boxShadow: 'none',
};

/** A capsule that takes no text recedes whole, its guidance still to be read. */
const OFF_WELL_STYLE: CSSProperties = { ...WELL_STYLE, opacity: recede.apart };

/** The rows above the text: each carries the capsule's padding under it. */
const ABOVE_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: WELL_PAD, marginBottom: WELL_PAD, minHeight: 0 };

/** The text and its seats: the seats keep to the bottom line while the text grows. */
const ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'flex-end', gap: WELL_GAP, paddingLeft: WELL_LEAD_IN - WELL_PAD, minHeight: SEAT };

const FIELD_WRAP_STYLE: CSSProperties = {
  position: 'relative',
  flex: 1,
  minWidth: 0,
  minHeight: SEAT,
  display: 'flex',
  alignItems: 'center',
};

const INPUT_STYLE: PwStyle = {
  flex: 1,
  minWidth: 0,
  background: 'none',
  border: 'none',
  outline: 'none',
  fontFamily: font.family,
  ...roleFont('field'),
  lineHeight: FIELD_LINE,
  color: INK,
  '--pw-placeholder': MUTED,
  // Remove textarea resize, baseline and empty-scrollbar defaults from the pill layout.
  resize: 'none',
  display: 'block',
  padding: 0,
  margin: 0,
};

const GHOST_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  pointerEvents: 'none',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  textOverflow: 'ellipsis',
  fontFamily: font.family,
  ...roleFont('field'),
  color: MUTED,
};

/** The caveat is the caption of the field, or of the row that stands in its place: a note, as far under it as a cell's aside stands from its block. */
export const CAVEAT_STYLE: CSSProperties = { ...text.note, margin: '8px 4px 0', textAlign: 'center' };

/** Send stands in ink once there are words to send. */
const SEND_STYLE: CSSProperties = { ...SEAT_STYLE, position: 'relative', background: INK, color: PLATE };

/** A send with nothing to send says so in the track fill and muted ink, never with a fade of its own. */
const SEND_IDLE_STYLE: CSSProperties = { ...SEAT_STYLE, position: 'relative', background: TRACK, color: MUTED, opacity: 1 };

interface FieldProps {
  route: ComposerRoute;
  /** Current suggested reply projected from the session log. */
  suggestion?: string | null;
  onSend(text: string): void;
  onDropSuggestion(): void;
  /** Terminal-fault instruction and whether it disables text submission. */
  blocked?: { key: I18nKey; off: boolean };
  /** Whether the map's region brush currently owns text input. */
  marking?: boolean;
  /** The queued notes, standing above the text while there are any. */
  notes?: ReactNode;
  /** What goes with the words besides the notes, as one row above the text: the painted region, or the pictures
   *  chosen for the next order with it. It unfolds as it arrives and folds away as it leaves, and a row of
   *  another key takes its place the same way, the one leaving as the other arrives. */
  carried?: ReactNode;
  /** The Add seat, only where a new order can be typed. */
  addSeat?: ReactNode;
  /** Takes the picture files pasted into the text; absent where the field takes none. */
  onPictureFiles?(files: readonly File[]): void;
  /** Whether something that goes with the words is still being made ready, as a chosen picture being read is:
   *  a send asked meanwhile waits for it with the words in place, the Send seat busy, and goes once it is ready. */
  preparing?: boolean;
  /** What a send held for `preparing` is asked under, as one value, or null where what is being made ready cannot
   *  go with the words. The held send stands only while the value stays as it was at the press: once it changes
   *  or is null, the send is let go, nothing is sent, the seat is at rest and the words stay for another press. */
  holds?: string | null;
  /** Whether the order-route placeholder should invite an answer to a settled question. */
  answering?: boolean;
  /** The open question is a plan, so typed words guide the next plan. */
  planning?: boolean;
  /** Reports only whether a draft has words, without lifting the draft text into panel state. */
  onDraftChange?(hasWords: boolean): void;
  /** Told the field's text as it changes. */
  onDraft?(text: string): void;
  /** External draft fill; sequence identity lets identical text be applied more than once. */
  fill?: { text: string; seq: number };
  /** Notes their job never read, waiting in the session to come back as text. */
  returned?: string;
  /** Takes the waiting notes from the session, which gives them up: each lands in one draft, once. */
  onTakeReturned?(): string | null;
  /** Imperative focus handle for actions that leave the current draft unchanged. */
  focusRef?: MutableRefObject<(() => void) | null>;
  /** Standing reminder under the well while the assistant waits for an order. */
  caveat?: string;
  /** The panel is put away: closed, folded under the dock's sheet or hidden with the interface. */
  away?: boolean;
}

export function Field({
  caveat,
  route,
  suggestion,
  onSend,
  onDropSuggestion,
  blocked,
  marking = false,
  notes,
  carried,
  addSeat,
  onPictureFiles,
  preparing = false,
  holds = '',
  answering = false,
  planning = false,
  onDraftChange,
  onDraft,
  fill,
  returned,
  onTakeReturned,
  focusRef,
  away = false,
}: FieldProps) {
  const t = useT();
  const sendName = useNameReveal(t('agent.action_send'));
  const expandName = useNameReveal(t('agent.composer_expand'));
  const reduced = useReducedMotionConfig() === true;
  const [value, setValue] = useState('');
  /** Whether the single shared field is rendered in the floating editor. */
  const [expanded, setExpanded] = useState(false);
  // The body-portaled card goes with its panel, leaving included, and its words stay in the well.
  const gone = !useIsPresent() || away;
  if (gone && expanded) setExpanded(false);
  /** Well geometry: CSS-pixel height for its seat and screen-pixel rect for the body portal. */
  const [seat, setSeat] = useState<{ height: number; rect: SeatRect } | null>(null);
  /** Whether the draft exceeds the inline line limit. */
  const [overflows, setOverflows] = useState(false);
  /** A send was asked while what goes with the words was still being made ready, and what it was asked under. */
  const [queued, setQueued] = useState(false);
  const heldUnder = useRef<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composition = useComposition();
  const wellRef = useRef<HTMLDivElement>(null);
  /** Whether focus should return to the docked field after folding. */
  const returning = useRef(false);
  const showGhost = value === '' && !!suggestion;
  // Region marking overrides fault guidance, which overrides the route placeholder.
  const placeholderKey = marking ? MARKING_PLACEHOLDER_KEY
    : blocked ? blocked.key
      : answering && route === 'order' ? ANSWERING_PLACEHOLDER_KEY
        : planning && route === 'gate-words' ? PLAN_PLACEHOLDER_KEY
          : PLACEHOLDER_KEY[route];
  /** Only the field and send button are disabled by this state. */
  const off = marking || blocked?.off === true;

  // Derive from state so submit, Escape and suggestion promotion all report consistently.
  const hasWords = value.trim() !== '';
  /** Whether Send has something to take: typed words, or the suggestion showing in an empty field. */
  const sendable = hasWords || showGhost;
  useEffect(() => { onDraftChange?.(hasWords); }, [hasWords, onDraftChange]);
  useEffect(() => { onDraft?.(value); }, [value, onDraft]);

  // Sequence identity accepts repeated text; preventScroll preserves the job-zone reading position.
  const handed = fill?.seq;
  const takeFill = useEffectEvent(() => {
    if (!fill) return;
    setValue(fill.text);
    inputRef.current?.focus({ preventScroll: true });
  });
  useEffect(() => { takeFill(); }, [handed]);

  // A returned note joins the draft on its own line instead of replacing what was typed. It stays
  // with the session while the panel is put away, since a draft does not outlive its panel.
  const takeReturned = useEffectEvent(() => {
    const text = onTakeReturned?.();
    if (text) setValue((draft) => (draft.trim() === '' ? text : `${draft}\n${text}`));
  });
  useEffect(() => { if (returned !== undefined && !gone) takeReturned(); }, [returned, gone]);

  useEffect(() => {
    if (!focusRef) return undefined;
    focusRef.current = () => inputRef.current?.focus({ preventScroll: true });
    return () => { focusRef.current = null; };
  }, [focusRef]);

  // Measure without changing the live field's height or introducing a temporary scrollbar; a width
  // change (docking, arriving controls) reflows the draft, while the height this sets is ignored.
  const measured = useRef<{ width: number; value: string; expanded: boolean } | null>(null);
  useObservedSize(() => (inputRef.current?.parentElement ? [inputRef.current.parentElement] : null), ([wrap]) => {
    const el = inputRef.current;
    if (!el || !wrap) return;
    const width = wrap.getBoundingClientRect().width;
    const last = measured.current;
    if (last && last.width === width && last.value === value && last.expanded === expanded) return;
    measured.current = { width, value, expanded };
    const line = lineBox(el);
    const wanted = value === '' ? Math.ceil(line) : draftHeight(el);
    const cap = Math.ceil(line * FIELD_MAX_LINES);
    el.style.height = `${cap > 0 ? Math.min(wanted, cap) : wanted}px`;
    const overflow = cap > 0 && wanted > cap;
    el.style.overflowY = overflow ? 'auto' : 'hidden';
    setOverflows(overflow);
  }, [value, expanded]);

  // Restore focus without moving the surrounding job-zone scroller.
  useEffect(() => {
    if (expanded || !returning.current) return;
    returning.current = false;
    if (!gone) inputRef.current?.focus({ preventScroll: true });
  }, [expanded, gone]);

  /** Measures the well and hands the shared field to the floating editor. */
  function unfold(): void {
    const el = wellRef.current;
    if (el) {
      const r = visualRect(el);
      setSeat({
        height: el.offsetHeight,
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      });
    }
    returning.current = true;
    setExpanded(true);
  }

  function submit(): void {
    // Sending is itself the yes to a suggestion still showing: it goes as typed text.
    const words = showGhost && suggestion ? suggestion.trim() : value.trim();
    if (words === '') return;
    if (preparing) { heldUnder.current = holds; setQueued(true); return; }
    if (showGhost) onDropSuggestion();
    onSend(words);
    setValue('');
  }
  // A send held for what was being made ready goes as that lands, with the words as they then stand.
  const sendQueued = useEffectEvent(() => { setQueued(false); submit(); });
  useEffect(() => {
    if (!queued) return;
    if (holds === null || holds !== heldUnder.current) setQueued(false);
    else if (!preparing) sendQueued();
  }, [queued, preparing, holds]);

  /** Pasted picture files go with the order. Pasted text is the textarea's own, also where the
   *  clipboard holds a picture of it beside the words, as a copy from a spreadsheet does. */
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>): void {
    if (e.clipboardData.getData('text/plain') !== '') return;
    const files = Array.from(e.clipboardData.files).filter((entry) => entry.type.startsWith('image/'));
    if (files.length === 0) return;
    e.preventDefault();
    onPictureFiles?.(files);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (composition.owns(e)) {
      e.stopPropagation();
      return;
    }
    if (e.key === 'Enter') {
      // A modifier changes Enter from send to newline.
      if (e.shiftKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Escape') {
      // Each Escape consumes one local layer, suggestion first, then draft; an empty field leaves it to the back key.
      if (showGhost) {
        e.preventDefault();
        e.stopPropagation();
        onDropSuggestion();
        return;
      }
      if (value !== '') {
        e.preventDefault();
        e.stopPropagation();
        setValue('');
      }
      return;
    }
    if (e.key === 'Tab' && showGhost && suggestion) {
      e.preventDefault();
      setValue(suggestion);
      onDropSuggestion();
    }
  }

  return (
    // The field has no entrance of its own: the foot's and the window's glides carry it.
    <div data-testid="field" style={{ flex: '0 0 auto' }}>
      {/* Preserve the measured well as the floating editor's morph target and layout seat. */}
      {expanded ? (
        <div
          ref={wellRef}
          data-testid="field-well"
          style={{ ...(off ? OFF_WELL_STYLE : WELL_STYLE), height: seat?.height }}
        />
      ) : (
        // The focus ring follows the visible well radius rather than the inner textarea.
        <div
          ref={wellRef}
          data-testid="field-well"
          className={FIELD_WRAP_CLASS}
          style={off ? OFF_WELL_STYLE : WELL_STYLE}
        >
          {/* What goes with the words stands inside the capsule: the foot's glide makes the notes' room, and the
              row of the region and the pictures makes and gives up its own. */}
          {notes && <div style={ABOVE_STYLE}>{notes}</div>}
          <AnimatePresence initial={false}>
            {carried ? <Disclosure key={isValidElement(carried) ? carried.key ?? 'carried' : 'carried'} spaceAfter={WELL_PAD}>{carried}</Disclosure> : null}
          </AnimatePresence>
          <div style={ROW_STYLE}>
            {/* The wrapper title exposes an ellipsized suggestion while preserving textarea pointer input. */}
            <div
              style={{ ...FIELD_WRAP_STYLE, ...(off ? { pointerEvents: 'none' } : null) }}
              {...(showGhost && suggestion ? { title: suggestion } : {})}
            >
              <textarea
                ref={inputRef}
                data-testid="field-input"
                className={`pw-search-field ${FIELD_INPUT_CLASS}`}
                rows={1}
                autoComplete="off"
                spellCheck={false}
                disabled={off}
                value={value}
                // The suggestion overlay replaces the ordinary placeholder while visible.
                placeholder={showGhost ? '' : t(placeholderKey)}
                onChange={(e) => setValue(e.target.value)}
                {...(onPictureFiles ? { onPaste } : {})}
                {...composition.bind}
                onKeyDown={onKeyDown}
                style={{
                  ...INPUT_STYLE,
                  // Field growth shares the panel height transition.
                  transition: cssMotion('panel.height', ['height'], reduced),
                  // Empty placeholder text never shows a scrollbar.
                  overflowY: overflows ? 'auto' : 'hidden',
                }}
              />
              {showGhost && (
                <span data-testid="field-ghost" aria-hidden="true" style={GHOST_STYLE}>
                  {displayAgentText(suggestion ?? '', t)}
                </span>
              )}
            </div>
            {/* Offer the expanded editor only after the draft exceeds the inline line limit. */}
            <AnimatePresence initial={false}>
              {overflows && (
                <ActionButton
                  key="door"
                  data-testid="field-expand"
                  {...expandName.bind}
                  aria-label={t('agent.composer_expand')}
                  onClick={unfold}
                  initial={reduced ? false : DOOR_FOLDED}
                  animate={DOOR_OPEN}
                  exit={DOOR_FOLDED}
                  transition={framerMotion('panel.field.unfold', reduced)}
                  style={DOOR_STYLE}
                >
                  <Icon id="pw-note" size={17} />
                  {expandName.bubble}
                </ActionButton>
              )}
            </AnimatePresence>
            {addSeat}
            <ActionButton
              data-testid="field-send"
              aria-label={t('agent.action_send')}
              {...sendName.bind}
              disabled={off}
              busy={queued}
              // With nothing to send the press does nothing, and the seat says so without leaving the tab order.
              unavailable={!sendable}
              dim="caller"
              onClick={submit}
              style={{ ...(off || !sendable ? SEND_IDLE_STYLE : SEND_STYLE), transition: cssMotion('panel.repaint', ['background-color', 'color'], reduced) }}
            >
              <Icon id="pw-send" size={18} />
              {sendName.bubble}
            </ActionButton>
          </div>
        </div>
      )}
      {caveat !== undefined && <p data-testid="agent-caveat" style={CAVEAT_STYLE}>{caveat}</p>}
      <ExpandedField
        anchor={wellRef}
        open={expanded}
        seat={seat?.rect ?? null}
        reduced={reduced}
        value={value}
        placeholder={t(placeholderKey)}
        disabled={off}
        onChange={setValue}
        {...(onPictureFiles ? { onPaste } : {})}
        onSend={() => { setExpanded(false); submit(); }}
        onClose={() => setExpanded(false)}
      />
    </div>
  );
}

/** Resolves a browser pixel line-height or expands a layout-free unitless ratio. */
function lineBox(el: HTMLElement): number {
  const style = getComputedStyle(el);
  const raw = Number.parseFloat(style.lineHeight);
  if (!Number.isFinite(raw)) return 0;
  return style.lineHeight.trimEnd().endsWith('px') ? raw : raw * (Number.parseFloat(style.fontSize) || 0);
}

/** Measure at the full text width; the live field may still be animating or scrolling. */
function draftHeight(el: HTMLTextAreaElement): number {
  const probe = document.createElement('textarea');
  probe.className = el.className;
  probe.value = el.value;
  probe.tabIndex = -1;
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = el.style.cssText;
  Object.assign(probe.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none',
    width: getComputedStyle(el).width, height: '0px', minHeight: '0px',
    overflow: 'hidden', transition: 'none', top: '0px', left: '0px',
  });
  el.parentElement!.appendChild(probe);
  const measured = probe.scrollHeight;
  probe.remove();
  const line = lineBox(el);
  return line > 0 ? Math.ceil(Math.max(1, Math.round(measured / line)) * line) : measured;
}

/** The expansion door, a quiet seat beside Send: its width animates, and zero padding lets it collapse completely. */
const DOOR_STYLE: CSSProperties = {
  ...SEAT_STYLE, background: 'transparent', color: INK, cursor: cursors.clickable, overflow: 'hidden', padding: 0,
};

/** Folded door cancels its adjacent flex gap so it occupies no horizontal space. */
const DOOR_FOLDED = { width: 0, marginLeft: -WELL_GAP, opacity: 0 } as const;
const DOOR_OPEN = { width: SEAT, marginLeft: 0, opacity: 1 } as const;
