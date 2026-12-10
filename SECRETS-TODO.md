# Secrets to deal with

## `cookie.txt`: live Google/YouTube session cookies

`webdlp.zip` (2026-11-22) contained `cookie.txt`, a yt-dlp cookie export
holding live Google session cookies (`__Secure-3PSID` and similar). Anyone
holding them can act as that Google account until the session ends.

- **Where it is now:** copied into this folder on 2026-11-28 at the author's
  request, so the app keeps using it. The original is still inside
  `D:\manis\Downloads\Done\webdlp.zip` and its extracted copy under
  `D:\dev-tools\scratch\done-2026-11-28\webdlp\`.
- **Not in git:** `.gitignore` lists `cookie.txt`, and it has never been
  committed to this repository (`git log --all -- cookie.txt` is empty).
- **Not used:** no Claude session read its values or ran a download with it.
- **What to do:** if the file, or the zip, was ever shared, uploaded or synced
  anywhere, sign that session out (Google Account → Security → Your devices) so
  the cookies stop working, and export a fresh file. Otherwise, delete it from
  Preferences → Account when you no longer need it, and delete the zip's
  copy along with the scratch folder.

## `.env`

Holds only `APP_PORT`. Not a secret; tracked as before.
