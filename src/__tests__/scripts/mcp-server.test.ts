import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { createFileSession } from '../../../scripts/mcp/file.mts';
import { createMcpServer, PROTOCOL_VERSIONS, STATELESS_VERSION } from '../../../scripts/mcp/server-core.mts';
import { newFileMap } from '../../agent/exec/file-host';
import { hostTools } from '../../agent/tools';
import type { GridState } from '../../core/model/types';
import { inspectImportFile } from '../../io/import/file';
import { canonicalize } from '../../io/save/canonical';
import { spec } from '../_support/spec';

/** While `full` is set, a save's draft is written in part and then fails as a full disk fails it. While `locked`
 *  names a file, reading it is denied as the system denies a file without read permission, which Windows does not
 *  model with a file's mode. */
const disk = vi.hoisted(() => ({ full: false, locked: '' }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const writeFileSync: typeof fs.writeFileSync = (path, data, options) => {
    if (!disk.full || !String(path).endsWith('.part')) { fs.writeFileSync(path, data, options); return; }
    fs.writeFileSync(path, 'half a map', options);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
  };
  const readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    if (disk.locked && String(args[0]).endsWith(disk.locked)) {
      throw Object.assign(new Error(`EACCES: permission denied, open '${String(args[0])}'`), { code: 'EACCES', syscall: 'open' });
    }
    return (fs.readFileSync as (...read: Parameters<typeof fs.readFileSync>) => unknown)(...args);
  }) as typeof fs.readFileSync;
  return { ...fs, default: fs, writeFileSync, readFileSync };
});

// The local MCP program: the protocol over the tool host, the file mode's rules about files, and one
// round trip with the program started as an agent host starts it.

interface Reply { id?: number | string | null; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } }
type Send = (method: string, params?: Record<string, unknown>) => Promise<Reply>;

const scratch: string[] = [];
function folder(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'petit-mcp-')));
  scratch.push(dir);
  return dir;
}
afterAll(() => { for (const dir of scratch) rmSync(dir, { recursive: true, force: true }); });

/** The lines the server wrote unasked, in every test of this file. */
const notices: string[] = [];

