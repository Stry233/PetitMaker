/*
 * The interface's one set of line icons, drawn in `currentColor`: one 24-unit box and one stroke,
 * so glyphs from different surfaces read as one set. A filled mark shares the box and fills where a
 * line icon strokes. A control needing a mark the set lacks adds it here.
 */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { MASK_CUT, MASK_KEEP } from '../../design/drawing-palette';

/** The set's stroke, and the heavier one of a mark that stands alone on a small disc. */
const STROKE = 2.2;
const BOLD_STROKE = 3.6;

const Glyph = ({ children, size = 22, bold = false }: { children: ReactNode; size?: number; bold?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={bold ? BOLD_STROKE : STROKE} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

/** A filled disc with a lowercase i knocked out of it: the line beside it describes, it does not warn.
 *  The knockout shows the plate through, so the mark reads on a light or a dark plate alike. `size`
 *  takes a CSS length, so a line can size it in `em`. */
export const InfoIcon = ({ size = 22, style }: { size?: number | string; style?: CSSProperties }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true" style={style}>
    <path d="M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20zM12 6.1a1.45 1.45 0 1 0 0 2.9a1.45 1.45 0 1 0 0-2.9zM10.75 11.75a1.25 1.25 0 0 1 2.5 0v4.75a1.25 1.25 0 0 1-2.5 0z" />
  </svg>
);

/** The info disc's twin with an exclamation knocked out of it: something here did not work. */
export const AlertIcon = ({ size = 22, style }: { size?: number | string; style?: CSSProperties }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true" style={style}>
    <path d="M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20zM10.75 7.5a1.25 1.25 0 0 1 2.5 0v5a1.25 1.25 0 0 1-2.5 0zM12 15.45a1.45 1.45 0 1 0 0 2.9a1.45 1.45 0 1 0 0-2.9z" />
  </svg>
);

/** A triangle with an exclamation: read this before going on. */
export const WarningIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M10.3 4.2 2.7 17.5a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" /><path d="M12 9.5v4M12 17h.01" /></Glyph>
);

/** Three slabs stacked in fixed places, as many solid from the bottom as `layers` and the rest faint:
 *  how many layers one terrain stroke builds or takes, out of the most it can. */
export const LayersIcon = ({ layers, size }: { layers: number; size?: number }) => (
  <Glyph size={size}>{[17, 11.6, 6.2].map((y, i) => (
    <rect key={y} x="3.3" y={y} width="17.4" height="4.2" rx="2.1" fill="currentColor" stroke="none" opacity={i < layers ? 1 : 0.2} />
  ))}</Glyph>
);

/** The ground, with tiles under it for flooring and a tree on it for everything. */
export const ContentIcon = ({ view, size }: { view: 'all' | 'floor' | 'terrain'; size?: number }) => (
  <Glyph size={size}>
    <path d="M3 17.5 8.5 8l4 6 2-2.5 5.5 6z" />
    {view !== 'terrain' && <path d="M3.5 21.5h4M10 21.5h4M16.5 21.5h4" />}
    {view === 'all' && <><circle cx="18" cy="4.8" r="2.6" /><path d="M18 7.4v3" /></>}
  </Glyph>
);

/** A question mark: ask what something is, or a question waiting for an answer. */
export const QuestionIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M9 9.2a3 3 0 1 1 4.3 2.7c-.9.45-1.3 1.2-1.3 2.1v.4M12 18.2h.01" /></Glyph>
);

/** A heart: support the people who make this. */
export const HeartIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M12 20 4.5 12.5a5 5 0 0 1 7.5-6.6 5 5 0 0 1 7.5 6.6z" /></Glyph>
);

/** An arrow coming into a box: this opens here, in place of what stands here now. */
export const OpenHereIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M11 8.5V13h4.5M19.5 4.5 11 13" /><path d="M17.5 13.5V18a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V8A1.5 1.5 0 0 1 6 6.5h4.5" /></Glyph>
);

