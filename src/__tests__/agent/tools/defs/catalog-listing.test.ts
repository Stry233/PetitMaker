import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from '../../../../agent/prompts';
import { getCatalogItemTool } from '../../../../agent/tools/defs/inspect';
import type { AgentToolDeps } from '../../../../agent/tools';
import { createDefaultRegistry } from '../../../../rules';
import { getAllItems } from '../../../../state/catalog/catalog';

const lookup = async (args: Record<string, unknown>): Promise<string> => {
  const outcome = await getCatalogItemTool.run!({} as AgentToolDeps, args as never);
  return typeof outcome === 'string' ? outcome : outcome.content;
};

describe('the catalogue as the assistant reads it', () => {
  it('names every item id either in CATALOG or in its category\'s listing', async () => {
    const prompt = buildSystemPrompt(createDefaultRegistry(), { uiLocale: 'en' });
    const catalog = prompt.slice(prompt.indexOf('# CATALOG'), prompt.indexOf('\n# ', prompt.indexOf('# CATALOG') + 1));
    const listings = new Map<string, string>();
    for (const item of getAllItems()) {
      if (catalog.includes(` ${item.id}=`)) continue;
      if (!listings.has(item.category)) listings.set(item.category, await lookup({ category: item.category, query: '' }));
      const listed = listings.get(item.category)!;
      const byName = listed.includes(` ${item.id}=`) ? listed : await lookup({ category: item.category, query: item.id });
      expect(byName).toContain(` ${item.id}=`);
    }
    expect(listings.size).toBeGreaterThan(0);
  });

  it('finds an item by a word of its name in the interface language', async () => {
    const item = getAllItems().find((i) => i.name.zh !== undefined && i.name.zh.length >= 2)!;
    expect(await lookup({ query: item.name.zh!.slice(0, 2) })).toContain(` ${item.id}=`);
  });

  it('still gives one item in full by its id', async () => {
    expect(await lookup({ id: 'bridge-plank' })).toContain('waterSpan');
  });
});
