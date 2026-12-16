import type { Translate, I18nKey } from '../../../i18n/keys';
import { providerName } from '../../../i18n/terms/providers';
import { isRegionSplit, type KeyShape, type ProviderId, type SetupRepair } from '../../../agent/panel';
import type { FloatMenuItem } from '../../primitives/surface/FloatMenu';
import type { EndpointProblem } from '../../../platform/remote/endpoint-url';
import { PROVIDER_ROSTER } from './setup-parts';

/** The refusal under the address field, by why the typed address cannot be used. */
export const ENDPOINT_PROBLEM_NOTES: Record<EndpointProblem, I18nKey> = {
  invalid: 'agent.setup_endpoint_invalid',
  http: 'agent.setup_endpoint_http',
};

export interface RowFace { id: ProviderId | null; name: string; sub: string; dim: boolean }

/** The provider a key's shape names, or null while the shape names none or more than one. */
function shapedProvider(shape: KeyShape): ProviderId | null {
  return shape === 'empty' || shape === 'partial' || shape === 'ambiguous' || shape === 'unknown' ? null : shape;
}

/** Derives the provider row's identity, status copy and emphasis from setup state. */
export function rowFace(a: {
  t: Translate; shape: KeyShape; pinned: ProviderId | null; checking: boolean;
  refused: boolean;
}): RowFace {
  const { t, shape, pinned, checking, refused } = a;
  if (refused) {
    const id = pinned ?? shapedProvider(shape);
    return {
      id,
      name: id ? providerName(id, t) : t('agent.setup_row_provider'),
      sub: t('agent.setup_row_refused'),
      dim: false,
    };
  }
  // An explicit provider choice takes priority over automatic reading status.
  if (pinned) {
    return {
      id: pinned,
      name: providerName(pinned, t),
      sub: t(checking ? 'agent.setup_row_pinned_checking' : 'agent.setup_row_pinned'),
      dim: false,
    };
  }
  if (shape === 'ambiguous') {
    return {
      id: null,
      name: t('agent.setup_row_two'),
      sub: t('agent.setup_row_sofar'),
      dim: false,
    };
  }
  const shaped = shapedProvider(shape);
  if (shaped === null) {
    return { id: null, name: t('agent.setup_row_any'), sub: t('agent.setup_row_any_sub'), dim: true };
  }
  return {
    id: shaped,
    name: providerName(shaped, t),
    sub: t(checking ? 'agent.setup_row_checking' : 'agent.setup_row_sofar'),
    dim: false,
  };
}

/** The sentence under the row, or none. `danger` is the refusal's own ink. */
export function noteLine(a: {
  t: Translate; shape: KeyShape; pinned: ProviderId | null; typing: boolean; checking: boolean;
  refused: boolean; needsEndpoint: boolean; held: boolean;
}): { text: string; danger: boolean } | null {
  const { t, shape, pinned, typing, checking, refused, needsEndpoint, held } = a;
  if (refused) return { text: t('agent.setup_key_refused'), danger: true };
  // A missing endpoint prevents every key check and takes priority in the note.
  if (needsEndpoint) return { text: t('agent.setup_say_custom'), danger: false };
  if (shape === 'ambiguous') {
    return { text: t('agent.setup_note_ambiguous_wait'), danger: false };
  }
  if (pinned && checking) return { text: t('agent.setup_note_pinned_checking', { name: providerName(pinned, t) }), danger: false };
  const shaped = shapedProvider(shape);
  if (shaped !== null && checking) return { text: t('agent.setup_note_shaped', { name: providerName(shaped, t) }), danger: false };
  if (!typing) return held ? { text: t('agent.setup_note_replaces'), danger: false } : null;
  if (shape === 'partial') return { text: t('agent.setup_note_partial'), danger: false };
  if (shape === 'unknown') return { text: t('agent.setup_note_unknown'), danger: false };
  return null;
}

/** The foot's words. `recheck` carries two, chosen at the call site by what failed. */
export const FOOT_LABEL: Record<SetupRepair, I18nKey> = {
  recheck: 'agent.setup_use_this_key',
  manual: 'agent.setup_pick_provider',
  address: 'agent.setup_give_address',
  reenter: 'agent.setup_back',
};

/** What a sign-in round says at each standing: the setup note while it stands, the toast once it ends. */
export const SIGN_IN_COPY = {
  waiting: 'agent.setup_sign_in_waiting',
  blocked: 'agent.setup_sign_in_blocked',
  denied: 'agent.setup_sign_in_denied',
  failed: 'agent.setup_sign_in_failed',
} as const satisfies Record<string, I18nKey>;

/** The provider list's item for an agent outside the app; no provider has this id. */
export const OUTSIDE_ITEM = 'outside';
/** The protocol such an agent connects by, written the same in every language. */
const OUTSIDE_PROTOCOL = 'MCP';

/** The item for an agent outside the app, which ends the list of providers, named by its protocol as a region names its row. */
function outsideItem(t: Translate): FloatMenuItem {
  return { id: OUTSIDE_ITEM, label: t('agent.outside_name'), sub: OUTSIDE_PROTOCOL };
}

/** The provider row's face while an agent outside the app is chosen. */
export function outsideFace(t: Translate): RowFace {
  return { id: null, name: t('agent.outside_name'), sub: OUTSIDE_PROTOCOL, dim: false };
}

/** The settings' provider list: every provider, the custom endpoint, and with `outside` the item for an agent
 *  outside the app, which `busy` holds unavailable: one job has the map at a time, and the assistant's own runs. */
export function providerItems(t: Translate, outside: boolean, busy = false): FloatMenuItem[] {
  return [
    ...PROVIDER_ROSTER.map((id) => ({ id, label: providerName(id, t) })),
    { id: 'custom', label: providerName('custom', t), separated: true },
    ...(outside ? [{ ...outsideItem(t), disabled: busy }] : []),
  ];
}

/** Provider-menu items, with compatibility hints for ambiguous keys; with `outside`, the item for an agent outside the app follows the custom endpoint. */
export function rosterItems(t: Translate, shape: KeyShape, pinned: boolean, regionProvider: ProviderId | null, outside = false): FloatMenuItem[] {
  const amb = shape === 'ambiguous';
  const roster = regionProvider ? [regionProvider, ...PROVIDER_ROSTER.filter(id => id !== regionProvider)] : PROVIDER_ROSTER;
  const items: FloatMenuItem[] = roster.flatMap<FloatMenuItem>((id, index) => {
    const separated = regionProvider !== null && index === 1;
    if (isRegionSplit(id)) {
      return ([0, 1] as const).map((region) => ({
        id: `${id}:${region}`, label: providerName(id, t),
        sub: t(region === 0 ? 'agent.endpoint_global' : 'agent.endpoint_cn'),
        separated: separated && region === 0,
      }));
    }
    return [{ id, label: providerName(id, t), separated }];
  });
  items.push({
    id: 'custom',
    label: t('agent.setup_custom_endpoint'),
    separated: true,
    ...(amb ? { sub: t('agent.setup_gateway_fits') } : {}),
  });
  if (outside) items.push(outsideItem(t));
  if (pinned) items.push({ id: 'automatic', label: t('agent.setup_detect_automatically'), separated: true });
  return items;
}

/** Returns the endpoint host for the status card's fact, or an empty string while the address is incomplete. */
export function urlHost(raw: string): string {
  try { return new URL(raw.trim()).host; } catch { return ''; }
}