/** An arrow leaving a box: this opens somewhere outside the app, or outside this tab of it. */
export const ExternalLinkIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M14 4.5h5.5V10M19.5 4.5 11 13" /><path d="M17.5 13.5V18a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V8A1.5 1.5 0 0 1 6 6.5h4.5" /></Glyph>
);

/** A bin: discard the thing, rather than erase a stroke. */
export const TrashIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M4 7h16" />
    <path d="M9.5 7V4.8c0-.4.4-.8.8-.8h3.4c.4 0 .8.4.8.8V7" />
    <path d="M6 7l1 12.1c.1.5.5.9 1 .9h8c.5 0 .9-.4 1-.9L18 7" />
    <path d="M10 11v5.5M14 11v5.5" />
  </Glyph>
);

/** Three dots in a row, the list mark's dots: more actions on this thing, in a menu. */
export const MoreIcon = ({ size }: { size?: number }) => <Glyph size={size}><circle cx="5.5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18.5" cy="12" r="1" /></Glyph>;

/** A pencil: change the drawing itself. */
export const EditIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M4.5 19.5l1.1-4.4L15.8 4.9a2.1 2.1 0 0 1 3 3L8.6 18.1z" /><path d="M13.6 7.1l3 3" /></Glyph>;

/** A text cursor beside a line of text: change the name. */
export const RenameIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M4 6.5h10M9 6.5v12M14.5 12.5h5.5M14.5 17.5h5.5" /></Glyph>;

/** Two overlapping sheets: make a copy. */
export const DuplicateIcon = ({ size }: { size?: number }) => <Glyph size={size}><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M4.5 15.5V5.6c0-.6.5-1.1 1.1-1.1h9.9" /></Glyph>;

/** A clipboard with a sheet on it: paste. */
export const PasteIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M9 4.5H6.6c-.6 0-1.1.5-1.1 1.1v13.8c0 .6.5 1.1 1.1 1.1h10.8c.6 0 1.1-.5 1.1-1.1V5.6c0-.6-.5-1.1-1.1-1.1H15" /><rect x="9" y="3" width="6" height="3.2" rx="1.2" /><path d="M9 11h6M9 15h4" /></Glyph>;

/** An arrow leaving a tray: save a file out of the app. */
export const ExportFileIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M12 15V3.5M7.5 8 12 3.5 16.5 8M4.5 14v5.5h15V14" /></Glyph>;

/** An arrow entering a tray: bring a file into the app. */
export const ImportFileIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M12 3.5V15M7.5 10.5 12 15l4.5-4.5M4.5 14v5.5h15V14" /></Glyph>;

export const VideoIcon = () => <Glyph><rect x="3.5" y="6.5" width="12" height="11" rx="2.5" /><path d="M15.5 10.5l5-3v9l-5-3" /></Glyph>;

export const PlayIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M8 5.5v13l10.5-6.5z" /></Glyph>;

export const PlusIcon = ({ size, bold }: { size?: number; bold?: boolean }) => <Glyph size={size} bold={bold}><path d={bold ? 'M12 6.5v11M6.5 12h11' : 'M12 5v14M5 12h14'} /></Glyph>;

/** The plus's crossbar alone: take away. */
export const MinusIcon = ({ size, bold }: { size?: number; bold?: boolean }) => <Glyph size={size} bold={bold}><path d={bold ? 'M6.5 12h11' : 'M5 12h14'} /></Glyph>;

/** A cross: close the window. */
export const CloseIcon = ({ size, bold }: { size?: number; bold?: boolean }) => <Glyph size={size} bold={bold}><path d="M6 6l12 12M18 6 6 18" /></Glyph>;

export const BackIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M14.5 5 7.5 12l7 7" /></Glyph>;

/** A monitor on a short stand: the device decides. */
export const DeviceIcon = ({ size }: { size?: number }) => <Glyph size={size}><rect x="3" y="4.5" width="18" height="12" rx="2.5" /><path d="M12 16.5v3.4M8 19.9h8" /></Glyph>;

/** A tick: finish and keep what was made. */
export const CheckIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M5 12.5l4.5 4.5L19 7.5" /></Glyph>;

