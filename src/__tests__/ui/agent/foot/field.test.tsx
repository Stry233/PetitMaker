// @vitest-environment jsdom
/** What Send takes from the field, and how a note handed back lands in it. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { I18nProvider } from '../../../../i18n/context';
import type { ComposerRoute } from '../../../../agent/panel';
import * as pictures from '../../../../ui/agent/foot/picture-attach';
import { Field } from '../../../../ui/agent/foot/Field';

const backing = new Map<string, string>();
(globalThis as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => backing.get(k) ?? null,
  setItem: (k: string, v: string) => void backing.set(k, String(v)),
  removeItem: (k: string) => void backing.delete(k),
  clear: () => backing.clear(),
};

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider>{children}</I18nProvider>;
}

function fieldOf(props: Partial<ComponentProps<typeof Field>>): ReactElement {
  return <Field route="order" onSend={() => {}} onDropSuggestion={() => {}} {...props} />;
}

const field = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>('[data-testid="field-input"]')!;
const pressSend = (): void => { fireEvent.click(document.querySelector<HTMLElement>('[data-testid="field-send"]')!); };

const ROUTES: ComposerRoute[] = ['order', 'steer', 'gate-words', 'resume-note'];

describe('the field', () => {
  it('shares one seat for the region and image actions, and keeps a direct way out while marking', () => {
    const region = { bounds: null, onPress: vi.fn() };
    const view = render(fieldOf({ region, attach: true }), { wrapper: Wrapper });
    expect(screen.queryByTestId('field-model-switch')).toBeNull();
    expect(screen.queryByTestId('field-attach')).toBeNull();
    const pick = vi.spyOn(screen.getByTestId('field-attach-input'), 'click');
    fireEvent.click(screen.getByTestId('field-tools'));
    expect(screen.getByTestId('field-attach').querySelector('use')?.getAttribute('href')).toBe('#step-glyph-attach-picture');
    fireEvent.click(screen.getByTestId('field-attach'));
    expect(pick).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('field-tools'));
    fireEvent.click(screen.getByTestId('field-region-mark'));
    expect(region.onPress).toHaveBeenCalledOnce();
    view.rerender(fieldOf({ region, attach: true, marking: true }));
    expect(screen.queryByTestId('field-tools')).toBeNull();
    fireEvent.click(screen.getByTestId('field-region-mark'));
    expect(region.onPress).toHaveBeenCalledTimes(2);
  });

  it('accepts picker and clipboard images but leaves file drops to the map importer', async () => {
    const read = vi.spyOn(pictures, 'readPicture').mockResolvedValue({ src: 'image', thumb: 'thumb' });
    try {
      render(fieldOf({ attach: true }), { wrapper: Wrapper });
      const files = [new File(['x'], 'map.png', { type: 'image/png' })];
      expect(fireEvent.drop(field(), { dataTransfer: { files } })).toBe(true);
      expect(read).not.toHaveBeenCalled();
      await act(async () => { fireEvent.paste(field(), { clipboardData: { files } }); });
      await act(async () => { fireEvent.change(screen.getByTestId('field-attach-input'), { target: { files } }); });
      expect(screen.getAllByTestId('field-picture-remove')).toHaveLength(2);
      fireEvent.click(screen.getAllByTestId('field-picture-remove')[0]!);
      expect(screen.getAllByTestId('field-picture-remove')).toHaveLength(1);
    } finally {
      read.mockRestore();
    }
  });

  it.each(ROUTES)('[ASST-59] sends nothing from an empty field with no suggestion showing on the %s route', (route) => {
    const onSend = vi.fn();
    render(fieldOf({ route, onSend, suggestion: null }), { wrapper: Wrapper });
    fireEvent.keyDown(field(), { key: 'Enter' });
    pressSend();
    fireEvent.change(field(), { target: { value: '  \n ' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    pressSend();
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('[ASST-59] sends the suggestion showing in an empty field as typed text on the %s route, by Send and by Enter', (route) => {
    const onSend = vi.fn();
    const onDropSuggestion = vi.fn();
    const view = render(fieldOf({ route, onSend, onDropSuggestion, suggestion: 'Yes, go on' }), { wrapper: Wrapper });
    pressSend();
    expect(onSend).toHaveBeenCalledExactlyOnceWith('Yes, go on');
    expect(onDropSuggestion).toHaveBeenCalledOnce();
    view.rerender(fieldOf({ route, onSend, onDropSuggestion, suggestion: 'Make it larger' }));
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onSend).toHaveBeenLastCalledWith('Make it larger');
    expect(field().value).toBe('');
  });

  it('[ASST-59] sends what was typed, never the suggestion it replaced', () => {
    const onSend = vi.fn();
    render(fieldOf({ onSend, suggestion: 'Yes, go on' }), { wrapper: Wrapper });
    fireEvent.change(field(), { target: { value: 'No, stop' } });
    pressSend();
    expect(onSend).toHaveBeenCalledExactlyOnceWith('No, stop');
  });

  it('[ASST-59] copies the suggestion into the field on Tab, from where Enter sends it as typed', () => {
    const onSend = vi.fn();
    render(fieldOf({ onSend, suggestion: 'Yes, go on' }), { wrapper: Wrapper });
    fireEvent.keyDown(field(), { key: 'Tab' });
    expect(field().value).toBe('Yes, go on');
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledExactlyOnceWith('Yes, go on');
  });

  /** A session's returned notes as the field is handed them: the text, given up as it is taken. */
  function returnedNotes(text: string) {
    let waiting: string | null = text;
    return {
      props: () => (waiting === null ? {} : { returned: waiting }),
      onTakeReturned: () => { const taken = waiting; waiting = null; return taken; },
    };
  }

  it('[ASST-58] puts a note handed back into an empty field, once', () => {
    const notes = returnedNotes('make the roofs red');
    const view = render(fieldOf({ ...notes.props(), onTakeReturned: notes.onTakeReturned }), { wrapper: Wrapper });
    expect(field().value).toBe('make the roofs red');
    view.rerender(fieldOf({ ...notes.props(), onTakeReturned: notes.onTakeReturned }));
    expect(field().value).toBe('make the roofs red');
  });

  it('[ASST-58] leaves a note handed back with the session while the panel is put away', () => {
    const notes = returnedNotes('make the roofs red');
    const view = render(fieldOf({ ...notes.props(), onTakeReturned: notes.onTakeReturned, away: true }), { wrapper: Wrapper });
    expect(field().value).toBe('');
    expect(notes.props()).toEqual({ returned: 'make the roofs red' });
    view.rerender(fieldOf({ ...notes.props(), onTakeReturned: notes.onTakeReturned, away: false }));
    expect(field().value).toBe('make the roofs red');
  });

  it('[ASST-58] adds a note handed back after what is typed, on its own line', () => {
    const view = render(fieldOf({}), { wrapper: Wrapper });
    fireEvent.change(field(), { target: { value: 'add a pond' } });
    const notes = returnedNotes('make the roofs red');
    view.rerender(fieldOf({ ...notes.props(), onTakeReturned: notes.onTakeReturned }));
    expect(field().value).toBe('add a pond\nmake the roofs red');
  });
});
