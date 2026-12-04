import {
  Document,
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  Pair,
  parseDocument,
  Scalar,
  YAMLMap,
  YAMLSeq,
  type Node,
} from "yaml";
import type {
  IBlockRef,
  ILineSpan,
  IOutlineResult,
  IOutlineStep,
  IOutlineTest,
  IRawPart,
  IStepValue,
  ITestOutline,
} from "./types";

// A test file read into blocks, and edits that splice only the edited node's lines: the text is
// the source of truth, so the file's Document is never written out whole (that refolds `>`
// scalars and re-pads flow collections). Imported by the web app too: `yaml` and types only.

// engine/schema.ts STEP_MODIFIERS_SHAPE: the keys a step item may have beside its keyword.
const MODIFIER_KEYS: readonly string[] = ["name", "when", "unless"];
const HEADER_KEYS = ["suite", "tier", "tags"] as const;
type IHeaderKey = (typeof HEADER_KEYS)[number];
const TESTS_KEY = "tests";
const STEPS_KEY = "steps";
const TEST_NAME_KEY = "name";
// The keys of a test the builder shows as its own; the others are raw parts.
const TEST_FORM_KEYS: readonly string[] = [TEST_NAME_KEY, STEPS_KEY];
const FILE_FORM_KEYS: readonly string[] = [...HEADER_KEYS, TESTS_KEY];

const LISTS_MESSAGE =
  "the builder shows a file with a tests: list, each test with steps:";
const FLOW_LIST_MESSAGE =
  "the builder shows lists written one item per line (- item): rewrite this one in the YAML tab";
const EDIT_REFUSED = "the YAML has an error: fix it in the YAML tab";
// The parser's "… at line 3, column 1:" and the excerpt after it: the line is given apart.
const LOCATION_SUFFIX = / at line \d+, column \d+:?[\s\S]*$/;
const LINE_WIDTH = 100;
const PADDED_FLOW = /[{[] \S/;
const UNPADDED_FLOW = /[{[][^\s\]}]/;
// Lists apart: Prettier pads `{ a: b }` but not `[a, b]`.
const PADDED_LIST = /\[ [^\s\]]/;
const UNPADDED_LIST = /\[[^\s\]]/;

type IPathSegment = string | number;
type IScalarValue = string | number | boolean | null;

/** Where an item (of a list or a map) is in the text. Lines are 1-based. */
interface IItemLayout {
  node: Node;
  // From the full-line comments directly above it at its indent to its last line.
  span: ILineSpan;
  // Its "- " (or key) line through its last line that is not a blank line or a comment less
  // indented than its content: what `text` holds.
  body: ILineSpan;
  // Its last line that is not blank or a full-line comment: what a re-rendered item replaces
  // (`yaml` gives the comments after an item to the item, so they are kept as written).
  contentLast: number;
  // Where the own text of the first body line starts, and of the following ones.
  firstCut: number;
  indent: number;
}

interface ISeqLayout {
  node: YAMLSeq;
  path: IPathSegment[];
  // The key whose value the list is: an empty `[]` is written after it.
  key: Node;
  // The column of the items' "- "; null: no items.
  dashColumn: number | null;
  items: IItemLayout[];
}

interface IPairLayout extends IItemLayout {
  key: string;
}

interface IParsedFile {
  text: string;
  lines: string[];
  document: Document.Parsed;
  lineCounter: LineCounter;
  outline: ITestOutline;
  pairs: IPairLayout[];
  // The raw parts' layouts by IRawPart.key.
  rawParts: Map<string, IItemLayout>;
  tests: ISeqLayout;
  steps: ISeqLayout[];
}

type IReadResult =
  | { state: "parsed"; parsed: IParsedFile }
  | Exclude<IOutlineResult, { state: "outline" }>;

class OutlineError extends Error {
  constructor(message: string, readonly line: number | null) {
    super(message);
  }
}

// ---------------------------------------------------------------- lines

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === "";
}

function isComment(line: string | undefined): boolean {
  return line !== undefined && line.trimStart().startsWith("#");
}

function lineAt(lines: string[], line: number): string {
  return lines[line - 1] ?? "";
}

function spliceLines(
  lines: string[],
  first: number,
  last: number,
  replacement: string[]
): string {
  return [
    ...lines.slice(0, first - 1),
    ...replacement,
    ...lines.slice(last),
  ].join("\n");
}

function dedent(
  lines: string[],
  first: number,
  last: number,
  firstCut: number,
  indent: number
): string {
  const own: string[] = [];
  for (let line = first; line <= last; line += 1) {
    const text = lineAt(lines, line);
    own.push(
      line === first
        ? text.slice(firstCut)
        : text.slice(Math.min(indent, indentOf(text)))
    );
  }
  return own.join("\n");
}

function indented(lines: string[], indent: number): string[] {
  const prefix = " ".repeat(indent);
  return lines.map((line) => (line.length === 0 ? line : `${prefix}${line}`));
}

/**
 * The spans of a collection's items, given the line each starts on and its column: the comment
 * lines directly above at that column belong to it (never above `floor`); a span ends where the
 * next one starts, the last where its more indented lines (and comments at its column) end;
 * trailing blank lines are left out.
 */
function spansOf(
  lines: string[],
  starts: { line: number; column: number }[],
  floor: number
): ILineSpan[] {
  const firsts = starts.map((start) => {
    let first = start.line;
    while (
      first - 1 >= floor &&
      isComment(lineAt(lines, first - 1)) &&
      indentOf(lineAt(lines, first - 1)) === start.column
    ) {
      first -= 1;
    }
    return first;
  });
  return starts.map((start, index) => {
    const next = firsts[index + 1];
    let last = start.line;
    if (next !== undefined) {
      last = next - 1;
      while (last > start.line && isBlank(lineAt(lines, last))) {
        last -= 1;
      }
    } else {
      for (let line = start.line + 1; line <= lines.length; line += 1) {
        const text = lineAt(lines, line);
        if (isBlank(text)) {
          continue;
        }
        const deeper = indentOf(text) > start.column;
        if (!deeper && !(isComment(text) && indentOf(text) >= start.column)) {
          break;
        }
        last = line;
      }
    }
    return { first: firsts[index] ?? start.line, last };
  });
}

function bodyLastOf(
  lines: string[],
  start: number,
  last: number,
  contentIndent: number
): number {
  let line = last;
  while (
    line > start &&
    (isBlank(lineAt(lines, line)) ||
      (isComment(lineAt(lines, line)) &&
        indentOf(lineAt(lines, line)) < contentIndent))
  ) {
    line -= 1;
  }
  return line;
}

function contentLastOf(lines: string[], start: number, last: number): number {
  let line = last;
  while (
    line > start &&
    (isBlank(lineAt(lines, line)) || isComment(lineAt(lines, line)))
  ) {
    line -= 1;
  }
  return line;
}

// ---------------------------------------------------------------- reading

function rangeOf(node: Node): [number, number] {
  const range = node.range;
  if (!range) {
    throw new OutlineError(LISTS_MESSAGE, null);
  }
  return [range[0], range[1]];
}

function scalarText(node: unknown): string {
  if (isScalar(node)) {
    return node.value === null || node.value === undefined
      ? ""
      : String(node.value);
  }
  return "";
}

function keyName(pair: Pair): string {
  return isScalar(pair.key) ? String(pair.key.value) : "";
}

function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => keyName(pair) === key);
}