/** A seedling, two filled leaves on a stem: what stands under it takes flowers and trees. */
export const SproutIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M12 20.5v-8.5" />
    <path d="M12 13.5c-4.2 0-6.5-2.3-6.5-6 4.2 0 6.5 2.3 6.5 6zM12 11c0-3.4 2.1-5.5 6-5.5 0 3.4-2.1 5.5-6 5.5z" fill="currentColor" />
  </Glyph>
);

/** A figure of eight lying down: no limit. */
export const InfinityIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M12 12c-1.9-2.5-3.4-3.9-5.3-3.9a3.9 3.9 0 0 0 0 7.8c1.9 0 3.4-1.4 5.3-3.9s3.4-3.9 5.3-3.9a3.9 3.9 0 0 1 0 7.8c-1.9 0-3.4-1.4-5.3-3.9z" /></Glyph>
);

/** Two opposed arrows: switch between related sets. */
export const SwapIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M4 7h16l-4-4M20 17H4l4 4" /></Glyph>;

/** A chevron pointing down: a list that opens below. Turn it with a wrapper to point elsewhere. */
export const ChevronIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M6 9l6 6.4 6-6.4" /></Glyph>;

export const ChevronLeftIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M15 5l-7 7 7 7" /></Glyph>;

export const ChevronRightIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M9 5l7 7-7 7" /></Glyph>;

/** Four corner brackets framing the map: fit the map to the view. */
export const FitIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M4 9V5a1 1 0 0 1 1-1h4" />
    <path d="M20 9V5a1 1 0 0 0-1-1h-4" />
    <path d="M4 15v4a1 1 0 0 0 1 1h4" />
    <path d="M20 15v4a1 1 0 0 1-1 1h-4" />
  </Glyph>
);

/** The stroke of a mark that carries a filled mass on a rail button, where the set's stroke would
 *  read thin beside the fill. */
const MASS_STROKE = 2.6;
const solid = { fill: 'currentColor', stroke: 'none' } as const;

const MassGlyph = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg
    width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={MASS_STROKE}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block', flex: 'none' }}
  >
    {children}
  </svg>
);

/** A compass, its needle one soft lozenge with a round pivot cut through its middle: a view that
 *  may head any way. */
export const CompassIcon = ({ size }: { size?: number }) => {
  const pivot = useId();
  return (
    <MassGlyph size={size}>
      <mask id={pivot} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill={MASK_KEEP} stroke="none" />
        <circle cx="12" cy="12" r="0.95" fill={MASK_CUT} stroke="none" />
      </mask>
      <circle cx="12" cy="12" r="8.9" />
      <path d="M15.7 8.3l-1.5 5.1a1.2 1.2 0 0 1-.8.8l-5.1 1.5 1.5-5.1a1.2 1.2 0 0 1 .8-.8z" fill="currentColor" strokeWidth={1.5} mask={`url(#${pivot})`} />
    </MassGlyph>
  );
};

/** A camera with a filled lens: a view for taking pictures. */
export const CameraIcon = ({ size }: { size?: number }) => (
  <MassGlyph size={size}>
    <path d="M8.2 6.8l1.5-2.4h4.6l1.5 2.4" />
    <rect x="2.6" y="6.8" width="18.8" height="13.2" rx="3.2" />
    <circle cx="12" cy="13.4" r="3.5" {...solid} />
  </MassGlyph>
);

/** A frame with a sun over a hill: a picture. */
export const PictureIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="9.8" r="1.4" /><path d="M4.5 17l4.6-4.2 3 2.6 3.4-3.9 4 4.5" /></Glyph>
);

/** A playing piece: the character one plays as. */
export const PieceIcon = ({ size }: { size?: number }) => (
  <MassGlyph size={size}>
    <circle cx="12" cy="6" r="4" {...solid} />
    <path d="M12 11c3.7 0 6 3.5 6.6 8.2a1.8 1.8 0 0 1-1.8 2H7.2a1.8 1.8 0 0 1-1.8-2C6 14.5 8.3 11 12 11z" {...solid} />
  </MassGlyph>
);

