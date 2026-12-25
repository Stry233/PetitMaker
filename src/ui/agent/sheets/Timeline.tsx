/*
 * A record as it happened: a rail of turns, each with when it came on the job's clock, what the model
 * said to itself and what it then did, and between them the plan's stages, the questions, the marks and the
 * points a rewind returns to.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { displayAgentText, type JobView, type TakeBackFacts } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import { INK, MUTED, PLATE, TRACK } from '../../design/tokens';
import { fmtClock } from '../derive/clock';
import type { JobHelper } from '../derive/helpers';
import { startRun } from '../derive/steps';
import { itemsAfterPoint, type Beat, type RecordMark, type TimelineItem } from '../derive/timeline';
import { recede } from '../panel-skin';
import { Arrive } from '../parts/Arrive';
import { Disc } from '../parts/Disc';
import { Fold } from '../parts/Fold';
import { HelperPill } from '../parts/HelperPill';
import { Stamp } from './Stamp';
import { skillTitle } from './skill-title';
import type { IconId } from '../parts/sprite';
import { FIGURES, ONE_LINE, text } from '../parts/text';
import { THOUGHT_LINE, ThoughtStream } from '../parts/ThoughtStream';
import { RewindPoint } from './RewindPoint';
import { Saw } from '../parts/Saw';
import { StepChip } from './StepChip';
import { Verdict } from './Verdict';

/** The time column's width and the rail's, in px. */
const TIME_W = 36;
const RAIL_W = 16;
/** A turn's reasoning at rest, and the reasoning still arriving, in lines. */
const REASONING_LINES = 3;
const LIVE_LINES = 4;

/** The steps of a turn stand in one row that wraps. */
const CHIP_ROW = { display: 'flex', flexWrap: 'wrap', gap: 6 } as const;

/** A turn's items as its rows: each run of steps next to one another shares a row, and every other item has its own. */
function rowsOf(items: readonly TimelineItem[]): TimelineItem[][] {
  const rows: TimelineItem[][] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (item.kind === 'steps' && last?.[0]?.kind === 'steps') last.push(item);
    else rows.push([item]);
  }
  return rows;
}

const STAMP: Record<JobView['stamps'][number]['kind'], { icon: IconId; key: I18nKey }> = {
  compaction: { icon: 'pw-compress', key: 'agent.record_compaction' },
  damper: { icon: 'pw-rotate', key: 'agent.record_damper' },
  interrupted: { icon: 'pw-pause', key: 'agent.record_interrupted' },
};

/** What the record needs to offer a rewind at its checkpoints. */
export interface RecordRewind {
  job: JobView;
  facts: TakeBackFacts;
  onRewind?(job: JobView, index: number): void;
}

function MarkLine({ item }: { item: RecordMark }) {
  const t = useT();
  switch (item.mark) {
    case 'plan-revised': return <Stamp icon="pw-plan">{t('agent.record_plan_revised', { n: item.stages })}</Stamp>;
    case 'playbook': return <Stamp icon="pw-skill">{t('agent.record_playbook', { title: displayAgentText(skillTitle(item.skill, t), t) })}</Stamp>;
    case 'note': return <Stamp icon="pw-note">{t('agent.steer_noted', { text: item.text })}</Stamp>;
    case 'refusal': return <Stamp icon="pw-note">{item.text}</Stamp>;
    default: return <Stamp icon={STAMP[item.mark].icon}>{t(STAMP[item.mark].key)}</Stamp>;
  }
}

/** A turn's reasoning as the model wrote it. */
function Reasoning({ words, chars }: { words: string; chars: number }) {
  const t = useT();
  const count = useMemo(() => words.replace(/\s+/g, '').length, [words]);
  return (
    <>
      <Fold testId="record-reasoning" words={words} restLines={REASONING_LINES} more={t('agent.reasoning_more', { n: count })} less={t('agent.says_less')} />
      {/* A reloaded record keeps only the start of a long turn. */}
      {chars > words.length ? <span style={text.note}>{t('agent.thoughts_excerpt')}</span> : null}
    </>
  );
}

