/** Catalog swatches share native scrolling and portal tooltips, so hover art can extend beyond the row.
 * Picking a material marks tileMaterialPicked; until then road macros infer their material from the map. */
import { TILE, GAP, INNER, GROW, SLACK, useSwatchStripRow } from '../toolbar/swatch-strip';
import { SWATCH_FACE, SwatchTile } from '../toolbar/SwatchTile';
import { useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useSwapReel } from '../../../primitives/motion/use-swap-clip';
import { SproutIcon, SwapIcon } from '../../../primitives/marks/line-glyphs';
import { iconArt, type IconArt } from '../../../../assets/icon-urls';
import { IconImage } from '../../../primitives/media/IconImage';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import { hasTrait, isSurfacePrint } from '../../../../core/model/catalog/traits';
import { getRoadMaterials, getCatalogItem } from '../../../../state/catalog/catalog';
import { useEditorStore } from '../../../../state/store';
import { z } from '../../../design/styles';
import { PLATE, DARK_PLATE, PLATE_INK, TILE_MODE_GREEN } from '../../../design/tokens';
import { SHELF_SCALE } from '../../units';
import { CardNameBubble, useTileReach, type CardNameReach } from '../shelf/CardNameBubble';
import { ROW } from '../shelf/object-shelf';
import { usePlanGlide, useRailClearance } from '../../frame-layout';
import { SWATCH_ROW_BOTTOM } from '../toolbar/tool-cells';
import { cssMotion } from '../../../design/motion';
import { useRunCommand } from '../../use-shell-commands';

/** The row's negative top margin collapses out of its wrapper. The name keeps the shelf's
 *  clearance above the hovered plate, including the additional overhang. */
const NAME_LIFT = ROW.pad * SHELF_SCALE + SLACK - GROW;

/** One swatch of a material strip: its art where it has one, else its flat colour. */
export interface MaterialSwatch {
  id: string;
  name: string;
  icon?: IconArt;
  color?: string;
  art?: ReactNode;
  rotation?: number;
  transparent?: boolean;
  /** Flowers and trees stand on it: the tile wears the seedling mark. */
  plantable?: boolean;
}

/** The seedling mark's disc, which sits on the tile's lower right corner and overhangs it a little. */
const MARK = Math.round(TILE * 0.36);
const MARK_OVERHANG = Math.round(MARK * 0.18);

export function RoadStyles() {
  const t = useT();
  const locale = useLocale();
  const tileMaterial = useEditorStore((s) => s.tileMaterial);
  const run = useRunCommand();
  const setTileMaterial = (id: string) => run('tool.material', { value: id });
  const rotation = useEditorStore(s => s.placementRotation);
  const prints = isSurfacePrint(getCatalogItem(tileMaterial));
  const swatches = getRoadMaterials(prints).map((item): MaterialSwatch => {
    const plantable = hasTrait(item, 'plantable');
    const name = localizedName(item.name, locale);
    return {
      id: item.id, name: plantable ? t('design.road_plantable', { name }) : name, icon: item.icon ? iconArt(item.icon) : undefined, color: item.color,
      transparent: prints, rotation: prints && item.id === tileMaterial ? rotation : 0, plantable,
    };
  });
  const toggle = () => run('tool.road_family', { family: prints ? 'roads' : 'prints' });
  // The other family's strip comes in as a shelf's category does; the bar opens on its strip standing.
  const family = prints ? 'prints' : 'roads';
  const swap = useSwapReel(family, { fromRest: true });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: GAP, pointerEvents: 'auto' }}>
      <SurfaceSwitch prints={prints} onToggle={toggle} />
      <div style={{ display: 'flex', flex: 1, minWidth: 0, ...swap.clip }}>
        <motion.div key={family} {...swap.reel} style={{ flex: 1, minWidth: 0 }}>
          <MaterialStrip label={t(prints ? 'design.surface_prints' : 'design.road_surface')} swatches={swatches} active={tileMaterial} onPick={setTileMaterial} />
        </motion.div>
      </div>
    </div>
  );
}

