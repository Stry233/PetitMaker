// @vitest-environment jsdom
/** The step in hand while the model shows no words: the panel says it is waiting instead of holding an empty window. */
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { NowCell } from '../../../../ui/agent/stage/NowCell';
import { renderWithI18n } from '../../../_support/agent-panel';

const cell = (words: string, working: boolean) => (
  <NowCell glyph={null} head="Reading the map and the order" sub="" live={false} working={working} thought={{ words, streaming: working && words !== '' }} />
);

describe('the step in hand before the model has shown any words', () => {
  it('shows that it is waiting while the job proceeds', () => {
    renderWithI18n(cell('', true));
    expect(screen.getByTestId('stage-now-waiting')).toBeTruthy();
  });

  it('shows the words in place of the waiting once some have arrived', () => {
    renderWithI18n(cell('The court goes on the west side.', true));
    expect(screen.queryByTestId('stage-now-waiting')).toBeNull();
    expect(screen.getByTestId('thought-stream')).toBeTruthy();
  });

  it('says nothing of waiting on a job that does not proceed', () => {
    renderWithI18n(cell('', false));
    expect(screen.queryByTestId('stage-now-waiting')).toBeNull();
    expect(screen.queryByTestId('thought-stream')).toBeNull();
  });
});
