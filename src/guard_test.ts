import { assert, assertEquals, assertFalse } from "@std/assert";
import { crossSiteRefusal, hostRefusal, isDownloadId } from "./guard.ts";

Deno.test("the ids the page generates are accepted", () => {
  assert(isDownloadId(crypto.randomUUID()));
  assert(isDownloadId("0123456789abcdef0123456789abcdef"));
});

Deno.test("an id that could leave the temp folder or reach yt-dlp's template is refused", () => {
  for (
    const id of [
      "",
      "../x",
      "..\\x",
      "a/b",
      "a\\b",
      "%(title)s",
      "a b",
      "a_b",
      "a.b",
      "x".repeat(65),
    ]
  ) {
    assertFalse(isDownloadId(id), JSON.stringify(id));
  }
  assertFalse(isDownloadId(null));
});

const headers = (init: Record<string, string>) => new Headers(init);

Deno.test("on loopback, only the loopback names for this port are answered", () => {
  for (const host of ["127.0.0.1:5476", "localhost:5476", "LOCALHOST:5476", "[::1]:5476"]) {
    assertEquals(hostRefusal(headers({ Host: host }), "127.0.0.1", 5476), null, host);
  }
  for (
    const host of ["attacker.example:5476", "attacker.example", "127.0.0.1:80", "127.0.0.1", ""]
  ) {
    assert(hostRefusal(headers({ Host: host }), "127.0.0.1", 5476), host);
  }
  assert(hostRefusal(headers({}), "localhost", 5476), "a request with no Host at all");
  assertEquals(
    hostRefusal(headers({ Host: "localhost" }), "127.0.0.1", 80),
    null,
    "port 80 may be implied",
  );
});

Deno.test("once deliberately exposed, any host name is accepted", () => {
  assertEquals(hostRefusal(headers({ Host: "nas.lan:5476" }), "0.0.0.0", 5476), null);
});

Deno.test("requests labelled as coming from another site are refused", () => {
  for (const site of ["cross-site", "same-site"]) {
    assert(crossSiteRefusal(headers({ "Sec-Fetch-Site": site })), site);
  }
  assert(crossSiteRefusal(headers({ Host: "127.0.0.1:5476", Origin: "https://attacker.example" })));
  assert(crossSiteRefusal(headers({ Host: "127.0.0.1:5476", Origin: "http://localhost:5476" })));
  assert(crossSiteRefusal(headers({ Host: "127.0.0.1:5476", Origin: "null" })));
});

Deno.test("the page's own requests, typed addresses and non-browser clients are let through", () => {
  assertEquals(crossSiteRefusal(headers({ "Sec-Fetch-Site": "same-origin" })), null);
  assertEquals(crossSiteRefusal(headers({ "Sec-Fetch-Site": "none" })), null);
  assertEquals(
    crossSiteRefusal(headers({ Host: "127.0.0.1:5476", Origin: "http://127.0.0.1:5476" })),
    null,
  );
  assertEquals(
    crossSiteRefusal(headers({ Host: "127.0.0.1:5476" })),
    null,
    "curl sends neither header",
  );
});
