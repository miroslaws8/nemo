import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { configPath } from "../paths";
import { planEnvironmentSave } from "./save-plan";

const CONFIG_TEXT = fs.readFileSync(configPath(), "utf8");
const BASE = { base_url: "https://app.example.com" };

test("planEnvironmentSave returns both new texts", () => {
  const plan = planEnvironmentSave(
    CONFIG_TEXT,
    "A=1\n",
    "uat",
    BASE,
    new Map([["QA_UAT_EMAIL", "me@x.io"]])
  );
  assert.match(plan.configText, /^ {2}uat:$/m);
  assert.equal(plan.envText, "A=1\nQA_UAT_EMAIL=me@x.io\n");
});

test("planEnvironmentSave throws, producing nothing, when a secret is refused", () => {
  assert.throws(
    () =>
      planEnvironmentSave(
        CONFIG_TEXT,
        "",
        "uat",
        BASE,
        new Map([["QA_UAT_PASSWORD", "a\nb"]])
      ),
    /cannot span lines/
  );
});

test("planEnvironmentSave throws when the config refuses the environment", () => {
  assert.throws(
    () => planEnvironmentSave(CONFIG_TEXT, "", "staging", BASE, new Map()),
    /already exists/
  );
});