/** The swatch strip above a tool row: which material the brush lays. The road surfaces and the
 *  planet session's ground materials share it. */
export function MaterialStrip({ label, swatches, active: activeId, onPick }: {
  label: string;
  swatches: readonly MaterialSwatch[];
  active: string;
  onPick: (id: string) => void;
}) {
  const clearance = useRailClearance(SWATCH_ROW_BOTTOM, TILE);
  const glide = usePlanGlide('frame.layout.adapt');
  const [reached, setReached] = useState<CardNameReach | null>(null);
  const { rowRef, rowProps } = useSwatchStripRow('auto');

  const reach = (el: HTMLElement, name: string): void => {
    const scrollLeft = rowRef.current?.scrollLeft ?? 0;
    // `- SLACK` undoes the row's own negative-margin overhang (see `SLACK` above): without it the
    // bubble lands `SLACK` px right of the swatch it names, at every scroll offset.
    setReached({ name, centre: el.offsetLeft + el.offsetWidth / 2 - scrollLeft - SLACK, tile: el });
  };

  return (
    <div style={{
      position: 'relative',
      marginRight: clearance,
      transition: glide(['margin-right']),
    }}>
      <div
        ref={rowRef}
        role="group"
        aria-label={label}
        {...rowProps}
      >
        {swatches.map((item) => (
          <MaterialTile key={item.id} item={item} active={item.id === activeId}
            onPick={() => onPick(item.id)} onReach={reach} onLeave={() => setReached(null)} />
        ))}
      </div>

      <CardNameBubble reached={reached} lift={NAME_LIFT} />
    </div>
  );
}

function SurfaceSwitch({ prints, onToggle }: { prints: boolean; onToggle: () => void }) {
  const t = useT();
  const [hovered, setHovered] = useState<HTMLElement | null>(null);
  const item = { id: 'surface-switch', name: t(prints ? 'design.switch_to_roads' : 'design.switch_to_prints'), art: <SwapIcon size={INNER * 0.65} /> };
  return (
    <div style={{ position: 'relative', flex: 'none', zIndex: z.panel }}>
      <MaterialTile item={item} onPick={onToggle} onReach={(el) => setHovered(el)} onLeave={() => setHovered(null)} />
      <CardNameBubble reached={hovered ? { name: item.name, centre: TILE / 2, tile: hovered } : null} lift={NAME_LIFT} />
    </div>
  );
}

function MaterialTile({ item, active, onPick, onReach, onLeave }: {
  item: MaterialSwatch;
  active?: boolean;
  onPick: () => void;
  onReach: (el: HTMLElement, name: string) => void;
  onLeave: () => void;
}) {
  const { name, icon } = item;
  const ref = useRef<HTMLButtonElement>(null);
  const { bind } = useTileReach(ref, (tile) => { if (tile) onReach(tile, name); else onLeave(); });
  return (
    <SwatchTile ref={ref} aria-label={name} active={active} onClick={onPick} {...bind}>
      {item.art ? (
        <span aria-hidden="true" style={{ position: 'relative', display: 'flex', color: PLATE_INK }}>{item.art}</span>
      ) : icon ? (
        <IconImage
          art={icon}
          width={INNER}
          height={INNER}
          fit="cover"
          style={{
            ...SWATCH_FACE,
            background: item.transparent ? DARK_PLATE : undefined,
            transform: `rotate(${item.rotation ?? 0}deg)`,
            transition: cssMotion('frame.layout.adapt', ['transform']),
          }}
        />
      ) : (
        <span style={{ ...SWATCH_FACE, background: item.color ?? PLATE }} />
      )}
      {item.plantable && (
        <span aria-hidden="true" data-testid="plantable-mark" style={{
          position: 'absolute', right: -MARK_OVERHANG, bottom: -MARK_OVERHANG, width: MARK, height: MARK, borderRadius: '50%',
          display: 'flex', alignItems: 'center', justifyContent: 'center', background: DARK_PLATE, color: TILE_MODE_GREEN,
        }}>
          <SproutIcon size={MARK * 0.72} />
        </span>
      )}
    </SwatchTile>
  );
}