/** A helper is one figure wherever it shows: the panel and the map give it the same number and mark. */
import { describe, expect, it } from 'vitest';
import { PROTOCOL, type HelperView, type OpRow } from '../../../../agent/panel';
import { translateFor } from '../../../../i18n/context';
import type { Translate } from '../../../../i18n/keys';
import { HELPER_MARK, jobHelpers } from '../../../../ui/agent/derive/helpers';
import { siteHelpers } from '../../../../ui/agent/site/use-panel-site';

const t: Translate = (key, params) => translateFor('en', key, params);

const handOver = (callId: string): OpRow => ({ callId, name: PROTOCOL.delegate, status: 'ok', summary: '', isRead: false });

const helper = (label: string, state: HelperView['state']): HelperView => ({
  label, task: '', area: { origin: { x: 0, y: 0 }, width: 10, height: 10 }, state, turn: { n: 1, of: 8 }, ops: [],
});

describe('a helper after a refused hand-over', () => {
  // The first hand-over was refused and briefed nobody; the two after it each briefed a helper.
  const ops = [handOver('refused'), handOver('harbour'), handOver('orchard')];
  const briefed: Record<string, HelperView> = { harbour: helper('Harbour', 'working'), orchard: helper('Orchard', 'asking') };
  const inPanel = jobHelpers({ ops }, (row) => briefed[row.callId]);
  const onMap = siteHelpers(inPanel, t);

  it('numbers only the helpers that exist, from the first', () => {
    expect(inPanel.map(({ callId, ordinal }) => [callId, ordinal])).toEqual([['harbour', 0], ['orchard', 1]]);
  });

  it('wears the same number and mark on the map as in the panel', () => {
    expect(onMap.map(({ id, ordinal, state }) => [id, ordinal, state]))
      .toEqual(inPanel.map(({ callId, ordinal, view }) => [callId, ordinal, HELPER_MARK[view.state]]));
  });

  it('keeps its number on the map when an earlier helper has ended', () => {
    const later = jobHelpers({ ops }, (row) => ({ ...briefed, harbour: helper('Harbour', 'done') })[row.callId]);
    expect(siteHelpers(later, t).map(({ id, ordinal }) => [id, ordinal])).toEqual([['orchard', 1]]);
  });
});
