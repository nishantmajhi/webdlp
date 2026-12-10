// End-to-end tests against the real server.
//
// main.ts is run as a child process in a throwaway directory holding a copy of
// static/, so it creates its own database and never touches the real
// database/, downloads/ or cookie.txt. Nothing here needs yt-dlp, ffmpeg or a
// network beyond the loopback interface.

import { assert, assertEquals } from "@std/assert";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseService } from "./db.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const MAIN = join(PROJECT_ROOT, "main.ts");

export interface TestServer {
  base: string;
  port: number;
  dir: string;
  stop(): Promise<void>;
}

async function copyDir(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyDir(source, target);
    else await Deno.copyFile(source, target);
  }
}

function freePort(): number {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  listener.close();
  return port;
}

/**
 * Starts main.ts in a fresh directory. `prepare` runs first, with the
 * directory, so a test can lay down a database or downloaded files.
 */
export async function startServer(
  prepare?: (dir: string) => void | Promise<void>,
): Promise<TestServer> {
  const dir = await Deno.makeTempDir({ prefix: "webdlp-test-" });
  await copyDir(join(PROJECT_ROOT, "static"), join(dir, "static"));
  await Deno.mkdir(join(dir, "downloads", "temp"), { recursive: true });
  if (prepare) await prepare(dir);

  const port = freePort();
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-net",
      "--allow-read",
      "--allow-write",
      "--allow-env",
      "--allow-run=yt-dlp,ffmpeg",
      MAIN,
    ],
    cwd: dir,
    env: { APP_PORT: String(port), APP_HOST: "127.0.0.1" },
    stdout: "null",
    stderr: "piped",
  }).spawn();

  let stderr = "";
  const drained = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) stderr += decoder.decode(chunk, { stream: true });
  })();

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      const res = await fetch(`${base}/`);
      await res.body?.cancel();
      break;
    } catch {
      if (Date.now() > deadline) {
        child.kill();
        await child.status;
        await drained;
        throw new Error(`the server did not start:\n${stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  return {
    base,
    port,
    dir,
    async stop() {
      child.kill();
      await child.status;
      await drained;
      // Windows can hold the SQLite file for a moment after the process exits.
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          await Deno.remove(dir, { recursive: true });
          return;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    },
  };
}

/**
 * Sends one request over a raw socket, so headers that fetch() will not let a
 * caller choose (Host) can be set. Returns the status code.
 */
export async function rawStatus(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
): Promise<number> {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  try {
    const lines = [`${method} ${path} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
    lines.push("Connection: close", "", "");
    await conn.write(new TextEncoder().encode(lines.join("\r\n")));

    const buffer = new Uint8Array(1024);
    const read = await conn.read(buffer);
    const head = new TextDecoder().decode(buffer.subarray(0, read ?? 0));
    const status = /^HTTP\/1\.1 (\d{3})/.exec(head);
    if (!status) throw new Error(`not an HTTP response: ${head}`);
    return Number(status[1]);
  } finally {
    conn.close();
  }
}

Deno.test("the page and its assets are served", async () => {
  const server = await startServer();
  try {
    const page = await fetch(`${server.base}/`);
    assertEquals(page.status, 200);
    assert(page.headers.get("content-type")?.startsWith("text/html"));
    assert((await page.text()).includes('id="format-select"'));

    for (const asset of ["/css/style.css", "/js/script.js", "/js/library.js", "/favicon.ico"]) {
      const res = await fetch(`${server.base}${asset}`);
      await res.body?.cancel();
      assertEquals(res.status, 200, asset);
    }

    const missing = await fetch(`${server.base}/main.ts`);
    await missing.body?.cancel();
    assertEquals(missing.status, 404, "only static/ is served");

    const escape = await fetch(`${server.base}/css/..%2f..%2fmain.ts`);
    await escape.body?.cancel();
    assertEquals(escape.status, 404, "an encoded ../ cannot leave static/");
  } finally {
    await server.stop();
  }
});

Deno.test("a fresh server has an empty library and no cookie", async () => {
  const server = await startServer();
  try {
    assertEquals(await (await fetch(`${server.base}/library`)).json(), { items: [] });
    assertEquals(await (await fetch(`${server.base}/cookie/status`)).json(), { hasCookie: false });
  } finally {
    await server.stop();
  }
});

Deno.test("a cookie file is saved, reported and removed", async () => {
  const server = await startServer();
  try {
    const refused = await fetch(`${server.base}/cookie`, {
      method: "POST",
      body: JSON.stringify({ cookieText: "not a cookie file" }),
    });
    assertEquals(refused.status, 400);
    await refused.body?.cancel();

    const saved = await fetch(`${server.base}/cookie`, {
      method: "POST",
      body: JSON.stringify({ cookieText: "# Netscape HTTP Cookie File\n" }),
    });
    assertEquals(await saved.json(), { success: true });
    assertEquals(await (await fetch(`${server.base}/cookie/status`)).json(), { hasCookie: true });

    const removed = await fetch(`${server.base}/cookie`, { method: "DELETE" });
    assertEquals(await removed.json(), { success: true });
    assertEquals(await (await fetch(`${server.base}/cookie/status`)).json(), { hasCookie: false });
  } finally {
    await server.stop();
  }
});

Deno.test("a download request is checked before anything runs", async () => {
  const server = await startServer();
  try {
    const cases: [string, number][] = [
      ["/download?id=abc", 400],
      ["/download?url=https%3A%2F%2Fexample.com%2F", 400],
      ["/download?url=file%3A%2F%2F%2Fetc%2Fpasswd&id=abc", 400],
      ["/download?url=--exec%3Dcalc&id=abc", 400],
      [
        `/download?url=https%3A%2F%2Fexample.com%2F&id=abc&options=${
          encodeURIComponent(JSON.stringify([{ arg: "--exec", value: "calc" }]))
        }`,
        400,
      ],
      ["/download?url=https%3A%2F%2Fexample.com%2F&id=abc&options=%7Bnot-json", 400],
    ];
    for (const [path, expected] of cases) {
      const res = await fetch(`${server.base}${path}`);
      await res.body?.cancel();
      assertEquals(res.status, expected, path);
    }
  } finally {
    await server.stop();
  }
});

Deno.test("a recorded file is listed, served and deleted from the library", async () => {
  const bytes = new Uint8Array(100).map((_, i) => i);
  const server = await startServer(async (dir) => {
    await Deno.mkdir(join(dir, "database"), { recursive: true });
    await Deno.writeFile(join(dir, "downloads", "clip.mp4"), bytes);
    const db = new DatabaseService(join(dir, "database", "downloads.sqlite3"));
    db.initialize();
    db.addDownload("seed", "https://example.com/clip", [join("downloads", "clip.mp4")]);
    db.close();
  });
  try {
    const { items } = await (await fetch(`${server.base}/library`)).json();
    assertEquals(items.length, 1);
    assertEquals(items[0].name, "clip.mp4");
    assertEquals(items[0].size, 100);
    assert(items[0].exportTargets.includes("mp3"));

    const whole = await fetch(`${server.base}/library/file?id=${items[0].id}`);
    assertEquals(whole.status, 200);
    assertEquals(new Uint8Array(await whole.arrayBuffer()), bytes);

    const part = await fetch(`${server.base}/library/file?id=${items[0].id}`, {
      headers: { Range: "bytes=10-19" },
    });
    assertEquals(part.status, 206);
    assertEquals(part.headers.get("content-range"), "bytes 10-19/100");
    assertEquals(new Uint8Array(await part.arrayBuffer()), bytes.subarray(10, 20));

    const deleted = await fetch(`${server.base}/library/item?id=${items[0].id}`, {
      method: "DELETE",
    });
    assertEquals(await deleted.json(), { success: true });
    assertEquals(await (await fetch(`${server.base}/library`)).json(), { items: [] });
    let onDisk = true;
    try {
      await Deno.stat(join(server.dir, "downloads", "clip.mp4"));
    } catch {
      onDisk = false;
    }
    assertEquals(onDisk, false, "delete removes the file from disk");
  } finally {
    await server.stop();
  }
});

Deno.test("unknown routes and methods are 404", async () => {
  const server = await startServer();
  try {
    for (const [method, path] of [["GET", "/nope"], ["PUT", "/cookie"], ["POST", "/library"]]) {
      const res = await fetch(`${server.base}${path}`, { method });
      await res.body?.cancel();
      assertEquals(res.status, 404, `${method} ${path}`);
    }
  } finally {
    await server.stop();
  }
});

Deno.test("a download id that is not a plain token is refused", async () => {
  // The id becomes the start of yt-dlp's -o output template, so a value with
  // a path separator, ".." or a "%(field)s" placeholder chose where yt-dlp
  // wrote. The URL here points at a closed port, so even the unfixed server
  // fetches nothing.
  const server = await startServer();
  try {
    const url = encodeURIComponent("http://127.0.0.1:1/clip.mp4");
    for (const id of ["../escape", "..\escape", "a/b", "%(title)s", "x".repeat(65), "a b"]) {
      const res = await fetch(`${server.base}/download?url=${url}&id=${encodeURIComponent(id)}`);
      await res.body?.cancel();
      assertEquals(res.status, 400, `id ${JSON.stringify(id)}`);
    }
  } finally {
    await server.stop();
  }
});

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

Deno.test("another website cannot drive the server through the visitor's browser", async () => {
  // Listening on loopback keeps other machines out, but every page the
  // person opens runs in a browser that can reach 127.0.0.1. These are the
  // headers such a page's requests arrive with.
  const server = await startServer();
  try {
    const cookieFile = join(server.dir, "cookie.txt");
    const body = JSON.stringify({ cookieText: "# Netscape HTTP Cookie File\n" });
    const crossSite: Record<string, string>[] = [
      { "Sec-Fetch-Site": "cross-site" },
      { "Sec-Fetch-Site": "same-site" },
      { Origin: "https://attacker.example" },
      { Origin: "null" },
    ];
    for (const headers of crossSite) {
      const res = await fetch(`${server.base}/cookie`, { method: "POST", headers, body });
      await res.body?.cancel();
      assertEquals(res.status, 403, `POST /cookie with ${JSON.stringify(headers)}`);
    }
    assertEquals(await exists(cookieFile), false, "no cross-site request replaced the cookie file");

    const url = encodeURIComponent("http://127.0.0.1:1/clip.mp4");
    const refused = [
      ["GET", `/download?url=${url}&id=${crypto.randomUUID()}`],
      ["POST", "/library/export?id=1&format=mp3"],
      ["GET", "/library"],
    ];
    for (const [method, path] of refused) {
      const res = await fetch(`${server.base}${path}`, {
        method,
        headers: { "Sec-Fetch-Site": "cross-site" },
      });
      await res.body?.cancel();
      assertEquals(res.status, 403, `${method} ${path.split("?")[0]} from another site`);
    }
  } finally {
    await server.stop();
  }
});

Deno.test("a page served under another host name is refused (DNS rebinding)", async () => {
  // A site can point its own name at 127.0.0.1 after the page has loaded; its
  // requests are then same-origin as far as the browser knows, but they still
  // carry its name in Host.
  const server = await startServer();
  try {
    for (const host of [`attacker.example:${server.port}`, "attacker.example", ""]) {
      const status = await rawStatus(server.port, "GET", "/library", host ? { Host: host } : {});
      assertEquals(status, 403, `Host: ${JSON.stringify(host)}`);
    }
  } finally {
    await server.stop();
  }
});

Deno.test("the page's own requests, and opening it from a link, still work", async () => {
  const server = await startServer();
  try {
    for (const host of [`127.0.0.1:${server.port}`, `localhost:${server.port}`]) {
      assertEquals(await rawStatus(server.port, "GET", "/library", { Host: host }), 200, host);
    }

    const sameOrigin = await fetch(`${server.base}/cookie`, {
      method: "POST",
      headers: { "Sec-Fetch-Site": "same-origin", Origin: server.base },
      body: JSON.stringify({ cookieText: "# Netscape HTTP Cookie File\n" }),
    });
    assertEquals(sameOrigin.status, 200);
    await sameOrigin.body?.cancel();

    const typedIn = await fetch(`${server.base}/library`, {
      headers: { "Sec-Fetch-Site": "none" },
    });
    assertEquals(typedIn.status, 200, "an address typed into the browser");
    await typedIn.body?.cancel();

    const linked = await fetch(`${server.base}/`, { headers: { "Sec-Fetch-Site": "cross-site" } });
    assertEquals(linked.status, 200, "a link from another site opens the page itself");
    await linked.body?.cancel();
  } finally {
    await server.stop();
  }
});

Deno.test("suffix ranges and ranges running past the end are served as the spec says", async () => {
  const bytes = new Uint8Array(100).map((_, i) => i);
  const server = await startServer(async (dir) => {
    await Deno.mkdir(join(dir, "database"), { recursive: true });
    await Deno.writeFile(join(dir, "downloads", "clip.mp4"), bytes);
    const db = new DatabaseService(join(dir, "database", "downloads.sqlite3"));
    db.initialize();
    db.addDownload("seed", "https://example.com/clip", [join("downloads", "clip.mp4")]);
    db.close();
  });
  try {
    const { items } = await (await fetch(`${server.base}/library`)).json();
    const fileUrl = `${server.base}/library/file?id=${items[0].id}`;
    const cases: [string, string, Uint8Array][] = [
      ["bytes=-10", "bytes 90-99/100", bytes.subarray(90)], // the last ten bytes
      ["bytes=90-200", "bytes 90-99/100", bytes.subarray(90)], // end clamped to the file
      ["bytes=-500", "bytes 0-99/100", bytes], // a suffix longer than the file
    ];
    for (const [range, contentRange, expected] of cases) {
      const res = await fetch(fileUrl, { headers: { Range: range } });
      assertEquals(res.status, 206, range);
      assertEquals(res.headers.get("content-range"), contentRange, range);
      assertEquals(new Uint8Array(await res.arrayBuffer()), expected, range);
    }

    for (const range of ["bytes=100-", "bytes=-0"]) {
      const res = await fetch(fileUrl, { headers: { Range: range } });
      await res.body?.cancel();
      assertEquals(res.status, 416, range);
      assertEquals(res.headers.get("content-range"), "bytes */100", range);
    }
  } finally {
    await server.stop();
  }
});

Deno.test("search engines are asked to stay out", async () => {
  // An unauthenticated tool that runs yt-dlp should never turn up in a search
  // index, even if someone exposes it with APP_HOST=0.0.0.0.
  const server = await startServer();
  try {
    const robots = await fetch(`${server.base}/robots.txt`);
    assertEquals(robots.status, 200);
    assert(robots.headers.get("content-type")?.startsWith("text/plain"));
    assertEquals((await robots.text()).replace(/\r\n/g, "\n"), "User-agent: *\nDisallow: /\n");

    const page = await (await fetch(`${server.base}/`)).text();
    assert(page.includes('<meta name="robots" content="noindex, nofollow" />'));
    assert(page.includes('name="description"'));
  } finally {
    await server.stop();
  }
});
