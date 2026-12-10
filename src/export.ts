// export.ts
//
// Converting a downloaded file into another format with ffmpeg, for the
// library's "Export as" menu.
//
// Like src/options.ts this is an allowlist: the request names a target format,
// and only formats listed here for the source file's kind are accepted. The
// ffmpeg arguments are fixed per target - nothing from the request reaches the
// command line except as the choice of which fixed list to use. Input and
// output paths are absolute paths this server built itself, so neither can
// begin with a dash.

import { basename, extname, join } from "node:path";

type Kind = "video" | "audio" | "subtitle" | "image";

const KIND_BY_EXTENSION: Record<string, Kind> = {
  mp4: "video",
  mkv: "video",
  webm: "video",
  mov: "video",
  avi: "video",
  flv: "video",
  mp3: "audio",
  m4a: "audio",
  opus: "audio",
  ogg: "audio",
  aac: "audio",
  flac: "audio",
  wav: "audio",
  vtt: "subtitle",
  srt: "subtitle",
  ass: "subtitle",
  webp: "image",
  jpg: "image",
  jpeg: "image",
  png: "image",
};

const TARGETS_BY_KIND: Record<Kind, string[]> = {
  video: ["mp4", "mkv", "webm", "mp3", "m4a", "opus", "flac", "wav"],
  audio: ["mp3", "m4a", "opus", "flac", "wav"],
  subtitle: ["srt", "vtt", "ass"],
  image: ["jpg", "png", "webp"],
};

/**
 * The ffmpeg arguments (between the input and the output path) to try for a
 * target, in order. Where a stream copy can work it is tried first, because it
 * takes seconds where re-encoding a long video takes minutes; when the copy is
 * refused (the codecs do not fit the container) the re-encode runs instead.
 */
const ATTEMPTS_BY_TARGET: Record<string, string[][]> = {
  mp4: [
    ["-map", "0:V:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart"],
    [
      "-map", "0:V:0", "-map", "0:a:0?",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
    ],
  ],
  // Matroska takes any audio/video codec, so a re-pack nearly always works -
  // but only audio, video and subtitle streams: yt-dlp's MP4s carry a data
  // stream that made "-map 0" fail and fall through to a full re-encode.
  // "0:V" is video other than embedded cover art, which would otherwise
  // become a stray second video track. mov_text subtitles cannot be copied
  // into MKV, so the second try converts subtitles to SRT.
  mkv: [
    ["-map", "0:V", "-map", "0:a?", "-map", "0:s?", "-c", "copy"],
    ["-map", "0:V", "-map", "0:a?", "-map", "0:s?", "-c", "copy", "-c:s", "srt"],
    ["-map", "0:V:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k"],
  ],
  webm: [
    ["-map", "0:V:0", "-map", "0:a:0?", "-c", "copy"],
    [
      "-map", "0:V:0", "-map", "0:a:0?",
      "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "32", "-row-mt", "1",
      "-c:a", "libopus", "-b:a", "160k",
    ],
  ],
  mp3: [["-vn", "-c:a", "libmp3lame", "-q:a", "2"]],
  m4a: [["-vn", "-c:a", "copy"], ["-vn", "-c:a", "aac", "-b:a", "192k"]],
  opus: [["-vn", "-c:a", "copy"], ["-vn", "-c:a", "libopus", "-b:a", "160k"]],
  flac: [["-vn", "-c:a", "flac"]],
  wav: [["-vn", "-c:a", "pcm_s16le"]],
  srt: [[]],
  vtt: [[]],
  ass: [[]],
  jpg: [["-q:v", "2"]],
  png: [[]],
  webp: [["-quality", "90"]],
};

function extensionOf(fileName: string): string {
  return extname(fileName).slice(1).toLowerCase();
}

/** The formats a file can be exported to - never including the one it is already in. */
export function exportTargetsFor(fileName: string): string[] {
  const ext = extensionOf(fileName);
  const kind = KIND_BY_EXTENSION[ext];
  if (!kind) return [];
  // jpeg and jpg are the same format; do not offer one as a conversion of the other.
  const same = ext === "jpeg" ? "jpg" : ext;
  return TARGETS_BY_KIND[kind].filter((t) => t !== same);
}

export function ffmpegAttempts(target: string): string[][] {
  return ATTEMPTS_BY_TARGET[target] ?? [];
}

