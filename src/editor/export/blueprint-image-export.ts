/**
 * Blueprint share images from the library: the images a set of blueprints shares as, composed for a
 * preview or a press; and the press itself (the text check of every text the codes carry, the picture
 * check where the edition runs it, one responsibility notice, then one PNG, or one zip of every image's
 * PNG, and one toast, with a second naming the images of a set that failed their check and were left
 * out). A single image of a set saves alone behind the same checks and notice. The window keeps its
 * choices, its busy state and the state of the text check and the notice, and passes them in.
 */
import type { Locale } from '../../core/model/locale';
import type { MapTemplate } from '../../core/model/types';
import type { TextField, TextPart } from '../../pipelines/moderation/facts';
import { needsTextReview } from '../../pipelines/moderation/facts';
import { BLUEPRINT_FILE_MAX_RECORDS, type BlueprintRecord } from '../../io/blueprint';
import { blueprintTopView, staged as stageBlueprint } from '../../io/export/run/blueprint-thumbs';
import { PictureFaultError } from '../../io/export/run/encode-picture';
import {
  blueprintImageSplit, renderBlueprintImages, shownRecords, type BlueprintImage, type BlueprintImageSplit, type MissingBlueprintImage,
} from '../../io/export/run/blueprint-image';
import { deviceCanvasLimits } from '../../io/export/large/canvas-limits';
import { downloadBlob, exportFileName } from '../../io/export/download';
import { pictureFileName, pictureZipRefusal, zipPictures } from '../../io/export/run/picture-zip';
import { MAX_ARCHIVE_BYTES } from '../../io/save/admission/limits';
import type { BlueprintImageOptions } from '../../io/export/types';
import { buildChecklist, type BuildChecklist } from '../../state/map/build-checklist';
import { translate } from '../../i18n/context';
import { joinList } from '../../i18n/locale-info';
import { loadImage } from '../../platform/async/load-image';
import { APP_VERSION } from '../../platform/build/build-info';
import { SUPPORTS_DOWNLOADS } from '../../platform/build/edition';
import { showToast } from '../../platform/channels/toast-bus';
import { useEditorStore } from '../../state/store';
import { blueprintsGoingOut, countedFileParts, type BlueprintScope } from '../editing/blueprint';
import { liveMapCheck } from '../review/edition-review';
import { heldWords } from '../review/held-words';
import { downloadedNotice, fileHeldBack } from './delivery/place-delivery';
import { reviewRaster } from '../review/map-capture';
import type { ReviewIssue, ReviewResult } from '../review/text-review';
import type { MapReview } from '../review/map-review';
import { brandInfo, loadBrandLockup } from '../../io/export/run/brand';

export type { BlueprintScope };
export { openingBlueprintImageOptions, rememberBlueprintImageOptions } from '../../io/export/options-store';

interface BlueprintShareRequest {
  /** The blueprints the explorer's Share covers: ids in the order it shows them, or a folder. */
  which: BlueprintScope;
  options: BlueprintImageOptions;
  /** The deployment's canonical origin for the maker's band. */
  site: string;
}

/** The images a share composes, in order, with what they were composed from. */
export interface BlueprintShareSet {
  request: BlueprintShareRequest;
  /** The blueprints as the images show and carry them, in image order. */
  records: readonly BlueprintRecord[];
  /** The set's name the header shows over several cards. */
  title: string;
  /** The images that passed their check, each with its place in the set. */
  images: readonly BlueprintImage[];
  /** The set's images that failed their check and are left out, which the window names over its
   *  buttons while the set stands and the press names once more after it saved the others. */
  missing: readonly MissingBlueprintImage[];
  /** The parts every file of the set is named with (`download.ts:exportFileName`). */
  fileParts: (string | number)[];
}

interface BlueprintShareHooks {
  /** Aborted once the press is overtaken: the window's choices changed or it closed. */
  signal: AbortSignal;
  /** The text check of the texts the codes carry. */
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  /** The responsibility notice; resolves whether it was accepted. */
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
  /** Called once the checks passed, before the images are composed; resolves after the window painted
   *  its busy state. */
  begin?: () => Promise<void>;
  /** Told as each step of the press begins, for the window's ring (`pressShare`). */
  progress?: (at: PressProgress) => void;
}

