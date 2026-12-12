import type { Locale } from '../../core/model/locale';
import type { CostWriting } from '../../state/build-checklist';
import { formatNumber } from '../context';
import { joinList } from '../locale-info';

/** How `locale` writes a cost's figures: its digit grouping, and its list for a run of prices. */
export const costWriting = (locale: Locale): CostWriting => ({
  number: (n) => formatNumber(locale, n),
  join: (prices) => joinList(locale, prices),
});
