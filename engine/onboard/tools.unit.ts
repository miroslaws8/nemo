import assert from "node:assert/strict";
import { test } from "node:test";
import { majorVersion, toolProblem } from "./tools";

test("majorVersion reads the first number of a version", () => {
  assert.equal(majorVersion("v24.2.0"), 24);
  assert.equal(majorVersion("10.20.0\n"), 10);
  assert.equal(majorVersion("none"), null);
});

test("toolProblem is null for the right major, else says what to install", () => {
  assert.equal(toolProblem("Node", "v24.2.0", 24, "x"), null);
  assert.match(
    toolProblem("Node", "v22.1.0", 24, "Get it.") ?? "",
    /24.*v22\.1\.0.*Get it\./
  );
  assert.match(
    toolProblem("pnpm", null, 10, "npm i -g pnpm@latest-10") ?? "",
    /not installed/
  );
});
