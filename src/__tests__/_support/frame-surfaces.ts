/**
 * Hands the frame the web edition's surfaces, as the app root does (`ui/app/EditorRoot.tsx`). A test
 * that mounts the frame or a part of it without the root calls this first, naming any surface it
 * replaces; a frame handed nothing throws.
 */
import { surfaces } from '../../ui/app/edition-surfaces';
import { handEditionSurfaces, type EditionSurfaces } from '../../ui/shell/handed-surfaces';

export function handWebSurfaces(replaced: Partial<EditionSurfaces> = {}): void {
  handEditionSurfaces({ ...surfaces, ...replaced });
}
