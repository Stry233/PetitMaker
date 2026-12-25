/**
 * Blueprint share images, from blueprint records to encoded PNGs: the set shared out over images
 * (`layout/blueprint-split.ts`), each laid out by `layout/compose.ts:computeBlueprintComposition`, its pictures drawn
 * fresh at card size on an empty map of the open map's planet, and its code built at the band's width.
 */
import type { Locale } from '../../../core/model/locale';
import type { MapTemplate } from '../../../core/model/types';
import { localizedName } from '../../../i18n/context';
import { costWriting } from '../../../i18n/terms/cost-writing';
import type { BlueprintRecord } from '../../blueprint/format';
import { blueprintLiftedView, blueprintTopView, staged } from './blueprint-thumbs';
import { iconArt } from '../../../assets/icon-urls';
import { loadImage } from '../../../platform/async/load-image';
import { buildChecklist, type ChecklistItem } from '../../../state/map/build-checklist';
import { priceText } from '../../../i18n/terms/checklist-text';
import type { ShareCodeMeta } from '../../share/codec/payload';
import { encodePlannedGlyph } from '../../share/glyph/encode';
import { CURRENT_GRID_ROWS, moduleBaseFor } from '../../share/glyph/geometry';
import { encodePicture, PictureFaultError } from './encode-picture';
import { BLUEPRINTS_PER_IMAGE, splitForImages, type BlueprintImagePart } from '../layout/blueprint-split';
import { paintBlueprintComposition, type BlueprintCardAssets, type BlueprintPaintAssets, type BlueprintTile, type LoadedIcon } from '../paint/blueprint-paint';
import { computeBlueprintComposition, sharePageOf } from '../layout/compose';
import { planShare, type ShareClass } from '../../share/glyph/planner';
import { formatFooterDate } from '../footer-template';
import type { CompositionAssets } from '../paint/paint';
import { CANVAS_LIMITS, type CanvasLimits } from '../layout/sizing';
import { deviceCanvasLimits } from '../large/canvas-limits';
import { isImportable, type BlueprintCardFacts, type BlueprintComposition, type BlueprintImageOptions } from '../types';

interface BlueprintImageRequest {
  /** The blueprints as the explorer shows them, names and all, in the order it shows them. */
  records: readonly BlueprintRecord[];
  options: BlueprintImageOptions;
  /** The planet the pictures stand on: the open map's. */
  template: MapTemplate;
  /** The set's name, which the header shows over several cards: its folder's, or the selection's. */
  title: string;
  meta: Pick<ShareCodeMeta, 'appVersion' | 'createdAt'>;
  translate: CompositionAssets['translate'];
  /** The language the item list names items in, the translation's own. */
  locale: Locale;
  brand: CompositionAssets['brand'];
  /** What this device's canvas can allocate; an image past it is painted in tiles. */
  limits?: CanvasLimits;
  /** The set's split where the caller already holds it, so the images are the ones it was told of. */
  split?: BlueprintImageSplit;
}

export interface BlueprintImage {
  blob: Blob;
  width: number;
  height: number;
  /** Its place among the set's images, from 0: the number its header and its file's name count from. */
  index: number;
  /** The blueprints the image shows and its code carries. */
  records: readonly BlueprintRecord[];
  /** False for a Plain Image, and for a blueprint too large for any band, which goes without a code. */
  carriesCode: boolean;
  /** Objects the code leaves out, whose item has no place in this build's share order. */
  omitted: number;
}

/** An image of a set that failed its check and is left out: its place among the set's images, from
 *  0, and the blueprints it would have shown. */
export interface MissingBlueprintImage { index: number; records: readonly BlueprintRecord[] }

/** A set's images as their checks left them. */
interface BlueprintImageRun {
  /** The images that passed, in the set's order. */
  images: BlueprintImage[];
  missing: MissingBlueprintImage[];
}

/** The records as the image shows and carries them: every author Anonymous where asked. */
export const shownRecords = (records: readonly BlueprintRecord[], options: BlueprintImageOptions): BlueprintRecord[] =>
  records.map((r) => (options.anonymous ? { ...r, author: null } : r));

/** The code `part` takes on the image `comp` lays out, as a map's picture plans its own
 *  (`share/glyph/planner.ts`); null where the image reserves no code or no code on it holds the part. */
function plannedCode(part: BlueprintImagePart, comp: BlueprintComposition): { moduleBase: number; planned: NonNullable<ReturnType<typeof planShare>> } | null {
  const page = sharePageOf(comp);
  const moduleBase = comp.codeBand ? moduleBaseFor(comp.codeBand.w) : null;
  const planned = page && part.payload && moduleBase !== null ? planShare(part.payload.length, moduleBase, page) : null;
  return planned && moduleBase !== null ? { moduleBase, planned } : null;
}

/** The layout of the image `part` is, `index` of `count`, as the cards' facts give it, with the
 *  rows its code stands on. */
