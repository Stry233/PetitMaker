// @vitest-environment jsdom
/** The road bar's names for its surfaces against the placement rule: a surface says it takes
 *  planting exactly when a flower laid on it is taken. */
import { afterEach, describe, expect } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider, localizedName, translateFor } from '../../../i18n/context';
import { getRoadMaterials } from '../../../state/catalog/catalog';
import { RoadStyles } from '../../../ui/shell/bars/terrain/RoadStyles';
import { world } from '../_world';
import { inStroke } from '../rules/_rules';

afterEach(cleanup);

describe('the road bar', () => {
  spec('EDIT-95', 'names as plantable exactly the road surfaces a flower can be planted on', () => {
    render(<MotionConfig reducedMotion="always"><I18nProvider><RoadStyles /></I18nProvider></MotionConfig>);
    const roads = getRoadMaterials();
    expect(roads.length).toBeGreaterThan(0);
    const marked: string[] = [];
    const planted: string[] = [];
    for (const road of roads) {
      const name = localizedName(road.name, 'en');
      const plantable = translateFor('en', 'design.road_plantable', { name });
      if (screen.queryByRole('button', { name: plantable })) marked.push(road.id);
      else expect(screen.getByRole('button', { name })).toBeTruthy();
      const w = world();
      const at = w.openGround(3, 3);
      expect(w.place(road.id, at.x, at.y).ok).toBe(true);
      // A stroke keeps what it crosses, where a single placement would clear the road first.
      if (inStroke(w, () => w.place('flower-protea', at.x, at.y)).ok) planted.push(road.id);
    }
    expect(marked).toEqual(planted);
    expect(marked.length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-testid="plantable-mark"]')).toHaveLength(marked.length);
  });
});