/** How far a press stands, for the window's ring. */
export interface PressProgress {
  /** The share of the press done, 0 to 1. */
  done: number;
  /** The share the step running ends at. */
  to: number;
  /** When the step began, on `performance.now()`'s clock. */
  since: number;
  /** How long the step was measured to take, in ms. */
  expectMs: number;
}

/** How far a running step's own time carries the ring toward its end before the step ends. */
const STEP_REACH = 0.9;

/** The share a press stands at `now`: the steps done, and the running step's time against its measured
 *  time, short of the step's end until it ends. */
export function pressShare(at: PressProgress, now: number): number {
  const ran = at.expectMs > 0 ? Math.min(1, Math.max(0, now - at.since) / at.expectMs) : 1;
  return at.done + (at.to - at.done) * STEP_REACH * ran;
}

/** How long each step of a press takes, in ms, as measured for 13 blueprints in the web edition on a workstation; only
 *  their proportions matter, as the ring's shares. */
const STEP_MS = { text: 300, topView: 220, check: 6000, compose: 3200, zip: 10 } as const;

/** Reports the steps of a press `totalMs` long, each begun by a call with how long it takes, in ms. */
function pressMeter(totalMs: number, report?: (at: PressProgress) => void): (ms: number) => void {
  let done = 0;
  return (ms) => {
    const from = done;
    done = Math.min(totalMs, done + ms);
    report?.({ done: from / totalMs, to: done / totalMs, since: performance.now(), expectMs: ms });
  };
}

type BlueprintShareOutcome =
  /** Overtaken, declined at the notice, nothing to share, or no map open to stand the pictures on. */
  | { status: 'stopped' }
  /** This edition downloads no files. */
  | { status: 'unavailable' }
  /** The text check refused a text or could not run. */
  | { status: 'held'; issue: ReviewIssue }
  /** The picture check refused a blueprint's picture. */
  | { status: 'blocked' }
  | { status: 'failed' }
  | { status: 'done'; images: number; blueprints: number };

const STOPPED: BlueprintShareOutcome = { status: 'stopped' };

/** The long side the picture check reads each blueprint's top view at. */
const REVIEW_VIEW_PX = 600;

/** The planet the pictures stand on: the open map's. */
const openTemplate = (): MapTemplate | null => useEditorStore.getState().gridState?.template ?? null;

/** The set's name the header shows over several cards: its folder's, or the given blueprints' one
 *  folder's, none for a selection. */
const shareTitle = (which: BlueprintScope, name: string | null): string => ('folder' in which || 'given' in which ? name ?? '' : '');

/** The blueprints `request` covers, in image order: as the library shows them (`library`) and as the
 *  images show and carry them (`records`). */
function goingOut(request: BlueprintShareRequest) {
  const out = blueprintsGoingOut(request.which, true);
  return {
    library: out.records, records: shownRecords(out.records, request.options), title: shareTitle(request.which, out.name), fileParts: out.fileParts,
    // No folder's and no blueprint's name stands for them, so their files are named by their number.
    counted: out.name === null,
  };
}

/** How the blueprints `request` covers share out over images at its choices: the numbers to an image
 *  the window's control offers, the one it shows as chosen and the images a composition makes
 *  (`io/export/run/blueprint-image.ts:blueprintImageSplit`); null where there is nothing to share or no map is open. */
export async function splitBlueprintShare(request: BlueprintShareRequest): Promise<BlueprintImageSplit | null> {
  const template = openTemplate();
  const { library } = goingOut(request);
  if (!template || library.length === 0) return null;
  return blueprintImageSplit(library, request.options, { appVersion: APP_VERSION, createdAt: new Date().toISOString() }, template);
}

/** Every image the blueprints `request` covers share as, composed and encoded but not downloaded, for
 *  the window to preview, shared out as `split` says where the caller already told the window of it;
 *  null where there is nothing to share, no map is open or `signal` aborted. */
export async function composeBlueprintShare(
  request: BlueprintShareRequest, signal?: AbortSignal, split?: BlueprintImageSplit | null,
): Promise<BlueprintShareSet | null> {
  const template = openTemplate();
  const { library, records, title, fileParts, counted } = goingOut(request);
  if (!template || records.length === 0) return null;
  const { locale } = useEditorStore.getState();
  const lockup = await loadBrandLockup(locale);
  const shared = split ?? await splitBlueprintShare(request);
  if (!shared || signal?.aborted) return null;
  const run = await renderBlueprintImages({
    // The image applies the anonymous choice itself.
    records: library,
    options: request.options, template, title, translate, locale,
    meta: { appVersion: APP_VERSION, createdAt: new Date().toISOString() },
    brand: brandInfo(locale, request.options, lockup, request.site),
    limits: deviceCanvasLimits(), split: shared,
  }, signal);
  if (!run || signal?.aborted) return null;
  // Files named by a number of blueprints count the ones they hold, which a set short of an image holds fewer of.
  const held = run.images.reduce((n, image) => n + image.records.length, 0);
  const named = counted && run.missing.length > 0 ? countedFileParts(held) : fileParts;
  return { request, records, title, images: run.images, missing: run.missing, fileParts: named };
}

