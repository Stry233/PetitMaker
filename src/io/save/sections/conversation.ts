/**
 * The assistant's conversation of a map, as a map file carries it: the session as the assistant
 * stores it beside the map, a record that states its own version. The save format neither words nor
 * reads it: the assistant hands it over as the file is written and is its one reader as a file is
 * opened (`io/import/file.ts:ImportFileDeps.bringConversation`), so a record this build's assistant
 * cannot read is left out of the import and reported as a section that was not restored.
 *
 * The file holds it packed, the gzip of its JSON text in base64, since a conversation is many times
 * the map and mostly repeats itself. The field says how it is held: a reader takes a packed field
 * by its `packed` and any other value as the record itself, which is how the first files that
 * carried a conversation held it.
 */
import { gzipSync } from 'fflate';
import { base64ToBytes, bytesToBase64 } from '../../../core/base/bytes';
import { isRecord } from '../../../core/base/guards';
import { decompress } from '../../share/codec/compression-fallback';

/** The stored session as a JSON value. */
export type CarriedConversation = Readonly<Record<string, unknown>>;

/** A conversation as a file holds it packed. */
interface PackedConversation { packed: 'gzip'; data: string }

/** The most bytes a conversation may be as JSON text, in a file that is written and in one that is
 *  read: what a packed field is allowed to unpack to, so a small file cannot unpack without end.
 *  A conversation of this size was measured to open in a phone's browsers with room to spare (one
 *  of two and a half times the size opened there too); it is some 1,800 jobs of the usual size. */
export const MAX_CONVERSATION_BYTES = 64 * 1024 * 1024;

const enc = new TextEncoder();

/** What was read of a record, kept by the record itself: its size as text and, once it was packed,
 *  its packed form. The assistant hands the same record over until its session moves, so a window
 *  that measures it and a file that writes it neither word nor pack it twice. */
const read = new WeakMap<object, { bytes: number; packed?: PackedConversation }>();

function measured(record: CarriedConversation): { bytes: number; packed?: PackedConversation } {
  let known = read.get(record);
  if (!known) {
    known = { bytes: enc.encode(JSON.stringify(record)).length };
    read.set(record, known);
  }
  return known;
}

/** Whether `record` is within the size a conversation may have in a file. */
export function conversationFitsFile(record: CarriedConversation): boolean {
  return measured(record).bytes <= MAX_CONVERSATION_BYTES;
}

/** `record` as a file holds it. */
export function packConversation(record: CarriedConversation): PackedConversation {
  const known = measured(record);
  // Level 3 packs a megabyte in a few milliseconds and within a few percent of the default level.
  known.packed ??= { packed: 'gzip', data: bytesToBase64(gzipSync(enc.encode(JSON.stringify(record)), { level: 3 })) };
  return known.packed;
}

/** What a file's conversation field holds: the record a packed field unpacks to, or the field
 *  itself where it is not packed. A packed field that is damaged, or that would unpack past
 *  `MAX_CONVERSATION_BYTES`, is returned as it stands, which no reader takes for a record. Never throws. */
export function unpackConversation(field: unknown): unknown {
  if (!isRecord(field) || field.packed !== 'gzip' || typeof field.data !== 'string') return field;
  try {
    return JSON.parse(new TextDecoder().decode(decompress(base64ToBytes(field.data), 'gzip', MAX_CONVERSATION_BYTES))) as unknown;
  } catch {
    return field;
  }
}
