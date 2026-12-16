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
import { encodeGlyph } from '../../share/glyph/encode';
import { moduleBaseFor } from '../../share/glyph/geometry';
import { needsBanding, renderBanded } from '../large/banded';
import { SHARED_DIV_MAX, splitForImages, type BlueprintImagePart } from '../layout/blueprint-split';
import { paintBlueprintComposition, type BlueprintCardAssets, type BlueprintPaintAssets, type BlueprintTile, type LoadedIcon } from '../paint/blueprint-paint';
import { computeBlueprintComposition } from '../layout/compose';
import { formatFooterDate } from '../footer-template';
import type { CompositionAssets } from '../paint/paint';
import { CANVAS_LIMITS, type CanvasLimits } from '../layout/sizing';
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
}

export interface BlueprintImage {
  blob: Blob;
  width: number;
  height: number;
  /** The blueprints the image shows and its code carries. */
  records: readonly BlueprintRecord[];
  /** False for a Plain Image, and for a blueprint too large for any band, which goes without a code. */
  carriesCode: boolean;
  /** Objects the code leaves out, whose item has no place in this build's share order. */
  omitted: number;
  /** The code needs a band denser than a map's, so the image reads back only from the original. */
  codeDense: boolean;
}

/** The records as the image shows and carries them: every author Anonymous where asked. */
export const shownRecords = (records: readonly BlueprintRecord[], options: BlueprintImageOptions): BlueprintRecord[] =>
  records.map((r) => (options.anonymous ? { ...r, author: null } : r));

/** Every image a set of blueprints shares as, in order. */
export async function blueprintImageParts(
  records: readonly BlueprintRecord[], options: BlueprintImageOptions, meta: BlueprintImageRequest['meta'],
): Promise<BlueprintImagePart[]> {
  return splitForImages(shownRecords(records, options), meta, options.perImage);
}

/** The layout of the image `part` is, `index` of `count`, as the cards' facts give it. */
export function blueprintImageComposition(
  part: BlueprintImagePart, options: BlueprintImageOptions, template: MapTemplate, index: number, count: number,
): BlueprintComposition {
  const facts = part.records.map((r) => cardFacts(r, template));
  // A part no band can carry is laid out as the Plain Image, with no empty band.
  const shown = part.payload ? options : { ...options, preset: 'plain' as const };
  return computeBlueprintComposition(facts, shown, { index, count });
}

/** The code band of `part` as `comp` reserves it, built at the band's own width; null where the
 *  image carries none. */
export function blueprintImageCode(part: BlueprintImagePart, comp: BlueprintComposition): ReturnType<typeof encodeGlyph> {
  if (!comp.codeBand || !part.payload) return null;
  const mb = moduleBaseFor(comp.codeBand.w);
  return mb === null ? null : encodeGlyph(part.payload, mb);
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

async function encodePng(comp: BlueprintComposition, assets: BlueprintPaintAssets, limits: CanvasLimits, signal?: AbortSignal): Promise<Blob | null> {
  if (needsBanding(comp, limits)) {
    return renderBanded({ width: comp.width, height: comp.height, limits, signal, paint: (ctx) => paintBlueprintComposition(ctx, comp, assets) });
  }
  const canvas = document.createElement('canvas');
  canvas.width = comp.width;
  canvas.height = comp.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paintBlueprintComposition(ctx, comp, assets);
  return new Promise<Blob>((res, rej) => { canvas.toBlob((b) => { if (b) res(b); else rej(new Error('toBlob returned null')); }, 'image/png'); });
}

/** Every image of the set, in order; null when `signal` aborted, and an image that could not be
 *  painted is left out. */
export async function renderBlueprintImages(request: BlueprintImageRequest, signal?: AbortSignal): Promise<BlueprintImage[] | null> {
  const { options, template, translate: t } = request;
  const parts = await blueprintImageParts(request.records, options, request.meta);
  const icon = iconLoader();
  const out: BlueprintImage[] = [];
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
    const blob = await encodePng(comp, assets, request.limits ?? CANVAS_LIMITS, signal);
    if (signal?.aborted) return null;
    if (!blob) continue;
    out.push({
      blob, width: comp.width, height: comp.height, records: part.records,
      carriesCode: isImportable(options) && glyph !== null, omitted: part.omitted, codeDense: (glyph?.profile.div ?? 0) > SHARED_DIV_MAX,
    });
  }
  return out;
}
