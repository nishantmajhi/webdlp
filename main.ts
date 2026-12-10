// main.ts
//
// The HTTP server: routing and request handling. Plain Deno.serve with manual
// routing; the app has a handful of routes, so a framework would add more
// weight than it saves.
//
// Run with `deno task start` (deno.json has the permissions it needs).

import { basename, join, relative, resolve, sep as SEPARATOR } from "node:path";
import { DatabaseService } from "./src/db.ts";
import { exportFile, exportTargetsFor } from "./src/export.ts";
import { canonicalUrl } from "./src/urlKey.ts";
import { APP_ROOT, COOKIE_PATH, DownloadService } from "./src/downloadService.ts";
import type { DownloadSummary } from "./src/downloadService.ts";
import { crossSiteRefusal, hostRefusal, isDownloadId } from "./src/guard.ts";
import { isDownloadableUrl, sanitiseOptions, type YtDlpOption } from "./src/options.ts";
import { serveFileDownload, serveStaticFile } from "./src/static.ts";
import { createZip, suggestZipName, zipTempPath } from "./src/zip.ts";

const STATIC_ROOT = join(APP_ROOT, "static");
const DB_PATH = join(APP_ROOT, "database", "downloads.sqlite3");

await Deno.mkdir(join(APP_ROOT, "database"), { recursive: true });

const db = new DatabaseService(DB_PATH);
db.initialize();
db.rekeyUrls(canonicalUrl);

const downloadService = new DownloadService();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

async function handleCookieStatus(): Promise<Response> {
  try {
    const stat = await Deno.stat(COOKIE_PATH);
    return json({ hasCookie: stat.isFile && stat.size > 0 });
  } catch {
    return json({ hasCookie: false });
  }
}

async function handleSaveCookie(request: Request): Promise<Response> {
  let body: { cookieText?: string };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const cookieText = body.cookieText;
  if (!cookieText || cookieText.trim().length === 0) {
    return json({ error: "Cookie text cannot be empty." }, 400);
  }

  if (!cookieText.trimStart().toLowerCase().startsWith("# netscape http cookie file")) {
    return json(
      {
        error: "This does not look like a valid Netscape cookie file. " +
          "Make sure you exported it with the correct browser extension.",
      },
      400,
    );
  }

  try {
    // This file holds live session cookies for whatever sites the person
    // exported them from — they are account credentials, not preferences. The
    // mode keeps them readable only by the user the service runs as. It has no
    // effect on Windows, where the containing directory's permissions govern.
    await Deno.writeTextFile(COOKIE_PATH, cookieText, { mode: 0o600 });
    return json({ success: true });
  } catch {
    // The underlying message names absolute paths; it goes to the log, not to
    // the caller.
    console.error("could not write the cookie file");
    return json({ error: "Could not save the cookie file." }, 500);
  }
}

async function handleDeleteCookie(): Promise<Response> {
  try {
    await Deno.remove(COOKIE_PATH);
  } catch {
    // already gone - fine
  }
  return json({ success: true });
}

