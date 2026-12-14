import { SERVICE_ARCHIVE_PATH } from "./constants";

/** The URL the host loaded this bundle from. */
export const bundleUrl = import.meta.url;

/**
 * The service archive's URL inside this plugin's own package.
 *
 * The host serves an installed plugin from `vetta-plugin://<id>/versions/<version>/`
 * and a dev-linked one from `vetta-plugin://<id>/`. The running bundle sits in `dist/`
 * either way, so the package root is whatever precedes it.
 */
export function bundledArchiveUrl(loadedFrom: string): string {
  const dist = loadedFrom.lastIndexOf("/dist/");
  if (dist < 0) throw new Error(`Cannot locate the plugin package from ${loadedFrom}`);
  return `${loadedFrom.slice(0, dist)}/${SERVICE_ARCHIVE_PATH}`;
}
