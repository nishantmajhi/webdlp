import { assertEquals } from "@std/assert";
import { parseRange } from "./static.ts";

Deno.test("byte ranges are read as RFC 9110 defines them", () => {
  assertEquals(parseRange("bytes=0-9", 100), { start: 0, end: 9 });
  assertEquals(parseRange("bytes=90-", 100), { start: 90, end: 99 });
  assertEquals(parseRange("bytes=-10", 100), { start: 90, end: 99 });
  assertEquals(parseRange("bytes=-500", 100), { start: 0, end: 99 });
  assertEquals(parseRange("bytes=90-200", 100), { start: 90, end: 99 });
  assertEquals(parseRange("bytes=100-", 100), "unsatisfiable");
  assertEquals(parseRange("bytes=-0", 100), "unsatisfiable");
  assertEquals(parseRange("bytes=5-1", 100), "unsatisfiable");
  assertEquals(parseRange("bytes=-", 100), "invalid");
  assertEquals(parseRange("items=0-1", 100), "invalid");
});
