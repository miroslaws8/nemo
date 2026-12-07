import { targetWords } from "../../engine/target-words";
import type {
  IFieldKind,
  IOutlineStep,
  IStepCatalog,
  IStepField,
  IStepForm,
  IStepGroup,
  IStepInfo,
  IStepTone,
} from "./types";

export { targetWords } from "../../engine/target-words";
export type { IStepCatalog, IStepField, IStepForm, IStepInfo } from "./types";

// The forms the builder offers, read from the editor JSON Schema (`pnpm schema` writes it from
// the engine's steps): a new step gets a form with no builder change. Imported by the web app
// too: types and pure code only.

type IJsonNode = Record<string, unknown>;

/** Each built-in step in plain words: the add menu, a step's row and its help, and
 * docs/console-help.md (a unit test checks the doc names each title, and that each example is a
 * step the engine takes). A step not here (one the engine gained later) still gets a form, by its
 * keyword, under "More". */
export const STEP_INFO: Record<string, IStepInfo> = {
  goto: {
    title: "Go to a page",
    short: "Go to",
    about:
      "Opens a page of the site by its address: a path like /pricing is on the environment's own site.",
    example: "goto: /pricing",
    field: "Page address",
  },
  click: {
    title: "Click",
    short: "Click",
    about:
      "Clicks a button, link or anything on the page, found by what a person sees: its role and name, label or text.",
    example: 'click: { button: "Open menu" }',
  },
  fill: {
    title: "Type into a field",
    short: "Type into",
    about:
      "Types text into a field, found by its label or placeholder; use ${test.data_title} for what the test creates.",
    example: 'fill: { label: "Email", value: "qa@example.com" }',
  },
  press: {
    title: "Press a key",
    short: "Press a key",
    about:
      "Presses a key like Enter or Escape on whatever has focus, or on an element you point at.",
    example: "press: Enter",
    field: "Key",
  },
  expect_visible: {
    title: "Check something is shown",
    short: "Check shown",
    about:
      "Fails if this text, button or element is not on the page (it waits a little for it to appear).",
    example: 'expect_visible: { role: heading, name: "Pricing" }',
  },
  expect_hidden: {
    title: "Check something is not shown",
    short: "Check not shown",
    about:
      "Fails if it is on the page, like an error message or a spinner that should be gone.",
    example: 'expect_hidden: { text: "Something went wrong" }',
  },
  expect: {
    title: "Check an element's text or state",
    short: "Check element",
    about:
      "Checks an element: shown or not, checked, enabled, the text it contains or matches, or how many there are.",
    example: "expect: { button: Save, enabled: true }",
  },
  expect_url: {
    title: "Check the page address (URL)",
    short: "Check URL",
    about:
      "Fails if the address does not contain, start with or match what you give; it waits, so a late redirect counts.",
    example: "expect_url: { contains: /pricing }",
  },
  expect_no_errors: {
    title: "Check the page has no errors",
    short: "No errors",
    about:
      "Fails on an error page, an error message or toast, a failed API call or a jump to the login page so far. Every test also does this at its end.",
    example: "expect_no_errors: true",
  },
  expect_fits_width: {
    title: "Check nothing scrolls sideways",
    short: "Fits the width",
    about:
      "Fails if the page is wider than the screen (the usual phone layout bug) and names what sticks out.",
    example: "expect_fits_width: true",
  },
  ai_check: {
    title: "AI check: ask a yes/no question about the page",
    short: "AI check",
    about:
      "An AI model looks at the page and answers: a sure no fails the step, an unsure answer marks the test for review. Costs a little.",
    example: "ai_check: Is every price readable, nothing cut off?",
    field: "Question (yes passes)",
  },
  agent: {
    title: "AI agent: explore the page and report problems",
    short: "AI agent",
    about:
      "An AI agent looks around this page like a tester and reports what it finds; only what you list under fail_if fails the test. Only in a tier that allows it.",
    example:
      "agent: { do: Open the menu and every link in it, fail_if: a page scrolls sideways }",
    field: "Agent test (skill) name",
  },
  track: {
    title: "Delete it after the test (cleanup)",
    short: "Clean up",
    about:
      "Names something this test created through the page, so it is deleted after a passing run (a failing run keeps it to look at).",
    example: 'track: { kind: order, title: "${test.data_title}" }',
  },
};

