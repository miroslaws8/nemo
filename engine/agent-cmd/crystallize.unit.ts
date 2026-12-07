import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { parse } from "yaml";
import {
  asTestFile,
  CRYSTALLIZED_NOTE,
  PROPOSAL_COMMENT,
} from "../crystallize/note";
import { testFileSchema } from "../schema";
import { stepByKeyword } from "../steps";
import type { IAgentCmdOptions, ICrystallizedNote } from "../types";
import {
  CRYSTALLIZED_FOLDER,
  crystallizedDestination,
  crystallizedNoteOf,
  placeCrystallized,
} from "./crystallize";
import { AGENT_PROVIDERS } from "./models";
import { parseAgentOptions } from "./options";
import { AGENT_TEST_FILE, agentProjectFiles } from "./project";

const TASK = "open the mobile menu and go to the pricing page";
const SITE = "https://shop.test";

const folders: string[] = [];
after(() => {
  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

function folder(): string {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-crystallize-"));
  folders.push(made);
  return made;
}

function options(
  overrides: Partial<IAgentCmdOptions> = {}
): Pick<
  IAgentCmdOptions,
  "task" | "baseUrl" | "save" | "crystallizeFile" | "crystallizeFolder"
> {
  return {
    task: TASK,
    baseUrl: SITE,
    save: null,
    crystallizeFile: null,
    crystallizeFolder: null,
    ...overrides,
  };
}

const NOTE: ICrystallizedNote = {
  outcome: "verified",
  why: "a plain run passed (1 run(s))",
  dropped: [],
  notes: [],
  yaml: `# Crystallized by nemo…\n${PROPOSAL_COMMENT}\nsuite: S\n`,
  file: "/tmp/agent.crystallized.yaml",
  steps: 2,
  checks: 3,
  testSteps: 6,
  spendUsd: 0.001,
  agentStep: 1,
};

describe("nemo agent --crystallize", () => {
  test("the option: alone, or with the YAML file it names (not the URL after it)", () => {
    const alone = parseAgentOptions(["--crystallize", SITE, TASK]);
    assert.ok(alone.ok);
    assert.equal(alone.options.crystallize, true);
    assert.equal(alone.options.crystallizeFile, null);
    assert.equal(alone.options.url, SITE);

    const named = parseAgentOptions([
      SITE,
      TASK,
      "--crystallize",
      "tests/pricing.test.yaml",
    ]);
    assert.ok(named.ok);
    assert.equal(named.options.crystallizeFile, "tests/pricing.test.yaml");

    const notATest = parseAgentOptions([
      SITE,
      TASK,
      "--crystallize",
      "out.yaml",
    ]);
    assert.ok(!notATest.ok);
    assert.match(notATest.error, /takes a \.test\.yaml file/);

    const none = parseAgentOptions([SITE, TASK]);
    assert.ok(none.ok);
    assert.equal(none.options.crystallize, false);
  });

  test("the generated agent step crystallizes, and still loads", () => {
    const read = parseAgentOptions([SITE, TASK, "--crystallize"]);
    assert.ok(read.ok);
    const [openai] = AGENT_PROVIDERS;
    assert.ok(openai !== undefined);
    const files = agentProjectFiles({
      options: read.options,
      provider: openai,
      model: "gpt-6-luna",
      usdPerMillion: { input: 0.1, output: 0.5 },
    });
    const document = testFileSchema.parse(parse(files[AGENT_TEST_FILE] ?? ""));
    const agent = document.tests[0]?.steps[1];
    assert.deepEqual(agent, {
      agent: { do: TASK, safety: "read_only", crystallize: true },
    });
    const definition = stepByKeyword("agent");
    assert.ok(definition !== undefined);
    assert.ok(
      definition.schema.safeParse({ do: TASK, crystallize: true }).success
    );
  });

  test("where it goes: the named file, --save's project, else ./nemo-crystallized", () => {
    const cwd = folder();
    assert.deepEqual(
      crystallizedDestination(
        options({ crystallizeFile: "my.test.yaml" }),
        cwd,
        {}
      ),
      { file: path.join(cwd, "my.test.yaml"), note: null }
    );
    assert.deepEqual(
      crystallizedDestination(options({ save: "out" }), cwd, {}),
      {
        file: path.join(
          cwd,
          "out",
          "tests",
          "agent",
          "open-the-mobile-menu-and-go-to-the-pricing-page.test.yaml"
        ),
        note: null,
      }
    );
    assert.deepEqual(crystallizedDestination(options(), cwd, {}), {
      file: path.join(
        cwd,
        CRYSTALLIZED_FOLDER,
        "open-the-mobile-menu-and-go-to-the-pricing-page.test.yaml"
      ),
      note: null,
    });
  });

  test("a folder given (nemo mcp's call folder) takes it, whatever project is around", () => {
    const root = folder();
    fs.writeFileSync(
      path.join(root, "nemo.config.yaml"),
      `environments:\n  demo:\n    base_url: ${SITE}\ntiers:\n  ai: { agent: true }\n`
    );
    const call = path.join(root, "calls", "1-agent-1");
    fs.mkdirSync(call, { recursive: true });
    assert.deepEqual(
      crystallizedDestination(options({ crystallizeFolder: call }), call, {
        NEMO_ROOT: root,
      }),
      {
        file: path.join(
          call,
          CRYSTALLIZED_FOLDER,
          "open-the-mobile-menu-and-go-to-the-pricing-page.test.yaml"
        ),
        note: null,
      }
    );
  });

  test("the project it runs in takes it when it has the tier ai and the site; else says why", () => {
    const root = folder();
    const config = (tiers: string, site: string): void =>
      fs.writeFileSync(
        path.join(root, "nemo.config.yaml"),
        `environments:\n  demo:\n    base_url: ${site}\ntiers:\n${tiers}`
      );
    config("  ai: { agent: true }\n", SITE);
    const inside = path.join(root, "sub");
    fs.mkdirSync(inside);
    const placed = crystallizedDestination(options(), inside, {});
    assert.ok("file" in placed);
    assert.equal(
      placed.file,
      path.join(
        root,
        "tests",
        "agent",
        "open-the-mobile-menu-and-go-to-the-pricing-page.test.yaml"
      )
    );
    config("  smoke: {}\n", SITE);
    const noTier = crystallizedDestination(options(), inside, {});
    assert.ok("file" in noTier);
    assert.ok(noTier.file.startsWith(path.join(inside, CRYSTALLIZED_FOLDER)));
    assert.match(noTier.note ?? "", /no tier "ai"/);
    config("  ai: {}\n", "https://other.test");
    const otherSite = crystallizedDestination(options(), inside, {});
    assert.ok("file" in otherSite);
    assert.match(otherSite.note ?? "", /none of its environments is/);
  });

  test("never over a test: a named file that is there is refused; a default name gets -2", () => {
    const cwd = folder();
    fs.writeFileSync(path.join(cwd, "my.test.yaml"), "mine");
    const refused = crystallizedDestination(
      options({ crystallizeFile: "my.test.yaml" }),
      cwd,
      {}
    );
    assert.ok("error" in refused);
    assert.match(refused.error, /never writes over a test/);

    const first = placeCrystallized(NOTE, options(), cwd, {}, (file) => file);
    const second = placeCrystallized(NOTE, options(), cwd, {}, (file) => file);
    assert.ok(first.file !== null && second.file !== null);
    assert.match(second.file, /-2\.test\.yaml$/);
    assert.equal(
      fs.readFileSync(path.join(cwd, "my.test.yaml"), "utf8"),
      "mine"
    );
    // A test of its own: the proposal's line is gone.
    assert.equal(
      fs.readFileSync(first.file, "utf8"),
      asTestFile(NOTE.yaml ?? "")
    );
    assert.equal(
      fs.readFileSync(first.file, "utf8").includes(PROPOSAL_COMMENT),
      false
    );
    assert.match(
      first.summary,
      /^Crystallized: .* \(the test has 6 steps \(2 from the agent\), 3 checks\), verified: passed$/
    );
  });

  test("not crystallized: nothing written, and why", () => {
    const cwd = folder();
    const placed = placeCrystallized(
      {
        ...NOTE,
        outcome: "not_crystallized",
        why: "a plain run of it failed: the click found no link",
        yaml: null,
        file: null,
      },
      options(),
      cwd,
      {},
      (file) => file
    );
    assert.equal(placed.file, null);
    assert.equal(
      placed.summary,
      "Not crystallized: a plain run of it failed: the click found no link"
    );
    assert.equal(fs.existsSync(path.join(cwd, CRYSTALLIZED_FOLDER)), false);
    assert.equal(
      crystallizedNoteOf([
        { type: "file", description: "x" },
        { type: CRYSTALLIZED_NOTE, description: JSON.stringify(NOTE) },
      ])?.steps,
      2
    );
  });
});
