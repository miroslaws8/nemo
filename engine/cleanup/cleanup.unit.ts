import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { ApiClient } from "../api-client";
import { buildEnvironment } from "../environment";
import { loadPlugins } from "../plugins";
import type { IOwnedRecord } from "../types";
import { deletionRefusal } from "./guard";
import { fetchTestUserId } from "./test-user";

// What a JavaScript plugin may hand back unchecked by any compiler: no test user's id, records
// without an owner. The guard must never read "no id" and "no owner" as the same user.

let api: ApiClient;

before(async () => {
  // No account and no call is made: the gateways and the hook below never touch the API.
  api = await ApiClient.create(buildEnvironment("demo"));
});

after(async () => {
  await api.dispose();
});

function projectWith(pluginSource: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-cleanup-"));
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "");
  fs.writeFileSync(path.join(root, "nemo.plugins.js"), pluginSource);
  return root;
}

// A record of the test data, as JSON from an app: whatever its fields are at run time.
const NO_OWNER =
  '{"kind":"order","id":1,"title":"[SMOKE] E2E order","createdAt":null,"trashed":false}';

for (const [label, value] of [
  ["undefined", "undefined"],
  ["null", "null"],
  ["a string", '"42"'],
  ["NaN", "Number.NaN"],
]) {
  test(`a testUserId that returns ${label} is refused, naming the plugin file`, async () => {
    const plugins = loadPlugins(
      projectWith(`module.exports = { testUserId: async () => ${value} };\n`)
    );
    await assert.rejects(
      fetchTestUserId(api, plugins),
      /^Error: nemo\.plugins\.js: testUserId must return the test user's id \(a number\)/
    );
  });
}

test("a testUserId that returns a number gives it", async () => {
  const plugins = loadPlugins(
    projectWith("module.exports = { testUserId: async () => 42 };\n")
  );
  assert.equal(await fetchTestUserId(api, plugins), 42);
});

test("a record with no owner is refused, even when the test user's id is missing too", () => {
  const record: IOwnedRecord = JSON.parse(NO_OWNER);
  const missingId: number = JSON.parse("null");
  assert.match(deletionRefusal(record, missingId) ?? "", /no owner/);
  const undefinedId: number = JSON.parse("{}").id;
  assert.match(deletionRefusal(record, undefinedId) ?? "", /no owner/);
  assert.match(
    deletionRefusal({ ...record, ownerId: null }, 7) ?? "",
    /no owner/
  );
});

test("a record the test user owns may be deleted", () => {
  const record: IOwnedRecord = { ...JSON.parse(NO_OWNER), ownerId: 7 };
  assert.equal(deletionRefusal(record, 7), null);
});

test("a gateway's records are checked where they come in, naming the plugin file and the gateway", async () => {
  const plugins = loadPlugins(
    projectWith(`const record = ${NO_OWNER};
module.exports = {
  gateways: [{
    kind: "order",
    fetch: async () => record,
    listOwned: async () => [{ ...record, ownerId: "7" }],
    remove: async () => undefined,
  }],
};
`)
  );
  const [gateway] = plugins.gateways;
  assert.ok(gateway);
  await assert.rejects(
    gateway.fetch(api, 1),
    /^Error: nemo\.plugins\.js: gateway "order" fetch returned a record that is not one: ownerId/
  );
  await assert.rejects(
    gateway.listOwned(api, 7),
    /^Error: nemo\.plugins\.js: gateway "order" listOwned returned a record that is not one: 0\.ownerId/
  );
});

test("a gateway's good records come through as they are, extra fields kept", async () => {
  const plugins = loadPlugins(
    projectWith(`const record = { ...${NO_OWNER}, ownerId: 7, uuid: "a-1" };
module.exports = {
  gateways: [{
    kind: "order",
    fetch: async (api, id) => (id === 1 ? record : null),
    listOwned: async () => [record],
    remove: async () => undefined,
  }],
};
`)
  );
  const [gateway] = plugins.gateways;
  assert.ok(gateway);
  const found = await gateway.fetch(api, 1);
  assert.equal(found?.ownerId, 7);
  assert.equal(found === null ? null : Reflect.get(found, "uuid"), "a-1");
  assert.equal(await gateway.fetch(api, 2), null);
  assert.equal((await gateway.listOwned(api, 7)).length, 1);
});
