import assert from "node:assert/strict";
import { test } from "node:test";
import { main } from "../scripts/check";
import { parseCheckOptions } from "./options";

function options(argv: string[]) {
  const read = parseCheckOptions(argv);
  assert.ok(read.ok, read.ok ? "" : read.error);
  return read.options;
}

function error(argv: string[]): string {
  const read = parseCheckOptions(argv);
  assert.ok(!read.ok, "expected the arguments to be refused");
  return read.error;
}

test("the defaults: 10 pages, desktop then phone on a Pixel 7, no AI, nothing saved", () => {
  assert.deepEqual(options(["https://example.com"]), {
    url: "https://example.com",
    pages: 10,
    phoneDevice: "Pixel 7",
    devices: ["desktop", "phone"],
    ai: false,
    save: null,
    keep: false,
    open: false,
  });
});

test("a bare host means https; every option is read", () => {
  assert.deepEqual(
    options([
      "example.com/start",
      "--pages",
      "3",
      "--device",
      "Galaxy S24",
      "--no-desktop",
      "--ai",
      "--save",
      "./qa",
      "--keep",
      "--open",
    ]),
    {
      url: "https://example.com/start",
      pages: 3,
      phoneDevice: "Galaxy S24",
      devices: ["phone"],
      ai: true,
      save: "./qa",
      keep: true,
      open: true,
    }
  );
  assert.deepEqual(options(["https://example.com", "--no-phone"]).devices, [
    "desktop",
  ]);
});

test("not a web address is refused", () => {
  assert.match(error(["ftp://example.com"]), /not a web address/);
  assert.match(error(["https://"]), /not a web address/);
  assert.match(error(["mailto:someone@example.com"]), /not a web address/);
  assert.match(error([]), /which site/);
  assert.match(error(["a.com", "b.com"]), /one site at a time/);
});

test("--pages is a whole number from 1 to 50", () => {
  assert.equal(options(["a.com", "--pages", "1"]).pages, 1);
  assert.equal(options(["a.com", "--pages", "50"]).pages, 50);
  assert.match(error(["a.com", "--pages", "0"]), /at least 1/);
  assert.match(error(["a.com", "--pages", "51"]), /at most 50/);
  assert.match(error(["a.com", "--pages", "2.5"]), /whole number/);
  assert.match(error(["a.com", "--pages", "many"]), /--pages/);
  assert.match(error(["a.com", "--pages"]), /--pages needs a value/);
});

test("an unknown device, an unknown option or no device left is refused", () => {
  assert.match(
    error(["a.com", "--device", "Nokia 3310"]),
    /^--device: not a Playwright device/
  );
  assert.match(error(["a.com", "--depth", "2"]), /unknown option --depth/);
  assert.match(
    error(["a.com", "--no-phone", "--no-desktop"]),
    /nothing to run/
  );
});

test("nemo check with a bad address exits 2 before it opens a browser or runs anything", async () => {
  let spawned = 0;
  const code = await main(["mailto:someone@example.com"], async () => {
    spawned += 1;
    return 0;
  });
  assert.equal(code, 2);
  assert.equal(spawned, 0);
});
