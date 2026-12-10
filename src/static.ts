import { resolve, sep as SEPARATOR } from "node:path";

// static.ts
//
// Minimal static file helpers - no framework needed for a handful of routes.

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

export function contentTypeFor(path: string): string {
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

/**
 * Serves a static file, refusing anything outside the directory it is given.
 *
 * The containment check is the point. The caller builds the path by joining a
 * URL pathname onto the static root, and while the URL parser happens to
 * normalise "/css/../../secret" down to "/secret" — which then fails the
 * caller's prefix test — it leaves "%2f" encoded, so "css/..%2f..%2fmain.ts"
 * reaches this function intact. That is harmless today because the filesystem
 * does not decode "%2f" either, but the safety depends on two separate
 * accidents. Resolving both paths and comparing them does not.
 *
 * Not range-aware, which is fine for html, css, js and icons.
 */
export async function serveStaticFile(filePath: string, rootDir: string): Promise<Response> {
  const resolvedRoot = resolve(rootDir);
  const resolvedFile = resolve(filePath);

  if (resolvedFile !== resolvedRoot && !resolvedFile.startsWith(resolvedRoot + SEPARATOR)) {
    return new Response("Not found", { status: 404 });
  }

  try {
    const data = await Deno.readFile(resolvedFile);
    return new Response(data, {
      headers: { "Content-Type": contentTypeFor(resolvedFile) },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

/**
 * Serves a file as a download, honoring Range requests so large video
 * files can be resumed or streamed.
 */
export async function serveFileDownload(
  filePath: string,
  fileName: string,
  request: Request,
): Promise<Response> {
  let stat: Deno.FileInfo;
  try {
    stat = await Deno.stat(filePath);
  } catch {
    return new Response("File not found", { status: 404 });
  }

  const encodedFileName = encodeURIComponent(fileName);
  // The plain `filename="..."` fallback has to be a header-safe ByteString:
  // titles routinely contain characters outside Latin-1, and the Response
  // constructor throws on those. Browsers name the file from the RFC 5987
  // `filename*=UTF-8''...` field, which carries the exact name
  // percent-encoded; this ASCII version is only the legacy fallback.
  const asciiFileName = fileName
    .replace(/[^\x20-\x7e]/g, "_") // strip anything outside printable ASCII
    .replace(/[\\"]/g, "_"); // and anything that would break the quoting
  const baseHeaders = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition":
      `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodedFileName}`,
    "Accept-Ranges": "bytes",
  };

  const range = request.headers.get("range");
  const file = await Deno.open(filePath, { read: true });

  if (!range) {
    return new Response(file.readable, {
      headers: { ...baseHeaders, "Content-Length": String(stat.size) },
    });
  }

  const parsed = parseRange(range, stat.size);
  if (parsed === "invalid") {
    file.close();
    return new Response("Invalid range", { status: 416 });
  }

  if (parsed === "unsatisfiable") {
    file.close();
    return new Response("Range not satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${stat.size}` },
    });
  }

  const { start, end } = parsed;
  await file.seek(start, Deno.SeekMode.Start);
  const length = end - start + 1;
  const limited = file.readable.pipeThrough(limitStream(length));

  return new Response(limited, {
    status: 206,
    headers: {
      ...baseHeaders,
      "Content-Length": String(length),
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
    },
  });
}

/**
 * Reads a single "bytes=" range against a file of the given size (RFC 9110
 * 14.1.2). "bytes=-N" is the last N bytes, not bytes 0 to N, and an end past
 * the file is clamped to its last byte rather than refused.
 */
export function parseRange(
  header: string,
  size: number,
): { start: number; end: number } | "invalid" | "unsatisfiable" {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return "invalid";

  if (match[1] === "") {
    const suffix = parseInt(match[2], 10);
    if (suffix === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = parseInt(match[1], 10);
  const end = match[2] === "" ? size - 1 : Math.min(parseInt(match[2], 10), size - 1);
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}

/** Cuts a byte stream off after `limit` bytes. */
function limitStream(limit: number): TransformStream<Uint8Array, Uint8Array> {
  let sent = 0;
  return new TransformStream({
    transform(chunk, controller) {
      if (sent >= limit) return;
      const remaining = limit - sent;
      const piece = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
      controller.enqueue(piece);
      sent += piece.byteLength;
    },
  });
}
