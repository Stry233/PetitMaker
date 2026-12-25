/** The adjustments a read that succeeded made on the way: a dropped section, a drifted planet or catalog, an edit after export, cleared landmark ground. */
import type { SectionKey } from './sections';

/** What a successful read reports to the import UI, which translates each kind. */
export type ImportWarning =
  | { kind: 'dropped-section'; section: SectionKey }
  /** A built-in planet changed since the share code was made, but the map still lays on it. */
  | { kind: 'template-drift' }
  /** The catalog changed since the share code was made. */
  | { kind: 'catalog-drift' }
  | { kind: 'modified-after-export' }
  /** Objects of items this build does not know, as a newer release's, were left out. */
  | { kind: 'unknown-items'; objects: number }
  /** Objects or terrain the map held where a landmark now stands were taken off. */
  | { kind: 'landmark-cleared'; objects: number; cells: number };
