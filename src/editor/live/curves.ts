import { CurveSessions } from '../../tools/pointer/paint';

/** The editor's curve adjust phase, one per page: every map's tool manager shares it, the curve
 *  handles read it, and the command keys and the annotation bars close it here. */
export const editorCurves = new CurveSessions();
