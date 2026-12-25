/**
 * What the Lite host's container offers the app beyond the page: its own storage for the tool's data,
 * a check of the text a player types, the player's name on the platform, the container's screen mode,
 * and its album, share panel and QR codes. The web edition and a host without them bridge nothing; a host's build aliases its own module
 * here (`scripts/edition-build.mts:LITE_HOST_ALIASES`), so one container's SDK calls never ship in another's package.
 */

import type { KeyStore } from '../storage/prefs';

/** Opens the container's own storage for the tool's data, read whole, with what an earlier build kept in
 *  the browser's storage carried into it once: the store the page keeps its data in from then on
 *  (`storage/prefs.ts:keepInHostStore`), or null on a client known to be older than that storage, where
 *  the browser's keeps it. A container whose storage cannot be used answers a store that refuses every
 *  write, never the browser's. Null where the host keeps the tool's data in the browser's storage
 *  (`build/lite-hosts.ts:LiteHost.containerStorage`). */
export const openHostStorage: (() => Promise<KeyStore | null>) | null = null;

/** A host check's answer on one text; `unavailable` means the check did not run and never passes. */
type HostTextVerdict = 'ok' | 'rejected' | 'unavailable' | 'too-long';

/** The container's check of `text`, typed at the entry point `scene`; null where the host has none. */
export const checkHostText: ((text: string, scene: string) => Promise<HostTextVerdict>) | null = null;

/** The player's name on the platform, or null when it gives none. Called only from a press, since the
 *  platform may first ask the player's consent; null where the host has no profile. */
export const readHostProfileName: (() => Promise<string | null>) | null = null;

/** The room the container gives the page, in css px: its viewport and the insets interactive content keeps clear of. */
export interface HostScreenSpace {
  width: number;
  height: number;
  insets: { top: number; right: number; bottom: number; left: number };
}

/** Follows the room the container gives the page, null while it gives none the page should take, and returns the stop
 *  function: a container with a screen mode is asked, listening first, for immersive mode turning with the device and
 *  reports its room while a state shows that mode; a container drawing its top buttons over the page reports the room
 *  below them. Null where the host reports no room. */
export const watchHostScreen: ((listener: (space: HostScreenSpace | null) => void) => () => void) | null = null;

/** The container's sharing abilities: its album, its share panel and the QR codes it makes of its own pages. */
export type HostShareAbility = 'album' | 'share' | 'qr';

/** Whether the container offers `ability` on this page, which its own app and a web browser answer
 *  differently; false where it cannot answer. Null where the host shares nothing itself. */
export const hostOffers: ((ability: HostShareAbility) => Promise<boolean>) | null = null;

/** Saves a picture, a PNG, JPEG or WebP data URI, to the container's album, `hint` saying why where it
 *  asks the player's permission; one past the album's limit throws `delivery-limit.ts:DeliveryLimitError`
 *  and is never sent. Null where the host has no album. */
export const saveHostAlbum: ((dataUrl: string, hint?: string) => Promise<void>) | null = null;

/** A picture ready for the container's album, saved by the player's next tap on `button`: the album
 *  call runs inside that tap's own click listener, for a container that takes a picture into its album
 *  only from a tap. Resolves once saved; rejects where the album refuses or `signal` aborts first. */
export type HostAlbumTap = (button: HTMLElement, signal: AbortSignal) => Promise<void>;

/** Readies a picture, a PNG, JPEG or WebP data URI, for the album, for a tap to save (`HostAlbumTap`).
 *  Null where the host has no album or saves at once (`saveHostAlbum`). */
export const readyHostAlbum: ((dataUrl: string) => Promise<HostAlbumTap>) | null = null;

/** Opens the container's note composer on a picture, a PNG, JPEG or WebP data URI, with nothing else
 *  prefilled. Null where the host has no note composer. */
export const postHostNote: ((dataUrl: string) => Promise<void>) | null = null;

/** The container's pictures: its album (`saveHostAlbum`) and its note composer (`postHostNote`). */
export type HostPictureAction = 'album' | 'note';

/** Whether the container offers `action` at this moment, answered at once for a control asked on every
 *  render, since a container's SDK can arrive after the page. Null where the host answers only through
 *  `hostOffers` or takes no pictures. */
export const hostPictureReady: ((action: HostPictureAction) => boolean) | null = null;

/** Opens the container's share panel on its page at `path`, relative to the package's root; a path
 *  leaving the package throws. Null where the host has no share panel. */
export const shareHostPage: ((path: string) => Promise<void>) | null = null;

/** A QR the container made: a PNG data URI and the address it encodes. */
interface HostQr { dataUrl: string; url: string }

/** The container's QR for its page at `path`, `size` px square as near as it draws, or null where it
 *  makes none here. Null where the host makes no QR codes. */
export const hostQrCode: ((path: string, size: number) => Promise<HostQr | null>) | null = null;
