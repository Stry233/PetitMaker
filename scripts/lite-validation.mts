import { posix } from 'node:path';
import { Script } from 'node:vm';
import ts from 'typescript';
import { JSDOM } from 'jsdom';
import { DEFAULT_LITE_HOST, LITE_HOSTS, type LiteHostId } from '../src/platform/build/lite-hosts.ts';
import { BOOT_GROUND, readBootFileList, readBootSetup } from '../src/platform/build/boot-ground.ts';

const MIB = 1024 * 1024;

/** What a host's platform accepts in an uploaded package, beyond the content rules every Lite package keeps. */
export interface LitePackageRules {
  /** Most files the ZIP may hold; null where the platform states no count. */
  maxFiles: number | null;
  /** Largest ZIP the platform accepts, in bytes. */
  maxZipBytes: number;
  /** Largest entry `index.html` the platform accepts, uncompressed bytes; null where it states none. */
  maxEntryBytes: number | null;
  /** Largest script the platform accepts, uncompressed bytes; null where it states none. */
  maxScriptBytes: number | null;
  /** Whether `REMOTE_FOLDER` may hold only pictures. */
  picturesOnlyRemoteFolder: boolean;
  /** Whether the entry page may draw the boot ground, whose loader fetches the script in parts
   *  (`src/lite/boot.js`); elsewhere the page loads its one script itself. A ground carries the map,
   *  and the bar's label in every language the package carries. */
  bootGround: boolean;
  /** Whether the package may carry font files; elsewhere its text is set in the device's faces. */
  fontFiles: boolean;
  /** The platform's own size audit: past these it warns but accepts. */
  advisories: { fileTextBytes: number; totalTextBytes: number; zipBytes: number } | null;
  /** The folder below the site root the platform serves the package from; empty at the root. */
  servedFrom: string;
}

export const LITE_PACKAGE_RULES: Readonly<Record<LiteHostId, LitePackageRules>> = {
  // The 200-file count and the 15 MiB script limit come from upload refusals, not the documentation.
  xhs: { maxFiles: 200, maxZipBytes: 10 * MIB, maxEntryBytes: null, maxScriptBytes: 15 * MIB, picturesOnlyRemoteFolder: true, bootGround: false, fontFiles: false, advisories: { fileTextBytes: 2 * MIB, totalTextBytes: 5 * MIB, zipBytes: 2 * MIB }, servedFrom: '' },
  // "50MB" read as decimal megabytes, the stricter reading; the entry limit is the one the Toy doctor applies.
  bilibili: { maxFiles: null, maxZipBytes: 50 * 1000 * 1000, maxEntryBytes: MIB, maxScriptBytes: null, picturesOnlyRemoteFolder: false, bootGround: true, fontFiles: true, advisories: null, servedFrom: 'toy/petitmaker' },
};

/** A byte limit as its rule states it. */
export const byteLimit = (bytes: number): string => (bytes % MIB === 0 ? `${bytes / MIB} MiB` : `${bytes / 1e6} MB`);
/** The folder the Xiaohongshu container may serve from afar (its static resource optimisation, client 9.53.3 and
 *  later); the entry page, scripts and stylesheets stay outside it, and what lands there may fail to load offline. */
export const REMOTE_FOLDER = 'assets/';
/** What may go in `REMOTE_FOLDER`. */
export const REMOTE_FILE = /\.(?:png|jpe?g|gif|webp|svg)$/i;
/** Every name the other hosts declare (`LiteHost.names`): each platform forbids naming another, so no
 *  package carries one, in any file or file name. */
export function otherPlatformNames(host: LiteHostId): string[] {
  return (Object.keys(LITE_HOSTS) as LiteHostId[]).filter((other) => other !== host).flatMap((other) => LITE_HOSTS[other].names);
}

/** Every spelling of `name` by letter case. */
const caseSpellings = (name: string): string[] => [...name].reduce<string[]>(
  (spellings, char) => [...new Set([char.toLowerCase(), char.toUpperCase()])].flatMap((cased) => spellings.map((spelling) => spelling + cased)),
  [''],
);
/** The other hosts' names a minifier could coin as a binding's short name, in every case since the check
 *  ignores case: the build reserves them. A coined name gains a character only when its scope's bindings
 *  grow some sixty-fold, and three characters already serve about 220,000. */
export function coinablePlatformNames(host: LiteHostId): string[] {
  return otherPlatformNames(host).filter((name) => /^[A-Za-z_$][\w$]{0,3}$/.test(name)).flatMap(caseSpellings);
}

