// @vitest-environment jsdom
/** The region row of the field: the region it shows, and when it offers to clear it. */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { append, createLog, type SessionLog } from '../../../../agent/core/log';
import { deriveView } from '../../../../agent/core/view/project-view';
import { translateFor } from '../../../../i18n/context';
import { PanelShell } from '../../../../ui/agent/PanelShell';
import { panelProps, renderWithI18n } from '../../../_support/agent-panel';

const BOUNDS = { x1: 2, y1: 2, x2: 11, y2: 11, count: 100 };
const clearLabel = translateFor('en', 'agent.region_clear');

/** The panel over `log` with a region marked. */
function panel(log: SessionLog, onClearRegion = () => {}) {
  return renderWithI18n(<PanelShell {...panelProps({
    view: deriveView(log), connected: true, now: 0, onSend: () => {}, onStop: () => {}, onGateAnswer: () => {},
    bounds: BOUNDS, onMarkRegion: () => {}, onClearRegion,
  })} />);
}

function ordered(): SessionLog {
  const log = createLog();
  append(log, { kind: 'order', text: 'pave the square', mapContext: '', region: BOUNDS });
  return log;
}

describe('the region row of the field', () => {
  it('[ASST-11] shows the region and clears it while no job is in hand', () => {
    const cleared = vi.fn();
    panel(createLog(), cleared);
    expect(screen.getByTestId('field-region-chip')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: clearLabel }));
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['runs', (log: SessionLog) => { void log; }],
    ['is held by a stop', (log: SessionLog) => { append(log, { kind: 'paused' }); }],
    ['is held at its turn limit', (log: SessionLog) => { append(log, { kind: 'jobEnd', outcome: 'capped' }); }],
    ['is held on an error', (log: SessionLog) => {
      append(log, { kind: 'incident', error: { cls: 'network', detail: 'no answer' } });
      append(log, { kind: 'jobEnd', outcome: 'incident' });
    }],
  ])('[ASST-11] shows the region and takes no press on the control that clears it while a job %s', (_how, hold) => {
    const cleared = vi.fn();
    const log = ordered();
    hold(log);
    panel(log, cleared);
    expect(screen.getByTestId('field-region-chip')).toBeTruthy();
    // The control keeps its place in the row, out of reach of a pointer, the keyboard and a screen reader.
    expect(screen.queryByRole('button', { name: clearLabel })).toBeNull();
    const control = screen.getByTestId('region-chip-clear');
    expect(control.tabIndex).toBe(-1);
    fireEvent.click(control);
    expect(cleared).not.toHaveBeenCalled();
  });

  it('[ASST-11] clears the region again once the job has ended', () => {
    const cleared = vi.fn();
    const log = ordered();
    append(log, { kind: 'assistant', parts: [{ kind: 'text', text: 'Paved.', done: true }], stop: 'stop' });
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'Paved.' });
    panel(log, cleared);
    fireEvent.click(screen.getByRole('button', { name: clearLabel }));
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});
