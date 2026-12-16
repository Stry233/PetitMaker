/**
 * The shell's half of whether the visitor has set to work: the rule is
 * `editor/opening/restore.ts:watchVisitorEngaged` (a surface they chose stands open, or their own
 * first edit), which declines the welcome-back offer and takes the arrival notice down.
 *
 * The open surfaces are the shell's to know, the menu among them, so the shell publishes them
 * (`useShellEngagedSource`); the tips publish nothing, since what their Show me opens is not the
 * visitor's choice.
 */
import { useEffect } from 'react';
import { publishChosenSurfaces } from '../../../editor/opening/restore';

/** The live shell's half: whether one of its surfaces the visitor chose stands open, for as long as
 *  it is mounted. `null` from a pictured shell, which speaks for no visitor. */
export function useShellEngagedSource(engaged: boolean | null): void {
  useEffect(() => {
    if (engaged === null) return undefined;
    publishChosenSurfaces(engaged);
    return engaged ? () => publishChosenSurfaces(false) : undefined;
  }, [engaged]);
}
