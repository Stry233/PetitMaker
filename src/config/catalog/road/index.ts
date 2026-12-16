import type { CatalogItem } from '../../../core/model/types';
import path_overgrown_dirt from './path-overgrown-dirt.json';
import path_rustic_dirt from './path-rustic-dirt.json';
import path_tilled_soil from './path-tilled-soil.json';
import path_maizeglow_brick from './path-maizeglow-brick.json';
import path_blue_board from './path-blue-board.json';
import path_classic_basketweave_brick from './path-classic-basketweave-brick.json';
import path_classic_mosaic_brick from './path-classic-mosaic-brick.json';
import path_cobblestone from './path-cobblestone.json';
import path_diamond_mosaic_brick from './path-diamond-mosaic-brick.json';
import path_fan_shaped_brick from './path-fan-shaped-brick.json';
import path_green_board from './path-green-board.json';
import path_herringbone_clay_brick from './path-herringbone-clay-brick.json';
import path_park_stone from './path-park-stone.json';
import path_pink_board from './path-pink-board.json';
import path_yellow_board from './path-yellow-board.json';
import path_floral_brick from './path-floral-brick.json';
import path_garden_stone from './path-garden-stone.json';
import path_geometric_terracotta from './path-geometric-terracotta.json';
import path_lattice_red_brick from './path-lattice-red-brick.json';
import path_patterned_tile from './path-patterned-tile.json';
import path_radiant_star_stone from './path-radiant-star-stone.json';
import path_retro_block from './path-retro-block.json';
import path_seaside_wave from './path-seaside-wave.json';
import path_simple_brick from './path-simple-brick.json';
import path_simple_flowerbed from './path-simple-flowerbed.json';
import path_square_brick from './path-square-brick.json';
import path_urban_asphalt from './path-urban-asphalt.json';
import path_wavy_terracotta from './path-wavy-terracotta.json';

import path_flower_meadow from './path-flower-meadow.json';
import print_leaves_spring from './print-leaves-spring.json';
import print_leaves_summer from './print-leaves-summer.json';
import print_leaves_autumn from './print-leaves-autumn.json';
import print_leaves_winter from './print-leaves-winter.json';
import print_field_line from './print-field-line.json';
import print_field_junction from './print-field-junction.json';
import print_field_cross from './print-field-cross.json';
import print_field_corner from './print-field-corner.json';
import print_field_arc from './print-field-arc.json';
import path_farmland from './path-farmland.json';
import path_farmland_crop from './path-farmland-crop.json';
import print_flight_blue_airport from './print-flight-blue-airport.json';
import print_flight_aqua_airport from './print-flight-aqua-airport.json';
import print_flight_pink_airport from './print-flight-pink-airport.json';
import print_flight_orange_airport from './print-flight-orange-airport.json';
import print_flight_blue_route from './print-flight-blue-route.json';
import print_flight_aqua_route from './print-flight-aqua-route.json';
import print_flight_pink_route from './print-flight-pink-route.json';
import print_flight_orange_route from './print-flight-orange-route.json';
import print_flight_blue_goal from './print-flight-blue-goal.json';
import print_flight_aqua_goal from './print-flight-aqua-goal.json';
import print_flight_pink_goal from './print-flight-pink-goal.json';
import print_flight_orange_goal from './print-flight-orange-goal.json';
import print_flight_jump_1 from './print-flight-jump-1.json';
import print_flight_jump_2 from './print-flight-jump-2.json';
import print_flight_jump_3 from './print-flight-jump-3.json';
import print_flight_jump_4 from './print-flight-jump-4.json';
import print_flight_jump_5 from './print-flight-jump-5.json';
import print_flight_jump_6 from './print-flight-jump-6.json';

// The dirt path leads, and the position is load-bearing: the tile brush arms the category's first
// road when nobody has picked one (`state/slices/edit.ts`), and the road macros fall back to it.
// A plain dirt track is what an unplanned lane should be; the boardwalks and patterned tiling are
// choices a hand makes for one courtyard.
export const road: CatalogItem[] = [
  path_overgrown_dirt,
  // The dirt family stays together behind its leader: the plain track and the tilled furrows are
  // the same reach-for-first material at two dressings.
  path_rustic_dirt,
  path_tilled_soil,
  path_blue_board,
  path_classic_basketweave_brick,
  path_classic_mosaic_brick,
  path_cobblestone,
  path_diamond_mosaic_brick,
  path_fan_shaped_brick,
  path_green_board,
  path_herringbone_clay_brick,
  path_park_stone,
  path_pink_board,
  path_yellow_board,
  path_floral_brick,
  path_garden_stone,
  path_geometric_terracotta,
  path_lattice_red_brick,
  path_maizeglow_brick,
  path_patterned_tile,
  path_radiant_star_stone,
  path_retro_block,
  path_seaside_wave,
  path_simple_brick,
  path_simple_flowerbed,
  path_square_brick,
  path_urban_asphalt,
  path_wavy_terracotta,
  path_flower_meadow,
  print_leaves_spring,
  print_leaves_summer,
  print_leaves_autumn,
  print_leaves_winter,
  print_field_line,
  print_field_junction,
  print_field_cross,
  print_field_corner,
  print_field_arc,
  print_flight_blue_airport,
  print_flight_aqua_airport,
  print_flight_pink_airport,
  print_flight_orange_airport,
  print_flight_blue_route,
  print_flight_aqua_route,
  print_flight_pink_route,
  print_flight_orange_route,
  print_flight_blue_goal,
  print_flight_aqua_goal,
  print_flight_pink_goal,
  print_flight_orange_goal,
  print_flight_jump_1,
  print_flight_jump_2,
  print_flight_jump_3,
  print_flight_jump_4,
  print_flight_jump_5,
  print_flight_jump_6,
  path_farmland,
  path_farmland_crop,
] as CatalogItem[];
