import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  ciRunKey,
  fetchStoredTests,
  readFetchSettings,
} from "./stored-tests.mts";

const TESTS = [
  { path: "staging/a.test.yaml", version: 3, yaml: "suite: a\n" },
  { path: "regression/b.test.yaml", version: 1, yaml: "suite: b\n" },
];

function folder(): string {
  return path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "ci-")),
    "stored-tests"
  );
}

const SETTINGS = {
  url: "https://qa.test",
  token: "t",
  env: "staging",
  key: "bitbucket-12",
};

describe("fetching stored tests in CI", () => {
  it("writes the files and the manifest, and asks with the run's key", async () => {
    const target = folder();
    let asked = "";
    const line = await fetchStoredTests(SETTINGS, target, async (url) => {
      asked = String(url);
      return new Response(JSON.stringify({ tests: TESTS, pinned: false }), {
        status: 200,
      });
    });
    assert.match(
      asked,
      /\/api\/ingest\/stored-tests\?env=staging&ci=bitbucket-12$/
    );
    assert.equal(
      fs.readFileSync(path.join(target, "regression/b.test.yaml"), "utf8"),
      "suite: b\n"
    );
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(path.join(target, "stored-tests.json"), "utf8")
      ),
      [
        { path: "staging/a.test.yaml", version: 3 },
        { path: "regression/b.test.yaml", version: 1 },
      ]
    );
    assert.match(line, /stored tests: 2/);
  });

  it("an unreachable or refusing console leaves no manifest and says so", async () => {
    for (const answer of [
      async (): Promise<Response> => {
        throw new Error("connect ECONNREFUSED");
      },
      async (): Promise<Response> => new Response("no", { status: 401 }),
    ]) {
      const target = folder();
      const line = await fetchStoredTests(SETTINGS, target, answer);
      assert.match(
        line,
        /stored tests not fetched: .* running the repository's tests only/
      );
      assert.equal(
        fs.existsSync(path.join(target, "stored-tests.json")),
        false
      );
      assert.equal(fs.existsSync(`${target}.failed`), true);
    }
  });

  it("a path that climbs out is refused", async () => {
    const target = folder();
    const line = await fetchStoredTests(
      SETTINGS,
      target,
      async () =>
        new Response(
          JSON.stringify({
            tests: [{ path: "../evil.test.yaml", version: 1, yaml: "x" }],
            pinned: false,
          }),
          { status: 200 }
        )
    );
    assert.match(line, /not fetched/);
  });

  it("the run key comes from Bitbucket or GitHub; settings need only the URL and token", () => {
    assert.equal(ciRunKey({ BITBUCKET_BUILD_NUMBER: "12" }), "bitbucket-12");
    assert.equal(ciRunKey({ GITHUB_RUN_ID: "998" }), "github-998");
    assert.equal(ciRunKey({}), null);
    assert.equal(readFetchSettings({}), null);
    assert.deepEqual(
      readFetchSettings({
        QA_CONSOLE_INGEST_URL: "https://qa.test/",
        QA_CONSOLE_INGEST_TOKEN: "t",
        E2E_ENV: "staging",
        GITHUB_RUN_ID: "5",
      }),
      { url: "https://qa.test", token: "t", env: "staging", key: "github-5" }
    );
  });
});
