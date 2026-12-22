/*
 * Creature Spawning: the overlay switches, the planet tinted by spawn class, and the creatures this
 * layout can and cannot host. The reading is `tools/spawn`, taken while the window is open and again
 * after every edit.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import type { I18nKey } from '../../../../i18n/keys';
import { useEditorStore } from '../../../../state/store';
import { useMapRevision } from '../../../session/readings/use-map-revision';
import { useWindow } from '../use-window';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { WindowBody, WindowHeader, windowColumn, windowFrame } from '../../../primitives/window/Window';
import { cursors } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { ACTIVE, HAIRLINE, INSET, MUTED, PLATE_INK } from '../../../design/tokens';
import { SPAWN_TINT } from '../../../../config/spawn/spawn-tints';
import { FISH_TAGS } from '../../../../state/display/fish-overlay';
import { BUG_TINT } from '../../../../config/spawn/bug-rules';
import { TextField } from '../../../primitives/controls/TextField';
import { isComposingKey } from '../../../../platform/input/text-entry';
import { ChevronIcon } from '../../../primitives/marks/line-glyphs';
import { Switch } from '../../../primitives/controls/Switch';
import { SPAWN_GALAXIES, type SpawnClass, type SpawnCreature, type SpawnGalaxy, type BugHabitat } from '../../../../config/spawn/creature-spawns';
import { DEFAULT_WATER_PARAMS, SPAWN_CLASSES, classBit, creatureVerdicts, readSpawns, type CreatureVerdict, type SpawnReading, bugTagsFor, readBugSpots } from '../../../../tools/spawn/facts';

/** The class a tile shows when it carries several: the most specific first. */
const PAINT_ORDER: readonly SpawnClass[] = ['waterfall', 'lake-high', 'lake-low', 'river', 'bug-high', 'bug-low'];
const LAND = '#D8D4B4';
const WATER_NO_SPAWN = '#9FB6C9';
const PICTURE_MAX = 340;

const classLabel = (c: SpawnClass): I18nKey => `spawn.class_${c}` as I18nKey;

function paint(canvas: HTMLCanvasElement | null, r: SpawnReading): void {
  if (!canvas) return;
  const { W, H, masks, mask } = r;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(W, H);
  const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const tints = new Map(SPAWN_CLASSES.map((c) => [classBit(c), rgb(SPAWN_TINT[c])] as const));
  const land = rgb(LAND), wet = rgb(WATER_NO_SPAWN);
  for (let i = 0; i < W * H; i++) {
    let c: [number, number, number] | null = null;
    let a = 255;
    const bits = mask[i]!;
    if (bits) c = tints.get(classBit(PAINT_ORDER.find((k) => bits & classBit(k)) ?? 'river')) ?? null;
    else if (masks.water[i]) c = wet;
    else if (masks.land[i]) c = land;
    else a = 0;
    if (!c) c = [0, 0, 0];
    img.data.set([c[0], c[1], c[2], a], i * 4);
  }
  canvas.width = W; canvas.height = H;
  ctx.putImageData(img, 0, 0);
}

function Chip({ on, onClick, children, hint }: { on: boolean; onClick: () => void; children: string; hint?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} title={hint}
      style={{ ...roleFont('small'), color: PLATE_INK, background: on ? ACTIVE : INSET, border: 'none', borderRadius: 8, padding: '4px 10px', cursor: cursors.clickable }}>
      {children}
    </button>
  );
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      <span style={{ ...roleFont('small'), color: MUTED, minWidth: 56 }}>{label}</span>
      {children}
    </span>
  );
}

/** The gold of the golden fish shadow, as its star and the spawn tag tints draw it. */
const GOLD = SPAWN_TINT['rare-pond'];
const RARITIES = ['stellar', 'rare', 'common'] as const;

function GoldStar() {
  const t = useT();
  const label = t('spawn.class_rare-pond');
  return <span role="img" aria-label={label} title={label} style={{ color: GOLD, marginLeft: 6 }}>★</span>;
}