export function blueprintImageComposition(
  part: BlueprintImagePart, options: BlueprintImageOptions, template: MapTemplate, index: number, count: number,
): BlueprintComposition {
  const facts = part.records.map((r) => cardFacts(r, template));
  const plain = (): BlueprintComposition => computeBlueprintComposition(facts, { ...options, preset: 'plain' as const }, { index, count });
  if (!part.payload) return plain();
  const ribbon = computeBlueprintComposition(facts, options, { index, count });
  if (!ribbon.codeBand) return ribbon;
  // A part no band on this image can carry is laid out as the Plain Image, with no empty band.
  const code = plannedCode(part, ribbon);
  if (!code) return plain();
  const rows = code.planned.plan.gridRows;
  return rows === CURRENT_GRID_ROWS ? ribbon : computeBlueprintComposition(facts, options, { index, count }, rows);
}

/** The code band of `part` as `comp` reserves it, built at the band's own width, with the class it
 *  claims on that image; null where the image carries none. */
export function blueprintImageCode(
  part: BlueprintImagePart, comp: BlueprintComposition,
): (ReturnType<typeof encodePlannedGlyph> & { survives: ShareClass }) | null {
  const code = plannedCode(part, comp);
  return code && { ...encodePlannedGlyph(part.payload!, code.moduleBase, code.planned.plan), survives: code.planned.survives };
}

/** How a set shares out over images, and the numbers to an image its control may offer. */
export interface BlueprintImageSplit {
  /** The numbers to an image the set may be shared at, ascending: at each, every image carries its
   *  code at the robust class on the page its cards make. One is always among them, since one
   *  blueprint is the least an image holds. */
  readonly active: readonly number[];
  /** The number the set is shared at: the largest of `active` within the one chosen. */
  readonly perImage: number;
  /** The images at that number, in order. */
  readonly parts: readonly BlueprintImagePart[];
}

/** The one answer to how many blueprints an image holds: what the control offers, what it shows as
 *  chosen and the images the export makes all read it, so none of them can say another number. The
 *  pictures, list and footer the cards show decide how tall a page stands, and so what it carries. */
export async function blueprintImageSplit(
  records: readonly BlueprintRecord[], options: BlueprintImageOptions, meta: BlueprintImageRequest['meta'], template: MapTemplate,
): Promise<BlueprintImageSplit> {
  const shown = shownRecords(records, options);
  const facts = new Map(shown.map((r) => [r, cardFacts(r, template)]));
  const robust = (parts: readonly BlueprintImagePart[]): boolean => parts.every((part, index) => {
    const comp = computeBlueprintComposition(part.records.map((r) => facts.get(r)!), options, { index, count: parts.length });
    return !comp.codeBand || plannedCode(part, comp)?.planned.survives === 'robust';
  });
  const splits = new Map<number, BlueprintImagePart[]>();
  for (let n = 1; n <= Math.min(BLUEPRINTS_PER_IMAGE, shown.length); n++) {
    const parts = await splitForImages(shown, meta, n);
    if (n === 1 || robust(parts)) splits.set(n, parts);
  }
  const active = [...splits.keys()];
  const perImage = Math.max(1, ...active.filter((n) => n <= options.perImage));
  return { active, perImage, parts: splits.get(perImage) ?? [] };
}

interface CardItem { icon?: string; color?: string; name: ChecklistItem['name']; count: number; road: boolean; cost?: ChecklistItem['cost'] }

/** A card's item list, in the build checklist's order, roads after the objects, with the totals its
 *  sections show; landmarks are the planet's, not the blueprint's. */
function cardItems(record: BlueprintRecord, template: MapTemplate): { items: CardItem[]; placedTotal: number; roadTotal: number } {
  const list = buildChecklist(staged(record.body, template).state);
  return {
    items: [
      ...list.groups.flatMap((g) => g.items.map((i) => ({ icon: i.icon, name: i.name, count: i.count, road: false, cost: i.cost }))),
      ...list.roads.map((i) => ({ icon: i.icon, color: i.color, name: i.name, count: i.count, road: true, cost: i.cost })),
    ],
    placedTotal: list.placedTotal, roadTotal: list.roadTotal,
  };
}

function cardFacts(record: BlueprintRecord, template: MapTemplate): BlueprintCardFacts {
  const { items } = cardItems(record, template);
  return { itemKinds: items.length, roadKinds: items.filter((i) => i.road).length, adapted: !!record.origin };
}

/** Each icon's picture, loaded once per address. */
function iconLoader(): (name: string | undefined) => Promise<LoadedIcon | null> {
  const loaded = new Map<string, Promise<HTMLImageElement | null>>();
  return async (name) => {
    const art = name ? iconArt(name) : undefined;
    if (!art) return null;
    let image = loaded.get(art.url);
    if (!image) { image = loadImage(art.url).catch(() => null); loaded.set(art.url, image); }
    const img = await image;
    return img ? { image: img, ...(art.frame ? { frame: art.frame } : {}) } : null;
  };
}

const pictureOf = async (url: string, fallback: string | undefined): Promise<HTMLImageElement | null> => {
  const src = url || fallback;
  return src ? loadImage(src).catch(() => null) : null;
};

