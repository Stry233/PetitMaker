import type { CatalogItem } from '../../../core/model/types';
import tree_apple from './tree-apple.json';
import tree_apple_sapling from './tree-apple-sapling.json';
import tree_peach from './tree-peach.json';
import tree_peach_sapling from './tree-peach-sapling.json';
import tree_ginkgo from './tree-ginkgo.json';
import tree_ginkgo_sapling from './tree-ginkgo-sapling.json';
import tree_fir from './tree-fir.json';
import tree_fir_sapling from './tree-fir-sapling.json';
import tree_bamboo from './tree-bamboo.json';
import tree_bamboo_sapling from './tree-bamboo-sapling.json';
import tree_cactus from './tree-cactus.json';
import tree_cactus_sapling from './tree-cactus-sapling.json';
import tree_baobab from './tree-baobab.json';
import tree_baobab_sapling from './tree-baobab-sapling.json';
import tree_mango from './tree-mango.json';
import tree_mango_sapling from './tree-mango-sapling.json';
import tree_flame from './tree-flame.json';
import tree_flame_sapling from './tree-flame-sapling.json';
import tree_dragonblood from './tree-dragonblood.json';
import tree_dragonblood_sapling from './tree-dragonblood-sapling.json';
import tree_avocado from './tree-avocado.json';
import tree_avocado_sapling from './tree-avocado-sapling.json';
import tree_plum from './tree-plum.json';
import tree_plum_sapling from './tree-plum-sapling.json';
import tree_welcoming_pine from './tree-welcoming-pine.json';
import tree_welcoming_pine_sapling from './tree-welcoming-pine-sapling.json';

/** Each species' sapling stands right after its grown tree. */
export const tree: CatalogItem[] = [
  tree_apple, tree_apple_sapling, tree_peach, tree_peach_sapling, tree_ginkgo, tree_ginkgo_sapling, tree_fir, tree_fir_sapling,
  tree_bamboo, tree_bamboo_sapling, tree_cactus, tree_cactus_sapling, tree_baobab, tree_baobab_sapling,
  tree_mango, tree_mango_sapling, tree_flame, tree_flame_sapling, tree_dragonblood, tree_dragonblood_sapling,
  tree_avocado, tree_avocado_sapling, tree_plum, tree_plum_sapling, tree_welcoming_pine, tree_welcoming_pine_sapling,
] as CatalogItem[];