/** The protocol in process over a file session in `dir`, after the handshake unless `raw`. */
async function inProcess(
  dir: string, opts: { inPlace?: boolean; raw?: boolean } = {},
): Promise<{ send: Send; receive(line: string): Promise<string | undefined> }> {
  const session = createFileSession({ dirs: [dir], inPlace: opts.inPlace === true });
  const server = createMcpServer({
    host: session.host, own: session.tools, instructions: session.instructions, handle: session.handle, notify: (line) => { notices.push(line); },
  });
  let id = 0;
  const send: Send = async (method, params) => JSON.parse((await server.receive(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) })))!) as Reply;
  if (!opts.raw) await send('initialize', { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  return { send, receive: (line) => server.receive(line) };
}

const called = async (send: Send, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> => {
  const reply = await send('tools/call', { name, arguments: args });
  if (!reply.result) throw new Error(`protocol error: ${JSON.stringify(reply.error)}`);
  const content = reply.result.content as { type: string; text: string }[];
  return { text: content.map((part) => part.text).join('\n'), isError: reply.result.isError === true };
};

/** The map a file holds, read through the app's import. */
async function imported(path: string): Promise<GridState> {
  const read = await inspectImportFile(new Blob([readFileSync(path)]), 'map.json');
  if (read.status !== 'ready') throw new Error(`the import refused ${path}: ${JSON.stringify(read)}`);
  return read.preview.state;
}

const PAINT = { shape: 'rect', x1: 100, y1: 70, x2: 103, y2: 72, terrain: 'mountain', elevation: 1 };
const PLACE = { catalogId: 'flower-protea', x: 106, y: 71 };
const SESSION_TOOLS = ['session_where', 'session_open_map', 'session_new_map', 'session_save_map'];

describe('the MCP protocol over a tool host', () => {
  it('answers the version asked for where it is one of its own, and its newest for any other', async () => {
    for (const version of PROTOCOL_VERSIONS) {
      const { send } = await inProcess(folder(), { raw: true });
      const reply = await send('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      expect(reply.result).toMatchObject({ protocolVersion: version, capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'PetitMaker' } });
      expect(typeof reply.result!.instructions).toBe('string');
    }
    const { send } = await inProcess(folder(), { raw: true });
    expect((await send('initialize', { protocolVersion: '1999-01-01', capabilities: {} })).result).toMatchObject({ protocolVersion: PROTOCOL_VERSIONS[0] });
  });

  it('answers a ping at any time, and nothing else before the handshake', async () => {
    const { send } = await inProcess(folder(), { raw: true });
    expect((await send('ping')).result).toEqual({});
    expect((await send('tools/list')).error).toMatchObject({ code: -32600 });
    expect((await send('tools/call', { name: 'paint_terrain', arguments: PAINT })).error).toMatchObject({ code: -32600 });
    expect((await send('tools/list')).error!.message).toContain(PROTOCOL_VERSIONS[0]);
  });

  describe('for a client of the revision without a handshake', () => {
    const META = { 'io.modelcontextprotocol/protocolVersion': STATELESS_VERSION, 'io.modelcontextprotocol/clientCapabilities': {} };
    /** A sender whose every request carries the revision's metadata and nothing before it. */
    async function stateless(): Promise<{
      ask: Send; call(name: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
      send: Send; receive(line: string): Promise<string | undefined>;
    }> {
      const { send, receive } = await inProcess(folder(), { raw: true });
      const ask: Send = (method, params) => send(method, { ...params, _meta: META });
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const { result } = await ask('tools/call', { name, arguments: args });
        return { text: (result!.content as { text: string }[]).map((part) => part.text).join('\n'), isError: result!.isError === true };
      };
      return { ask, call, send, receive };
    }
    const handleIn = (text: string): string => /map-[0-9a-f]{16}/.exec(text)![0];

    spec('ASST-115', 'answers the discovery and each request by itself, and says which versions it speaks to one it does not', async () => {
      const { ask, send } = await stateless();
      const found = (await ask('server/discover')).result!;
      expect(found).toMatchObject({ resultType: 'complete', supportedVersions: [STATELESS_VERSION, ...PROTOCOL_VERSIONS], cacheScope: 'public' });
      expect(found._meta).toMatchObject({ 'io.modelcontextprotocol/serverInfo': { name: expect.any(String) } });
      expect(found.instructions).toContain('"handle"');
      expect((await ask('tools/list')).result, 'no handshake came first').toMatchObject({ resultType: 'complete', ttlMs: 0, cacheScope: 'private' });
      const other = await send('tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2027-01-01' } });
      expect(other.error).toMatchObject({ code: -32022, data: { supported: [STATELESS_VERSION, ...PROTOCOL_VERSIONS], requested: '2027-01-01' } });
      expect((await send('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': STATELESS_VERSION } })).error).toMatchObject({ code: -32602 });
      expect((await send('server/discover')).error, 'a discovery that says no version').toMatchObject({ code: -32602 });
      expect((await ask('ping')).error).toMatchObject({ code: -32601 });
    });

    spec('ASST-115', 'names the map in hand by a handle every map tool takes, and refuses a call that names another', async () => {
      const { ask, call } = await stateless();
      const tools = (await ask('tools/list')).result!.tools as { name: string; inputSchema: { required?: string[]; properties?: Record<string, unknown> } }[];
      for (const tool of tools) {
        expect(tool.inputSchema.required?.includes('handle') === true, tool.name).toBe(!SESSION_TOOLS.includes(tool.name));
      }
      expect(await call('paint_terrain', PAINT), 'a call that names no handle').toMatchObject({ isError: true, text: expect.stringContaining('session_where') });
      const first = handleIn((await call('session_where')).text);
      expect((await call('paint_terrain', { ...PAINT, handle: first })).isError).toBe(false);

      const listed = ((await ask('resources/list')).result!.resources as { uri: string }[]).map((resource) => resource.uri);
      expect(listed).toContain(`petitmaker://map/${first}`);
      expect(listed).not.toContain('petitmaker://map');
      expect(listed).toContain('petitmaker://guide/rules');
      expect((await ask('resources/read', { uri: `petitmaker://map/${first}` })).result).toMatchObject({ resultType: 'complete', contents: [{ uri: `petitmaker://map/${first}` }] });
      expect((await ask('resources/read', { uri: 'petitmaker://map' })).error).toMatchObject({ code: -32602 });

      const second = handleIn((await call('session_new_map', { planet: 'hexia', discard: true })).text);
      expect(second).not.toBe(first);
      expect(await call('paint_terrain', { ...PAINT, handle: first }), 'the map that handle named is no longer in hand').toMatchObject({ isError: true });
      expect((await call('place_object', { ...PLACE, handle: second })).isError).toBe(false);
      expect((await ask('resources/read', { uri: `petitmaker://map/${first}` })).error).toMatchObject({ code: -32602 });
    });

    spec('ASST-115', 'serves a handshake client beside it as before, with no handle in its tools or its readings', async () => {
      const { ask, send } = await stateless();
      await send('initialize', { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      const legacy = (await send('tools/list')).result!;
      expect(legacy.resultType).toBeUndefined();
      expect(JSON.stringify(legacy)).not.toContain('"handle"');
      expect(await called(send, 'paint_terrain', PAINT)).toMatchObject({ isError: false });
      expect((await called(send, 'session_where')).text).not.toMatch(/map-[0-9a-f]{16}/);
      expect(((await send('resources/list')).result!.resources as { uri: string }[]).map((resource) => resource.uri)).toContain('petitmaker://map');
      expect((await ask('tools/list')).result!.resultType, 'the other era is still answered').toBe('complete');
    });

    spec('ASST-115', 'acknowledges a subscription with what it will be told of, and answers it with nothing else', async () => {
      const { receive } = await stateless();
      notices.length = 0;
      const listen = { jsonrpc: '2.0', id: 'listen-1', method: 'subscriptions/listen', params: { _meta: META, notifications: { toolsListChanged: true } } };
      expect(await receive(JSON.stringify(listen)), 'the request is answered by its notices').toBeUndefined();
      // The file mode's lists never change, so it agrees to tell of none.
      expect(notices.map((line) => JSON.parse(line) as unknown)).toEqual([{
        jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged',
        params: { _meta: { 'io.modelcontextprotocol/subscriptionId': 'listen-1' }, notifications: {} },
      }]);
    });
  });

  it('lists the session\'s own tools, then exactly the tools the file host offers, as the registry words them', async () => {
    const { send } = await inProcess(folder());
    const listed = (await send('tools/list')).result!.tools as { name: string; description: string; inputSchema: unknown; annotations?: { readOnlyHint?: boolean } }[];
    const derived = hostTools({});
    expect(listed.map((tool) => tool.name)).toEqual([...SESSION_TOOLS, ...derived.map((tool) => tool.name)]);
    expect(await newFileMap('hexia')!.host.tools()).toEqual(derived);
    for (const tool of derived) {
      const sent = listed.find((entry) => entry.name === tool.name)!;
      expect(sent.description).toBe(tool.description);
      expect(sent.inputSchema).toEqual(JSON.parse(JSON.stringify(tool.parameters)));
      expect(sent.annotations?.readOnlyHint === true).toBe(tool.readOnly);
    }
    // No editing tool can be taken for a session tool, or the other way round.
    expect(derived.some((tool) => tool.name.startsWith('session_'))).toBe(false);
  });

  it('[ASST-104] answers a rule\'s refusal and a refused argument as a tool result in the tool\'s words, and only what the protocol cannot serve as an error', async () => {
    const { send, receive } = await inProcess(folder());
    expect((await called(send, 'place_object', PLACE)).isError).toBe(false);
    const overlap = await called(send, 'place_object', PLACE);
    expect(overlap.isError).toBe(true);
    const direct = newFileMap('hexia')!;
    await direct.host.call('place_object', PLACE);
    expect(overlap.text.replace(/\bseq\w+/g, '#')).toBe((await direct.host.call('place_object', PLACE)).content.replace(/\bseq\w+/g, '#'));
    expect(overlap.text).toContain('V-PLACE-OVERLAP');
    const argument = await called(send, 'paint_terrain', { ...PAINT, elevation: 99 });
    expect(argument.isError).toBe(true);
    expect(argument.text).toContain('Nothing was changed');

    expect((await send('tools/call', { name: 'view_map', arguments: {} })).error).toMatchObject({ code: -32602, message: 'Unknown tool: view_map' });
    expect((await send('tools/call', { name: 'update_plan', arguments: {} })).error).toMatchObject({ code: -32602 });
    expect((await send('tools/call', { name: 'paint_terrain', arguments: [1] as never })).error).toMatchObject({ code: -32602 });
    expect((await send('prompts/list')).error).toMatchObject({ code: -32601 });
    expect((await send('resources/read', { uri: 'file:///etc/hosts' })).error).toMatchObject({ code: -32002 });
    expect(JSON.parse((await receive('{ not json'))!)).toMatchObject({ id: null, error: { code: -32700 } });
    expect(await receive(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).toBeUndefined();
    const batch = JSON.parse((await receive(JSON.stringify([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/cancelled' }, { jsonrpc: '2.0', id: 'b', method: 'ping' }])))!) as Reply[];
    expect(batch).toEqual([{ jsonrpc: '2.0', id: 'a', result: {} }, { jsonrpc: '2.0', id: 'b', result: {} }]);
  });

  it('[ASST-103] lists the readings and gives each as the host does', async () => {
    const { send } = await inProcess(folder());
    const host = newFileMap('hexia')!.host;
    const listed = (await send('resources/list')).result!.resources as { uri: string; mimeType: string }[];
    expect(listed).toEqual((await host.resources()).map(({ state: _state, ...resource }) => resource));
    for (const uri of ['petitmaker://guide/catalog', 'petitmaker://skills/furnishing']) {
      const contents = (await send('resources/read', { uri })).result!.contents as { uri: string; text: string; mimeType: string }[];
      expect(contents).toEqual([{ uri, mimeType: listed.find((resource) => resource.uri === uri)!.mimeType, text: await host.read(uri) }]);
    }
    // The map's reading is the session's own map, with the materials drawn for it.
    const map = (await send('resources/read', { uri: 'petitmaker://map' })).result!.contents as { text: string }[];
    expect(map[0]!.text).toMatch(/^Map 169x140\./);
    expect(map[0]!.text).toContain('Materials drawn for this job');
  });
});

describe('the file mode\'s rules about files', () => {
  it('[ASST-106] never replaces the file a map was opened from, saves beside it, and replaces another file only when told to', async () => {
    const dir = folder();
    const { send } = await inProcess(dir);
    await called(send, 'place_object', PLACE);
    expect((await called(send, 'session_save_map')).isError).toBe(true);
    const first = join(dir, 'town.json');
    expect((await called(send, 'session_save_map', { path: 'town.json' })).text).toBe(`Saved to ${first}.`);
    const original = readFileSync(first, 'utf8');

    expect((await called(send, 'session_open_map', { path: first })).isError).toBe(false);
    await called(send, 'paint_terrain', PAINT);
    // Only a file system blind to capitals holds the opened file under TOWN.json as well.
    const caseBlind = existsSync(join(dir, 'TOWN.json'));
    for (const path of caseBlind ? [first, 'town.json', 'TOWN.json'] : [first, 'town.json']) {
      expect((await called(send, 'session_save_map', { path, overwrite: true })).isError, path).toBe(true);
    }
    expect(readFileSync(first, 'utf8')).toBe(original);
    const beside = join(dir, 'town.edited.json');
    expect((await called(send, 'session_save_map')).text).toBe(`Saved to ${beside}.`);
    expect(readFileSync(first, 'utf8')).toBe(original);
    expect(canonicalize(await imported(beside)).cells).not.toBe(canonicalize(await imported(first)).cells);

    writeFileSync(join(dir, 'other.json'), 'kept');
    expect((await called(send, 'session_save_map', { path: 'other.json' })).isError).toBe(true);
    expect(readFileSync(join(dir, 'other.json'), 'utf8')).toBe('kept');
    expect((await called(send, 'session_save_map', { path: 'other.json', overwrite: true })).isError).toBe(false);
    expect((await called(send, 'session_save_map', { path: 'notes.txt' })).isError).toBe(true);
    expect(existsSync(join(dir, 'notes.txt'))).toBe(false);
  });

  it('[ASST-106] answers what the file system refuses as the tool\'s refusal, and a save that failed part way does not block the next', async () => {
    const dir = folder();
    const { send } = await inProcess(dir);
    await called(send, 'place_object', PLACE);
    const first = join(dir, 'town.json');
    await called(send, 'session_save_map', { path: 'town.json' });
    await called(send, 'session_open_map', { path: first });
    await called(send, 'paint_terrain', PAINT);
    const beside = join(dir, 'town.edited.json');
    expect((await called(send, 'session_save_map')).text).toBe(`Saved to ${beside}.`);

    // The opened file is moved away: the next save still has its place, and nothing is a protocol failure.
    renameSync(first, join(dir, 'moved.json'));
    await called(send, 'paint_terrain', { ...PAINT, x1: 110, x2: 112 });
    expect((await called(send, 'session_save_map')).text).toBe(`Saved to ${beside}.`);

    // A disk that fills while the draft is written: refused in words, no draft left, and the next save lands.
    disk.full = true;
    const failed = await called(send, 'session_save_map').finally(() => { disk.full = false; });
    expect(failed).toMatchObject({ isError: true, text: expect.stringContaining('could not be written (ENOSPC)') as string });
    expect(readdirSync(dir).filter((name) => name.endsWith('.part'))).toEqual([]);
    expect((await called(send, 'session_save_map')).text).toBe(`Saved to ${beside}.`);

    // A file the system will not let be read.
    const locked = join(dir, 'locked.json');
    writeFileSync(locked, '{}');
    disk.locked = 'locked.json';
    const unread = await called(send, 'session_open_map', { path: locked, discard: true }).finally(() => { disk.locked = ''; });
    expect(unread).toMatchObject({ isError: true, text: expect.stringContaining('could not be read (EACCES)') as string });

    expect((await called(send, 'session_save_map', { path: 5 })).isError, 'a path that is no text is refused, not passed over').toBe(true);
    expect(() => createFileSession({ dirs: [join(dir, 'no-such-folder')], inPlace: false })).toThrow(/^not a directory: /);
    expect(() => createFileSession({ dirs: [beside], inPlace: false })).toThrow(/^not a directory: /);
  });

  it('[ASST-106] saves an opened map\'s custom tags and the notes that use them as the file held them, and says only where it saved', async () => {
    const dir = folder();
    const blank = newFileMap('hexia')!.save();
    if ('refused' in blank) throw new Error('refused');
    const annotations = {
      visible: true, locked: false,
      customTags: [{ id: 'custom:a', text: 'orchard' }],
      items: [{ kind: 'zone', id: 'n1', cells: [{ x: 40, y: 40 }], color: '#4c9a52', tag: 'custom:a', num: 1 }],
    };
    writeFileSync(join(dir, 'tagged.json'), JSON.stringify({ ...(JSON.parse(blank.text) as Record<string, unknown>), manifest: undefined, annotations }));
    const { send } = await inProcess(dir);
    expect((await called(send, 'session_open_map', { path: 'tagged.json' })).isError).toBe(false);
    await called(send, 'paint_terrain', PAINT);
    expect(await called(send, 'session_save_map')).toEqual({ text: `Saved to ${join(dir, 'tagged.edited.json')}.`, isError: false });
    const again = await imported(join(dir, 'tagged.edited.json'));
    expect(again.annotations).toEqual((await imported(join(dir, 'tagged.json'))).annotations);
    expect(again.annotations?.customTags).toEqual(annotations.customTags);
    expect(again.annotations?.items).toHaveLength(1);
  });

  it('[ASST-106] replaces the opened file when started to allow it', async () => {
    const dir = folder();
    const first = join(dir, 'town.json');
    const before = await inProcess(dir);
    await called(before.send, 'place_object', PLACE);
    await called(before.send, 'session_save_map', { path: first });
    const original = canonicalize(await imported(first));

    const { send } = await inProcess(dir, { inPlace: true });
    await called(send, 'session_open_map', { path: first });
    await called(send, 'paint_terrain', PAINT);
    expect((await called(send, 'session_save_map')).text).toBe(`Saved to ${first}.`);
    const replaced = canonicalize(await imported(first));
    expect(replaced.objects).toEqual(original.objects);
    expect(replaced.cells).not.toBe(original.cells);
  });

  it('[ASST-107] refuses a path outside the directories it was started with, given directly or reached through a link', async () => {
    const dir = folder();
    const outside = folder();
    const secret = join(outside, 'secret.json');
    writeFileSync(secret, '{"format":"x"}');
    mkdirSync(join(dir, 'sub'));
    symlinkSync(outside, join(dir, 'way-out'));
    symlinkSync(secret, join(dir, 'linked.json'));
    const { send } = await inProcess(dir);
    await called(send, 'place_object', PLACE);
    for (const path of [secret, '../secret.json', join(dir, '..', 'x.json'), 'way-out/secret.json', 'linked.json', '/etc/hosts']) {
      const read = await called(send, 'session_open_map', { path, discard: true });
      expect(read.isError, `open ${path}`).toBe(true);
      expect(read.text, `open ${path}`).toContain('outside the directories');
    }
    for (const path of [join(outside, 'new.json'), '../new.json', 'way-out/new.json', 'linked.json', secret]) {
      const write = await called(send, 'session_save_map', { path, overwrite: true });
      expect(write.isError, `save ${path}`).toBe(true);
    }
    expect(readFileSync(secret, 'utf8')).toBe('{"format":"x"}');
    expect(existsSync(join(outside, 'new.json'))).toBe(false);
    expect((await called(send, 'session_save_map', { path: 'sub/in.json' })).isError).toBe(false);
  });

  it('[ASST-105] keeps unsaved edits from being dropped by an open or a new map unless told to, and refuses a file that is no map', async () => {
    const dir = folder();
    const { send } = await inProcess(dir);
    writeFileSync(join(dir, 'broken.json'), '{ "format": ');
    writeFileSync(join(dir, 'notes.txt'), 'not a map');
    expect((await called(send, 'session_open_map', { path: 'broken.json' })).text).toContain('malformed');
    expect((await called(send, 'session_open_map', { path: 'notes.txt' })).isError).toBe(true);
    expect((await called(send, 'session_open_map', { path: 'missing.json' })).isError).toBe(true);
    await called(send, 'place_object', PLACE);
    expect((await called(send, 'session_new_map', { planet: 'hexia' })).isError).toBe(true);
    expect((await called(send, 'session_open_map', { path: 'broken.json' })).text).toContain('not saved');
    expect((await called(send, 'get_objects', { x1: 104, y1: 68, x2: 110, y2: 74 })).text).toContain('flower-protea');
    expect((await called(send, 'session_new_map', { planet: 'no-such-planet', discard: true })).isError).toBe(true);
    expect((await called(send, 'session_new_map', { planet: 'hexia', discard: true })).isError).toBe(false);
    expect((await called(send, 'get_objects', { x1: 104, y1: 68, x2: 110, y2: 74 })).text).not.toContain('flower-protea');
  });
});

describe('the program on the standard streams', () => {
  const dir = folder();
  let child: ChildProcessWithoutNullStreams;
  const lines: string[] = [];
  const waiting = new Map<number, (reply: Reply) => void>();
  let id = 0;
  const send: Send = (method, params) => new Promise((done) => {
    waiting.set(++id, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
  });

  beforeAll(() => {
    // As an agent host starts it: an absolute path to the script, and a working directory that is not the clone.
    const script = fileURLToPath(new URL('../../../scripts/mcp/server.mts', import.meta.url));
    child = spawn(process.execPath, [script, '--dir', dir], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    // Its logs are read so that a full pipe never holds it.
    child.stderr.resume();
    createInterface({ input: child.stdout }).on('line', (line) => {
      lines.push(line);
      try { const reply = JSON.parse(line) as Reply; waiting.get(reply.id as number)?.(reply); } catch { /* the test reads `lines` */ }
    });
  });
  afterAll(() => { child.kill(); });

  it('[ASST-102] builds, is refused by a rule, runs a script and saves files the app\'s import opens', async () => {
    const init = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18' });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const listed = (await send('tools/list')).result!.tools as { name: string }[];
    expect(listed.map((tool) => tool.name)).toEqual([...SESSION_TOOLS, ...hostTools({}).map((tool) => tool.name)]);

    // A paint and a placement land, and a second placement on the same cells is refused in the rule's words.
    const direct = newFileMap('hexia')!;
    for (const [name, args] of [['paint_terrain', PAINT], ['place_object', PLACE]] as const) {
      const over = await called(send, name, args);
      const here = await direct.host.call(name, args);
      expect(over.isError, name).toBe(false);
      // The program's ids are its own session's; the words around them are the same.
      if (name === 'paint_terrain') expect(over.text).toBe(here.content);
    }
    expect((await called(send, 'place_object', PLACE)).text).toContain('V-PLACE-OVERLAP');
    expect((await called(send, 'session_save_map', { path: '/etc/petit-outside.json' })).text).toContain('outside the directories');

    // Saved, the file opens through the app's import to the map the same calls make in process.
    expect((await called(send, 'session_save_map', { path: 'place.json' })).text).toBe(`Saved to ${join(dir, 'place.json')}.`);
    const here = direct.save();
    if ('refused' in here) throw new Error('refused');
    writeFileSync(join(dir, 'in-process.json'), here.text);
    expect(canonicalize(await imported(join(dir, 'place.json')))).toEqual(canonicalize(await imported(join(dir, 'in-process.json'))));

    // A script runs in the program's own engine and builds with the materials drawn for the session; saved and opened
    // again by the program, the map reads as it did.
    const script = { code: 'const r = R(105, 73, 122, 84);\ncourt(r.right(11), { open: [\'west\'] });\nprint(look(r).text);' };
    const ran = await called(send, 'run_script', script);
    expect(ran.isError).toBe(false);
    expect(ran.text).toContain('Objects:');
    const AREA = { x1: 98, y1: 68, x2: 124, y2: 86 };
    const before = [await called(send, 'inspect_region', AREA), await called(send, 'get_objects', AREA)].map((read) => read.text);
    expect((await called(send, 'session_save_map', { path: 'court.json' })).isError).toBe(false);
    expect((await imported(join(dir, 'court.json'))).objects.size).toBeGreaterThan((await imported(join(dir, 'place.json'))).objects.size + 10);
    expect((await called(send, 'session_open_map', { path: 'court.json' })).isError).toBe(false);
    const after = [await called(send, 'inspect_region', AREA), await called(send, 'get_objects', AREA)].map((read) => read.text);
    // An opened file's objects take new ids, which get_objects names.
    const places = (text: string): string => text.replace(/^\S+: /gm, '');
    expect(after[0]).toBe(before[0]);
    expect(places(after[1]!)).toBe(places(before[1]!));

    // Closing its input is the shutdown signal; standard output held protocol messages alone.
    const exit = new Promise<number | null>((done) => { child.on('exit', done); });
    child.stdin.end();
    expect(await exit).toBe(0);
    expect(lines.length).toBeGreaterThan(8);
    for (const line of lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' });
  });
});
