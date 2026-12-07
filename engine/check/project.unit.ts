import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { parse } from "yaml";
import { e2eConfigSchema } from "../config";
import { writeGeneratedProject } from "../init/project";
import { testFileSchema } from "../schema";
import { stepByKeyword } from "../steps";
import type { ICheckProjectInput } from "../types";
import { checkAiSettings } from "./ai";
import { checkProjectFiles } from "./project";

const INPUT: ICheckProjectInput = {
  site: {
    baseUrl: "https://www.example.com",
    pages: ["/", "/pricing", "/blog/a post: with colons #1"],
    offSite: [],
  },
  devices: ["desktop", "phone"],
  phoneDevice: "Pixel 7",
  ai: null,
};

const folders: string[] = [];
after(() => {
  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

function newFolder(): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-check-save-"));
  folders.push(folder);
  return folder;
}

const DESKTOP_TESTS = path.join("tests", "desktop.test.yaml");
const PHONE_TESTS = path.join("tests", "phone.test.yaml");

function config(files: Record<string, string>) {
  const parsed = e2eConfigSchema.safeParse(
    parse(files["nemo.config.yaml"] ?? "")
  );
  assert.ok(parsed.success, parsed.error?.message);
  return parsed.data;
}

// A test file as the engine reads it: the file's schema, then each step's own.
function testFile(files: Record<string, string>, file: string) {
  const parsed = testFileSchema.safeParse(parse(files[file] ?? ""));
  assert.ok(parsed.success, parsed.error?.message);
  for (const testCase of parsed.data.tests) {
    for (const step of testCase.steps) {
      for (const [keyword, args] of Object.entries(step)) {
        const registered = stepByKeyword(keyword);
        assert.ok(registered !== undefined, `no step ${keyword}`);
        const checked = registered.schema.safeParse(args);
        assert.ok(checked.success, `${keyword}: ${checked.error?.message}`);
      }
    }
  }
  return parsed.data;
}

function keywords(steps: Record<string, unknown>[]): string[] {
  return steps.flatMap((step) => Object.keys(step));
}

test("the generated config validates: one environment, a read-only tier and a profile per device", () => {
  const files = checkProjectFiles(INPUT);
  assert.deepEqual(
    Object.keys(files).sort(),
    [DESKTOP_TESTS, "nemo.config.yaml", PHONE_TESTS].sort()
  );
  const settings = config(files);
  assert.deepEqual(Object.keys(settings.environments), ["site"]);
  assert.equal(settings.environments.site?.base_url, "https://www.example.com");
  assert.equal(settings.environments.site?.credentials, undefined);
  assert.equal(settings.default_profile, "desktop");
  assert.deepEqual(settings.profiles.desktop?.tiers, ["smoke"]);
  assert.equal(settings.profiles.desktop?.device, undefined);
  assert.deepEqual(settings.profiles.phone?.tiers, ["phone"]);
  assert.equal(settings.profiles.phone?.device, "Pixel 7");
  for (const tier of Object.values(settings.tiers)) {
    assert.equal(tier.read_only, true);
    assert.equal(tier.workers, 2);
    assert.equal(tier.retries, 0);
  }
  assert.deepEqual(
    {
      auto_check: settings.error_monitor.auto_check,
      console_errors: settings.error_monitor.console_errors,
      site_errors: settings.error_monitor.site_errors,
    },
    { auto_check: true, console_errors: true, site_errors: true }
  );
  assert.equal(settings.ai, undefined);
});

test("the generated tests validate: one per page, only goto, and fits-width on the phone only", () => {
  const files = checkProjectFiles(INPUT);
  const desktop = testFile(files, DESKTOP_TESTS);
  const phone = testFile(files, PHONE_TESTS);
  assert.doesNotMatch(files[PHONE_TESTS] ?? "", /[&*]a1/);
  assert.equal(desktop.tier, "smoke");
  assert.equal(phone.tier, "phone");
  assert.deepEqual(
    desktop.tests.map((each) => each.name),
    INPUT.site.pages
  );
  assert.deepEqual(
    phone.tests.map((each) => each.name),
    INPUT.site.pages
  );
  for (const each of desktop.tests) {
    assert.deepEqual(each.steps, [{ goto: each.name }]);
  }
  for (const each of phone.tests) {
    assert.deepEqual(each.steps, [
      { goto: each.name },
      { expect_fits_width: true },
    ]);
  }
});

test("--ai with a key: the ai section and an ai_check on every page; without a key, neither", () => {
  assert.equal(checkAiSettings({}), null);
  const ai = checkAiSettings({ QA_AI_ANTHROPIC_KEY: "key" });
  assert.ok(ai !== null);
  assert.equal(ai.models.judge?.key, "QA_AI_ANTHROPIC_KEY");
  assert.equal(
    checkAiSettings({ QA_AI_OPENAI_KEY: "key", QA_AI_ANTHROPIC_KEY: "key" })
      ?.models.judge?.protocol,
    "openai"
  );
  const files = checkProjectFiles({ ...INPUT, ai });
  assert.equal(config(files).ai?.judge.model, "judge");
  for (const file of [DESKTOP_TESTS, PHONE_TESTS]) {
    for (const each of testFile(files, file).tests) {
      assert.equal(keywords(each.steps).at(-1), "ai_check");
    }
  }
});

test("one device only: its profile is the default and the other has no file", () => {
  const files = checkProjectFiles({ ...INPUT, devices: ["phone"] });
  assert.deepEqual(
    Object.keys(files).sort(),
    ["nemo.config.yaml", PHONE_TESTS].sort()
  );
  const settings = config(files);
  assert.equal(settings.default_profile, "phone");
  assert.deepEqual(Object.keys(settings.profiles), ["phone"]);
});

test("--save writes the project with nemo-qa in package.json and never overwrites a file", () => {
  const root = newFolder();
  fs.mkdirSync(path.join(root, "tests"));
  fs.writeFileSync(path.join(root, PHONE_TESTS), "mine\n");
  fs.writeFileSync(path.join(root, "package.json"), "{}\n");
  const files = checkProjectFiles(INPUT);
  const result = writeGeneratedProject(root, files, "9.9.9");
  assert.deepEqual(
    [...result.skipped].sort(),
    ["package.json", PHONE_TESTS].sort()
  );
  assert.ok(result.written.includes("nemo.config.yaml"));
  assert.ok(result.written.includes(DESKTOP_TESTS));
  assert.ok(result.written.includes("nemo.plugins.ts"));
  assert.ok(result.written.includes(".gitignore"));
  assert.ok(result.written.includes(".env.example"));
  assert.ok(result.written.includes(path.join(".vscode", "settings.json")));
  assert.equal(fs.readFileSync(path.join(root, PHONE_TESTS), "utf8"), "mine\n");
  assert.equal(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
    "{}\n"
  );
  assert.ok(
    !fs.existsSync(path.join(root, "tests", "smoke", "example.test.yaml"))
  );

  const again = writeGeneratedProject(root, files, "9.9.9");
  assert.deepEqual(again.written, []);

  const fresh = newFolder();
  writeGeneratedProject(fresh, files, "9.9.9");
  const manifest: unknown = JSON.parse(
    fs.readFileSync(path.join(fresh, "package.json"), "utf8")
  );
  assert.deepEqual(manifest, {
    name: path.basename(fresh).toLowerCase(),
    private: true,
    devDependencies: { "nemo-qa": "9.9.9" },
  });
});

test("--save next to an e2e.config.yaml keeps it and writes no second config", () => {
  const root = newFolder();
  fs.writeFileSync(path.join(root, "e2e.config.yaml"), "old: true\n");
  const result = writeGeneratedProject(root, checkProjectFiles(INPUT), "9.9.9");
  assert.ok(result.skipped.includes("e2e.config.yaml"));
  assert.ok(!fs.existsSync(path.join(root, "nemo.config.yaml")));
});
