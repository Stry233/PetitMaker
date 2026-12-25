/**
 * A planet drawn small, as a stored map's card and Change Planet's list draw one: a built-in planet's
 * own icon, a saved planet's round still. A planet the library no longer holds has no mark.
 */
import { useMemo } from 'react';
import type { MapTemplate } from '../../../../core/model/types';
import { MAP_TEMPLATES } from '../../../../config/maps';
import { isCustomTemplate } from '../../../../core/model/planet/planet';
import { planetIconUrl } from '../../../../assets/icon-urls';
import { shownPlanetName } from '../../../../editor/planet/planet-names';
import { useLocale } from '../../../../i18n/context';
import { usePlanetLibrary } from '../../../session/readings/use-planet-library';
import { PlanetThumb } from './PlanetStill';

/** A planet as a card marks it: its shown name, and a built-in's icon or a saved planet's shape. */
export interface PlanetShown { name: string; icon?: string; template?: MapTemplate }

/** The mark of a planet in hand, named `name`: a saved planet by its shape, a built-in by its icon. */
export function planetShown(template: MapTemplate, name: string): PlanetShown {
  if (isCustomTemplate(template)) return { name, template };
  const icon = planetIconUrl(template.id);
  return icon ? { name, icon } : { name };
}

/** Answers the mark of the planet a template id names, following the planet library and its names. */
export function usePlanetMarks(): (templateId: string) => PlanetShown | null {
  const locale = useLocale();
  const { entries } = usePlanetLibrary();
  return useMemo(() => (templateId: string) => {
    if (Object.prototype.hasOwnProperty.call(MAP_TEMPLATES, templateId)) {
      const icon = planetIconUrl(templateId);
      return { name: shownPlanetName(MAP_TEMPLATES[templateId]!, locale), ...(icon ? { icon } : {}) };
    }
    const entry = entries.find((saved) => saved.template.id === templateId);
    return entry ? { name: entry.name, template: entry.template } : null;
  }, [entries, locale]);
}

/** `named` false leaves the mark unnamed, for a row whose own words name the planet; `drop` casts a
 *  saved planet's drop shadow (`PlanetThumb`). */
export function PlanetMark({ planet, size, named = true, drop = false }: { planet: PlanetShown; size: number; named?: boolean; drop?: boolean }) {
  if (planet.icon) {
    return <img src={planet.icon} alt={named ? planet.name : ''} draggable={false} style={{ width: size, height: size, flex: 'none', objectFit: 'contain', display: 'block' }} />;
  }
  if (!planet.template) return null;
  if (!named) return <PlanetThumb template={planet.template} size={size} drop={drop} />;
  return (
    <span role="img" aria-label={planet.name} style={{ display: 'block', flex: 'none' }}>
      <PlanetThumb template={planet.template} size={size} drop={drop} />
    </span>
  );
}
