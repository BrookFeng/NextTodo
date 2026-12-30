// The schemes of links: apart from what shows them, for what opens one without that.

/** The schemes of links opened at once; others open other apps, after asking (docs/ui.md#其他). */
export const OPENED = ["http:", "https:", "mailto:"];
/** The schemes of no link: they run script, or tools of Windows that have been used to attack. */
export const REFUSED = ["javascript:", "vbscript:", "data:", "ms-msdt:", "search-ms:", "search:", "ms-officecmd:", "ms-appinstaller:"];

/** The scheme of `href` as a browser opening it takes it (`java&#9;script:` is `javascript:`); none for an
 * address without one, nor for a path on a computer, whose drive, `C:`, reads as one: opened as a link, it would run what is there. */
export function scheme(href: string): string | null {
  try {
    const { protocol } = new URL(href);
    return protocol.length > 2 ? protocol : null;
  } catch {
    return null;
  }
}
