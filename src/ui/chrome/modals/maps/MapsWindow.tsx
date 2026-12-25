/**
 * The window the planet entry opens, under the entry's name: the maps this browser keeps, as cards,
 * with New map first, which leads to the planet choice. The tab's own map stands on the chosen yellow
 * and a map another tab has open is an outline; the window's foot says where the maps are kept and
 * opens a file.
 */
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import { MAP_PRESETS } from '../../../../config/maps/presets';
import type { Locale } from '../../../../core/model/locale';
import { mapsShown, refreshMapsShown, subscribeMapsShown, type MapsShown } from '../../../../editor/opening/map-library';
import { pressAndAwait, pressCommand } from '../../../../editor/commands/run';
import { downloadsUnopened } from '../../../../editor/commands/maps';
import { startAfterUnleftVisit, subscribeStartAfterUnleftVisit } from '../../../../editor/opening/restore';
import { useLocale, useT } from '../../../../i18n/context';
import type { Translate } from '../../../../i18n/keys';
import { sameDay, shortDate, shortTime } from '../../../../i18n/locale-info';
import { useLayoutShape } from '../../../design/input-mode';
import { amplitude, presence } from '../../../design/motion';
import { roleFont } from '../../../design/text-weight';
import { skin } from '../../../design/window-skin';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { LoadingDots } from '../../../primitives/marks/LoadingDots';
import { WarnLine } from '../../../primitives/marks/WarnLine';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { WindowBody, WindowFooter, WindowHeader, windowColumn, windowFrame } from '../../../primitives/window/Window';
import { useOfferedCommands } from '../../../session/readings/use-offered-commands';
import { useExportNotice } from '../review/ExportNotice';
import { useWindow, type WindowProps } from '../use-window';
import { MAPS_HELP, MapCard, NewMapCard, PresetCard } from './MapCard';
import { usePlanetMarks } from '../planet/PlanetMark';

/** The card's content width, which with its padding stands the window near 800 px wide. */
const WIDTH = 750;
/** The most the cards take of a wide window, which holds the card near 664 px tall. */
const WIDE_BODY_MAX = 480;
const WATCHED: readonly string[] = ['maps.download', 'maps.open_in_tab', 'maps.open_preset'];

const columnStyle: CSSProperties = { ...windowColumn, gap: 14 };
const leadStyle: CSSProperties = { ...roleFont('caption'), lineHeight: 1.5, color: skin.muted, margin: 0, minWidth: 0 };
/** A group's heading over its cards, as My planets heads its group in the planet choice. */
const groupStyle: CSSProperties = { ...roleFont('subhead'), color: skin.muted, margin: '18px 0 8px' };
const warnStyle: CSSProperties = { flex: '1 1 auto', minWidth: 0 };
const waitStyle: CSSProperties = { display: 'grid', placeItems: 'center', minHeight: 160 };

export function MapsWindow(props: WindowProps) {
  const t = useT();
  const { open, close } = useWindow('maps', props);
  return (
    <ModalShell helpTarget={MAPS_HELP} open={open} onClose={close} size="panel" width={WIDTH} cardStyle={windowFrame} ariaLabel={t('modal.new_title')}>
      <MapsBody close={close} />
    </ModalShell>
  );
}

/** The foot's lead: where the maps are kept and when the tab's own map was last saved, or that they could not be read. */
function keptWords(shown: MapsShown, t: Translate, locale: Locale): string {
  if (shown.status === 'failed') return t('maps.failed');
  if (!shown.several) return t('maps.one_kept');
  const mine = shown.maps.find((map) => map.own);
  if (!mine) return t('maps.kept');
  return sameDay(mine.changedAt)
    ? t('maps.kept_saved_time', { time: shortTime(locale, mine.changedAt) })
    : t('maps.kept_saved_date', { date: shortDate(locale, mine.changedAt) });
}

