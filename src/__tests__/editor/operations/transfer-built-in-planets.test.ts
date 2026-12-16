/**
 * Changing planet with the build aboard, between the built-in planets with a generated build. The
 * transfer has no per-planet code; `transfer-operation.test.ts` carries hand-built maps between
 * synthetic planets. The outcome's counts are re-derived from the two maps, not from the transfer's
 * own refusals.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { newMap, generateMap, transferMap } from '../../../editor/operations';
import { anchorOffset } from '../../../tools/generation/transfer';
import { currentEditor, editorPort } from '../../../editor/live/context';
import { getMapTemplate } from '../../../config/maps';
import { createDefaultRegistry } from '../../../rules';
import { getCell } from '../../../core/model/grid-model';
import { templateAnchor } from '../../../core/model/planet/landmarks';
import { mapFingerprint } from '../../../core/model/fingerprint';
import { CommandType, TerrainType } from '../../../core/model/types';
import type { GridState } from '../../../core/model/types';
import { defaultConfig, type GenerateConfig } from '../../../tools/generation/recipe';
import { ANCHOR_LANDMARK } from '../../_support/anchor';
import { diffOf, underLandmarks } from './_transfer';

const config = (seed: number): GenerateConfig => (defaultConfig('designed', { maxElevation: 4, seed, richness: 1 }));

const keepRate = (moved: number, dropped: number): number =>
  moved + dropped === 0 ? 1 : moved / (moved + dropped);

const rules = createDefaultRegistry();

/** Whether the destination would take terrain at this cell, asked of the rules as the operation
 *  asks them. */
function takesTerrain(dest: GridState, x: number, y: number): boolean {
  const cell = getCell(dest.cells, x, y);
  if (!cell) return false;
  return rules.validatePreCommand({
    type: CommandType.PaintTerrain,     cells: [{ x, y }], terrainType: TerrainType.Mountain, elevation: 1,
  }, dest).length === 0;
}

beforeEach(() => newMap(editorPort, 'hexia'));

describe('transfer between the built-in planets', () => {
  for (const [from, to] of [['hexia', 'tafa'], ['tafa', 'hexia']] as const) {
    it(`carries the build from ${from} to ${to} and reports what the map shows`, async () => {
      newMap(editorPort, from);
      await generateMap(currentEditor()!, { config: config(4242), region: null });
      const source = currentEditor()!.state;
      const behind = underLandmarks(source);
      const sourceCells = source.cells.flatMap((row, y) => row.filter((c, x) => c.terrain && !behind.has(`${x},${y}`))).length;
      const sourceObjects = [...source.objects.values()].filter((o) => !o.locked).length;
      expect(sourceCells, 'the generator built something to carry').toBeGreaterThan(1000);
      expect(sourceObjects, 'and decorated it').toBeGreaterThan(100);

      const outcome = transferMap(editorPort, currentEditor()!, { target: to });
      const dest = currentEditor()!.state;

      expect(dest.template.id).toBe(to);
      expect(outcome.target.id).toBe(to);
      expect(outcome.carried).toBe(true);
      expect(outcome.offset).toEqual(anchorOffset(source.template, dest.template));

      // The report is the state diff, not a tally of refusals.
      const diff = diffOf(source, dest, outcome.offset);
      expect({ moved: outcome.moved, dropped: outcome.dropped }).toEqual(diff);
      expect(outcome.moved.cells + outcome.dropped.cells).toBe(sourceCells);
      expect(outcome.moved.objects + outcome.dropped.objects).toBe(sourceObjects);

      // Of what lands on ground the destination takes, nearly all arrives; the remainder is Γ
      // fillets whose wrapping context does not survive the move.
      let onGround = 0, lostOnGround = 0;
      for (let y = 0; y < source.template.height; y++) {
        for (let x = 0; x < source.template.width; x++) {
          if (!source.cells[y]?.[x]?.terrain) continue;
          if (!takesTerrain(dest, x + outcome.offset.x, y + outcome.offset.y)) continue;
          onGround++;
          if (!getCell(dest.cells, x + outcome.offset.x, y + outcome.offset.y)?.terrain) lostOnGround++;
        }
      }
      expect(keepRate(onGround - lostOnGround, lostOnGround)).toBeGreaterThanOrEqual(0.99);

      // Over the whole build the rest of the loss is the destination's shore refusing blocks that
      // would bleed onto it, which no transfer can carry.
      expect(keepRate(outcome.moved.cells, outcome.dropped.cells)).toBeGreaterThanOrEqual(0.97);
      expect(keepRate(outcome.moved.objects, outcome.dropped.objects)).toBeGreaterThanOrEqual(0.98);

      expect(outcome.violations).toEqual([]);
      expect(rules.validatePostStroke(dest)).toEqual([]);
    });
  }

  it('[PLAN-24] gives the destination its OWN plaza, not the one it was carrying', async () => {
    await generateMap(currentEditor()!, { config: config(7), region: null });
    transferMap(editorPort, currentEditor()!, { target: 'tafa' });

    const dest = currentEditor()!.state;
    const plazas = [...dest.objects.values()].filter((o) => o.catalogId === ANCHOR_LANDMARK.id);
    expect(plazas).toHaveLength(1);
    const tafa = getMapTemplate('tafa');
    expect(plazas[0]!.position).toEqual({ x: templateAnchor(tafa)!.x, y: templateAnchor(tafa)!.y });
    expect(plazas[0]!.width).toBe(templateAnchor(tafa)!.width);
    expect(plazas[0]!.height).toBe(templateAnchor(tafa)!.height);
  });

  it('[PLAN-26] opens the destination on a fresh history: a transfer is not undoable', async () => {
    await generateMap(currentEditor()!, { config: config(11), region: null });
    transferMap(editorPort, currentEditor()!, { target: 'tafa' });
    expect(currentEditor()!.executor.historyDepth()).toBe(0);
  });

  it('[PLAN-26] is deterministic: the same build on the same planet arrives the same way twice', async () => {
    await generateMap(currentEditor()!, { config: config(99), region: null });
    const first = transferMap(editorPort, currentEditor()!, { target: 'tafa' });
    const firstMap = mapFingerprint(currentEditor()!.state);

    newMap(editorPort, 'hexia');
    await generateMap(currentEditor()!, { config: config(99), region: null });
    const second = transferMap(editorPort, currentEditor()!, { target: 'tafa' });

    expect(second).toEqual(first);
    expect(mapFingerprint(currentEditor()!.state)).toBe(firstMap);
  });
});

