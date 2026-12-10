// urlKey.ts
//
// The key a download is remembered under. Links to the same video differ in
// ways that do not change what yt-dlp fetches - a start time (&t=3s), a share
// tracker (?si=...), youtu.be versus youtube.com, a Shorts or embed path - and
// keying the cache on the raw text downloaded the same video again for each.

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const VIDEO_ID = /^[\w-]{11}$/;

function youtubeVideoId(u: URL): string | null {
  if (u.hostname === "youtu.be") {
    const id = u.pathname.split("/")[1] ?? "";
    return VIDEO_ID.test(id) ? id : null;
  }
  if (!YOUTUBE_HOSTS.has(u.hostname)) return null;

  const fromQuery = u.searchParams.get("v");
  if (fromQuery && VIDEO_ID.test(fromQuery)) return fromQuery;

  const fromPath = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)?.[1];
  return fromPath && VIDEO_ID.test(fromPath) ? fromPath : null;
}

/**
 * A stable form of the URL for caching. YouTube links become
 * https://www.youtube.com/watch?v=<id>, keeping list= (it changes what a
 * playlist download fetches) and dropping everything else. Other links lose
 * only their #fragment and utm_* tracking parameters, since there is no
 * telling which of their parameters matter. Anything unparseable is returned
 * unchanged.
 */
export function canonicalUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }

  const isYoutube = u.hostname === "youtu.be" || YOUTUBE_HOSTS.has(u.hostname);
  if (isYoutube) {
    const id = youtubeVideoId(u);
    const list = u.searchParams.get("list");
    if (id) {
      return `https://www.youtube.com/watch?v=${id}` +
        (list ? `&list=${encodeURIComponent(list)}` : "");
    }
    if (list) return `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`;
  }

  u.hash = "";
  for (const name of [...u.searchParams.keys()]) {
    if (name.toLowerCase().startsWith("utm_")) u.searchParams.delete(name);
  }
  return u.toString();
}
