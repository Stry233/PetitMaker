/**
 * The shell's half of whether the visitor has set to work: the rule is
 * `editor/opening/visitor-engaged.ts:watchVisitorEngaged` (a surface they chose stands open, or their own
 * first edit), which takes the arrival notice down.
 *
 * The open surfaces are the shell's to know, the menu among them, so the shell publishes them
 * (`useShellEngagedSource`); the tips publish nothing, since what their Show me opens is not the
 * visitor's choice.
 */
import { useEffect } from 'react';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';

/** The live shell's half: whether one of its surfaces the visitor chose stands open, for as long as
 *  it is mounted. `null` from a pictured shell, which speaks for no visitor. */
export function useShellEngagedSource(engaged: boolean | null): void {
  useEffect(() => {
    if (engaged === null) return undefined;
    publishChosenSurfaces(engaged);
    return engaged ? () => publishChosenSurfaces(false) : undefined;
  }, [engaged]);
}