/** The add menu's groups, in order; a keyword of the catalog in none of them goes under "More". */
export const STEP_GROUPS: readonly IStepGroup[] = [
  { name: "Go somewhere", tone: "act", keywords: ["goto"] },
  { name: "Do something", tone: "act", keywords: ["click", "fill", "press"] },
  {
    name: "Check that it worked",
    tone: "check",
    keywords: [
      "expect_visible",
      "expect_hidden",
      "expect",
      "expect_url",
      "expect_no_errors",
      "expect_fits_width",
    ],
  },
  { name: "AI", tone: "ai", keywords: ["ai_check", "agent"] },
  { name: "Test data", tone: "data", keywords: ["track"] },
];
export const MORE_GROUP = "More";

export const STEP_TITLES: Record<string, string> = Object.fromEntries(
  Object.entries(STEP_INFO).map(([keyword, info]) => [keyword, info.title])
);

/** How a keyword's icon is tinted: its group's tone. */
export function stepTone(keyword: string | null): IStepTone {
  return (
    STEP_GROUPS.find(
      (group) => keyword !== null && group.keywords.includes(keyword)
    )?.tone ?? "other"
  );
}

/** The palette's forms by the add menu's groups (only groups with a form), then "More" for the
 * keywords no group names: a step the engine gained still shows. */
export function groupForms(
  forms: readonly IStepForm[]
): { name: string; forms: IStepForm[] }[] {
  const byKeyword = new Map(forms.map((form) => [form.keyword, form]));
  const grouped = STEP_GROUPS.map((group) => ({
    name: group.name,
    forms: group.keywords.flatMap((keyword): IStepForm[] => {
      const form = byKeyword.get(keyword);
      return form === undefined ? [] : [form];
    }),
  }));
  const named = new Set(STEP_GROUPS.flatMap((group) => group.keywords));
  const more = forms.filter((form) => !named.has(form.keyword));
  return [...grouped, { name: MORE_GROUP, forms: more }].filter(
    (group) => group.forms.length > 0
  );
}

// engine/schema.ts LOCATOR_KEYS (a unit test compares): a target has exactly one.
export const TARGET_LOCATOR_KEYS: readonly string[] = [
  "button",
  "role",
  "text",
  "css",
  "placeholder",
  "label",
  "testid",
];
// What may stand beside the locator and still be a form: the others (in, has_text,
// has_not_text, nth) make a raw block.
const TARGET_EXTRA_KEYS: readonly string[] = ["name", "exact"];
const TARGET_RAW_KEYS: readonly string[] = [
  "in",
  "has_text",
  "has_not_text",
  "nth",
];
const TARGET_KEYS: readonly string[] = [
  ...TARGET_LOCATOR_KEYS,
  ...TARGET_EXTRA_KEYS,
  ...TARGET_RAW_KEYS,
];
// engine/schema.ts STEP_MODIFIERS_SHAPE: the keys of a step item beside its keyword.
const MODIFIER_KEYS: readonly string[] = ["name", "when", "unless"];
const ACTION_MARK = "action";
const SCALAR_KEY = "value";

// The schema of each form, to tell which alternative a step's args are.
const FORM_SCHEMAS = new WeakMap<IStepForm, IJsonNode>();

function asNode(value: unknown): IJsonNode | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as IJsonNode)
    : null;
}

