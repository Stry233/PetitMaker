// @vitest-environment jsdom
/** The field's Add menu: what it offers with an order, what a model that takes no pictures or a full order leaves of it, and the pictures chosen. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { GESTURE_TIMING } from '../../../../platform/input/gesture-timing';
import { append, createLog, type SessionLog } from '../../../../agent/core/log';
import { deriveView } from '../../../../agent/core/view/project-view';
import { translateFor } from '../../../../i18n/context';
import { PanelShell } from '../../../../ui/agent/PanelShell';
import type { PanelAttachProps } from '../../../../ui/agent/panel-shell-props';
import { panelProps, renderWithI18n } from '../../../_support/agent-panel';

const en = (key: Parameters<typeof translateFor>[1], params?: Record<string, number>) => translateFor('en', key, params);
const PICTURE = 'data:image/jpeg;base64,AAAA';
const OTHER = 'data:image/jpeg;base64,BBBB';
const MAX = 4;
const BOUNDS = { x1: 2, y1: 3, x2: 13, y2: 10, count: 90 };

function attachOf(over: Partial<PanelAttachProps> = {}): PanelAttachProps {
  return { reads: true, reading: false, accept: 'image/png', max: MAX, chosen: [], onFiles: vi.fn(), onView: vi.fn(), onRemove: vi.fn(), ...over };
}

function panel(
  log: SessionLog, attach: PanelAttachProps, onMarkRegion = () => {},
  region: { bounds?: typeof BOUNDS; marking?: boolean; onClearRegion?: () => void } = {},
) {
  return renderWithI18n(<PanelShell
    {...panelProps({
      view: deriveView(log), connected: true, now: 0, onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion, onClearRegion: () => {},
      ...region,
    })}
    attach={attach}
  />);
}

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: en('agent.add') }));
/** The folded row of what the next order carries, and the folded pictures under a sent order. */
const fold = () => screen.getByRole('button', { name: en('agent.given_show') });
const pile = () => screen.getByRole('button', { name: en('agent.order_pictures_show') });
const removes = () => screen.queryAllByRole('button', { name: en('agent.picture_remove') });
/** The chosen pictures a reader reaches, each a control that shows it large. */
const views = () => screen.queryAllByRole('button', { name: en('agent.picture_view') });
/** The pictures under a sent order that a reader reaches: none while they stand folded. */
const reached = () => screen.queryAllByRole('button').filter((el) => el.getAttribute('data-testid') === 'stage-order-picture');
/** What the nodes a control names as its description say, which a screen reader reads after its name. */
const described = (el: Element): string => (el.getAttribute('aria-describedby') ?? '').split(' ')
  .map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
const row = (key: Parameters<typeof translateFor>[1]) => screen.getByRole('menuitem', { name: en(key) }) as HTMLButtonElement;

