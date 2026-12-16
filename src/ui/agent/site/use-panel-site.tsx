/*
 * The column's half of the site: the kept pictures, the helpers the map marks as their tags show them, and
 * the picture elements the panel's body is handed.
 */
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { displayAgentText, toolVerbKey, type JobView, type PanelView } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import type { Translate } from '../../../i18n/keys';
import { atWork, HELPER_MARK, HELPER_WORD, type JobHelper } from '../derive/helpers';
import type { PanelPictureProps } from '../panel-shell-props';
import { useTransient } from '../../primitives/motion/use-transient';
import { hasSite, LiveSite, PastSite, ResultSite } from './sites';
import type { SiteHelper } from './site';
import { useSitePictures } from './use-site-pictures';

/** How long a helper that failed keeps its tag and its area on the map, which say so, in ms. */
const FAILED_HOLD_MS = 6000;

const NONE: readonly string[] = [];

/** The helpers the map marks, as their tags show them: those at work and those `kept` names, each
 *  with the number and the mark the panel gives it. */
export function siteHelpers(helpers: readonly JobHelper[], t: Translate, kept: readonly string[] = NONE): SiteHelper[] {
  return helpers.filter((helper) => atWork(helper.view) || kept.includes(helper.callId)).map(({ callId, ordinal, view }) => ({
    id: callId, ordinal, box: view.area, state: HELPER_MARK[view.state],
    label: displayAgentText(view.label, t),
    // A step is named only while it runs: a helper waiting for its turn at the map holds one it has not begun.
    doing: t(view.state === 'working' && view.doing ? toolVerbKey(view.doing) : HELPER_WORD[view.state]),
  }));
}

/** The helpers that failed while the map marked them, each for a moment after, so its place says
 *  what became of it before it clears. */
function useJustFailed(briefed: readonly JobHelper[]): readonly string[] {
  const failed = useTransient<readonly string[]>(FAILED_HOLD_MS);
  const working = useRef<ReadonlySet<string>>(new Set());
  const held = useRef(failed.value);
  held.current = failed.value;
  // A helper at work at the last commit that has failed is kept in this render, before its hold starts.
  const fell = briefed.filter((helper) => helper.view.state === 'failed' && working.current.has(helper.callId)).map((helper) => helper.callId).join(' ');
  const { show } = failed;
  useEffect(() => {
    if (fell !== '') show([...(held.current ?? NONE), ...fell.split(' ')]);
    working.current = new Set(briefed.filter((helper) => atWork(helper.view)).map((helper) => helper.callId));
  }, [briefed, fell, show]);
  return useMemo(() => [...(failed.value ?? NONE), ...(fell === '' ? NONE : fell.split(' '))], [failed.value, fell]);
}

/** What the column mounts of the site. `cover` is the panel's own box, which hides the map under it. */
export function usePanelSite({ view, restored, helpers: briefed, cover }: {
  view: PanelView;
  restored: boolean;
  /** The helpers of the job in hand (`derive/helpers.ts:jobHelpers`). */
  helpers: readonly JobHelper[];
  cover: RefObject<Element | null>;
}): { pictures: Pick<PanelPictureProps, 'liveSite' | 'resultSite' | 'pastSite'>; helpers: readonly SiteHelper[] } {
  const kept = useSitePictures(view, restored);
  const t = useT();
  const failed = useJustFailed(briefed);
  const helpers = useMemo(() => siteHelpers(briefed, t, failed), [briefed, t, failed]);
  const working = useMemo(() => briefed.map((helper) => helper.view).filter(atWork), [briefed]);
  const pictures = useMemo(() => ({
    liveSite: (job: JobView, gap = 0) => (hasSite(job, working) ? <LiveSite job={job} helpers={helpers} working={working} cover={cover} gap={gap} /> : null),
    resultSite: (job: JobView) => (hasSite(job) ? <ResultSite job={job} pictures={kept} /> : null),
    pastSite: (job: JobView, rewound: boolean) => <PastSite job={job} rewound={rewound} pictures={kept} />,
  }), [kept, helpers, working, cover]);
  return { pictures, helpers };
}