function nodeList(value: unknown): IJsonNode[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): IJsonNode[] => {
    const node = asNode(item);
    return node === null ? [] : [node];
  });
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function numberAtLeast(value: unknown, limit: unknown): boolean {
  return (
    typeof limit !== "number" || (typeof value === "number" && value >= limit)
  );
}

type ITypeCheck = (node: IJsonNode, value: unknown) => boolean;

function stringMatches(node: IJsonNode, value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  if (typeof node.minLength === "number" && value.length < node.minLength) {
    return false;
  }
  return (
    typeof node.pattern !== "string" || new RegExp(node.pattern).test(value)
  );
}

function objectMatches(node: IJsonNode, value: unknown): boolean {
  const record = asNode(value);
  if (record === null) {
    return false;
  }
  const properties = asNode(node.properties) ?? {};
  if (!stringList(node.required).every((key) => record[key] !== undefined)) {
    return false;
  }
  return Object.entries(record).every(([key, item]) => {
    const property = asNode(properties[key]);
    return property === null
      ? node.additionalProperties !== false
      : matches(property, item);
  });
}

function arrayMatches(node: IJsonNode, value: unknown): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  const items = asNode(node.items);
  return (
    numberAtLeast(value.length, node.minItems) &&
    (items === null || value.every((item) => matches(items, item)))
  );
}

// A JSON Schema type → whether a value is one; only what the step schemas use.
const TYPE_CHECKS: Record<string, ITypeCheck> = {
  string: stringMatches,
  integer: (node, value) =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    numberAtLeast(value, node.minimum),
  number: (node, value) =>
    typeof value === "number" && numberAtLeast(value, node.minimum),
  boolean: (_node, value) => typeof value === "boolean",
  object: objectMatches,
  array: arrayMatches,
};

/** Whether a value is valid by the part of JSON Schema the step schemas use. */
function matches(node: IJsonNode, value: unknown): boolean {
  if (Array.isArray(node.anyOf)) {
    return nodeList(node.anyOf).some((alternative) =>
      matches(alternative, value)
    );
  }
  if ("const" in node && node.const !== value) {
    return false;
  }
  if (Array.isArray(node.enum) && !node.enum.includes(value)) {
    return false;
  }
  const check =
    typeof node.type === "string" ? TYPE_CHECKS[node.type] : undefined;
  return check === undefined || check(node, value);
}

function kindOf(node: IJsonNode): IFieldKind {
  if (Array.isArray(node.anyOf)) {
    return nodeList(node.anyOf).some(
      (alternative) => alternative.type === "array"
    )
      ? "texts"
      : "text";
  }
  if (node.type === "array") {
    return "texts";
  }
  if (Array.isArray(node.enum)) {
    return "choice";
  }
  const KINDS: Record<string, IFieldKind> = {
    integer: "number",
    number: "number",
    boolean: "boolean",
  };
  return KINDS[typeof node.type === "string" ? node.type : ""] ?? "text";
}

function fieldFor(key: string, node: IJsonNode, required: boolean): IStepField {
  return {
    key,
    kind: kindOf(node),
    required,
    choices: Array.isArray(node.enum)
      ? node.enum.filter((item): item is string => typeof item === "string")
      : [],
    description: typeof node.description === "string" ? node.description : null,
  };
}

function objectForm(
  keyword: string,
  title: string,
  node: IJsonNode
): IStepForm {
  const properties = asNode(node.properties) ?? {};
  const required = stringList(node.required);
  const target = TARGET_LOCATOR_KEYS.every((key) => key in properties);
  const fields = Object.entries(properties).flatMap(
    ([key, property]): IStepField[] => {
      const propertyNode = asNode(property);
      if (propertyNode === null || (target && TARGET_KEYS.includes(key))) {
        return [];
      }
      return [fieldFor(key, propertyNode, required.includes(key))];
    }
  );
  return { keyword, title, shape: "object", fields, target };
}