/** How many images `set` shares as, those left out among them. */
export const sharedImages = (set: BlueprintShareSet): number => set.images.length + set.missing.length;

/** What `set` is short of, as its copy names it: the numbers of the images left out, as their headers
 *  and file names count them, and the names of the blueprints they hold, each joined as `locale`
 *  writes a list, with the number of images the set shares as; null while every image stands. */
export function setShortfall(set: BlueprintShareSet, locale: Locale): { which: string; total: number; names: string } | null {
  if (set.missing.length === 0) return null;
  return {
    which: joinList(locale, set.missing.map(({ index }) => String(index + 1))),
    total: sharedImages(set),
    names: joinList(locale, set.missing.flatMap(({ records }) => records.map((r) => r.name))),
  };
}

/** What each blueprint `which` names holds, in image order, counted as the map's build checklist counts
 *  a map (`state/map/build-checklist.ts`), each on an empty map of the open map's planet, which holds no
 *  terrain or landmark of its own; none where no map is open. */
export function blueprintChecklists(which: BlueprintScope): { id: string; name: string; list: BuildChecklist }[] {
  const template = openTemplate();
  if (!template) return [];
  return blueprintsGoingOut(which, true).records.map((r) => ({ id: r.id, name: r.name, list: buildChecklist(stageBlueprint(r.body, template).state) }));
}

/** The texts the codes of `records` carry, and the set's title, each once. */
function carriedText(records: readonly BlueprintRecord[], title: string): TextPart[] {
  const parts: TextPart[] = [];
  const seen = new Set<string>();
  const add = (field: TextField, text: string | null) => {
    if (text === null || !needsTextReview(text) || seen.has(`${field}\n${text}`)) return;
    seen.add(`${field}\n${text}`);
    parts.push({ field, text });
  };
  add('blueprint-folder', title);
  for (const r of records) {
    add('blueprint-name', r.name);
    add('blueprint-author', r.author);
    add('blueprint-author', r.origin);
    add('blueprint-folder', r.folder);
  }
  return parts;
}

/** How many presses and windows hold each picture check run. */
const waiting = new WeakMap<object, number>();

/** The picture check's latest run, on the top views of `bodies` on `template`, kept while it runs and,
 *  once it reached a verdict, until other blueprints or another planet are checked, as the live map's
 *  is (`review/map-review.ts:knownMapReview`); a run that was stopped or could not check is not kept. */
let latestCheck: {
  bodies: readonly object[]; template: MapTemplate; since: number; controller: AbortController; verdict: Promise<MapReview['status'] | null>; settled: boolean;
} | null = null;

/** Stops `run` where it has not reached its verdict and nothing holds it. */
function dropIfIdle(run: NonNullable<typeof latestCheck>): void {
  if (run.settled || (waiting.get(run) ?? 0) > 0) return;
  run.controller.abort();
  if (latestCheck === run) latestCheck = null;
}

const sameSubject = (kept: { bodies: readonly object[]; template: MapTemplate }, records: readonly BlueprintRecord[], template: MapTemplate) =>
  kept.template === template && kept.bodies.length === records.length && records.every((r, i) => kept.bodies[i] === r.body);

/** The picture check's verdict on the top views of `records` on `template`, null where it was stopped;
 *  `step` is told as each top view and the check begin. */
async function runPictureCheck(
  records: readonly BlueprintRecord[], template: MapTemplate, signal: AbortSignal, step?: (ms: number) => void,
): Promise<MapReview['status'] | null> {
  const rasters = [];
  for (const r of records) {
    step?.(STEP_MS.topView);
    const url = await blueprintTopView(stageBlueprint(r.body, template), REVIEW_VIEW_PX);
    const image = url ? await loadImage(url).catch(() => null) : null;
    if (image) rasters.push(reviewRaster(image));
    if (signal.aborted) return null;
  }
  step?.(STEP_MS.check);
  const verdict = await liveMapCheck!.pictures(rasters, signal).catch(() => null);
  return verdict ? verdict.status : null;
}