/** A mark pointing straight down at a tile of land: a view from far above for building. */
export const OverheadIcon = ({ size }: { size?: number }) => (
  <MassGlyph size={size}>
    <path d="M8 4.2h8l-4 5.6z" fill="currentColor" strokeWidth={1.6} />
    <path d="M12 12.4l8.6 4.2-8.6 4.2-8.6-4.2z" />
  </MassGlyph>
);

/** Four corner brackets turned inward: bring something enlarged back to its place. */
export const ShrinkIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M4 9h4a1 1 0 0 0 1-1V4" />
    <path d="M20 9h-4a1 1 0 0 1-1-1V4" />
    <path d="M4 15h4a1 1 0 0 1 1 1v4" />
    <path d="M20 15h-4a1 1 0 0 0-1 1v4" />
  </Glyph>
);

/** A lens with its handle: look for something by name. */
export const SearchIcon = ({ size }: { size?: number }) => <Glyph size={size}><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 20 20" /></Glyph>;

/** A block with a quarter-turn arrow over it: this item turns 90 degrees clockwise. */
export const RotateIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <rect x="3.5" y="9.5" width="10.5" height="10.5" rx="2.5" />
    <path d="M8 5A10.5 10.5 0 0 1 18.6 14.6" />
    <path d="M15.7 12.5l2.9 2.3 2.1-3" />
  </Glyph>
);

/** Two triangles facing each other across a dashed axis: mirror the thing, as Rotate turns it. */
export const FlipIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M12 3.5v2M12 8.5v2M12 13.5v2M12 18.5v2" />
    <path d="M8.5 6.5 3.5 17.5h5z" />
    <path d="M15.5 6.5l5 11h-5z" />
  </Glyph>
);

/** An arrow turning back on itself: return a setting to its default. */
export const ResetIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M4.5 12a7.5 7.5 0 1 0 7.5-7.5c-2.1 0-4 .9-5.4 2.3L4.5 8.6" />
    <path d="M4.5 4.5v4.1h4.1" />
  </Glyph>
);

/** A dropper: arm what the selection is made of. */
export const PickIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="m14 6 2.5-2.5a3 3 0 0 1 4 4L18 10" /><path d="m12 5 7 7M14 7l-9 9-1 4 4-1 9-9" /></Glyph>;

/** Four arrows out of a cross: move the thing. */
export const MoveIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" /></Glyph>
);

/** A folder's outline, which every folder glyph draws. */
const FOLDER = 'M3.5 7a2 2 0 0 1 2-2h3.8l2 2h7.2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z';

/** A folder: a place things are filed under. */
export const FolderIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d={FOLDER} /></Glyph>;

/** A folder with a plus in it: make a new folder. */
export const NewFolderIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d={FOLDER} /><path d="M12 10v6M9 13h6" /></Glyph>
);


/** Four tiles: things shown as large pictures, or all of them. */
export const GridIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <rect x="4" y="4" width="5.4" height="5.4" rx="1.4" /><rect x="14.6" y="4" width="5.4" height="5.4" rx="1.4" />
    <rect x="4" y="14.6" width="5.4" height="5.4" rx="1.4" /><rect x="14.6" y="14.6" width="5.4" height="5.4" rx="1.4" />
  </Glyph>
);

/** Lines with a dot before each: things shown as a list of details. */
export const ListIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></Glyph>
);

/** Two blocks and a plus: add more things to the selection. */
export const MultiSelectIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="13" width="8" height="8" rx="2" /><path d="M13 7h8M17 3v8" /></Glyph>
);

/** A framed patch with its corners marked: a region kept as a blueprint. */
export const SaveBlueprintIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5" /><path d="M12 8.5v7M8.5 12h7" /></Glyph>
);

/** A dashed square: a region of the map kept as one, a blueprint laid on the map. */
export const RegionIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><rect x="3.5" y="3.5" width="17" height="17" rx="3" strokeDasharray="4 3" /></Glyph>
);

