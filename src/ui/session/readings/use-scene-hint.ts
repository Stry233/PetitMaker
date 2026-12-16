/**
 * What the 3D map's walking views say when they open: how the view is driven, once for each view
 * in a visit, and the few keys that still answer while the pointer is taken, each time it is taken
 * (`state/onboarding/greetings.ts` keeps what has been said). A line counts as said when its
 * bubble closes, so one that waited behind another bubble is still owed.
 *
 * A line names its keys as they are bound now, resolved as Help's key rows resolve theirs, and
 * hands them over as keys to draw rather than as words: each `{name}` of the line that stands for
 * keys stays in the text as written, and `keys` says which keys it is.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { resolveTokenSpecs } from '../../../editor/help/key-tokens';
import { SUPPORTS_POINTER_LOCK } from '../../../platform/build/edition';
import { prettyCombo } from '../../../platform/input/combo';
import { onPointerTakenChange, pointerTaken } from '../../../platform/input/pointer-lock';
import { useT } from '../../../i18n/context';
import { markSceneHintSaid, noteScenePointer, sceneHintOwed, subscribeSceneHints } from '../../../state/onboarding/greetings';
import { ALIASES, type CommandId } from '../../../state/keymap/registry';
import type { Overrides } from '../../../state/keymap/resolve';
import { useKeybinds } from '../../../state/keymap/store';
import { walksMap } from '../../../state/display/scene-view';
import { useEditorStore } from '../../../state/store';
import { useTouchMode } from '../../design/input-mode';
import type { KeyRun } from '../../primitives/marks/KeyCap';

interface SceneHint { key: string; text: string; keys: Readonly<Record<string, KeyRun>> }

const WALK_KEYS = ['camera.pan_up', 'camera.pan_left', 'camera.pan_down', 'camera.pan_right'] as const satisfies readonly CommandId[];
/** The key the browser gives the pointer back on, which no keymap moves, as the copy writes it. */
const RELEASE = prettyCombo('escape');
const taken = (): boolean => pointerTaken();

/** The keys of command `id` as bound now, or null where it has none. */
function boundKeys(overrides: Overrides, id: CommandId): readonly string[] | null {
  const tokens = resolveTokenSpecs([{ kind: 'cmd', id }], overrides);
  return tokens ? tokens.flatMap((token) => (token.kind === 'cap' ? [token.label] : [])) : null;
}

/** The key that walks the way of pan command `id`: its bound key, or the fixed arrow beside it
 *  where the user has taken its key away. */
function walkKey(overrides: Overrides, id: CommandId): readonly string[] | null {
  const alias = ALIASES.find((a) => a.commandId === id);
  return boundKeys(overrides, id) ?? (alias ? [prettyCombo(alias.combo)] : null);
}

export function useSceneHint(): { hint: SceneHint | null; close: () => void } {
  const t = useT();
  const touch = useTouchMode();
  const sceneView = useEditorStore((s) => s.sceneView);
  const overrides = useKeybinds((s) => s.overrides);
  const held = useSyncExternalStore(onPointerTakenChange, taken, () => false);
  const walking = walksMap(sceneView);
  const owed = useSyncExternalStore(subscribeSceneHints, useCallback(() => walking && sceneHintOwed(sceneView, held), [walking, sceneView, held]));
  useEffect(() => { if (walking) noteScenePointer(sceneView, held); }, [walking, sceneView, held]);
  const hint = useMemo((): SceneHint | null => {
    if (!owed) return null;
    const teleport = boundKeys(overrides, 'view.teleport'), next = boundKeys(overrides, 'view.scene_next');
    if (held) {
      if (!teleport || !next) return null;
      return {
        key: `${sceneView}:taken`,
        text: t(sceneView === 'photo' ? 'scene.hint_taken_photo' : 'scene.hint_taken', { next: '{next}', teleport: '{teleport}' }),
        keys: { [RELEASE]: [[RELEASE]], '{next}': [next], '{teleport}': [teleport] },
      };
    }
    if (touch) return { key: sceneView, text: t('scene.hint_touch'), keys: {} };
    const walk = WALK_KEYS.map((id) => walkKey(overrides, id));
    // The mouse's line says a click takes the pointer, which an edition without pointer lock never does.
    if (!SUPPORTS_POINTER_LOCK || !teleport || walk.some((keys) => keys === null)) return null;
    return {
      key: sceneView,
      text: t('scene.hint_mouse', { walk: '{walk}', teleport: '{teleport}' }),
      keys: { '{walk}': walk.map((keys) => keys!), '{teleport}': [teleport] },
    };
  }, [owed, sceneView, held, touch, overrides, t]);
  const close = useCallback(() => markSceneHintSaid(sceneView, held), [sceneView, held]);
  return { hint, close };
}