/** A location as a chip in its overlay colour; one the planet lacks is faded. */
function PlaceChip({ place, lacking }: { place: SpawnClass; lacking: boolean }) {
  const t = useT();
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: INSET, borderRadius: 8, padding: '1px 7px', opacity: lacking ? 0.55 : 1 }}>
      <span style={{ width: 9, height: 9, borderRadius: 3, background: SPAWN_TINT[place], border: `1px solid ${HAIRLINE}`, flex: 'none' }} />
      {t(classLabel(place))}
    </span>
  );
}

/** A bug's location as a chip in its overlay colour; a mining node has none. */
function HabitatChip({ habitat }: { habitat: BugHabitat }) {
  const t = useT();
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: INSET, borderRadius: 8, padding: '1px 7px' }}>
      <span style={{ width: 9, height: 9, borderRadius: 3, background: habitat === 'ore' ? MUTED : BUG_TINT[habitat], border: `1px solid ${HAIRLINE}`, flex: 'none' }} />
      {t(`spawn.bug_${habitat}`)}
    </span>
  );
}

/** Only the limits a creature has: every season, any hour and any weather go unsaid. */
function Limits({ c }: { c: SpawnCreature }) {
  const t = useT();
  const parts: string[] = [];
  if (c.seasons.length < 4) parts.push(c.seasons.map((s) => t(`spawn.season_${s}` as I18nKey)).join(', '));
  if (c.time.length < 2) parts.push(t(`spawn.time_${c.time[0]}` as I18nKey));
  if (c.weather !== 'any') parts.push(t(`spawn.weather_${c.weather}` as I18nKey));
  return <>{parts.map((p) => <span key={p}>{p}</span>)}</>;
}

function CreatureRow({ v, missing }: { v: CreatureVerdict; missing: boolean }) {
  const t = useT();
  const { creature: c } = v;
  // The golden shadow is the star beside the name, not a location.
  const places = c.classes.filter((k) => k !== 'rare-pond');
  return (
    <li style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '5px 0', borderTop: `1px solid ${HAIRLINE}` }}>
      <span style={{ ...roleFont('small'), color: PLATE_INK }}>
        {c.name}
        {c.classes.includes('rare-pond') ? <GoldStar /> : null}
      </span>
      <span style={{ ...roleFont('caption'), color: MUTED, display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
        {c.habitat ? <HabitatChip habitat={c.habitat} /> : places.map((k) => <PlaceChip key={k} place={k} lacking={!missing && v.missing.includes(k)} />)}
        {c.habitat && c.classes.length === 1 && c.classes[0] === 'bug-high' ? <span>{t('spawn.layers_high')}</span> : null}
        <Limits c={c} />
      </span>
    </li>
  );
}

