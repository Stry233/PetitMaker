/**
 * The tool layer's dependencies over the live editor, built per job so a job edits the map that was
 * live when it started, and pictures that map, never what the views show in its place. Every optional member is a tool capability that compiles away silently when
 * dropped, so `tool-deps.test.ts` pins the set. Plan storage stays unwired: the loop keeps the plan
 * as log events.
 */
import { shownDesignNotes } from '../../state/text-check/text-verdicts';
import { localizedName } from '../../i18n/context';
import { getCatalogItem } from '../../state/catalog/catalog';
import { singleSelection } from '../../state/selection/selection';
import { useEditorStore } from '../../state/store';
import { shownMap } from '../../state/map/map-stand-in';
import { regionOf } from '../../state/editing/region';
import { host } from '../../editor/host/host';
import { listCommands, runCommand } from '../../editor/commands/run';
import { editAnnotationsOn } from '../../editor/editing/annotation-edit';
import { useAgentConnection } from '../connection/connection-store';
import { callApproved } from '../core/loop/input/gates';
import { jobUndoFloor } from '../core/loop/job/job-reads';
import { layerOrdered, liveAnnotationsLayer, ownAnnotations } from './annotations-layer';
import { terrainRectUnder } from '../tools/cells';
import type { AgentToolDeps } from '../tools/deps';
import type { SessionPort } from './session-port';
import { takeGroundSnapshot, takeMapRegionSnapshot, takeMapSnapshot } from './snapshot';

/** The provider an edit's record names where a caller outside the app made it, through the local connection. */
const OUTSIDE_AUTHOR = 'outside';

export function makeToolDeps(opts: {
  vision: boolean; session: SessionPort;
  /** A caller outside the app, named as the author of the job's edits in place of the armed connection's model. */
  outside?: string;
}): AgentToolDeps {
  const { session } = opts;
  const live = useEditorStore.getState();
  const { gridState, commandExecutor } = live;
  // The region painted for the assistant now, which a new order takes; a launch works in the
  // region its job's order records (`runner.ts:launch`).
  const region = regionOf(live, 'agent');
  // The author of every edit this job makes, read once at launch, so the pair is the connection the
  // requests go out on even if the user changes the model mid-run.
  const armed = useAgentConnection.getState();
  const provider = opts.outside === undefined ? armed.provider : OUTSIDE_AUTHOR;
  const authorModel = opts.outside ?? armed.model[armed.provider] ?? '';
  if (!gridState || !commandExecutor) {
    // The shell only ever stands over a live map; a half-built dependency set would fail mid-job.
    throw new Error('the assistant has no map to work on');
  }
  const deps: AgentToolDeps = {
    catalogName: (id) => {
      const item = getCatalogItem(id);
      return item ? localizedName(item.name, useEditorStore.getState().locale) : undefined;
    },
    interfaceLanguage: () => useEditorStore.getState().locale,
    designNotes: () => shownDesignNotes(gridState),
    getState: () => gridState,
    getExecutor: () => commandExecutor,
    editAnnotations: (edit) => editAnnotationsOn(gridState, edit),
    getRegion: () => region,
    // The tool surface describes one clicked block ("this/it"); it has no vocabulary for a group, so
    // a plural selection reads as none rather than as an arbitrary member.
    getSelectedBlock: () => singleSelection(useEditorStore.getState().selection),
    // The running job's own floor, read live: the checkpoint is appended when its first write runs.
    undoFloor: () => jobUndoFloor(session.log()),
    // Fresh per launch, so a resumed job redoes nothing undone before it resumed.
    takenBack: new Map(),
    // Its cells flash only while the job's map is the one shown.
    onFlash: (sets) => { if (shownMap(useEditorStore.getState()) === gridState) host.feedback.flash(sets); },
    onMapLeft: (listener) => {
      const left = (st: { gridState: unknown; commandExecutor: unknown }) => st.gridState !== gridState || st.commandExecutor !== commandExecutor;
      if (left(useEditorStore.getState())) { listener(); return () => {}; }
      const off = useEditorStore.subscribe((st) => { if (left(st)) { off(); listener(); } });
      return off;
    },
    // The approval is a fact about this call, read off the log's own gate pair. An edit run under an
    // approval of the rest of its job still reads as an AI write: no press was about this edit
    // (`core/loop/input/gates.ts:callApproved`).
    getProvenanceSource: (toolCallId) => ({
      provider,
      model: authorModel,
      ...(toolCallId !== undefined ? { toolCallId } : {}),
      userApproved: toolCallId !== undefined && callApproved(session.log(), toolCallId),
    }),
    // A command that carries a file beside the call is a caller outside the app's alone: only its connection carries
    // the file, and a job of the app's own model would put the file's text in its record.
    listAppActions: () => listCommands().filter((command) => opts.outside !== undefined || command.handsFile === undefined),
    runAppAction: (id, args) => runCommand(id, args),
  };
  const layer = liveAnnotationsLayer();
  if (layer) {
    deps.runAppAction = async (id, args) => {
      const outcome = await runCommand(id, args);
      if (outcome.ok) layerOrdered(session.log(), layer, id);
      return outcome;
    };
    deps.annotationsLayer = layer;
    deps.ownAnnotations = ownAnnotations(() => session.log(), layer);
  }
  // Wired only where the armed model can read an image; without them `view_map` degrades to the
  // token grid rather than sending a picture to a model that will refuse it. The region member is
  // the look-closer half of the same capability.
  if (opts.vision) {
    deps.snapshot = (opts) => takeMapSnapshot(gridState, opts?.notes ?? false);
    deps.snapshotRegion = (rect, opts) => takeMapRegionSnapshot(gridState, rect, opts?.notes ?? false);
    deps.snapshotGround = (rect) => takeGroundSnapshot(gridState, rect);
  } else {
    // The same pictures, drawn for the job's record alone: the model reads the look as text.
    deps.scene = async ({ rect, layer }) => {
      if (layer === 'ground') return (await takeGroundSnapshot(gridState, rect && terrainRectUnder(rect))).url;
      return rect ? takeMapRegionSnapshot(gridState, rect, layer === 'plan') : takeMapSnapshot(gridState, layer === 'plan');
    };
  }
  return deps;
}
