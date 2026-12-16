/** The rosters the privacy policy discloses (`legal/provider-disclosure.ts`): every connection choice
 *  of the assistant and of the illustration studio, each in its roster's order. The one composition:
 *  the About window reads it through `panel.ts` and the static legal pages read this module. */
import type { DisclosedProviders } from '../../legal/provider-disclosure';
import { STYLIZE_PROVIDERS } from '../../pipelines/stylize/facts';
import { PROVIDER_IDS } from './defaults';

export const DISCLOSED_PROVIDERS: DisclosedProviders = {
  agent: PROVIDER_IDS,
  illustration: STYLIZE_PROVIDERS.map((provider) => provider.id),
};
