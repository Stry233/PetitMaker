/** The surface a build tool's key opens. */
import { describe, it, expect, beforeEach } from 'vitest';
import { openBuildSurface } from '../../../editor/commands/actions';
import { useEditorStore } from '../../../state/store';
import { designModeOf } from '../../../state/editing/edit-mode';

describe('a build tool\'s key', () => {
  const s = () => useEditorStore.getState();
  beforeEach(() => {
    s().setEditMode({ mode: null });
    useEditorStore.setState({ planetSession: null });
  });

  it('opens a build tool on the surface in force, and on the mountain in a planet session', () => {
    s().setEditMode({ mode: 'water' });
    openBuildSurface('erase');
    expect([s().editMode.mode, designModeOf(s())]).toEqual(['water', 'erase']);
    s().setEditMode({ mode: 'road' });
    // Only the session's presence matters to the surface a tool key opens
    useEditorStore.setState({ planetSession: { entryId: null } as never });
    openBuildSurface('free');
    expect(s().editMode.mode).toBe('mountain');
  });

  it('leaves the notes bar alone', () => {
    s().setEditMode({ mode: 'annotate' });
    openBuildSurface('free');
    expect(s().editMode.mode).toBe('annotate');
  });
});
