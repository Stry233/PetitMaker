/**
 * The assistant changes the map's history in one place. Every undo, redo and take-back of its own goes through the
 * helpers of `stroke.ts`, which judge each step by its author and never by a depth, and it opens no stroke that stays
 * open while time passes: its strokes are the two runners' synchronous transactions. Every tool runs behind one door,
 * and text the harness did not word (what a script threw, a custom tag, a label a call chose) reaches a result or a
 * question through one.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { walkFiles } from '../../_support/source-graph';

const ROOT = resolve(__dirname, '../../../..');
const OWNER = 'src/agent/tools/stroke.ts';
/** The executor's steps that move or rewrite the history, and the doors that open a stroke over time. */
const HISTORY = /\.(undo|redo|undoEdit|redoEdit|discardEdit|revertTopAsStep|returnTo|restoreHistory)\(/g;
const OPEN = /\.(beginStroke|transactionAsync)\(/g;
/** The one place a tool's `run` is called, and the call. */
const DOOR = 'src/agent/tools/registry.ts';
const TOOL_RUN = /\b(?:spec|tool)\??\.run\(/g;
/** Where a script's result is written, and the texts a script chose that it may repeat. */
const RESULT = 'src/agent/tools/script/run.ts';
/** Where a custom tag's text is read, and where a question is worded. */
const SURVEY = 'src/agent/tools/reading/annotation-survey.ts';
const QUESTION = 'src/agent/tools/describe.ts';
const THROWN = /thrown\.message|thrown\.name|compiled\.error|err\.message|String\((?:thrown|err)\)/;

const sources = (): { path: string; text: string }[] => walkFiles(join(ROOT, 'src/agent'), { accept: /\.(?:[cm]?[jt]sx?)$/ })
  .map((file) => ({ path: relative(ROOT, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }));

describe('the assistant and the map\'s history', () => {
  it('moves the history only through the take-back helpers', () => {
    const hits: string[] = [];
    for (const { path, text } of sources()) {
      if (path === OWNER) continue;
      for (const m of text.matchAll(HISTORY)) hits.push(`${path}: ${m[1]}`);
    }
    expect(hits).toEqual([]);
  });

  it('opens no stroke that stays open while it waits', () => {
    const hits: string[] = [];
    for (const { path, text } of sources()) for (const m of text.matchAll(OPEN)) hits.push(`${path}: ${m[1]}`);
    expect(hits).toEqual([]);
  });

  it('runs a tool only behind the one door, which asks what the call can reach', () => {
    const hits: string[] = [];
    for (const { path, text } of sources()) {
      if (path === DOOR) continue;
      for (const m of text.matchAll(TOOL_RUN)) hits.push(`${path}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
    const door = sources().find(({ path }) => path === DOOR)!.text;
    expect([...door.matchAll(TOOL_RUN)].length).toBe(1);
    expect(door).toMatch(/reachesMap\(spec, scoped, args\.input\)/);
  });

  it('sets a script\'s thrown text into a result only through the text door', () => {
    const lines = sources().find(({ path }) => path === RESULT)!.text.split('\n');
    const raw = lines.filter((line) => THROWN.test(line) && /`|content:/.test(line) && !line.includes('quotedText('));
    expect(raw).toEqual([]);
  });

  it('reads a custom tag\'s text in one file, and words it only in quotes', () => {
    const readers = sources().filter(({ text }) => /customTagOf\(/.test(text)).map(({ path }) => path);
    expect(readers).toEqual([SURVEY]);
    const lines = sources().filter(({ path }) => path !== SURVEY).flatMap(({ text }) => text.split('\n'));
    // Elsewhere a tag's text is listed through `tagWords`, and the bare text `noteTag` gives goes only into JSON.
    expect(lines.filter((line) => /customTags\b.*\.text\b/.test(line) && !line.includes('tagWords('))).toEqual([]);
    expect(lines.filter((line) => /\bnoteTag\(/.test(line) && !/JSON\.stringify|^import /.test(line))).toEqual([]);
  });

  it('sets text a call chose into a question only through the text door', () => {
    const lines = sources().find(({ path }) => path === QUESTION)!.text.split('\n');
    expect(lines.filter((line) => /String\((?:i|s|value)\b[^)]*\)\.slice|String\(s\.label|\.label \?\? ''\)/.test(line))).toEqual([]);
    expect(lines.filter((line) => /quotedText\(/.test(line))).not.toEqual([]);
  });
});
