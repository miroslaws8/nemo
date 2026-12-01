import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { visionVerdict } from "./vision-verdict.mts";

const FORMAT =
  "Start your answer with one line: `VERDICT: yes` (clearly yes), `VERDICT: no` or `VERDICT: unsure`, then ` · ` your confidence from 0 to 1, then ` · ` one sentence why.";
const QUESTION = `Are all prices readable? ${FORMAT}`;
const IMAGE = "/home/x/shots/03-pricing.png";

function ask(
  analysis: string,
  question = QUESTION
): ReturnType<typeof visionVerdict> {
  return visionVerdict({
    question,
    image: IMAGE,
    output: JSON.stringify({ success: true, analysis }),
  });
}

describe("visionVerdict", () => {
  it("reads a verdict from the JSON output", () => {
    assert.deepEqual(ask("VERDICT: yes · 0.92 · All prices readable."), {
      question: "Are all prices readable?",
      verdict: "pass",
      confidence: 0.92,
      reason: "All prices readable.",
      image: "03-pricing.png",
    });
  });

  it("reads lower and upper case, percentages and a pipe", () => {
    const result = ask("verdict: NO | 90% | cut off");
    assert.equal(result?.verdict, "fail");
    assert.equal(result?.confidence, 0.9);
    assert.equal(result?.reason, "cut off");
  });

  it("reads a dash separator", () => {
    const result = ask("VERDICT: yes - 0.8 - fine");
    assert.equal(result?.confidence, 0.8);
    assert.equal(result?.reason, "fine");
  });

  it("reads a bare unsure", () => {
    const result = ask("VERDICT: unsure");
    assert.equal(result?.verdict, "unsure");
    assert.equal(result?.confidence, null);
    assert.equal(result?.reason, null);
  });

  it("finds the line after other text", () => {
    assert.equal(
      ask("Looking at it.\nVERDICT: no · 1 · broken")?.verdict,
      "fail"
    );
  });

  it("clamps a confidence past 1", () => {
    assert.equal(ask("VERDICT: yes · 7 · x")?.confidence, 1);
  });

  it("says so when the answer has no verdict line", () => {
    const result = ask("It looks fine to me.");
    assert.equal(result?.verdict, null);
    assert.equal(result?.reason, "No verdict line in the answer.");
  });

  it("reads a plain-text output", () => {
    const result = visionVerdict({
      question: QUESTION,
      image: IMAGE,
      output: "VERDICT: yes · 0.5 · ok",
    });
    assert.equal(result?.verdict, "pass");
  });

  it("returns null for a free look", () => {
    assert.equal(ask("VERDICT: yes", "What is on this page?"), null);
  });

  it("keeps a question without the format whole", () => {
    assert.equal(
      ask("VERDICT: yes", "Is it VERDICT: ok?")?.question,
      "Is it VERDICT: ok?"
    );
  });

  it("does not take the format quoted mid-line, a later real line wins", () => {
    const quoted = "I will answer with `VERDICT: yes` (clearly yes) first.";
    assert.equal(ask(quoted)?.verdict, null);
    assert.equal(ask(`${quoted}\nVERDICT: no · 0.7 · wrong`)?.verdict, "fail");
  });

  it("reads a bold verdict line", () => {
    const result = ask("**VERDICT: no** · 0.8 · cut off");
    assert.equal(result?.verdict, "fail");
    assert.equal(result?.confidence, 0.8);
    assert.equal(result?.reason, "cut off");
  });

  it("keeps a reason when there is no confidence", () => {
    const result = ask("VERDICT: yes · looks fine");
    assert.equal(result?.confidence, null);
    assert.equal(result?.reason, "looks fine");
  });
});