function formsOf(keyword: string, schema: IJsonNode): IStepForm[] {
  const title = STEP_TITLES[keyword] ?? keyword;
  const alternatives = Array.isArray(schema.anyOf)
    ? nodeList(schema.anyOf)
    : [schema];
  return alternatives.flatMap((alternative): IStepForm[] => {
    let form: IStepForm | null = null;
    if (alternative.type === "object") {
      form = objectForm(keyword, title, alternative);
    } else if (alternative.type === "string") {
      form = {
        keyword,
        title,
        shape: "scalar",
        fields: [fieldFor(SCALAR_KEY, alternative, true)],
        target: false,
      };
    } else if (alternative.type === "boolean") {
      form = { keyword, title, shape: "flag", fields: [], target: false };
    }
    if (form === null) {
      return [];
    }
    FORM_SCHEMAS.set(form, alternative);
    return [form];
  });
}

/** The forms of every built-in step in the editor schema (`definitions.__schema0.anyOf`): the
 * alternatives marked `"x-step": "action"`. Template calls and `repeat` get none (raw blocks). */
export function buildCatalog(jsonSchema: unknown): IStepCatalog {
  const definitions = asNode(asNode(jsonSchema)?.definitions);
  const alternatives = nodeList(asNode(definitions?.__schema0)?.anyOf);
  const forms = new Map<string, IStepForm[]>();
  for (const alternative of alternatives) {
    const properties = asNode(alternative.properties) ?? {};
    const keyword = Object.keys(properties).find(
      (key) => !MODIFIER_KEYS.includes(key)
    );
    const schema = keyword === undefined ? null : asNode(properties[keyword]);
    if (
      alternative["x-step"] === ACTION_MARK &&
      keyword !== undefined &&
      schema !== null
    ) {
      forms.set(keyword, formsOf(keyword, schema));
    }
  }
  const palette = [...forms.values()].flatMap((list) => list.slice(0, 1));
  return { forms, palette };
}

// Exactly one locator, nothing else of a target but name and exact.
function targetFits(args: unknown): boolean {
  const record = asNode(args);
  if (record === null) {
    return false;
  }
  const keys = Object.keys(record);
  return (
    TARGET_LOCATOR_KEYS.filter((key) => keys.includes(key)).length === 1 &&
    !keys.some((key) => TARGET_RAW_KEYS.includes(key))
  );
}

/** The form a step is shown in, or null: a raw block, kept as written (a template call, a step
 * with `when`/`unless`, args no form takes, a target with more than a locator). */
export function formFor(
  catalog: IStepCatalog,
  step: Pick<IOutlineStep, "keyword" | "args" | "modifiers">
): IStepForm | null {
  if (
    step.keyword === null ||
    Object.keys(step.modifiers).some((key) => key !== "name")
  ) {
    return null;
  }
  const candidates = catalog.forms.get(step.keyword) ?? [];
  return (
    candidates.find((form) => {
      const schema = FORM_SCHEMAS.get(form);
      return (
        schema !== undefined &&
        matches(schema, step.args) &&
        (!form.target || targetFits(step.args))
      );
    }) ?? null
  );
}

/** A target pointed at by css breaks with the page's markup. */
export function isFragile(args: unknown): boolean {
  const record = asNode(args);
  return record !== null && typeof record.css === "string";
}

// A step's row in the builder says what it does in a few words: `button "Open menu" · in the menu`.

function quote(value: unknown): string {
  return `"${String(value)}"`;
}

function textOrList(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join("; ") : String(value);
}

// What stands beside a target's locator, in words.
const TARGET_EXTRAS: readonly [string, (value: unknown) => string][] = [
  ["in", (value) => `in the ${String(value)}`],
  ["has_text", (value) => `with ${quote(value)}`],
  ["has_not_text", (value) => `without ${quote(value)}`],
  [
    "nth",
    (value) =>
      typeof value === "number"
        ? `number ${value + 1}`
        : `nth ${String(value)}`,
  ],
];

