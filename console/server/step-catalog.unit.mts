import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { LOCATOR_KEYS } from "../../engine/schema.ts";
import { steps } from "../../engine/steps/index.ts";
import { parse } from "yaml";
import {
  buildCatalog,
  formFor,
  groupForms,
  isFragile,
  MORE_GROUP,
  STEP_GROUPS,
  STEP_INFO,
  STEP_TITLES,
  stepSummary,
  targetWords,
  TARGET_LOCATOR_KEYS,
} from "../shared/step-catalog.ts";

const catalog = buildCatalog(
  JSON.parse(readFileSync("schema/test-file.schema.json", "utf8"))
);

describe("buildCatalog", () => {
  it("has a form for every action keyword and none for templates or repeat", () => {
    for (const step of steps()) {
      assert.ok(catalog.forms.has(step.keyword), step.keyword);
    }
    assert.equal(catalog.forms.has("open_menu_link"), false);
    assert.equal(catalog.forms.has("repeat"), false);
    assert.equal(catalog.forms.size, steps().length);
  });

  it("lists the first form of every keyword in the palette", () => {
    assert.deepEqual(
      catalog.palette.map((form) => form.keyword),
      steps().map((step) => step.keyword)
    );
  });

  it("titles the steps", () => {
    assert.equal(STEP_TITLES.fill, "Type into a field");
    assert.equal(
      catalog.palette.find((f) => f.keyword === "fill")?.title,
      "Type into a field"
    );
  });

  it("knows the locator keys of the engine", () => {
    assert.deepEqual([...TARGET_LOCATOR_KEYS].sort(), [...LOCATOR_KEYS].sort());
  });

  it("gives press a scalar and an object form", () => {
    const forms = catalog.forms.get("press") ?? [];
    assert.deepEqual(
      forms.map((form) => [form.shape, form.target]),
      [
        ["scalar", false],
        ["object", true],
      ]
    );
    assert.deepEqual(
      forms[1].fields.map((field) => field.key),
      ["key"]
    );
  });

  it("gives flag steps no fields", () => {
    const form = catalog.forms.get("expect_no_errors")?.[0];
    assert.equal(form?.shape, "flag");
    assert.deepEqual(form?.fields, []);
  });

  it("reads field kinds, choices and descriptions", () => {
    const agent = catalog.forms.get("agent") ?? [];
    assert.equal(agent[0].shape, "scalar");
    const fields = Object.fromEntries(
      agent[1].fields.map((field) => [field.key, field])
    );
    assert.equal(fields.do.kind, "texts");
    assert.equal(fields.checks.kind, "texts");
    assert.equal(fields.safety.kind, "choice");
    assert.deepEqual(fields.safety.choices, ["read_only", "records_activity"]);
    const check = (catalog.forms.get("ai_check") ?? [])[1];
    const blocking = check.fields.find((field) => field.key === "blocking");
    assert.equal(blocking?.kind, "boolean");
    assert.equal(
      check.fields.find((f) => f.key === "question")?.required,
      true
    );
    const expectForm = (catalog.forms.get("expect") ?? [])[0];
    assert.equal(
      expectForm.fields.find((field) => field.key === "count")?.kind,
      "number"
    );
  });
});

describe("formFor", () => {
  it("finds the object form of a target step", () => {
    const form = formFor(catalog, {
      keyword: "click",
      args: { button: "Go" },
      modifiers: {},
    });
    assert.equal(form?.shape, "object");
    assert.equal(form?.target, true);
  });

  it("takes a target with name and exact", () => {
    assert.ok(
      formFor(catalog, {
        keyword: "click",
        args: { role: "link", name: "Docs", exact: true },
        modifiers: { name: "Open docs" },
      })
    );
  });

  it("makes a raw block of a target with more than a locator", () => {
    for (const extra of [{ in: "dialog" }, { has_text: "x" }, { nth: 1 }]) {
      assert.equal(
        formFor(catalog, {
          keyword: "click",
          args: { button: "Go", ...extra },
          modifiers: {},
        }),
        null
      );
    }
  });

  it("makes a raw block of a target with two locators or none", () => {
    assert.equal(
      formFor(catalog, {
        keyword: "click",
        args: { button: "Go", text: "x" },
        modifiers: {},
      }),
      null
    );
    assert.equal(
      formFor(catalog, { keyword: "click", args: {}, modifiers: {} }),
      null
    );
  });

  it("makes a raw block of a step with when or unless", () => {
    assert.equal(
      formFor(catalog, {
        keyword: "click",
        args: { button: "Go" },
        modifiers: { when: "x" },
      }),
      null
    );
    assert.equal(
      formFor(catalog, {
        keyword: "goto",
        args: "/",
        modifiers: { unless: "y" },
      }),
      null
    );
  });

  it("picks the alternative that matches", () => {
    assert.equal(
      formFor(catalog, { keyword: "press", args: "Enter", modifiers: {} })
        ?.shape,
      "scalar"
    );
    assert.equal(
      formFor(catalog, {
        keyword: "press",
        args: { label: "Email", key: "Enter" },
        modifiers: {},
      })?.shape,
      "object"
    );
    assert.equal(
      formFor(catalog, {
        keyword: "ai_check",
        args: "Is it fine?",
        modifiers: {},
      })?.shape,
      "scalar"
    );
    assert.equal(
      formFor(catalog, {
        keyword: "agent",
        args: { do: ["look"], safety: "read_only" },
        modifiers: {},
      })?.shape,
      "object"
    );
  });

  it("makes a raw block of invalid or unknown args", () => {
    assert.equal(
      formFor(catalog, { keyword: "ai_check", args: "no", modifiers: {} }),
      null
    );
    assert.equal(
      formFor(catalog, {
        keyword: "agent",
        args: { safety: "creates_data" },
        modifiers: {},
      }),
      null
    );
    assert.equal(
      formFor(catalog, {
        keyword: "fill",
        args: { label: "A" },
        modifiers: {},
      }),
      null
    );
    assert.equal(
      formFor(catalog, {
        keyword: "open_menu_link",
        args: null,
        modifiers: {},
      }),
      null
    );
    assert.equal(
      formFor(catalog, { keyword: "repeat", args: {}, modifiers: {} }),
      null
    );
    assert.equal(
      formFor(catalog, { keyword: null, args: {}, modifiers: {} }),
      null
    );
  });

  it("matches the flag form only on true", () => {
    assert.equal(
      formFor(catalog, {
        keyword: "expect_no_errors",
        args: true,
        modifiers: {},
      })?.shape,
      "flag"
    );
    assert.equal(
      formFor(catalog, {
        keyword: "expect_no_errors",
        args: false,
        modifiers: {},
      }),
      null
    );
  });
});

