/**
 * The layer order of `src/`, bottom to top. A module may import from its own layer, a layer of its
 * group, or any layer earlier in this list; the layer guard, the generated layer table and stack
 * diagram in `docs/ARCHITECTURE.md` and every other reader take the order from here. Every
 * top-level folder of `src/` is one of these layers, except `lite/` and `__tests__/`.
 *
 * `platform` is the browser and build boundary every layer above may reach. `config` and `assets`
 * are data typed by `core`. `i18n` reads the store, so it follows `state`; its key schema and locale
 * tables rank with `config` (`LEAF_RANKS`). `tools` edit and read the map over `state` and `rules`.
 * `pipelines` compute over `state` and the data below it and never draw. No tool or view imports a
 * pipeline or is imported by one (`APART_LAYERS`), so their place between `tools` and `view` is a
 * choice; they rank below `io`, which reads their facts (the review rule, the recording formats, the stylize
 * settings), and the editor's wiring, `agent` and `ui`, which run them; no `editor/operations/` verb
 * does. `view` draws over the contract in `tools/pointer/runtime/`. `io` saves, shares and exports,
 * reading views to draw an image; `editor` sits above them because a verb needs generation, a view and the save codec together,
 * and `agent` drives `editor`. `i18n` and `legal` are the product's text (`LAYER_DOCS.i18n`). `legal`
 * reads only `i18n`, `platform` and the id `state` declares for the document it opens, so it follows
 * `i18n`; the provider rosters its privacy policy names are handed in by the document's reader.
 * `entry` is the root files of `src/` and `src/lite/`, which compose the app and which nothing imports.
 */
export const LAYERS = [
  ['core'],
  ['platform'],
  ['config', 'assets'],
  ['state'],
  ['rules'],
  ['i18n'],
  ['legal'],
  ['tools'],
  ['pipelines'],
  ['view'],
  ['io'],
  ['editor'],
  ['agent'],
  ['ui'],
  ['entry'],
] as const;

export type Layer = (typeof LAYERS)[number][number];

/** Layer pairs no import joins in either direction, type-only imports included, so their order in
 *  `LAYERS` is a choice: the tools and the views each stand apart from the pipelines. */
export const APART_LAYERS: readonly (readonly [Layer, Layer])[] = [['tools', 'pipelines'], ['view', 'pipelines']];

/** Each layer's rank: its index in `LAYERS`. Layers of one group share a rank. */
export const LAYER_RANK: ReadonlyMap<Layer, number> = new Map<Layer, number>(
  LAYERS.flatMap((group, i) => group.map((layer): [Layer, number] => [layer, i])),
);

/**
 * Paths inside a layer that rank with a lower one, keyed by src-relative prefix (a module without
 * its extension, or a folder ending in `/`). The i18n key schema and the English tables it derives
 * from import only `core` types, so the layers below `i18n` may name an `I18nKey` as data does.
 */
export const LEAF_RANKS: Readonly<Record<string, Layer>> = {
  'i18n/keys': 'config',
  'i18n/locales/': 'config',
};

/** The layer a src-relative path ranks with: `layer`, the folder it sits in, unless a
 *  `LEAF_RANKS` prefix covers the path. */
export function rankedLayer(srcRel: string, layer: Layer): Layer {
  const bare = srcRel.replace(/\.(?:tsx?|m?js)$/, '');
  const leaf = Object.entries(LEAF_RANKS).find(([prefix]) => (prefix.endsWith('/') ? bare.startsWith(prefix) : bare === prefix));
  return leaf ? leaf[1] : layer;
}

/**
 * The folder order inside `src/core`, bottom to top: the kernel, then the game's terrain domain,
 * which no kernel folder names. A folder may import from itself and anything earlier.
 */
export const CORE_FOLDERS = [
  ['base'], ['game'], ['grid'], ['provenance'], ['model'], ['commands'], ['domain/terrain'], ['domain/edge-cut'],
] as const;

