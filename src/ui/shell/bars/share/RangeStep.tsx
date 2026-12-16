/**
 * Save and share's range step: the region bar with the rectangle tool only, grown to whole load
 * regions, standing in the bar's place while the range is framed. Its line names the regions framed;
 * Done takes them back to the window and Cancel is Escape, which returns with the range it had.
 */
import { useT } from '../../../../i18n/context';
import { framedRegions } from '../../../../editor/export/share-range';
import { backOut } from '../../../../editor/back/back-out';
import { useEditorStore } from '../../../../state/store';
import { regionOf } from '../../../../state/editing/region';
import { useMapDerived } from '../../../session/readings/use-map-derived';
import { useRunCommand } from '../../use-shell-commands';
import { ScopeScreen } from '../region/ScopeScreen';

export function RangeStep() {
  const t = useT();
  const run = useRunCommand();
  const region = useEditorStore((s) => regionOf(s, 'share'));
  const template = useEditorStore((s) => s.gridState?.template);
  const note = useMapDerived(() => {
    const framed = template ? framedRegions(region, template) : null;
    return framed ? t('export.range_note', framed) : t('export.range_draw');
  }, [region, template, t]);
  return <ScopeScreen note={note} help={{ page: 'share', anchor: 'share-terrain' }} onDone={() => run('share.range_done')} onCancel={() => { backOut(); }} />;
}