/** "<dir>/<name>.<target>", or "<name> (2).<target>" and so on when that is taken. */
async function unusedPath(dir: string, sourceName: string, target: string): Promise<string> {
  const stem = basename(sourceName, extname(sourceName));
  for (let n = 1; ; n++) {
    const candidate = join(dir, n === 1 ? `${stem}.${target}` : `${stem} (${n}).${target}`);
    try {
      await Deno.stat(candidate);
    } catch {
      return candidate;
    }
  }
}

export type ExportResult = { ok: true; outputPath: string } | { ok: false; error: string };

/**
 * The input's length in seconds, from the "Duration: 00:03:21.45" line ffmpeg
 * prints about its input. null when there is none (an image or a subtitle
 * file reports "N/A"), in which case progress cannot be measured.
 */
export function parseDuration(stderr: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  if (!m) return null;
  const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return seconds > 0 ? seconds : null;
}

/**
 * How far through the input ffmpeg has got, in seconds, from one line of its
 * `-progress` output ("out_time_us=12345678"). null for any other line, and
 * for the "N/A" ffmpeg prints before it has written anything.
 */
export function parseProgressSeconds(line: string): number | null {
  const m = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
  // out_time_ms is also in microseconds; ffmpeg kept the old name for compatibility.
  return m ? Number(m[1]) / 1_000_000 : null;
}

/** Fraction done, 0..1, or null while it cannot be measured. */
export type ProgressCallback = (fraction: number | null) => void;

/** Runs ffmpeg once, reporting progress as it goes. Resolves with success and stderr. */
async function runFfmpeg(
  args: string[],
  onProgress: ProgressCallback,
): Promise<{ success: boolean; stderr: string }> {
  const child = new Deno.Command("ffmpeg", { args, stdout: "piped", stderr: "piped" }).spawn();

  let stderr = "";
  let duration: number | null = null;

  const readLines = async (stream: ReadableStream<Uint8Array>, onLine: (line: string) => void) => {
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of stream) {
      buffered += decoder.decode(chunk, { stream: true });
      const lines = buffered.split(/\r?\n|\r/);
      buffered = lines.pop() ?? "";
      lines.forEach(onLine);
    }
    if (buffered) onLine(buffered);
  };

  await Promise.all([
    readLines(child.stderr, (line) => {
      // Keep only the tail: on failure the reason is at the end, and ffmpeg at
      // info level can say a lot before it.
      stderr = (stderr + line + "\n").slice(-8000);
      if (duration === null) duration = parseDuration(line);
    }),
    readLines(child.stdout, (line) => {
      const seconds = parseProgressSeconds(line);
      if (seconds !== null && duration) onProgress(Math.min(1, seconds / duration));
    }),
  ]);

  const status = await child.status;
  return { success: status.success, stderr };
}

/**
 * Converts sourcePath into target, writing into tempDir first and moving the
 * finished file into outputDir, so a half-written file is never visible in the
 * library. The caller must already have checked target against
 * exportTargetsFor.
 */
export async function exportFile(
  sourcePath: string,
  target: string,
  tempDir: string,
  outputDir: string,
  onProgress: ProgressCallback = () => {},
): Promise<ExportResult> {
  const attempts = ffmpegAttempts(target);
  if (attempts.length === 0) return { ok: false, error: "Unsupported format." };

  await Deno.mkdir(tempDir, { recursive: true });
  const tempPath = join(tempDir, `export_${crypto.randomUUID()}.${target}`);

  let lastError = "";
  for (const middle of attempts) {
    // Info level prints the input's Duration, which progress is measured
    // against; -progress writes machine-readable progress to stdout.
    const args = [
      "-hide_banner", "-nostats", "-loglevel", "info", "-progress", "pipe:1", "-y",
      "-i", sourcePath, ...middle, tempPath,
    ];
    onProgress(null); // a retry starts over
    let result: { success: boolean; stderr: string };
    try {
      result = await runFfmpeg(args, onProgress);
    } catch {
      return { ok: false, error: "ffmpeg could not be started. Is it installed and on PATH?" };
    }

    if (result.success) {
      onProgress(1);
      const outputPath = await unusedPath(outputDir, basename(sourcePath), target);
      await Deno.rename(tempPath, outputPath);
      return { ok: true, outputPath };
    }

    lastError = result.stderr.trim();
    try {
      await Deno.remove(tempPath);
    } catch {
      // ffmpeg may have failed before creating it
    }
  }

  console.error(`ffmpeg export to ${target} failed:\n${lastError}`);
  return { ok: false, error: `Could not convert this file to ${target.toUpperCase()}.` };
}
