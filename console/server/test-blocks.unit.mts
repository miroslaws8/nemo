import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { testFileSchema } from "../../engine/schema.ts";
import {
  addFirstTest,
  addTest,
  canAddFirstTest,
  blockAtLine,
  duplicateStep,
  insertSteps,
  moveStep,
  readOutline,
  removeStep,
  removeTest,
  renameTest,
  replaceRaw,
  replaceStep,
  seedText,
  setHeader,
  setStepField,
} from "../shared/test-blocks.ts";
import type { IOutlineStep, ITestOutline } from "../shared/types.ts";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function outlineOf(text: string): ITestOutline {
  const result = readOutline(text);
  if (result.state !== "outline") {
    assert.fail(`expected an outline, got ${JSON.stringify(result)}`);
  }
  return result.outline;
}

function stepOf(text: string, test: number, step: number): IOutlineStep {
  const found = outlineOf(text).tests[test]?.steps[step];
  if (found === undefined) {
    assert.fail(`no step ${step} in test ${test}`);
  }
  return found;
}

function repoFiles(pattern: string): string[] {
  const files = globSync(pattern, { cwd: REPO_ROOT });
  assert.ok(files.length > 0, `no files match ${pattern}`);
  return files;
}

// The dotted key of an item's first scalar leaf, and that leaf's value; null: none.
function firstScalarLeaf(
  step: IOutlineStep
): { key: string; value: unknown } | null {
  if (step.keyword === null) {
    return null;
  }
  const args = step.args;
  if (args === null || typeof args !== "object") {
    return { key: step.keyword, value: args };
  }
  if (Array.isArray(args)) {
    return null;
  }
  const [first] = Object.entries(args);
  if (first === undefined) {
    return null;
  }
  const [firstKey, firstValue] = first;
  if (firstValue !== null && typeof firstValue === "object") {
    return null;
  }
  return { key: `${step.keyword}.${firstKey}`, value: firstValue };
}

const HAND_WRITTEN = `# A hand-written file: comments and flow styles stay as written.
suite: Pricing
tier: smoke
tags: [demo, mobile]

tests:
  - name: >
      opens the pricing
      from the landing
    steps:
      - goto: /
      # the menu, on a phone
      - open_menu_link: { link: Pricing }
      - expect_visible: { css: h1 }  # the title
`;