describe('the Add menu of the field', () => {
  it('[ASST-128] offers a picture, the current view and marking a region with the next order', () => {
    const attach = attachOf();
    const marked = vi.fn();
    panel(createLog(), attach, marked);
    openMenu();
    expect([row('agent.add_picture').disabled, row('agent.add_view').disabled, row('agent.region_mark').disabled]).toEqual([false, false, false]);

    fireEvent.click(row('agent.add_view'));
    expect(attach.onView).toHaveBeenCalledTimes(1);
    openMenu();
    fireEvent.click(row('agent.region_mark'));
    expect(marked).toHaveBeenCalledTimes(1);
  });

  it('[ASST-11] is the region\'s own pressed control while a region is being marked, and one press on it ends the marking', () => {
    const marked = vi.fn();
    panel(createLog(), attachOf(), marked, { marking: true });
    // It is named for the marking and offers no menu, as the control that started the marking is.
    expect(screen.queryByRole('button', { name: en('agent.add') })).toBeNull();
    const seat = screen.getByRole('button', { name: en('agent.region_mark') });
    expect([seat.getAttribute('aria-pressed'), seat.getAttribute('aria-haspopup'), seat.getAttribute('aria-expanded')]).toEqual(['true', null, null]);
    fireEvent.click(seat);
    expect(marked).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menuitem', { name: en('agent.region_mark') })).toBeNull();
  });

  it('[ASST-129] dims the picture rows under the reason on a model that takes none, and still marks a region', () => {
    const attach = attachOf({ reads: false });
    const marked = vi.fn();
    panel(createLog(), attach, marked);
    openMenu();
    // Each dimmed row stays in reach of the keys and a screen reader, and says the reason as its description.
    for (const key of ['agent.add_picture', 'agent.add_view'] as const) {
      const dimmed = row(key);
      expect([dimmed.disabled, dimmed.getAttribute('aria-disabled'), described(dimmed)]).toEqual([false, 'true', en('agent.add_no_pictures')]);
      dimmed.focus();
      expect(document.activeElement).toBe(dimmed);
    }
    expect(row('agent.region_mark').getAttribute('aria-disabled')).not.toBe('true');

    fireEvent.click(row('agent.add_view'));
    expect(attach.onView).not.toHaveBeenCalled();
    fireEvent.click(row('agent.region_mark'));
    expect(marked).toHaveBeenCalledTimes(1);
  });

  it('[ASST-129] keeps the chosen pictures in the field under the reason while the model takes none, each still taken off', () => {
    const one = attachOf({ reads: false, chosen: [{ from: 'file', src: PICTURE }] });
    const view = panel(createLog(), one);
    // One picture alone: the row says why it goes with no order, in place of where it would go.
    expect(screen.getByText(en('agent.add_no_pictures'))).toBeTruthy();
    expect(screen.queryByText(en('agent.picture_row_file'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en('agent.picture_remove') }));
    expect(one.onRemove).toHaveBeenCalledWith(0);
    view.unmount();

    const two = attachOf({ reads: false, chosen: [{ from: 'file', src: PICTURE }, { from: 'view', src: OTHER }] });
    panel(createLog(), two);
    // Several: the folded row says the reason beside its count, and to a screen reader after it.
    expect(screen.getByText(en('agent.add_no_pictures'))).toBeTruthy();
    expect(described(fold())).toContain(en('agent.add_no_pictures'));
    fireEvent.click(fold());
    fireEvent.click(removes()[1]!);
    expect(two.onRemove).toHaveBeenCalledWith(1);
  });

  it('[ASST-128] dims the picture rows under the limit once the order holds as many pictures as it takes', () => {
    const attach = attachOf({ chosen: Array.from({ length: MAX }, () => ({ from: 'file' as const, src: PICTURE })) });
    const marked = vi.fn();
    panel(createLog(), attach, marked);
    openMenu();
    for (const key of ['agent.add_picture', 'agent.add_view'] as const) {
      expect([row(key).getAttribute('aria-disabled'), described(row(key))]).toEqual(['true', en('agent.add_pictures_full', { n: MAX })]);
    }
    fireEvent.click(row('agent.add_view'));
    expect(attach.onView).not.toHaveBeenCalled();
    fireEvent.click(row('agent.region_mark'));
    expect(marked).toHaveBeenCalledTimes(1);
  });

  it('[ASST-128] shows one chosen picture above the text with where it goes, and takes it off', () => {
    const attach = attachOf({ chosen: [{ from: 'file', src: PICTURE }] });
    panel(createLog(), attach);
    expect(screen.getByText(en('agent.picture_row_file'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en('agent.picture_remove') }));
    expect(attach.onRemove).toHaveBeenCalledWith(0);
  });

  it('[ASST-128] folds several chosen pictures into one row with their count, which opens to take one off', () => {
    const attach = attachOf({ chosen: [{ from: 'file', src: PICTURE }, { from: 'view', src: OTHER }, { from: 'file', src: PICTURE }] });
    panel(createLog(), attach);
    // Folded, the row counts the pictures, says so after its name to a screen reader, and offers no way to take one off.
    expect([fold().getAttribute('aria-expanded'), described(fold()), removes()]).toEqual(['false', '3', []]);
    fireEvent.click(fold());
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    expect(views().map((cell) => cell.querySelector('img')?.getAttribute('src'))).toEqual([PICTURE, OTHER, PICTURE]);
    expect(removes()).toHaveLength(3);
    fireEvent.click(removes()[1]!);
    expect(attach.onRemove).toHaveBeenCalledWith(1);
    expect(attach.onRemove).toHaveBeenCalledTimes(1);
    // A second press folds the row again.
    fireEvent.click(fold());
    expect([fold().getAttribute('aria-expanded'), removes(), views()]).toEqual(['false', [], []]);
  });

  it('[ASST-128] folds a marked region with the chosen pictures, and opened clears the region or takes a picture off', () => {
    const attach = attachOf({ chosen: [{ from: 'file', src: PICTURE }] });
    const cleared = vi.fn();
    panel(createLog(), attach, () => {}, { bounds: BOUNDS, onClearRegion: cleared });
    // The folded row carries the picture's count and the width and height of the region's box, which a screen reader
    // reads after the row's name.
    expect(described(fold())).toMatch(/^1\b/);
    expect(described(fold())).toContain('12');
    expect(described(fold())).toContain('8');
    expect(screen.queryByRole('button', { name: en('agent.region_clear') })).toBeNull();
    fireEvent.click(fold());
    fireEvent.click(screen.getByRole('button', { name: en('agent.region_clear') }));
    expect([cleared.mock.calls.length, (attach.onRemove as ReturnType<typeof vi.fn>).mock.calls.length]).toEqual([1, 0]);
    fireEvent.click(removes()[0]!);
    expect(attach.onRemove).toHaveBeenCalledWith(0);
  });

  it('[ASST-128] keeps the keyboard\'s place when a picture is taken off the opened row', () => {
    const three = [{ from: 'file' as const, src: PICTURE }, { from: 'view' as const, src: OTHER }, { from: 'file' as const, src: `${PICTURE}C` }];
    const props = panelProps({
      view: deriveView(createLog()), connected: true, now: 0,
      onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion: () => {}, onClearRegion: () => {},
    });
    const srcOf = (el: Element | null): string | null | undefined => el?.querySelector('img')?.getAttribute('src');
    const view = panel(createLog(), attachOf({ chosen: three }));
    fireEvent.click(fold());
    // The middle picture goes: the one that takes its place holds the focus.
    removes()[1]!.focus();
    fireEvent.click(removes()[1]!);
    view.rerender(<PanelShell {...props} attach={attachOf({ chosen: [three[0]!, three[2]!] })} />);
    expect([removes().length, srcOf(document.activeElement)]).toEqual([2, `${PICTURE}C`]);
    // The last picture goes: the one before it holds the focus.
    fireEvent.click(removes()[1]!);
    view.rerender(<PanelShell {...props} attach={attachOf({ chosen: [three[0]!] })} />);
    // One picture alone stands as its own row, and the picture left holds the focus.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en('agent.picture_view') }));
  });

  it('[ASST-128] folds the row again once one picture alone is left', () => {
    const two = [{ from: 'file' as const, src: PICTURE }, { from: 'view' as const, src: OTHER }];
    const props = panelProps({
      view: deriveView(createLog()), connected: true, now: 0,
      onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion: () => {}, onClearRegion: () => {},
    });
    const view = panel(createLog(), attachOf({ chosen: two }));
    fireEvent.click(fold());
    expect(removes()).toHaveLength(2);
    view.rerender(<PanelShell {...props} attach={attachOf({ chosen: [two[0]!] })} />);
    // One picture alone stands as its own row, and a second one arrives folded.
    expect(screen.getByText(en('agent.picture_row_file'))).toBeTruthy();
    view.rerender(<PanelShell {...props} attach={attachOf({ chosen: two })} />);
    expect(fold().getAttribute('aria-expanded')).toBe('false');
  });

  it('[ASST-128] takes a picture pasted into the field, and leaves pasted words to the field', () => {
    const attach = attachOf();
    panel(createLog(), attach);
    const field = screen.getByTestId('field-input');
    const file = new File(['pixels'], 'shot.png', { type: 'image/png' });
    fireEvent.paste(field, { clipboardData: { files: [file], getData: () => '' } });
    expect(attach.onFiles).toHaveBeenCalledWith([file]);
    fireEvent.paste(field, { clipboardData: { files: [file], getData: () => 'a row of cells' } });
    expect(attach.onFiles).toHaveBeenCalledTimes(1);
  });

  it('[ASST-128] holds a send asked while a picture is still being read, and sends the order once it is read', () => {
    const sent = vi.fn();
    const props = panelProps({
      view: deriveView(createLog()), connected: true, now: 0,
      onSend: sent, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion: () => {}, onClearRegion: () => {},
    });
    const view = renderWithI18n(<PanelShell {...props} attach={attachOf({ reading: true })} />);
    const field = screen.getByTestId('field-input') as HTMLTextAreaElement;
    const send = screen.getByRole('button', { name: en('agent.action_send') });
    fireEvent.change(field, { target: { value: 'build a pond like this one' } });
    fireEvent.click(send);
    // The press is taken: Send reads as busy, the words stay, and nothing has gone yet.
    expect([sent.mock.calls.length, send.getAttribute('aria-busy') === 'true', field.value]).toEqual([0, true, 'build a pond like this one']);
    view.rerender(<PanelShell {...props} attach={attachOf({ reading: false, chosen: [{ from: 'file', src: PICTURE }] })} />);
    expect(sent.mock.calls).toEqual([['build a pond like this one']]);
    expect([send.getAttribute('aria-busy') === 'true', field.value]).toEqual([false, '']);
  });

  it('[ASST-128] lets a held send go unsent when the model changes to one that takes no pictures, or the order can no longer be typed', () => {
    const sent = vi.fn();
    const props = panelProps({
      view: deriveView(createLog()), connected: true, now: 0,
      onSend: sent, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion: () => {}, onClearRegion: () => {},
    });
    const held = (): [number, boolean, string] => [
      sent.mock.calls.length, screen.getByRole('button', { name: en('agent.action_send') }).getAttribute('aria-busy') === 'true',
      (screen.getByTestId('field-input') as HTMLTextAreaElement).value,
    ];
    const hold = (): void => {
      fireEvent.change(screen.getByTestId('field-input'), { target: { value: 'like this' } });
      fireEvent.click(screen.getByRole('button', { name: en('agent.action_send') }));
    };
    const view = renderWithI18n(<PanelShell {...props} attach={attachOf({ reading: true })} />);
    hold();
    expect(held()).toEqual([0, true, 'like this']);
    // The model changes while the picture is still read: nothing goes, Send is at rest and the words stay.
    view.rerender(<PanelShell {...props} attach={attachOf({ reads: false, reading: true })} />);
    expect(held()).toEqual([0, false, 'like this']);
    // The reading ends later: still nothing goes until Send is pressed again.
    view.rerender(<PanelShell {...props} attach={attachOf({ reads: false, reading: false, chosen: [{ from: 'file', src: PICTURE }] })} />);
    expect(held()).toEqual([0, false, 'like this']);
    view.unmount();

    // A job comes to be in hand while a send waits: the words never go as a note to it.
    const again = renderWithI18n(<PanelShell {...props} attach={attachOf({ reading: true })} />);
    hold();
    const log = createLog();
    append(log, { kind: 'order', text: 'pave the square', mapContext: '' });
    again.rerender(<PanelShell {...props} panel={{ ...props.panel, view: deriveView(log) }} attach={attachOf({ reading: false })} />);
    expect(sent).not.toHaveBeenCalled();
    again.unmount();

    // Whatever else changes what the press was made under lets the send go the same way: a region's marking begun,
    // the panel closed or hidden with the interface, the history cleared. The reading that ends afterwards sends nothing.
    const past = createLog();
    append(past, { kind: 'order', text: 'an earlier order', mapContext: '' });
    append(past, { kind: 'jobEnd', outcome: 'done', summary: 'done' });
    const withPast = { ...props, panel: { ...props.panel, view: deriveView(past) } };
    const changes: [string, typeof props, typeof props][] = [
      ['marking', props, { ...props, region: { ...props.region, marking: true } }],
      ['closed', props, { ...props, panel: { ...props.panel, open: false } }],
      ['hidden with the interface', props, { ...props, panel: { ...props.panel, veiled: true } }],
      ['cleared', withPast, { ...withPast, panel: { ...withPast.panel, view: deriveView(createLog()) } }],
    ];
    for (const [what, before, after] of changes) {
      const shown = renderWithI18n(<PanelShell {...before} attach={attachOf({ reading: true })} />);
      hold();
      shown.rerender(<PanelShell {...after} attach={attachOf({ reading: true })} />);
      shown.rerender(<PanelShell {...after} attach={attachOf({ reading: false })} />);
      shown.rerender(<PanelShell {...before} attach={attachOf({ reading: false })} />);
      expect([what, sent.mock.calls.length]).toEqual([what, 0]);
      shown.unmount();
    }
  });

  it('[ASST-128] keeps a held send while the panel moves between floating and its dock, and sends the order once the picture is read', () => {
    for (const passing of ['leaving', 'folded'] as const) {
      const sent = vi.fn();
      const props = panelProps({
        view: deriveView(createLog()), connected: true, now: 0,
        onSend: sent, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion: () => {}, onClearRegion: () => {},
      });
      const view = renderWithI18n(<PanelShell {...props} attach={attachOf({ reading: true })} />);
      fireEvent.change(screen.getByTestId('field-input'), { target: { value: 'like this' } });
      fireEvent.click(screen.getByRole('button', { name: en('agent.action_send') }));
      // The panel is pinned while the picture is still read: it passes out of sight and stands docked.
      view.rerender(<PanelShell {...props} dock={{ ...props.dock, away: passing }} attach={attachOf({ reading: true })} />);
      view.rerender(<PanelShell {...props} dock={{ ...props.dock, pinned: true }} attach={attachOf({ reading: true })} />);
      expect(sent).not.toHaveBeenCalled();
      view.rerender(<PanelShell {...props} dock={{ ...props.dock, pinned: true }} attach={attachOf({ reading: false, chosen: [{ from: 'file', src: PICTURE }] })} />);
      expect([passing, sent.mock.calls]).toEqual([passing, [['like this']]]);
      expect((screen.getByTestId('field-input') as HTMLTextAreaElement).value).toBe('');
      view.unmount();
    }
  });

  it('[ASST-128] gives the keyboard a place when its last picture is taken off: the region\'s control, else the text', () => {
    const props = panelProps({
      view: deriveView(createLog()), connected: true, now: 0,
      onSend: () => {}, onStop: () => {}, onGateAnswer: () => {}, onMarkRegion: () => {}, onClearRegion: () => {},
    });
    const one = [{ from: 'file' as const, src: PICTURE }];
    // With a region marked: the control that clears it.
    const marked = { ...props, region: { ...props.region, bounds: BOUNDS } };
    const view = renderWithI18n(<PanelShell {...marked} attach={attachOf({ chosen: one })} />);
    fireEvent.click(fold());
    removes()[0]!.focus();
    fireEvent.click(removes()[0]!);
    view.rerender(<PanelShell {...marked} attach={attachOf()} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en('agent.region_clear') }));
    view.unmount();

    // Alone: the text field.
    const alone = renderWithI18n(<PanelShell {...props} attach={attachOf({ chosen: one })} />);
    const remove = screen.getByRole('button', { name: en('agent.picture_remove') });
    remove.focus();
    fireEvent.click(remove);
    alone.rerender(<PanelShell {...props} attach={attachOf()} />);
    expect(document.activeElement).toBe(screen.getByTestId('field-input'));
  });

  it('[ASST-128] is offered only where an order can be typed', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'pave the square', mapContext: '' });
    panel(log, attachOf({ chosen: [{ from: 'view', src: PICTURE }] }));
    expect(screen.queryByRole('button', { name: en('agent.add') })).toBeNull();
    expect(screen.queryByText(en('agent.picture_row_view'))).toBeNull();
  });
});