/** Text as a reader meets it: `\uXXXX` escapes and the text a base64 data URI encodes read as their
 *  characters, and any other long base64 run, a picture's or an index's bytes, dropped, since it spells
 *  nothing and would otherwise spell a short name by chance. */
function readableText(text: string): string {
  return text
    .replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/data:(?:image\/svg\+xml|text\/[\w.+-]+|application\/json)(?:;[\w.+-]+=[\w.+-]+)*;base64,([A-Za-z0-9+/]+=*)/gi,
      (_, data: string) => ` ${Buffer.from(data, 'base64').toString('utf8')} `)
    .replace(/[A-Za-z0-9+/]{100,}=*/g, ' ');
}

const WORD = /[A-Za-z0-9]/;
const UPPER = /[A-Z]/;
const LOWER = /[a-z]/;
/** Whether the Latin letters or digits `before` and `after` the match `found` run it on into a longer word,
 *  as in a file hash or a short identifier; a join where a lower-case letter meets a capital starts or ends
 *  a word, as in a longer identifier. A name in another script counts wherever it stands. */
const runsOn = (before: string, found: string, after: string): boolean => (
  (WORD.test(before) && WORD.test(found[0]!) && !(LOWER.test(before) && UPPER.test(found[0]!)))
  || (WORD.test(after) && WORD.test(found.at(-1)!) && !(LOWER.test(found.at(-1)!) && UPPER.test(after)))
);

/** The first of `names` that `text` carries, whatever its case, with the text around it; null where none. */
export function platformNameIn(text: string, names: readonly string[]): { name: string; context: string } | null {
  const readable = readableText(text);
  for (const name of names) {
    const pattern = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    for (const match of readable.matchAll(pattern)) {
      const at = match.index;
      if (runsOn(readable[at - 1] ?? '', match[0], readable[at + match[0].length] ?? '')) continue;
      return { name, context: readable.slice(Math.max(0, at - 40), at + match[0].length + 40).replace(/\s+/g, ' ') };
    }
  }
  return null;
}

/** Throws where `text`, the packaged file `file` or its name, names another host's platform. */
export function refuseOtherPlatforms(file: string, text: string, host: LiteHostId): void {
  const found = platformNameIn(text, otherPlatformNames(host));
  if (found) throw new Error(`${file} names another platform (${found.name}): ${found.context}`);
}

const FORBIDDEN_CALLS = /^(?:fetch|eval|Function|Worker|SharedWorker|WebSocket|EventSource|XMLHttpRequest|RTCPeerConnection|webkitRTCPeerConnection|Accelerometer|Gyroscope|Magnetometer|AmbientLightSensor|PaymentRequest|Notification)$/;
const FORBIDDEN_MEMBERS = /^(?:requestFullscreen|webkitRequestFullscreen|requestPointerLock|webkitRequestPointerLock|requestMIDIAccess|getDisplayMedia|enumerateDevices|getBattery|sendBeacon)$/;

/** The container's album write, which Xiaohongshu's upload check (JS-MEDIA-001) refuses outside a click or
 *  tap callback; it refused packages whose minified listener named its event in a template literal. */
const ALBUM_WRITE = 'saveImageToPhotosAlbum';

/** Whether `node` sits directly in the body of a function passed to `addEventListener("click", …)`. */
function inClickListener(node: ts.Node): boolean {
  let fn: ts.Node | undefined = node.parent;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  const call = fn?.parent;
  if (!fn || !call || !ts.isCallExpression(call) || !call.arguments.includes(fn as ts.Expression)) return false;
  const [event] = call.arguments;
  return property(call.expression).split('.').pop() === 'addEventListener' && !!event && ts.isStringLiteral(event) && event.text === 'click';
}

function property(node: ts.Expression): string {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return `${property(node.expression)}.${node.name.text}`;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) return `${property(node.expression)}.${node.argumentExpression.text}`;
  return '';
}

/** Throws where `code`, the packaged script `name`, has syntax or a call no Lite package may carry, or a
 *  call `host`'s container turns off. The browser's storage persistence (`LiteHost.storageKeeping`) is read
 *  as a build leaves it: the member `persist` called on whatever the storage manager was read into, beside
 *  the path as its source spells it. */