/** What each layer is, for the architecture reference: `summary` fills its box in the stack
 *  diagram and `owns` its row in the layer table. */
export const LAYER_DOCS: Readonly<Record<Layer, { summary: string; owns: string }>> = {
  core: {
    summary: 'the engine floor: pure primitives, the game profile, grids, the edit-source ledger, the kernel model and the command executor, then the terrain domain',
    owns: 'the **engine floor**, in folders that import downward in the order shown above: `base/` (pure primitives: coordinates and turns, math, hashes, RNG, noise, fields, splines, colour arithmetic, guards, text, the listener signal), `game/` (the game profile, its zones and its colours), `grid/` (grids, cell conversions, rects, footprints, directions, cell sets), `provenance/` (the edit-source ledger), `model/` (the kernel types and the grid state, then `planet/`: templates, landmarks and the shore, `catalog/`: traits and join shapes, `annotation/`: the plan notes), `commands/` (the executor, the interfaces it is handed, two-phase validation, the event bus and its `KernelEvents`), then the game\'s terrain domain, which no kernel folder names: `domain/terrain/` (the cell stack, bridges, waterfalls) and `domain/edge-cut/` (the silhouette kernel, cut validation, locks, reconciliation, the terrain stroke policy the executor receives). It depends on `rules/` only through `commands/rule-dispatcher.ts` (the validate-only interface the concrete `RuleRegistry` implements) and on the catalog only through `domain/edge-cut/road-lookup.ts` (the paved-cell lookup `state/objects/object-index.ts` supplies)',
  },
  platform: {
    summary: 'the browser and build boundary: build identity and edition, storage, device, input, async scheduling, remote helpers, app-wide channels',
    owns: 'the browser and build boundary: build identity, the edition profile and the deployment target (`build/`), the one persisted-key table and the key vault (`storage/`), device and viewport signals and the SHA-256 digest that falls back where the page has no Web Crypto (`device/`), key tokens and text entry (`input/`), frame scheduling and the module-worker client (`async/`), endpoint and prompt helpers (`remote/`), and the toast, overlay and reduced-motion channels (`channels/`)',
  },
  config: {
    summary: 'game data: the catalog, its 3D model sidecars, built-in maps',
    owns: 'static data typed by `core`: the catalog (one item file per object, its 3D model in a `<id>.model.json` sidecar, its own lazy chunk through `catalog/models.ts`), the category table and roles, plant species, built-in map templates and the other game data',
  },
  assets: {
    summary: 'icons, fonts, team art, bundled licence texts, the cursor catalogue, the brand palette',
    owns: 'static icons, fonts and team art (resolved by `icon-urls.ts` and the resolvers beside it), the licence texts an edition bundles (`bundled-licenses.ts`), the cursor catalogue and the brand palette',
  },
  state: {
    summary: 'the Zustand store, the catalog, object geometry, whole-map derivations, selection, editing vocabulary, keymap',
    owns: 'the Zustand store (wires executor, registry and bus), and, each in its folder, the item catalog (`catalog/`), object-footprint geometry and the object index (`objects/`), the memoized whole-map derivations (`map/`), the pure selection derivations and `BlockRef` (`selection/`), the editor\'s vocabulary above the kernel (`editing/`: tool types and modes, the edit-mode selectors, `EditorEvents`), what holds the live map (`session/`), the interface scale and the per-view camera pose (`display/`), the tour\'s offer and a visit\'s greetings (`onboarding/`), Blueprint\'s readings (`blueprint/`), the text check\'s verdicts (`text-check/`) and the keymap (`keymap/`)',
  },
  rules: {
    summary: 'two-phase validators, one rule family per file, in a RuleRegistry',
    owns: 'two-phase validators (pre-command and post-stroke), one rule family per file, and the reading of whether a map stands within them (`legality.ts`)',
  },
  i18n: {
    summary: 'the product\'s text, its interface strings: the locale tables, localizedName and the brand name',
    owns: 'with `legal/`, the product\'s text: words people read, which the presentation reads and which hold no behaviour of the editor. Here its interface strings: the translation tables of every locale, the `localizedName` and `translate` helpers, and the brand name (`terms/brand.ts`)',
  },
  tools: {
    summary: 'the pointer tools and their Tool/ToolContext contract in `pointer/`, and the map-edit libraries and generation they share, each behind an index.ts door',
    owns: 'interaction handlers (gesture to `Command`) behind the `pointer/runtime/` contract, and the libraries, which import no pointer tool: shared placement and object edits, Smart Build macros, map readings, the map repair a load runs (`repair/`) and `generation/` (designed planets, mazes, stencil pictures, the carry between planets, and the run that builds candidates in a worker pool)',
  },
  view: {
    summary: 'the active view, the shared pointer machine, view-neutral parts, and the two live editing views: map2d (PixiJS) and map3d (three.js)',
    owns: 'the view side of the seam (`active-view.ts`, implementing `tools/pointer/runtime/view-seam.ts`), the shared `interaction/` pointer machine, which executes the plan the pointer-semantics floor in `interaction/press/` resolves (the button constants, the camera-verb catalogue and `resolvePress`, the one function that answers what a press, a tap and a drag each mean) and drives the active view, and the two live editing views: `map2d/` (PixiJS) and `map3d/` (three.js)',
  },
  pipelines: {
    summary: 'self-contained feature pipelines: planet-scan, stylize, moderation',
    owns: 'self-contained feature pipelines, one folder each behind its own door: `planet-scan/` (ground from a game recording), `stylize/` (the export illustration), `moderation/` (text and picture checks); pipelines never import one another, and what one needs from a higher layer arrives as an argument',
  },
  editor: {
    summary: 'the live editor: the session, its verbs, the host, command bodies, interactive helpers, the development console API',
    owns: 'the live editor, in folders that import one another bottom to top: what a shell asks of the view (`host/host.ts`), the editor\'s verbs in `operations/` (`newMap`, `loadMap`, `generateMap`, each a plain function taking an `EditContext` or a port), the live map and the page\'s one autosave (`live/`), the planet library, editor and scan (`planet/`), what a setting runs (`settings/`), the interactive helpers around an operation (`editing/`), the text and picture checks (`review/`), the export sessions (`export/`), how a map arrives (`opening/`), what a visit is offered once (`greetings/`), the back stack (`back/`), the pages, search and text of Help (`help/`), the keyboard and tap command bodies (`commands/`) and the wiring that installs them all (`session/`), with the development-only programmatic API beside them (`dev/`). A tool computes, `editor/` runs it against the live editor, `ui/` presents it; a pipeline is run by the editor\'s wiring or the surface that needs it, never by an `operations/` verb',
  },
  agent: {
    summary: 'the LLM assistant harness',
    owns: 'the LLM assistant harness (its own section below)',
  },
  io: {
    summary: 'save and load, the share pipeline, image export',
    owns: 'save and load, the share pipeline and image export',
  },
  legal: {
    summary: 'the product\'s text, its policy documents: the legal facts, markdown sources, parser, static HTML',
    owns: 'with `i18n/`, the product\'s text (as its row says). Here its policy documents: the legal facts (`config.ts`), the constrained markdown and its parser, and the static-HTML emitter; `ui/` renders the documents',
  },
  ui: {
    summary: 'the app roots and the owning surfaces (shell, chrome, agent), over the shared design layer and primitives',
    owns: 'the app roots in `app/` and the owning surfaces: `shell/` (the frame around the map: mode blocks, bars, windows), `chrome/` (modals, floating overlays, the tour, guards), `agent/` (the assistant\'s panel), over two shared layers: `design/` (tokens, the scaling factors, the motion registry, the cursor CSS) and `primitives/` (the generic parts and behaviour hooks any surface could reach for)',
  },
  entry: {
    summary: 'the root files of src/ and src/lite/, which compose the app',
    owns: 'the root files of `src/` and `src/lite/`, which compose the app; nothing imports them',
  },
};