describe('a chosen picture in the field', () => {
  const two = [{ from: 'file' as const, src: PICTURE }, { from: 'view' as const, src: OTHER }];
  const shownLarge = () => screen.queryByRole('dialog');
  const menuRow = (key: Parameters<typeof translateFor>[1]) => screen.getByRole('menuitem', { name: en(key) });
  /** A finger's press on `el`, which jsdom's events carry no pointer type for. */
  const finger = (el: Element, type: string): void => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 40 });
    Object.defineProperties(e, { pointerId: { value: 5 }, pointerType: { value: 'touch' } });
    act(() => { el.dispatchEvent(e); });
  };

  it('[ASST-128] shows a picture large on a press, and only its cross takes it off', () => {
    const attach = attachOf({ chosen: two });
    panel(createLog(), attach);
    fireEvent.click(fold());
    fireEvent.click(views()[1]!);
    expect(attach.onRemove).not.toHaveBeenCalled();
    expect(shownLarge()?.querySelector('img')?.getAttribute('src')).toBe(OTHER);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(shownLarge()).toBeNull();
    fireEvent.click(removes()[1]!);
    expect(attach.onRemove).toHaveBeenCalledWith(1);
  });

  it('[ASST-128] shows the one chosen picture large from its row, which closes on a press', () => {
    const attach = attachOf({ chosen: [two[0]!] });
    panel(createLog(), attach);
    fireEvent.click(views()[0]!);
    const large = shownLarge();
    expect(large?.querySelector('img')?.getAttribute('src')).toBe(PICTURE);
    fireEvent.click(large!);
    expect([shownLarge(), (attach.onRemove as ReturnType<typeof vi.fn>).mock.calls.length]).toEqual([null, 0]);
  });

  it('[ASST-128] offers viewing and removing in a menu on a right press or a finger\'s hold', () => {
    vi.useFakeTimers();
    try {
      const attach = attachOf({ chosen: two });
      panel(createLog(), attach);
      fireEvent.click(fold());
      fireEvent.contextMenu(views()[0]!);
      fireEvent.click(menuRow('agent.picture_view'));
      expect(shownLarge()?.querySelector('img')?.getAttribute('src')).toBe(PICTURE);
      fireEvent.click(shownLarge()!);
      act(() => { vi.runAllTimers(); });

      finger(views()[1]!, 'pointerdown');
      act(() => { vi.advanceTimersByTime(GESTURE_TIMING.touch.holdMs); });
      finger(views()[1]!, 'pointerup');
      // The release that ends the hold shows nothing large: the hold's menu is what it opened.
      fireEvent.click(views()[1]!);
      expect(shownLarge()).toBeNull();
      fireEvent.click(menuRow('agent.picture_remove'));
      expect(attach.onRemove).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('[ASST-128] answers the keys: Enter shows a picture large, Delete and Backspace take it off', () => {
    const attach = attachOf({ chosen: two });
    panel(createLog(), attach);
    fireEvent.click(fold());
    fireEvent.keyDown(views()[0]!, { key: 'Delete' });
    fireEvent.keyDown(views()[1]!, { key: 'Backspace' });
    expect((attach.onRemove as ReturnType<typeof vi.fn>).mock.calls).toEqual([[0], [1]]);
    // A button answers Enter with its press.
    views()[0]!.focus();
    fireEvent.click(views()[0]!);
    expect(shownLarge()).not.toBeNull();
  });
});

describe('the record of an order whose picture is no longer sent', () => {
  it('[ASST-131] says under the picture that a provider refused a request of that size', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build a pond like this one', mapContext: '', pictures: [{ from: 'file', image: PICTURE }] });
    append(log, { kind: 'systemNote', note: 'picture-shed', text: 'not sent' });
    panel(log, attachOf());
    expect(screen.getByRole('button', { name: en('agent.picture_file_alt') })).toBeTruthy();
    expect(screen.getByText(en('agent.picture_unsent_size'))).toBeTruthy();
  });

  it('[ASST-130] says that the picture did not pass the check, and shows none', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build a pond like this one', mapContext: '', pictures: [{ from: 'file', image: PICTURE }] });
    append(log, { kind: 'systemNote', note: 'picture-blocked', text: 'not sent' });
    panel(log, attachOf());
    expect(screen.queryByRole('button', { name: en('agent.picture_file_alt') })).toBeNull();
    expect(screen.getByText(en('agent.picture_unsent_check'))).toBeTruthy();
  });
});

