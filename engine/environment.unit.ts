import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_ENVIRONMENT, defaultEnvironmentName } from "./environment";

const OPEN = { guarded: false };

test("a run without E2E_ENV targets staging when the config has it", () => {
  assert.equal(
    defaultEnvironmentName({ demo: OPEN, staging: OPEN, prod: OPEN }),
    DEFAULT_ENVIRONMENT
  );
});

test("a config without staging and one environment targets that one", () => {
  assert.equal(defaultEnvironmentName({ demo: OPEN }), "demo");
});

test("a guarded only environment is never the default", () => {
  assert.equal(
    defaultEnvironmentName({ prod: { guarded: true } }),
    DEFAULT_ENVIRONMENT
  );
});

test("several environments without staging: still staging, which the run then names as unknown", () => {
  assert.equal(
    defaultEnvironmentName({ demo: OPEN, uat: OPEN }),
    DEFAULT_ENVIRONMENT
  );
});
