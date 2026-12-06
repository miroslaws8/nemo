import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gatewayFor } from "./cleanup/gateways";
import { loadPlugins } from "./plugins";
import { steps } from "./steps";

// A project folder holding one nemo.plugins.ts.
function projectWith(pluginSource: string | null): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-plugins-"));
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "");
  if (pluginSource !== null) {
    fs.writeFileSync(path.join(root, "nemo.plugins.ts"), pluginSource);
  }
  return root;
}

// An enum, so the file loads only through a TypeScript transform (Node's type stripping refuses it).
const GATEWAY = `
enum Kind {
  Order = "order",
  Invoice = "invoice",
}
const gateway = (kind: Kind) => ({
  kind,
  fetch: async () => null,
  listOwned: async () => [],
  remove: async (): Promise<void> => undefined,
});
`;

test("no plugin file → empty parts and file null", () => {
  const plugins = loadPlugins(projectWith(null));
  assert.deepEqual(plugins, {
    setups: [],
    gateways: [],
    steps: [],
    testUserId: null,
    signIn: null,
    file: null,
  });
});

test("loads a TypeScript plugin with a setup, a gateway and testUserId", () => {
  const plugins = loadPlugins(
    projectWith(`${GATEWAY}
const params = { safeParse: (value: unknown) => ({ success: true, data: value }) };
export default {
  setups: [{ name: "a_quiz", mode: "creates", params, run: async (): Promise<void> => undefined }],
  gateways: [gateway(Kind.Order)],
  testUserId: async (): Promise<number> => 42,
};
`)
  );
  assert.equal(plugins.file, "nemo.plugins.ts");
  assert.deepEqual(
    plugins.setups.map((setup) => [setup.name, setup.mode]),
    [["a_quiz", "creates"]]
  );
  assert.deepEqual(
    plugins.gateways.map((gateway) => gateway.kind),
    ["order"]
  );
  assert.equal(typeof plugins.testUserId, "function");
  assert.equal(plugins.signIn, null);
});

test("rejects a plugin without testUserId function shape", () => {
  const root = projectWith("export default { testUserId: 5 };\n");
  assert.throws(
    () => loadPlugins(root),
    (error: unknown) =>
      error instanceof Error &&
      error.message.startsWith("nemo.plugins.ts:") &&
      error.message.includes("testUserId")
  );
});

test("a throwing plugin names its file", () => {
  const root = projectWith('throw new Error("no API URL");\n');
  assert.throws(
    () => loadPlugins(root),
    (error: unknown) =>
      error instanceof Error &&
      error.message.startsWith("nemo.plugins.ts: failed to load") &&
      error.message.includes("no API URL")
  );
});

test("a plugin step with a built-in keyword is refused", () => {
  const plugins = loadPlugins(
    projectWith(`
const schema = { safeParse: (value: unknown) => ({ success: true, data: value }) };
export default {
  steps: [{
    keyword: "goto",
    schema,
    createsData: false,
    observesOnly: true,
    neverReplay: false,
    describe: () => "goto",
    run: async (): Promise<void> => undefined,
  }],
};
`)
  );
  assert.throws(
    () => steps(plugins),
    /^Error: nemo\.plugins\.ts: step "goto" is already a built-in step$/
  );
});

test("gatewayFor of an unknown kind lists the plugin kinds", () => {
  const plugins = loadPlugins(
    projectWith(`${GATEWAY}
export default { gateways: [gateway(Kind.Order), gateway(Kind.Invoice)] };
`)
  );
  assert.equal(gatewayFor("order", plugins).kind, "order");
  assert.throws(
    () => gatewayFor("quiz", plugins),
    /No resource gateway for "quiz" — registered: order, invoice/
  );
});

test("two gateways of one kind are refused", () => {
  const root = projectWith(`${GATEWAY}
export default { gateways: [gateway(Kind.Order), gateway(Kind.Order)] };
`);
  assert.throws(
    () => loadPlugins(root),
    /nemo\.plugins\.ts: gateway "order" is registered twice/
  );
});

// A project with its own nemo-qa and @playwright/test that must never load: the console started by
// npx runs its own engine, and a second @playwright/test in one process makes Playwright throw.
function projectWithOtherCopies(file: string, pluginSource: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-plugins-"));
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "");
  for (const name of ["nemo-qa", path.join("@playwright", "test")]) {
    const folder = path.join(root, "node_modules", name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, "package.json"),
      JSON.stringify({ name, version: "0.0.0", main: "index.js" })
    );
    fs.writeFileSync(
      path.join(folder, "index.js"),
      `throw new Error("the project's own ${name} was loaded");\n`
    );
  }
  fs.writeFileSync(path.join(root, file), pluginSource);
  return root;
}

const ESM_PLUGIN = `import { definePlugins, z } from "nemo-qa";
import { expect } from "@playwright/test";
export default definePlugins({
  setups: [{ name: "a_quiz", mode: "creates", params: z.object({ title: z.string() }), run: async () => {
    expect(1).toBe(1);
  } }],
});
`;

const PLUGINS_OF_EACH_KIND: Record<string, string> = {
  "nemo.plugins.ts": ESM_PLUGIN,
  "nemo.plugins.mjs": ESM_PLUGIN,
  "nemo.plugins.js": `const { definePlugins, z } = require("nemo-qa");
const { expect } = require("@playwright/test");
module.exports = definePlugins({
  setups: [{ name: "a_quiz", mode: "creates", params: z.object({ title: z.string() }), run: async () => {
    expect(1).toBe(1);
  } }],
});
`,
};

for (const [file, source] of Object.entries(PLUGINS_OF_EACH_KIND)) {
  test(`${file}: nemo-qa and @playwright/test are the engine's own, not the project's copies`, () => {
    const plugins = loadPlugins(projectWithOtherCopies(file, source));
    assert.equal(plugins.file, file);
    const [setup] = plugins.setups;
    assert.equal(setup?.params.safeParse({ title: "x" }).success, true);
  });
}

test("the engine's nemo-qa is only for the plugin's load: later requires resolve as before", () => {
  const root = projectWithOtherCopies(
    "nemo.plugins.js",
    PLUGINS_OF_EACH_KIND["nemo.plugins.js"] ?? ""
  );
  loadPlugins(root);
  assert.throws(
    () => createRequire(path.join(root, "nemo.plugins.js"))("nemo-qa"),
    /the project's own nemo-qa was loaded/
  );
});

test("without Node's resolve hooks (before 22.15), a .ts or CommonJS .js plugin still gets the engine's copies", () => {
  const registerHooks: unknown = Reflect.get(Module, "registerHooks");
  Reflect.set(Module, "registerHooks", undefined);
  try {
    for (const file of ["nemo.plugins.ts", "nemo.plugins.js"]) {
      const plugins = loadPlugins(
        projectWithOtherCopies(file, PLUGINS_OF_EACH_KIND[file] ?? "")
      );
      assert.equal(plugins.file, file);
    }
  } finally {
    Reflect.set(Module, "registerHooks", registerHooks);
  }
});