function MapsBody({ close }: { close: () => void }) {
  const t = useT();
  const locale = useLocale();
  const upright = useLayoutShape() === 'portrait';
  const shown = useSyncExternalStore(subscribeMapsShown, mapsShown);
  const planetOf = usePlanetMarks();
  const offered = useOfferedCommands(WATCHED);
  const downloads = offered.has('maps.download');
  const tabs = offered.has('maps.open_in_tab');
  const presets = offered.has('maps.open_preset');
  // The preset whose copy is being read; its card holds its press, and the others theirs, until it answers.
  const [opening, setOpening] = useState<string | null>(null);
  const openPreset = (id: string) => {
    if (opening !== null) return;
    setOpening(id);
    void pressAndAwait('maps.open_preset', { preset: id }).finally(() => setOpening(null));
  };
  // A stored text leaves as a file, so its download asks the export notice, which this window shows.
  const notice = useExportNotice(true, null, null, 'json');
  const download = (map: string) => pressCommand('maps.download', { map }, { toggleMenu: () => {}, exportNotice: () => notice.request() });
  // Another tab's hold comes and goes without a word to this one, so each opening reads afresh.
  useEffect(() => { void refreshMapsShown(); }, []);

  const arrival = presence('maps.card.arrive', { opacity: 0, scale: 1 - amplitude('maps.card.arrive') }, { leave: 'maps.card.leave', reduced: useReducedMotionConfig() });
  // A start that read no map after two visits ended without a leave says so in place of the foot's
  // line on where the maps are kept; a failed read and the one-map caution keep their own words.
  const unleft = useSyncExternalStore(subscribeStartAfterUnleftVisit, startAfterUnleftVisit) === 'maps'
    && shown.status !== 'failed' && shown.several;
  const unopened = downloads && downloadsUnopened();
  const kept = unleft ? t('maps.unleft_note') : keptWords(shown, t, locale);
  const gridStyle: CSSProperties = { display: 'grid', gridTemplateColumns: `repeat(${upright ? 2 : 4}, minmax(0, 1fr))`, gap: upright ? 8 : 10, alignContent: 'start' };

  // The press closes this window; the other opens in its place.
  const leaveFor = (window: 'newProject' | 'import') => { close(); pressCommand('window.open', { window }); };

  return (
    <div style={columnStyle}>
      <WindowHeader title={t('modal.new_title')} close={{ label: t('hint.close'), onPress: close }} />
      <WindowBody style={upright ? {} : { maxHeight: WIDE_BODY_MAX }}>
        {shown.status === 'reading' ? (
          <div role="status" aria-label={t('maps.reading')} style={waitStyle}><LoadingDots color={skin.muted} /></div>
        ) : (
          <>
          <div role="list" data-testid="maps-list" style={gridStyle}>
            <NewMapCard onPress={() => leaveFor('newProject')} />
            {/* The cards the window opens on stand at once; one that joins or leaves afterwards says so. */}
            <AnimatePresence initial={false}>
            {shown.maps.map((map) => (
              <MapCard key={map.id} map={map} own={map.own} held={map.held}
                several={shown.several} tabs={tabs} downloads={downloads} unopened={unopened} onDownload={() => download(map.id)}
                planet={planetOf(map.templateId)} arrival={arrival} onClose={close} />
            ))}
            </AnimatePresence>
          </div>
          {presets && (
            <>
              <div id="maps-presets-heading" style={groupStyle}>{t('maps.presets')}</div>
              <div role="group" aria-labelledby="maps-presets-heading" data-testid="maps-presets" style={gridStyle}>
                {MAP_PRESETS.map((preset) => (
                  <PresetCard key={preset.id} preset={preset} planet={planetOf(preset.templateId)} opening={opening === preset.id}
                    onPress={() => openPreset(preset.id)} />
                ))}
              </div>
            </>
          )}
          </>
        )}
      </WindowBody>
      <WindowFooter stack={upright}
        // Where the browser keeps one map, the line is a caution about what the next map replaces.
        lead={unleft
          ? <p data-testid="maps-unleft-note" style={leadStyle}>{kept}</p>
          : shown.status !== 'failed' && !shown.several
          ? <div data-testid="maps-kept" role="note" style={warnStyle}><WarnLine text={kept} /></div>
          : <p data-testid="maps-kept" style={leadStyle}>{kept}</p>}
        primary={<ActionButton appearance="secondary" data-testid="maps-open-file" onClick={() => leaveFor('import')}>{t('import.title')}</ActionButton>}
      />
      {notice.notice}
    </div>
  );
}
