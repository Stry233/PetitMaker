/**
 * What a share can do inside the Lite host's container: the album and note composer its bridge
 * (`platform/host/host-bridge.ts`) offers, which Xiaohongshu's build has. Another host's build aliases
 * its own module here (`scripts/edition-build.mts:LITE_HOST_ALIASES`), so one container's deliveries
 * never ship in another's package.
 */
import { hostPictureReady, postHostNote, saveHostAlbum, type HostPictureAction } from '../../platform/host/host-bridge';
import { blobToDataUrl } from '../../platform/remote/data-url';
import type { HostMark } from './brand';
import type { I18nKey } from '../../i18n/keys';
import type { ResolutionKey } from '../../io/export/facts';

interface HostDelivery {
  id: string;
  labelKey: I18nKey;
  /** Whether the container offers it now; asked on every render, since a bridge can arrive late. */
  available: () => boolean;
  send: (image: Blob) => Promise<void>;
}

/** A link that opens the map, where the container shares one. */
interface HostMapLink {
  labelKey: I18nKey;
  /** Whether the container shares links here; one answer per page. */
  offered: () => Promise<boolean>;
  share: () => Promise<void>;
  /** The map code the page was opened with, taken off its address. */
  arriving: () => string | null;
}

/** The delivery handing the exported picture to the bridge's `deliver` for `action`. */
function pictureDelivery(id: string, labelKey: I18nKey, action: HostPictureAction, deliver: ((dataUrl: string) => Promise<void>) | null): HostDelivery {
  return {
    id, labelKey,
    available: () => hostPictureReady?.(action) ?? false,
    send: (image) => (deliver ? blobToDataUrl(image).then(deliver) : Promise.reject(new Error('Host image API unavailable'))),
  };
}

export const HOST_DELIVERIES: readonly HostDelivery[] = [
  pictureDelivery('save', 'lite.save_album', 'album', saveHostAlbum),
  pictureDelivery('note', 'lite.open_note', 'note', postHostNote),
];

/** Xiaohongshu shares the picture, never a link. */
export const HOST_MAP_LINK: HostMapLink | null = null;

/** The footer QR the container makes for a picture size, in place of the site's; Xiaohongshu makes none. */
export const HOST_FOOTER_MARK: ((resolution: ResolutionKey) => Promise<HostMark | null>) | null = null;