async function cardAssets(
  record: BlueprintRecord, layout: BlueprintComposition['cards'][number],
  request: BlueprintImageRequest, icon: ReturnType<typeof iconLoader>,
): Promise<BlueprintCardAssets> {
  const { translate: t, template, options, locale } = request;
  const stage = staged(record.body, template);
  const view = layout.view ? await pictureOf(await blueprintTopView(stage, layout.view.w, options.ruler), record.thumbs.flat) : null;
  let lifted: HTMLImageElement | null = null;
  const slot = layout.lifted;
  if (slot) {
    lifted = await pictureOf(await blueprintLiftedView(stage, Math.round(Math.max(slot.w, slot.h)), slot.w / slot.h, options.ruler), record.thumbs.lifted);
  }
  const { items, placedTotal, roadTotal } = cardItems(record, template);
  const shown = layout.list?.rows.length ?? layout.items?.tiles.length ?? 0;
  const tiles: BlueprintTile[] = await Promise.all(items.slice(0, shown).map(async (i) => ({
    icon: await icon(i.icon), ...(i.color ? { color: i.color } : {}), name: localizedName(i.name, locale),
    count: i.road ? t('units.cells', { n: i.count }) : t('export.blueprint_count', { n: i.count }),
    ...(i.cost === undefined ? {} : { cost: priceText(t, i.cost, costWriting(locale)) }),
  })));
  const { w, h } = record.body;
  return {
    name: record.name,
    author: t('export.blueprint_by', { author: record.author ?? t('blueprint.anonymous') }),
    origin: record.origin ? t('export.blueprint_adapted', { origin: record.origin }) : null,
    pills: [t('export.blueprint_size', { w, h }), t('units.objects', { n: record.body.objects.length })],
    tiles, view, lifted,
    heads: {
      objects: { title: t('checklist.sec_objects'), total: t('checklist.total', { n: placedTotal }) },
      roads: { title: t('checklist.sec_roads'), total: t('units.cells', { n: roadTotal }) },
    },
  };
}

/** The images of the set, in order; null when `signal` aborted. An image of several that came out
 *  unusable is left out and named in `missing`, so the others still go out. Throws `PictureFaultError`
 *  where no image is left: the one image of a set that fits one, or every image of a longer set. */
export async function renderBlueprintImages(request: BlueprintImageRequest, signal?: AbortSignal): Promise<BlueprintImageRun | null> {
  const { options, template, translate: t } = request;
  const { parts } = request.split ?? await blueprintImageSplit(request.records, options, request.meta, template);
  const icon = iconLoader();
  const out: BlueprintImage[] = [];
  const missing: MissingBlueprintImage[] = [];
  let fault: PictureFaultError | null = null;
  let limits = request.limits ?? CANVAS_LIMITS;
  for (const [index, part] of parts.entries()) {
    if (signal?.aborted) return null;
    const comp = blueprintImageComposition(part, options, template, index, parts.length);
    const glyph = blueprintImageCode(part, comp);
    let codeImg: HTMLCanvasElement | null = null;
    if (glyph) {
      codeImg = document.createElement('canvas');
      codeImg.width = glyph.width;
      codeImg.height = glyph.height;
      codeImg.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(glyph.rgba), glyph.width, glyph.height), 0, 0);
    }
    const cards = await Promise.all(part.records.map((r, i) => cardAssets(r, comp.cards[i]!, request, icon)));
    const several = part.records.length > 1;
    const assets: BlueprintPaintAssets = {
      title: several || parts.length > 1 ? request.title : '',
      description: parts.length > 1 ? t('export.blueprint_part', { i: index + 1, n: parts.length }) : several ? t('blueprint.count', { n: part.records.length }) : '',
      cards, codeImg, translate: t, brand: request.brand, footerTokens: { date: formatFooterDate() },
    };
    let blob: Blob;
    try {
      blob = await encodePicture({
        width: comp.width, height: comp.height, limits, signal,
        code: isImportable(options) && glyph ? 'blueprints' : null, paint: (ctx) => paintBlueprintComposition(ctx, comp, assets),
      });
    } catch (e) {
      if (signal?.aborted) return null;
      // A picture that came out unusable never goes out; the set's other images still do.
      if (!(e instanceof PictureFaultError)) throw e;
      fault ??= e;
      // It lowered this session's ceiling, under which the set's later images start, each painted once.
      const lowered = deviceCanvasLimits();
      limits = { maxDim: Math.min(limits.maxDim, lowered.maxDim), maxArea: Math.min(limits.maxArea, lowered.maxArea) };
      missing.push({ index, records: part.records });
      continue;
    }
    if (signal?.aborted) return null;
    out.push({
      blob, width: comp.width, height: comp.height, index, records: part.records,
      carriesCode: isImportable(options) && glyph !== null, omitted: part.omitted,
    });
  }
  if (out.length === 0 && fault) throw fault;
  return { images: out, missing };
}