export function validateLiteScript(name: string, code: string, host: LiteHostId = DEFAULT_LITE_HOST): void {
  const { storageKeeping } = LITE_HOSTS[host];
  new Script(code, { filename: name });
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)
      || ts.isMetaProperty(node) || ts.isBigIntLiteral(node) || ts.isPrivateIdentifier(node)
      || ts.isSpreadAssignment(node) || ts.isClassStaticBlockDeclaration(node) || ts.isPropertyDeclaration(node)
      || ('questionDotToken' in node && node.questionDotToken)
      || (ts.isCatchClause(node) && !node.variableDeclaration)
      || (ts.isForOfStatement(node) && node.awaitModifier)
      || (ts.isBindingElement(node) && node.dotDotDotToken && ts.isObjectBindingPattern(node.parent))
      || (ts.isFunctionLike(node) && 'asteriskToken' in node && node.asteriskToken && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword))
      || (ts.isNumericLiteral(node) && node.getText(file).includes('_'))
      || (ts.isBinaryExpression(node) && [
        ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.QuestionQuestionEqualsToken,
        ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken,
      ].includes(node.operatorToken.kind))) {
      throw new Error(`Unsupported syntax in ${name}: ${ts.SyntaxKind[node.kind]}`);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const path = property(node.expression);
      const key = path.split('.').pop() ?? '';
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || FORBIDDEN_CALLS.test(key) || FORBIDDEN_MEMBERS.test(key)
        || /^(?:window|globalThis|self)\.(?:open|prompt)$/.test(path)
        || /^(?:open|prompt)$/.test(path)
        || (/\.execCommand$/.test(path) && node.arguments?.some(arg => ts.isStringLiteral(arg) && /^(copy|cut|paste)$/.test(arg.text)))
        || (key === 'addEventListener' && node.arguments?.some(arg => ts.isStringLiteral(arg) && /^(devicemotion|deviceorientation)$/.test(arg.text)))
        || (!storageKeeping && key === 'persist' && !ts.isIdentifier(node.expression))) {
        throw new Error(`Unsupported API in ${name}: ${path}`);
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const path = property(node);
      if (/^(?:(?:window|globalThis|self)\.)?(?:WebAssembly|navigator\.(?:geolocation|clipboard|bluetooth|usb|hid|serial|connection|credentials|locks|serviceWorker|xr))\./.test(path)
        || (!storageKeeping && /navigator\.storage\.persist$/.test(path))) throw new Error(`Unsupported API in ${name}: ${path}`);
      if (path.endsWith(`.${ALBUM_WRITE}`) && !inClickListener(node)) throw new Error(`Album write outside a click listener in ${name}: ${path}`);
    }
    if (ts.isRegularExpressionLiteral(node) && (/\\[pP]\{|\(\?</.test(node.text) || /\/[a-z]*[sdv][a-z]*$/i.test(node.text))) throw new Error(`Unsupported regex in ${name}`);
    ts.forEachChild(node, visit);
  };
  visit(file);
}

