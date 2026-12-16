/**
 * The commands over the generate shelf's batch: landing one of its cards on the map, moving an end
 * of its maze and clearing what the last run generated. Each calls the verb the shelf's control
 * calls, so a card lands as the one undo step a press makes and says on the shelf what a press says.
 */
import { CANDIDATES } from '../../tools/generation/facts';
import { MAZE_END_CELLS, clearLastRun, dropMazeEnd, landCard, type CardLanding, type EndDrop, type RunClearing } from '../editing/generate/batch';
import type { MazeEndId } from '../editing/maze-ends';
import { type Command, type CommandArg, refuse, NO_MAP } from './types';


/** Why a card's run did not land, for each way it does not. */
const NOT_LANDED: Readonly<Record<Exclude<CardLanding, 'landed'>, string>> = {
  closed: 'Generate is not open, so no batch of cards is on show.',
  unavailable: 'That card cannot be generated now: its picture is still being made, or it has no recipe.',
  busy: 'Another card is being generated.',
  cancelled: 'The run was cancelled or had nothing it could build; the map is as it was.',
  failed: 'The run did not build; the map is as it was.',
};

/** Why a Clear took nothing back, for each way it does not. */
const NOT_CLEARED: Readonly<Record<Exclude<RunClearing, 'cleared'>, string>> = {
  'no-run': 'Nothing was generated on this map since it was opened, so there is no run to take back; the map is as it was.',
  'no-map': NO_MAP,
};

/** The maze's ends, as the command names them. */
const MAZE_ENDS: readonly MazeEndId[] = ['entrance', 'exit'];

/** Why a dropped end stayed where it was, for each way it does. */
const NOT_MOVED: Readonly<Record<Exclude<EndDrop['drop'], 'relaid' | 'moved'>, string>> = {
  closed: 'Generate is not open, so no maze ends are on show.',
  unset: 'Set ends is off or the shelf is not at Maze, so the maze has no ends to move.',
  nowhere: 'Nothing there can take an end; the ends are as they were.',
};

const endCell = (name: 'x' | 'y', description: string): CommandArg => ({ name, kind: 'number', integer: true, ...MAZE_END_CELLS, description });

export const GENERATE_COMMANDS: readonly Command[] = [
  {
    id: 'generate.land', effect: 'change', target: 'map', labelKey: 'menu.generate',
    description: 'Generates one card of the batch Generate shows onto the map, as one undo step, in place of the card that stands.',
    args: [{
      name: 'card', kind: 'number', min: 0, max: CANDIDATES, integer: true,
      description: `The card in the row, counted from 0; ${CANDIDATES} is the user's own card after the dealt ones.`,
    }],
    async invoke({ card }) {
      const landing = await landCard(Number(card));
      return landing === 'landed' ? `Card ${Number(card)} was generated onto the map as one undo step.` : refuse(NOT_LANDED[landing]);
    },
  },
  {
    id: 'generate.maze_end', effect: 'change', target: 'map', labelKey: 'generate.ends',
    description: 'Moves the entrance or the exit of Generate\'s maze to a terrain cell while Set ends is on, as dropping its mark there does: on a corridor the end stays, elsewhere it takes the nearest corridor a person can stand on or the nearest door on the maze\'s edge, and a maze run standing on the map is laid again with the new pair as one undo step, its walls kept.',
    args: [
      { name: 'end', kind: 'enum', values: MAZE_ENDS, labels: { entrance: 'generate.gate_in', exit: 'generate.gate_out' }, description: 'Which end to move.' },
      endCell('x', 'The terrain cell\'s column; it may lie off the map.'), endCell('y', 'The terrain cell\'s row; it may lie off the map.'),
    ],
    invoke({ end, x, y }) {
      const dropped = dropMazeEnd(end as MazeEndId, { x: Number(x), y: Number(y) });
      if (dropped.drop !== 'relaid' && dropped.drop !== 'moved') return refuse(NOT_MOVED[dropped.drop]);
      const at = `The ${String(end)} stands on (${dropped.cell.x}, ${dropped.cell.y})`;
      return dropped.drop === 'relaid'
        ? `${at}; the maze on the map is being laid again with it as one undo step.`
        : `${at}; no maze run stands on the map to lay again, so the next card generated opens there.`;
    },
  },
  {
    id: 'generate.clear', effect: 'change', target: 'map', labelKey: 'generate.clear_generated',
    description: 'Clears generated content within the area of the last run generated since the map was opened, the whole planet for a run with no painted area, keeping what was placed by hand there. A map not generated on since it was opened loses nothing.',
    args: [],
    invoke() {
      const clearing = clearLastRun();
      return clearing === 'cleared' ? 'What Generate built was cleared.' : refuse(NOT_CLEARED[clearing]);
    },
  },
];
