/** Any origin works: it only shows whether the browser would resolve a path to another one. */
const ORIGIN = "https://same-site.invalid";
/** Whitespace, control characters and backslashes: browsers drop or rewrite them, so the text is not the URL opened. */
const REWRITTEN = /[\s\u0000-\u0020\u007f-\u009f\\]/;

/**
 * A same-site path to return to after sign-in, or "/". Rejects anything that could leave the site: absolute URLs,
 * protocol-relative `//host`, `/\host`, and what a browser turns into one of them (`/<tab>/host`, `/.//host`). The
 * path is also resolved the way a browser does, and must stay on the origin it started from. Encoded characters
 * (`%20`) are fine and kept as they are.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !/^\/(?!\/)/.test(next) || REWRITTEN.test(next)) return "/";
  try {
    const url = new URL(next, ORIGIN);
    return url.origin === ORIGIN && !url.pathname.startsWith("//") ? next : "/";
  } catch {
    return "/";
  }
}
