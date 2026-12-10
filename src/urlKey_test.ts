import { assertEquals } from "@std/assert";
import { canonicalUrl } from "./urlKey.ts";

const WATCH = "https://www.youtube.com/watch?v=ZSmA4eSYURU";

Deno.test("links to the same YouTube video share one key", () => {
  for (
    const link of [
      "https://www.youtube.com/watch?v=ZSmA4eSYURU",
      "https://www.youtube.com/watch?v=ZSmA4eSYURU&t=3s",
      "https://youtube.com/watch?t=42&v=ZSmA4eSYURU&feature=share",
      "https://m.youtube.com/watch?v=ZSmA4eSYURU",
      "https://music.youtube.com/watch?v=ZSmA4eSYURU&si=abc123",
      "https://youtu.be/ZSmA4eSYURU?si=abc123&t=3",
      "https://www.youtube.com/shorts/ZSmA4eSYURU",
      "https://www.youtube.com/embed/ZSmA4eSYURU?start=10",
      "https://www.youtube.com/watch?v=ZSmA4eSYURU#comments",
    ]
  ) {
    assertEquals(canonicalUrl(link), WATCH, link);
  }
});

Deno.test("a playlist stays part of the key, because it changes what is fetched", () => {
  assertEquals(
    canonicalUrl("https://www.youtube.com/watch?v=ZSmA4eSYURU&list=PL123&index=4&t=9"),
    `${WATCH}&list=PL123`,
  );
  assertEquals(
    canonicalUrl("https://www.youtube.com/playlist?list=PL123&si=x"),
    "https://www.youtube.com/playlist?list=PL123",
  );
});

Deno.test("different videos keep different keys", () => {
  assertEquals(
    canonicalUrl("https://www.youtube.com/watch?v=jNQXAC9IVRw") === canonicalUrl(WATCH),
    false,
  );
});

Deno.test("other sites lose only fragments and utm tracking", () => {
  assertEquals(
    canonicalUrl("https://vimeo.com/123456?utm_source=x&utm_medium=y&h=abc#t=10"),
    "https://vimeo.com/123456?h=abc",
  );
});

Deno.test("an unparseable link is left alone", () => {
  assertEquals(canonicalUrl("not a url"), "not a url");
});
