/**
 * The furniture-set library's door: a set of the game's build-menu pieces composed from a recipe of
 * relations (a focal piece, the seats that face it, rings of riders, lights, floor, frame, canopy and
 * markers), mirrored by construction, and offered as candidates from the whole set down to its core;
 * a place, one kind of set repeated in a framed grid, offered from the whole place down to one set;
 * and the one lamp a street is lit by.
 * It is geometry only: it reads the catalog and writes no map, and its callers lay a candidate
 * through their own placement.
 */
export { composeSet, mirrorPlan, seriesFor, type SetPiece, type SetPlan, type SetRequest } from './compose';
export { centredIn, piecesAt } from './frame';
export { composeLight } from './light';
export { composePlace, type PlaceRequest } from './place';
export { SET_KINDS, setSummary, setSymmetry, type SetKind } from './recipes';
