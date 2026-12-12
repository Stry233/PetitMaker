/** The largest frame a blueprint may have, with objects at its far corners: captured, sent as a file,
 *  placed whole and kept as a group by a map file. */
import { expect } from 'vitest';
import { spec } from '../../_support/spec';
import { deserialize } from '../../_support/save-file';
import { serialize } from '../../../io/save/json-codec';
import { BLUEPRINT_MAX_SIDE, captureBlueprint, placeBlueprint } from '../../../tools/blueprint';
import { decodeBlueprints, encodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { isLegalMap } from '../../../rules/legality';
import { world } from '../_world';
import { plateau } from '../editing/_editing';
import { ROAD, shift } from './_blueprints';

spec('BLUE-04', 'a frame of the largest size is captured, comes back from a file, places whole and stays a group in a map file', () => {
  const side = BLUEPRINT_MAX_SIDE;
  const source = world();
  const at = source.openGround(side, side, 0);
  const frame = { x: at.x, y: at.y, w: side, h: side };
  plateau(source, shift(at, 4, 4), 3, 3, 1);
  const corners = [[0, 0], [side - 1, 0], [0, side - 1], [side - 1, side - 1]] as const;
  for (const [dx, dy] of corners) expect(source.place(ROAD, at.x + dx, at.y + dy).ok).toBe(true);
  expect(captureBlueprint(source.state, { ...frame, w: side + 1 })).toEqual({ refusal: 'too-big' });

  const captured = captureBlueprint(source.state, frame);
  if ('refusal' in captured) throw new Error(captured.refusal);
  expect(captured.body.objects.map((o) => [o.x, o.y])).toEqual(corners);

  const record: BlueprintRecord = {
    id: 'largest', name: 'Largest', folder: null, author: null, origin: null, savedAt: 1, appVersion: '', body: captured.body, thumbs: { flat: '', lifted: '' },
  };
  const read = decodeBlueprints(encodeBlueprints([record]));
  if ('error' in read) throw new Error(read.error);
  expect(read.records[0]!.body).toEqual(captured.body);

  const target = world();
  const laid = placeBlueprint(target.sandbox.door(), read.records[0]!.body, { at, quarters: 0 }, { blueprint: record.id, name: record.name, origin: null });
  expect(laid.skips).toEqual({ ground: 0, objects: 0, capped: 0, unknown: 0 });
  expect(laid.group?.frame).toEqual(frame);
  expect(isLegalMap(target.state, target.sandbox.kit.registry)).toBe(true);

  const reopened = deserialize(serialize(target.state), target.state.template);
  expect(reopened.groups?.map((g) => ({ frame: g.frame, objects: g.objects.length, cells: g.cells.length })))
    .toEqual([{ frame, objects: laid.placed.length, cells: laid.cells.length }]);
});
