/**
 * Each module worker's output files, named by the build (`__PETIT_WORKER_FILES__`, see
 * `scripts/warm-build.mts`) under the entry its pipeline names.
 */
interface WorkerFiles { chunks: string[]; assets: string[] }

/** Each module worker's output files, base-relative; empty outside a web build. */
export function workerFiles(): Readonly<Record<string, WorkerFiles>> {
  const encoded = typeof __PETIT_WORKER_FILES__ === 'string' ? __PETIT_WORKER_FILES__ : '';
  if (!encoded) return {};
  try { return JSON.parse(atob(encoded)) as Record<string, WorkerFiles>; } catch { return {}; }
}

export const siteUrl = (file: string): string => `${import.meta.env.BASE_URL}${file}`;
