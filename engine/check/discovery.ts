import type { IFoundLink } from "../types";

// Which pages `nemo check` looks at: the start page, then the links of the same site on it, the
// navigation's (nav, header, footer, role=navigation) first. Pure: the browser part
// (engine/check/browse.ts) hands it the links it read.

// What looks like a file rather than a page.
const FILE_EXTENSION =
  /\.(pdf|zip|gz|tgz|tar|rar|7z|dmg|exe|msi|pkg|apk|png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|heic|mp4|webm|mov|avi|mp3|wav|ogg|m4a|docx?|xlsx?|pptx?|odt|csv|txt|xml|json|rss|atom|ics|woff2?|ttf|otf|css|js|mjs|map)$/i;
// Signing out would end a session someone may have; an API answers data, not a page.
const SIGN_OUT_PATH = /(^|[/_.-])(log|sign)[-_]?(out|off)([/_.-]|$)/i;
const API_PATH = /(^|\/)api\//i;
const WEB_PROTOCOLS = new Set(["http:", "https:"]);

// www.example.com and example.com are one site.
function siteHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function isSameSite(url: URL, start: URL): boolean {
  return (
    url.protocol === start.protocol &&
    url.port === start.port &&
    siteHost(url.hostname) === siteHost(start.hostname)
  );
}

// /pricing and /pricing/ are one page.
function pageKey(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/**
 * The path of a link worth checking on the start page's site, or null: another site, mailto:,
 * tel:, javascript:, a file, a sign-out or an API path. The hash and query are dropped.
 */
export function sitePath(href: string, start: URL): string | null {
  let url: URL;
  try {
    url = new URL(href, start);
  } catch {
    return null;
  }
  if (!WEB_PROTOCOLS.has(url.protocol) || !isSameSite(url, start)) {
    return null;
  }
  const { pathname } = url;
  if (
    FILE_EXTENSION.test(pathname) ||
    SIGN_OUT_PATH.test(pathname) ||
    API_PATH.test(pathname)
  ) {
    return null;
  }
  return pathname;
}

/**
 * The pages to check, as paths: the start page's own, then its links of the same site (the
 * navigation's first, each group in the page's order), each page once, at most `limit`.
 */
export function pagesToCheck(
  start: string,
  links: readonly IFoundLink[],
  limit: number
): string[] {
  const startUrl = new URL(start);
  const ordered = [
    ...links.filter((link) => link.inNavigation),
    ...links.filter((link) => !link.inNavigation),
  ];
  const pages: string[] = [];
  const seen = new Set<string>();
  const add = (pathname: string): void => {
    const key = pageKey(pathname);
    if (pages.length < limit && !seen.has(key)) {
      seen.add(key);
      pages.push(pathname);
    }
  };
  add(startUrl.pathname);
  for (const link of ordered) {
    const pathname = sitePath(link.href, startUrl);
    if (pathname !== null) {
      add(pathname);
    }
  }
  return pages;
}
