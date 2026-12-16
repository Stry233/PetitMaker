/** Whether this browser has warmed this build's assets: the `splashDone` pref, tagged per build and
 *  written by `editor/greetings/visit-marks.ts:markSplashDone`. */
import { readPref } from '../../platform/storage/prefs';
import { APP_VERSION, BUILD_SHA } from '../../platform/build/build-info';

/** The tag a warmed browser records, one per build. */
export function splashTag(): string {
  return `${APP_VERSION}#${BUILD_SHA}`;
}

export function shouldShowSplash(): boolean {
  return readPref('splashDone') !== splashTag();
}
