/*
 * The object shelf's round brush button (EDIT-64, EDIT-68, EDIT-69): it opens the brush bar in the
 * shelf's place, armed or not, and wears the way to place it sets, Place's drawing, or with Paint
 * the active fill and the brush shape's drawing. With the planting card or an item placed one at a
 * time armed, or a row showing only such items, it is unavailable and its name says why. On the wide shelf a resting mouse or the
 * keyboard's focus grows it along the row into a pill naming that way.
 */
import { OPTION_GLYPH } from '../toolbar/OptionPill';
import type { CSSProperties } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import type { I18nKey } from '../../../../i18n/keys';
import { brushBarRefusal, type BrushBarRefusal } from '../../../../state/catalog/object-shelf-view';
import { useEditorStore } from '../../../../state/store';
import { presence } from '../../../design/motion';
import { useTransition } from '../../../design/motion/use-motion';
import { UNAVAILABLE } from '../../../design/styles';
import { ACTIVE, PLATE } from '../../../design/tokens';
import { useNameReveal } from '../../../primitives/callout/use-name-reveal';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { useShelfBrushSource } from '../../../session/standings/shelf-brush-standing';
import { useUiPreview } from '../../../design/preview';
import { tourTargetAttr } from '../../../chrome/tour/steps';
import { GlyphIcon } from '../../GlyphIcon';
import { ShapeGlyph } from '../toolbar/ShapeOptions';
import { BRUSH_GLYPHS } from './brush-glyphs';
import { RoundPlateButton } from '../shelf/RoundPlateButton';
import { useGrowingPill } from '../shelf/use-growing-pill';
import { pressCommand } from '../../../../editor/commands/run';

/** What the button's name says for each reason the bar is refused. */
const REFUSAL_WORDS: Record<BrushBarRefusal, I18nKey> = {
  planting: 'objects.patch_own', 'one-at-a-time': 'objects.one_at_a_time', row: 'objects.row_one_at_a_time',
};

/** How big the drawing reads on the button, as a share of its side. */
const GLYPH_SHARE = 0.5;

/** `size` is the button's side in the row's px; `paints` says whether the row shows any item a stroke
 *  can lay; `expands` lets it grow, by `room` px at most, into the pill naming the way to place. */
export function ShelfBrushButton({ size, paints, style, expands }: {
  size: number; paints: boolean; style?: CSSProperties; expands?: { room: number };
}) {
  const t = useT();
  const reduced = useReducedMotionConfig();
  const refusal = useEditorStore((s) => brushBarRefusal(s, paints));
  const painting = useEditorStore((s) => s.objectBrush === 'paint');
  const shape = useEditorStore((s) => s.objectPaintShape);
  const fillMotion = useTransition('tool.plate.shape');
  const reason = refusal ? t(REFUSAL_WORDS[refusal]) : null;
  const shows = painting && !reason ? 'shape' : 'place';
  const label = reason ?? t('objects.brush');
  const way = t(painting ? 'objects.paint' : 'objects.place');
  // Usable, it stands ready for the speech bubble that points it out (UI-57).
  useShelfBrushSource(useUiPreview() ? null : !reason);
  const pill = useGrowingPill(way, size, expands?.room, !!reason);
  // Grown, the pill names itself; a hover title would only repeat it.
  const name = useNameReveal(label, 'above', pill.grows ? '' : label);
  const width = pill.width;
  const fade = presence('control.fade', { opacity: 0 }, { reduced });
  return (
    <RoundPlateButton
      {...helpTargetAttr('objects', 'objects-batch')}
      {...tourTargetAttr('shelf-brush')}
      {...name.bind}
      {...pill.bind}
      data-testid="shell-shelf-brush"
      data-expanded={width > size || undefined}
      size={size}
      width={width}
      aria-label={label}
      aria-pressed={shows === 'shape'}
      unavailable={!!reason}
      dim="caller"
      fill={shows === 'shape' ? ACTIVE : PLATE}
      fillTransition={fillMotion}
      onClick={() => pressCommand('objects.brush_bar', { on: true })}
      style={{ transition: pill.transition, ...style }}
    >
      {pill.content(
        <AnimatePresence initial={false}>
          <motion.span key={shows === 'shape' ? `shape-${shape}` : 'place'} {...fade}
            style={{ gridArea: '1 / 1', display: 'grid', placeItems: 'center' }}>
            {shows === 'shape'
              ? <ShapeGlyph shape={shape} scale={(size * GLYPH_SHARE) / OPTION_GLYPH} />
              : <GlyphIcon glyph={BRUSH_GLYPHS.place} size={size * GLYPH_SHARE} />}
          </motion.span>
        </AnimatePresence>,
        { opacity: reason ? UNAVAILABLE : 1 },
      )}
      {name.bubble}
    </RoundPlateButton>
  );
}