export function Timeline({ beats, moving = false, helpers = [], rewind, onOpenHelper }: {
  beats: readonly Beat[];
  /** The record's job or helper proceeds, so a step at work plays. */
  moving?: boolean;
  helpers?: readonly JobHelper[];
  rewind?: RecordRewind;
  onOpenHelper?(callId: string): void;
}) {
  const t = useT();
  /** The checkpoint a rewind is being asked about: every step after it previews as discarded. */
  const [asked, setAsked] = useState<number | null>(null);
  const askAt = useCallback((index: number) => (asking: boolean) => setAsked((was) => (asking ? index : was === index ? null : was)), []);
  const discarded = useMemo(() => itemsAfterPoint(beats, asked), [beats, asked]);
  if (beats.length === 0) return <div data-testid="record-empty" style={text.note}>{t('agent.steps_none')}</div>;

  const draw = (item: TimelineItem): ReactNode => {
    const discarding = discarded.has(item.key);
    const fade = discarding ? { opacity: recede.apart } : undefined;
    switch (item.kind) {
      case 'steps': return (
        <div key={item.key} data-preview={discarding} style={{ ...fade, maxWidth: '100%', minWidth: 0 }}>
          <StepChip run={item.run} moving={moving} />
        </div>
      );
      case 'look': return <div key={item.key} data-preview={discarding} style={fade}><Saw src={item.src} words={t('agent.op_view_alt')} testId="record-look" taken={item.taken} /></div>;
      case 'helper': {
        const helper = helpers.find((entry) => entry.callId === item.op.callId);
        if (!helper || !onOpenHelper) {
          return <div key={item.key} data-preview={discarding} style={fade}><StepChip run={startRun(item.op, false)} moving={moving} /></div>;
        }
        return (
          <div key={item.key} data-preview={discarding} style={fade}>
            <HelperPill helper={helper} testId="record-helper" onOpen={onOpenHelper} />
          </div>
        );
      }
      case 'ask': {
        const picked = item.ask.picked === undefined ? undefined : item.ask.options?.[item.ask.picked]?.cap;
        // The user's own answer to a question the job put stands under it, as a taken option's caption does.
        const typed = item.ask.scope === 'ask' && item.ask.answeredBy === 'typed' ? item.ask.words : undefined;
        return (
          <div key={item.key} data-testid="record-ask" style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
            <span style={{ ...text.body, color: INK }}>{displayAgentText(item.ask.summary, t)}</span>
            {picked !== undefined ? <span style={text.note}>{displayAgentText(picked, t)}</span> : null}
            {typed !== undefined ? <span data-testid="record-ask-words" style={text.note}>{typed}</span> : null}
            <Verdict ask={item.ask} />
          </div>
        );
      }
      case 'mark': return <div key={item.key} data-testid="record-mark" data-mark={item.mark}><MarkLine item={item} /></div>;
      case 'point': return rewind ? (
        <RewindPoint
          key={item.key} job={rewind.job} index={item.index} facts={rewind.facts}
          {...(rewind.onRewind ? { onRewind: rewind.onRewind } : {})} onAskChange={askAt(item.index)}
        />
      ) : null;
    }
  };

  return (
    <div data-testid="record-timeline" style={{ position: 'relative' }}>
      <span aria-hidden style={{ position: 'absolute', left: TIME_W + 10 + RAIL_W / 2 - 1, top: 8, bottom: 8, width: 2, borderRadius: 1, background: TRACK }} />
      <AnimatePresence initial={false}>
        {beats.map((beat) => {
          const words = beat.turn?.text?.trim() ?? '';
          const time = beat.turn ? fmtClock(beat.turn.at / 1000) : null;
          const thought = beat.turn && beat.turn.ms > 0 ? fmtClock(beat.turn.ms / 1000) : null;
          const acted = beat.items.some((item) => item.kind === 'steps' || item.kind === 'look' || item.kind === 'helper');
          return (
            <Arrive key={beat.key} testId="record-beat" style={{ position: 'relative' }}>
              {beat.heading ? (
                <div data-testid="record-stage" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0 10px' }}>
                  <span style={{ width: TIME_W, flex: 'none' }} />
                  <Disc size={RAIL_W} fill={INK} ink={PLATE} style={{ position: 'relative' }}>{beat.heading.index + 1}</Disc>
                  <span title={beat.heading.label} style={{ ...text.label, flex: 1, minWidth: 0, ...ONE_LINE }}>{beat.heading.label}</span>
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', paddingBottom: 14 }}>
                <span {...(thought !== null ? { title: t('agent.thought_mark', { t: thought }) } : {})} style={{ ...text.note, width: TIME_W, flex: 'none', textAlign: 'right', lineHeight: `${THOUGHT_LINE}px`, ...FIGURES }}>{time ?? ''}</span>
                <span style={{ position: 'relative', width: RAIL_W, height: THOUGHT_LINE, flex: 'none', display: 'grid', placeItems: 'center' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: acted ? INK : PLATE, boxShadow: `0 0 0 2px ${acted ? PLATE : MUTED}` }} />
                </span>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {words !== '' && beat.turn ? <Reasoning words={words} chars={beat.turn.chars} /> : null}
                  {beat.live !== undefined ? <div style={{ alignSelf: 'stretch' }}><ThoughtStream words={beat.live} lines={LIVE_LINES} streaming /></div> : null}
                  {rowsOf(beat.items).map((row) => (row.length === 1 && row[0]!.kind !== 'steps'
                    ? draw(row[0]!)
                    : <div key={row[0]!.key} style={CHIP_ROW}>{row.map(draw)}</div>))}
                </div>
              </div>
            </Arrive>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
