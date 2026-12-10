// guard.ts
//
// Checks on a request that decide whether it is handled at all.

/**
 * Whether a client-chosen download id is safe to use.
 *
 * The id names the run's progress queue, and it is also the prefix of the
 * output template handed to yt-dlp ("<temp>/<id>_%(title)s.%(ext)s") and of
 * the playlist zip's file name. A separator or ".." in it would move those
 * files out of downloads/temp, and a "%" would be read by yt-dlp as a
 * template field, so only the characters the page itself generates are
 * accepted: letters, digits and dashes (a UUID, or 32 hex digits).
 */
export function isDownloadId(id: string | null): id is string {
  return id !== null && /^[A-Za-z0-9-]{1,64}$/.test(id);
}

const LOOPBACK_NAMES = ["127.0.0.1", "localhost", "[::1]"];

/**
 * Refuses a request whose Host header is not this server's own loopback
 * address, when it is listening on loopback.
 *
 * Binding to 127.0.0.1 keeps other machines out, but not other websites: a
 * page can point its own domain at 127.0.0.1 once it has loaded (DNS
 * rebinding), and from then on the browser treats this server as that page's
 * origin and lets it read every response. Those requests still name the
 * page's domain in Host, which is what this checks. When the server has been
 * deliberately exposed (APP_HOST=0.0.0.0) it can be reached under any name,
 * so the check is skipped and whatever sits in front of it has to do the job.
 */
export function hostRefusal(headers: Headers, listenHost: string, port: number): string | null {
  if (!LOOPBACK_NAMES.includes(listenHost) && listenHost !== "::1") return null;
  const host = (headers.get("host") ?? "").toLowerCase();
  const allowed = LOOPBACK_NAMES.flatMap((name) =>
    port === 80 ? [name, `${name}:80`] : [`${name}:${port}`]
  );
  return allowed.includes(host) ? null : "This server only answers to its loopback address.";
}

/**
 * Refuses a request another website made through the visitor's browser.
 *
 * Any page can send this server a GET, or a POST with a text body, without
 * the browser asking first, so one could start downloads, start exports or
 * replace the cookie file. Browsers label every request with where it came
 * from: Sec-Fetch-Site on all current ones, and Origin on anything other than
 * a plain GET. Only "same-origin" (this page) and "none" (an address typed or
 * bookmarked) are accepted; "same-site" is refused too, since another server
 * on localhost is the same site. A request with neither header did not come
 * from a browser that sends them (curl, scripts) and is let through.
 */
export function crossSiteRefusal(headers: Headers): string | null {
  const refusal = "Requests from other websites are refused.";
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" || site === "none" ? null : refusal;

  const origin = headers.get("origin");
  if (origin === null) return null;
  try {
    return new URL(origin).host === (headers.get("host") ?? "").toLowerCase() ? null : refusal;
  } catch {
    return refusal; // "null", from a sandboxed frame or a file: page
  }
}
