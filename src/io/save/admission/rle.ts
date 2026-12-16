import { RunLengthError, rleDecode as decodeRuns } from '../../../core/base/rle';
import { ImportError } from './import-error';

/** Decodes comma-separated RLE while bounding expansion from untrusted run counts; a malformed run
 *  is a refusal of the file, `ImportError('malformed')`. */
export function rleDecode(rle: string, maxTokens?: number): string[] {
  try {
    return decodeRuns(rle, maxTokens);
  } catch (e) {
    if (e instanceof RunLengthError) throw new ImportError('malformed', e.message);
    throw e;
  }
}
