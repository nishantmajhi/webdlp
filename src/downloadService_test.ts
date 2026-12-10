import { assertEquals } from "@std/assert";
import { finishedOutputs } from "./downloadService.ts";

Deno.test("only this run's files are taken from the temp folder, in order", () => {
  assertEquals(
    finishedOutputs(["run2_b.mp4", "run1_b.mp4", "run1_a.mp4", "run10_c.mp4", "other.txt"], "run1"),
    ["run1_a.mp4", "run1_b.mp4"],
  );
});

Deno.test("a download yt-dlp did not finish is not taken as a finished file", () => {
  // When a transfer fails, yt-dlp leaves what it had in "<name>.part" (and,
  // for fragmented formats, "<name>.part-FragN" pieces and a "<name>.ytdl"
  // state file) so that --continue can resume it. Seen with yt-dlp itself
  // against a server that drops the connection partway: it left
  // "<id>_clip.mp4.part" and exited 1.
  assertEquals(
    finishedOutputs(
      [
        "run1_clip.mp4.part",
        "run1_clip.f137.mp4.part-Frag3",
        "run1_clip.f137.mp4.ytdl",
        "run1_clip.f140.m4a.PART",
        "run1_done.mp4",
        "run1_done.en.vtt",
      ],
      "run1",
    ),
    ["run1_done.en.vtt", "run1_done.mp4"],
  );
});
