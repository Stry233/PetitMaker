/**
 * The assistant's conversation of the open map, as the save file's export and import reach it. The
 * editor ranks below the assistant, so it declares what it asks and the assistant takes the seat as
 * the page starts (`agent/boot.ts:seatMapConversation`); an edition without the assistant seats
 * none, and no file is written with a conversation or read for one there.
 */
import type { CarriedConversation } from '../../io/save/sections/conversation';

/** What reading a file's conversation found: the jobs it holds, whatever its size, or that it is
 *  not a record this build reads. */
export type CarriedReading = { jobs: number } | { refused: 'unreadable' };

/** What the text check said of a conversation's words: it passed them, refused some, or could not
 *  read them to their end. Only words it passed leave in a file or come in from one. */
export type CarriedCheck = 'allowed' | 'refused' | 'unchecked';

/** Whether a file may carry the open map's conversation, or why not: it is past the size a file's
 *  conversation may have (`too-long`), the text check refuses words in it (`words`), the check could
 *  not finish (`unchecked`), or the conversation cannot be written as a file carries one (`unwritable`). */
export type CarriedFit = 'fits' | 'too-long' | 'words' | 'unchecked' | 'unwritable';

export interface MapConversation {
  /** Whether a job of the assistant was given on the open map. */
  holds(): boolean;
  /** Whether the session lists jobs of which it is unknown whether they were given on the open map,
   *  stored by a version that kept no word of it: no file carries those. */
  unplaced(): boolean;
  /** The jobs given on the open map as a file carries them, or null where none was or they cannot
   *  be written so; the same record until the session moves. Never throws. */
  current(): CarriedConversation | null;
  /** Whether a file may carry `current()`. Asked again while the session stands as it did, it
   *  answers what it answered, a check that could not finish apart, which is run again; one asked as
   *  the session has moved replaces the check still running for what it was, which then answers
   *  what the newer one answers. */
  fits(): Promise<CarriedFit>;
  /** The newest record `fits` passed of the open map's conversation, though a job has added to it
   *  since; null where none passed or the conversation is another one (another session, another
   *  map, or the same session with jobs erased from it; a job taken back adds to the same one).
   *  A file writes this record and no other, so it holds no word the check did not read. */
  passed(): CarriedConversation | null;
  /** Lets go of what was read for a window that has closed: the record, the one that passed and
   *  the check still running. A check begun before it, a replaced one included, answers that it
   *  did not finish and reads nothing again. */
  release(): void;
  /** What a file's `carried` holds. Never throws, whatever the file holds. */
  read(carried: unknown): CarriedReading;
  /** What the text check says of the words of `carried`. */
  check(carried: unknown): Promise<CarriedCheck>;
  /** Makes `carried` the conversation of the map just installed, at once or, where a job is still
   *  leaving the map that was open, once it has left; false where it cannot be read. */
  bring(carried: unknown): boolean;
}

let seated: MapConversation | null = null;

/** Seats the assistant's `conversation`; returns the release. */
export function seatMapConversation(conversation: MapConversation): () => void {
  seated = conversation;
  return () => { if (seated === conversation) seated = null; };
}

/** The assistant's seat, or null in an edition or on a page without it. */
export function mapConversation(): MapConversation | null {
  return seated;
}
