# Code Review — webdlp

## 2026-11-28: the author's update, imported and reviewed

Branch `cleanup/2026-11-28`, nothing pushed. The author's working copy from
`webdlp.zip` (2026-11-22) was committed untouched first (`8df42d3`), so every
later commit is a reviewable change against it.

The update added a Downloads library with ffmpeg export, canonical link keys
for the download cache, a tabbed Preferences dialog, a fix for the quality
choices (plain `best` failed on YouTube), and three new test files. It removed
the Dockerfile and `docker-compose.yml`; the author confirmed that was
deliberate.

**Tests: 31 at import, 52 now, all passing.** Each bug below was first shown by
a test that failed against the imported code. None of the regression tests
compare against an "original" commit: they assert the fixed behaviour only, so
they survive the author's quick-push.

### Bugs fixed

| # | Bug | How it failed | Commit |
|---|---|---|---|
| 1 | The download `id` from the request became the start of yt-dlp's `-o` template, checked only for presence | `id=../x` put the file outside `downloads/temp`; `%(...)s` was expanded by yt-dlp. A way round the allowlist that exists to keep `-o` out of the request's hands | `c467bbf` |
| 2 | No check on where a request came from | Any website the person visited could replace `cookie.txt` (a `text/plain` POST needs no preflight, and the server parses any body as JSON), and start downloads and exports; a DNS-rebinding page could read the library and the files. Confirmed in a browser: a page on another origin is now refused with 403 and no cookie file is written | `767ce22` |
| 3 | Range requests | `bytes=-10` served the first eleven bytes instead of the last ten; a range ending past the file got 416 instead of being clamped | `25b7e69` |
| 4 | Half-finished transfers counted as downloads | yt-dlp leaves `<name>.part` when a transfer fails (checked with yt-dlp against a server that drops the connection). The move step took every file with the run's id, so the truncated `.part` was recorded, offered as "Download complete" and served from the cache on the next request | `ad80e1c` |

### Other changes

- `29bc9b3` `@std/assert` moved into an import map, so `deno lint` passes and
  `deno outdated` can see it (1.0.19, current). `static/` (browser code) is
  excluded from Deno's lint rules.
- `4d02544` `src/server_test.ts`: the real server, started in a throwaway
  folder with a copy of `static/`. It never sees the real database (the server
  rewrites it at startup), downloads or cookie file.
- `2194967` Web pass: `overscroll-behavior: none` on `html, body`; a meta
  description, `noindex, nofollow`, and a disallow-all `robots.txt`. Treated as
  a private tool rather than a public site, so no sitemap, canonical or social
  tags. No Pages demo: it is a server app.
- `a841e93` Tidy: comments that only told the history (the .NET and ASP.NET
  originals, fixed-bug stories), a direct run command missing `ffmpeg` from
  `--allow-run`, `console.debug` of every yt-dlp line, and `.gitignore` gaps
  (`downloads/temp/*` and extensionless files were not ignored).
- `bde3f6e` `SECRETS-TODO.md` for `cookie.txt`.
- README rewritten from the code.

`deno install`, `cache`, `check`, `lint` and `test` are warning-free.

### Checked by hand

Against a throwaway instance (no cookie file) in the in-app browser: the page
loads, the cookie prompt appears, a real yt-dlp download of a local test clip
runs to "Download complete - ready to save", the Save button's range probe gets
206, Export to MP3 completes and appears in the library, delete works, and a
page on another origin is refused. The page looks as before.

### Left alone, for the author to decide

These are behaviour or design questions, not clear bugs, so they are recorded
rather than changed.

1. **A cached download ignores the options.** Download a video, then ask for
   the same link in Audio only mode, and the cached MP4 comes back. The cache is
   keyed on the link alone. Either key it on the mode and format too, or check
   the cached files' kind before using them.
2. **Two preferences do nothing.** Files → Interrupted downloads ("Resume",
   `--continue`) and Existing files (`--no-overwrites`) cannot take effect:
   every click gets a fresh id, so yt-dlp writes to a fresh temp name, and
   moving into `downloads/` adds a timestamp on a name clash. Partial `.part`
   files are now left in `downloads/temp` (fix 4) and are never resumed or
   cleaned up; making resume work, or deleting them, is a design choice.
3. **Two downloads of one link at once.** The second run's record replaces the
   first's file list, so the first run's files stay on disk but drop out of the
   library.
4. **An export whose source is deleted meanwhile.** If it was the link's last
   file, the link's record goes with it, the export's insert fails its foreign
   key, and the converted file is left in `downloads/` unlisted.
5. **Range responses read to the end of the file** after the requested bytes
   have been sent, until the client disconnects. Harmless, but wasteful on
   large files.
6. The author's own source files are not `deno fmt` clean (`src/export.ts` is
   hand-aligned on purpose). Only new files were formatted.

### Notes for whoever is next

- Run the suite with `deno task test`; it needs no yt-dlp or network. To try
  the app by hand without touching the real data, copy `static/` into an empty
  folder and start `main.ts` from there: everything is relative to the working
  directory.
- `cookie.txt` in this folder holds the author's live Google session. Never
  run a download from this folder for testing; it would use that session.

---

## Earlier history

### 2026-10-02: licence and CI

`LICENSE` is the author's personal-use licence, the same in every project apart
from the year. `.github/workflows/ci.yml` runs `deno task check` and
`deno task test` on Ubuntu.

### 2026-09-05: first review and fixes

The first review found client-supplied yt-dlp flags passed through verbatim
(remote code execution), the server listening on `0.0.0.0`, URLs that could be
read as flags, the cookie file written with default permissions, cookie errors
returning absolute paths, and static serving that was safe only by accident.
All were fixed on `cleanup/2026-09-05`: the option allowlist in
`src/options.ts`, loopback by default, the URL scheme check and `--`
separator, mode `0600`, generic error messages, and a resolved-path
containment check. The exploit attempts (`--exec`, `--config-location`, `-o`,
`file://`, encoded `../`) were each tried against the running server and
refused.

Still open from that review: no authentication, no cap on concurrent
downloads, and yt-dlp output parsed with regexes. Its note about
`docker-compose.yml` no longer applies: Docker support was removed in the
author's 2026-11-22 update.
