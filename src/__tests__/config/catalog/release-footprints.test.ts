/** Items the game's public release built larger than its test builds stand at the release's footprints. */
import { describe, expect, it } from 'vitest';
import { getCatalogItem } from '../../../state/catalog/catalog';

const RELEASE_FOOTPRINTS: Record<string, [number, number]> = {
  'decoration-moonlit-crane-plum-pavilion': [4, 4],
  'decoration-sprouting-star-gazebo': [3, 3],
  'decoration-meadow-nap-tent': [3, 3],
  'decoration-pinecone-rug': [2, 2],
  'furniture-florium-secret-bench': [3, 1],
  'furniture-plumerest-hanging-chair': [1.5, 1.5],
};

describe('release footprints', () => {
  it.each(Object.entries(RELEASE_FOOTPRINTS))('%s takes the cells it takes in the game', (id, [width, height]) => {
    const item = getCatalogItem(id);
    expect(item && [item.width, item.height]).toEqual([width, height]);
  });
});