export function validateLiteResources(entries: Record<string, Uint8Array>, host: LiteHostId = DEFAULT_LITE_HOST): string[] {
  const advisories: string[] = [];
  const { sdkScript, locales } = LITE_HOSTS[host];
  const { bootGround } = LITE_PACKAGE_RULES[host];
  function resource(raw: string, name: string, memoryImage = false): void {
    if (raw.startsWith('#')) return;
    if (memoryImage && /^(?:data:image\/|blob:)/i.test(raw)) return;
    if (/^(?:[a-z][\w+.-]*:|\/|\\)/i.test(raw)) throw new Error(`Missing or non-local resource in ${name}: ${raw.slice(0, 100)}`);
    const pathname = decodeURIComponent(raw.split(/[?#]/)[0]!);
    const path = posix.normalize(posix.join(posix.dirname(name), pathname));
    if (!pathname || !entries[path]) throw new Error(`Missing or non-local resource in ${name}: ${raw}`);
  }
  function css(code: string, name: string): void {
    code = code.replace(/\/\*[\s\S]*?\*\//g, '');
    if (/@import\b/i.test(code)) throw new Error(`Unsupported CSS import in ${name}`);
    for (const match of code.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) resource(match[2]!, name, !/data:font\//i.test(match[2]!));
  }
  for (const [name, bytes] of Object.entries(entries)) {
    if (!/\.(?:html|css|js|json|svg)$/.test(name)) continue;
    const text = new TextDecoder().decode(bytes);
    refuseOtherPlatforms(name, text, host);
    for (const match of text.matchAll(/data:[^,;]+;base64,([A-Za-z0-9+/=]+)/g)) {
      const size = Buffer.from(match[1]!, 'base64').length;
      if (size > MIB) throw new Error(`Oversized base64 in ${name}`);
      if (size > 100 * 1024) advisories.push(`${name} embeds base64 above 100 KiB`);
    }
    if (name.endsWith('.js')) validateLiteScript(name, text, host);
    if (name.endsWith('.css')) css(text, name);
    if (!/\.(html|svg)$/.test(name)) continue;
    const dom = new JSDOM(text, name.endsWith('.svg') ? { contentType: 'image/svg+xml' } : {});
    try {
      const doc = dom.window.document;
      for (const el of doc.querySelectorAll('*')) {
        const tag = el.tagName.toLowerCase();
        if (['base', 'iframe', 'object', 'embed'].includes(tag)) throw new Error(`Unsupported element in ${name}: ${tag}`);
        if (el.hasAttribute('download') || el.getAttribute('target') === '_blank') throw new Error(`Unsupported navigation in ${name}`);
        if ((tag === 'meta' && el.getAttribute('http-equiv')?.toLowerCase() === 'content-security-policy')
          || el.getAttribute('type')?.toLowerCase() === 'module' || el.getAttribute('rel')?.toLowerCase() === 'modulepreload') throw new Error('Lite requires classic scripts and container-owned CSP');
        if (tag === 'script' && (name.endsWith('.svg') || !el.getAttribute('src') || el.textContent?.trim())) throw new Error('Inline scripting is unsupported');
        const sdk = name === 'index.html' && tag === 'script' && sdkScript !== null && el.getAttribute('src') === sdkScript;
        for (const attr of el.attributes) {
          if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) throw new Error('Inline scripting is unsupported');
          if (sdk && attr.name === 'src') continue;
          if (['src', 'href', 'xlink:href', 'poster', 'action'].includes(attr.name)) resource(attr.value, name, (['img', 'image'].includes(tag) || (tag === 'link' && el.getAttribute('rel') === 'icon')));
          if (attr.name === 'srcset') throw new Error(`Unsupported responsive resource list in ${name}`);
          if (attr.name === 'style') css(attr.value, name);
        }
        if (tag === 'style') css(el.textContent ?? '', name);
      }
      if (name === 'index.html') {
        const scripts = [...doc.querySelectorAll('script')].map(script => script.getAttribute('src'));
        if (sdkScript !== null && (scripts[0] !== sdkScript || scripts.filter(src => src === sdkScript).length !== 1)) {
          throw new Error(`The entry page must load the host SDK once, ahead of every other script: ${sdkScript}`);
        }
        const listed = doc.querySelector(`[${BOOT_GROUND.files}]`);
        if (listed) {
          if (!bootGround) throw new Error('The entry page names script files for a loader, which this host\'s page never has: it loads its one script itself');
          const files = readBootFileList(listed.getAttribute(BOOT_GROUND.files) ?? '');
          if (!files || new Set(files.map((file) => file.name)).size !== files.length) throw new Error('The boot ground\'s file list is malformed');
          for (const { name: file, bytes } of files) {
            if (entries[file]?.length !== bytes) throw new Error(`The boot ground counts ${bytes} bytes for ${file}, which the package ${entries[file] ? `holds as ${entries[file].length}` : 'lacks'}`);
          }
          const setup = readBootSetup(listed.getAttribute(BOOT_GROUND.setup) ?? '');
          if (!setup) throw new Error('The boot ground\'s setup is missing or malformed');
          const unworded = locales.filter((locale) => !setup.labels.some((label) => label.locale === locale));
          if (unworded.length) throw new Error(`The boot ground has no label in ${unworded.join(', ')}, which the package carries`);
          if (!listed.querySelector(`[${BOOT_GROUND.label}]`) || !listed.querySelector(`[${BOOT_GROUND.tile}]`)) throw new Error('The boot ground lacks the map or the label its loader fills');
          if (!listed.querySelector(`[${BOOT_GROUND.failure}] [${BOOT_GROUND.reason}]`) || !listed.querySelector(`[${BOOT_GROUND.failure}] button[${BOOT_GROUND.retry}]`)) throw new Error('The boot ground lacks the reason or the action its loader shows once a file has never arrived');
        }
        const viewport = doc.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
        if (!doc.doctype || !doc.documentElement.lang || !doc.querySelector('meta[charset]')
          || !['width=device-width', 'initial-scale=1', 'viewport-fit=cover'].every(value => viewport.includes(value))) throw new Error('Missing Lite entry metadata or viewport');
      }
    } finally { dom.window.close(); }
  }
  return [...new Set(advisories)];
}