function targetSummary(record: Record<string, unknown>): string {
  const words = targetWords(record).replace(/^the /, "");
  const extras = TARGET_EXTRAS.flatMap(([key, say]) =>
    record[key] === undefined ? [] : [say(record[key])]
  );
  return [words, ...extras].join(" · ");
}

function hasLocator(record: Record<string, unknown>): boolean {
  return TARGET_LOCATOR_KEYS.some((key) => record[key] !== undefined);
}

// What `expect` checks beyond the element, in words.
const EXPECT_WORDS: readonly [string, (value: unknown) => string][] = [
  ["visible", (value) => (value === false ? "not shown" : "shown")],
  ["checked", (value) => (value === false ? "not checked" : "checked")],
  ["enabled", (value) => (value === false ? "disabled" : "enabled")],
  ["contains", (value) => `contains ${quote(value)}`],
  ["matches", (value) => `matches /${String(value)}/`],
  ["count", (value) => `${String(value)} of them`],
];

const URL_WORDS: readonly [string, string][] = [
  ["contains", "contains"],
  ["starts_with", "starts with"],
  ["matches", "matches"],
];

type ISummary = (
  args: unknown,
  record: Record<string, unknown> | null
) => string;

const SUMMARIES: Record<string, ISummary> = {
  fill: (_args, record) =>
    record === null
      ? ""
      : `${targetSummary(record)} · ${quote(record.value ?? "")}`,
  press: (args, record) =>
    record === null
      ? String(args)
      : `${String(record.key)} in ${targetSummary(record)}`,
  expect: (_args, record) =>
    record === null
      ? ""
      : [
          targetSummary(record),
          ...EXPECT_WORDS.flatMap(([key, say]) =>
            record[key] === undefined ? [] : [say(record[key])]
          ),
        ].join(" · "),
  expect_url: (_args, record) =>
    URL_WORDS.flatMap(([key, words]) =>
      record?.[key] === undefined ? [] : [`${words} ${String(record[key])}`]
    ).join(" · "),
  expect_no_errors: () => "at this point of the test",
  expect_fits_width: () => "nothing wider than the screen",
  ai_check: (args, record) =>
    record === null ? String(args) : String(record.question ?? ""),
  agent: (args, record) => {
    if (record === null) {
      return `the agent test ${String(args)}`;
    }
    return record.skill !== undefined
      ? `the agent test ${String(record.skill)}`
      : textOrList(record.do ?? "");
  },
  track: (_args, record) =>
    record === null
      ? ""
      : `${String(record.kind)} ${quote(record.title ?? "")}`,
};

function firstLine(text: string): string {
  return text.split("\n")[0]?.trim() ?? "";
}

/** A step in a few plain words for its row: its name when it has one, else what its arguments
 * say (the element, the value, the question); a step with no keyword, its first line. */
export function stepSummary(
  step: Pick<IOutlineStep, "keyword" | "args" | "modifiers" | "text">
): string {
  const name = step.modifiers.name;
  if (name !== undefined && name !== "") {
    return name;
  }
  if (step.keyword === null) {
    return firstLine(step.text);
  }
  const conditions = CONDITION_WORDS.flatMap(([key, words]) =>
    step.modifiers[key] === undefined ? [] : [`${words} ${step.modifiers[key]}`]
  );
  return [argsSummary(step.keyword, step.args, step.text), ...conditions]
    .filter((part) => part !== "")
    .join(" · ");
}

const CONDITION_WORDS: readonly [string, string][] = [
  ["when", "only when"],
  ["unless", "unless"],
];

function argsSummary(keyword: string, args: unknown, text: string): string {
  const record = asNode(args);
  const summary = SUMMARIES[keyword];
  if (summary !== undefined) {
    return summary(args, record);
  }
  if (record !== null) {
    return hasLocator(record) ? targetSummary(record) : firstLine(text);
  }
  return typeof args === "boolean" ? "" : String(args);
}