/** A solid capital T of two rounded bars standing on the baseline (20.5), `cap` of the box's 24 units
 *  tall, its bars a quarter of the cap thick: a size of lettering. `struck` fades it and crosses it out,
 *  the slash cut clear of the letter: no lettering. */
export const LetterIcon = ({ size = 22, cap, struck = false }: { size?: number; cap: number; struck?: boolean }) => {
  const cut = useId();
  const bar = cap * 0.24, width = cap * 0.84, top = 20.5 - cap, round = bar * 0.45;
  const letter = (
    <g mask={struck ? `url(#${cut})` : undefined} opacity={struck ? 0.45 : 1}>
      <rect x={12 - width / 2} y={top} width={width} height={bar} rx={round} />
      <rect x={12 - bar / 2} y={top} width={bar} height={cap} rx={round} />
    </g>
  );
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {struck && (
        <mask id={cut}>
          <rect width="24" height="24" fill={MASK_KEEP} />
          <path d="M4.5 19.5 19.5 4.5" stroke={MASK_CUT} strokeWidth="5.4" strokeLinecap="round" />
        </mask>
      )}
      {letter}
      {struck && <path d="M4.5 19.5 19.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
};

/** A dashed frame: everything in reach. */
export const SelectAllIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><rect x="3" y="3" width="18" height="18" rx="3" strokeDasharray="4 3" /></Glyph>
);

/** A ruler's edge with its ticks: show the measures. `hidden` strikes it out: the measures stay hidden. */
export const MeasureIcon = ({ size, hidden = false }: { size?: number; hidden?: boolean }) => (
  <Glyph size={size}><path d="M4.5 6h15v12h-15zM8.5 6v4.5M12 6v2.5M15.5 6v4.5" />{hidden && <path d="M3.5 20.5 20.5 3.5" />}</Glyph>
);

/** A line that bends across the box, `dashed` or solid: how a drawn route is stroked. */
export const RouteIcon = ({ size, dashed = false }: { size?: number; dashed?: boolean }) => (
  <Glyph size={size}><path d="M3 17C8 17 8 7 13 7c3.5 0 4.5 3 8 3.6" strokeWidth="2.4" strokeDasharray={dashed ? '4 3.4' : undefined} /></Glyph>
);

/** An arrow entering a doorway: the way into a maze. */
export const EntranceIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M10 8l4 4-4 4M3.5 12H14M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14" /></Glyph>
);

/** A flag on its pole: where a way through a maze ends. */
export const ExitIcon = ({ size }: { size?: number }) => <Glyph size={size}><path d="M6 21V4M6 4h11l-2.5 4L17 12H6" /></Glyph>;

/** A filled gear, six rounded teeth around a ring with an open hub: settings for how something is made. */
export const GearIcon = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <g transform="rotate(0 12.0 4.4)"><path d="M 11.4 2.4 L 12.6 2.4 Q 14.4 2.4 14.4 4.2 L 14.4 4.6 Q 14.4 6.4 12.6 6.4 L 11.4 6.4 Q 9.6 6.4 9.6 4.6 L 9.6 4.2 Q 9.6 2.4 11.4 2.4 Z" /></g>
    <g transform="rotate(60 18.581793068761733 8.2)"><path d="M 17.98 6.2 L 19.18 6.2 Q 20.98 6.2 20.98 8 L 20.98 8.4 Q 20.98 10.2 19.18 10.2 L 17.98 10.2 Q 16.18 10.2 16.18 8.4 L 16.18 8 Q 16.18 6.2 17.98 6.2 Z" /></g>
    <g transform="rotate(120 18.581793068761733 15.799999999999997)"><path d="M 17.98 13.8 L 19.18 13.8 Q 20.98 13.8 20.98 15.6 L 20.98 16 Q 20.98 17.8 19.18 17.8 L 17.98 17.8 Q 16.18 17.8 16.18 16 L 16.18 15.6 Q 16.18 13.8 17.98 13.8 Z" /></g>
    <g transform="rotate(180 12.000000000000002 19.6)"><path d="M 11.4 17.6 L 12.6 17.6 Q 14.4 17.6 14.4 19.4 L 14.4 19.8 Q 14.4 21.6 12.6 21.6 L 11.4 21.6 Q 9.6 21.6 9.6 19.8 L 9.6 19.4 Q 9.6 17.6 11.4 17.6 Z" /></g>
    <g transform="rotate(240 5.418206931238268 15.800000000000004)"><path d="M 4.82 13.8 L 6.02 13.8 Q 7.82 13.8 7.82 15.6 L 7.82 16 Q 7.82 17.8 6.02 17.8 L 4.82 17.8 Q 3.02 17.8 3.02 16 L 3.02 15.6 Q 3.02 13.8 4.82 13.8 Z" /></g>
    <g transform="rotate(300 5.418206931238267 8.2)"><path d="M 4.82 6.2 L 6.02 6.2 Q 7.82 6.2 7.82 8 L 7.82 8.4 Q 7.82 10.2 6.02 10.2 L 4.82 10.2 Q 3.02 10.2 3.02 8.4 L 3.02 8 Q 3.02 6.2 4.82 6.2 Z" /></g>
    <path d="M 4.8 12 A 7.2 7.2 0 1 1 19.2 12 A 7.2 7.2 0 1 1 4.8 12 Z M 8.9 12 A 3.1 3.1 0 1 0 15.1 12 A 3.1 3.1 0 1 0 8.9 12 Z" fillRule="evenodd" />
  </svg>
);

