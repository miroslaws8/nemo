import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { z } from "zod";
import { actionRepoFiles, actionRepoReadme } from "./action-repo.mts";

// nemo-check, the repository GitHub Marketplace lists the action from: what pnpm action:repo
// writes there from check/.

const ROOT = path.resolve(import.meta.dirname, "..");
const ACTION_PATH_SCRIPT = /\$GITHUB_ACTION_PATH\/([\w.-]+)/g;
const actionSchema = z.object({
  name: z.string(),
  description: z.string(),
  branding: z.object({ icon: z.string(), color: z.string() }),
  runs: z.object({ steps: z.array(z.object({ run: z.string().optional() })) }),
});

test("nemo-check holds action.yml at its root, every script it runs and the licence", () => {
  const files = actionRepoFiles(ROOT);
  const names = files.map((file) => file.name);
  assert.ok(names.includes("action.yml"));
  assert.ok(names.includes("LICENSE"));
  const action = actionSchema.parse(
    parse(files.find((file) => file.name === "action.yml")?.text ?? "")
  );
  const scripts = action.runs.steps.flatMap((step) =>
    [...(step.run ?? "").matchAll(ACTION_PATH_SCRIPT)].map(
      (match) => match[1] ?? ""
    )
  );
  assert.ok(scripts.length > 0);
  for (const script of scripts) {
    assert.ok(names.includes(script), `${script} is not written to nemo-check`);
  }
});

test("the scripts nemo-check holds import only Node and each other", () => {
  const files = actionRepoFiles(ROOT);
  const names = new Set(files.map((file) => file.name));
  for (const file of files.filter((each) => each.name.endsWith(".mjs"))) {
    for (const match of file.text.matchAll(/from "([^"]+)"/g)) {
      const source = match[1] ?? "";
      assert.ok(
        source.startsWith("node:") ||
          (source.startsWith("./") && names.has(source.slice(2))),
        `${file.name} imports ${source}`
      );
    }
  }
});

test("its README names nemo-check and links into nemo on GitHub", () => {
  const readme =
    actionRepoFiles(ROOT).find((file) => file.name === "README.md")?.text ?? "";
  assert.doesNotMatch(readme, /miroslaws8\/nemo\/check@/);
  assert.match(readme, /uses: miroslaws8\/nemo-check@v0/);
  assert.doesNotMatch(readme, /\]\(\.\.\//);
  assert.equal(
    actionRepoReadme("See [the guide](../docs/guide.md#x)."),
    [
      "<!-- Written by `pnpm action:repo` from check/ in https://github.com/miroslaws8/nemo: change it there. -->",
      "See [the guide](https://github.com/miroslaws8/nemo/blob/main/docs/guide.md#x).",
    ].join("\n")
  );
});
