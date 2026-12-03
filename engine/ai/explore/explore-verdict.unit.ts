import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { confirmFinding } from "./confirm";
import { judgeFindings } from "./verdict";
import type {
  IModelClient,
  IModelReply,
  IModelRequest,
  IRawFinding,
} from "../../types";

function finding(
  title: string,
  severity: "critical" | "warning",
  confidence: number
): IRawFinding {
  const evidence = {
    png: Buffer.from([1]),
    aria: "- main",
    url: "https://example.com/pricing",
    top: 0,
    focus: null,
  };
  return {
    input: {
      category: "functional",
      severity,
      confidence,
      title,
      details: "details",
      regions: [],
    },
    url: evidence.url,
    at: 1,
    evidence: {
      before: evidence,
      after: evidence,
      action: 'click {"button":"Start"}',
      networkErrors: ["500 POST /api/plans"],
      blockedWrites: [],
    },
    markedPng: Buffer.from("marked"),
  };
}

type IConfirmAnswer = {
  verdict: "yes" | "no" | "unsure";
  reason: string;
} | null;

function confirming(answer: IConfirmAnswer): {
  confirm: (raw: IRawFinding) => Promise<IConfirmAnswer>;
  asked: string[];
} {
  const asked: string[] = [];
  return {
    asked,
    confirm: async (raw) => {
      asked.push(raw.input.title);
      return answer;
    },
  };
}

describe("judgeFindings", () => {
  test("a warning stays a warning and is not confirmed", async () => {
    const { confirm, asked } = confirming({ verdict: "yes", reason: "r" });
    const verdict = await judgeFindings(
      [finding("A typo", "warning", 0.9)],
      [],
      0.7,
      confirm
    );
    assert.equal(verdict.judged[0].outcome, "warning");
    assert.deepEqual(asked, []);
    assert.deepEqual(verdict.criticals, []);
  });

  test("a critical one below the confidence is left for review", async () => {
    const { confirm, asked } = confirming({ verdict: "yes", reason: "r" });
    const verdict = await judgeFindings(
      [finding("Start does nothing", "critical", 0.5)],
      [],
      0.7,
      confirm
    );
    assert.equal(verdict.judged[0].outcome, "review");
    assert.deepEqual(asked, []);
  });

  test("a confident critical one confirmed yes stays critical", async () => {
    const { confirm, asked } = confirming({
      verdict: "yes",
      reason: "it 500s",
    });
    const verdict = await judgeFindings(
      [finding("Start does nothing", "critical", 0.9)],
      [],
      0.7,
      confirm
    );
    assert.equal(verdict.judged[0].outcome, "critical");
    assert.equal(verdict.judged[0].secondLook, "yes: it 500s");
    assert.equal(verdict.criticals.length, 1);
    assert.deepEqual(asked, ["Start does nothing"]);
  });

  test("confirmed no becomes a warning", async () => {
    const { confirm } = confirming({ verdict: "no", reason: "a tooltip" });
    const verdict = await judgeFindings(
      [finding("Start does nothing", "critical", 0.9)],
      [],
      0.7,
      confirm
    );
    assert.equal(verdict.judged[0].outcome, "warning");
  });

  test("unsure or no answer becomes review", async () => {
    for (const answer of [{ verdict: "unsure" as const, reason: "r" }, null]) {
      const { confirm } = confirming(answer);
      const verdict = await judgeFindings(
        [finding("Start does nothing", "critical", 0.9)],
        [],
        0.7,
        confirm
      );
      assert.equal(verdict.judged[0].outcome, "review");
      assert.equal(verdict.criticals.length, 0);
    }
  });

  test("a sure finding on a fail_if line gets the second look as critical", async () => {
    const { confirm, asked } = confirming({
      verdict: "yes",
      reason: "no price",
    });
    const raw = finding("Plan selector shows no price", "warning", 0.96);
    const verdict = await judgeFindings(
      [{ ...raw, input: { ...raw.input, fail_if: 1 } }],
      [],
      0.7,
      confirm
    );
    assert.deepEqual(asked, ["Plan selector shows no price"]);
    assert.equal(verdict.judged[0].outcome, "critical");
  });

  test("accept drops a finding by its title and counts it", async () => {
    const { confirm } = confirming({ verdict: "yes", reason: "r" });
    const verdict = await judgeFindings(
      [
        finding("FAQ answer wording", "warning", 0.9),
        finding("A typo", "warning", 0.9),
      ],
      [/FAQ answer .* wording/i, /FAQ answer wording/i],
      0.7,
      confirm
    );
    assert.equal(verdict.accepted, 1);
    assert.deepEqual(
      verdict.judged.map((judged) => judged.finding.input.title),
      ["A typo"]
    );
  });
});

function client(
  reply: string | Error
): IModelClient & { requests: IModelRequest[] } {
  const requests: IModelRequest[] = [];
  return {
    role: "strong",
    model: "m-2",
    requests,
    async complete(request): Promise<IModelReply> {
      requests.push(request);
      if (reply instanceof Error) {
        throw reply;
      }
      return {
        text: reply,
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1 },
        refused: false,
      };
    },
  };
}

describe("confirmFinding", () => {
  test("reads a fenced JSON answer and shows the model the evidence", async () => {
    const model = client(
      '```json\n{"verdict":"yes","reason":"the plan 500s"}\n```'
    );
    const answer = await confirmFinding(
      finding("Start does nothing", "critical", 0.9),
      model
    );
    assert.deepEqual(answer, { verdict: "yes", reason: "the plan 500s" });
    const [request] = model.requests;
    const text = JSON.stringify(request.messages);
    assert.match(text, /Start does nothing/);
    assert.match(text, /500 POST \/api\/plans/);
    assert.match(text, /click/);
    const images = request.messages.flatMap((message) =>
      message.role === "user"
        ? message.parts.filter((part) => part.type === "image")
        : []
    );
    assert.equal(images.length, 2);
  });

  test("garbage or an error is an unsure answer that says why", async () => {
    assert.deepEqual(
      await confirmFinding(finding("x y z", "critical", 0.9), client("maybe")),
      { verdict: "unsure", reason: "the second look gave no answer" }
    );
    assert.deepEqual(
      await confirmFinding(
        finding("x y z", "critical", 0.9),
        client(new Error("budget spent"))
      ),
      { verdict: "unsure", reason: "second look unavailable: budget spent" }
    );
  });

  test("the second look is told which requests were blocked, and its time is bounded", async () => {
    const model = client(
      '{"verdict":"no","reason":"the toast echoes the block"}'
    );
    const raw = finding("An error toast", "critical", 0.9);
    await confirmFinding(
      {
        ...raw,
        evidence: { ...raw.evidence, blockedWrites: ["POST /api/plans"] },
      },
      model,
      5000
    );
    assert.match(
      JSON.stringify(model.requests[0].messages),
      /blocked.*POST \/api\/plans/
    );
    assert.equal(model.requests[0].timeoutMs, 5000);
  });
});