function lineOf(lineCounter: LineCounter, node: unknown): number | null {
  return isNode(node) && node.range
    ? lineCounter.linePos(node.range[0]).line
    : null;
}

function pairLayouts(
  lines: string[],
  lineCounter: LineCounter,
  map: YAMLMap,
  floor: number
): IPairLayout[] {
  if (map.flow) {
    throw new OutlineError(FLOW_LIST_MESSAGE, lineOf(lineCounter, map));
  }
  const starts = map.items.map((pair) => {
    if (!isNode(pair.key)) {
      throw new OutlineError(LISTS_MESSAGE, null);
    }
    const position = lineCounter.linePos(rangeOf(pair.key)[0]);
    return { line: position.line, column: position.col - 1 };
  });
  const spans = spansOf(lines, starts, floor);
  return map.items.map((pair, index) => {
    const start = starts[index] ?? { line: 1, column: 0 };
    const span = spans[index] ?? { first: start.line, last: start.line };
    const node = isNode(pair.value) ? pair.value : new Scalar(null);
    return {
      key: keyName(pair),
      node,
      span,
      body: {
        first: start.line,
        last: bodyLastOf(lines, start.line, span.last, start.column + 1),
      },
      contentLast: contentLastOf(lines, start.line, span.last),
      firstCut: start.column,
      indent: start.column,
    };
  });
}

function dashOf(
  lines: string[],
  contentLine: number,
  contentColumn: number
): { line: number; column: number } {
  const onLine = /^( *)- +$/.exec(
    lineAt(lines, contentLine).slice(0, contentColumn)
  );
  if (onLine?.[1] !== undefined) {
    return { line: contentLine, column: onLine[1].length };
  }
  for (let line = contentLine - 1; line >= 1; line -= 1) {
    const dash = /^( *)-(\s|$)/.exec(lineAt(lines, line));
    if (dash?.[1] !== undefined) {
      return { line, column: dash[1].length };
    }
  }
  throw new OutlineError(LISTS_MESSAGE, contentLine);
}

