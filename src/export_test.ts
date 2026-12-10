import { assertEquals } from "@std/assert";
import { exportTargetsFor, ffmpegAttempts, parseDuration, parseProgressSeconds } from "./export.ts";

Deno.test("a video can be exported to other video and audio formats, not its own", () => {
  const targets = exportTargetsFor("Some video.webm");
  assertEquals(targets.includes("webm"), false);
  assertEquals(targets.includes("mp4"), true);
  assertEquals(targets.includes("mp3"), true);
});

Deno.test("an audio file is never offered a video container", () => {
  const targets = exportTargetsFor("track.MP3");
  assertEquals(targets, ["m4a", "opus", "flac", "wav"]);
});

Deno.test("jpeg is treated as jpg", () => {
  assertEquals(exportTargetsFor("cover.jpeg"), ["png", "webp"]);
});

Deno.test("unknown file kinds have nothing to export to", () => {
  assertEquals(exportTargetsFor("archive.zip"), []);
  assertEquals(exportTargetsFor("no-extension"), []);
});

Deno.test("every offered target has ffmpeg arguments", () => {
  for (const name of ["a.mp4", "a.mp3", "a.vtt", "a.png"]) {
    for (const target of exportTargetsFor(name)) {
      assertEquals(ffmpegAttempts(target).length > 0, true, `${target} has no attempts`);
    }
  }
});

Deno.test("an unlisted target has no ffmpeg arguments", () => {
  assertEquals(ffmpegAttempts("exe"), []);
  assertEquals(ffmpegAttempts("-f"), []);
});

Deno.test("the input's duration is read from ffmpeg's banner", () => {
  assertEquals(parseDuration("  Duration: 00:03:21.50, start: 0.000000, bitrate: 412 kb/s"), 201.5);
  assertEquals(parseDuration("  Duration: 01:00:00.00, start: 0.000000"), 3600);
});

Deno.test("an input with no duration has no measurable progress", () => {
  assertEquals(parseDuration("  Duration: N/A, bitrate: N/A"), null);
  assertEquals(parseDuration("  Duration: 00:00:00.00, start: 0.000000"), null);
  assertEquals(parseDuration("Stream #0:0: Video: av1"), null);
});

Deno.test("progress lines give seconds processed", () => {
  assertEquals(parseProgressSeconds("out_time_us=12500000"), 12.5);
  assertEquals(parseProgressSeconds("out_time_ms=12500000"), 12.5);
  assertEquals(parseProgressSeconds("out_time_us=N/A"), null);
  assertEquals(parseProgressSeconds("progress=continue"), null);
});
