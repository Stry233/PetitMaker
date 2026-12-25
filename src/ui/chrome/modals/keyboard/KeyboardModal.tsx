/*
 * The keyboard window: the board tinted by command category at the engaged modifier layer, a search
 * over every command, Record, Clear and Reset for the command a key or the search selects, and a
 * search for the key itself where a pressed key carries no command, all read from the command
 * registry and the override store. What a rebind does to the command that held the key is
 * `state/keymap/rebind.ts`'s rule, which the row asks before it says it.
 */
import { framerMotion } from '../../../design/motion';
import { font, radii } from '../../../design/styles';
import { useSurfaceZoom } from '../../../design/scale';
import { toolbarLabel } from '../../../../state/keymap/toolbar';
import { useToolbarContext } from '../../../session/readings/use-toolbar-context';
import { SUPPORTS_JSON_FILES } from '../../../../platform/build/edition';
import { JSON_ACCEPT } from '../../../../io/import/facts';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { skin, windowInset } from '../../../design/window-skin';
import { Pill } from '../../../primitives/controls/Pill';
import { roleFont } from '../../../design/text-weight';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { BOARD_OUTER_W, BOARD_RING, KEYBOARD_H, KeyboardBoard } from './KeyboardBoard';
import { WINDOW_PADDING_X, WindowHeader, windowFrame } from '../../../primitives/window/Window';
import { FloatMenu } from '../../../primitives/surface/FloatMenu';
import { ChevronIcon, SearchIcon } from '../../../primitives/marks/line-glyphs';
import { TextField } from '../../../primitives/controls/TextField';
import { InfoLine } from '../../../primitives/marks/InfoLine';
import { useTransition } from '../../../design/motion/use-motion';
import { useWindow, type WindowProps } from '../use-window';
import { useScrollFadeBoth } from '../../../primitives/scroll/scroll-fade';
import { useWheelToHorizontal } from '../../../primitives/scroll/wheel-horizontal';
import { downloadKeymap, readKeymapText } from '../../../../editor/export/files';
import { COMMANDS, COMMAND_BY_ID, type EditorCommand } from '../../../../editor/commands/commands';
import { pressCommand, runCommand } from '../../../../editor/commands/run';
import { aliasIndex, bindingIndex, comboChanged, commandNameMatches, commandsForKey, effectiveCombo, detectPreset, reverseCombos } from '../../../../state/keymap/resolve';
import { rebindPlan, restorePlan, type RebindPlan } from '../../../../state/keymap/rebind';
import { useKeybinds } from '../../../../state/keymap/store';
import { comboFromEvent, prettyCombo } from '../../../../platform/input/combo';
import { PRESETS } from '../../../../state/keymap/registry';
import { CATEGORY_COLOR, CATEGORY_ORDER, type Layer } from './layout';
import { useObservedSize } from '../../../primitives/render/use-observed-size';
import { useFilePick } from '../../../primitives/controls/use-file-pick';
import { boardZoomFor, BoardHBar } from './BoardHBar';
import { useLayoutRows } from './use-layout-rows';

const BASE_LAYER: Layer = { ctrl: false, alt: false, shift: false };

/* ── small styled atoms ──────────────────────────────────────────────────── */

// Border-box, so the shell's viewport caps bound the whole card and a phone keeps its backdrop rim.
const cardStyle: CSSProperties = { ...windowFrame, overflow: 'hidden', boxSizing: 'border-box' };
// Only the board scrolls, on both axes in one container so each bar stays at the visible edge; safe
// centring holds the board in the middle while it fits. Its two-axis fade replaces the platform bars
// (`pw-noscroll`), and the drawn bar below it is the horizontal handle.
const kbdRegion: CSSProperties = {
  display: 'flex', justifyContent: 'safe center', alignItems: 'flex-start',
  flex: '0 1 auto', minHeight: 0, overflowX: 'auto', overflowY: 'auto',
};


// This page's pills are a step roomier than Settings'; the active yellow marks the action that takes
// the next keypress.
const pillPad: CSSProperties = { padding: '8px 16px' };

// Layer chips read as a filled segmented control: the engaged layer is the dark ink pill.
function chip(active: boolean): CSSProperties {
  return { padding: '6px 16px', ...(active ? { background: skin.ink, color: skin.plate } : {}) };
}

