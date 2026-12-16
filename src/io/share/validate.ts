import type { MapTemplate } from '../../core/model/types';
import { isCustomTemplate } from '../../core/model/planet/planet';
import { templateHash } from '../save/canonical';
import { catalogHash } from '../save/records/catalog-signature';
import type { ImportWarning } from '../save/import-warning';

/** The template and catalog identities a share code recorded when it was made. */
interface RecordedIdentity { templateHash: number; catalogHash: number }

/** Drift between the build that made a share code and this one. The decoder and the save loader
 *  have already refused an unknown or untrusted planet and dropped unsafe objects and cells, so
 *  what is left is cosmetic: a built-in template or the catalog that changed but still resolves.
 *  A carried planet is its own template and cannot drift. */
export function importDriftWarnings(template: MapTemplate, recorded: RecordedIdentity): ImportWarning[] {
  const warnings: ImportWarning[] = [];
  if (!isCustomTemplate(template) && templateHash(template) !== recorded.templateHash) warnings.push({ kind: 'template-drift' });
  warnings.push(...catalogDriftWarnings(recorded));
  return warnings;
}

/** Drift between the catalog a share code recorded and this build's, for a code that carries no map. */
export function catalogDriftWarnings(recorded: Pick<RecordedIdentity, 'catalogHash'>): ImportWarning[] {
  return catalogHash() !== recorded.catalogHash ? [{ kind: 'catalog-drift' }] : [];
}
