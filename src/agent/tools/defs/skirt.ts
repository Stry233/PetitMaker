/** The ground a clear keeps along its edge so that the terrain beyond it still stands. */
import { cellKey } from '../../../core/grid/rect';
import { eraseTerrainCommand, paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType, type Command, type GridState, type MacroCoord } from '../../../core/model/types';
import { holdingFloors } from '../../../tools/macros';

/** The commands that clear `cells` to flat ground except where `holdingFloors` keeps a step, and a
 *  sentence on the steps kept, empty when none were. */
export function clearingCommands(state: GridState, cells: readonly MacroCoord[]): { commands: Command[]; note: string } {
  const floors = holdingFloors(state, cells);
  const flat = cells.filter((c) => !floors.has(cellKey(c.x, c.y)));
  const byLevel = new Map<number, MacroCoord[]>();
  for (const c of cells) {
    const f = floors.get(cellKey(c.x, c.y));
    if (f !== undefined) byLevel.set(f, [...(byLevel.get(f) ?? []), c]);
  }
  const commands: Command[] = flat.length > 0 ? [eraseTerrainCommand(flat)] : [];
  for (const [f, at] of byLevel) commands.push(paintTerrainCommand(at, TerrainType.Mountain, f));
  const top = Math.max(0, ...byLevel.keys());
  const note = floors.size === 0 ? ''
    : ` Kept ${floors.size} terrain cell(s) as steps up to level ${top} beside the ground and water that stay (past the edge or under standing objects), which they hold up; clear what they hold up to flatten them too.`;
  return { commands, note };
}
