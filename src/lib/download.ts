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
const RELEASE_REPO: string = "";

/** Stable asset name every release overwrites, so the URL never goes stale. */
const FILE_NAME = "ClassHole-Portable.exe";

const BUNDLED_PATH = `/download/${FILE_NAME}`;
const configured = (import.meta.env?.VITE_WINDOWS_DOWNLOAD_URL ?? "").trim();
const releaseUrl = RELEASE_REPO ? `https://github.com/${RELEASE_REPO}/releases/latest/download/${FILE_NAME}` : "";

/** Absolute URL to the hosted build, or the workspace path when none is set. */
export const WINDOWS_DOWNLOAD_URL = configured || releaseUrl || BUNDLED_PATH;

/** GitHub releases page, used as the "all versions" link in the help dialog. */
export const WINDOWS_RELEASES_PAGE = RELEASE_REPO ? `https://github.com/${RELEASE_REPO}/releases` : "";

/**
 * True when the download lives on another host. A hosted file is linked
 * directly: it cannot be probed for availability from the page, and the release
 * host manages the response headers itself.
 */
export const WINDOWS_DOWNLOAD_IS_HOSTED = /^https?:\/\//i.test(configured || releaseUrl);
