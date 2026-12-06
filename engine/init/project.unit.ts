import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { e2eConfigSchema } from "../config";
import { ensureSchemas } from "../json-schemas";
import { packagePath } from "../paths";
import type { IInitOptions } from "../types";
import {
  DEFAULT_INIT_SOURCES,
  GITIGNORE_LINES,
  writeProject,
  YAML_SCHEMAS,
} from "./project";

const OPTIONS: IInitOptions = {
  example: false,
  ci: null,
  packageManager: "npm",
  environment: null,
};

function emptyFolder(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "nemo-init-"));
}

function read(root: string, file: string): string {
  return fs.readFileSync(path.join(root, file), "utf8");
}

test("writes the starter files into an empty folder", () => {
  const root = emptyFolder();
  const result = writeProject(root, OPTIONS);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(
    [...result.written].sort(),
    [
      ".env.example",
      ".gitignore",
      path.join(".vscode", "settings.json"),
      "nemo.config.yaml",
      "nemo.plugins.ts",
      path.join("tests", "smoke", "example.test.yaml"),
      "tsconfig.json",
    ].sort()
  );
  const config = e2eConfigSchema.safeParse(
    parse(read(root, "nemo.config.yaml"))
  );
  assert.ok(config.success, config.error?.message);
  assert.deepEqual(Object.keys(config.data.environments), ["staging"]);
  assert.match(read(root, "nemo.plugins.ts"), /definePlugins\(\{\}\)/);
  assert.deepEqual(JSON.parse(read(root, "tsconfig.json")), {
    compilerOptions: {
      strict: true,
      module: "NodeNext",
      moduleResolution: "NodeNext",
      skipLibCheck: true,
      noEmit: true,
    },
    include: ["nemo.plugins.ts"],
  });
  assert.match(
    read(root, path.join("tests", "smoke", "example.test.yaml")),
    /^suite: "Example"$/m
  );
});

test("the wizard's environment goes into the config, its secrets into .env", () => {
  const root = emptyFolder();
  const result = writeProject(root, {
    ...OPTIONS,
    environment: {
      name: "stage",
      settings: { base_url: "https://app.example.com", credentials: "STAGE" },
      secrets: new Map([["QA_STAGE_EMAIL", "qa@example.com"]]),
    },
  });
  assert.ok(result.written.includes(".env"));
  const config = e2eConfigSchema.parse(parse(read(root, "nemo.config.yaml")));
  assert.deepEqual(Object.keys(config.environments), ["stage"]);
  assert.equal(config.environments.stage?.base_url, "https://app.example.com");
  assert.match(read(root, ".env"), /^QA_STAGE_EMAIL=qa@example\.com$/m);
});

test("keeps existing files", () => {
  const root = emptyFolder();
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "# mine\n");
  fs.writeFileSync(path.join(root, "tsconfig.json"), "{}\n");
  const result = writeProject(root, OPTIONS);
  assert.ok(result.skipped.includes("nemo.config.yaml"));
  assert.ok(!result.written.includes("nemo.config.yaml"));
  assert.equal(read(root, "nemo.config.yaml"), "# mine\n");
  assert.ok(result.skipped.includes("tsconfig.json"));
  assert.equal(read(root, "tsconfig.json"), "{}\n");
});

for (const example of [false, true]) {
  test(`a folder with e2e.config.yaml keeps it: no nemo.config.yaml shadows it${
    example ? " (--example)" : ""
  }`, () => {
    const root = emptyFolder();
    fs.writeFileSync(path.join(root, "e2e.config.yaml"), "# mine\n");
    const result = writeProject(root, { ...OPTIONS, example });
    assert.ok(!fs.existsSync(path.join(root, "nemo.config.yaml")));
    assert.ok(!result.written.includes("nemo.config.yaml"));
    assert.ok(result.skipped.includes("e2e.config.yaml"));
    assert.ok(!result.skipped.includes("nemo.config.yaml"));
    assert.equal(read(root, "e2e.config.yaml"), "# mine\n");
  });
}

test("--example copies the demo", () => {
  const demo = emptyFolder();
  fs.mkdirSync(path.join(demo, "tests"));
  fs.mkdirSync(path.join(demo, "node_modules", "nemo-qa"), { recursive: true });
  fs.writeFileSync(path.join(demo, "nemo.config.yaml"), "# the demo\n");
  fs.writeFileSync(path.join(demo, "package.json"), "{}\n");
  fs.writeFileSync(
    path.join(demo, "tests", "landing.test.yaml"),
    "tier: smoke\n"
  );
  const root = emptyFolder();
  const result = writeProject(
    root,
    { ...OPTIONS, example: true },
    { ...DEFAULT_INIT_SOURCES, example: demo }
  );
  assert.equal(read(root, "nemo.config.yaml"), "# the demo\n");
  assert.equal(
    read(root, path.join("tests", "landing.test.yaml")),
    "tier: smoke\n"
  );
  assert.ok(!fs.existsSync(path.join(root, "tests", "smoke")));
  assert.ok(!fs.existsSync(path.join(root, "node_modules")));
  assert.ok(!fs.existsSync(path.join(root, "package.json")));
  assert.ok(result.written.includes("nemo.plugins.ts"));
});

test("adds the .gitignore lines once", () => {
  const root = emptyFolder();
  fs.writeFileSync(path.join(root, ".gitignore"), "dist\n.env\n");
  writeProject(root, OPTIONS);
  const once = read(root, ".gitignore");
  assert.ok(once.startsWith("dist\n.env\n"));
  for (const line of GITIGNORE_LINES) {
    assert.equal(
      once.split("\n").filter((existing) => existing === line).length,
      1,
      line
    );
  }
  const again = writeProject(root, OPTIONS);
  assert.ok(again.skipped.includes(".gitignore"));
  assert.equal(read(root, ".gitignore"), once);
});

test("merges yaml.schemas into an existing .vscode/settings.json", () => {
  const root = emptyFolder();
  const file = path.join(".vscode", "settings.json");
  fs.mkdirSync(path.join(root, ".vscode"));
  fs.writeFileSync(
    path.join(root, file),
    JSON.stringify({
      "editor.tabSize": 2,
      "yaml.schemas": { "./mine.json": "other/*.yaml" },
    })
  );
  const result = writeProject(root, OPTIONS);
  assert.ok(result.written.includes(file));
  const settings: unknown = JSON.parse(read(root, file));
  assert.deepEqual(settings, {
    "editor.tabSize": 2,
    "yaml.schemas": { "./mine.json": "other/*.yaml", ...YAML_SCHEMAS },
  });
  assert.ok(writeProject(root, OPTIONS).skipped.includes(file));
});

test("ensureSchemas writes once, then reports nothing to write", () => {
  const root = emptyFolder();
  assert.equal(ensureSchemas(root), true);
  assert.ok(
    fs.existsSync(path.join(root, ".nemo", "schema", "test-file.schema.json"))
  );
  assert.equal(ensureSchemas(root), false);
});

test("the starter templates ship with the package", () => {
  for (const file of ["config.yaml", "plugins.ts", "env.example"]) {
    assert.ok(fs.existsSync(packagePath("scaffolds", "project", file)), file);
  }
});