function seqLayout(
  lines: string[],
  lineCounter: LineCounter,
  value: unknown,
  key: Node,
  path: IPathSegment[]
): ISeqLayout {
  const keyLine = lineOf(lineCounter, key);
  if (!isSeq(value)) {
    throw new OutlineError(LISTS_MESSAGE, keyLine);
  }
  if (value.flow && value.items.length > 0) {
    throw new OutlineError(FLOW_LIST_MESSAGE, keyLine);
  }
  const placed = value.items.map((item) => {
    if (!isNode(item)) {
      throw new OutlineError(LISTS_MESSAGE, keyLine);
    }
    const content = lineCounter.linePos(rangeOf(item)[0]);
    const dash = dashOf(lines, content.line, content.col - 1);
    return { item, content, dash };
  });
  const spans = spansOf(
    lines,
    placed.map(({ dash }) => dash),
    (keyLine ?? 0) + 1
  );
  const items = placed.map(({ item, content, dash }, index) => {
    const span = spans[index] ?? { first: dash.line, last: dash.line };
    const indent = content.col - 1;
    return {
      node: item,
      span,
      body: {
        first: dash.line,
        last: bodyLastOf(lines, dash.line, span.last, indent),
      },
      contentLast: contentLastOf(lines, dash.line, span.last),
      firstCut: content.line === dash.line ? indent : dash.column + 1,
      indent,
    };
  });
  return {
    node: value,
    path,
    key,
    dashColumn: placed[0]?.dash.column ?? null,
    items,
  };
}

function textOf(lines: string[], layout: IItemLayout): string {
  return dedent(
    lines,
    layout.body.first,
    layout.body.last,
    layout.firstCut,
    layout.indent
  );
}

function stepOf(
  document: Document.Parsed,
  lines: string[],
  layout: IItemLayout,
  index: number
): IOutlineStep {
  const item = layout.node;
  const base = {
    index,
    text: textOf(lines, layout),
    span: layout.span,
  };
  if (!isMap(item)) {
    return {
      ...base,
      keyword: null,
      args: item.toJS(document),
      modifiers: {},
    };
  }
  const modifiers: Record<string, string> = {};
  const others: Pair[] = [];
  for (const pair of item.items) {
    if (MODIFIER_KEYS.includes(keyName(pair))) {
      modifiers[keyName(pair)] = scalarText(pair.value);
    } else {
      others.push(pair);
    }
  }
  const [only] = others;
  if (only === undefined || others.length > 1) {
    return { ...base, keyword: null, args: item.toJS(document), modifiers };
  }
  return {
    ...base,
    keyword: keyName(only),
    args: isNode(only.value) ? only.value.toJS(document) : null,
    modifiers,
  };
}

function rawPartOf(lines: string[], pair: IPairLayout, key: string): IRawPart {
  return { key, text: textOf(lines, pair), span: pair.span };
}

function errorOf(
  document: Document.Parsed
): Extract<IOutlineResult, { state: "error" }> | null {
  // The furthest place an error starts: the first one is often a line above what is wrong.
  let found: { message: string; line: number | null } | null = null;
  for (const error of document.errors) {
    const line = error.linePos?.[0].line ?? null;
    if (found === null || (line !== null && line >= (found.line ?? 0))) {
      found = { message: error.message.replace(LOCATION_SUFFIX, ""), line };
    }
  }
  return found === null ? null : { state: "error", ...found };
}

function parseFile(text: string): IReadResult {
  if (text.trim() === "") {
    return { state: "empty" };
  }
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const error = errorOf(document);
  if (error !== null) {
    return error;
  }
  try {
    return { state: "parsed", parsed: layoutOf(text, document, lineCounter) };
  } catch (problem) {
    if (problem instanceof OutlineError) {
      return { state: "error", message: problem.message, line: problem.line };
    }
    throw problem;
  }
}

