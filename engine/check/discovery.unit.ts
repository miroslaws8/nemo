import assert from "node:assert/strict";
import { test } from "node:test";
import type { IFoundLink } from "../types";
import { pagesToCheck, sitePath } from "./discovery";

const START = "https://example.com/";

function links(hrefs: string[], inNavigation = false): IFoundLink[] {
  return hrefs.map((href) => ({ href, inNavigation }));
}

test("the start page comes first, then the navigation's links, then the rest in page order", () => {
  const found = [
    ...links(["/blog", "/about"]),
    ...links(["/pricing", "/docs"], true),
    ...links(["/contact"]),
  ];
  assert.deepEqual(pagesToCheck(START, found, 10), [
    "/",
    "/pricing",
    "/docs",
    "/blog",
    "/about",
    "/contact",
  ]);
});

test("only the same site: www and the bare domain are one, other hosts, ports and protocols are not", () => {
  const found = links([
    "https://www.example.com/team",
    "https://example.com/jobs",
    "https://shop.example.com/cart",
    "https://other.org/",
    "http://example.com/plain",
    "https://example.com:8443/admin",
  ]);
  assert.deepEqual(pagesToCheck(START, found, 10), ["/", "/team", "/jobs"]);
  assert.deepEqual(
    pagesToCheck(
      "https://www.example.com/",
      links(["https://example.com/a"]),
      10
    ),
    ["/", "/a"]
  );
});

test("files, mailto, tel, javascript, sign-out and API paths are skipped", () => {
  const found = links([
    "/brochure.pdf",
    "/downloads/app.zip",
    "/img/logo.PNG",
    "/photo.jpeg",
    "mailto:hi@example.com",
    "tel:+100",
    "javascript:void(0)",
    "/logout",
    "/account/sign-out",
    "/auth/signout?next=/",
    "/api/v1/status",
    "/features",
  ]);
  assert.deepEqual(pagesToCheck(START, found, 10), ["/", "/features"]);
});

test("hashes and queries are dropped and each page counts once, with or without a trailing slash", () => {
  const found = links([
    "/#top",
    "/pricing?plan=pro",
    "/pricing#faq",
    "/pricing/",
    "https://www.example.com/pricing",
  ]);
  assert.deepEqual(pagesToCheck(START, found, 10), ["/", "/pricing"]);
});

test("at most `limit` pages, the start page included", () => {
  const found = links(["/a", "/b", "/c", "/d"]);
  assert.deepEqual(pagesToCheck(START, found, 3), ["/", "/a", "/b"]);
  assert.deepEqual(pagesToCheck(START, found, 1), ["/"]);
});

test("a start page with a path starts there; relative links resolve against it", () => {
  assert.deepEqual(
    pagesToCheck(
      "https://example.com/docs/intro",
      links(["setup", "../blog"]),
      10
    ),
    ["/docs/intro", "/docs/setup", "/blog"]
  );
});

test("sitePath: a link that does not parse is no page", () => {
  assert.equal(sitePath("http://[bad", new URL(START)), null);
  assert.equal(sitePath("/signin", new URL(START)), "/signin");
  assert.equal(sitePath("/login-help", new URL(START)), "/login-help");
});