function Group({ title, rows, missing }: { title: string; rows: CreatureVerdict[]; missing: boolean }) {
  const t = useT();
  if (rows.length === 0) return null;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <h3 style={{ ...roleFont('body'), color: PLATE_INK, margin: 0 }}>{title}</h3>
      {RARITIES.map((rarity) => {
        const of = rows.filter((v) => v.creature.rarity === rarity).sort((a, b) => a.creature.name.localeCompare(b.creature.name));
        if (of.length === 0) return null;
        return (
          <div key={rarity}>
            <h4 style={{ ...roleFont('small'), color: MUTED, margin: '6px 0 2px' }}>{`${t(`spawn.rarity_${rarity}` as I18nKey)} (${of.length})`}</h4>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {of.map((v) => <CreatureRow key={v.creature.id} v={v} missing={missing} />)}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

const isWater = (k: SpawnClass | BugHabitat): boolean => (FISH_TAGS as readonly string[]).includes(k);
/** The bug locations a galaxy's list filters by: its overlay tags, and the mining node no tag can show. */
const habitatsFor = (galaxy: SpawnGalaxy): readonly BugHabitat[] => [...bugTagsFor(galaxy), 'ore'];

export function SpawnInfoWindow() {
  const t = useT();
  const { open, close } = useWindow('spawnInfo');
  const gridState = useEditorStore((s) => s.gridState);
  const overlay = useEditorStore((s) => s.fishOverlay);
  const setFishMaster = useEditorStore((s) => s.setFishMaster);
  const setFishTag = useEditorStore((s) => s.setFishTag);
  const bugs = useEditorStore((s) => s.bugOverlay);
  const setBugMaster = useEditorStore((s) => s.setBugMaster);
  const setBugTag = useEditorStore((s) => s.setBugTag);
  const revision = useMapRevision(open);
  const locale = useLocale();
  // A built-in planet is its own galaxy; a custom planet names none, so the picker stays for it.
  const builtIn = SPAWN_GALAXIES.find((g) => g === gridState?.template.id);
  const [listOpen, setListOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Fish and bugs are exclusive: one at most, and picking it again lets go.
  const [kind, setKind] = useState<SpawnCreature['kind'] | null>(null);
  const [rarities, setRarities] = useState<ReadonlySet<SpawnCreature['rarity']>>(new Set());
  const [times, setTimes] = useState<ReadonlySet<'day' | 'night' | 'any'>>(new Set());
  const [weathers, setWeathers] = useState<ReadonlySet<'rain' | 'snow' | 'any'>>(new Set());
  const [places, setPlaces] = useState<ReadonlySet<SpawnClass | BugHabitat>>(new Set());
  const [picked, setPicked] = useState<SpawnGalaxy>('hexia');
  const galaxy = builtIn ?? picked;
  const planetName = gridState ? localizedName(gridState.template.name, locale) : '';
  const reading = useMemo(
    () => (open && gridState ? readSpawns(gridState, DEFAULT_WATER_PARAMS) : null),
    // The revision stands for the map's edits; the grid state is a live object mutated in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, gridState, revision],
  );
  // Plants are no part of the water reading, so the revision keys the bug spots too.
  const spots = useMemo(
    () => (open && gridState ? readBugSpots(gridState).bands : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, gridState, revision],
  );
  const verdicts = useMemo(() => (reading ? creatureVerdicts(reading, galaxy, spots) : []), [reading, galaxy, spots]);
  const q = query.trim().toLowerCase();
  // Chips in one row widen the list (any of them); rows narrow it (all rows must agree). A row with
  // nothing picked does not filter. Location matches only the classes the creature's own data lists.
  const shownVerdicts = verdicts.filter(({ creature: c }) => (
    (!q || c.name.toLowerCase().includes(q))
    && (kind === null || c.kind === kind)
    && (rarities.size === 0 || rarities.has(c.rarity))
    && (times.size === 0 || times.has(c.time.length === 2 ? 'any' : c.time[0]!))
    && (weathers.size === 0 || weathers.has(c.weather))
    && (places.size === 0 || (c.habitat ? places.has(c.habitat) : c.classes.some((k) => places.has(k))))
  ));
  const filtered = q !== '' || (kind ? 1 : 0) + rarities.size + times.size + weathers.size + places.size > 0;
  const flip = <T,>(set: ReadonlySet<T>, v: T): Set<T> => { const n = new Set(set); if (!n.delete(v)) n.add(v); return n; };
  /** Picking a type drops any picked locations that belong to the other one. */
  const pickKind = (next: SpawnCreature['kind'] | null) => {
    setKind(next);
    if (next) setPlaces(new Set([...places].filter((k) => isWater(k) === (next === 'fish'))));
  };
  const clearFilters = () => { setQuery(''); setKind(null); setRarities(new Set()); setTimes(new Set()); setWeathers(new Set()); setPlaces(new Set()); };
  // Opened from a tile's card: the list opens on the fish of that tile's location, other filters cleared.
  const place = useEditorStore((s) => s.spawnPlace);
  const clearPlace = useEditorStore((s) => s.clearSpawnPlace);
  const listHead = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || !place) return;
    setListOpen(true); setQuery(''); setKind('fish'); setPlaces(new Set([place]));
    setRarities(new Set()); setTimes(new Set()); setWeathers(new Set());
    clearPlace();
    setTimeout(() => listHead.current?.scrollIntoView({ block: 'start' }), 250);
  }, [open, place, clearPlace]);
  const possible = shownVerdicts.filter((v) => v.usable.length > 0);
  const impossible = shownVerdicts.filter((v) => v.usable.length === 0);
  const scale = reading ? Math.max(1, Math.floor(PICTURE_MAX / Math.max(reading.W, reading.H))) : 1;

  return (
    <ModalShell helpTarget={{ page: 'planet' }} open={open && !!reading} onClose={close} size="panel" width={560} cardStyle={windowFrame} ariaLabel={t('spawn.title')}>
      <div style={{ ...windowColumn, gap: 14 }}>
        <WindowHeader title={t('spawn.title')} close={{ label: t('hint.close'), onPress: close }} />
        <span style={{ ...roleFont('body'), color: MUTED, textAlign: 'center' }}>{t('spawn.planet', { name: planetName })}</span>
        <WindowBody>
          {reading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <span style={{ ...roleFont('small'), color: MUTED }}>{t('spawn.rare_note')}</span>
              <span style={{ ...roleFont('small'), color: MUTED }}>{t('spawn.tip')}</span>
              <span style={{ ...roleFont('small'), color: MUTED, whiteSpace: 'pre-line' }}>{t('spawn.limit_note')}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ ...roleFont('body'), color: PLATE_INK }}>{t('spawn.enable_overlay')}</span>
                  <Switch on={overlay.on} onClick={() => setFishMaster(!overlay.on)} label={t('spawn.enable_overlay')} />
                </span>
                <span style={{ ...roleFont('small'), color: MUTED }}>{t('spawn.overlay_tags')}</span>
                {FISH_TAGS.map((tag) => (
                  <span key={tag} style={{ ...roleFont('small'), color: PLATE_INK, display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ width: 12, height: 12, borderRadius: 3, background: SPAWN_TINT[tag], border: `1px solid ${HAIRLINE}`, flex: 'none' }} />
                    <span style={{ flex: 1 }}>{t(classLabel(tag))}</span>
                    <Switch on={overlay.tags[tag]} onClick={() => setFishTag(tag, !overlay.tags[tag])} label={t(classLabel(tag))} />
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ ...roleFont('body'), color: PLATE_INK }}>{t('spawn.enable_bugs')}</span>
                  <Switch on={bugs.on} onClick={() => setBugMaster(!bugs.on)} label={t('spawn.enable_bugs')} />
                </span>
                {bugTagsFor(gridState?.template.id).map((tag) => (
                  <span key={tag} style={{ ...roleFont('small'), color: PLATE_INK, display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ width: 12, height: 12, borderRadius: 3, background: BUG_TINT[tag], border: `1px solid ${HAIRLINE}`, flex: 'none' }} />
                    <span style={{ flex: 1 }}>{t(`spawn.bug_${tag}`)}</span>
                    <Switch on={bugs.tags[tag]} onClick={() => setBugTag(tag, !bugs.tags[tag])} label={t(`spawn.bug_${tag}`)} />
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
                {builtIn ? null : (
                  <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ ...roleFont('small'), color: MUTED }}>{t('spawn.galaxy')}</span>
                    {SPAWN_GALAXIES.map((g) => (
                      <Chip key={g} on={galaxy === g} onClick={() => setPicked(g)}>{t(`spawn.galaxy_${g}` as I18nKey)}</Chip>
                    ))}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                <canvas
                  ref={(el) => paint(el, reading)}
                  role="img"
                  aria-label={t('spawn.map_label')}
                  style={{ width: reading.W * scale, height: reading.H * scale, imageRendering: 'pixelated', borderRadius: 8, background: INSET, flex: 'none' }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 180 }}>
                  {SPAWN_CLASSES.filter((c) => c !== 'rare-pond').map((c) => (
                    <span key={c} style={{ ...roleFont('small'), color: PLATE_INK, display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span style={{ width: 12, height: 12, borderRadius: 3, background: SPAWN_TINT[c], flex: 'none' }} />
                      {t(classLabel(c))}
                      <span style={{ color: MUTED, marginLeft: 'auto' }}>{t('spawn.tiles', { n: reading.tiles[c] })}</span>
                    </span>
                  ))}
                </div>
              </div>

              {reading.tiles['rare-pond'] === 0 ? <span style={{ ...roleFont('small'), color: MUTED }}>{t('spawn.no_water')}</span> : null}
              <button ref={listHead} type="button" onClick={() => setListOpen(!listOpen)} aria-expanded={listOpen}
                style={{ ...roleFont('body'), color: PLATE_INK, background: 'none', border: 'none', padding: 0, display: 'flex', alignItems: 'center', gap: 8, cursor: cursors.clickable, textAlign: 'left' }}>
                <span style={{ display: 'inline-flex', transform: listOpen ? 'none' : 'rotate(-90deg)' }}><ChevronIcon /></span>
                {filtered ? t('spawn.creatures_of', { n: shownVerdicts.length, all: verdicts.length }) : t('spawn.creatures', { n: verdicts.length })}
              </button>
              {listOpen ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <TextField
                    type="search" on="band" value={query} onChange={setQuery} label={t('shelf.search')} placeholder={t('shelf.search_ph')}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape' || query === '' || isComposingKey(e.nativeEvent)) return;
                      e.preventDefault();
                      setQuery('');
                    }}
                    style={{ position: 'relative', width: '100%', height: 36, borderRadius: 18, padding: '0 22px', lineHeight: 'normal', ...roleFont('body') }}
                    textStyle={{ textOverflow: 'ellipsis' }}
                  />
                  <FilterRow label={t('spawn.filter_type')}>
                    {(['fish', 'bug'] as const).map((k) => (
                      <Chip key={k} on={kind === k} onClick={() => pickKind(kind === k ? null : k)}>{t(`spawn.${k}`)}</Chip>
                    ))}
                  </FilterRow>
                  <FilterRow label={t('spawn.filter_rarity')}>
                    {(['common', 'rare', 'stellar'] as const).map((k) => <Chip key={k} on={rarities.has(k)} onClick={() => setRarities(flip(rarities, k))}>{t(`spawn.rarity_${k}`)}</Chip>)}
                  </FilterRow>
                  <FilterRow label={t('spawn.filter_time')}>
                    {(['day', 'night', 'any'] as const).map((k) => <Chip key={k} on={times.has(k)} onClick={() => setTimes(flip(times, k))}>{t(`spawn.filter_${k === 'any' ? 'any_time' : k}`)}</Chip>)}
                  </FilterRow>
                  <FilterRow label={t('spawn.filter_weather')}>
                    {(['rain', 'snow', 'any'] as const).map((k) => <Chip key={k} on={weathers.has(k)} onClick={() => setWeathers(flip(weathers, k))}>{t(`spawn.filter_${k === 'any' ? 'any_weather' : k}`)}</Chip>)}
                  </FilterRow>
                  <FilterRow label={t('spawn.filter_location')}>
                    {kind === 'bug' ? null : FISH_TAGS.map((k) => <Chip key={k} on={places.has(k)} onClick={() => setPlaces(flip(places, k))}>{t(classLabel(k))}</Chip>)}
                    {kind === 'fish' ? null : habitatsFor(galaxy).map((k) => <Chip key={k} on={places.has(k)} onClick={() => setPlaces(flip(places, k))}>{t(`spawn.bug_${k}`)}</Chip>)}
                  </FilterRow>
                  {filtered ? (
                    <button type="button" onClick={clearFilters} style={{ ...roleFont('small'), color: PLATE_INK, background: 'none', border: 'none', padding: 0, textAlign: 'left', textDecoration: 'underline', cursor: cursors.clickable }}>{t('spawn.clear_filters')}</button>
                  ) : null}
                  {filtered && shownVerdicts.length === 0 ? <span style={{ ...roleFont('small'), color: MUTED }}>{t('spawn.no_match')}</span> : null}
                  <span style={{ ...roleFont('small'), color: MUTED }}><GoldStar /> {t('spawn.class_rare-pond')}</span>
                  <Group title={t('spawn.possible', { n: possible.length })} rows={possible} missing={false} />
                  <Group title={t('spawn.impossible', { n: impossible.length })} rows={impossible} missing />
                </div>
              ) : null}
            </div>
          ) : null}
        </WindowBody>
      </div>
    </ModalShell>
  );
}
