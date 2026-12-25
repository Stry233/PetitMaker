// The session's illustration takes, never persisted. A map edit retires every take captured before
// it, and so does another map in the store's place, since a take is a picture of the map it was made
// from; React observes the store through useSyncExternalStore. The studio's jobs mint takes, and a take
// is chosen or retired through its command (`editor/commands/export.ts`).
import type { EventBus } from '../../core/commands/event-bus';
import type { EditorEvents } from '../../state/editing/events';
import { onMapEdited } from '../../core/commands/map-edits';
import type { NeuralWait, StylizeDirection } from '../../pipelines/stylize';
import { createSignal } from '../../core/base/signal';
import { useEditorStore } from '../../state/store';

/** What produced a version's pixels. `model` covers provider and on-device neural output and
 *  receives the AI disclosure when composed; `proc` is drawn by a non-neural local procedure. */
type VersionKind = 'model' | 'proc';

export interface StylizeVersion {
  id: string;
  no: number;
  kind: VersionKind;
  direction: StylizeDirection;
  prompt?: string;
  /** Session-only pixels, never persisted. */
  image: HTMLImageElement | ImageBitmap;
  /** Map-edit counter at capture time. */
  mapEdit: number;
  /** Local-pack variation seed index; absent from provider-backed takes. */
  roll?: number;
}

export interface VersionState {
  versions: StylizeVersion[];
  selectedId: string | null;
  /** The direction of the take being made, as its job started; null while none is. */
  running: StylizeDirection | null;
}

function emptyState(): VersionState {
  return { versions: [], selectedId: null, running: null };
}

// The one page-wide shelf: the takes, the mint count their ids and numbers come from, and the
// map-edit count a take is checked against.
let state: VersionState = emptyState();
let mintCounter = 0;
let mapEdit = 0;
const changed = createSignal();

function setState(next: VersionState): void {
  state = next;
  changed.emit();
}

// What the card for an on-device take being made shows, apart from the shelf's state so a reading
// redraws the card alone.
let wait: NeuralWait | null = null;
const waitChanged = createSignal();

/** The running take's step and time, for an on-device take; null for any other, and while none is
 *  being made. */
export const takeWait = {
  get(): NeuralWait | null {
    return wait;
  },
  subscribe(fn: () => void): () => void {
    return waitChanged.subscribe(fn);
  },
  set(next: NeuralWait | null): void {
    if (next === wait) return;
    wait = next;
    waitChanged.emit();
  },
};

/** Remove takes captured from an older map state and clear a stale selection. */
function invalidateStale(): void {
  const versions = state.versions.filter((v) => v.mapEdit === mapEdit);
  const selectedId = state.selectedId && versions.some((v) => v.id === state.selectedId) ? state.selectedId : null;
  setState({ ...state, versions, selectedId });
}

/** The picture's address, for an image the shelf can show by URL; null for another source. */
export function versionSrc(version: StylizeVersion): string | null {
  const image = version.image as { src?: unknown };
  return typeof image.src === 'string' ? image.src : null;
}

/** The version `state` has selected, or null while the original map is chosen. */
export function selectedIn(state: VersionState): StylizeVersion | null {
  return state.selectedId ? (state.versions.find((v) => v.id === state.selectedId) ?? null) : null;
}

/** The selected version, read imperatively by the export and review paths. */
export function selectedVersion(): StylizeVersion | null {
  return selectedIn(state);
}

export const versionStore = {
  getState(): VersionState {
    return state;
  },
  subscribe(fn: () => void): () => void {
    return changed.subscribe(fn);
  },
  /** Reject a take if the map changed while it was being generated. */
  mint(v: Omit<StylizeVersion, 'id' | 'no'>): StylizeVersion | null {
    if (v.mapEdit !== mapEdit) return null;
    mintCounter += 1;
    const version: StylizeVersion = { ...v, id: `v${mintCounter}`, no: mintCounter };
    setState({ ...state, versions: [...state.versions, version], selectedId: version.id });
    return version;
  },
  select(id: string | null): void {
    setState({ ...state, selectedId: id });
  },
  retire(id: string): void {
    const versions = state.versions.filter((v) => v.id !== id);
    const selectedId = state.selectedId === id ? null : state.selectedId;
    setState({ ...state, versions, selectedId });
  },
  /** A take starting or ending; either way its card starts with no step. */
  setRunning(running: StylizeDirection | null): void {
    takeWait.set(null);
    setState({ ...state, running });
  },
  reset(): void {
    mintCounter = 0;
    mapEdit = 0;
    takeWait.set(null);
    setState(emptyState());
  },
  currentMapEdit(): number {
    return mapEdit;
  },
  bindMapEvents(bus: EventBus<EditorEvents>): () => void {
    const retire = (): void => {
      mapEdit += 1;
      invalidateStale();
    };
    const offEdits = onMapEdited(bus, retire);
    // Installing a map emits no edit: the store holds another map, or a parked one given back.
    const offInstalls = useEditorStore.subscribe((next, previous) => { if (next.gridState !== previous.gridState) retire(); });
    return () => { offEdits(); offInstalls(); };
  },
};
