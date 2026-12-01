import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { liveEventSchema } from "../../../engine/reporters/live-events.ts";
import { runRecordSchema } from "../../shared/api.ts";
import { issueProposals } from "../../shared/failures.ts";
import { emptyRunState, reduceRun } from "../../shared/reducer.ts";
import type {
  IFileIssueRequest,
  IIssueTemplate,
  IRunDetail,
  IRunRecord,
  IRunState,
  IStepAi,
  ITrackerKind,
} from "../../shared/types.ts";
import { HttpError } from "../http-error.ts";
import type {
  IRunDetails,
  ITracker,
  ITrackerField,
  ITrackerFile,
  ITrackerIssue,
  ITrackerTarget,
} from "../types.ts";
import { IssueLedger } from "./issue-ledger.ts";
import { IssueService } from "./issue-service.ts";
import { fitJiraValue } from "./jira.ts";
import { TemplateStore } from "./template-store.ts";

const RUN_ID = "r1";
const SHAREABLE_URL = "https://qa.example.com";
// A real 1×1 PNG, and the first bytes of a JPEG.
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
]);

let root = "";
let stateDir = "";
let runsDir = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "issue-service-"));
  stateDir = path.join(root, "state");
  runsDir = path.join(root, "data", "runs");
  fs.mkdirSync(path.join(runsDir, RUN_ID), { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function runFolderOf(id: string): string {
  return path.join(runsDir, id);
}

function writeRunFile(
  relative: string,
  bytes: Uint8Array | string = PNG_BYTES
): void {
  const file = path.join(runFolderOf(RUN_ID), relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

interface ITestPlan {
  testId: string;
  failure: string | null;
  attachments?: { name: string; path: string }[];
  shots?: string[];
  looks?: IStepAi[];
}

// A run state made the way the console makes it: the reducer fed live events.
function stateOf(plans: ITestPlan[]): IRunState {
  const bodies: Record<string, unknown>[] = [
    {
      type: "run.begin",
      runId: RUN_ID,
      env: "staging",
      profile: "smoke",
      workers: 1,
      tests: plans.map((plan) => ({
        testId: plan.testId,
        project: "chromium",
        spec: "engine/yaml.spec.ts",
        file: `tests/${plan.testId}.test.yaml`,
        suite: "Suite",
        title: `Test ${plan.testId}`,
        tags: [],
      })),
    },
  ];
  for (const plan of plans) {
    const attempt = { testId: plan.testId, retry: 0 };
    bodies.push({ type: "test.begin", ...attempt, lane: 0 });
    for (const shot of plan.shots ?? []) {
      bodies.push({ type: "step.shot", ...attempt, stepId: null, path: shot });
    }
    (plan.looks ?? []).forEach((look, index) => {
      const stepId = `${plan.testId}-step-${index}`;
      bodies.push(
        {
          type: "step.begin",
          ...attempt,
          stepId,
          parentId: null,
          title: `Look ${index}`,
          kind: "other",
          yaml: null,
        },
        { type: "step.end", ...attempt, stepId, ms: 5, error: null, ai: look }
      );
    });
    const failed = plan.failure !== null;
    bodies.push({
      type: "test.end",
      ...attempt,
      status: failed ? "failed" : "passed",
      outcome: failed ? "unexpected" : "expected",
      ms: 10,
      errors: failed ? [{ message: plan.failure, yaml: null }] : [],
      annotations: [],
      attachments: plan.attachments ?? [],
    });
  }
  return bodies
    .map((body, seq) =>
      liveEventSchema.parse({ ...body, seq, ts: "2026-12-01T10:00:00.000Z" })
    )
    .reduce(reduceRun, emptyRunState());
}

function recordOf(skill: string | null): IRunRecord {
  return runRecordSchema.parse({
    id: RUN_ID,
    env: "staging",
    profile: "smoke",
    kind: "run",
    parentId: null,
    selection: { label: "all", testIds: [], grep: "" },
    skipNeeds: false,
    status: "failed",
    createdAt: "2026-12-01T10:00:00.000Z",
    startedAt: null,
    endedAt: null,
    pid: null,
    processStart: null,
    exitCode: null,
    stopRequestedAt: null,
    summary: null,
    sha: "0123456789abcdef",
    agent: skill === null ? null : { skill, model: "m" },
  });
}

function runsOf(detail: IRunDetail): IRunDetails {
  return {
    detail(id: string): IRunDetail {
      if (id !== detail.run.id) {
        throw new HttpError(404, `no run ${id}`);
      }
      return detail;
    },
  };
}

const FIELDS: ITrackerField[] = [
  { id: "summary", name: "Summary", required: true, type: "text", options: [] },
  {
    id: "description",
    name: "Description",
    required: false,
    type: "rich-text",
    options: [],
  },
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
  issueType: "Bug",
  fields: {
    summary: "${title} on ${env}",
    description: "${problem}\n\n${run.url}",
    components: "Web",
  },
  attachScreenshot: true,
};

interface IFakeTracker extends ITracker {
  creates: { target: ITrackerTarget; values: Record<string, string> }[];
  comments: { issueKey: string; markdown: string }[];
  attachments: { issueKey: string; file: ITrackerFile }[];
  searches: number;
  open: ITrackerIssue | null;
  // The issue type's fields, as fields() answers them.
  fieldList: ITrackerField[];
  // Holds create until released: two calls in flight at once.
  gate: Promise<void> | null;
}

function fakeTracker(): IFakeTracker {
  let next = 8;
  const tracker: IFakeTracker = {
    kind: "jira",
    label: "Jira",
    fingerprintField: "labels",
    // Jira's own rule: the draft shows a field as Jira will take it.
    fitValue: fitJiraValue,
    creates: [],
    comments: [],
    attachments: [],
    searches: 0,
    open: null,
    fieldList: FIELDS,
    gate: null,
    async projects() {
      return [];
    },
    async issueTypes() {
      return [];
    },
    async fields() {
      return tracker.fieldList;
    },
    async findOpen() {
      tracker.searches += 1;
      return tracker.open;
    },
    async create(target, _fields, values) {
      tracker.creates.push({ target, values });
      if (tracker.gate !== null) {
        await tracker.gate;
      }
      const key = `EDU-${next}`;
      next += 1;
      return {
        key,
        url: `https://acme.atlassian.net/browse/${key}`,
        summary: values.summary ?? "",
      };
    },
    async comment(issueKey, markdown) {
      tracker.comments.push({ issueKey, markdown });
    },
    async attach(issueKey, file) {
      tracker.attachments.push({ issueKey, file });
    },
  };
  return tracker;
}

interface ISetup {
  service: IssueService;
  tracker: IFakeTracker;
  templates: TemplateStore;
  ledger: IssueLedger;
  fingerprint: string;
}

function setUp(
  plans: ITestPlan[],
  options: { skill?: string | null; template?: IIssueTemplate | null } = {}
): ISetup {
  const run = recordOf(options.skill ?? null);
  const state = stateOf(plans);
  const tracker = fakeTracker();
  const templates = new TemplateStore(stateDir);
  const template = options.template === undefined ? TEMPLATE : options.template;
  if (template !== null) {
    templates.save("jira", template);
  }
  const ledger = new IssueLedger(stateDir);
  const trackers = new Map<ITrackerKind, ITracker>([["jira", tracker]]);
  const service = new IssueService(
    trackers,
    templates,
    ledger,
    runsOf({ run, state }),
    SHAREABLE_URL,
    runFolderOf
  );
  const fingerprint = issueProposals(run, state)[0]?.fingerprint ?? "";
  return { service, tracker, templates, ledger, fingerprint };
}

function request(
  fingerprint: string,
  overrides: Partial<IFileIssueRequest> = {}
): IFileIssueRequest {
  return {
    runId: RUN_ID,
    fingerprint,
    values: { summary: "Test a on staging", components: "Web" },
    attachScreenshot: true,
    commentOn: null,
    ...overrides,
  };
}

// The service's HttpError is the CommonJS module's, not this file's import: check its shape.
function httpError(status: number, text: string): (error: unknown) => boolean {
  return (error: unknown): boolean => {
    assert.ok(error instanceof Error, String(error));
    assert.ok("status" in error, error.message);
    assert.equal(error.status, status);
    assert.ok(error.message.includes(text), error.message);
    return true;
  };
}

const FAILED_TEST: ITestPlan = {
  testId: "a",
  failure: "Timeout 5000ms exceeded",
  attachments: [
    { name: "trace", path: "artifacts/a/trace.zip" },
    { name: "screenshot", path: "artifacts/a/test-failed-1.png" },
  ],
  shots: ["shots/a.png"],
};

function look(question: string, image: string): IStepAi {
  return {
    question,
    verdict: "fail",
    confidence: 0.9,
    reason: `${question} is wrong`,
    image,
  };
}

describe("IssueService", () => {
  it("drafts a test failure from the template", async () => {
    writeRunFile("artifacts/a/test-failed-1.png");
    const { service, fingerprint } = setUp([FAILED_TEST]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, "miro");
    assert.equal(draft.tracker, "jira");
    assert.equal(draft.label, fingerprint);
    assert.equal(draft.fingerprint, fingerprint);
    assert.deepEqual(
      draft.fields.map((field) => [field.id, field.value]),
      [
        ["summary", "Test a on staging"],
        [
          "description",
          `Timeout 5000ms exceeded\n\n${SHAREABLE_URL}/runs/${RUN_ID}`,
        ],
        ["components", "Web"],
      ]
    );
    assert.deepEqual(draft.missing, []);
    assert.deepEqual(draft.screenshot, {
      path: "artifacts/a/test-failed-1.png",
    });
    assert.equal(draft.attachScreenshot, true);
    assert.equal(draft.duplicate, null);
    assert.equal(draft.filed, null);
  });

  it("drafts the summary as Jira takes it: one line, cut to 255 characters", async () => {
    const problem = `Expected the quiz to load ${"x".repeat(300)}`;
    const { service, fingerprint } = setUp(
      [{ testId: "a", failure: problem }],
      {
        template: {
          ...TEMPLATE,
          fields: { ...TEMPLATE.fields, summary: "${title}\n${problem}" },
        },
      }
    );
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    const summary = draft.fields.find((field) => field.id === "summary");
    assert.equal(summary?.value.length, 255);
    assert.ok(summary?.value.startsWith("Test a Expected the quiz to load x"));
    assert.ok(summary?.value.endsWith("x…"));
    // The other fields go as written.
    const description = draft.fields.find(
      (field) => field.id === "description"
    );
    assert.ok(description?.value.startsWith(`${problem}\n\n`));
  });

  it("takes the test's shot when it has no screenshot attachment", async () => {
    writeRunFile("shots/a.png");
    const { service, fingerprint } = setUp([
      { ...FAILED_TEST, attachments: [] },
    ]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.deepEqual(draft.screenshot, { path: "shots/a.png" });
  });

  it("refuses a draft missing a required field", async () => {
    const { service, tracker, ledger, fingerprint } = setUp([FAILED_TEST], {
      template: { ...TEMPLATE, fields: { ...TEMPLATE.fields, components: "" } },
    });
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.deepEqual(draft.missing, ["Component/s"]);
    await assert.rejects(
      service.file(
        "jira",
        request(fingerprint, {
          values: { summary: "Test a on staging", components: "  " },
        }),
        null
      ),
      httpError(400, "Component/s")
    );
    assert.equal(tracker.creates.length, 0);
    assert.deepEqual(ledger.forRun(RUN_ID), []);
  });

  it("drafts without a screenshot", async () => {
    const { service, tracker, fingerprint } = setUp([
      { testId: "a", failure: "Timeout 5000ms exceeded" },
    ]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.screenshot, null);
    const answer = await service.file("jira", request(fingerprint), "miro");
    assert.equal(answer.issue.key, "EDU-8");
    assert.equal(answer.attachmentFailed, false);
    assert.equal(tracker.attachments.length, 0);
  });

  it("finds the agent look's screenshot by name", async () => {
    writeRunFile("shots/a/01-home.png");
    writeRunFile("shots/a/02-menu.png");
    const { service, fingerprint } = setUp(
      [
        {
          testId: "a",
          failure: "RESULT: FAIL",
          shots: ["shots/a/01-home.png", "shots/a/02-menu.png"],
          looks: [look("Is the menu open?", "02-menu.png")],
        },
      ],
      { skill: "qa-home" }
    );
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.deepEqual(draft.screenshot, { path: "shots/a/02-menu.png" });
    assert.equal(
      draft.fields[0]?.value,
      "qa-home: Is the menu open? on staging"
    );
  });

  it("refuses a screenshot outside the run folder", async () => {
    // A real file there: only the folder check keeps it out.
    const outside = path.resolve(runFolderOf(RUN_ID), "../../etc/passwd.png");
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    fs.writeFileSync(outside, PNG_BYTES);
    const { service, fingerprint } = setUp([
      {
        testId: "a",
        failure: "Timeout 5000ms exceeded",
        shots: ["../../etc/passwd.png"],
      },
    ]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.screenshot, null);
  });

  it("refuses a screenshot that links outside the run folder", async () => {
    fs.writeFileSync(path.join(root, "secret.png"), PNG_BYTES);
    fs.mkdirSync(path.join(runFolderOf(RUN_ID), "shots"), { recursive: true });
    fs.symlinkSync(
      path.join(root, "secret.png"),
      path.join(runFolderOf(RUN_ID), "shots", "a.png")
    );
    const { service, fingerprint } = setUp([
      {
        testId: "a",
        failure: "Timeout 5000ms exceeded",
        shots: ["shots/a.png"],
      },
    ]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.screenshot, null);
  });

  it("attaches only an image", async () => {
    writeRunFile("artifacts/a/trace.zip");
    const { service, fingerprint } = setUp([
      {
        testId: "a",
        failure: "Timeout 5000ms exceeded",
        attachments: [{ name: "screenshot", path: "artifacts/a/trace.zip" }],
      },
    ]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.screenshot, null);
  });

  it("shows an open duplicate", async () => {
    const { service, tracker, fingerprint } = setUp([FAILED_TEST]);
    tracker.open = {
      key: "EDU-7",
      url: "https://acme.atlassian.net/browse/EDU-7",
      summary: "Test a on staging",
    };
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.duplicate?.key, "EDU-7");
  });

  it("comments on the duplicate when asked", async () => {
    writeRunFile("artifacts/a/test-failed-1.png");
    const { service, tracker, ledger, fingerprint } = setUp([FAILED_TEST]);
    tracker.open = {
      key: "EDU-7",
      url: "https://acme.atlassian.net/browse/EDU-7",
      summary: "Test a on staging",
    };
    const answer = await service.file(
      "jira",
      request(fingerprint, { commentOn: "EDU-7" }),
      "miro"
    );
    assert.equal(tracker.creates.length, 0);
    assert.deepEqual(tracker.comments, [
      {
        issueKey: "EDU-7",
        markdown: `Seen again on staging · 0123456 · ${SHAREABLE_URL}/runs/${RUN_ID}\n\nTimeout 5000ms exceeded`,
      },
    ]);
    assert.equal(answer.issue.action, "commented");
    assert.equal(answer.issue.key, "EDU-7");
    assert.deepEqual(
      tracker.attachments.map((sent) => [
        sent.issueKey,
        sent.file.name,
        sent.file.type,
      ]),
      [["EDU-7", "test-failed-1.png", "image/png"]]
    );
    assert.deepEqual(
      ledger.forRun(RUN_ID).map((issue) => [issue.key, issue.action, issue.by]),
      [["EDU-7", "commented", "miro"]]
    );
  });

  it("refuses to comment on an issue that is not the open duplicate", async () => {
    const { service, tracker, ledger, fingerprint } = setUp([FAILED_TEST]);
    tracker.open = {
      key: "EDU-7",
      url: "https://acme.atlassian.net/browse/EDU-7",
      summary: "Test a on staging",
    };
    await assert.rejects(
      service.file("jira", request(fingerprint, { commentOn: "EDU-9" }), null),
      httpError(409, "EDU-9 is not the open issue for this failure")
    );
    tracker.open = null;
    await assert.rejects(
      service.file("jira", request(fingerprint, { commentOn: "EDU-7" }), null),
      httpError(409, "EDU-7 is not the open issue for this failure")
    );
    assert.deepEqual(tracker.comments, []);
    assert.equal(tracker.creates.length, 0);
    assert.deepEqual(ledger.forRun(RUN_ID), []);
  });

  it("files once per run and fingerprint", async () => {
    writeRunFile("artifacts/a/test-failed-1.png");
    const { service, tracker, ledger, fingerprint } = setUp([FAILED_TEST]);
    let release = (): void => {};
    tracker.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = service.file("jira", request(fingerprint), "miro");
    const second = service.file("jira", request(fingerprint), "ann");
    release();
    const answers = await Promise.all([first, second]);
    assert.equal(tracker.creates.length, 1);
    assert.deepEqual(
      answers.map((answer) => answer.issue.key),
      ["EDU-8", "EDU-8"]
    );
    assert.deepEqual(tracker.creates[0]?.target, {
      project: "EDU",
      issueType: "Bug",
    });
    assert.deepEqual(
      tracker.attachments.map((sent) => sent.issueKey),
      ["EDU-8"]
    );
    await assert.rejects(
      service.file("jira", request(fingerprint), "miro"),
      httpError(409, "Already filed as EDU-8")
    );
    assert.equal(tracker.creates.length, 1);
    assert.deepEqual(service.filed(RUN_ID), ledger.forRun(RUN_ID));
    assert.equal(service.filed(RUN_ID).length, 1);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.filed?.key, "EDU-8");
  });

  it("records the issue when the attachment fails", async () => {
    writeRunFile("artifacts/a/test-failed-1.png");
    const { service, tracker, ledger, fingerprint } = setUp([FAILED_TEST]);
    // The issue is recorded before the attachment is tried.
    const recordedWhenAttaching: number[] = [];
    tracker.attach = async (): Promise<void> => {
      recordedWhenAttaching.push(ledger.forRun(RUN_ID).length);
      throw new HttpError(502, "Jira: 413 too large");
    };
    const answer = await service.file("jira", request(fingerprint), "miro");
    assert.deepEqual(recordedWhenAttaching, [1]);
    assert.equal(answer.attachmentFailed, true);
    assert.equal(answer.issue.key, "EDU-8");
    assert.deepEqual(
      ledger.forRun(RUN_ID).map((issue) => [issue.key, issue.action]),
      [["EDU-8", "created"]]
    );
  });

  it("leaves the screenshot out when the person drops it", async () => {
    writeRunFile("artifacts/a/test-failed-1.png");
    const { service, tracker, fingerprint } = setUp([FAILED_TEST]);
    await service.file(
      "jira",
      request(fingerprint, { attachScreenshot: false }),
      null
    );
    assert.equal(tracker.attachments.length, 0);
  });

  it("previews with an unsaved template", async () => {
    const { service, templates, fingerprint } = setUp([FAILED_TEST], {
      template: null,
    });
    await assert.rejects(
      service.draft("jira", RUN_ID, fingerprint, null),
      httpError(409, "Set up the Jira format on the Trackers page first")
    );
    const draft = await service.draft("jira", RUN_ID, fingerprint, null, {
      ...TEMPLATE,
      fields: { summary: "Preview: ${title}" },
      attachScreenshot: false,
    });
    assert.equal(draft.fields[0]?.value, "Preview: Test a");
    assert.equal(draft.fields[1]?.value, "");
    // The toggle starts from the template's setting.
    assert.equal(draft.attachScreenshot, false);
    assert.equal(templates.get("jira"), null);
  });

  it("refuses a .png that is not an image", async () => {
    writeRunFile(
      "artifacts/a/test-failed-1.png",
      "#!/bin/sh\necho not a picture\n"
    );
    const { service, tracker, fingerprint } = setUp([
      { ...FAILED_TEST, shots: [] },
    ]);
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.equal(draft.screenshot, null);
    const answer = await service.file("jira", request(fingerprint), null);
    assert.equal(answer.attachmentFailed, false);
    assert.equal(tracker.attachments.length, 0);
  });

  it("sends the type the bytes say, not the name", async () => {
    writeRunFile("artifacts/a/test-failed-1.png", JPEG_BYTES);
    const { service, tracker, fingerprint } = setUp([FAILED_TEST]);
    await service.file("jira", request(fingerprint), null);
    assert.deepEqual(
      tracker.attachments.map((sent) => [
        sent.file.name,
        sent.file.type,
        Buffer.from(sent.file.bytes).equals(JPEG_BYTES),
      ]),
      [["test-failed-1.png", "image/jpeg", true]]
    );
  });

  it("drops values for fields the issue type does not have", async () => {
    const { service, tracker, fingerprint } = setUp([FAILED_TEST]);
    await service.file(
      "jira",
      request(fingerprint, {
        values: {
          summary: "Test a on staging",
          components: "Web",
          assignee: "someone-else",
          customfield_666: "x",
        },
      }),
      null
    );
    assert.deepEqual(tracker.creates[0]?.values, {
      summary: "Test a on staging",
      components: "Web",
    });
  });

  it("a required labels field is never missing", async () => {
    const { service, tracker, fingerprint } = setUp([FAILED_TEST]);
    tracker.fieldList = [
      ...FIELDS,
      {
        id: "labels",
        name: "Labels",
        required: true,
        type: "labels",
        options: [],
      },
    ];
    const draft = await service.draft("jira", RUN_ID, fingerprint, null);
    assert.deepEqual(draft.missing, []);
    const answer = await service.file("jira", request(fingerprint), null);
    assert.equal(answer.issue.key, "EDU-8");
  });

  it("refuses a tracker that is not set up and an unknown failure", async () => {
    const { service, fingerprint } = setUp([FAILED_TEST]);
    await assert.rejects(
      service.draft("clickup", RUN_ID, fingerprint, null),
      httpError(409, "Set up the ClickUp format on the Trackers page first")
    );
    await assert.rejects(
      service.file("clickup", request(fingerprint), null),
      httpError(409, "Set up the ClickUp format")
    );
    await assert.rejects(
      service.draft("jira", RUN_ID, "qa-000000000000", null),
      httpError(404, "qa-000000000000")
    );
  });
});
