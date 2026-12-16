// @vitest-environment jsdom
/** A swatch press in the road bar against the hand: the material is chosen and the brush that lays
 *  it is taken up, whatever put the brush down. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider, localizedName } from '../../../i18n/context';
import { getRoadMaterials } from '../../../state/catalog/catalog';
import { useEditorStore } from '../../../state/store';
import { RoadStyles } from '../../../ui/shell/bars/terrain/RoadStyles';
import { resetStore } from '../../_support/store';

const s = () => useEditorStore.getState();

beforeEach(resetStore);
afterEach(cleanup);

describe('the road bar\'s swatches', () => {
  const [first, second] = getRoadMaterials();
  const press = (id: string) => {
    const item = getRoadMaterials().find((m) => m.id === id)!;
    const name = localizedName(item.name, 'en');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }));
  };
  const bar = () => render(<MotionConfig reducedMotion="always"><I18nProvider><RoadStyles /></I18nProvider></MotionConfig>);

  spec('EDIT-104', 'take the brush up again after Escape put it down, on the swatch already chosen', () => {
    s().setEditMode({ mode: 'road', arm: { kind: 'shape', shape: 'line' } });
    s().setEditMode({ arm: { kind: 'none' } });
    bar();
    press(s().tileMaterial);
    expect(s().editMode.arming).toEqual({ kind: 'shape', shape: 'line' });
  });

  spec('EDIT-104', 'trade the eraser and Edge Cut for the brush, and leave a laying tool in hand as it is', () => {
    bar();
    for (const held of [{ kind: 'erase' }, { kind: 'trim' }] as const) {
      s().setEditMode({ mode: 'road', arm: held });
      press(second!.id);
      expect([s().tileMaterial, s().editMode.arming]).toEqual([second!.id, { kind: 'brush' }]);
      press(first!.id);
    }
    s().setEditMode({ arm: { kind: 'shape', shape: 'rect' } });
    press(second!.id);
    expect(s().editMode.arming).toEqual({ kind: 'shape', shape: 'rect' });
  });
});
