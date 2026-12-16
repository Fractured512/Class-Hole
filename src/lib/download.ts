/**
 * Where the Windows build comes from.
 *
 * The portable exe is ~76 MB and publishing is capped at 20 MB, so it can never
 * ship inside the published site. Testers get it from a GitHub Release, which
 * has no size cap and offers a stable "latest" URL.
 *
 * Set RELEASE_REPO below to "<owner>/<repo>" after the project is pushed to
 * GitHub, or set VITE_WINDOWS_DOWNLOAD_URL at build time. Until one of those is
 * done the button falls back to /download/<file>, which only the dev preview
 * serves — that is the placeholder note, so the button shows the help dialog
 * instead of handing out a broken file.
 */

/** GitHub "<owner>/<repo>" that publishes releases, or "" until it exists. */
const RELEASE_REPO: string = "Fractured512/Class-Hole";

/**
 * Is the repository private?
 *
 * Not cosmetic. A private repo's release assets need an authenticated GitHub
 * account with access, so /releases/latest/download/ returns 404 to everyone
 * else — including a plain browser click. Kept false because the repo is public,
 * which lets the button download directly. Flip to true only if visibility ever
 * becomes private.
 */
const RELEASE_IS_PRIVATE = false;

/** Stable asset name every release overwrites, so the URL never goes stale. */
const FILE_NAME = "ClassHole-Portable.exe";

const BUNDLED_PATH = `/download/${FILE_NAME}`;
const configured = (import.meta.env?.VITE_WINDOWS_DOWNLOAD_URL ?? "").trim();
const hasRelease = RELEASE_REPO !== "";

/**
 * Direct asset URL. Only built for a public repo: a private repo's asset URL
 * cannot be opened by a browser without authentication, so linking to it would
 * produce a confusing 404 rather than a download.
 */
const releaseAssetUrl =
  hasRelease && !RELEASE_IS_PRIVATE ? `https://github.com/${RELEASE_REPO}/releases/latest/download/${FILE_NAME}` : "";

/** Absolute URL to the hosted build, or the workspace path when none is set. */
export const WINDOWS_DOWNLOAD_URL = configured || releaseAssetUrl || BUNDLED_PATH;

/** GitHub releases page, where a private repo's visitors sign in and download. */
export const WINDOWS_RELEASES_PAGE = hasRelease ? `https://github.com/${RELEASE_REPO}/releases` : "";

/** True when the repo is private, so the button must open the releases page. */
export const WINDOWS_RELEASE_IS_PRIVATE = hasRelease && RELEASE_IS_PRIVATE;

/**
 * True when the download lives on another host. A hosted file is linked
 * directly: it cannot be probed for availability from the page, and the release
 * host manages the response headers itself.
 */
export const WINDOWS_DOWNLOAD_IS_HOSTED = /^https?:\/\//i.test(configured || releaseAssetUrl);
