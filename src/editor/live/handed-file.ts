/**
 * The text of a file that crosses between the page and a caller outside it beside a command, never through the
 * command's arguments or result, so a job's record keeps the command's words and not a file of megabytes. The caller
 * hands a file in before it runs a command that reads one and takes the file a command handed out once it returns;
 * each slot holds one file and is emptied as it is read. Calls from outside run one at a time, so one slot each way
 * is enough.
 */

let handedIn: string | null = null;
let handedOut: string | null = null;

/** Hands `text` in for the next command that reads a file; null empties the slot. */
export function handFileIn(text: string | null): void {
  handedIn = text;
}

/** The file handed in, which the slot no longer holds; null where none was. */
export function takeFileIn(): string | null {
  const text = handedIn;
  handedIn = null;
  return text;
}

/** Hands `text` out to the caller of the command that wrote it. */
export function handFileOut(text: string): void {
  handedOut = text;
}

/** The file a command handed out, which the slot no longer holds; null where none was. */
export function takeFileOut(): string | null {
  const text = handedOut;
  handedOut = null;
  return text;
}
