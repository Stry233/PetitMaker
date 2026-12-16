import { useEffect, useMemo, useState } from 'react';
import { IDLE_MS } from '../../../agent/panel';
import { endpointUrlProblem } from '../../../platform/remote/endpoint-url';

/**
 * The custom-endpoint field's text: it follows the stored address until the user types, and returns
 * to following once `settle` reports the edit filed or abandoned. A typed address that cannot be
 * used is refused in place once typing rests, as the settings' own check refuses it.
 */
export function useEndpointDraft(stored: string): {
  value: string;
  bad: boolean;
  edit(next: string): void;
  refuse(): void;
  settle(): void;
} {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const value = draft ?? stored;
  useEffect(() => {
    if (draft === null || bad || draft.trim() === '' || endpointUrlProblem(draft) === null) return;
    const timer = setTimeout(() => setBad(true), IDLE_MS);
    return () => clearTimeout(timer);
  }, [draft, bad]);
  return useMemo(() => ({
    value,
    bad,
    edit: (next: string) => { setDraft(next); setBad(false); },
    refuse: () => setBad(true),
    settle: () => { setDraft(null); setBad(false); },
  }), [value, bad]);
}
