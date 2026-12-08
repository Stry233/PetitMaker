/** A file size as copy reads it, in the locale's own unit symbols and decimal mark. */
import type { Locale } from '../core/model/locale';
import { localeTag } from './locale-info';
import { formatNumber } from './context';

type ByteUnit = 'byte' | 'kilobyte' | 'megabyte';

/** The symbol an engine without unit formatting (Lite's oldest Chrome) writes after the number. */
const SYMBOL = { byte: 'B', kilobyte: 'KB', megabyte: 'MB' } as const satisfies Record<ByteUnit, string>;

/** Formatters keyed by locale and unit; a running total formats every frame. */
const formatters = new Map<string, Intl.NumberFormat | null>();

function formatterFor(locale: Locale, unit: ByteUnit): Intl.NumberFormat | null {
  const key = `${locale}|${unit}`;
  let format = formatters.get(key);
  if (format === undefined) {
    try {
      // Bytes take the narrow form: the short one spells the word out, unpluralised, in some locales.
      format = new Intl.NumberFormat(localeTag(locale), {
        style: 'unit', unit, unitDisplay: unit === 'byte' ? 'narrow' : 'short',
        minimumFractionDigits: unit === 'byte' ? 0 : 1, maximumFractionDigits: unit === 'byte' ? 0 : 1,
      });
    } catch {
      format = null;
    }
    formatters.set(key, format);
  }
  return format;
}

/** The narrow byte form with the gap the locale's kilobyte form keeps, which some locales' narrow form drops (598B, 598o). */
function spaced(locale: Locale, format: Intl.NumberFormat, value: number): string {
  const parts = format.formatToParts(value);
  if (parts.some((part) => part.type === 'literal')) return format.format(value);
  const gap = formatterFor(locale, 'kilobyte')?.formatToParts(1).find((part) => part.type === 'literal')?.value ?? '\u00a0';
  return parts.map((part) => (part.type === 'unit' ? gap + part.value : part.value)).join('');
}

/** Bytes under 1 KB, kilobytes under 1 MB, else megabytes, with one decimal above bytes. */
export function formatBytes(locale: Locale, bytes: number): string {
  const [unit, value]: [ByteUnit, number] = bytes < 1024 ? ['byte', bytes]
    : bytes < 1024 * 1024 ? ['kilobyte', bytes / 1024]
      : ['megabyte', bytes / (1024 * 1024)];
  const format = formatterFor(locale, unit);
  if (format) return unit === 'byte' ? spaced(locale, format, value) : format.format(value);
  return `${formatNumber(locale, unit === 'byte' ? value : Math.round(value * 10) / 10)} ${SYMBOL[unit]}`;
}
