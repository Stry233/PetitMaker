/*
 * The figure for the right-click menu: the menu's own face (`ContextMenuFace`) over the rows the
 * live menu composes.
 */
import { PreviewFrame } from './PreviewFrame';
import { ContextMenuFace, MenuHeader, mapMenuRows } from '../../../chrome/on-map/selection/ContextMenu';
import { useTouchMode } from '../../../design/input-mode';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { localizedName, useLocale, useT } from '../../../../i18n/context';

const noop = () => {};

/** The piece the figure is about: a cabin, which turns, so the menu shows its whole facing row. */
const PIECE = 'building-forest-cabin';

/** The facing the pictured piece stands at, so the tick is on a row rather than on the first one. */
const STANDING_AT = 90;

/** The menu on a piece that turns, beside the menu on terrain: the same card, the rows each target
 *  actually offers. */
export function ContextMenuPreview() {
  const t = useT();
  const locale = useLocale();
  const touch = useTouchMode();
  const item = getCatalogItem(PIECE);
  const object = { rotation: STANDING_AT, rotatable: !!item?.rotatable, pickable: true, movable: true };
  // By finger the object's long-press menu, headed by its name; with a mouse its right-click menu
  // beside the terrain's.
  if (touch) {
    return (
      <PreviewFrame height={320} fit width="max-content">
        <ContextMenuFace
          rows={mapMenuRows(t, { hand: 'touch', object })}
          header={<MenuHeader item={item} name={item ? localizedName(item.name, locale) : PIECE} />}
          touch
          onPick={noop}
        />
      </PreviewFrame>
    );
  }
  return (
    <PreviewFrame height={240} fit width="max-content">
      <div style={{ display: 'flex', gap: 34, alignItems: 'flex-start' }}>
        <ContextMenuFace rows={mapMenuRows(t, { hand: 'pc', object })} onPick={noop} />
        <ContextMenuFace rows={mapMenuRows(t, { hand: 'pc', peelable: true })} onPick={noop} />
      </div>
    </PreviewFrame>
  );
}