describe("isFragile and targetWords", () => {
  it("is fragile when the target is css", () => {
    assert.equal(isFragile({ css: "main" }), true);
    assert.equal(isFragile({ button: "Go" }), false);
    assert.equal(isFragile("/path"), false);
    assert.equal(isFragile(null), false);
  });

  it("re-exports the words of the engine", () => {
    assert.equal(targetWords({ text: "Hi" }), 'the text "Hi"');
  });
});

describe("STEP_INFO", () => {
  it("says every step of the engine in words, and no other", () => {
    assert.deepEqual(
      Object.keys(STEP_INFO).sort(),
      steps()
        .map((step) => step.keyword)
        .sort()
    );
  });

  it("gives examples the engine takes", () => {
    for (const step of steps()) {
      const example: unknown = parse(STEP_INFO[step.keyword].example);
      assert.ok(typeof example === "object" && example !== null, step.keyword);
      const args: unknown = Object.entries(example)[0]?.[1];
      const result = step.schema.safeParse(args);
      // A track's kind is the app's own (its gateways): only the kind may be what fails.
      const onlyKind =
        step.keyword === "track" &&
        !result.success &&
        result.error.issues.every((issue) => issue.path.join(".") === "kind");
      assert.ok(result.success || onlyKind, step.keyword);
    }
  });

  it("names every step in the console's help", () => {
    const help = readFileSync("docs/console-help.md", "utf8");
    for (const info of Object.values(STEP_INFO)) {
      assert.ok(help.includes(`**${info.title}**`), info.title);
    }
  });
});

describe("groupForms", () => {
  it("puts every step of the palette in one group, in the menu's order", () => {
    const groups = groupForms(catalog.palette);
    assert.deepEqual(
      groups.map((group) => group.name),
      STEP_GROUPS.map((group) => group.name)
    );
    assert.deepEqual(
      groups.flatMap((group) => group.forms.map((form) => form.keyword)).sort(),
      catalog.palette.map((form) => form.keyword).sort()
    );
  });

  it("puts a step no group names under More", () => {
    const groups = groupForms([
      ...catalog.palette,
      {
        keyword: "hover",
        title: "hover",
        shape: "object",
        fields: [],
        target: true,
      },
    ]);
    assert.deepEqual(groups.at(-1)?.name, MORE_GROUP);
    assert.deepEqual(
      groups.at(-1)?.forms.map((form) => form.keyword),
      ["hover"]
    );
  });
});

describe("stepSummary", () => {
  function summary(keyword: string | null, args: unknown, text = ""): string {
    return stepSummary({ keyword, args, modifiers: {}, text });
  }

  it("says the element and what stands beside it", () => {
    assert.equal(
      summary("click", { role: "link", name: "Pricing", in: "menu" }),
      'link "Pricing" · in the menu'
    );
    assert.equal(
      summary("click", { button: "Open menu" }),
      'button "Open menu"'
    );
    assert.equal(
      summary("fill", { label: "Email", value: "qa@example.com" }),
      'field "Email" · "qa@example.com"'
    );
  });

  it("says what a check checks", () => {
    assert.equal(
      summary("expect", { button: "Save", enabled: false, count: 1 }),
      'button "Save" · disabled · 1 of them'
    );
    assert.equal(
      summary("expect_url", { contains: "/pricing" }),
      "contains /pricing"
    );
    assert.equal(
      summary("ai_check", { question: "Readable?", blocking: false }),
      "Readable?"
    );
    assert.equal(
      summary("agent", { do: ["Open the menu", "Scroll"] }),
      "Open the menu; Scroll"
    );
  });

  it("prefers the step's name, adds its condition, and says a raw step's first line", () => {
    assert.equal(
      stepSummary({
        keyword: "goto",
        args: "/",
        modifiers: { name: "Home" },
        text: "",
      }),
      "Home"
    );
    assert.equal(
      stepSummary({
        keyword: "expect_fits_width",
        args: true,
        modifiers: { unless: "section.plain" },
        text: "",
      }),
      "nothing wider than the screen · unless section.plain"
    );
    assert.equal(
      summary(null, null, "open_menu_link: Pricing\nmore: 1"),
      "open_menu_link: Pricing"
    );
  });
});