async function handleDownload(url: URL): Promise<Response> {
  const videoUrl = url.searchParams.get("url");
  const id = url.searchParams.get("id");
  const optionsParam = url.searchParams.get("options");

  if (!videoUrl || !id) {
    return new Response("URL and ID are required", { status: 400 });
  }

  // The id becomes part of yt-dlp's output path; see src/guard.ts.
  if (!isDownloadId(id)) {
    return new Response("ID may only contain letters, digits and dashes", { status: 400 });
  }

  // yt-dlp is asked to fetch this. Anything that is not plainly an http(s) URL
  // is refused rather than passed along: a value beginning with a dash would be
  // read as another option, and a file: URL would ask it to read local disk.
  if (!isDownloadableUrl(videoUrl)) {
    return new Response("Only http and https URLs can be downloaded", { status: 400 });
  }

  // Options are checked against the allowlist in src/options.ts. They used to be
  // passed through verbatim, which let a caller name flags such as --exec and
  // run commands on this machine.
  let options: YtDlpOption[] = [];
  if (optionsParam) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(optionsParam);
    } catch {
      return new Response("options is not valid JSON", { status: 400 });
    }

    const sanitised = sanitiseOptions(parsed);

    if (!sanitised.ok) {
      return new Response(sanitised.error, { status: 400 });
    }

    options = sanitised.options;
  }

  // Keyed on a canonical form, so the same video reached by a different link
  // (a start time, a share tracker, youtu.be) is not downloaded twice.
  const key = canonicalUrl(videoUrl);
  const existing = db.getDownloadByUrl(key);
  if (existing && existing.filePaths.length > 0) {
    // A playlist URL can have many cached files; hand back every one that is
    // still on disk, not just the first.
    const existingFiles: string[] = [];
    for (const relativePath of existing.filePaths) {
      const absolutePath = join(APP_ROOT, relativePath);
      try {
        await Deno.stat(absolutePath);
        existingFiles.push(absolutePath);
      } catch {
        // This particular cached file is gone (manually deleted, etc.) -
        // skip it but still serve back whatever else is still there.
      }
    }

    if (existingFiles.length > 0) {
      downloadService.addProgress(
        id,
        `${existingFiles.length} file(s) already exist from previous download (${existing.downloadedAt})`,
      );
      downloadService.addProgress(id, "Preparing existing file(s) for download...");
      downloadService.setFilePaths(id, existingFiles);

      // The same "summary:{...}" a fresh download sends, so the page shows
      // every cached file and offers the zip just as after a real run.
      const summary: DownloadSummary = { succeeded: existingFiles.length, failed: [] };
      downloadService.addProgress(id, `summary:${JSON.stringify(summary)}`);
      downloadService.addProgress(id, "done");
      return json({ key });
    }

    downloadService.addProgress(
      id,
      `Warning: This URL was previously downloaded on ${existing.downloadedAt} but no cached files were found. Downloading again...`,
    );
  }

  // Fire and forget - progress streams over SSE via /progress.
  downloadService.startDownload(key, id, db, options);

  return json({ key });
}

function handleProgress(url: URL, signal: AbortSignal): Response {
  const id = url.searchParams.get("id");
  if (!isDownloadId(id)) return new Response("id is required", { status: 400 });

  const queue = downloadService.getProgressQueue(id);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      try {
        while (!signal.aborted) {
          if (queue.length > 0) {
            const message = queue.shift()!;
            controller.enqueue(encoder.encode(`data: ${message}\n\n`));
            if (message === "done" || message === "error") break;
          } else {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
      } catch {
        // client disconnected mid-stream - nothing to do
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    },
  });
}

async function handleFile(url: URL, request: Request): Promise<Response> {
  const id = url.searchParams.get("id");
  if (!isDownloadId(id)) return new Response("ID is required", { status: 400 });

  // A playlist download can produce more than one file; index picks which
  // one (see GET /files for the list). Defaults to the first, so existing
  // single-video callers keep working unchanged.
  const indexParam = url.searchParams.get("index");
  const index = indexParam ? Number(indexParam) : 0;

  const filePath = downloadService.getFilePaths(id)[index];
  if (!filePath) return new Response("File not found", { status: 404 });

  const fileName = filePath.split(/[\\/]/).pop() ?? "download";
  return await serveFileDownload(filePath, fileName, request);
}

/** Lists every file a (possibly multi-item) download produced, for the "Save" buttons. */
function handleFiles(url: URL): Response {
  const id = url.searchParams.get("id");
  if (!isDownloadId(id)) return new Response("id is required", { status: 400 });

  const files = downloadService.getFilePaths(id).map((filePath, index) => ({
    index,
    fileName: filePath.split(/[\\/]/).pop() ?? "download",
  }));
  return json({ files });
}

/**
 * Bundles every file a (playlist) download produced into a single .zip and
 * serves that instead of making the person click through one "Save" button
 * per video. Single-file downloads fall through to the plain file download
 * so a normal video doesn't get needlessly wrapped in an archive.
 */