/** Starts the picture check of the top views of `records` on `template` where this edition runs it and
 *  it holds no verdict or run of them, so a press soon after waits less. */
function startPictureCheck(records: readonly BlueprintRecord[], template: MapTemplate, step?: (ms: number) => void): NonNullable<typeof latestCheck> | null {
  if (!liveMapCheck || records.length === 0) return null;
  if (latestCheck && sameSubject(latestCheck, records, template)) return latestCheck;
  if (latestCheck) dropIfIdle(latestCheck);
  const controller = new AbortController();
  const run: NonNullable<typeof latestCheck> = {
    bodies: records.map((r) => r.body), template, since: performance.now(), controller,
    verdict: runPictureCheck(records, template, controller.signal, step), settled: false,
  };
  latestCheck = run;
  void run.verdict.then((verdict) => {
    run.settled = true;
    if ((verdict === null || verdict === 'unavailable') && latestCheck === run) latestCheck = null;
  });
  return run;
}

/** Begins the picture check of what `which` shares on the open map's planet, as the Image tab opens,
 *  so its Export waits less; it stops with `signal` unless a press, or a caller beginning it again in
 *  the same task, holds it. */
export function beginBlueprintPictureCheck(which: BlueprintScope, signal: AbortSignal): void {
  const template = openTemplate();
  if (!template || signal.aborted) return;
  const run = startPictureCheck(blueprintsGoingOut(which, true).records, template);
  if (!run) return;
  hold(run);
  signal.addEventListener('abort', () => queueMicrotask(() => { release(run); dropIfIdle(run); }), { once: true });
}

const hold = (run: object): void => { waiting.set(run, (waiting.get(run) ?? 0) + 1); };
const release = (run: object): void => {
  const left = (waiting.get(run) ?? 1) - 1;
  if (left > 0) waiting.set(run, left);
  else waiting.delete(run);
};

/** Whether the picture check, where this edition runs it, refuses a top view of `records`, a stopped
 *  check reading as refused: the run already on its way or its kept verdict where it checked the same
 *  blueprints on the same planet, else a new run. */
async function picturesBlocked(
  records: readonly BlueprintRecord[], template: MapTemplate, signal: AbortSignal, step: (ms: number) => void,
): Promise<boolean> {
  if (!liveMapCheck) return false;
  const known = latestCheck && sameSubject(latestCheck, records, template) ? latestCheck : null;
  const run = known ?? startPictureCheck(records, template, step)!;
  if (known) step(Math.max(0, STEP_MS.topView * records.length + STEP_MS.check - (performance.now() - known.since)));
  hold(run);
  try {
    const verdict = await Promise.race([run.verdict, new Promise<null>((resolve) => {
      if (signal.aborted) resolve(null);
      signal.addEventListener('abort', () => resolve(null), { once: true });
    })]);
    return verdict === null || verdict === 'blocked';
  } finally {
    release(run);
    if (signal.aborted) dropIfIdle(run);
  }
}

/** The text check, then the picture check, of what `records` and `title` carry out; null once both let
 *  them go. */
async function cleared(
  records: readonly BlueprintRecord[], title: string, template: MapTemplate, hooks: BlueprintShareHooks, step: (ms: number) => void,
): Promise<BlueprintShareOutcome | null> {
  step(STEP_MS.text);
  const issue = await heldWords(carriedText(records, title), hooks.checkText);
  if (hooks.signal.aborted) return STOPPED;
  if (issue) return { status: 'held', issue };
  if (await picturesBlocked(records, template, hooks.signal, step)) return hooks.signal.aborted ? STOPPED : { status: 'blocked' };
  return hooks.signal.aborted ? STOPPED : null;
}

/** How long the checks of `records` take, in ms, as the press's meter counts them. */
const checksMs = (records: readonly BlueprintRecord[]): number =>
  STEP_MS.text + (liveMapCheck ? STEP_MS.topView * records.length + STEP_MS.check : 0);

/** Whether `set` was composed from what `request` asks for now. */
const composedFor = (set: BlueprintShareSet, request: BlueprintShareRequest): boolean =>
  set.request.site === request.site && JSON.stringify(set.request.options) === JSON.stringify(request.options)
  && JSON.stringify(set.request.which) === JSON.stringify(request.which);

