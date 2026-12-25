/**
 * The map check a map link passes: the check an export of the map file runs
 * (`review/edition-review.ts:liveMapCheck`), over the live map and, where the link carries them, its
 * planning annotations. A window offering the link runs that check as it opens and holds the link
 * while it runs or holds the map, so its press reads the window's verdict (`WindowMapCheck`); a
 * verdict the page reached on the same pictures stands (`knownMapReview`); only a press with neither,
 * as the download notice's, or one whose map changed under it, runs a check of its own and waits on it.
 */
import { mapRevisionOf } from '../../../core/model/grid-model';
import { useEditorStore } from '../../../state/store';
import { automaticExportReview, liveMapCheck } from '../../review/edition-review';
import type { MapReview } from '../../review/map-review';
import { mapReviewKey } from '../../review/map-session';

/** What the check says of a link: it may go; a finding holds it; the check could not finish, and it
 *  goes as an export goes then; or the check was stopped, and nothing goes. */
export type LinkMapVerdict = 'clear' | 'blocked' | 'unfinished' | 'stopped';

/** The pictures a check reads: the map and the key of its revision and notes (`mapReviewKey`). */
interface Subject { map: object; key: string; annotations: boolean }

/** The map check a window runs over the pictures its link carries and shows in its check line: its
 *  verdict on `map` under `key` (`map-session.ts:mapReviewKey`), null while it has none. */
export interface WindowMapCheck { map: object | null; key: string; status: MapReview['status'] | null }

/** The window's verdict where it was reached on exactly `subject`'s pictures, else null. */
function windowVerdict(check: WindowMapCheck | null | undefined, subject: Subject): LinkMapVerdict | null {
  if (!check?.status || check.map !== subject.map || check.key !== subject.key) return null;
  return check.status === 'blocked' ? 'blocked' : check.status === 'clear' ? 'clear' : 'unfinished';
}

/** The checks on their way. */
const runs = new Set<{ subject: Subject; controller: AbortController; verdict: Promise<LinkMapVerdict> }>();
/** Counts the stops, so a press that began before one lets nothing go. */
let stops = 0;
/** The pictures a check of this window could not finish on: the link goes on them as the export does,
 *  and a press again, as after a copy the engine refused for coming too late, waits on no new check. */
let unfinished: Subject | null = null;

/** The live map's pictures with or without its annotations; null with no map or no check in this edition. */
function subjectOf(annotations: boolean): Subject | null {
  if (!automaticExportReview || !liveMapCheck) return null;
  const { gridState: map, annotationsEpoch } = useEditorStore.getState();
  if (!map) return null;
  return { map, annotations, key: mapReviewKey({ revision: mapRevisionOf(map), notes: annotations ? annotationsEpoch : null, illustration: null }) };
}

const same = (a: Subject | null, b: Subject | null): boolean => a === b || (!!a && !!b && a.map === b.map && a.key === b.key);

/** The verdict on `subject`: the one the page reached, the check on its way, or a new check. */
function verdictOn(subject: Subject): Promise<LinkMapVerdict> {
  const check = liveMapCheck!;
  const known = check.known(subject);
  if (known) return Promise.resolve(known.status === 'blocked' ? 'blocked' : 'clear');
  if (same(unfinished, subject)) return Promise.resolve('unfinished');
  for (const run of runs) if (same(run.subject, subject)) return run.verdict;
  const controller = new AbortController();
  const verdict = check.review({ illustration: false, annotations: subject.annotations }, controller.signal, { map: subject.map, key: subject.key })
    .then((review): LinkMapVerdict => (review.status === 'blocked' ? 'blocked' : review.status === 'clear' ? 'clear' : 'unfinished'), (): LinkMapVerdict => 'stopped');
  const run = { subject, controller, verdict };
  runs.add(run);
  void verdict.then((reached) => {
    runs.delete(run);
    if (reached === 'unfinished' && !controller.signal.aborted) unfinished = subject;
  });
  return verdict;
}

/** Stops every check on its way and every press waiting on one, which then copies nothing and says
 *  nothing, and forgets the pictures a check could not finish on: Save and share closing stops them. */
export function stopLinkMapChecks(): void {
  stops += 1;
  unfinished = null;
  for (const run of runs) run.controller.abort();
  runs.clear();
}

/** A press of Copy map link, begun now: the check of the live map starts with it, over the pictures
 *  `annotations` names, unless `standing` is the window's verdict on them, and a stop from now on lets
 *  nothing of it go. `checked` gives the verdict on the live map as the link of `read()`'s choices
 *  carries it, the window's (`choices.checked`) where it was reached on those pictures, and, where it
 *  may go, what `make` made of the map in the same turn as that verdict: a map or a choice that changed while the check ran is
 *  checked again, so `make` reads exactly the pictures that were checked. `words` answers, for the
 *  choices standing then, true where the words the link would carry are those that passed their
 *  check, or else the check of the words standing now: words that pass are read again with the map,
 *  and words that do not hold the link (`held`). With no check in this edition the map goes as it
 *  stands. */
export function linkPress(annotations: boolean, standing?: WindowMapCheck | null): {
  checked: <C extends { annotations?: boolean; checked?: WindowMapCheck | null }, T>(
    read: () => C, make: (choices: C) => T, words?: (choices: C) => true | Promise<boolean>,
  ) => Promise<{ verdict: LinkMapVerdict; made?: T; held?: true }>;
} {
  const began = stops;
  const ahead = subjectOf(annotations);
  if (ahead && !windowVerdict(standing, ahead)) void verdictOn(ahead);
  return {
    async checked(read, make, words = () => true) {
      for (;;) {
        const asked = read();
        const subject = subjectOf(asked.annotations ?? true);
        if (stops !== began) return { verdict: 'stopped' };
        const verdict = subject ? windowVerdict(asked.checked, subject) ?? await verdictOn(subject) : 'clear';
        if (stops !== began || verdict === 'stopped') return { verdict: 'stopped' };
        const now = read();
        if (!same(subjectOf(now.annotations ?? true), subject)) continue;
        if (verdict === 'blocked') return { verdict };
        const passed = words(now);
        if (passed === true) return { verdict, made: make(now) };
        if (!await passed) return { verdict, held: true };
      }
    },
  };
}
