/**
 * Checks a TapTap package ZIP against TapTap's package rules (`taptap-package-core.mts:checkTapTapZip`):
 * `vite-node scripts/check-taptap-package.mts <zip>`. Prints the report as JSON and exits 1 on any finding.
 */
import { readFileSync } from 'node:fs';
import { checkTapTapZip } from './taptap-package-core.mts';

const path = process.argv[2];
if (!path) throw new Error('Usage: vite-node scripts/check-taptap-package.mts <zip>');
const check = checkTapTapZip(readFileSync(path));
for (const problem of check.problems) console.error(`TapTap package: ${problem}`);
console.log(JSON.stringify({ path, ...check }, null, 2));
if (check.problems.length) process.exit(1);
