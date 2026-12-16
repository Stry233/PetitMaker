import { afterEach, describe, expect, it } from 'vitest';
import { catalogModelName, __resetModelCatalog } from '../../../../agent/providers/model-catalog';
import { modelLabels } from '../../../../ui/agent/connection/pretty-model';

afterEach(() => __resetModelCatalog());

const named = (ids: string[], nameOf: (id: string) => string | undefined = () => undefined) => ids.map((id) => modelLabels(ids, nameOf).get(id));

describe('the names models are picked by', () => {
  it('[ASST-124] takes the catalogue\'s own name for a model it knows', () => {
    expect(named(['gpt-4o', 'gpt-4o-mini'], (id) => catalogModelName('openai', id))).toEqual(['GPT-4o', 'GPT-4o mini']);
    expect(named(['claude-opus-4-5'], (id) => catalogModelName('claude', id))).toEqual(['Claude Opus 4.5']);
    expect(named(['gpt-4o-2024-11-20'], (id) => catalogModelName('openai', id))).toEqual(['GPT-4o 2024-11-20']);
  });
  it('[ASST-124] names a custom endpoint\'s model as its maker\'s catalogue does', () => {
    const gateway = 'https://gateway.example/v1';
    expect(named(['glm-4.6', 'kimi-k2.6', 'my-model'], (id) => catalogModelName('custom', id, gateway))).toEqual(['GLM-4.6', 'Kimi K2.6', 'My Model']);
  });
  it('[ASST-124] tells dated versions of one model apart by their dates, and leaves a lone dated version plain', () => {
    expect(named(['my-chat', 'my-chat-2024-05-13', 'my-chat-20241120'])).toEqual(['My Chat', 'My Chat 2024-05-13', 'My Chat 2024-11-20']);
    expect(named(['gemini-2.5-flash-preview-05-20'])).toEqual(['Gemini 2.5 Flash Preview']);
    expect(named(['deepseek-v4-flash-ga-260731'])).toEqual(['DeepSeek V4 Flash']);
  });
  it('[ASST-124] keeps a quantization tag whole and the makers\' own spellings', () => {
    expect(named(['qwen2.5-coder:7b-instruct-q4_K_M', 'qwen3:32b', 'gpt-oss:20b', 'zai-org/GLM-4.6'])).toEqual(['Qwen2.5 Coder 7B Instruct Q4_K_M', 'Qwen3 32B', 'GPT-OSS 20B', 'GLM-4.6']);
  });
});