describe('starting fresh instead', () => {
  it('is the plain new-map path, down to the map', async () => {
    await generateMap(currentEditor()!, { config: config(5), region: null });
    const outcome = transferMap(editorPort, currentEditor()!, { target: 'tafa', carry: false });
    const started = mapFingerprint(currentEditor()!.state);

    expect(outcome.carried).toBe(false);
    expect(outcome.moved).toEqual({ cells: 0, objects: 0 });
    expect(outcome.dropped).toEqual({ cells: 0, objects: 0 });

    newMap(editorPort, 'tafa');
    expect(mapFingerprint(currentEditor()!.state)).toBe(started);
  });

  it('is what carrying an empty map amounts to as well', () => {
    const carried = transferMap(editorPort, currentEditor()!, { target: 'tafa' });
    const arrived = mapFingerprint(currentEditor()!.state);

    expect(carried.moved).toEqual({ cells: 0, objects: 0 });
    expect(carried.dropped).toEqual({ cells: 0, objects: 0 });

    newMap(editorPort, 'tafa');
    expect(mapFingerprint(currentEditor()!.state)).toBe(arrived);
  });
});


describe('provenance moves with the work', () => {
  it('a generated map stays disclosed as procedural after changing planet', async () => {
    newMap(editorPort, 'hexia');
    await generateMap(currentEditor()!, { config: config(99), region: null });
    const source = currentEditor()!.state;
    const beforeSummary = currentEditor()!.executor.getProvenanceSummary();
    expect(beforeSummary.containsProcedural).toBe(true);
    const someId = [...source.objects.values()].find((o) => !o.locked)!.id;
    const beforeAuthor = currentEditor()!.executor.getAuthorship().objectAuthor(someId);

    const outcome = transferMap(editorPort, currentEditor()!, { target: 'tafa' });
    expect(outcome.carried).toBe(true);
    const kit = currentEditor()!;
    const after = kit.executor.getProvenanceSummary();
    expect(after.containsProcedural).toBe(true);
    // The carried object keeps its author instead of arriving as "imported".
    if (kit.state.objects.has(someId)) {
      expect(kit.executor.getAuthorship().objectAuthor(someId)).toBe(beforeAuthor);
    }
    // Cell taint arrived shifted with the ground: some carried cell reports a procedural author.
    const t = kit.state.provenance!;
    const anyProcedural = t.cellTaint.some((row) => row.some((c) => c !== null && c.contribution.procedural > 0.5));
    expect(anyProcedural).toBe(true);
  });
});

