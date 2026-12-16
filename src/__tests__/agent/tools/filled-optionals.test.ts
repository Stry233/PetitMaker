/** An optional argument a provider fills with an empty value reads as one the call left out, on every tool. */
import { describe, expect, it } from 'vitest';
import { checkToolArgs } from '../../../agent/tools';
import { TOOLS } from '../../../agent/tools/registry';
import { obj, type Shape } from '../../../agent/tools/schema';

type AnyField = Shape[string];
type Wire = { type?: string | string[]; minimum?: number; items?: Wire };

/** The empty values a provider that sends every argument writes for one of this wire type. */
function fillers(wire: Wire): unknown[] {
  const types = Array.isArray(wire.type) ? wire.type : [wire.type];
  const out: unknown[] = [];
  if (types.includes('string')) out.push('', ' ');
  if (types.includes('array')) out.push([], ...(wire.items?.type === 'string' ? [['']] : []));
  if (types.includes('object')) out.push({});
  if ((types.includes('integer') || types.includes('number')) && (wire.minimum ?? 0) > 0) out.push(0);
  return out;
}

/** Every optional argument under `shape`, with the path that names it: nested objects and list items included. */
function optionals(shape: Shape, at: string): { path: string; field: AnyField }[] {
  return Object.entries(shape).flatMap(([key, field]) => {
    const path = at === '' ? key : `${at}.${key}`;
    const inner = (f: AnyField, p: string): { path: string; field: AnyField }[] => {
      const nested = f as AnyField & { shape?: Shape; item?: AnyField };
      return [...(nested.shape ? optionals(nested.shape, p) : []), ...(nested.item ? inner(nested.item, `${p}[]`) : [])];
    };
    return [...(field.required ? [] : [{ path, field }]), ...inner(field, path)];
  });
}

const refusal = (name: string, input: Record<string, unknown>): string => {
  const checked = checkToolArgs(name, input);
  return 'refusal' in checked ? checked.refusal.content.split('\n')[0]! : 'accepted';
};

describe('optional arguments sent empty', () => {
  it('[ASST-82] read as left out on every registered tool, at every depth', () => {
    const refused: string[] = [];
    let walked = 0;
    for (const [name, spec] of Object.entries(TOOLS)) {
      for (const { path, field } of optionals((spec.input as { shape: Shape }).shape, '')) {
        walked++;
        const alone = obj({ value: field });
        const nulled = alone.check({ value: null }, '');
        if (!nulled.ok) refused.push(`${name} ${path} = null: ${nulled.problem}`);
        for (const filler of fillers(field.json() as Wire)) {
          const checked = alone.check({ value: filler }, '');
          if (!checked.ok) refused.push(`${name} ${path} = ${JSON.stringify(filler)}: ${checked.problem}`);
          else if ('value' in checked.value) refused.push(`${name} ${path} = ${JSON.stringify(filler)}: kept`);
        }
      }
    }
    expect(walked).toBeGreaterThan(100);
    expect(refused).toEqual([]);
  });

  it('[ASST-82] run the calls such a provider sends', () => {
    expect(refusal('undo', { steps: 0 })).toBe('accepted');
    expect(refusal('set_annotation', { kind: 'zone', tag: 'homes', color: '', points: [], shapes: [{ type: 'rect', x1: 1, y1: 1, x2: 4, y2: 4 }] })).toBe('accepted');
    expect(refusal('delegate_task', { x1: 1, y1: 1, x2: 9, y2: 9, goal: 'a grove', label: '', include: [], interfaces: '', skills: [''] })).toBe('accepted');
  });

  it('keep a value that says something, and a required argument keeps its check', () => {
    expect(checkToolArgs('undo', { steps: 2 })).toEqual({ input: { steps: 2 } });
    expect(refusal('undo', { steps: -1 })).not.toBe('accepted');
    expect(refusal('set_annotation', { kind: 'bogus' })).not.toBe('accepted');
    expect(refusal('delegate_task', { label: 'grove', x1: null, y1: 1, x2: 9, y2: 9, goal: 'a grove' })).toMatch(/x1 is required/);
    expect(refusal('remove_annotation', { id: '' })).toBe('accepted');
    expect(checkToolArgs('remove_annotation', { id: '' })).toEqual({ input: { id: '' } });
  });
});
