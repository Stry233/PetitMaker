/** The blueprint file door: the record shape and the reader and writer of a blueprint file. */
export {
  BLUEPRINT_FILE_FORMAT, BLUEPRINT_FILE_MAX_RECORDS, BLUEPRINT_NAME_MAX, blueprintPartText, builtInFolderId, builtInFolderOf, EXAMPLES_FOLDER,
  folderReviewText, MY_FOLDER,
  type BlueprintRecord, type BlueprintTextPart, type BuiltInFolder, type ThumbView,
} from './format';
export {
  encodeBlueprints, decodeBlueprints, admitBlueprintRecord, measureBlueprintFile, sameBlueprintBody, storedBlueprintRecord, WHOLE_BLUEPRINT_FILE,
  writeBlueprintFile,
  type BlueprintFileChoices, type BlueprintFilePart, type BlueprintFileRefusal, type OutgoingBlueprint,
} from './codec';
export { blueprintThumbPreview, blueprintThumbs, blueprintTopView, framingOn, staged as stageBlueprint, type Staged, type ThumbKind } from './thumbs';
