/*
 * The one channel every surface drives the live character through. She lives in an eager layer
 * outside the panel's lazy chunk, so surfaces publish what they ask of her here rather than reaching
 * for her element: a standing intent (a pose, the dream plume, an outside agent's connection) and one-shot cues.
 * A standing value is cleared by the surface that set it when it goes. A pictured subtree publishes
 * nothing: `useCharacterChannel` hands it a silent channel, so a Help figure never moves her.
 */
import { useSyncExternalStore } from 'react';
import { createSignal } from '../../../core/base/signal';
import { useUiPreview } from '../../design/preview';
import type { BodyPart, PoseName } from './poses';

/** The dream plume: none, or the sleeping zzz. */
type DreamBadge = 'off' | 'zzz';

interface CharacterIntent {
  /** A surface's own pose, outranking the session phase; null hands her back to the phase. */
  pose: PoseName | null;
  dream: DreamBadge;
  /** An agent outside the app is connected: the session has someone to work it though no provider is connected. */
  outsideConnected: boolean;
}

/** A one-shot played over whatever pose she wears; it ends at identity with no forwards fill. */
export interface Garnish {
  part: Exclude<BodyPart, 'flip'>;
  dur: number;
  easing: string;
  delay?: number;
  composite?: CompositeOperation;
  keyframes: Keyframe[];
}

type CharacterCue =
  /** Connect's rise out of the sleeping rest; nothing where she is awake. */
  | { kind: 'wake' }
  /** The body squash her own press plays, for a press she cannot hear herself. */
  | { kind: 'acknowledge' }
  /** Gestures over the worn pose. */
  | { kind: 'garnish'; moves: readonly Garnish[] };

const REST: CharacterIntent = { pose: null, dream: 'off', outsideConnected: false };
const intent = createSignal<CharacterIntent>(REST);
const cues = createSignal<CharacterCue | null>(null);

function patch(next: Partial<CharacterIntent>): void {
  const was = intent.get();
  const merged = { ...was, ...next };
  if (merged.pose !== was.pose || merged.dream !== was.dream || merged.outsideConnected !== was.outsideConnected) intent.emit(merged);
}

/** What a surface may ask of the live character. */
interface CharacterChannel {
  /** Publishes the pose the standing surface calls for, or null to hand her back to the phase. */
  setPose(pose: PoseName | null): void;
  /** Publishes the dream plume the keyless rest shows. */
  setDream(dream: DreamBadge): void;
  /** Publishes that an agent outside the app is connected, which keeps her awake as a provider's connection does. */
  setOutsideConnected(connected: boolean): void;
  /** Plays a one-shot on the live character, if one is listening. */
  cue(cue: CharacterCue): void;
}

const LIVE: CharacterChannel = {
  setPose: (pose) => patch({ pose }),
  setDream: (dream) => patch({ dream }),
  setOutsideConnected: (outsideConnected) => patch({ outsideConnected }),
  cue: (cue) => cues.emit(cue),
};

const SILENT: CharacterChannel = { setPose: () => {}, setDream: () => {}, setOutsideConnected: () => {}, cue: () => {} };

/** The channel a surface publishes through: the live one, or a silent one inside a pictured subtree. */
export function useCharacterChannel(): CharacterChannel {
  return useUiPreview() ? SILENT : LIVE;
}

/** Listens for cues; returns the unsubscribe. */
export function onCharacterCue(listener: (cue: CharacterCue) => void): () => void {
  return cues.subscribe((cue) => { if (cue) listener(cue); });
}

function subscribe(listener: () => void): () => void {
  return intent.subscribe(listener);
}

/** The standing intent; the first paint reads the rest. */
export function useCharacterIntent(): CharacterIntent {
  return useSyncExternalStore(subscribe, intent.get, () => REST);
}
