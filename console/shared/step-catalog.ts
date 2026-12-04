import type {
  IFieldKind,
  IOutlineStep,
  IStepCatalog,
  IStepField,
  IStepForm,
} from "./types";

export { targetWords } from "../../engine/target-words";
export type { IStepCatalog, IStepField, IStepForm } from "./types";

// The forms the builder offers, read from the editor JSON Schema (`pnpm schema` writes it from
// the engine's steps): a new step gets a form with no builder change. Imported by the web app
// too: types and pure code only.

type IJsonNode = Record<string, unknown>;

export const STEP_TITLES: Record<string, string> = {
  goto: "Go to",
  click: "Click",
  fill: "Type into",
  press: "Press a key",
  expect: "Check the element",
  expect_visible: "Check it is visible",
  expect_hidden: "Check it is hidden",
  expect_url: "Check the page's address",
  expect_no_errors: "No errors on the page",
  expect_fits_width: "Fits the screen width",
  ai_check: "AI: answer a question about the page",
  agent: "AI: look for what is broken",
  track: "Track for cleanup",
};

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
