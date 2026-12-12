/** The names of the app's own blueprints and folders, shown in the interface language. */
import type { I18nKey } from '../../i18n/keys';

/** The name of each of the app's own folders: the examples, the player's own, an author's blueprints
 *  (with the author as `{author}`), an anonymous author's, and the one blueprints set aside for
 *  deletion are filed under. */
export const FOLDER_NAMES = {
  examples: 'blueprint.examples_folder',
  mine: 'blueprint.my_folder',
  author: 'blueprint.author_folder',
  anonymous: 'blueprint.anonymous_folder',
  pendingDelete: 'blueprint.pending_delete_folder',
} as const satisfies Record<string, I18nKey>;

/** The further folders of the app's examples, by set id, in the order a new library holds them: the
 *  name each shows, and the folder its records name in the example file (`index.ts`), whose records
 *  naming none are the first folder's. A set's id is permanent, since a library's folder keeps it. */
export const EXAMPLE_FOLDERS: Readonly<Record<string, { readonly name: I18nKey; readonly fileFolder: string }>> = {
  practical: { name: 'blueprint.practical_folder', fileFolder: 'Utility' },
};

/** The set a record of the example file belongs to by the folder it names: null for the first folder. */
export function exampleSetOf(fileFolder: string | null): string | null {
  if (fileFolder === null) return null;
  return Object.keys(EXAMPLE_FOLDERS).find((set) => EXAMPLE_FOLDERS[set]!.fileFolder === fileFolder) ?? null;
}

/** The name key of each example, by its record id. */
export const EXAMPLE_BLUEPRINT_NAMES: Readonly<Record<string, I18nKey>> = {
  'example-tree-bed': 'blueprint.example_tree_bed',
  'example-garden-steps': 'blueprint.example_garden_steps',
  'example-flower-garden': 'blueprint.example_flower_garden',
  'example-pond-bridge': 'blueprint.example_pond_bridge',
  'example-hilltop-cottage': 'blueprint.example_hilltop_cottage',
  'example-orchard': 'blueprint.example_orchard',
  'example-waterfall-garden': 'blueprint.example_waterfall_garden',
  'example-stream-crossing': 'blueprint.example_stream_crossing',
  'example-terraced-hill': 'blueprint.example_terraced_hill',
  'example-village-square': 'blueprint.example_village_square',
  'example-desert-oasis': 'blueprint.example_desert_oasis',
  'example-sports-field': 'blueprint.example_sports_field',
  'example-bench-nook': 'blueprint.example_bench_nook',
  'example-village-well': 'blueprint.example_village_well',
  'example-bus-stop': 'blueprint.example_bus_stop',
  'example-music-walk': 'blueprint.example_music_walk',
  'example-bee-garden': 'blueprint.example_bee_garden',
  'example-colour-wheel': 'blueprint.example_colour_wheel',
  'example-campfire-circle': 'blueprint.example_campfire_circle',
  'example-heart-garden': 'blueprint.example_heart_garden',
  'example-greenhouse-plot': 'blueprint.example_greenhouse_plot',
  'example-hedge-maze': 'blueprint.example_hedge_maze',
  'example-stone-tea-garden': 'blueprint.example_stone_tea_garden',
  'example-checker-garden': 'blueprint.example_checker_garden',
  'example-cafe-terrace': 'blueprint.example_cafe_terrace',
  'example-harvest-feast': 'blueprint.example_harvest_feast',
  'example-lotus-pond': 'blueprint.example_lotus_pond',
  'example-hot-spring': 'blueprint.example_hot_spring',
  'example-rainbow-field': 'blueprint.example_rainbow_field',
  'example-cliff-lookout': 'blueprint.example_cliff_lookout',
  'example-playground': 'blueprint.example_playground',
  'example-seaside-boardwalk': 'blueprint.example_seaside_boardwalk',
  'example-sunken-garden': 'blueprint.example_sunken_garden',
  'example-windmill-farm': 'blueprint.example_windmill_farm',
  'example-open-air-stage': 'blueprint.example_open_air_stage',
  'example-island-pavilion': 'blueprint.example_island_pavilion',
  'example-tea-terraces': 'blueprint.example_tea_terraces',
  'example-reflecting-pool': 'blueprint.example_reflecting_pool',
  'example-roundabout': 'blueprint.example_roundabout',
  'example-canal-quay': 'blueprint.example_canal_quay',
  'example-tree-avenue': 'blueprint.example_tree_avenue',
  'example-star-plaza': 'blueprint.example_star_plaza',
  'practical-adonis-white-orange': 'blueprint.practical_adonis_white_orange',
  'practical-adonis-white-red': 'blueprint.practical_adonis_white_red',
  'practical-agapanthus-white-blue': 'blueprint.practical_agapanthus_white_blue',
  'practical-agapanthus-white-purple': 'blueprint.practical_agapanthus_white_purple',
  'practical-amaryllis-orange': 'blueprint.practical_amaryllis_orange',
  'practical-amaryllis-red-white': 'blueprint.practical_amaryllis_red_white',
  'practical-bellflower-white': 'blueprint.practical_bellflower_white',
  'practical-bellflower-yellow-teal': 'blueprint.practical_bellflower_yellow_teal',
  'practical-canna-red-orange': 'blueprint.practical_canna_red_orange',
  'practical-canna-yellow': 'blueprint.practical_canna_yellow',
  'practical-dahlia-yellow-orange': 'blueprint.practical_dahlia_yellow_orange',
  'practical-dahlia-yellow-teal': 'blueprint.practical_dahlia_yellow_teal',
  'practical-daisy-teal': 'blueprint.practical_daisy_teal',
  'practical-daisy-yellow-white': 'blueprint.practical_daisy_yellow_white',
  'practical-portulaca-white-purple': 'blueprint.practical_portulaca_white_purple',
  'practical-portulaca-yellow-purple': 'blueprint.practical_portulaca_yellow_purple',
  'practical-protea-red': 'blueprint.practical_protea_red',
  'practical-protea-white-purple': 'blueprint.practical_protea_white_purple',
  'practical-rose-pink-blue': 'blueprint.practical_rose_pink_blue',
  'practical-rose-teal': 'blueprint.practical_rose_teal',
  'practical-sunflower-green': 'blueprint.practical_sunflower_green',
  'practical-sunflower-red-yellow': 'blueprint.practical_sunflower_red_yellow',
  'practical-violet-pink-purple': 'blueprint.practical_violet_pink_purple',
  'practical-violet-pink-teal': 'blueprint.practical_violet_pink_teal',
  'practical-flower-crossing-2': 'blueprint.practical_flower_crossing_2',
  'practical-flower-terraces-2': 'blueprint.practical_flower_terraces_2',
  'practical-flower-terraces-1': 'blueprint.practical_flower_terraces_1',
  'practical-flower-crossing-1': 'blueprint.practical_flower_crossing_1',
};
