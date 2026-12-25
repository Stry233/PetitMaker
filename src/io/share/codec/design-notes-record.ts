/** The design notes record of a payload frame: each job's order and closing words as UTF-8 text, the
 *  two parted by a unit separator and jobs by a record separator, newest first. The notes' clamp
 *  leaves no control character in a text, so neither separator stands inside one. */
import { clampDesignNotes, type DesignNotes } from '../../../core/model/design-notes';

const ORDER_END = '\u001f';
const JOB_END = '\u001e';

/** `notes` as the record a frame carries; empty without notes. */
export function designNotesRecord(notes: DesignNotes | undefined): Uint8Array {
  const kept = clampDesignNotes(notes);
  if (!kept) return new Uint8Array(0);
  return new TextEncoder().encode(kept.jobs.map((job) => `${job.order}${ORDER_END}${job.summary}`).join(JOB_END));
}

/** The notes a record holds, bounded as any untrusted notes are; undefined where it holds none. */
export function readDesignNotesRecord(record: Uint8Array): DesignNotes | undefined {
  if (record.length === 0) return undefined;
  const jobs = new TextDecoder().decode(record).split(JOB_END).map((job) => {
    const at = job.indexOf(ORDER_END);
    return at < 0 ? { order: job, summary: '' } : { order: job.slice(0, at), summary: job.slice(at + 1) };
  });
  return clampDesignNotes({ jobs });
}