describe("the test outline and its edits", () => {
  it("every repo test and scaffold file survives a no-op edit", () => {
    const files = [
      ...repoFiles("examples/demo/tests/**/*.test.yaml"),
      ...repoFiles("scaffolds/*.yaml"),
    ];
    for (const file of files) {
      const text = readFileSync(path.join(REPO_ROOT, file), "utf8");
      const outline = outlineOf(text);
      assert.ok(outline.tests.length > 0, file);
      for (const test of outline.tests) {
        for (const step of test.steps) {
          const where = `${file}: test ${test.index}, step ${step.index}`;
          assert.equal(
            replaceStep(text, test.index, step.index, step.text),
            text,
            where
          );
          const leaf = firstScalarLeaf(step);
          if (leaf !== null) {
            assert.equal(
              setStepField(text, test.index, step.index, leaf.key, leaf.value),
              text,
              `${where}: ${leaf.key}`
            );
          }
          if (leaf !== null && typeof leaf.value === "string") {
            // A real splice: one line changes, and the step reads the new value back.
            const changedValue = `${leaf.value} x`;
            const edited = setStepField(
              text,
              test.index,
              step.index,
              leaf.key,
              changedValue
            );
            const oldLines = text.split("\n");
            const newLines = edited.split("\n");
            assert.equal(newLines.length, oldLines.length, where);
            assert.equal(
              oldLines.filter((line, index) => line !== newLines[index]).length,
              1,
              where
            );
            const reread = stepOf(edited, test.index, step.index);
            assert.deepEqual(
              firstScalarLeaf(reread),
              { key: leaf.key, value: changedValue },
              where
            );
          }
        }
      }
    }
  });

  it("an edit changes only the edited step's lines", () => {
    const before = outlineOf(HAND_WRITTEN);
    const span = before.tests[0]?.steps[1]?.span;
    assert.deepEqual(span, { first: 12, last: 13 });
    const edited = replaceStep(HAND_WRITTEN, 0, 1, {
      keyword: "click",
      args: { button: "Pricing" },
    });
    const oldLines = HAND_WRITTEN.split("\n");
    const newLines = edited.split("\n");
    assert.deepEqual(newLines.slice(0, 11), oldLines.slice(0, 11));
    assert.deepEqual(newLines.slice(-2), oldLines.slice(-2));
    assert.ok(
      edited.includes("      - expect_visible: { css: h1 }  # the title\n")
    );
    assert.ok(
      edited.includes(
        "      # the menu, on a phone\n      - click: { button: Pricing }\n"
      )
    );
    const step = stepOf(edited, 0, 1);
    assert.equal(step.keyword, "click");
    assert.deepEqual(step.args, { button: "Pricing" });
    assert.equal(
      outlineOf(edited).tests[0]?.name,
      "opens the pricing from the landing\n"
    );
  });

  it("a field edit changes only that value", () => {
    const text = `suite: Sign-in
tier: smoke
tests:
  - name: signs in
    steps:
      - fill:
          label: Email
          # the account's address
          value: old
        name: >
          types the address
          of the account
      - click: { button: Save }
`;
    const edited = setStepField(text, 0, 0, "fill.value", "new");
    const oldLines = text.split("\n");
    const newLines = edited.split("\n");
    assert.equal(newLines.length, oldLines.length);
    const changed = oldLines.flatMap((line, index) =>
      line === newLines[index] ? [] : [index]
    );
    assert.deepEqual(changed, [8]);
    assert.equal(newLines[8], "          value: new");

    // A value that would not stay plain inside a flow map is double-quoted.
    const quoted = setStepField(text, 0, 1, "click.button", "Save, then close");
    assert.ok(
      quoted.includes('      - click: { button: "Save, then close" }\n')
    );
    assert.deepEqual(stepOf(quoted, 0, 1).args, { button: "Save, then close" });

    // The same value changes nothing.
    assert.equal(setStepField(text, 0, 0, "fill.value", "old"), text);

    // Adding and removing a key render the item alone; the other items stay.
    const withWhen = setStepField(text, 0, 1, "when", "env.mobile");
    assert.ok(
      withWhen.endsWith(
        "      - click: { button: Save }\n        when: env.mobile\n"
      )
    );
    assert.equal(stepOf(withWhen, 0, 1).modifiers.when, "env.mobile");
    assert.equal(
      withWhen.slice(0, text.indexOf("      - click")),
      text.slice(0, text.indexOf("      - click"))
    );
    const withoutName = setStepField(text, 0, 0, "name", undefined);
    assert.deepEqual(stepOf(withoutName, 0, 0).modifiers, {});
    assert.ok(withoutName.endsWith("      - click: { button: Save }\n"));
  });

  it("an empty value is written after its colon", () => {
    const text =
      "suite:\ntier: smoke\ntests:\n  - name:\n    steps:\n      - goto:\n      - click: b\n";
    assert.equal(
      setStepField(text, 0, 0, "goto", "/x"),
      text.replace("- goto:\n", "- goto: /x\n")
    );
    assert.equal(
      setHeader(text, "suite", "S"),
      text.replace("suite:\n", "suite: S\n")
    );
    assert.equal(
      renameTest(text, 0, "N"),
      text.replace("- name:\n", "- name: N\n")
    );
  });

  it("a re-rendered item keeps each comment after it once", () => {
    const text = `suite: x
tier: smoke
tests:
  - name: a
    steps:
      - repeat:
          until: { css: h1 }
          steps:
            - click: { button: More }
            # - click: { button: Less }
        # after the repeat
      # a note above goto
      - goto: /
`;
    const edited = setStepField(text, 0, 0, "when", "env.mobile");
    for (const comment of [
      "# - click: { button: Less }",
      "# after the repeat",
      "# a note above goto",
    ]) {
      assert.equal(edited.split(comment).length, 2, comment);
    }
    assert.ok(edited.startsWith(text.slice(0, text.indexOf("      - repeat"))));
    assert.ok(edited.endsWith("      # a note above goto\n      - goto: /\n"));
    assert.equal(stepOf(edited, 0, 0).modifiers.when, "env.mobile");
    assert.equal(stepOf(edited, 0, 1).keyword, "goto");
  });

  it("insert, move, duplicate and remove keep the other items as written", () => {
    const head = `suite: Steps
tier: smoke
tests:
  - name: three steps
    steps:
`;
    const text = `${head}      - goto: /
      - click: { button: A }
      # the third
      - expect_visible: { css: h1 }
`;
    assert.equal(
      moveStep(text, 0, 2, 0),
      `${head}      # the third
      - expect_visible: { css: h1 }
      - goto: /
      - click: { button: A }
`
    );
    assert.equal(
      moveStep(text, 0, 0, 2),
      `${head}      - click: { button: A }
      # the third
      - expect_visible: { css: h1 }
      - goto: /
`
    );
    assert.equal(
      duplicateStep(text, 0, 1),
      `${head}      - goto: /
      - click: { button: A }
      - click: { button: A }
      # the third
      - expect_visible: { css: h1 }
`
    );
    assert.equal(
      removeStep(text, 0, 2),
      `${head}      - goto: /
      - click: { button: A }
`
    );
    assert.equal(
      insertSteps(text, 0, 1, [
        { keyword: "expect_url", args: { matches: "/pricing" } },
        {
          keyword: "fill",
          args: { label: "Email", value: "" },
          comment: "a password: not recorded",
        },
      ]),
      `${head}      - goto: /
      - expect_url: { matches: /pricing }
      - fill: { label: Email, value: "" } # a password: not recorded
      - click: { button: A }
      # the third
      - expect_visible: { css: h1 }
`
    );
    assert.equal(
      insertSteps(text, 0, 3, [{ keyword: "expect_no_errors", args: true }]),
      `${text}      - expect_no_errors: true
`
    );

    // An empty flow list becomes a block list, and removing the last step leaves one.
    const empty = `${head.replace("    steps:\n", "    steps: []\n")}`;
    assert.equal(outlineOf(empty).tests[0]?.steps.length, 0);
    const first = insertSteps(empty, 0, 0, [{ keyword: "goto", args: "/" }]);
    assert.equal(first, `${head}      - goto: /\n`);
    assert.equal(removeStep(first, 0, 0), empty);
  });

  it("header and test edits splice their own lines", () => {
    assert.equal(
      setHeader(HAND_WRITTEN, "tier", "regression"),
      HAND_WRITTEN.replace("tier: smoke", "tier: regression")
    );
    assert.equal(
      setHeader(HAND_WRITTEN, "tags", ["demo", "mobile", "pricing"]),
      HAND_WRITTEN.replace(
        "tags: [demo, mobile]",
        "tags: [demo, mobile, pricing]"
      )
    );
    assert.equal(
      setHeader(HAND_WRITTEN, "suite", "Prices: on a phone"),
      HAND_WRITTEN.replace("suite: Pricing", 'suite: "Prices: on a phone"')
    );
    const bare = "suite: x\ntests:\n  - name: a\n    steps:\n      - goto: /\n";
    assert.equal(
      setHeader(setHeader(bare, "tags", ["a", "b"]), "tier", "smoke"),
      "suite: x\ntier: smoke\ntags: [a, b]\ntests:\n  - name: a\n    steps:\n      - goto: /\n"
    );
    const renamed = renameTest(HAND_WRITTEN, 0, "opens the pricing");
    assert.equal(
      renamed,
      HAND_WRITTEN.replace(
        "  - name: >\n      opens the pricing\n      from the landing\n",
        "  - name: opens the pricing\n"
      )
    );
    const added = addTest(HAND_WRITTEN, "a second test");
    assert.equal(
      added,
      `${HAND_WRITTEN}  - name: a second test\n    steps: []\n`
    );
    assert.equal(outlineOf(added).tests[1]?.name, "a second test");
    assert.equal(removeTest(added, 1), HAND_WRITTEN);
    assert.equal(
      removeTest(HAND_WRITTEN, 0),
      HAND_WRITTEN.slice(0, HAND_WRITTEN.indexOf("tests:")) + "tests: []\n"
    );
  });

  it("a template call, repeat and a step with when read with their own text", () => {
    const landing = readFileSync(
      path.join(REPO_ROOT, "examples/demo/tests/landing.test.yaml"),
      "utf8"
    );
    const menu = outlineOf(landing)
      .tests.flatMap((test) => test.steps)
      .find((step) => step.keyword === "open_menu_link");
    assert.ok(menu);
    assert.deepEqual(menu.args, { link: "Pricing" });
    assert.equal(
      menu.text,
      "open_menu_link: { link: Pricing } # templates/menu-link.template.yaml"
    );

    const text = `suite: Modifiers
tier: smoke
tests:
  - name: reads them
    steps:
      - goto: /pricing
        when: env.mobile
        name: open the pricing
      - repeat:
          until: { css: h1 }
          max: 3
          steps:
            - click: { button: More }
      - goto: /
        unless: env.mobile
        click: { button: A }
`;
    const goto = stepOf(text, 0, 0);
    assert.equal(goto.keyword, "goto");
    assert.equal(goto.args, "/pricing");
    assert.deepEqual(goto.modifiers, {
      when: "env.mobile",
      name: "open the pricing",
    });
    assert.equal(
      goto.text,
      "goto: /pricing\nwhen: env.mobile\nname: open the pricing"
    );
    const repeat = stepOf(text, 0, 1);
    assert.equal(repeat.keyword, "repeat");
    assert.equal(
      repeat.text,
      "repeat:\n  until: { css: h1 }\n  max: 3\n  steps:\n    - click: { button: More }"
    );
    assert.deepEqual(repeat.span, { first: 9, last: 13 });
    const several = stepOf(text, 0, 2);
    assert.equal(several.keyword, null);
    assert.deepEqual(several.modifiers, { unless: "env.mobile" });
  });

  it("blank text is empty, a file without tests is an error at its line", () => {
    assert.deepEqual(readOutline(""), { state: "empty" });
    assert.deepEqual(readOutline("  \n"), { state: "empty" });
    const noTests = readOutline("suite: x\ntier: smoke\n");
    assert.equal(noTests.state, "error");
    const notYaml = readOutline("suite: x\n  bad: [");
    assert.equal(notYaml.state, "error");
    assert.equal(notYaml.state === "error" ? notYaml.line : null, 2);
    const noSteps = readOutline(
      "suite: x\ntier: smoke\ntests:\n  - name: a\n    steps: none\n"
    );
    assert.deepEqual(noSteps, {
      state: "error",
      message:
        "the builder shows a file with a tests: list, each test with steps:",
      line: 5,
    });
    assert.throws(() => insertSteps("", 0, 0, []), /fix it in the YAML tab/);
    assert.throws(
      () => setHeader("a: [", "tier", "smoke"),
      /fix it in the YAML tab/
    );
  });

  it("blockAtLine maps a problem's line to its block", () => {
    const text = `# yaml-language-server: $schema=../../schema/test-file.schema.json
suite: Blocks
tier: regression
tags: []
setup:
  - quiz
tests:
  - name: first
    timeout: 1m
    steps:
      - goto: /
      - click:
          button: Save
`;
    const outline = outlineOf(text);
    assert.deepEqual(blockAtLine(outline, 1), { kind: "header" });
    assert.deepEqual(blockAtLine(outline, 3), { kind: "header" });
    assert.deepEqual(blockAtLine(outline, 5), { kind: "raw", key: "setup" });
    assert.deepEqual(blockAtLine(outline, 6), { kind: "raw", key: "setup" });
    assert.deepEqual(blockAtLine(outline, 8), { kind: "test", test: 0 });
    assert.deepEqual(blockAtLine(outline, 9), {
      kind: "raw",
      key: "tests.0.timeout",
    });
    assert.deepEqual(blockAtLine(outline, 13), {
      kind: "step",
      test: 0,
      step: 1,
    });
    assert.equal(blockAtLine(outline, 40), null);
    assert.deepEqual(
      outline.raw.map((part) => part.key),
      ["setup", "tests.0.timeout"]
    );
    assert.equal(outline.raw[0]?.text, "setup:\n  - quiz");
    assert.equal(outline.raw[1]?.text, "timeout: 1m");
  });

  it("raw parts are written back as written", () => {
    const files = [
      ...repoFiles("examples/demo/tests/**/*.test.yaml"),
      ...repoFiles("scaffolds/*.yaml"),
    ];
    let parts = 0;
    for (const file of files) {
      const text = readFileSync(path.join(REPO_ROOT, file), "utf8");
      for (const part of outlineOf(text).raw) {
        parts += 1;
        assert.equal(
          replaceRaw(text, part.key, part.text),
          text,
          `${file}: ${part.key}`
        );
      }
    }
    assert.ok(parts > 0, "no repo file has a raw part");

    const text = `# yaml-language-server: $schema=../../schema/test-file.schema.json
suite: Raw
tier: regression
tags: [demo]
# made before the test
setup:
  - quiz
each:
  as: row
  items: [{ name: a }]
tests:
  - name: first
    timeout: 1m
    steps:
      - goto: /
`;
    const setup = outlineOf(text).raw.find((part) => part.key === "setup");
    assert.equal(setup?.text, "setup:\n  - quiz");
    const edited = replaceRaw(
      text,
      "setup",
      "setup:\n  - quiz\n  - course: { as: other }"
    );
    assert.equal(
      edited,
      text.replace("  - quiz\n", "  - quiz\n  - course: { as: other }\n")
    );
    assert.equal(
      replaceRaw(text, "tests.0.timeout", "timeout: 2m"),
      text.replace("timeout: 1m", "timeout: 2m")
    );
    assert.throws(() => replaceRaw(text, "nothing", "x: 1"), /no raw part/);
    assert.throws(
      () => replaceRaw("a: [", "setup", ""),
      /fix it in the YAML tab/
    );
  });

  it("seedText makes a file the engine's schema accepts", () => {
    const text = seedText("Pricing", "smoke", "A new test", {
      keyword: "goto",
      args: "/",
    });
    const parsed = testFileSchema.safeParse(parse(text));
    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
    const outline = outlineOf(text);
    assert.equal(outline.header.suite, "Pricing");
    assert.equal(outline.tests[0]?.steps[0]?.keyword, "goto");
  });

  it("addFirstTest gives a header with no tests a first test and keeps its lines", () => {
    const text = "# my suite\nsuite: x\ntier: smoke\n";
    assert.equal(canAddFirstTest(text), true);
    assert.equal(canAddFirstTest("suite: x\ntests: []\n"), false);
    assert.equal(canAddFirstTest(""), false);
    assert.equal(canAddFirstTest("a: ["), false);
    const written = addFirstTest(text, "A new test", {
      keyword: "goto",
      args: "/",
    });
    assert.ok(written.startsWith(text));
    const parsed = testFileSchema.safeParse(parse(written));
    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
    assert.equal(outlineOf(written).tests[0]?.steps[0]?.keyword, "goto");
    assert.throws(() =>
      addFirstTest(written, "again", { keyword: "goto", args: "/" })
    );
    const bare = addFirstTest("suite: x\ntier: smoke", "T", {
      keyword: "goto",
      args: "/",
    });
    assert.ok(bare.startsWith("suite: x\ntier: smoke\n"));
    assert.ok(testFileSchema.safeParse(parse(bare)).success);
  });
});
