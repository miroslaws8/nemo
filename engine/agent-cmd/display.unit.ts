import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pathVariants,
  shortPaths,
  STEP_ERROR_LENGTH,
  stepErrorText,
  stepFailedLine,
} from "./display";

// The temporary project as os.tmpdir() names it on macOS (/var/folders/…), which is a link: the
// agent and Hermes may print it as /private/var/folders/….
const PROJECT = "/var/folders/y5/nk/T/nemo-agent-cX8m65";
const STEP_HOME = `${PROJECT}/reports/agent-steps/ee38-8ef2-r0-1/home`;
const PLACES = { project: PROJECT, home: "/Users/someone" };

test("macOS spells its temporary folders two ways: both are known", () => {
  assert.deepEqual(pathVariants("/var/folders/y5/T/x/"), [
    "/private/var/folders/y5/T/x",
    "/var/folders/y5/T/x",
  ]);
  assert.deepEqual(pathVariants("/private/tmp/nemo"), [
    "/private/tmp/nemo",
    "/tmp/nemo",
  ]);
  assert.deepEqual(pathVariants("/home/runner/tmp"), ["/home/runner/tmp"]);
  assert.deepEqual(pathVariants("/"), []);
});

test("the agent's screenshots are screenshots/<file>, its folder screenshots/, the rest …/<file>", () => {
  const folder = `${STEP_HOME}/nemo-output/smoke-screens/demo/pricing-phone`;
  assert.equal(
    shortPaths(`Screenshots: ${folder}/ (01–08-pricing.png)`, PLACES),
    "Screenshots: screenshots/ (01–08-pricing.png)"
  );
  assert.equal(
    shortPaths(
      `media file not found: '/private${folder}/06-pricing.png'`,
      PLACES
    ),
    "media file not found: 'screenshots/06-pricing.png'"
  );
  assert.equal(
    shortPaths(
      `wrote ${STEP_HOME}/notes/run.txt and ${PROJECT}/reports/results.json.`,
      PLACES
    ),
    "wrote …/run.txt and …/results.json."
  );
  // Another folder that only starts like the project is not the project.
  assert.equal(shortPaths(`${PROJECT}-2/x.png`, PLACES), `${PROJECT}-2/x.png`);
});

test("the person's home is ~, and text without paths stays as it is", () => {
  assert.equal(
    shortPaths("read /Users/someone/.hermes/qa-shared.md", PLACES),
    "read ~/.hermes/qa-shared.md"
  );
  assert.equal(
    shortPaths("The page reads well.", PLACES),
    "The page reads well."
  );
});

test("a failed step's error: the tool's JSON error, a cut-off JSON's error, or the text", () => {
  assert.equal(
    stepErrorText(
      '{"success": false, "error": "Error analyzing image: media file not found",\n "analysis": "There was a problem"}'
    ),
    "Error analyzing image: media file not found"
  );
  assert.equal(stepErrorText('{"message": "  timed\\n out "}'), "timed out");
  assert.equal(
    stepErrorText(
      '{"success": false, "error": "media file \\"x\\" not found", "analysis": "There was a pro'
    ),
    'media file "x" not found'
  );
  assert.equal(
    stepErrorText("Command failed:\n  exit 2  "),
    "Command failed: exit 2"
  );
  assert.equal(stepErrorText("{not json at all"), "{not json at all");
  assert.equal(stepErrorText('{"success": false}'), '{"success": false}');
});

test("a failed step's line: short, and saying when the agent tried again", () => {
  assert.equal(
    stepFailedLine("media file not found", true),
    "this step failed: media file not found — the agent retried"
  );
  const long = stepFailedLine("x".repeat(400), true);
  assert.equal(long.length, STEP_ERROR_LENGTH);
  assert.ok(long.endsWith("… — the agent retried"));
});
