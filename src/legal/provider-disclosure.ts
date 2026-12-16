/** The connection choices the privacy policy discloses, named in a document language. The rosters
 *  themselves belong to the layers above, so a document's reader hands them in (`DisclosedProviders`). */
import { illustrationProviderName, providerName, type AssistantProviderId, type IllustrationProviderId } from '../i18n/terms/providers';
import { loadedTable } from '../i18n/translations';

/** The rosters a privacy policy discloses, each in its own order: the assistant's connection choices
 *  and the illustration studio's. */
export interface DisclosedProviders {
  agent: readonly AssistantProviderId[];
  illustration: readonly IllustrationProviderId[];
}

/** One disclosure entry per connection choice in the AI Agent, in a loaded document language. */
export function agentProviderDisclosureList(ids: DisclosedProviders['agent'], lang: 'en' | 'zh' = 'en'): string[] {
  const strings = loadedTable(lang);
  const named = ids.filter((id) => id !== 'custom').map((id) => providerName(id, key => strings[key] ?? key));
  return [...named, strings['legal.agent_custom_endpoint']!];
}

/** One localized disclosure entry per connection choice in the illustration studio, in a loaded
 *  document language. */
export function illustrationProviderDisclosureList(ids: DisclosedProviders['illustration'], lang: 'en' | 'zh' = 'en'): string[] {
  const strings = loadedTable(lang);
  return ids.map((id) => {
    if (id === 'custom') return strings['legal.illustration_custom_endpoint']!;
    return illustrationProviderName(id, (key) => strings[key] ?? key);
  });
}