function layoutOf(
  text: string,
  document: Document.Parsed,
  lineCounter: LineCounter
): IParsedFile {
  const lines = text.split("\n");
  const root = document.contents;
  if (!isMap(root)) {
    throw new OutlineError(LISTS_MESSAGE, lineOf(lineCounter, root));
  }
  const pairs = pairLayouts(lines, lineCounter, root, 1);
  const testsPair = pairOf(root, TESTS_KEY);
  if (testsPair === undefined || !isNode(testsPair.key)) {
    throw new OutlineError(LISTS_MESSAGE, null);
  }
  const tests = seqLayout(lines, lineCounter, testsPair.value, testsPair.key, [
    TESTS_KEY,
  ]);
  const rawParts = new Map<string, IItemLayout>();
  const raw: IRawPart[] = [];
  const addRaw = (pair: IPairLayout, key: string): void => {
    rawParts.set(key, pair);
    raw.push(rawPartOf(lines, pair, key));
  };
  for (const pair of pairs) {
    if (!FILE_FORM_KEYS.includes(pair.key)) {
      addRaw(pair, pair.key);
    }
  }
  const steps: ISeqLayout[] = [];
  const outlineTests: IOutlineTest[] = tests.items.map((layout, testIndex) => {
    const test = layout.node;
    if (!isMap(test)) {
      throw new OutlineError(LISTS_MESSAGE, layout.body.first);
    }
    const testPairs = pairLayouts(lines, lineCounter, test, layout.body.first);
    for (const pair of testPairs) {
      if (!TEST_FORM_KEYS.includes(pair.key)) {
        addRaw(pair, `${TESTS_KEY}.${testIndex}.${pair.key}`);
      }
    }
    const stepsPair = pairOf(test, STEPS_KEY);
    if (stepsPair === undefined || !isNode(stepsPair.key)) {
      throw new OutlineError(LISTS_MESSAGE, layout.body.first);
    }
    const stepList = seqLayout(
      lines,
      lineCounter,
      stepsPair.value,
      stepsPair.key,
      [TESTS_KEY, testIndex, STEPS_KEY]
    );
    steps.push(stepList);
    return {
      index: testIndex,
      name: scalarText(test.get(TEST_NAME_KEY, true)),
      span: layout.span,
      steps: stepList.items.map((item, stepIndex) =>
        stepOf(document, lines, item, stepIndex)
      ),
    };
  });
  const headerPairs = pairs.filter((pair) =>
    HEADER_KEYS.some((key) => key === pair.key)
  );
  const tagsNode = root.get("tags", true);
  const outline: ITestOutline = {
    header: {
      suite: scalarText(root.get("suite", true)),
      tier: scalarText(root.get("tier", true)),
      tags: isSeq(tagsNode) ? tagsNode.items.map(scalarText) : [],
      span: {
        first: 1,
        last: Math.max(1, ...headerPairs.map((pair) => pair.span.last)),
      },
    },
    raw,
    tests: outlineTests,
  };
  return {
    text,
    lines,
    document,
    lineCounter,
    outline,
    pairs,
    rawParts,
    tests,
    steps,
  };
}

function parsedOrThrow(text: string): IParsedFile {
  const result = parseFile(text);
  if (result.state !== "parsed") {
    throw new Error(EDIT_REFUSED);
  }
  return result.parsed;
}

// ---------------------------------------------------------------- writing

function flowPadding(...samples: string[]): boolean {
  for (const sample of samples) {
    if (PADDED_FLOW.test(sample)) {
      return true;
    }
    if (UNPADDED_FLOW.test(sample)) {
      return false;
    }
  }
  return true;
}

function listPadding(...samples: string[]): boolean {
  for (const sample of samples) {
    if (PADDED_LIST.test(sample)) {
      return true;
    }
    if (UNPADDED_LIST.test(sample)) {
      return false;
    }
  }
  return false;
}

/** A node for a value; a map of plain values is written in flow style, as people write them. */
function valueNode(value: unknown): Node {
  const node = new Document().createNode(value);
  if (isMap(node) && node.items.every((pair) => isScalar(pair.value))) {
    node.flow = true;
  }
  return node;
}

function stepNode(step: IStepValue): YAMLMap {
  const item = new YAMLMap();
  const args = valueNode(step.args);
  if (step.comment !== undefined && step.comment !== "") {
    args.comment = ` ${step.comment}`;
  }
  item.items.push(new Pair(new Scalar(step.keyword), args));
  for (const [key, modifier] of Object.entries(step.modifiers ?? {})) {
    item.items.push(new Pair(new Scalar(key), new Scalar(modifier)));
  }
  return item;
}

function rendered(node: Node, padding: boolean): string[] {
  return new Document(node)
    .toString({ lineWidth: LINE_WIDTH, flowCollectionPadding: padding })
    .replace(/\n$/, "")
    .split("\n");
}

/** Items as list lines at a column; the comments after an item stay where they are written. */
function renderedItems(
  nodes: Node[],
  dashColumn: number,
  padding: boolean
): string[] {
  const list = new YAMLSeq();
  list.items.push(...nodes);
  const own = rendered(list, padding);
  while (own.length > 1 && isComment(own[own.length - 1])) {
    own.pop();
  }
  return indented(own, dashColumn);
}

function checked(text: string): string {
  if (parseDocument(text).errors.length > 0) {
    throw new Error(
      "the builder could not write this edit: make it in the YAML tab"
    );
  }
  return text;
}

