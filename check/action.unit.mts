import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { z } from "zod";

// check/action.yml's shape: a composite action whose inputs reach its scripts only through `env`
// (never `${{ inputs.… }}` inside a script: a URL would become shell), and whose default nemo-qa
// is the version this repository releases (pnpm release sets both).

const HERE = import.meta.dirname;
const ACTION = parse(fs.readFileSync(path.join(HERE, "action.yml"), "utf8"));
const PACKAGE = z
  .object({ version: z.string() })
  .parse(
    JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8"))
  );

const inputSchema = z.strictObject({
  description: z.string().min(1),
  required: z.boolean(),
  default: z.string().optional(),
});

const stepSchema = z.strictObject({
  name: z.string().min(1),
  id: z.string().optional(),
  if: z.string().optional(),
  uses: z.string().optional(),
  with: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  shell: z.literal("bash").optional(),
  env: z.record(z.string(), z.string()).optional(),
  run: z.string().optional(),
});

const actionSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  author: z.string(),
  branding: z.strictObject({ icon: z.string(), color: z.string() }),
  inputs: z.record(z.string(), inputSchema),
  outputs: z.record(
    z.string(),
    z.strictObject({ description: z.string(), value: z.string() })
  ),
  runs: z.strictObject({
    using: z.literal("composite"),
    steps: z.array(stepSchema).min(1),
  }),
});

const action = actionSchema.parse(ACTION);

test("the inputs the README documents, url the only required one", () => {
  assert.deepEqual(Object.keys(action.inputs), [
    "url",
    "pages",
    "device",
    "phone",
    "desktop",
    "comment",
    "fail-on-problems",
    "version",
    "pull-request",
    "artifact-name",
    "badge",
    "badge-branch",
    "github-token",
  ]);
  assert.deepEqual(
    Object.entries(action.inputs)
      .filter(([, input]) => input.required)
      .map(([name]) => name),
    ["url"]
  );
  assert.deepEqual(Object.keys(action.outputs), [
    "problems",
    "ok",
    "report-artifact",
  ]);
});

test("every output comes from a step that exists", () => {
  const ids = new Set(action.runs.steps.map((step) => step.id));
  for (const [name, output] of Object.entries(action.outputs)) {
    const step = output.value.match(/steps\.([\w-]+)\.outputs/)?.[1];
    assert.ok(step !== undefined && ids.has(step), `${name}: ${output.value}`);
  }
});

test("a step either uses an action at a major version or runs bash, with no input in its script", () => {
  for (const step of action.runs.steps) {
    if (step.uses !== undefined) {
      assert.match(step.uses, /^actions\/[\w-]+@v\d+$/, step.name);
      assert.equal(step.run, undefined, step.name);
    } else {
      assert.equal(step.shell, "bash", step.name);
      assert.ok(step.run !== undefined, step.name);
      assert.doesNotMatch(step.run, /\$\{\{/, `${step.name}: \${{ }} in run`);
    }
  }
});

test("the default nemo-qa is the version this repository releases", () => {
  assert.equal(action.inputs["version"]?.default, PACKAGE.version);
});