async function handleZip(url: URL, request: Request): Promise<Response> {
  const id = url.searchParams.get("id");
  if (!isDownloadId(id)) return new Response("id is required", { status: 400 });

  const filePaths = downloadService.getFilePaths(id);
  if (filePaths.length === 0) return new Response("File not found", { status: 404 });

  if (filePaths.length === 1) {
    const filePath = filePaths[0];
    const fileName = filePath.split(/[\\/]/).pop() ?? "download";
    return await serveFileDownload(filePath, fileName, request);
  }

  const entries = filePaths.map((filePath) => ({
    path: filePath,
    name: filePath.split(/[\\/]/).pop() ?? "file",
  }));

  const zipPath = zipTempPath(APP_ROOT, id);
  try {
    await Deno.stat(zipPath);
  } catch {
    // Not built yet (or was cleared) - build it once; repeat clicks and
    // Range-resumed downloads reuse this same file.
    await createZip(entries, zipPath);
  }

  return await serveFileDownload(zipPath, suggestZipName(entries), request);
}

/* ─────────────────────────────────────────────
   Library: every file previously downloaded
───────────────────────────────────────────── */

const DOWNLOADS_ROOT = resolve(APP_ROOT, "downloads");

/**
 * Turns a DB-recorded relative path into an absolute one, or null if it would
 * land outside downloads/. The DB is ours, but a delete is irreversible, so the
 * library never touches a path it has not confirmed is inside that folder.
 */
function libraryPath(relativePath: string): string | null {
  const absolute = resolve(APP_ROOT, relativePath);
  return absolute.startsWith(DOWNLOADS_ROOT + SEPARATOR) ? absolute : null;
}

