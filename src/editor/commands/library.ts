/**
 * What the commands over the two libraries share, the blueprint library's and the saved planets':
 * how many a listing names, what a failed write says, and the gate a given name passes. A name a
 * caller gives passes the text check a name field runs before it is written.
 */
import type { TextField } from '../../pipelines/moderation/facts';
import { givenNameIssue } from '../review/text-review';
import { type CommandResult, type CommandValue, refuse, NAME_ISSUES } from './types';

export const quoted = (name: string): string => `"${name}"`;

/** The most blueprints or planets a listing names; it says how many it left out. */
export const LIST_CAP = 60;

export const NOT_SAVED = 'The browser could not save the change.';

/**
 * Runs `write` once `name` may be written as the name of something in `field` that shows `known`;
 * refused where it is blank, past `max`, the name already shown or refused by the text check. A name
 * the check has already answered for is written before this returns, as its control writes it.
 */
export function withName(
  name: string, known: string, field: TextField, max: number, write: () => CommandResult | Promise<CommandResult>,
): CommandResult | Promise<CommandResult> {
  if (!name) return refuse('name must not be blank.');
  if (name.length > max) return refuse(`name must be at most ${max} characters.`);
  if (name === known) return refuse(`It is already named ${quoted(name)}.`);
  const check = givenNameIssue(name, known, field);
  return check === null ? write() : check.then((issue) => (issue === null ? write() : refuse(NAME_ISSUES[issue])));
}

export const trimmed = (value: CommandValue | undefined): string => String(value ?? '').trim();
