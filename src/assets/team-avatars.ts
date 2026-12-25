/**
 * Team avatar asset map (the members' profile pictures, bundled + downscaled).
 *
 * A map rather than an inline URL in `LEGAL.team`: `legal/config.ts` is pure launch
 * Data — it must stay free of asset imports so it can be read/validated in any
 * context (the release validator, the static-page generator, tests) without
 * pulling the Vite asset graph. Each team entry therefore carries only its
 * `profileId` (a stable string id); this module is the one place
 * that turns it into a hashed, bundled asset URL: every file under
 * `assets/team/` is imported eagerly, named by its id (Vite fingerprints and
 * emits each file and returns the served URL). The About
 * modal resolves `TEAM_AVATARS[member.profileId]` at render; an unmapped or
 * absent id renders no image.
 *
 * Provenance: each file is a downscaled (128×128, center-cropped) copy of the
 * person's own avatar, from the page they are credited by or supplied by a person who has no page,
 * used with per-person consent (consent records are kept in the maintainers' internal repository). The map covers
 * both `LEGAL.team` and `LEGAL.acknowledgements`.
 */
import { byBasename } from './by-basename';

/** Each avatar's URL by its file's basename, the `profileId` of its credited member; `legal/config.ts` owns the names. */
const TEAM_AVATARS = byBasename(
  import.meta.glob('./team/*.jpg', { eager: true, import: 'default' }) as Record<string, string>,
  '.jpg',
);

/** Resolve a team member's bundled avatar URL from its `profileId`, or undefined. */
export function teamAvatarUrl(id: string | undefined): string | undefined {
  return id ? TEAM_AVATARS.get(id) : undefined;
}
