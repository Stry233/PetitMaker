/** A sandbox world's plan notes: the notes tool's host channels over the world's map, with the notes' own undo lane. */
import type { GridState, MacroCoord } from '../../core/model/types';
import { annotationsOf, isEmptyNote, noteStepCell, type MapAnnotation, type MeasureNote } from '../../core/model/annotation/annotations';
import { resizeMeasurementOn } from '../../core/model/annotation/dimensions';
import { flippedNotes, recordNotes, repointedMeasure, stepNotes, type NoteLane } from '../../state/editing/note-lane';
import type { NoteDocument } from '../../state/editing/arming';
import type { AnnotationEditVerbs } from '../../tools/pointer/annotate';

export class WorldNotes {
  private held: NoteDocument = { selection: [], draft: null, historyEpoch: 0, discardPending: false };
  private lane: NoteLane = { undo: [], redo: [] };
  private readonly watchers = new Set<() => void>();
  /** A measurement end held by its handle: the note as the grab began, and whether a move landed. */
  private measureGrab: { original: MeasureNote; endpoint: 0 | 1; began: boolean } | null = null;

  /** Notes over `map`. `onLaneStep` hears a step of the lane as it lands, with the draft the step
   *  restores: what the world holds beside its notes (an open curve, the notes tool's verb) follows there. */
  constructor(private readonly map: GridState, private readonly onLaneStep: (draft: MapAnnotation | null) => void) {}

  /** The selection, the draft and the lane epoch the notes tool reads (`ToolArming.notes`); a new
   *  object on every change, as the store's state is. */
  get doc(): NoteDocument { return this.held; }
  /** The note the notes tool is drawing, as both views draw it. */
  get draft(): MapAnnotation | null { return this.held.draft; }
  /** The selected notes' ids, in the order they were picked. */
  get selection(): readonly string[] { return this.held.selection; }

  /** Hear every change to the notes, the draft or the selection; returns the unsubscribe. */
  watch(listener: () => void): () => void {
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  }

  /** Append a plan note the way the annotations slice does: the slice's own state ctor, one push. */
  add(note: MapAnnotation): void {
    annotationsOf(this.map).items.push(note);
    this.changed();
  }

  /** Done on the notes bar: the standing draft becomes a note, selected. False when nothing commits. */
  done(): boolean {
    return this.edits.commitDraft();
  }

  /** Flip on the note card: the measurements among `ids` draw their numbers on the other side. */
  flip(ids: readonly string[]): void {
    const flipped = flippedNotes(annotationsOf(this.map), ids);
    if (!flipped) return;
    this.edits.begin();
    this.edits.apply((d) => { d.items = flipped; });
  }

  /** Drag end `endpoint` of the selected measurement `id` to map point `p`, as its endpoint handle
   *  does: the step cell under the point, kept on the map, the first move that lands opening the
   *  lane entry the rest join. `release` lets the handle go. */
  dragMeasureEnd(id: string, endpoint: 0 | 1, p: MacroCoord, release = false): void {
    const note = annotationsOf(this.map).items.find((n) => n.id === id);
    if (this.measureGrab?.original.id !== id || this.measureGrab.endpoint !== endpoint) {
      this.measureGrab = note?.kind === 'measure' ? { original: note, endpoint, began: false } : null;
    }
    const grab = this.measureGrab;
    if (grab && this.held.selection.includes(id)) {
      const points = resizeMeasurementOn(this.map.template, grab.original.points, endpoint, noteStepCell(p));
      const moved = repointedMeasure(annotationsOf(this.map), id, points);
      if (moved) {
        if (!grab.began) this.edits.begin();
        grab.began = true;
        this.edits.apply((d) => { d.items = d.items.map((n) => (n.id === id ? moved : n)); });
      }
    }
    if (release) this.measureGrab = null;
  }

  /** The annotations slice's verbs (`tool-wiring.ts:annotationEdit`) over these notes. */
  readonly edits: AnnotationEditVerbs = {
    begin: () => {
      this.lane = recordNotes(this.lane, annotationsOf(this.map), this.held.draft);
    },
    apply: (fn) => {
      fn(annotationsOf(this.map));
      this.changed();
    },
    add: (a) => {
      this.edits.begin();
      this.edits.apply((d) => { d.items.push(a); });
    },
    remove: (id) => {
      this.edits.begin();
      this.edits.apply((d) => { d.items = d.items.filter((n) => n.id !== id); });
      this.set({ selection: this.held.selection.filter((i) => i !== id) });
    },
    select: (ids) => { this.set({ selection: ids }); },
    setDraft: (a) => { this.set({ draft: a }); },
    commitDraft: () => {
      const d = this.held.draft;
      if (!d) return false;
      if (isEmptyNote(d)) { this.set({ draft: null, historyEpoch: this.held.historyEpoch + 1 }); return false; }
      this.edits.begin();
      annotationsOf(this.map).items.push(d);
      this.set({ draft: null, selection: [d.id] });
      return true;
    },
  };

  /** One step of the notes' lane, as the slice's undo and redo take it: the selection dropped, the
   *  draft restored and the tool's gestures invalidated. False when the lane has no such step. */
  step(dir: 'undo' | 'redo'): boolean {
    const step = stepNotes(this.lane, annotationsOf(this.map), this.held.draft, dir);
    if (!step) return false;
    this.onLaneStep(step.draft);
    this.lane = step.lane;
    this.set({ selection: [], draft: step.draft, historyEpoch: this.held.historyEpoch + 1 });
    return true;
  }

  private set(patch: Partial<NoteDocument>): void {
    this.held = { ...this.held, ...patch };
    this.changed();
  }

  private changed(): void {
    for (const listener of this.watchers) listener();
  }
}