const comboChip: CSSProperties = {
  fontFamily: font.family, ...roleFont('chip'), color: skin.plate,
  background: skin.ink, padding: '4px 12px', borderRadius: radii.chip, whiteSpace: 'nowrap',
};

/** The most commands a typed search lists, the window's own and a key's alike. */
const SEARCH_ROWS = 7;

/** The preset menu's width, in css px: the longest preset name with its check. */
const PRESET_MENU_W = 196;

/** Room left at each side of the board when the window has it. Inside the viewport caps the board zooms
 *  down to its floor before it scrolls. */
const BOARD_SIDE_ROOM = 16;
const CARD_WIDTH = BOARD_OUTER_W + 2 * (BOARD_SIDE_ROOM + WINDOW_PADDING_X);
/** The region's height past the board's own: the ring above the keys and a strip below them. */
const REGION_SLACK = BOARD_RING + 14;

export function KeyboardModal(props: WindowProps) {
  const t = useT();
  const { open, close } = useWindow('keyboard', props);
  return (
    <ModalShell helpTarget={{ page: 'shortcuts' }} open={open} onClose={close} size="board" width={CARD_WIDTH} cardStyle={cardStyle} ariaLabel={t('modal.keyboard_title')}>
      <KeyboardBody onClose={close} />
    </ModalShell>
  );
}

