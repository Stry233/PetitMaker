/**
 * The Blueprint mode's shelf: the bar the sixth mode-row tile opens, drawn for the window's shape. On a
 * wide window the strip and the explorer it unfolds into stand on one band in one root, whose pieces
 * travel between the two (`explorer/UnfoldingShelf.tsx`); upright the panel unfolds by its handle
 * (`UprightBlueprintPanel.tsx`).
 */
import type { MotionId } from '../../../design/motion/registry';
import { ScaleProvider } from '../../../design/scale';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { useFrameLayout } from '../../frame-layout';
import { SHELF_SCALE } from '../../units';
import { useBarSurface } from '../upright/bar-panel';
import { ExplorerKept, UnfoldingShelf } from '../explorer/UnfoldingShelf';
import { BlueprintExplorer, explorerViewIn } from './BlueprintExplorer';
import { BlueprintRow } from './BlueprintRow';
import { CarriedCard } from './BlueprintCard';
import { BLUEPRINT_SHELF_ATTR } from './use-blueprint-carry';
import { useFrameZoom } from '../../use-frame-zoom';
import { UprightBlueprintPanel } from './UprightBlueprintPanel';
import { useBlueprintShelf, useShelfChange, type BlueprintShelfModel } from './use-blueprint-shelf';
import { LibraryAsksProvider, useLibraryAsks } from './blueprint-asks';

/** The shelf under its own scale; the shapes read `usePx` for their own measurements, so the scale wraps them. */
export function BlueprintShelf() {
  return (
    <ScaleProvider value={SHELF_SCALE}>
      <BlueprintShelfBody />
    </ScaleProvider>
  );
}

/** One model, drawn as the upright panel or as the wide band; only the shape showing runs its hooks. */
function BlueprintShelfBody() {
  const model = useBlueprintShelf();
  const { asks, node } = useLibraryAsks(model);
  return (
    <LibraryAsksProvider value={asks}>
      {useFrameLayout()?.shape === 'portrait' ? <UprightBlueprintPanel model={model} /> : <WideBlueprintShelf model={model} />}
      <CarriedCopyOf model={model} />
      {node}
    </LibraryAsksProvider>
  );
}

/** The copy of the carried card following the pointer over the shelf, shrinking over a folder or the
 *  delete target. */
function CarriedCopyOf({ model }: { model: BlueprintShelfModel }) {
  const zoom = useFrameZoom();
  const { copy, copyRef, dropFolder, overBin } = model.carry;
  const recordOf = (id: string) => model.records.find((r) => r.id === id);
  const record = copy ? recordOf(copy.of.id) : undefined;
  return copy && record ? (
    <CarriedCard record={record} recordOf={recordOf} lifted={model.lifted} copy={copy.of} at={copy.at} copyRef={copyRef} zoom={zoom}
      dropping={dropFolder !== null || overBin} />
  ) : null;
}

/** How the wide strip unfolds into its library and folds back. */
export const BLUEPRINT_UNFOLD: MotionId = 'blueprint.library.unfold';

/** The wide shelf: the strip and the explorer it unfolds into on one band (`UnfoldingShelf.tsx`). */
function WideBlueprintShelf({ model }: { model: BlueprintShelfModel }) {
  const surface = useBarSurface('dark', { padRoot: false });
  const shelfChange = useShelfChange(model);
  return (
    <UnfoldingShelf surface={surface} unfolded={model.unfolded} change={shelfChange.change} changing={shelfChange.changing}
      unfold={BLUEPRINT_UNFOLD} arrange={{ motion: 'blueprint.library.arrange', view: explorerViewIn }}
      onPull={() => model.unfold(true)} attrs={{ ...helpTargetAttr('blueprint'), [BLUEPRINT_SHELF_ATTR]: '' }}>
      {(height) => (
        <>
          {model.unfolded || model.carry.keepsExplorer || model.warm ? (
            <ExplorerKept hidden={!model.unfolded} holds={model.carry.keepsExplorer}>
              <BlueprintExplorer model={model} surface={surface} height={height} />
            </ExplorerKept>
          ) : null}
          {model.unfolded ? null : <BlueprintRow model={model} surface={surface} />}
        </>
      )}
    </UnfoldingShelf>
  );
}
