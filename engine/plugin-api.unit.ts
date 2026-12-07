import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { z } from "zod";
import { ApiClient } from "./api-client";
import { e2eConfigSchema } from "./config";
import { buildEnvironment } from "./environment";
import { dataPrefix } from "./index";
import { skillNameProblem } from "./skill-schema";
import { errorPhraseIn } from "./steps/assertions";

// What a team's project needs from nemo beyond the steps: its own skill prefix, its app's error
// texts, and in its plugins the environment, the data prefix and the API's whole answer.

describe("a team's names and texts", () => {
  test("a skill is named <prefix>-<words>: qa- or a team's own", () => {
    for (const name of [
      "qa-landing-mobile",
      "edplay-smoke",
      "acme2-nav-smoke",
    ]) {
      assert.equal(skillNameProblem(name), null, name);
    }
    for (const name of [
      "smoke",
      "Edplay-smoke",
      "-smoke",
      "edplay-",
      "edplay--smoke",
      "edplay_smoke",
    ]) {
      assert.match(skillNameProblem(name) ?? "", /prefix/, name);
    }
  });

  test("the error check finds nemo's texts and the app's own (error_monitor.error_phrases)", () => {
    const body = "Oops. Chat not found. Try again".toLowerCase();
    assert.equal(errorPhraseIn(body, ["Chat not found"]), "chat not found");
    assert.equal(errorPhraseIn(body, []), null);
    assert.equal(
      errorPhraseIn("something went wrong here", ["chat not found"]),
      "something went wrong"
    );
  });

  test("error_phrases: none by default, a list of texts when given", () => {
    const base = {
      environments: { site: { base_url: "https://shop.test" } },
      tiers: { smoke: { read_only: true } },
      profiles: { all: { tiers: ["smoke"] } },
      default_profile: "all",
      safety: { data_prefix: "[T] ", protected_titles: [] },
      cleanup: { on_pass: "delete", on_fail: "keep", on_interrupt: "delete" },
      sweeper: { older_than: "1d", max_deletes: 5 },
    };
    const plain = e2eConfigSchema.parse({
      ...base,
      error_monitor: { auto_check: true },
    });
    assert.deepEqual(plain.error_monitor.error_phrases, []);
    const own = e2eConfigSchema.parse({
      ...base,
      error_monitor: {
        auto_check: true,
        error_phrases: ["workspace not found"],
      },
    });
    assert.deepEqual(own.error_monitor.error_phrases, ["workspace not found"]);
    assert.equal(
      e2eConfigSchema.safeParse({
        ...base,
        error_monitor: { auto_check: true, error_phrases: [""] },
      }).success,
      false
    );
  });
});

describe("what a plugin gets", () => {
  let server: http.Server;
  let origin = "";
  before(async () => {
    server = http.createServer((request, response) => {
      response.setHeader("Content-Type", "application/json");
      response.end(
        JSON.stringify({
          data: [{ id: 1 }],
          meta: { last_page: 3 },
          path: request.url,
        })
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("the test server has no port");
    }
    origin = `http://127.0.0.1:${address.port}`;
  });
  after(() => {
    server.close();
  });

  test("the API client says its environment (a gateway's host, alias, …)", async () => {
    const api = await ApiClient.create(buildEnvironment("demo"));
    try {
      assert.equal(api.environment.name, "demo");
    } finally {
      await api.dispose();
    }
  });

  test("getBody reads the whole answer (a list's paging), get only what data wraps", async () => {
    const environment = { ...buildEnvironment("demo"), apiUrl: origin };
    const api = await ApiClient.create(environment);
    try {
      const whole = await api.getBody(
        "/api/courses?page=2",
        z.object({
          data: z.array(z.object({ id: z.number() })),
          meta: z.object({ last_page: z.number() }),
        })
      );
      assert.deepEqual(whole.meta, { last_page: 3 });
      assert.deepEqual(whole.data, [{ id: 1 }]);
      const wrapped = await api.get(
        "/api/courses",
        z.array(z.object({ id: z.number() }))
      );
      assert.deepEqual(wrapped, [{ id: 1 }]);
    } finally {
      await api.dispose();
    }
  });

  test("dataPrefix() is the project's safety.data_prefix", () => {
    assert.equal(dataPrefix(), "[SMOKE] E2E ");
  });
});
