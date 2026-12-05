/*
 * The pictures catalog icons ship as. Here each icon is a file of its own; a Lite build whose host
 * packs icons into atlases loads its own table in this module's place (`scripts/lite-build-plugin.mts`),
 * so no single catalog icon reaches that package.
 */

/** A packed icon's place: its sheet's index in `CatalogPictures.sheets`, then x, y, width and height
 *  in that sheet's pixels. */
type PackedIcon = readonly [sheet: number, x: number, y: number, w: number, h: number];

export interface CatalogPictures {
  /** Each icon shipped as a picture of its own, by icon name. */
  readonly files: Readonly<Record<string, string>>;
  /** The atlas pictures and their size in pixels: `url` a picture every engine decodes, `avif` the same
   *  sheet for engines that decode AVIF. */
  readonly sheets: readonly { readonly url: string; readonly avif?: string; readonly w: number; readonly h: number }[];
  /** Each packed icon's place, by icon name. */
  readonly frames: Readonly<Record<string, PackedIcon>>;
}

const modules = import.meta.glob('./icons/catalog/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const files: Record<string, string> = {};
for (const path in modules) files[path.slice(path.lastIndexOf('/') + 1, -'.png'.length)] = modules[path]!;

export const CATALOG_PICTURES: CatalogPictures = { files, sheets: [], frames: {} };
