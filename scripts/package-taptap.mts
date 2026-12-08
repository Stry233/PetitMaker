/**
 * Packages the TapTap build (`PETIT_WEB_HOST=taptap vite build`, in `dist-taptap/`) as
 * `artifacts/taptap/petitmaker-taptap-<version>.zip`, then checks the written file against TapTap's
 * package rules (`taptap-package-core.mts:checkTapTapZip`) and fails on any finding. The check's report,
 * the archive's path and version included, is written beside it as `latest.json`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STAMP_PATH, resolveBuildInfo, resolveVersion } from './build-info-core.mts';
import { collectLiteFiles } from './lite-package-core.mts';
import { checkTapTapZip, createTapTapArchive, taptapArchiveName } from './taptap-package-core.mts';
import { webHostBuildFolder } from './web-host-build.mts';

const OUTPUT = 'artifacts/taptap';

const { info } = resolveBuildInfo({ readStamp: () => readFileSync(STAMP_PATH, 'utf8') });
const version = resolveVersion({
  pkgVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
  buildNumber: info.buildNumber, release: info.release, lastRelease: info.lastRelease,
});
const path = join(OUTPUT, taptapArchiveName(version));
mkdirSync(OUTPUT, { recursive: true });
writeFileSync(path, createTapTapArchive(collectLiteFiles(webHostBuildFolder('taptap'))));
const check = checkTapTapZip(readFileSync(path));
for (const problem of check.problems) console.error(`TapTap package: ${problem}`);
console.log(`PetitMaker for TapTap ${version}: ${check.files} files, ${check.bytes} bytes (${(check.bytes / 1048576).toFixed(1)} MiB), sha256 ${check.sha256} -> ${path}`);
writeFileSync(join(OUTPUT, 'latest.json'), `${JSON.stringify({ path, version, ...check }, null, 2)}\n`);
if (check.problems.length) process.exit(1);
