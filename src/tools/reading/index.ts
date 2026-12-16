/**
 * Map readings: what a built map holds, read off a `GridState` (or a pavement mask) without changing
 * it. Generation stages, the designer's evaluation and the assistant's quality report and sketch
 * proposals all read a map through here, so they agree about what land, pavement, a region, a water
 * body or a street end is.
 * Nothing here imports a generator or the evaluation.
 *
 *   masks.ts              the map as parallel masks, the input every other reading takes
 *   regions.ts            open ground cut into runs by pavement, water and terrace step
 *   water-bodies.ts       the water decomposed into bodies
 *   courts.ts             which bodies read as formal courts
 *   street-ends.ts        where a street stops, on a pavement mask or a finished map
 *   surface.ts            where a 1x1 flat object may stand, and so where a road tile may be laid
 *   annotation-survey.ts  what the planning annotations claim, and what stands in each zone once built
 *   ground-form.ts        the ground as counts: what one walk reaches, its layers, its water, its cliff edges
 *   planting.ts           the plants as patches with each one's shape and species, and their spread
 *   homes.ts              the homes among roads and one another, and what presses against a locked piece
 *   footing.ts            where a person cannot stand for what is on the ground
 */
export { readMap, type MapMasks } from './masks';
export { segmentRegions, type Region } from './regions';
export { waterBodies, type WaterBody } from './water-bodies';
export { COURT_MIRROR_MIN, mirrorShare, readsAsCourt } from './courts';
export { eachTerminus, streetTermini } from './street-ends';
export {
  CONTENT_KINDS, contentKindOf, openGround, parcelEdges, surveyAnnotations, zoneWholeCells,
  type AnnotationSurvey, type ContentKind, type ZoneContent, type ZoneFact,
} from './annotation-survey';
export { cliffEdges, groundLayers, walkingGround, waterLevels } from './ground-form';
export { plantingClusters, plantingSpread } from './planting';
export { homeKinds, homesNearRoad, packedHomes, pressedAgainstLocked } from './homes';
export { personBlockedMask } from './footing';
