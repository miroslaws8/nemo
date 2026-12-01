import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { IIssueTemplate, ITrackerKind } from "../../shared/types.ts";
import type { ITracker, ITrackerChoice, ITrackerField } from "../types.ts";
import { TemplateStore } from "./template-store.ts";
import { templateProblems, TrackerSetup } from "./tracker-setup.ts";

let stateDir = "";

beforeEach(() => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tracker-setup-"));
});

afterEach(() => {
  fs.rmSync(stateDir, { recursive: true, force: true });
});

const FIELDS: ITrackerField[] = [
  { id: "summary", name: "Summary", required: true, type: "text", options: [] },
  {
    id: "description",
    name: "Description",
    required: false,
    type: "rich-text",
    options: [],
  },
  { id: "labels", name: "Labels", required: true, type: "labels", options: [] },
  {
    id: "components",
    name: "Component/s",
    required: true,
    type: "options",
    options: [{ id: "10", name: "Web" }],
  },
];

const TEMPLATE: IIssueTemplate = {
  project: "EDU",
  issueType: "10001",
  fields: {
    summary: "${title} on ${env}",
    description: "${problem}\n\n${run.url}",
    components: "Web",
  },
  attachScreenshot: true,
};

const LABELS_MESSAGE =
  "Add the Labels field to the Bug create screen in Jira: the console marks its issues with a label to find them again";

function check(
  overrides: Partial<Parameters<typeof templateProblems>[0]> = {}
): string[] {
  return templateProblems({
    template: TEMPLATE,
    fields: FIELDS,
    fingerprintField: "labels",
    issueTypeName: "Bug",
    trackerLabel: "Jira",
    ...overrides,
  });
}

describe("templateProblems", () => {
  it("passes a template that fills the issue type", () => {
    assert.deepEqual(check(), []);
  });

  it("names unknown placeholders by field", () => {
    const problems = check({
      template: {
        ...TEMPLATE,
        fields: {
          ...TEMPLATE.fields,
          summary: "${titel} on ${env} ${nope}",
          // Text for a field the issue type does not have: still checked, named by its id.
          customfield_1: "${oops}",
        },
      },
    });
    assert.deepEqual(problems, [
      "Summary: unknown placeholder ${titel}, ${nope}",
      "customfield_1: unknown placeholder ${oops}",
    ]);
  });

  it("names required fields without a value, never a labels field", () => {
    const problems = check({
      template: { ...TEMPLATE, fields: { summary: " ", description: "x" } },
    });
    assert.deepEqual(problems, [
      "Summary is required: give it a value",
      "Component/s is required: give it a value",
    ]);
  });

  it("refuses an issue type that cannot hold the fingerprint", () => {
    const problems = check({
      fields: FIELDS.filter((field) => field.id !== "labels"),
    });
    assert.deepEqual(problems, [LABELS_MESSAGE]);
  });

  it("asks for no field when the tracker marks issues otherwise", () => {
    const problems = check({
      fields: FIELDS.filter((field) => field.id !== "labels"),
      fingerprintField: null,
    });
    assert.deepEqual(problems, []);
  });
});

interface IFakeTracker extends ITracker {
  calls: string[];
  fieldList: ITrackerField[];
  failProjects: boolean;
}

function fakeTracker(): IFakeTracker {
  const types: ITrackerChoice[] = [{ id: "10001", name: "Bug" }];
  const tracker: IFakeTracker = {
    kind: "jira",
    label: "Jira",
    fingerprintField: "labels",
    fitValue: (_fieldId, text) => text,
    calls: [],
    fieldList: FIELDS,
    failProjects: false,
    async projects() {
      tracker.calls.push("projects");
      if (tracker.failProjects) {
        throw new Error("Jira: down");
      }
      return [{ id: "EDU", name: "Education" }];
    },
    async issueTypes(project) {
      tracker.calls.push(`issueTypes ${project}`);
      return types;
    },
    async fields(target) {
      tracker.calls.push(`fields ${target.project} ${target.issueType}`);
      return tracker.fieldList;
    },
    async findOpen() {
      throw new Error("not read while setting up");
    },
    async create() {
      throw new Error("never sent while setting up");
    },
    async comment() {
      throw new Error("never sent while setting up");
    },
    async attach() {
      throw new Error("never sent while setting up");
    },
  };
  return tracker;
}

