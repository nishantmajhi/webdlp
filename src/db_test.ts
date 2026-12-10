import { assertEquals } from "@std/assert";
import { DatabaseService } from "./db.ts";
import { canonicalUrl } from "./urlKey.ts";

const CANONICAL = "https://www.youtube.com/watch?v=ZSmA4eSYURU";

Deno.test("re-keying merges two links to the same video into one record", () => {
  const db = new DatabaseService(":memory:");
  db.initialize();
  db.addDownload("a", `${CANONICAL}&t=3s`, ["downloads/video.mp4"]);
  db.addDownload("b", CANONICAL, ["downloads/video_2.mp4"]);

  db.rekeyUrls(canonicalUrl);

  assertEquals(db.getDownloadByUrl(`${CANONICAL}&t=3s`), null);
  assertEquals(db.getDownloadByUrl(CANONICAL)?.filePaths, [
    "downloads/video_2.mp4",
    "downloads/video.mp4",
  ]);
  assertEquals(db.listFiles().length, 2, "no file is lost or duplicated");
  db.close();
});

Deno.test("re-keying a link with no canonical twin just renames it", () => {
  const db = new DatabaseService(":memory:");
  db.initialize();
  db.addDownload("a", "https://youtu.be/ZSmA4eSYURU?si=xyz", ["downloads/video.mp4"]);

  db.rekeyUrls(canonicalUrl);

  assertEquals(db.getDownloadByUrl(CANONICAL)?.filePaths, ["downloads/video.mp4"]);
  db.close();
});

Deno.test("an exported copy is listed but is not what the URL downloads", () => {
  const db = new DatabaseService(":memory:");
  db.initialize();
  db.addDownload("a", CANONICAL, ["downloads/video.mp4"]);
  db.appendFile(CANONICAL, "downloads/video.mkv");

  assertEquals(db.getDownloadByUrl(CANONICAL)?.filePaths, ["downloads/video.mp4"]);
  assertEquals(db.listFiles().map((f) => f.filePath), ["downloads/video.mp4", "downloads/video.mkv"]);

  // Downloading the URL again replaces the download, and keeps the export.
  db.addDownload("b", CANONICAL, ["downloads/video_2.mp4"]);
  assertEquals(db.getDownloadByUrl(CANONICAL)?.filePaths, ["downloads/video_2.mp4"]);
  assertEquals(
    db.listFiles().map((f) => f.filePath).sort(),
    ["downloads/video.mkv", "downloads/video_2.mp4"],
  );
  db.close();
});
