// @vitest-environment jsdom
/** The stylize studio's generation status, version shelf, selection, and canvas controls. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider } from '../../../../../../i18n/context';
import { useEditorStore } from '../../../../../../state/store';
import { DIALECTS, StylizeError } from '../../../../../../pipelines/stylize';
import { versionStore } from '../../../../../../state/stylize-versions';
import { Studio, type RunStylize } from '../../../../../../ui/chrome/modals/export/stylize/Studio';
import { StylizeWindow } from '../../../../../../ui/chrome/modals/export/stylize/StylizeWindow';
import { makeState } from '../../../../../_support/map-state';
import { packSampleUrl } from '../../../../../../assets/style-sample-urls';
import { translateFor } from '../../../../../../i18n/context';

vi.mock('../../../../../../io/storage/stylize-settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../../io/storage/stylize-settings')>();
  return {
    ...actual,
    loadStylizeKey: async () => 'a-stored-key',
    loadStylizeSettings: () => ({
      provider: 'gemini' as const, model: 'gemini-2.5-flash-image', customBaseUrl: '',
      direction: 'watercolor' as const, customPrompt: '',
    }),
    saveStylizeSettings: () => {},
    saveStylizeKey: async () => {},
  };
});

const CFG = { key: 'a-stored-key', baseUrl: 'https://example.com', model: 'a-model' };
const picture = (src: string) => ({ src } as HTMLImageElement);

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="always">
      <I18nProvider>{children}</I18nProvider>
    </MotionConfig>
  );
}

function renderStudio(run: RunStylize) {
  return render(
    <Studio
      connected
      dialect={DIALECTS.gemini}
      cfg={CFG}
      onSettings={() => {}}
      onDone={() => {}}
      run={run}
      captureOriginal={() => 'data:image/png;base64,ORIGINAL'}
    />,
    { wrapper: Wrapper },
  );
}

const generateButton = () => screen.getByRole('button', { name: 'Generate illustration' }) as HTMLButtonElement;
const shown = () => screen.getByTestId('stylize-canvas').getAttribute('data-picture');

async function press(button: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  versionStore.reset();
  useEditorStore.setState({ locale: 'en', gridState: makeState(12, 12) });
});

describe('the stylize studio', () => {
  it('mints a numbered card from a finished job and stands the shelf down again', async () => {
    const run: RunStylize = async () => ({ image: picture('data:image/png;base64,ONE') });
    renderStudio(run);

    await press(generateButton());

    expect(screen.getByText('Take 1')).toBeTruthy();
    expect(versionStore.getState().running).toBeNull();
    expect(versionStore.getState().versions).toHaveLength(1);
  });

  it('stands one loading card while a take is being made and takes it down when the picture lands', async () => {
    let release: (v: { image: HTMLImageElement }) => void = () => {};
    renderStudio(() => new Promise((resolve) => { release = resolve; }));

    await press(generateButton());
    // Generation has one loading indicator, the card in the shelf.
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(document.querySelectorAll('.pw-busy')).toHaveLength(1);

    await act(async () => {
      release({ image: picture('data:image/png;base64,ONE') });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => { expect(screen.queryByRole('progressbar')).toBeNull(); });
    expect(screen.getByText('Take 1')).toBeTruthy();
  });

  it('keeps the card for a take being made on the style it started in when another is picked', async () => {
    renderStudio(() => new Promise(() => {}));
    const scroller = within(screen.getByTestId('stylize-direction-scroll'));
    const painting = (key: 'stylize.dir_watercolor' | 'stylize.dir_coastal') =>
      screen.queryByRole('progressbar', { name: translateFor('en', 'stylize.painting', { name: translateFor('en', key) }) });

    await press(generateButton());
    fireEvent.click(scroller.getByText(translateFor('en', 'stylize.dir_coastal')));

    const card = painting('stylize.dir_watercolor');
    expect(card).not.toBeNull();
    expect(painting('stylize.dir_coastal')).toBeNull();
    // The card shows the running style's own sample, not the one picked since.
    const sample = card!.querySelector<HTMLElement>('[style*="background-image"]')?.style.backgroundImage ?? '';
    expect(sample).toContain(packSampleUrl('watercolor')!);
    expect(sample).not.toContain(packSampleUrl('coastal')!);
  });

  it('states a refusal in the status slot and re-arms the verb', async () => {
    const run: RunStylize = async () => { throw new StylizeError('refused'); };
    renderStudio(run);

    await press(generateButton());

    expect(screen.getByText('The provider declined this request')).toBeTruthy();
    expect(generateButton().disabled).toBe(false);
    expect(versionStore.getState().versions).toHaveLength(0);
  });

  it('tries a version on hover and keeps it on a press', async () => {
    act(() => { versionStore.mint({ kind: 'model', direction: 'coastal', image: picture('one'), mapEdit: 0 }); });
    renderStudio(async () => ({ image: picture('x') }));
    const original = screen.getByRole('button', { name: 'Original' });

    fireEvent.pointerEnter(original);
    expect(shown()).toBe('original');
    // Hover previews a version without changing the saved selection.
    fireEvent.pointerLeave(original);
    expect(shown()).toBe('v1');
    expect(versionStore.getState().selectedId).toBe('v1');

    await press(original);
    expect(versionStore.getState().selectedId).toBeNull();
  });

  it('swaps the canvas and the corner picture without touching the selection', async () => {
    act(() => { versionStore.mint({ kind: 'model', direction: 'coastal', image: picture('one'), mapEdit: 0 }); });
    renderStudio(async () => ({ image: picture('x') }));
    expect(shown()).toBe('v1');

    await press(screen.getByRole('button', { name: 'Click to swap' }));
    expect(shown()).toBe('original');
    expect(versionStore.getState().selectedId).toBe('v1');
  });

  it('restores a custom version\'s own words when it is picked again', async () => {
    act(() => {
      versionStore.mint({ kind: 'model', direction: 'custom', prompt: 'soft pencil on cream paper', image: picture('one'), mapEdit: 0 });
      versionStore.select(null);
    });
    renderStudio(async () => ({ image: picture('x') }));

    await press(screen.getByRole('button', { name: 'Take 1' }));
    const desk = screen.getByPlaceholderText(/Describe the style you want/) as HTMLTextAreaElement;
    expect(desk.value).toBe('soft pencil on cream paper');
  });

  it('appends a chip to the description with the joining the compiler expects', async () => {
    renderStudio(async () => ({ image: picture('x') }));
    fireEvent.click(screen.getByText('Custom'));

    const desk = screen.getByPlaceholderText(/Describe the style you want/) as HTMLTextAreaElement;
    fireEvent.change(desk, { target: { value: 'cream paper' } });
    fireEvent.click(screen.getByRole('button', { name: 'soft muted tones' }));

    expect((screen.getByPlaceholderText(/Describe the style you want/) as HTMLTextAreaElement).value)
      .toBe('cream paper, soft muted tones');
  });

  it('retires a picture and falls back to the original', async () => {
    act(() => { versionStore.mint({ kind: 'model', direction: 'coastal', image: picture('one'), mapEdit: 0 }); });
    renderStudio(async () => ({ image: picture('x') }));

    await press(screen.getByRole('button', { name: 'Remove this picture' }));
    expect(versionStore.getState().versions).toHaveLength(0);
    expect(versionStore.getState().selectedId).toBeNull();
    expect(shown()).toBe('original');
  });

  it('opens the window straight on the create page when a connection stands', async () => {
    render(<StylizeWindow onClose={() => {}} listModels={async () => ['a-model']} />, { wrapper: Wrapper });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('button', { name: 'Generate illustration' })).toBeTruthy();
    expect(screen.queryByLabelText('API key')).toBeNull();
  });

  it('lists all ten presets plus the custom row', () => {
    renderStudio(async () => ({ image: picture('x') }));
    // Scoped to the scroller itself: the default pick ('watercolor') repeats its own name in the
    // reserved pane beside it, which a page-wide query would trip over.
    const scroller = within(screen.getByTestId('stylize-direction-scroll'));
    const names = [
      'Forest watercolor', 'Coastal wash', 'Sakura sketch', 'Autumn orchard', 'Colored pencil',
      'Storybook line', 'Ink and wash', 'Antique atlas', 'Crayon play',
      'Lantern night', 'Custom',
    ];
    for (const name of names) expect(scroller.getByText(name)).toBeTruthy();
  });


  it('updates the reserved pane when a preset deep in the list is picked', () => {
    renderStudio(async () => ({ image: picture('x') }));
    // Before the pick, 'Lantern night' names only its own row; after, the pane repeats it.
    expect(screen.getAllByText('Lantern night')).toHaveLength(1);
    fireEvent.click(screen.getByText('Lantern night'));
    expect(screen.getAllByText('Lantern night')).toHaveLength(2);
  });



  it('a first take of a pack anchors on the pack\'s committed sample', async () => {
    let seen: unknown = null;
    renderStudio(async (deps) => {
      seen = (deps as { styleRef?: unknown }).styleRef;
      return { image: {} as HTMLImageElement };
    });

    await press(generateButton());

    expect(packSampleUrl('watercolor')).toBeTruthy();
    expect(seen).toEqual({ url: packSampleUrl('watercolor'), kind: 'pack' });
  });

  it('a retake anchors on the kept take of the same direction, not on the pack sample', async () => {
    act(() => {
      versionStore.mint({ kind: 'model', direction: 'watercolor', image: { src: 'data:image/png;base64,KEPT' } as HTMLImageElement, mapEdit: 0 });
    });
    let seen: unknown = null;
    renderStudio(async (deps) => {
      seen = (deps as { styleRef?: unknown }).styleRef;
      return { image: {} as HTMLImageElement };
    });

    await press(generateButton());

    expect(seen).toEqual({ url: 'data:image/png;base64,KEPT', kind: 'take' });
  });
});

describe('the procedural path', () => {
  const fakeCanvas = () => ({
    toDataURL: () => 'data:image/png;base64,PROC',
  } as unknown as HTMLCanvasElement);

  // jsdom never loads an image, so the data-URL decode step is given a synchronous stand-in.
  beforeEach(() => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) { queueMicrotask(() => this.onload?.()); }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderStudioProc(renderProc: () => HTMLCanvasElement | null, connected = false) {
    const procRenderer = async () =>
      ({ renderProcPackAsync: renderProc, takeSeed: (_s: unknown, roll: number) => 1 + roll } as unknown as Awaited<ReturnType<typeof import('../../../../../../pipelines/stylize')['loadProcRenderer']>>);
    return render(
      <Studio
        connected={connected}
        dialect={null}
        cfg={null}
        onSettings={() => {}}
        onDone={() => {}}
        procRenderer={procRenderer}
        captureOriginal={() => 'data:image/png;base64,ORIGINAL'}
      />,
      { wrapper: Wrapper },
    );
  }

  it('draws on this machine with no connection standing, and the take carries no model kind', async () => {
    useEditorStore.setState({ gridState: makeState() });
    const renderProc = vi.fn(fakeCanvas);
    renderStudioProc(renderProc);
    // A drawn-here direction arms the verb with nothing filed at all.
    fireEvent.click(screen.getByRole('button', { name: /Watercolor/ }));
    expect(generateButton().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(generateButton());
      await vi.waitFor(() => { expect(versionStore.getState().versions).toHaveLength(1); });
    });
    expect(renderProc).toHaveBeenCalledTimes(1);
    const minted = versionStore.getState().versions[0]!;
    expect(minted.kind).toBe('proc');
    expect(minted.direction).toBe('aquarelle');
  });

  it('asking the same style again re-rolls its seed, so the takes are siblings, not copies', async () => {
    useEditorStore.setState({ gridState: makeState() });
    const renderProc = vi.fn(fakeCanvas);
    renderStudioProc(renderProc);
    fireEvent.click(screen.getByRole('button', { name: /Watercolor/ }));
    for (const count of [1, 2, 3]) {
      await act(async () => {
        fireEvent.click(generateButton());
        await vi.waitFor(() => { expect(versionStore.getState().versions).toHaveLength(count); });
      });
    }
    const seeds = (renderProc.mock.calls as unknown as [{ seed: number }][]).map((c) => c[0].seed);
    expect(seeds).toEqual([1, 2, 3]);
    expect(versionStore.getState().versions.map((v) => v.roll)).toEqual([0, 1, 2]);
  });

  it('a model direction stays disarmed without a key, and never reaches the renderer', () => {
    useEditorStore.setState({ gridState: makeState() });
    const renderProc = vi.fn(fakeCanvas);
    renderStudioProc(renderProc);
    fireEvent.click(screen.getByRole('button', { name: /Forest watercolor/ }));
    expect(generateButton().disabled).toBe(true);
    expect(screen.getByText('This style needs an API key')).toBeTruthy();
    expect(renderProc).not.toHaveBeenCalled();
  });

  it('a run the device gave up on stands the verb down again', async () => {
    // The on-device runtime can stall on its first fetch; the studio must not be left with
    // Generate disabled for the rest of the session.
    useEditorStore.setState({ gridState: makeState() });
    const renderProc = vi.fn(() => { throw new StylizeError('device'); });
    renderStudioProc(renderProc);
    fireEvent.click(screen.getByRole('button', { name: /Watercolor/ }));
    await act(async () => {
      fireEvent.click(generateButton());
      await vi.waitFor(() => { expect(renderProc).toHaveBeenCalled(); expect(versionStore.getState().running).toBeNull(); });
    });
    expect(versionStore.getState().versions).toHaveLength(0);
    expect(versionStore.getState().running).toBeNull();
    expect(generateButton().disabled).toBe(false);
  });

  it.each([
    ['an allocation failure', new RangeError('Array buffer allocation failed')],
    ['a runtime failure', new Error('failed to create inference session')],
  ])('names the device, never the network, when a local draw fails with %s', async (_what, failure) => {
    useEditorStore.setState({ gridState: makeState() });
    renderStudioProc(() => { throw failure; });
    fireEvent.click(screen.getByRole('button', { name: /Watercolor/ }));
    fireEvent.click(generateButton());
    expect(await screen.findByText('This device could not run the style')).toBeTruthy();
    expect(screen.queryByText('Network trouble')).toBeNull();
  });

  it('a refused draw states itself in the slot rather than minting', async () => {
    useEditorStore.setState({ gridState: makeState() });
    const renderProc = vi.fn(() => null);
    renderStudioProc(renderProc);
    fireEvent.click(screen.getByRole('button', { name: /Watercolor/ }));
    await act(async () => {
      fireEvent.click(generateButton());
      await vi.waitFor(() => { expect(renderProc).toHaveBeenCalled(); expect(versionStore.getState().running).toBeNull(); });
    });
    expect(versionStore.getState().versions).toHaveLength(0);
    expect(versionStore.getState().running).toBeNull();
  });
});