function sameData(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isScalarValue(value: unknown): value is IScalarValue {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function scalarCandidates(value: IScalarValue): string[] {
  if (typeof value !== "string") {
    return [String(value)];
  }
  const quoted = JSON.stringify(value);
  const plain = new Document(value)
    .toString({ lineWidth: 0 })
    .replace(/\n$/, "");
  return plain.includes("\n") || /^['"]/.test(plain)
    ? [quoted]
    : [plain, quoted];
}

/**
 * Writes a value over a scalar's own characters: plain when it reads back the same there (a
 * flow map's `,` does not), else double-quoted. A block scalar keeps its line break.
 */
function spliceScalar(
  parsed: IParsedFile,
  nodePath: IPathSegment[],
  node: Scalar,
  value: IScalarValue
): string {
  const [start, end] = rangeOf(node);
  const tail = /\n*$/.exec(parsed.text.slice(start, end))?.[0] ?? "";
  // An empty value (`goto:`) has no characters: write it after a space.
  const lead = start === end && parsed.text[start - 1] === ":" ? " " : "";
  const expected = parsed.document.clone();
  expected.setIn(nodePath, value);
  const expectedData = expected.toJS();
  for (const candidate of scalarCandidates(value)) {
    const next = `${parsed.text.slice(
      0,
      start
    )}${lead}${candidate}${tail}${parsed.text.slice(end)}`;
    const reread = parseDocument(next);
    if (reread.errors.length === 0 && sameData(reread.toJS(), expectedData)) {
      return next;
    }
  }
  throw new Error(
    "the builder could not write this value: change it in the YAML tab"
  );
}

function pathOf(key: string): IPathSegment[] {
  return key
    .split(".")
    .map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
}

/** Re-renders one item alone (its node changed) over its own lines. */
function replaceItem(
  parsed: IParsedFile,
  layout: IItemLayout,
  dashColumn: number,
  node: Node,
  samples: string[]
): string {
  node.commentBefore = null;
  node.spaceBefore = false;
  // The comment lines after the item's content (up to the next content line, so the next
  // item's comments too) stay as written; `yaml` hangs them on the item (or on its last nested
  // list), so the rendered copy of each is dropped.
  const kept: string[] = [];
  for (
    let line = layout.contentLast + 1;
    line <= parsed.lines.length &&
    (isBlank(lineAt(parsed.lines, line)) ||
      isComment(lineAt(parsed.lines, line)));
    line += 1
  ) {
    if (isComment(lineAt(parsed.lines, line))) {
      kept.push(lineAt(parsed.lines, line).trim());
    }
  }
  const lines = renderedItems(
    [node],
    dashColumn,
    flowPadding(...samples, parsed.text)
  ).filter((line) => {
    const at = isComment(line) ? kept.indexOf(line.trim()) : -1;
    if (at === -1) {
      return true;
    }
    kept.splice(at, 1);
    return false;
  });
  return checked(
    spliceLines(parsed.lines, layout.body.first, layout.contentLast, lines)
  );
}

function setField(
  parsed: IParsedFile,
  list: ISeqLayout,
  index: number,
  key: string,
  value: unknown
): string {
  const layout = itemAt(list, index);
  const segments = pathOf(key);
  const nodePath = [...list.path, index, ...segments];
  const current = parsed.document.getIn(nodePath, true);
  if (value !== undefined && isScalarValue(value) && isScalar(current)) {
    if (current.value === value) {
      return parsed.text;
    }
    return spliceScalar(parsed, nodePath, current, value);
  }
  const item = layout.node;
  if (!isMap(item)) {
    throw new Error("this item is not a map: change it in the YAML tab");
  }
  const clone = item.clone();
  if (!isMap(clone)) {
    throw new Error("this item is not a map: change it in the YAML tab");
  }
  if (value === undefined) {
    if (!clone.hasIn(segments)) {
      return parsed.text;
    }
    clone.deleteIn(segments);
  } else {
    if (sameData(clone.getIn(segments), value)) {
      return parsed.text;
    }
    clone.setIn(segments, valueNode(value));
  }
  return replaceItem(parsed, layout, list.dashColumn ?? 0, clone, [
    textOf(parsed.lines, layout),
  ]);
}

function itemAt(list: ISeqLayout, index: number): IItemLayout {
  const layout = list.items[index];
  if (layout === undefined) {
    throw new Error(`no item ${index} in ${list.path.join(".")}`);
  }
  return layout;
}

function stepsOf(parsed: IParsedFile, test: number): ISeqLayout {
  const list = parsed.steps[test];
  if (list === undefined) {
    throw new Error(`no test ${test}`);
  }
  return list;
}

function hasBlankGap(lines: string[], list: ISeqLayout): boolean {
  return list.items.some((item, index) => {
    const next = list.items[index + 1];
    if (next === undefined) {
      return false;
    }
    for (let line = item.span.last + 1; line < next.span.first; line += 1) {
      if (isBlank(lineAt(lines, line))) {
        return true;
      }
    }
    return false;
  });
}

function keyColumnOf(parsed: IParsedFile, key: Node): number {
  return parsed.lineCounter.linePos(rangeOf(key)[0]).col - 1;
}

/** Writes items into a list that is `[]`: a block list under its key. */
function fillEmptyList(
  parsed: IParsedFile,
  list: ISeqLayout,
  lines: string[]
): string {
  const [start, end] = rangeOf(list.node);
  const text = parsed.text;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEndAt = text.indexOf("\n", end);
  const lineEnd = lineEndAt === -1 ? text.length : lineEndAt;
  const before = text.slice(lineStart, start);
  const head =
    before.trim() === ""
      ? text.slice(0, Math.max(0, lineStart - 1))
      : `${text.slice(0, lineStart)}${before.trimEnd()}`;
  return checked(
    `${head}${text.slice(end, lineEnd)}\n${lines.join("\n")}${text.slice(
      lineEnd
    )}`
  );
}

function insertItems(
  parsed: IParsedFile,
  list: ISeqLayout,
  at: number,
  nodes: Node[],
  padding: boolean
): string {
  const count = list.items.length;
  if (!Number.isInteger(at) || at < 0 || at > count) {
    throw new Error(`no place ${at} in ${list.path.join(".")}`);
  }
  if (nodes.length === 0) {
    return parsed.text;
  }
  if (list.dashColumn === null) {
    const column = keyColumnOf(parsed, list.key) + 2;
    return fillEmptyList(parsed, list, renderedItems(nodes, column, padding));
  }
  const dashColumn = list.dashColumn;
  const spaced = hasBlankGap(parsed.lines, list);
  const blocks = nodes.map((node) =>
    renderedItems([node], dashColumn, padding)
  );
  const joined = blocks.flatMap((block, index) =>
    spaced && index > 0 ? ["", ...block] : block
  );
  const next = list.items[at];
  if (next !== undefined) {
    const lines = spaced ? [...joined, ""] : joined;
    return checked(
      spliceLines(parsed.lines, next.span.first, next.span.first - 1, lines)
    );
  }
  const last = itemAt(list, count - 1).span.last;
  const lines = spaced ? ["", ...joined] : joined;
  return checked(spliceLines(parsed.lines, last + 1, last, lines));
}

function removeItem(
  parsed: IParsedFile,
  list: ISeqLayout,
  index: number
): string {
  const layout = itemAt(list, index);
  const next = list.items[index + 1];
  const previous = list.items[index - 1];
  if (next !== undefined) {
    return spliceLines(
      parsed.lines,
      layout.span.first,
      next.span.first - 1,
      []
    );
  }
  if (previous !== undefined) {
    return spliceLines(
      parsed.lines,
      previous.span.last + 1,
      layout.span.last,
      []
    );
  }
  // The only item: the list stays, written `[]` after its key.
  const [keyStart, keyEnd] = rangeOf(list.key);
  const keyLine = parsed.lineCounter.linePos(keyStart).line;
  const lineStart = parsed.lineCounter.lineStarts[keyLine - 1] ?? 0;
  const colon = parsed.text.indexOf(":", keyEnd) - lineStart;
  const lines = [...parsed.lines];
  const keyText = lineAt(lines, keyLine);
  lines[keyLine - 1] = `${keyText.slice(0, colon + 1)} []${keyText.slice(
    colon + 1
  )}`;
  return checked(spliceLines(lines, layout.span.first, layout.span.last, []));
}

function moveItem(
  parsed: IParsedFile,
  list: ISeqLayout,
  from: number,
  to: number
): string {
  itemAt(list, from);
  itemAt(list, to);
  if (from === to) {
    return parsed.text;
  }
  const lines = parsed.lines;
  const chunks = list.items.map((item) =>
    lines.slice(item.span.first - 1, item.span.last)
  );
  const gaps = list.items.map((item, index) => {
    const next = list.items[index + 1];
    return next === undefined
      ? []
      : lines.slice(item.span.last, next.span.first - 1);
  });
  const [moved] = chunks.splice(from, 1);
  chunks.splice(to, 0, moved ?? []);
  const first = itemAt(list, 0).span.first;
  const last = itemAt(list, list.items.length - 1).span.last;
  const middle = chunks.flatMap((chunk, index) => [
    ...chunk,
    ...(gaps[index] ?? []),
  ]);
  return checked(spliceLines(lines, first, last, middle));
}

/** Writes an item's own text (as `textOf` reads it) back over its body: the exact inverse. */
function writeBody(
  parsed: IParsedFile,
  layout: IItemLayout,
  own: string
): string {
  const prefix = lineAt(parsed.lines, layout.body.first).slice(
    0,
    layout.firstCut
  );
  const lines = own
    .replace(/\n$/, "")
    .split("\n")
    .map((line, index) => {
      if (index === 0) {
        return `${prefix}${line}`;
      }
      return line.length === 0 ? line : `${" ".repeat(layout.indent)}${line}`;
    });
  return spliceLines(parsed.lines, layout.body.first, layout.body.last, lines);
}

// ---------------------------------------------------------------- the API

/** The file as blocks, or why the builder cannot show it (blank text: offer a first block). */
export function readOutline(text: string): IOutlineResult {
  const result = parseFile(text);
  return result.state === "parsed"
    ? { state: "outline", outline: result.parsed.outline }
    : result;
}

/** The block a line belongs to (a problem's line): a step, a raw part, a test, the header. */
export function blockAtLine(
  outline: ITestOutline,
  line: number
): IBlockRef | null {
  const inside = (span: ILineSpan): boolean =>
    line >= span.first && line <= span.last;
  for (const test of outline.tests) {
    const step = test.steps.find((candidate) => inside(candidate.span));
    if (step !== undefined) {
      return { kind: "step", test: test.index, step: step.index };
    }
  }
  const raw = outline.raw.find((part) => inside(part.span));
  if (raw !== undefined) {
    return { kind: "raw", key: raw.key };
  }
  const test = outline.tests.find((candidate) => inside(candidate.span));
  if (test !== undefined) {
    return { kind: "test", test: test.index };
  }
  return inside(outline.header.span) ? { kind: "header" } : null;
}

/** Replaces a step item's own lines (the comments above and after it stay): a string is the
 * item's raw YAML as `IOutlineStep.text` holds it, written back exactly. */
export function replaceStep(
  text: string,
  test: number,
  step: number,
  value: IStepValue | string
): string {
  const parsed = parsedOrThrow(text);
  const list = stepsOf(parsed, test);
  const layout = itemAt(list, step);
  if (typeof value === "string") {
    return writeBody(parsed, layout, value);
  }
  return replaceItem(parsed, layout, list.dashColumn ?? 0, stepNode(value), [
    textOf(parsed.lines, layout),
  ]);
}

/**
 * Sets one field of a step item by its dotted path, as the YAML has it: `name`, `when`,
 * `unless` (the item's modifiers), `fill.value` (an argument), `goto` (a scalar argument).
 * `undefined` removes it. An existing scalar changes alone; anything else re-renders the item.
 */
export function setStepField(
  text: string,
  test: number,
  step: number,
  key: string,
  value: unknown
): string {
  const parsed = parsedOrThrow(text);
  return setField(parsed, stepsOf(parsed, test), step, key, value);
}

/** Inserts steps before the step `at` (`at` = the number of steps: at the end). */
export function insertSteps(
  text: string,
  test: number,
  at: number,
  steps: IStepValue[]
): string {
  const parsed = parsedOrThrow(text);
  const list = stepsOf(parsed, test);
  const sample = list.items
    .map((item) => textOf(parsed.lines, item))
    .join("\n");
  return insertItems(
    parsed,
    list,
    at,
    steps.map(stepNode),
    flowPadding(sample, text)
  );
}

/** Moves a step with its comment lines so that it ends up at index `to`. */
export function moveStep(
  text: string,
  test: number,
  from: number,
  to: number
): string {
  const parsed = parsedOrThrow(text);
  return moveItem(parsed, stepsOf(parsed, test), from, to);
}

/** Writes a copy of a step's own lines (not the comments above it) right after it. */
export function duplicateStep(
  text: string,
  test: number,
  step: number
): string {
  const parsed = parsedOrThrow(text);
  const list = stepsOf(parsed, test);
  const layout = itemAt(list, step);
  const copy = parsed.lines.slice(layout.body.first - 1, layout.body.last);
  const lines = hasBlankGap(parsed.lines, list) ? ["", ...copy] : copy;
  return checked(
    spliceLines(parsed.lines, layout.span.last + 1, layout.span.last, lines)
  );
}

/** Replaces a raw part's own lines (`IRawPart.text`, by its `key`), written back exactly. */
export function replaceRaw(text: string, key: string, rawText: string): string {
  const parsed = parsedOrThrow(text);
  const layout = parsed.rawParts.get(key);
  if (layout === undefined) {
    throw new Error(`no raw part ${key}`);
  }
  return writeBody(parsed, layout, rawText);
}

/** Removes a step with its comment lines; the last one leaves `steps: []`. */
export function removeStep(text: string, test: number, step: number): string {
  const parsed = parsedOrThrow(text);
  return removeItem(parsed, stepsOf(parsed, test), step);
}

/** Sets the suite, the tier or the tags; a missing one is written after the ones before it. */
export function setHeader(
  text: string,
  key: IHeaderKey,
  value: string | string[]
): string {
  const parsed = parsedOrThrow(text);
  if ((key === "tags") !== Array.isArray(value)) {
    throw new Error(`${key} takes ${key === "tags" ? "a list" : "a text"}`);
  }
  const root = parsed.document.contents;
  const current: unknown = isMap(root) ? root.get(key, true) : undefined;
  if (typeof value === "string" && isScalar(current)) {
    return current.value === value
      ? text
      : spliceScalar(parsed, [key], current, value);
  }
  if (sameData(isNode(current) ? current.toJS(parsed.document) : null, value)) {
    return text;
  }
  const node = valueNode(value);
  if (isSeq(node) && (!isSeq(current) || current.flow)) {
    node.flow = true;
  }
  if (isSeq(current) && current.flow && isSeq(node)) {
    const [start, end] = rangeOf(current);
    const written = rendered(node, listPadding(text.slice(start, end), text));
    return checked(
      `${text.slice(0, start)}${written.join("\n")}${text.slice(end)}`
    );
  }
  const pair = new YAMLMap();
  pair.items.push(new Pair(new Scalar(key), node));
  const lines = rendered(
    pair,
    isSeq(node) ? listPadding(text) : flowPadding(text)
  );
  const existing = parsed.pairs.find((layout) => layout.key === key);
  if (existing !== undefined) {
    return checked(
      spliceLines(
        parsed.lines,
        existing.body.first,
        existing.contentLast,
        lines
      )
    );
  }
  const before = parsed.pairs.filter((layout) =>
    HEADER_KEYS.slice(0, HEADER_KEYS.indexOf(key)).some(
      (header) => header === layout.key
    )
  );
  const after = before[before.length - 1];
  if (after !== undefined) {
    return checked(
      spliceLines(parsed.lines, after.span.last + 1, after.span.last, lines)
    );
  }
  const first = parsed.pairs[0];
  const at = first === undefined ? 1 : first.body.first;
  return checked(spliceLines(parsed.lines, at, at - 1, lines));
}

/** Adds a test with that name and no steps at the end of `tests:`. */
export function addTest(text: string, name: string): string {
  const parsed = parsedOrThrow(text);
  const test = new YAMLMap();
  const steps = new YAMLSeq();
  steps.flow = true;
  test.items.push(
    new Pair(new Scalar(TEST_NAME_KEY), new Scalar(name)),
    new Pair(new Scalar(STEPS_KEY), steps)
  );
  return insertItems(
    parsed,
    parsed.tests,
    parsed.tests.items.length,
    [test],
    flowPadding(text)
  );
}

export function renameTest(text: string, test: number, name: string): string {
  const parsed = parsedOrThrow(text);
  return setField(parsed, parsed.tests, test, TEST_NAME_KEY, name);
}

/** Removes a test with its comment lines; the last one leaves `tests: []`. */
export function removeTest(text: string, test: number): string {
  const parsed = parsedOrThrow(text);
  return removeItem(parsed, parsed.tests, test);
}

/** A new file with one test and its first step (`/tests/new`'s first block). */
export function seedText(
  suite: string,
  tier: string,
  testName: string,
  first: IStepValue
): string {
  const tags = new YAMLSeq();
  tags.flow = true;
  const steps = new YAMLSeq();
  steps.items.push(stepNode(first));
  const test = new YAMLMap();
  test.items.push(
    new Pair(new Scalar(TEST_NAME_KEY), new Scalar(testName)),
    new Pair(new Scalar(STEPS_KEY), steps)
  );
  const tests = new YAMLSeq();
  tests.items.push(test);
  const testsKey = new Scalar(TESTS_KEY);
  testsKey.spaceBefore = true;
  const file = new YAMLMap();
  file.items.push(
    new Pair(new Scalar("suite"), new Scalar(suite)),
    new Pair(new Scalar("tier"), new Scalar(tier)),
    new Pair(new Scalar("tags"), tags),
    new Pair(testsKey, tests)
  );
  return `${rendered(file, true).join("\n")}\n`;
}

/** Whether the text is a YAML map in block style with no `tests:` key: a header the builder can
 * give a first test (the builder's "error" state for it offers the palette). */
export function canAddFirstTest(text: string): boolean {
  if (text.trim() === "") {
    return false;
  }
  const document = parseDocument(text);
  const root = document.contents;
  return (
    document.errors.length === 0 &&
    isMap(root) &&
    !root.flow &&
    root.items.length > 0 &&
    pairOf(root, TESTS_KEY) === undefined
  );
}

/** Appends `tests:` with one test and its one step to a file that has none, every existing line
 * as written. */
export function addFirstTest(
  text: string,
  testName: string,
  first: IStepValue
): string {
  if (!canAddFirstTest(text)) {
    throw new Error("this file already has tests: or is not a map");
  }
  const steps = new YAMLSeq();
  steps.items.push(stepNode(first));
  const test = new YAMLMap();
  test.items.push(
    new Pair(new Scalar(TEST_NAME_KEY), new Scalar(testName)),
    new Pair(new Scalar(STEPS_KEY), steps)
  );
  const tests = new YAMLSeq();
  tests.items.push(test);
  const testsKey = new Scalar(TESTS_KEY);
  const file = new YAMLMap();
  file.items.push(new Pair(testsKey, tests));
  const written = rendered(file, flowPadding(text)).join("\n");
  const base = text.endsWith("\n") ? text : `${text}\n`;
  const gap = base.endsWith("\n\n") ? "" : "\n";
  return checked(`${base}${gap}${written}\n`);
}
