import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { LOCATOR_KEYS } from "../../engine/schema.ts";
import { steps } from "../../engine/steps/index.ts";
import {
  buildCatalog,
  formFor,
  isFragile,
  STEP_TITLES,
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
    assert.equal(STEP_TITLES.fill, "Type into");
    assert.equal(
      catalog.palette.find((f) => f.keyword === "fill")?.title,
      "Type into"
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
