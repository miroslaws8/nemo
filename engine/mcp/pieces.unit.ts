import assert from "node:assert/strict";
import { test } from "node:test";
import type { ITestSuite } from "../types";
import { parseMcpOptions } from "./options";
import { isGuarded, mergeSuites } from "./project";
import { projectEnvironment } from "./runners";
import { blankResult, secretsOf } from "./server";
import { imageScreenshots } from "./tools/agent";

// nemo mcp's small parts: its command line, the guarded rule, the secrets it blanks, the images it
// sends and the environment of a project's process.

test("parseMcpOptions: --max-spend, $2.00 by default", () => {
  assert.deepEqual(parseMcpOptions([]), {
    ok: true,
    options: { maxSpendUsd: 2 },
  });
  assert.deepEqual(parseMcpOptions(["--max-spend", "0.5"]), {
    ok: true,
    options: { maxSpendUsd: 0.5 },
  });
  assert.deepEqual(parseMcpOptions(["--max-spend"]), {
    ok: false,
    error: "--max-spend needs a value",
  });
  assert.equal(parseMcpOptions(["--max-spend", "lots"]).ok, false);
  assert.equal(parseMcpOptions(["--max-spend", "-1"]).ok, false);
  assert.deepEqual(parseMcpOptions(["--port", "3"]), {
    ok: false,
    error: "unknown argument --port",
  });
});

test("isGuarded: guarded, or named prod", () => {
  assert.equal(isGuarded("staging", false), false);
  assert.equal(isGuarded("staging", true), true);
  assert.equal(isGuarded("prod", false), true);
  assert.equal(isGuarded("Production", false), true);
});

test("mergeSuites: each file once, across environments", () => {
  const suite = (file: string, tier: string): ITestSuite => ({
    file,
    suite: file,
    tier,
    tags: [],
    environments: null,
    cases: [],
    loadError: null,
    storedVersion: null,
  });
  assert.deepEqual(
    mergeSuites([
      [suite("a", "smoke"), suite("b", "smoke")],
      [suite("b", "regression"), suite("c", "ai")],
    ]).map((found) => `${found.file}:${found.tier}`),
    ["a:smoke", "b:smoke", "c:ai"]
  );
});

test("secretsOf and blankResult: keys, tokens and passwords never leave", () => {
  const secrets = secretsOf({
    OPENAI_API_KEY: "sk-abcdefghijkl",
    QA_STAGING_PASSWORD: "hunter2hunter2",
    BITBUCKET_TOKEN: "short",
    HOME: "/Users/someone",
  });
  assert.deepEqual(secrets, ["sk-abcdefghijkl", "hunter2hunter2"]);
  const blanked = blankResult(
    {
      content: [
        { type: "text", text: "key sk-abcdefghijkl here" },
        { type: "image", data: "AAAA", mimeType: "image/jpeg" },
      ],
      structuredContent: { note: "password hunter2hunter2" },
    },
    secrets
  );
  assert.deepEqual(blanked.content[0], { type: "text", text: "key ••• here" });
  assert.deepEqual(blanked.structuredContent, { note: "password •••" });
});

test("imageScreenshots: marked ones first, three at most", () => {
  const shot = (name: string) => ({ name, file: `/s/${name}` });
  assert.deepEqual(
    imageScreenshots([
      shot("01-a.png"),
      shot("02-b.png"),
      shot("03-c.png"),
      shot("03-c-marked.png"),
      shot("04-d-marked.png"),
    ]).map((found) => found.name),
    ["03-c-marked.png", "04-d-marked.png", "01-a.png"]
  );
});

test("projectEnvironment: the project's root, no other run's settings", () => {
  assert.deepEqual(
    projectEnvironment(
      {
        PATH: "/bin",
        E2E_ENV: "prod",
        E2E_RUN_DIR: "x",
        NEMO_ROOT: "/other",
        QA_X: "1",
      },
      "/work/app"
    ),
    { PATH: "/bin", QA_X: "1", NEMO_ROOT: "/work/app" }
  );
});
