import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { shortPaths } from "./display";
import {
  AgentProgress,
  agentStepDir,
  agentStepsFolder,
  agentStepsOf,
  progressErrorLine,
  progressLine,
  stepChecks,
  streamLines,
} from "./steps";

// The agent's steps from Hermes's stream-json, as the fake Hermes (engine/hermes/fake-hermes.ts)
// and the real one print it: what the terminal shows while it runs and the report lists after.

const line = (event: unknown): string => JSON.stringify(event);

const STREAM = [
  line({ type: "system", subtype: "init", model: "gpt-6-luna" }),
  line({
    type: "tool_use",
    tool_call_id: "c1",
    name: "browser_exec",
    input: {
      code: "# Scroll the whole pricing page\nwindow.scrollTo(0, 9999)",
    },
  }),
  line({ type: "tool_result", tool_call_id: "c1", output: "ok" }),
  line({
    type: "tool_use",
    tool_call_id: "c2",
    name: "vision_analyze",
    input: {
      image_url: "/home/nemo-output/01-check.png",
      question: "Is every price readable?",
    },
  }),
  line({
    type: "tool_result",
    tool_call_id: "c2",
    is_error: true,
    output: "the image is too large",
  }),
  line({
    type: "tool_use",
    tool_call_id: "c3",
    name: "terminal",
    input: { command: 'echo "VERDICT 1 · yes · 0.9 · all prices whole"' },
  }),
  line({
    type: "tool_result",
    tool_call_id: "c3",
    output: '{"output": "ok", "exit_code": 0}',
  }),
  "not json: Hermes printed a warning",
  line({
    type: "result",
    session_id: "s1",
    exit_code: 0,
    text: "RESULT: PASS",
  }),
];

const CHECKS = [
  { screenshot: "01-check.png", question: "Is every price readable?" },
];

const SKILL_MD = [
  "---",
  "name: qa-inline-step",
  "---",
  "",
  "## Checks",
  "",
  "1. On `01-check.png`: Is every price readable?",
  "",
].join("\n");

const folders: string[] = [];
after(() => {
  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("each step's title in words, and the error of one that failed", () => {
  assert.deepEqual(agentStepsOf(STREAM, CHECKS), [
    { title: "Scroll the whole pricing page", error: null, retried: false },
    {
      title: "Look at 01-check.png: Is every price readable?",
      error: "the image is too large",
      retried: false,
    },
    { title: "Check 1: Is every price readable?", error: null, retried: false },
  ]);
  assert.deepEqual(agentStepsOf([], []), []);
});

test("a progress line: the time since the agent started, then the step", () => {
  assert.equal(progressLine(0, "Open the menu"), "  0:00  Open the menu");
  assert.equal(progressLine(83_400, "Open the menu"), "  1:23  Open the menu");
});

test("following the step's stream while it is written: each step once, as it starts", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-agent-progress-"));
  folders.push(root);
  const printed: string[] = [];
  const progress = new AgentProgress(root, (text) => printed.push(text));
  progress.stop();
  assert.equal(agentStepDir(root), null);

  const stepDir = path.join(agentStepsFolder(root), "abc-r0-1");
  fs.mkdirSync(path.join(stepDir, "skill", "qa-inline-step"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(stepDir, "skill", "qa-inline-step", "SKILL.md"),
    SKILL_MD
  );
  const stream = path.join(stepDir, "stream.ndjson");
  // Half a line first: it waits for the rest.
  const firstPart = `${STREAM.slice(0, 3).join("\n")}\n${
    STREAM[3]?.slice(0, 20) ?? ""
  }`;
  fs.writeFileSync(stream, firstPart);
  progress.stop();
  assert.deepEqual(
    printed.map((text) => text.replace(/^\s+\d+:\d\d\s+/, "")),
    ["Scroll the whole pricing page"]
  );
  fs.appendFileSync(stream, `${STREAM.join("\n").slice(firstPart.length)}\n`);
  progress.stop();
  assert.deepEqual(
    printed.map((text) => text.replace(/^\s+\d+:\d\d\s+/, "")),
    [
      "Scroll the whole pricing page",
      "Look at 01-check.png: Is every price readable?",
      "        this step failed: the image is too large",
      "Check 1: Is every price readable?",
    ]
  );
  assert.equal(agentStepDir(root), stepDir);
  assert.deepEqual(stepChecks(stepDir), CHECKS);
  assert.equal(
    streamLines(stepDir).filter((text) => text !== "").length,
    STREAM.length
  );
});

test("a failed step's JSON error reads as its words, paths short, and a step tried again says so", () => {
  const project = "/var/folders/y5/abc/T/nemo-agent-cX8m65";
  const image = `${project}/reports/agent-steps/t1-r0-1/home/nemo-output/smoke-screens/demo/06-pricing.png`;
  const look = (callId: string) =>
    line({
      type: "tool_use",
      tool_call_id: callId,
      name: "vision_analyze",
      input: { image_url: image, question: "Is it readable?" },
    });
  const steps = agentStepsOf(
    [
      look("v1"),
      line({
        type: "tool_result",
        tool_call_id: "v1",
        is_error: true,
        output: JSON.stringify({
          success: false,
          error: `Error analyzing image: media file not found: '/private${image}'`,
        }),
      }),
      look("v2"),
      line({ type: "tool_result", tool_call_id: "v2", output: "{}" }),
    ],
    [],
    (text) => shortPaths(text, { project, home: "/Users/someone" })
  );
  assert.deepEqual(steps, [
    {
      title: "Look at 06-pricing.png: Is it readable?",
      error:
        "Error analyzing image: media file not found: 'screenshots/06-pricing.png'",
      retried: true,
    },
    {
      title: "Look at 06-pricing.png: Is it readable?",
      error: null,
      retried: false,
    },
  ]);
  assert.equal(
    progressErrorLine("media file not found", false),
    "        this step failed: media file not found"
  );
  assert.equal(
    progressErrorLine("media file not found", true),
    "\u001b[2m        this step failed: media file not found\u001b[22m"
  );
});