/** A shield with a check: what is kept private. */
export const ShieldIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M12 3 5 6v5.5c0 4.2 2.9 7.2 7 8.5 4.1-1.3 7-4.3 7-8.5V6l-7-3Z" /><path d="m9.2 11.7 2 2 3.6-3.8" /></Glyph>
);

/** A page with a folded corner and lines of text: a document to read. */
export const DocumentIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M13.5 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V8l-5-5Z" />
    <path d="M13.5 3v4A1.5 1.5 0 0 0 15 8.5h3.5" /><path d="M9 12.5h6M9 16h6" />
  </Glyph>
);

/** A pair of scales: the terms something is licensed under. */
export const ScalesIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M12 4.5v15M8.5 19.5h7M5.5 7.5h13" />
    <path d="M5.5 7.5 3 13a2.5 2.5 0 0 0 5 0z" /><path d="M18.5 7.5 16 13a2.5 2.5 0 0 0 5 0z" />
  </Glyph>
);

/** A box tied shut: something made by others and shipped inside. */
export const PackageIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><path d="M12 3.2 4.5 7.1v9.8L12 20.8l7.5-3.9V7.1L12 3.2Z" /><path d="M4.7 7.2 12 11l7.3-3.8M12 11v9.6" /><path d="m8.2 5.1 7.4 3.9" /></Glyph>
);

/** A painter's palette: pictures and art. */
export const PaletteIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}>
    <path d="M12 3.5c-4.7 0-8.5 3.5-8.5 8s3.8 6.7 6 6.7c1.4 0 1.8-1 1.4-1.9-.5-1 .2-2.1 1.4-2.1H15c3 0 5.5-2.1 5.5-5.2 0-3.4-3.8-5.5-8.5-5.5Z" />
    <circle cx="7.9" cy="11.3" r="1.4" fill="currentColor" stroke="none" /><circle cx="10.6" cy="7.9" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="15.1" cy="8.3" r="1.4" fill="currentColor" stroke="none" />
  </Glyph>
);

/** A ring around an i, drawn as a line where `InfoIcon` fills: what this is and who made it. */
export const AboutIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></Glyph>
);

/** A padlock: how something is kept safe. */
export const LockIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><rect x="4.5" y="10.5" width="15" height="10" rx="2.2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5" /></Glyph>
);

/** An envelope: write to someone. */
export const MailIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><rect x="3.5" y="5.5" width="17" height="13" rx="2.2" /><path d="m4.5 7 6.4 5a1.8 1.8 0 0 0 2.2 0l6.4-5" /></Glyph>
);

/** A clock face: what changed over time. */
export const ClockIcon = ({ size }: { size?: number }) => (
  <Glyph size={size}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Glyph>
);
