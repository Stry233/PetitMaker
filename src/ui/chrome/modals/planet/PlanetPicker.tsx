/**
 * The Change Planet window's list: the current planet when neither list holds it, the built-in planets, then My planets with its New planet and
 * Import planet rows ahead of the saved ones. The planet the map stands on carries a dot.
 */
import type { CSSProperties, ReactNode } from 'react';
import { useT } from '../../../../i18n/context';
import type { PlanetChoice } from '../../../../editor/opening/planet-switch';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { ImportFileIcon, PlusIcon } from '../../../primitives/marks/line-glyphs';
import { PlanetMark, planetShown } from './PlanetMark';
import { ScrollArea } from '../../../primitives/scroll/ScrollArea';
import { CONTROL_CLEARANCE } from '../../../primitives/scroll/use-scroll-row';
import { cssMotion } from '../../../design/motion';
import { font, radii } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { skin } from '../../../design/window-skin';
import { useNameReveal } from '../../../primitives/callout/use-name-reveal';

const ART = 44;

const listStyle: CSSProperties = { width: 250, flex: 'none', height: '100%' };
const groupStyle: CSSProperties = { ...roleFont('subhead'), color: skin.muted, fontFamily: font.family, marginTop: 12, marginInline: 12, marginBottom: 4 };
const rowStyle: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 56, padding: '6px 10px',
  border: 'none', borderRadius: radii.lg, textAlign: 'start', color: skin.ink, fontFamily: font.family,
  WebkitTapHighlightColor: 'transparent', transition: cssMotion('planet.choice.select', ['background-color']),
};
const nameStyle: CSSProperties = { flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const hereDot: CSSProperties = { width: 10, height: 10, borderRadius: '50%', background: skin.ink, flex: 'none', marginInlineEnd: 4 };
const artStyle: CSSProperties = { width: ART, height: ART, flex: 'none', display: 'block' };
const actionArt: CSSProperties = { ...artStyle, borderRadius: '50%', background: skin.inset, display: 'grid', placeItems: 'center', color: skin.ink };

function Row({ testId, chosen, disabled, art, name, here, onClick }: {
  testId: string; chosen?: boolean; disabled?: boolean; art: ReactNode; name: string; here?: boolean; onClick: () => void;
}) {
  const t = useT();
  const hereName = useNameReveal(t('planet.current'));
  return (
    <ActionButton interaction="row" data-testid={testId} aria-pressed={chosen === undefined ? undefined : chosen}
      aria-current={here ? 'true' : undefined} disabled={disabled} onClick={onClick}
      style={{ ...rowStyle, background: chosen ? skin.active : 'transparent' }}>
      {art}
      <span style={{ ...nameStyle, ...roleFont(chosen ? 'menu' : 'label') }}>{name}</span>
      {here && <span data-testid="planet-current" role="img" aria-label={t('planet.current')} {...hereName.bind} style={hereDot}>{hereName.bubble}</span>}
    </ActionButton>
  );
}

interface PlanetPickerProps {
  /** The planet the map stands on when neither the built-ins nor My planets hold it. */
  current?: PlanetChoice | undefined;
  builtin: readonly PlanetChoice[];
  mine: readonly PlanetChoice[];
  chosenKey: string | null;
  /** Template id of the planet the map stands on. */
  currentId: string | undefined;
  onChoose: (key: string) => void;
  onNew: () => void;
  newDisabled: boolean;
  /** Absent where the edition reads no planet files. */
  onImport?: () => void;
  /** Overrides the list's own size, for a window standing in one column. */
  style?: CSSProperties;
  /** False where the window's body scrolls the whole list with what stands around it. */
  scrolls?: boolean;
}

export function PlanetPicker(
  { current, builtin, mine, chosenKey, currentId, onChoose, onNew, newDisabled, onImport, style, scrolls = true }: PlanetPickerProps,
) {
  const t = useT();
  const choice = (c: PlanetChoice) => (
    <Row key={c.key} testId={`planet-${c.key}`} chosen={c.key === chosenKey} here={c.template.id === currentId} name={c.name}
      art={<PlanetMark planet={planetShown(c.template, c.name)}
        size={ART} named={false} drop />}
      onClick={() => onChoose(c.key)} />
  );
  const rows = (
    <>
      {current && (
        <>
          <div style={{ ...groupStyle, marginTop: 2 }}>{t('planet.current_group')}</div>
          {choice(current)}
        </>
      )}
      <div style={current ? groupStyle : { ...groupStyle, marginTop: 2 }}>{t('planet.builtin_group')}</div>
      {builtin.map(choice)}
      <div style={groupStyle}>{t('planet.mine_group')}</div>
      <Row testId="planet-new" name={t('planet.new')} disabled={newDisabled} onClick={onNew}
        art={<span style={actionArt}><PlusIcon /></span>} />
      {onImport && (
        <Row testId="planet-import" name={t('planet.import')} onClick={onImport}
          art={<span style={actionArt}><ImportFileIcon /></span>} />
      )}
      {mine.map(choice)}
    </>
  );
  const box = style ? { ...listStyle, ...style } : listStyle;
  const content: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, padding: CONTROL_CLEARANCE };
  return scrolls
    ? <ScrollArea gutter="stable" fade="both" style={box} contentStyle={content}>{rows}</ScrollArea>
    : <div style={{ ...box, ...content, boxSizing: 'border-box' }}>{rows}</div>;
}
