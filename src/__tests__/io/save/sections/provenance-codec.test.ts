import { describe, it, expect } from 'vitest';
import { LEDGER_MAX, ProvenanceTracker } from '../../../../core/provenance/tracker';
import { serializeProvenance, deserializeProvenance } from '../../../../io/save/sections/provenance-codec';
import { hasFlag, ProvSource, TaintFlag } from '../../../../core/provenance/types';

describe('provenance serialize', () => {
  it('round-trips ledger + cell taint', () => {
    const t = new ProvenanceTracker(4, 4, { now: () => 0 });
    t.withSource({ source: ProvSource.AiWrite, ai: { model: 'm' } }, () => t.record('create', [{ x: 1, y: 2 }], [], { layers: [1], zones: [2] }));
    const ser = serializeProvenance(t.state);
    const restored = deserializeProvenance(ser, 4, 4);
    expect(restored.ledger.length).toBe(1);
    expect(restored.cellTaint[2]![1]!.contribution.ai).toBe(1);
    expect(restored.cellTaint[1]?.[2] ?? null).toBeNull();
    expect(restored.ledger[0]!.ai?.model).toBe('m');
  });
  it('deserialize(undefined) yields empty state', () => {
    const r = deserializeProvenance(undefined, 2, 2);
    expect(r.ledger).toEqual([]);
    expect(r.cellTaint[0]![0]).toBeNull();
  });
});

describe('the wire ledger is untrusted', () => {
  const base = {
    v: 1 as const, session: {
      aiAnalysisUsed: false, aiWritesUsed: false, aiAcceptedCount: 0,
      proceduralRuns: 0, analysisOnlyCalls: 0, humanAfterAi: false, aiAfterHuman: false,
    },
    cells: [], objects: [],
  };

  it('drops entries that are not operations with a string id', () => {
    const raw = { ...base, ledger: [null, { id: {} }, 'op-1', 7] };
    expect(deserializeProvenance(raw as never, 2, 2).ledger).toEqual([]);
  });

  it('keeps the newest entries up to the ledger cap', () => {
    const ledger = Array.from({ length: LEDGER_MAX + 10 }, (_, i) => ({ id: `op-${i}` }));
    const restored = deserializeProvenance({ ...base, ledger } as never, 2, 2).ledger;
    expect(restored).toHaveLength(LEDGER_MAX);
    expect(restored[restored.length - 1]!.id).toBe(`op-${LEDGER_MAX + 9}`);
  });

  it('drops a ledger that is not an array', () => {
    expect(deserializeProvenance({ ...base, ledger: { length: 3 } } as never, 2, 2).ledger).toEqual([]);
  });
});

describe('the wire record is untrusted', () => {
  it('a forged origin reads Unknown and an out-of-range contribution clamps', () => {
    const raw = {
      v: 1 as const, ledger: [], session: {
        aiAnalysisUsed: false, aiWritesUsed: false, aiAcceptedCount: 0,
        proceduralRuns: 0, analysisOnlyCalls: 0, humanAfterAi: false, aiAfterHuman: false,
      },
      cells: [{ k: '1,1', t: { createdByOp: 'op-1', lastModifiedByOp: 'op-1', origin: 'totally-real-human' as never, contribution: { ai: 99, human: -3, procedural: 0.5 }, flags: 0 } }],
      objects: [{ id: 'o1', t: { createdByOp: 'op-1', lastModifiedByOp: 'op-1', origin: 'ai-write' as never, contribution: { ai: 1, human: 0, procedural: 0 }, flags: 0 } }],
    };
    const st = deserializeProvenance(raw as never, 4, 4);
    const cell = st.cellTaint[1]![1]!;
    expect(cell.origin).toBe(ProvSource.Unknown);
    expect(cell.contribution.ai).toBe(0);
    expect(cell.contribution.human).toBe(0);
    // Cleared flags cannot hide an AI contribution the vector still carries.
    const obj = st.objectTaint.get('o1')!;
    expect(hasFlag(obj.flags, TaintFlag.CONTAINS_AI)).toBe(true);
  });
});

describe('origins on the wire', () => {
  it('a human-made map keeps origin Human and the human_created disclosure across a save and load', () => {
    const t = new ProvenanceTracker(4, 4, { now: () => 0 });
    t.record('create', [{ x: 1, y: 1 }], [{ id: 'o1', kind: 'create' }], { layers: [1], zones: [2] });
    const wire = JSON.parse(JSON.stringify(serializeProvenance(t.state)));
    const restored = new ProvenanceTracker(4, 4, { adopt: deserializeProvenance(wire, 4, 4) });
    const cell = restored.state.cellTaint[1]![1]!;
    expect(cell.origin).toBe(ProvSource.Human);
    expect(hasFlag(cell.flags, TaintFlag.UNKNOWN)).toBe(false);
    expect(restored.state.objectTaint.get('o1')!.origin).toBe(ProvSource.Human);
    expect(restored.getSummary().exportDisclosure).toBe('human_created');
  });

  it('every ProvSource value is read back as itself', () => {
    const sources = Object.values(ProvSource).filter((v): v is ProvSource => typeof v === 'number');
    const cells = sources.map((origin, i) => ({ k: `${i},0`, t: { createdByOp: 'op', lastModifiedByOp: 'op', origin, contribution: { ai: 0, human: 1, procedural: 0 }, flags: 0 } }));
    const st = deserializeProvenance({ v: 1, ledger: [], session: undefined as never, cells, objects: [] }, sources.length, 1);
    expect(st.cellTaint[0]!.map((c) => c!.origin)).toEqual(sources);
  });

  it('an origin outside the enum, or its name as a string, reads Unknown', () => {
    const t = (origin: unknown) => ({ createdByOp: 'op', lastModifiedByOp: 'op', origin, contribution: { ai: 0, human: 1, procedural: 0 }, flags: 0 });
    const cells = [{ k: '0,0', t: t(99) }, { k: '1,0', t: t('Human') }, { k: '2,0', t: t(1.5) }];
    const st = deserializeProvenance({ v: 1, ledger: [], session: undefined as never, cells: cells as never, objects: [] }, 3, 1);
    for (const c of st.cellTaint[0]!) {
      expect(c!.origin).toBe(ProvSource.Unknown);
      expect(hasFlag(c!.flags, TaintFlag.UNKNOWN)).toBe(true);
    }
  });
});

