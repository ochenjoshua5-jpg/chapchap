export function parseLinkingUrl(url: string): URL {
  /*
   * Hack: add a third slash to chapchap:// urls so that `URL.host` is empty and
   * `URL.pathname` has the full path.
   */
  if (url.startsWith('chapchap://') && !url.startsWith('chapchap:///')) {
    url = url.replace('chapchap://', 'chapchap:///')
  }
  return new URL(url)
}
