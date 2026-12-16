/** What stands of the visit's greetings, as `editor/greetings/sequence.ts` orders them. */
import { useSyncExternalStore } from 'react';
import { greetings, subscribeGreetings, type Greetings } from '../../../editor/greetings/sequence';

export function useGreetings(): Greetings {
  return useSyncExternalStore(subscribeGreetings, greetings);
}