describe('the record of an order whose several pictures are no longer sent', () => {
  const three = [{ from: 'file' as const, image: PICTURE }, { from: 'view' as const, image: OTHER }, { from: 'file' as const, image: PICTURE }];

  it('[ASST-131] says so of them all under the pictures after a request refused for its size', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build a pond like these', mapContext: '', pictures: three });
    append(log, { kind: 'systemNote', note: 'picture-shed', text: 'not sent' });
    panel(log, attachOf());
    expect(described(pile())).toBe('3');
    fireEvent.click(pile());
    expect(reached()).toHaveLength(3);
    expect(screen.getByText(en('agent.pictures_unsent_size'))).toBeTruthy();
  });

  it('[ASST-130] says that one did not pass the check and none was sent, and shows none', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build a pond like these', mapContext: '', pictures: three });
    append(log, { kind: 'systemNote', note: 'picture-blocked', text: 'not sent' });
    panel(log, attachOf());
    expect([screen.queryByTestId('stage-order-pile'), reached()]).toEqual([null, []]);
    expect(screen.getByText(en('agent.pictures_unsent_check'))).toBeTruthy();
  });
});

describe('the record of an order given a picture', () => {
  const shownLarge = (key: Parameters<typeof translateFor>[1]) => screen.queryByRole('dialog', { name: en(key) });

  it('[ASST-128] shows one picture under the order, named for what it is, large on a press until a press or Escape', () => {
    for (const [from, name] of [['file', 'agent.picture_file_alt'], ['view', 'agent.picture_view_alt']] as const) {
      const log = createLog();
      append(log, { kind: 'order', text: 'build a pond like this one', mapContext: '', pictures: [{ from, image: PICTURE }] });
      const view = panel(log, attachOf());
      const thumbnail = screen.getByRole('button', { name: en(name) });
      expect(screen.queryByTestId('stage-order-pile')).toBeNull();
      fireEvent.click(thumbnail);
      expect(shownLarge(name)?.querySelector('img')?.getAttribute('src')).toBe(PICTURE);
      fireEvent.click(shownLarge(name)!);
      expect(shownLarge(name)).toBeNull();
      fireEvent.click(thumbnail);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      expect(shownLarge(name)).toBeNull();
      view.unmount();
    }
  });

  it('[ASST-128] folds several pictures under the order with their count, and opened shows them in the order given, each large on a press', () => {
    const log = createLog();
    const given = [PICTURE, OTHER, PICTURE, OTHER].map((image) => ({ from: 'file' as const, image }));
    append(log, { kind: 'order', text: 'build a pond like these', mapContext: '', pictures: given });
    panel(log, attachOf());
    expect([pile().getAttribute('aria-expanded'), described(pile()), reached()]).toEqual(['false', '4', []]);
    fireEvent.click(pile());
    const cells = reached();
    expect(cells.map((cell) => cell.querySelector('img')?.getAttribute('src'))).toEqual([PICTURE, OTHER, PICTURE, OTHER]);
    expect(cells.map((cell) => cell.getAttribute('aria-label'))).toEqual(given.map(() => en('agent.picture_file_alt')));
    fireEvent.click(cells[1]!);
    expect(shownLarge('agent.picture_file_alt')?.querySelector('img')?.getAttribute('src')).toBe(OTHER);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(shownLarge('agent.picture_file_alt')).toBeNull();
  });
});