function fileIdParam(url: URL): number | null {
  const id = Number(url.searchParams.get("id"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function handleLibrary(): Promise<Response> {
  const items = [];
  for (const file of db.listFiles()) {
    const absolute = libraryPath(file.filePath);
    if (!absolute) continue;
    let size: number;
    try {
      const stat = await Deno.stat(absolute);
      if (!stat.isFile) continue;
      size = stat.size;
    } catch {
      continue; // recorded but no longer on disk
    }
    const name = basename(absolute);
    items.push({
      id: file.fileId,
      name,
      size,
      url: file.url,
      downloadedAt: file.downloadedAt,
      exportTargets: exportTargetsFor(name),
    });
  }
  return json({ items });
}

async function handleLibraryFile(url: URL, request: Request): Promise<Response> {
  const id = fileIdParam(url);
  const file = id ? db.getFile(id) : null;
  const absolute = file ? libraryPath(file.filePath) : null;
  if (!absolute) return new Response("File not found", { status: 404 });
  return await serveFileDownload(absolute, basename(absolute), request);
}

/**
 * A conversion runs for as long as ffmpeg takes - minutes, for a long video
 * that has to be re-encoded - so it runs as a job: the POST starts it and
 * returns at once, and the page polls GET /library/export/status for progress
 * and the result. Jobs live in memory and are forgotten a while after they
 * finish.
 */
interface ExportJob {
  state: "running" | "done" | "error";
  /** 0..1, or null while it cannot be measured (images, subtitles, start-up). */
  progress: number | null;
  id?: number;
  name?: string;
  error?: string;
}

const exportJobs = new Map<string, ExportJob>();
const FINISHED_JOB_TTL_MS = 10 * 60 * 1000;

function handleLibraryExport(url: URL): Response {
  const id = fileIdParam(url);
  const format = url.searchParams.get("format") ?? "";
  const file = id ? db.getFile(id) : null;
  const absolute = file ? libraryPath(file.filePath) : null;
  if (!file || !absolute) return json({ error: "File not found." }, 404);

  if (!exportTargetsFor(absolute).includes(format)) {
    return json({ error: "This file cannot be exported to that format." }, 400);
  }

  const jobId = crypto.randomUUID();
  const job: ExportJob = { state: "running", progress: null };
  exportJobs.set(jobId, job);

  exportFile(
    absolute,
    format,
    join(APP_ROOT, "downloads", "temp"),
    DOWNLOADS_ROOT,
    (fraction) => {
      job.progress = fraction;
    },
  )
    .then((result) => {
      if (result.ok) {
        job.id = db.appendFile(file.url, relative(APP_ROOT, result.outputPath));
        job.name = basename(result.outputPath);
        job.progress = 1;
        job.state = "done";
      } else {
        job.error = result.error;
        job.state = "error";
      }
    })
    .catch(() => {
      job.error = "The conversion failed unexpectedly.";
      job.state = "error";
    })
    .finally(() => {
      setTimeout(() => exportJobs.delete(jobId), FINISHED_JOB_TTL_MS);
    });

  return json({ job: jobId }, 202);
}

function handleExportStatus(url: URL): Response {
  const job = exportJobs.get(url.searchParams.get("job") ?? "");
  if (!job) return json({ error: "No such export." }, 404);
  return json(job);
}

async function handleLibraryDelete(url: URL): Promise<Response> {
  const id = fileIdParam(url);
  const file = id ? db.getFile(id) : null;
  if (!id || !file) return json({ error: "File not found." }, 404);

  const absolute = libraryPath(file.filePath);
  if (absolute) {
    try {
      await Deno.remove(absolute);
    } catch (err) {
      if (!(err instanceof Deno.errors.NotFound)) {
        console.error("could not delete a library file");
        return json({ error: "Could not delete the file from disk." }, 500);
      }
    }
  }

  db.deleteFile(id);
  return json({ success: true });
}

function handleError(url: URL): Response {
  const id = url.searchParams.get("id");
  if (!isDownloadId(id)) return new Response("id is required", { status: 400 });
  return new Response(downloadService.getErrorLog(id), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function refuse(reason: string): Response {
  return new Response(reason, { status: 403 });
}

function router(request: Request): Response | Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  // See src/guard.ts: loopback keeps other machines out, not other websites.
  const wrongHost = hostRefusal(request.headers, hostname, port);
  if (wrongHost) return refuse(wrongHost);

  // --- Static frontend -------------------------------------------------
  // Served whoever links to it; only the API below acts on anything.
  if (method === "GET") {
    if (pathname === "/") {
      return serveStaticFile(join(STATIC_ROOT, "index.html"), STATIC_ROOT);
    }
    if (
      pathname === "/favicon.ico" ||
      pathname === "/robots.txt" ||
      pathname.startsWith("/css/") ||
      pathname.startsWith("/js/")
    ) {
      // pathname is already URL-decoded and always starts with "/"
      return serveStaticFile(join(STATIC_ROOT, pathname.slice(1)), STATIC_ROOT);
    }
  }

  const crossSite = crossSiteRefusal(request.headers);
  if (crossSite) return refuse(crossSite);

  // --- API routes -----------------------------------------------------
  if (pathname === "/cookie/status" && method === "GET") return handleCookieStatus();
  if (pathname === "/cookie" && method === "POST") return handleSaveCookie(request);
  if (pathname === "/cookie" && method === "DELETE") return handleDeleteCookie();
  if (pathname === "/download" && method === "GET") return handleDownload(url);
  if (pathname === "/progress" && method === "GET") return handleProgress(url, request.signal);
  if (pathname === "/file" && method === "GET") return handleFile(url, request);
  if (pathname === "/files" && method === "GET") return handleFiles(url);
  if (pathname === "/zip" && method === "GET") return handleZip(url, request);
  if (pathname === "/error" && method === "GET") return handleError(url);
  if (pathname === "/library" && method === "GET") return handleLibrary();
  if (pathname === "/library/file" && method === "GET") return handleLibraryFile(url, request);
  if (pathname === "/library/export" && method === "POST") return handleLibraryExport(url);
  if (pathname === "/library/export/status" && method === "GET") return handleExportStatus(url);
  if (pathname === "/library/item" && method === "DELETE") return handleLibraryDelete(url);

  return new Response("Not found", { status: 404 });
}

const port = Number(Deno.env.get("APP_PORT") ?? "5476");

/**
 * Listen on the loopback interface unless told otherwise.
 *
 * This used to be "0.0.0.0" unconditionally, which put an unauthenticated
 * service that spawns processes on every interface of whatever network the
 * machine was attached to. There is still no authentication, so exposing it
 * has to be a deliberate act: set APP_HOST=0.0.0.0 to do it, and put something
 * in front of it that asks who is calling.
 */
const hostname = Deno.env.get("APP_HOST") ?? "127.0.0.1";

if (hostname !== "127.0.0.1" && hostname !== "localhost") {
  console.warn(
    `webdlp is listening on ${hostname}, which is reachable from other machines. ` +
      `It has no authentication and can run yt-dlp on this host.`,
  );
}

console.log(`webdlp listening on http://${hostname}:${port}`);
Deno.serve({ port, hostname }, router);
