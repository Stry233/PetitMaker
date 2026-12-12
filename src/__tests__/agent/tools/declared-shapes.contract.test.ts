/**
 * Every object and list among a tool's arguments declares what it holds. A decoder that follows the
 * schema sends only what the schema names, so an object with no declared names arrives empty and a
 * list with no declared items cannot be filled: the arguments such a field was meant to carry are
 * out of that decoder's reach.
 */
import { describe, expect, it } from 'vitest';
import { TOOLS } from '../../../agent/tools/registry';
import { toJsonSchema } from '../../../agent/tools/schema';

interface Wire { type?: string | string[]; properties?: Record<string, Wire>; items?: Wire }

const holds = (wire: Wire, type: string): boolean => (Array.isArray(wire.type) ? wire.type.includes(type) : wire.type === type);

/** The fields under `wire` that declare no shape, each by its path. */
function shapeless(wire: Wire, path: string): string[] {
  const out: string[] = [];
  if (holds(wire, 'object')) {
    const fields = Object.entries(wire.properties ?? {});
    if (fields.length === 0) out.push(`${path}: an object with no declared names`);
    for (const [name, field] of fields) out.push(...shapeless(field, `${path}.${name}`));
  }
  if (holds(wire, 'array')) {
    if (!wire.items || wire.items.type === undefined) out.push(`${path}: a list with no declared items`);
    else out.push(...shapeless(wire.items, `${path}[]`));
  }
  return out;
}

describe('the shapes tools declare', () => {
  it('leave no object or list among any tool\'s arguments without declared contents', () => {
    const found: string[] = [];
    for (const [name, spec] of Object.entries(TOOLS)) {
      const top = toJsonSchema(spec.input) as Wire;
      // A tool that takes nothing declares nothing; only what lies under an argument is held to this.
      for (const [arg, field] of Object.entries(top.properties ?? {})) found.push(...shapeless(field, `${name}.${arg}`));
    }
    expect(found).toEqual([]);
  });
});
