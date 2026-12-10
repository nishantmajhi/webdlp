# webdlp

A browser front end for [yt-dlp](https://github.com/yt-dlp/yt-dlp). You paste a
link, choose video or audio and a quality, and press Start Download; the server
runs yt-dlp, the page follows its progress, and the finished file is one click
away. Everything you have downloaded stays in a Downloads panel, where it can be
saved again, converted to another format, or deleted.

It runs on your own machine and is meant to be used by you, from your own
browser. Written in Deno, with no third-party packages at run time.

---

## What it does

- **Downloads with yt-dlp, with the options as switches.** Video or audio only,
  quality, subtitles, metadata and thumbnail embedding, SponsorBlock, rate
  limits and more, grouped in a Preferences dialog and remembered in the
  browser. The server accepts only the options that dialog offers (see the
  security section).
- **Follows progress live.** yt-dlp's output is streamed to the page over
  server-sent events and shown as steps, a progress bar and, for YouTube, the
  video's thumbnail. A playlist shows which item it is on.
- **Keeps going past a bad playlist item.** One private or region-blocked video
  does not stop the rest; the failures are listed together at the end, and the
  files that did download are offered as one zip.
- **Remembers what it has already fetched.** Downloads are recorded in SQLite
  under a canonical form of the link, so the same YouTube video reached through
  `youtu.be`, a start time or a share tracker is served from disk instead of
  being downloaded again. A playlist remembers every file it produced.
- **Converts downloaded files.** The Downloads panel's Export menu converts a
  file with ffmpeg: video to MP4, MKV or WebM, or to audio; audio to MP3, M4A,
  Opus, FLAC or WAV; subtitles and images between their common formats. Where a
  stream copy works it is used, because it takes seconds rather than minutes.
- **Carries cookies when a site needs them.** Age-restricted or members-only
  videos work if you paste an exported cookie file into Preferences → Account.

---

## What it needs

- [Deno](https://deno.com) 2.2 or later (the database uses Deno's built-in
  `node:sqlite`).
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) on `PATH`.
- [ffmpeg](https://ffmpeg.org) on `PATH`. yt-dlp uses it to merge video and
  audio and to embed subtitles and metadata, and the Export menu uses it to
  convert.

`setup.sh` (Linux and macOS) and `setup.ps1` (Windows) install all three.

The page loads its icons from the jsDelivr CDN, so without internet access the
icons are missing; everything else is served locally.

---

## Running it

From the project folder:

```sh
deno task start      # http://127.0.0.1:5476
```

The server works relative to the folder it is started in: `static/` is the
page, `database/downloads.sqlite3` the download history, `downloads/` the
finished files and `cookie.txt` the cookie file, all created as needed.

| Setting | Default | |
| --- | --- | --- |
| `APP_PORT` | `5476` | Set in `.env`, which `deno task start` reads |
| `APP_HOST` | `127.0.0.1` | See the security section before changing it |

Other tasks:

```sh
deno task dev        # restart on change
deno task check      # type check
deno task test       # the test suite
```

---

## Where things are

```
main.ts                 The server: routing and request handling
src/guard.ts            Which requests are answered at all (host, origin, download id)
src/options.ts          The yt-dlp options this server will run, and their values
src/downloadService.ts  Running yt-dlp, streaming its output, collecting the files
src/db.ts               The record of what has been downloaded (SQLite)
src/urlKey.ts           The canonical form of a link that downloads are remembered by
src/export.ts           Converting a downloaded file to another format (ffmpeg)
src/static.ts           Static files, and file downloads with Range support
src/zip.ts              Bundling a playlist into one zip (stored, not compressed)
static/                 The page: index.html, css/, js/
setup.sh, setup.ps1     Install Deno, yt-dlp and ffmpeg
```

Tests sit next to the code they test, as `src/*_test.ts`.

---

## The security model, and why it is shaped this way

This program takes input from a browser and uses it to run other programs.
There is **no authentication**: anyone who can make requests to it can make
this machine download things and can read and delete what is in `downloads/`.
So the design is about who can make requests at all, and what a request can
make yt-dlp do.

### It listens on loopback, and only answers its own page

`APP_HOST` defaults to `127.0.0.1`, which keeps other machines out. Other
websites are a different problem: every page you open runs in a browser that
can reach `127.0.0.1`. So `src/guard.ts` also:

- refuses any request whose `Host` header is not this server's loopback address
  and port, which stops a site that re-points its own domain at `127.0.0.1`
  (DNS rebinding) from reading the API;
- refuses API requests the browser labels as coming from another site
  (`Sec-Fetch-Site`, or an `Origin` that is not this server), so a page you
  visit cannot start downloads, start conversions or replace the cookie file.
  The page itself and its assets are served to anyone, so following a link to
  the app still works. Requests that carry neither header, such as `curl`, are
  let through: they are not coming from a browser tab.

Setting `APP_HOST=0.0.0.0` exposes the server to the network, and it prints a
warning when you do. The host check is then skipped, because it can
legitimately be reached under any name; the cross-site check still applies. Do
not do this without putting something in front of it that asks who is calling.

The page also carries `noindex, nofollow` and `robots.txt` disallows
everything, so an exposed instance is not invited into search results.

### Options come from an allowlist, never from the request

`src/options.ts` names every flag this server will pass to yt-dlp and
constrains every value. Anything else is a 400. yt-dlp is not a program you can
safely hand arbitrary flags to:

| Flag | What it gives away |
|---|---|
| `--exec` | Runs a shell command after each download |
| `--config-location` | Loads a config file, which may itself contain `--exec` |
| `--batch-file`, `--load-info-json` | Reads any file the process can read |
| `-o`, `--paths` | Writes anywhere the process can write |

Deno's `--allow-run=yt-dlp,ffmpeg` does not help with these: it restricts which
programs *this* server may start, and `--exec` makes yt-dlp do the starting.

**Adding an option means adding it in two places**: the control in
`static/index.html` and the entry in `ALLOWED_OPTIONS`, plus a case in
`src/options_test.ts`. A test checks that every quality the page offers is one
the allowlist accepts.

The download id the page sends is part of yt-dlp's output path, so it is held
to letters, digits and dashes; a `../` or a `%(...)s` in it is refused.

### The URL is checked and then passed positionally

Only `http` and `https` are accepted, and the URL goes after a `--` separator,
so yt-dlp cannot read it as a flag even if the check were wrong.

### Export runs fixed ffmpeg commands

The request chooses a target format, and only formats listed for the file's
kind are accepted. The ffmpeg arguments for each are fixed in `src/export.ts`;
nothing from the request reaches the command line.

### Cookies are credentials

The file saved through Preferences → Account holds live session cookies for
whatever sites you exported them from. It is written with mode `0600` (which
has no effect on Windows) and the same panel has a button to remove it. Treat
it the way you would treat a saved password, and remove it when you are done.
It is gitignored.

---

## Testing

```sh
deno task test
```

52 tests, none needing yt-dlp, ffmpeg or the internet:

| File | Tests | Covers |
| --- | --- | --- |
| `src/options_test.ts` | 14 | The allowlist: every dangerous flag refused, values checked, the page's choices accepted |
| `src/server_test.ts` | 12 | The real server, run in a throwaway folder: static files, cookies, the library, Range requests, refusal of bad ids, cross-site requests and foreign `Host` headers |
| `src/export_test.ts` | 9 | Which formats a file can be converted to, and reading ffmpeg's progress |
| `src/guard_test.ts` | 6 | The host, origin and download-id checks on their own |
| `src/urlKey_test.ts` | 5 | Which links count as the same video |
| `src/db_test.ts` | 3 | Re-keying old records, and keeping exported copies apart from downloads |
| `src/downloadService_test.ts` | 2 | Which files yt-dlp left behind count as finished downloads |
| `src/static_test.ts` | 1 | Parsing `Range` headers |

`src/server_test.ts` starts `main.ts` as a child process in a temporary folder
with a copy of `static/`, so it never touches the real `database/`,
`downloads/` or `cookie.txt`. That is why the test task needs network, run,
write and env permissions.

What the suite does not cover is yt-dlp itself, against real sites. A green
suite means the boundary holds and the server behaves, not that every site
downloads.

CI (`.github/workflows/ci.yml`) runs `deno task check` and `deno task test` on
Ubuntu.

---

## Known gaps

- **No authentication.** Loopback plus the origin checks keep other machines
  and other websites out; any program running on this machine can still use it.
- **No cap on concurrent downloads.** Each request starts a yt-dlp process.
- **yt-dlp's output is read as text.** Progress and per-item errors are parsed
  from yt-dlp's human-readable lines, which a yt-dlp release could reword.
- **Progress and export jobs live in memory**, so restarting the server loses
  anything still running.

---

## Licence

Source-available under a personal-use licence; this is not open source. You may
use, study and modify it for your own personal, non-commercial use, but you may
not use it commercially or share or publish it, in its original form or
modified. See [LICENSE](LICENSE) for the full terms.
