/** Standalone bead files store the chart, independent of its source image and any planet. */
import { PLANET_MAX_CELLS } from '../core/model/planet';
import { jsonObject, jsonPref, writeJsonPref } from '../platform/storage/prefs';
import type { BeadDesign, BeadPlan } from '../core/model/bead-design';
import { declaredColorPalette, type ColorEntry } from '../tools/generation/stencil';

export const MAX_BEAD_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_BEAD_PLAN_NAME = 100;

/** Prefix the displayed name, replacing only characters a filename cannot carry. */
export function beadPlanFilename(name: string, extension: 'json' | 'png'): string {
  const stem = name.trim().replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').replace(/[. ]+$/, '') || 'beads';
  return `拼豆-${stem}.${extension}`;
}

export function beadPlanFile(name: string, { width, height, cells }: BeadDesign) {
  return { format: 'petitmaker-beads', version: 1, name, width, height, cells: cells.map((cell) => cell?.catalogId ?? null) };
}

function side(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= PLANET_MAX_CELLS;
}

export function readBeadPlanFile(data: unknown, palette = declaredColorPalette('roads')): Omit<BeadPlan, 'id'> | null {
  const record = jsonObject(data);
  if (!record || record.format !== 'petitmaker-beads' || record.version !== 1) return null;
  const { name, width, height, cells } = record;
  if (typeof name !== 'string' || !name.trim() || name.length > MAX_BEAD_PLAN_NAME || !side(width) || !side(height)) return null;
  if (!Array.isArray(cells) || cells.length !== width * height) return null;
  const materials = new Map(palette.map((entry) => [entry.catalogId, entry]));
  const designCells: (ColorEntry | null)[] = [];
  for (const cell of cells) {
    const material = typeof cell === 'string' ? materials.get(cell) : undefined;
    if (cell !== null && !material) return null;
    designCells.push(material ?? null);
  }
  return { name: name.trim(), design: { width, height, cells: designCells } };
}

export function readBeadPlans(): BeadPlan[] {
  const palette = declaredColorPalette('roads');
  return jsonPref('beadPlans', (data) => {
    if (!Array.isArray(data)) return null;
    const plans = new Map<string, BeadPlan>();
    for (const row of data) {
      const entry = jsonObject(row);
      const plan = readBeadPlanFile(entry, palette);
      if (plan && typeof entry?.id === 'string') plans.set(entry.id, { ...plan, id: entry.id });
    }
    return [...plans.values()];
  }) ?? [];
}

/** Read before changing the cache so a stale shelf cannot overwrite another saved plan. */
export function updateBeadPlans(update: (plans: BeadPlan[]) => BeadPlan[]): BeadPlan[] | null {
  const plans = update(readBeadPlans());
  return writeJsonPref('beadPlans', plans.map(({ id, name, design }) => ({ id, ...beadPlanFile(name, design) }))) ? plans : null;
}