function KeyboardBody({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toolbar = useToolbarContext();
  const overrides = useKeybinds((s) => s.overrides);

  const [layer, setLayer] = useState<Layer>(BASE_LAYER);
  const rows = useLayoutRows();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The key a press chose for itself, as its combo at the layer it was pressed in, and what is typed for it.
  const [keyTarget, setKeyTarget] = useState<string | null>(null);
  const [keyQuery, setKeyQuery] = useState('');
  const keySearchRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotionConfig();
  const [presetOpen, setPresetOpen] = useState(false);
  const presetRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const turn = useTransition('surface.arrive');
  const kbdRef = useRef<HTMLDivElement>(null);
  const kbdFade = useScrollFadeBoth(kbdRef);
  // When the window is short enough that only sideways travel remains, a mouse's vertical
  // notches drive it; with vertical room the hook stands aside and the wheel scrolls as usual.
  useWheelToHorizontal(kbdRef, { zoom: useSurfaceZoom() });

  // The board region's live scroll geometry, feeding the drawn horizontal bar below it and the
  // board's own zoom.
  const [hbar, setHbar] = useState({ left: 0, vw: 0, cw: 0 });
  const [boardZoom, setBoardZoom] = useState(1);
  const measureHbar = useCallback(() => {
    const el = kbdRef.current;
    if (!el) return;
    // Room for the region at the card's height cap: the cap less every other row, which the card's
    // scroll height carries whether or not the cap is binding yet.
    const card = el.parentElement;
    const cap = card ? parseFloat(getComputedStyle(card).maxHeight) : NaN;
    const roomH = card && Number.isFinite(cap) ? cap - (card.scrollHeight - el.offsetHeight) - REGION_SLACK : Infinity;
    setBoardZoom(boardZoomFor(el.clientWidth, BOARD_OUTER_W, roomH, KEYBOARD_H));
    setHbar((p) => (p.left === el.scrollLeft && p.vw === el.clientWidth && p.cw === el.scrollWidth)
      ? p
      : { left: el.scrollLeft, vw: el.clientWidth, cw: el.scrollWidth });
  }, []);
  useObservedSize(() => kbdRef.current, measureHbar, [measureHbar], { layout: false });

  const activePreset = useMemo(() => detectPreset(overrides), [overrides]);

  const onExport = (): void => downloadKeymap(overrides);
  const onImportFile = async (file: File): Promise<void> => {
    const text = await readKeymapText(file);
    if ((await runCommand('keymap.import', { text: text ?? '' })).ok) { setSelectedId(null); setKeyTarget(null); }
  };
  const keymapFile = useFilePick({ accept: JSON_ACCEPT, onFile: (f) => { void onImportFile(f); } });

  const index = useMemo(() => bindingIndex(overrides, toolbar), [overrides, toolbar]);
  const aliases = useMemo(() => aliasIndex(), []);
  const waysBack = useMemo(() => reverseCombos(overrides, toolbar, index), [overrides, toolbar, index]);
  const selected = selectedId ? COMMAND_BY_ID.get(selectedId) : undefined;
  const label = useCallback((id: string): string => {
    const c = COMMAND_BY_ID.get(id);
    return c ? t(toolbarLabel(toolbar, id) ?? c.labelKey) : id;
  }, [t, toolbar]);

  // What the row says of a rebind: why it was refused, the command the keys were exchanged with, or
  // the holder left without a key.
  const told = useCallback((plan: RebindPlan): string | null => {
    if (!plan.ok) return plan.reason ? t(plan.reason === 'unbindable-key' ? 'kbd.key_taken' : 'kbd.reserved') : null;
    if (plan.exchanged) return t('kbd.exchanged_with', { action: label(plan.exchanged) });
    return plan.unbound[0] ? t('kbd.reassigned_from', { action: label(plan.unbound[0]) }) : null;
  }, [t, label]);
  const give = useCallback((id: string, combo: string): void => {
    const plan = rebindPlan(overrides, id, combo, toolbar);
    pressCommand('keymap.bind', { command: id, key: combo, toolbar });
    setNote(told(plan));
  }, [overrides, toolbar, told]);
  const restore = (id: string): void => {
    const plan = restorePlan(overrides, id, toolbar);
    pressCommand('keymap.restore', { command: id, toolbar });
    setNote(told(plan));
  };

  // Chord capture while recording. Capture phase + preventDefault so the chord never fires a command.
  const setRecordingFlag = useKeybinds((s) => s.setRecording);
  useEffect(() => {
    if (!recording || !selectedId) return undefined;
    setRecordingFlag(true);
    return () => setRecordingFlag(false);
  }, [recording, selectedId, setRecordingFlag]);
  useEffect(() => {
    if (!recording || !selectedId) return;
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setRecording(false); return; }
      const combo = comboFromEvent(e);
      if (!combo) return; // bare modifier / space — keep listening
      // A recorded chord is refused on a key the browser or the system takes, and on a shifted twin
      // of a live UI-scale binding, which the UI-scale listener answers on the same keycap.
      give(selectedId, combo);
      setRecording(false);
    };
    // A window that lost the focus hears no chord meant for it: the next key is another surface's.
    const onBlur = (): void => setRecording(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [recording, selectedId, give]);

  const pick = (id: string): void => { setSelectedId(id); setRecording(false); setNote(null); setKeyTarget(null); };
  const pickKey = (combo: string): void => { setSelectedId(null); setRecording(false); setNote(null); setKeyTarget(combo); setKeyQuery(''); };
  const chooseForKey = (id: string): void => {
    if (!keyTarget) return;
    give(id, keyTarget);
    setSelectedId(id); setKeyTarget(null);
  };
  const toggleMod = (mod: 'ctrl' | 'alt' | 'shift'): void => setLayer((l) => ({ ...l, [mod]: !l[mod] }));

  const searchHits: EditorCommand[] = useMemo(() => {
    return COMMANDS.filter((c) => commandNameMatches(t(toolbarLabel(toolbar, c.id) ?? c.labelKey), search)).slice(0, SEARCH_ROWS);
  }, [search, t, toolbar]);
  // Every command without a key is listed for a key; a typed search is as short as the window's own.
  const keyHits: EditorCommand[] = useMemo(() => {
    if (!keyTarget) return [];
    const found = commandsForKey(overrides, keyTarget, toolbar, keyQuery, label).flatMap((c) => COMMAND_BY_ID.get(c.id) ?? []);
    return keyQuery.trim() ? found.slice(0, SEARCH_ROWS) : found;
  }, [keyTarget, keyQuery, overrides, toolbar, label]);
  const commandRows = (commands: readonly EditorCommand[]) => commands.map((c) => {
    const combo = effectiveCombo(overrides, c.id, toolbar);
    return {
      id: c.id,
      label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><span style={{ width: 11, height: 11, borderRadius: radii.sm, background: CATEGORY_COLOR[c.category], flex: '0 0 auto' }} />{label(c.id)}</span>,
      sub: combo ? prettyCombo(combo) : t('kbd.unbound'),
    };
  });

  /* ── detail strip ───────────────────────────────────────────────────────── */
  const selCombo = selectedId ? effectiveCombo(overrides, selectedId, toolbar) : null;
  const detail = (() => {
    if (keyTarget) {
      const forKey = t('kbd.choose_for', { key: prettyCombo(keyTarget) });
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={comboChip}>{prettyCombo(keyTarget)}</span>
          <div style={{ flex: '0 1 460px', minWidth: 0 }}>
            {/* The list opens with the row, and reads its zoom off its anchor as it does: the anchor
                stands before it, never around it, so its ref is set by then. */}
            <div ref={keySearchRef}>
              <TextField shape="pill" type="search" autoFocus leading={<SearchIcon size={16} />} value={keyQuery} onChange={setKeyQuery}
                placeholder={forKey} label={forKey} />
            </div>
            <FloatMenu
              row={null}
              anchor={keySearchRef}
              keepFocus
              open={keyHits.length > 0}
              onOpen={() => {}}
              onClose={() => setKeyTarget(null)}
              onPick={chooseForKey}
              items={commandRows(keyHits)}
              aria-label={forKey}
            />
          </div>
        </div>
      );
    }
    if (!selected) return <span style={{ ...roleFont('note'), color: skin.muted, fontFamily: font.family }}><InfoLine>{t('kbd.hint')}</InfoLine></span>;
    const clearOff = !selCombo;
    const resetOff = !comboChanged(overrides, selected.id, toolbar);
    const aside = note ?? (waysBack.has(selected.id) ? t('kbd.reverse_hint') : null);
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ width: 13, height: 13, borderRadius: radii.sm, background: CATEGORY_COLOR[selected.category], flex: '0 0 auto' }} />
        <span style={{ ...roleFont('head'), color: skin.ink, fontFamily: font.family }}>{label(selected.id)}</span>
        <span style={recording ? { ...comboChip, background: skin.active, color: skin.ink } : comboChip}>
          {recording ? t('kbd.recording') : selCombo ? prettyCombo(selCombo) : t('kbd.unbound')}
        </span>
        <Pill variant="active" style={pillPad} onClick={() => { setNote(null); setRecording(true); }}>{t('kbd.record')}</Pill>
        <Pill on="inset" style={pillPad} disabled={clearOff} onClick={() => { pressCommand('keymap.clear', { command: selected.id }); setNote(null); }}>{t('kbd.clear')}</Pill>
        <Pill on="inset" style={pillPad} disabled={resetOff} onClick={() => restore(selected.id)}>{t('kbd.reset')}</Pill>
        {aside && <span style={{ ...roleFont('note'), color: skin.muted, fontFamily: font.family }}>{aside}</span>}
      </div>
    );
  })();

  return (
    <>
      <WindowHeader title={t('modal.keyboard_title')} close={{ label: t('hint.close'), onPress: onClose }} reserve style={{ marginBottom: 16, flexShrink: 0 }} />

      {/* search (left) + reset-all (right), the same two ends the modifier row below hangs its own
          controls from. The field is a reading width rather than the board's: a search box a metre
          wide is a metre of empty paper, and its results list would inherit that span. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12, flexShrink: 0 }}>
        <div ref={searchRef} style={{ flex: '0 1 460px' }}>
          <TextField shape="pill" type="search" leading={<SearchIcon size={16} />} value={search} onChange={setSearch}
            placeholder={t('kbd.search')} label={t('kbd.search')} />
          <FloatMenu
            row={null}
            anchor={searchRef}
            keepFocus
            open={searchHits.length > 0}
            onOpen={() => {}}
            onClose={() => setSearch('')}
            onPick={(id) => { pick(id); setSearch(''); }}
            items={commandRows(searchHits)}
            aria-label={t('kbd.search')}
          />
        </div>
        <div style={{ flex: '1 1 auto' }} />
        <Pill variant="danger" style={pillPad} onClick={() => { pressCommand('keymap.reset'); setNote(null); }}>{t('kbd.reset_all')}</Pill>
      </div>

      {/* modifier-layer chips (left) + shortcut-style preset picker & JSON import/export (right) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14, flexShrink: 0, alignItems: 'center' }}>
        <Pill style={chip(!layer.ctrl && !layer.alt && !layer.shift)} onClick={() => setLayer(BASE_LAYER)}>{t('kbd.layer.base')}</Pill>
        <Pill style={chip(layer.shift)} onClick={() => toggleMod('shift')}>Shift</Pill>
        <Pill style={chip(layer.ctrl)} onClick={() => toggleMod('ctrl')}>Ctrl</Pill>
        <Pill style={chip(layer.alt)} onClick={() => toggleMod('alt')}>Alt</Pill>

        <div style={{ flex: '1 1 auto' }} />

        <Pill ref={presetRef} aria-haspopup="menu" aria-expanded={presetOpen} onClick={() => setPresetOpen((o) => !o)} style={pillPad}>
          <span style={{ color: skin.muted }}>{t('kbd.preset')}</span>
          {activePreset === 'custom' ? t('kbd.preset.custom') : t(PRESETS.find((p) => p.id === activePreset)!.labelKey)}
          <motion.span aria-hidden animate={{ rotate: presetOpen ? 180 : 0 }} transition={turn} style={{ display: 'flex' }}><ChevronIcon size={10} /></motion.span>
        </Pill>
        <FloatMenu
          row={null}
          anchor={presetRef}
          width={PRESET_MENU_W}
          open={presetOpen}
          onOpen={() => setPresetOpen(true)}
          onClose={() => setPresetOpen(false)}
          activeId={activePreset}
          onPick={(id) => { if (PRESETS.some((p) => p.id === id)) { pressCommand('keymap.preset', { value: id }); setSelectedId(null); setKeyTarget(null); } }}
          items={PRESETS.map((p) => ({ id: p.id, label: t(p.labelKey) }))}
          aria-label={t('kbd.preset')}
        />

        {SUPPORTS_JSON_FILES && <>
          <Pill style={pillPad} onClick={keymapFile.pick}>{t('kbd.import')}</Pill>
          <Pill style={pillPad} onClick={onExport}>{t('kbd.export')}</Pill>
          <input {...keymapFile.input} />
        </>}
      </div>

      {/* Only the keyboard scrolls (header above + footer below stay pinned). One region scrolls both
          axes; it shrinks under height pressure (high UI zoom) and scrolls; the fade says "more", and
          the drawn bar below the region is the grabbable handle for the horizontal axis. */}
      <div ref={kbdRef} id="kbd-region" data-testid="kbd-region" className="pw-noscroll" onScroll={measureHbar} style={{ ...kbdRegion, height: KEYBOARD_H * boardZoom + REGION_SLACK, ...kbdFade }}>
        {/* Must not be keyed by the active layer: keying it remounts every keycap on each
            Ctrl/Shift/Alt press, which replays the entrance instead of switching layer. The container
            stays stable and each key cross-fades its own label + eases its own tint. `initial/animate`
            are fixed labels, so the entrance cascade runs once per open, never on a layer switch. */}
        <KeyboardBoard rows={rows} layer={layer} index={index} aliases={aliases} selectedId={selectedId} chosenKey={keyTarget} label={label} zoom={boardZoom}
          onPick={pick} onPickKey={pickKey} onToggleMod={toggleMod} />
      </div>

      {hbar.cw > hbar.vw + 1 && (
        <BoardHBar
          left={hbar.left}
          vw={hbar.vw}
          cw={hbar.cw}
          label={t('kbd.scrollbar')}
          onScrollTo={(l, glide) => kbdRef.current?.scrollTo({ left: l, behavior: glide && !reduced ? 'smooth' : 'auto' })}
        />
      )}

      {/* detail strip — the hint when nothing is selected, the search for a key pressed while it
          carried no command, else the selected command's record / clear / reset controls. Pinned
          (always visible) below the scrolling board. */}
      <div style={{ ...windowInset, marginTop: 16, flexShrink: 0, minHeight: 44, display: 'flex', alignItems: 'center', padding: '10px 16px' }}>
        <motion.div key={keyTarget ? `key ${keyTarget}` : selectedId ?? 'hint'} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={framerMotion('control.detail')} style={{ width: '100%' }}>
          {detail}
        </motion.div>
      </div>

      {/* category legend — pinned (always visible) at the bottom */}
      <div style={{ marginTop: 14, flexShrink: 0, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {CATEGORY_ORDER.map((cat) => (
          <span key={cat} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, ...roleFont('caption'), color: skin.muted, fontFamily: font.family }}>
            <span style={{ width: 12, height: 12, borderRadius: radii.sm, background: CATEGORY_COLOR[cat] }} />
            {t(`kbd.cat.${cat}`)}
          </span>
        ))}
      </div>
    </>
  );
}
