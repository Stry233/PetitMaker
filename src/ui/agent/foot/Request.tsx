import { useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import type { AskRecord, JobView, RepairAct, TakeBackFacts } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { presence } from '../../design/motion';
import { visuallyHidden } from '../../design/styles';
import { requestCellKey, type Request as RequestData } from '../derive/request';
import { troubleSentence } from '../derive/repair';
import type { GateReply } from '../panel-shell-props';
import { PANEL_GAP } from '../panel-skin';
import { CellAnnounce } from '../parts/ActionCell';
import { ConnectRequest } from './ConnectRequest';
import { FootGliding } from './Foot';
import { ErrorRequest, HeldRequest } from './HeldRequest';
import { JobRequest } from './JobRequest';
import { QuestionRequest } from './QuestionRequest';
import { rewindAction } from './rewind';
import { CallerWaitRequest, NoticeRequest, RetryRequest } from './WaitRequest';

/** What the request's actions run: each is the session's own verb for it. */
interface RequestVerbs {
  onGateAnswer(gateId: string, reply: GateReply): void;
  onResume?(): void;
  /** Ends the held job where it stands. */
  onEnd(): void;
  onRetryNow?(): void;
  onRepair(act: RepairAct): void;
  /** A storage notice's answer. */
  onStorage(act: RepairAct): void;
  /** Rewinds the whole of a job. */
  onRewind?(job: JobView): void;
  /** Clears a past job's record. */
  onForget?(orderSeq: number): void;
  /** Leaves the past job open in the body. */
  onBack(): void;
  /** Opens key entry, or restores the key removed under a job. */
  onUseKey(): void;
  /** Opens the pairing step of an agent outside the app, where the edition connects one. */
  onOutside?(): void;
  /** Ends the running job of an agent outside the app, which nobody is left to continue. */
  onStop?(): void;
}

/**
 * Tells `onShort` how many px of the standing cell's words its room does not show: a cell in less room
 * than it needs keeps its actions and scrolls its words, so what they scroll by is what the window is
 * short of. It reads on every commit, before the foot's glide sets off (a child's effects run first),
 * and as the foot's size changes; a glide holds the foot at a height that is not its own, so while one
 * flies the reading waits for it to land. The ref it answers goes on a node that stays in the foot.
 */
function useShortfall(standing: boolean, onShort: ((px: number) => void) | undefined): RefObject<HTMLSpanElement> {
  const mark = useRef<HTMLSpanElement>(null);
  const facts = useRef({ standing, onShort, waits: false });
  facts.current.standing = standing;
  facts.current.onShort = onShort;
  const read = useRef((): void => {
    const now = facts.current;
    const foot = mark.current?.parentElement;
    if (!foot || !now.onShort) return;
    if (!now.standing) { now.onShort(0); return; }
    const glides = foot.getAnimations?.() ?? [];
    if (glides.length > 0) {
      if (now.waits) return;
      now.waits = true;
      void Promise.allSettled(glides.map((glide) => glide.finished)).then(() => { now.waits = false; read.current(); });
      return;
    }
    // A cell on its way out stands before the one arriving.
    const cells = foot.querySelectorAll<HTMLElement>('[data-testid="request"]');
    let short = 0;
    for (const words of cells[cells.length - 1]?.querySelectorAll<HTMLElement>('[data-scroll-viewport]') ?? []) {
      short += Math.max(0, words.scrollHeight - words.clientHeight);
    }
    now.onShort(short);
  });
  useLayoutEffect(() => { read.current(); });
  useLayoutEffect(() => {
    const foot = mark.current?.parentElement;
    if (!foot || !standing || typeof ResizeObserver === 'undefined') return undefined;
    const sizes = new ResizeObserver(() => read.current());
    sizes.observe(foot);
    return () => sizes.disconnect();
  }, [standing]);
  return mark;
}

/**
 * The foot's request cell: what is asked of the user now, swapped as the request changes, or turned
 * in place between the questions of one round. Nothing
 * stands here while nothing is asked. Every request fades in and out, a cell also grows into place,
 * and one in less room than it needs keeps its actions whole while the rest of it scrolls; the
 * field below stays whole.
 */
export function Request({ request, demoted, takeBack, gatePicture, onShort, verbs }: {
  request: RequestData | null;
  /** Words wait in the field, so a question's primary steps down. */
  demoted: boolean;
  /** The live facts a rewind is read against. */
  takeBack: TakeBackFacts;
  gatePicture?(ask: AskRecord): ReactNode;
  /** Told how many px of the standing cell's words its room does not show, and 0 where it shows them all or nothing stands. */
  onShort?(px: number): void;
  verbs: RequestVerbs;
}) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  const travelling = useContext(FootGliding);
  const mark = useShortfall(request !== null, onShort);
  // The sentence of the request that stands, for a screen reader; the cells' buttons are not read out with it.
  const [spoken, setSpoken] = useState('');
  if (request === null && spoken !== '') setSpoken('');
  const rewind = (job: JobView | undefined) =>
    (job && verbs.onRewind ? rewindAction(t, job, takeBack, verbs.onRewind) : null);
  const cell = ((): ReactNode => {
    if (request === null) return null;
    switch (request.kind) {
      case 'past':
        return (
          <JobRequest
            job={request.job}
            rewind={rewind(request.job)}
            onBack={verbs.onBack}
            {...(verbs.onForget ? { onForget: verbs.onForget } : {})}
          />
        );
      case 'connect':
        return (
          <ConnectRequest
            onUseKey={verbs.onUseKey}
            {...(verbs.onOutside ? { onOutside: verbs.onOutside } : {})}
            {...(request.under ? { title: t(troubleSentence(request.under).key) } : {})}
          />
        );
      case 'question':
        return (
          <QuestionRequest
            ask={request.ask}
            following={request.following}
            {...(request.round ? { round: request.round } : {})}
            demoted={demoted}
            outside={request.outside === true}
            picture={gatePicture?.(request.ask)}
            onAnswer={(reply) => verbs.onGateAnswer(request.ask.gateId, reply)}
          />
        );
      case 'held':
        return (
          <HeldRequest
            job={request.job}
            {...(request.by ? { by: request.by } : {})}
            rewind={rewind(request.job)}
            {...(verbs.onResume ? { onResume: verbs.onResume } : {})}
            onEnd={verbs.onEnd}
          />
        );
      case 'error':
        return (
          <ErrorRequest
            notice={request.notice}
            {...(request.job ? { job: request.job } : {})}
            rewind={rewind(request.job)}
            onRepair={verbs.onRepair}
          />
        );
      case 'caller-wait':
        return <CallerWaitRequest job={request.job} onEnd={() => verbs.onStop?.()} />;
      case 'retry':
        return <RetryRequest retry={request.retry} {...(verbs.onRetryNow ? { onRetryNow: verbs.onRetryNow } : {})} />;
      case 'notice':
        return <NoticeRequest cls={request.cls} onAction={verbs.onStorage} />;
      case 'finished':
        return <JobRequest job={request.job} rewind={rewind(request.job)} />;
    }
  })();
  return (
    <CellAnnounce.Provider value={setSpoken}>
      <span ref={mark} data-testid="request-spoken" role="status" style={visuallyHidden}>{spoken}</span>
      <AnimatePresence initial={false} mode="popLayout">
        {cell !== null && (
          <motion.div
            key={requestCellKey(request)}
            data-testid="request"
            data-request={request?.kind}
            {...presence('panel.zone.swap', { opacity: 0 }, { reduced })}
            // Clipped to its own box only while the foot travels: an arriving cell has less room than its actions then, and would draw them over the field.
            style={{ flex: '0 1 auto', minHeight: 0, ...(travelling ? { overflow: 'hidden' } : {}), display: 'flex', flexDirection: 'column', marginBottom: PANEL_GAP }}
          >
            {cell}
          </motion.div>
        )}
      </AnimatePresence>
    </CellAnnounce.Provider>
  );
}
