/** A layer numeral on an object's 2D art, in the numerals' one look (`shared/terrain/number-cells.ts:NUMERAL_LOOK`). */
import * as PIXI from 'pixi.js-legacy';
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { NUMERAL_LOOK } from '../../shared/terrain/number-cells';
import { OBJECT_CHILD } from './object-children';

/** The numeral `text` standing in the bottom-left corner of the cell whose left and bottom edges
 *  are at `left` and `bottom` px, tagged as an object's layer number. */
export function numeralText(text: string, left: number, bottom: number): PIXI.Text {
  const label = new PIXI.Text(text, {
    fontSize: NUMERAL_LOOK.fontSize,
    fontWeight: NUMERAL_LOOK.fontWeight,
    fontFamily: APP_FONT_FAMILY,
    fill: NUMERAL_LOOK.fill,
    stroke: NUMERAL_LOOK.stroke,
    strokeThickness: NUMERAL_LOOK.strokeThickness,
  });
  label.name = OBJECT_CHILD.elevation;
  label.x = left + NUMERAL_LOOK.inset;
  label.y = bottom - NUMERAL_LOOK.inset;
  label.anchor.set(0, 1);
  return label;
}