/** Names the blueprints saved in the images of `set` in one toast, and in a second the images it
 *  leaves out, by the numbers their headers and file names count them with. */
function announce(set: BlueprintShareSet, zipped: boolean): BlueprintShareOutcome {
  const { images } = set;
  const blueprints = images.reduce((n, image) => n + image.records.length, 0);
  showToast(downloadedNotice(zipped
    ? translate('toast.exported_blueprint_zip', { n: blueprints, images: translate('export.blueprint_images', { n: images.length }) })
    : translate('toast.exported_blueprint_image', { n: blueprints }), 'file'), 'info');
  const short = setShortfall(set, useEditorStore.getState().locale);
  if (short) showToast(translate('toast.export_images_left_out', { which: short.which, total: short.total }), 'error');
  return { status: 'done', images: images.length, blueprints };
}

/** Shares the blueprints `request` covers as images: the text check of every text their codes carry,
 *  the picture check where the edition runs it, the images (`composed`, the set the window previews,
 *  when it was composed from this request, else composed afresh), one notice for them all, then one
 *  PNG, or one zip of every image's PNG in image order, and one toast. Nothing downloads before the
 *  notice is accepted, and a zip of share images its import would not read (`pictureZipRefusal`) is
 *  refused with its reason said, before the notice. */
export async function exportBlueprintImages(
  request: BlueprintShareRequest & { composed?: BlueprintShareSet | null }, hooks: BlueprintShareHooks,
): Promise<BlueprintShareOutcome> {
  if (!SUPPORTS_DOWNLOADS || fileHeldBack()) return { status: 'unavailable' };
  const { signal } = hooks;
  const template = openTemplate();
  const { records, title } = goingOut(request);
  if (!template || records.length === 0) return STOPPED;
  const reused = request.composed && composedFor(request.composed, request) ? request.composed : null;
  const zipped = (reused ? sharedImages(reused) : records.length) > 1;
  const step = pressMeter(checksMs(records) + (reused ? 0 : STEP_MS.compose) + (zipped ? STEP_MS.zip : 0), hooks.progress);
  const held = await cleared(records, title, template, hooks, step);
  if (held) return held;
  await hooks.begin?.();
  if (signal.aborted) return STOPPED;
  try {
    if (!reused) step(STEP_MS.compose);
    const set = reused ?? await composeBlueprintShare(request, signal);
    if (signal.aborted) return STOPPED;
    if (!set || set.images.length === 0) {
      showToast(translate('toast.export_image_failed'), 'error');
      return { status: 'failed' };
    }
    step(0);
    const { images, fileParts } = set;
    // A set of several images is a zip whatever passed, each picture under its own number in the set.
    const several = sharedImages(set) > 1;
    const carriesCode = images.some((image) => image.carriesCode);
    const pictures = images.map((image) => ({ name: pictureFileName(fileParts, image.index, sharedImages(set)), blob: image.blob }));
    // Only images that carry a code are imported, so only their zip is held to what the import reads.
    const refused = several && carriesCode ? pictureZipRefusal(pictures) : null;
    if (refused) {
      showToast(refused === 'too-many'
        ? translate('blueprint.share_zip_too_many', { max: BLUEPRINT_FILE_MAX_RECORDS })
        : translate('blueprint.share_zip_too_large', { size: MAX_ARCHIVE_BYTES / (1024 * 1024) }), 'error');
      return { status: 'failed' };
    }
    if (!await hooks.confirmNotice(carriesCode) || signal.aborted) return STOPPED;
    if (!several) {
      downloadBlob(images[0]!.blob, exportFileName(fileParts, 'png'));
      return announce(set, false);
    }
    step(STEP_MS.zip);
    const zip = await zipPictures(pictures);
    if (signal.aborted) return STOPPED;
    downloadBlob(zip, exportFileName(fileParts, 'zip'));
    return announce(set, true);
  } catch (e) {
    if (signal.aborted) return STOPPED;
    console.error('[export] blueprint images failed', e);
    showToast(translate(e instanceof PictureFaultError ? 'toast.export_image_unusable' : 'toast.export_image_failed'), 'error');
    return { status: 'failed' };
  }
}

/** Forgets the picture check's latest run, as a fresh page holds none. */
export function __resetBlueprintPictureCheck(): void {
  latestCheck?.controller.abort();
  latestCheck = null;
}