interface ISetup {
  setup: TrackerSetup;
  tracker: IFakeTracker;
  templates: TemplateStore;
  clock: { now: number };
}

function setUp(): ISetup {
  const tracker = fakeTracker();
  const templates = new TemplateStore(stateDir);
  const clock = { now: 0 };
  const setup = new TrackerSetup(
    new Map<ITrackerKind, ITracker>([["jira", tracker]]),
    templates,
    () => clock.now
  );
  return { setup, tracker, templates, clock };
}

// The module's HttpError is the CommonJS module's, not this file's import: check its shape.
function httpError(status: number, text: string): (error: unknown) => boolean {
  return (error: unknown): boolean => {
    assert.ok(error instanceof Error, String(error));
    assert.ok("status" in error, error.message);
    assert.equal(error.status, status);
    assert.ok(error.message.includes(text), error.message);
    return true;
  };
}

describe("TrackerSetup", () => {
  it("lists every tracker kind, set up or not", () => {
    const { setup, templates } = setUp();
    templates.save("jira", TEMPLATE);
    assert.deepEqual(setup.list(), [
      { kind: "jira", label: "Jira", configured: true, template: TEMPLATE },
      { kind: "clickup", label: "ClickUp", configured: false, template: null },
    ]);
  });

  it("saves a template the issue type can take", async () => {
    const { setup, templates } = setUp();
    assert.deepEqual(await setup.saveTemplate("jira", TEMPLATE), TEMPLATE);
    assert.deepEqual(templates.get("jira"), TEMPLATE);
  });

  it("refuses a template without the labels field and keeps the old one", async () => {
    const { setup, tracker, templates } = setUp();
    templates.save("jira", { ...TEMPLATE, attachScreenshot: false });
    tracker.fieldList = FIELDS.filter((field) => field.id !== "labels");
    await assert.rejects(
      setup.saveTemplate("jira", TEMPLATE),
      httpError(400, LABELS_MESSAGE)
    );
    assert.equal(templates.get("jira")?.attachScreenshot, false);
  });

  it("reads the fields afresh when saving", async () => {
    const { setup, tracker } = setUp();
    tracker.fieldList = FIELDS.filter((field) => field.id !== "labels");
    await setup.fields("jira", { project: "EDU", issueType: "10001" });
    await assert.rejects(setup.saveTemplate("jira", TEMPLATE));
    // The person adds the Labels field in Jira and saves again at once.
    tracker.fieldList = FIELDS;
    await setup.saveTemplate("jira", TEMPLATE);
  });

  it("refuses a tracker that is not set up", async () => {
    const { setup } = setUp();
    await assert.rejects(setup.projects("clickup"), httpError(409, "ClickUp"));
    await assert.rejects(
      setup.saveTemplate("clickup", TEMPLATE),
      httpError(409, "ClickUp")
    );
  });

  it("keeps a tracker's answers five minutes", async () => {
    const { setup, tracker, clock } = setUp();
    await setup.projects("jira");
    await setup.issueTypes("jira", "EDU");
    await setup.issueTypes("jira", "OPS");
    clock.now = 4 * 60 * 1000;
    await setup.projects("jira");
    await setup.issueTypes("jira", "EDU");
    assert.deepEqual(tracker.calls, [
      "projects",
      "issueTypes EDU",
      "issueTypes OPS",
    ]);
    clock.now = 5 * 60 * 1000 + 1;
    await setup.projects("jira");
    assert.equal(tracker.calls.length, 4);
  });

  it("never keeps a failure", async () => {
    const { setup, tracker } = setUp();
    tracker.failProjects = true;
    await assert.rejects(setup.projects("jira"));
    tracker.failProjects = false;
    assert.deepEqual(await setup.projects("jira"), [
      { id: "EDU", name: "Education" },
    ]);
  });
});
