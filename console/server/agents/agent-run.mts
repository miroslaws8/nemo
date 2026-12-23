import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { ILiveEventPayload } from "../../../engine/types/index.ts";
import { checksOfSkill } from "../../../engine/hermes/check-verdict.mts";
import type { ISkillCheck } from "../../../engine/hermes/check-verdict.mts";
import {
  hermesConfig,
  hermesEnvironment,
  linkSharedFiles,
  linkSkills,
  prepareHermesHome,
  writeKeyFile,
} from "../../../engine/hermes/home.mts";
import {
  ScreenshotWatcher,
  SCREENSHOTS_FOLDER,
  screenshotsIn,
} from "../../../engine/hermes/screenshots.mts";
import {
  billed,
  spendOfSession,
  UNKNOWN_SESSION,
  usageOf,
} from "../../../engine/hermes/spend.mts";
import type { ISessionSpend } from "../../../engine/hermes/spend.mts";
import {
  chatArguments,
  checkStepTitle,
  HermesStreamReader,
  runHermesChat,
  runHermesCommand,
  stopGateway,
} from "../../../engine/hermes/stream.mts";
import type {
  IChatResult,
  IHermesChat,
  IStepAi,
  IStepContext,
} from "../../../engine/hermes/stream.mts";
import {
  ERROR_LENGTH,
  firstLine,
  isRecord,
  messageOf,
  shorten,
} from "../../../engine/hermes/text.mts";
import { endingOf } from "../../../engine/hermes/verdict.mts";
import type { IEnding } from "../../../engine/hermes/verdict.mts";
import type { IAgentRunConfig } from "../types.ts";

// One agent check (docs/guide.md → QA Console → Agent checks): Hermes Agent runs one of nemo's
// skills against an environment, and this tells the console how it goes, as a run of one test.
// The console starts it as the environment's runner, in the run's tests, with <run dir>/agent.json
// (agents/agent-runs.ts) and the model key in its provider's variable (config.keyVariable). It
//   - keeps the key in the Hermes home's .env while the check runs (Hermes reads it there);
//   - links the commit's skills into the Hermes home and writes its config.yaml;
//   - puts the QA account into Hermes's vault once (the browser fills the password there; the
//     agent never sees it, and Hermes never gets the account's variables);
//   - runs `hermes chat` with the skill and turns its stream-json into the run's live events:
//     each tool call a step, each new screenshot the live shot, its answer the log;
//   - on SIGINT or SIGTERM (Stop) stops Hermes's gateway, which ends the chat;
//   - at the end keeps the screenshots, exports the transcript as the run's report and reads the
//     verdict (RESULT: PASS | FAIL) and the tokens spent (<run dir>/agent-usage.json).
// Node runs this file directly (no npm packages): keep its imports type-only, bar dependency-free
// .mts files: its siblings and engine/hermes/ (Hermes's home, stream, verdicts, screenshots, spend).

const TEST_ID = "agent";
// Which QA account the vault holds, by login origin (a salted hash: no password).
const VAULT_MARKER = "qa-console-vault.json";
// Hermes ends a check at its run budget; past this much more the check is stopped.
const BUDGET_GRACE_SECONDS = 120;

const TEST_ENDINGS: Record<
  IEnding,
  {
    status: "passed" | "failed" | "interrupted" | "timedOut";
    outcome: "expected" | "unexpected" | "skipped";
    exitCode: number;
  }
> = {
  passed: { status: "passed", outcome: "expected", exitCode: 0 },
  failed: { status: "failed", outcome: "unexpected", exitCode: 1 },
  interrupted: { status: "interrupted", outcome: "skipped", exitCode: 130 },
  timedout: { status: "timedOut", outcome: "unexpected", exitCode: 1 },
};

interface IVaultEntry {
  handle: string;
  salt: string;
  fingerprint: string;
}

interface IOpenStep {
  stepId: string;
  startedAt: number;
}

// The SKILL.md Hermes reads: the console's stored skill's, else the commit's.
function skillFileOf(config: IAgentRunConfig): string {
  return path.join(
    config.storedSkill ?? path.join(config.skillsFolder, config.skill),
    "SKILL.md"
  );
}

// The skill's checks; none when its SKILL.md cannot be read (the check then fails on its own).
function readChecks(file: string): ISkillCheck[] {
  try {
    return checksOfSkill(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

const CONFIG_TEXTS = [
  "runId",
  "runDir",
  "env",
  "skill",
  "arguments",
  "model",
  "provider",
  "keyVariable",
  "dataPrefix",
  "hermes",
  "home",
  "hermesHome",
  "skillsFolder",
  "sharedFolder",
  "windowSize",
] as const;
const CONFIG_NUMBERS = ["maxTurns", "runBudgetSeconds"] as const;
const PRICES = ["input", "output", "cacheRead", "cacheWrite"] as const;

function isLogin(value: unknown): value is IAgentRunConfig["login"] {
  return (
    value === null ||
    (isRecord(value) &&
      typeof value.origin === "string" &&
      typeof value.identifierVariable === "string" &&
      typeof value.passwordVariable === "string")
  );
}

/** What the console wrote (agents/agent-runs.ts). */
function isAgentRunConfig(value: unknown): value is IAgentRunConfig {
  if (!isRecord(value)) {
    return false;
  }
  const { toolsets, baseUrl, usdPerMillion } = value;
  return (
    CONFIG_TEXTS.every((key) => typeof value[key] === "string") &&
    CONFIG_NUMBERS.every((key) => typeof value[key] === "number") &&
    Array.isArray(toolsets) &&
    toolsets.every((toolset) => typeof toolset === "string") &&
    isRecord(baseUrl) &&
    typeof baseUrl.variable === "string" &&
    typeof baseUrl.url === "string" &&
    typeof value.cacheWrites === "boolean" &&
    (value.storedSkill === null || typeof value.storedSkill === "string") &&
    isRecord(usdPerMillion) &&
    PRICES.every((key) => typeof usdPerMillion[key] === "number") &&
    isLogin(value.login)
  );
}

function readConfig(file: string | undefined): IAgentRunConfig {
  if (file === undefined) {
    throw new Error("usage: node agent-run.mts <run dir>/agent.json");
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!isAgentRunConfig(parsed)) {
    throw new Error(`${file} is not an agent check's config`);
  }
  return parsed;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** <run dir>/events.ndjson, as the live reporter writes it (engine/reporters/live-events.ts). */
class LiveEvents {
  private readonly file: string;
  private seq = 0;

  constructor(file: string) {
    this.file = file;
  }

  emit(event: ILiveEventPayload): void {
    const line = { seq: this.seq, ts: new Date().toISOString(), ...event };
    this.seq += 1;
    fs.appendFileSync(this.file, `${JSON.stringify(line)}\n`);
  }
}

class AgentCheck {
  private readonly config: IAgentRunConfig;
  private readonly events: LiveEvents;
  private readonly hermesEnvironment: NodeJS.ProcessEnv;
  private readonly screenshotsDir: string;
  // Hermes's tool calls by their id: their steps.
  private readonly openSteps = new Map<string, IOpenStep>();
  private readonly screenshots: ScreenshotWatcher;
  private stepCount = 0;
  private shotCount = 0;
  private stopReason: "interrupted" | "timedout" | null = null;
  // The running `hermes chat` (null before it starts).
  private hermesChat: IHermesChat | null = null;
  // The model key and the password, blanked out of anything Hermes prints.
  private readonly secrets: string[] = [];
  private readonly keyFile: string;
  private readonly context: IStepContext;

  constructor(config: IAgentRunConfig, events: LiveEvents) {
    this.config = config;
    this.events = events;
    this.context = { checks: readChecks(skillFileOf(config)) };
    this.screenshotsDir = path.join(config.home, SCREENSHOTS_FOLDER);
    this.screenshots = new ScreenshotWatcher(this.screenshotsDir);
    this.keyFile = path.join(config.hermesHome, ".env");
    this.hermesEnvironment = hermesEnvironment(process.env, {
      HOME: config.home,
      HERMES_HOME: config.hermesHome,
      [config.baseUrl.variable]: config.baseUrl.url,
      // What the titles of the data the skill creates start with (hermes/qa-shared.md).
      QA_DATA_PREFIX: config.dataPrefix,
    });
  }

  /**
   * Stop (the console's Stop, or past the budget): Hermes gets the SIGINT first (its chat runs in
   * a process group of its own, out of the console's reach), so it ends the chat with its result,
   * then its gateway stops, which ends the work Hermes handed over to it.
   */
  stop(reason: "interrupted" | "timedout"): void {
    if (this.stopReason !== null) {
      return;
    }
    this.stopReason = reason;
    console.log(
      reason === "interrupted"
        ? "\n■ Stopped: stopping Hermes"
        : `\n■ Over the run budget (${this.config.runBudgetSeconds} s): stopping Hermes`
    );
    this.hermesChat?.interrupt();
    this.stopGateway();
  }

  async run(): Promise<number> {
    const started = Date.now();
    const { config } = this;
    this.events.emit({
      type: "run.begin",
      runId: config.runId,
      env: config.env,
      profile: "agent",
      workers: 1,
      tests: [
        {
          testId: TEST_ID,
          project: "agent",
          spec: "",
          file: null,
          suite: "Agent check",
          title: [`/${config.skill}`, config.env, config.arguments]
            .filter((part) => part !== "")
            .join(" "),
          tags: ["agent"],
        },
      ],
    });
    this.events.emit({
      type: "test.begin",
      testId: TEST_ID,
      retry: 0,
      lane: 0,
    });
    const budget = setTimeout(
      () => this.stop("timedout"),
      (config.runBudgetSeconds + BUDGET_GRACE_SECONDS) * 1000
    );

    let chat: IChatResult = {
      sessionId: null,
      exitCode: null,
      text: "",
      tokens: null,
    };
    const errors: string[] = [];
    try {
      this.inStep(
        "Prepare Hermes: skills, config, the QA account's login",
        () => this.prepare()
      );
      chat = await this.chat();
    } catch (error) {
      errors.push(this.blank(messageOf(error)));
    }
    clearTimeout(budget);
    // Nothing of the check stays behind: no gateway, no browser, no key.
    this.stopGateway();
    fs.rmSync(this.keyFile, { force: true });

    const session = this.sessionSpend(chat);
    const ending = endingOf(chat, this.stopReason, errors, {
      used: session.modelCalls,
      max: config.maxTurns,
    });
    const attachments = this.keepFiles();
    this.exportTranscript(chat, errors);
    const tokens = session.tokens ?? chat.tokens;
    const usage =
      tokens === null
        ? null
        : usageOf(billed(tokens, config.cacheWrites), config.usdPerMillion);
    if (usage !== null) {
      fs.writeFileSync(
        path.join(config.runDir, "agent-usage.json"),
        `${JSON.stringify(usage)}\n`
      );
    }
    const test = TEST_ENDINGS[ending];
    this.events.emit({
      type: "test.end",
      testId: TEST_ID,
      retry: 0,
      status: test.status,
      outcome: test.outcome,
      ms: Date.now() - started,
      errors: errors.map((message) => ({ message, yaml: null })),
      annotations: [
        {
          type: "Agent report",
          description: chat.text.trim() === "" ? null : chat.text.trim(),
        },
      ],
      attachments,
    });
    this.events.emit({
      type: "run.end",
      status: ending,
      ms: Date.now() - started,
    });
    return test.exitCode;
  }

  private inStep(title: string, work: () => void): void {
    const stepId = this.beginStep(title, "setup");
    const started = Date.now();
    try {
      work();
    } catch (error) {
      this.endStep(stepId, Date.now() - started, this.blank(messageOf(error)));
      throw error;
    }
    this.endStep(stepId, Date.now() - started, null);
  }

  private beginStep(title: string, kind: "setup" | "other"): string {
    this.stepCount += 1;
    const stepId = `s${this.stepCount}`;
    this.events.emit({
      type: "step.begin",
      testId: TEST_ID,
      retry: 0,
      stepId,
      parentId: null,
      title,
      kind,
      yaml: null,
    });
    console.log(`\n▸ ${title}`);
    return stepId;
  }

  private endStep(
    stepId: string,
    ms: number,
    error: string | null,
    note: string | null = null,
    ai: IStepAi | null = null
  ): void {
    this.events.emit({
      type: "step.end",
      testId: TEST_ID,
      retry: 0,
      stepId,
      ms,
      error,
      note,
      ...(ai === null ? {} : { ai }),
    });
    if (error !== null) {
      console.log(`  ✗ ${shorten(error, 400)}`);
    } else if (note !== null) {
      console.log(`  (${note})`);
    }
  }

  private prepare(): void {
    const { config } = this;
    prepareHermesHome(config.hermesHome);
    // The model key, for this check only (removed when it ends).
    const key = process.env[config.keyVariable] ?? "";
    if (key === "" || !/^[A-Z][A-Z0-9_]*$/.test(config.keyVariable)) {
      throw new Error("the console handed over no model key");
    }
    this.secrets.push(key);
    writeKeyFile(config.hermesHome, { [config.keyVariable]: key });
    // A skill from the console's store: in place of the commit's of that name.
    linkSkills(
      config.hermesHome,
      config.skillsFolder,
      config.storedSkill === null ? {} : { [config.skill]: config.storedSkill }
    );
    linkSharedFiles(config.hermesHome, config.sharedFolder);
    const settings = hermesConfig(
      {
        model: {
          provider: config.provider,
          model: config.model,
          baseUrl: null,
          keyEnv: null,
          streaming: true,
        },
        toolsets: config.toolsets,
        maxTurns: config.maxTurns,
        runBudgetSeconds: config.runBudgetSeconds,
        browser: {
          kind: "launch",
          executablePath: chromiumPath(),
          windowSize: config.windowSize,
        },
      },
      process.platform
    );
    // JSON is YAML too.
    fs.writeFileSync(
      path.join(config.hermesHome, "config.yaml"),
      `${JSON.stringify(settings, null, 2)}\n`
    );
    // This check's screenshots only.
    fs.rmSync(this.screenshotsDir, { recursive: true, force: true });
    fs.mkdirSync(this.screenshotsDir, { recursive: true });
    this.seedVault();
  }

  // The QA account goes into the vault of this Hermes home once (again when it changes).
  private seedVault(): void {
    const { login, env } = this.config;
    if (login === null) {
      console.log(
        `  ${env} names no login_origin (e2e.config.yaml): the vault stays as it is`
      );
      return;
    }
    const identifier = process.env[login.identifierVariable] ?? "";
    const password = process.env[login.passwordVariable] ?? "";
    if (identifier === "" || password === "") {
      throw new Error(
        `${login.identifierVariable} and ${login.passwordVariable} are not set: the console has no QA account for ${env}`
      );
    }
    this.secrets.push(password);
    const markerFile = path.join(this.config.hermesHome, VAULT_MARKER);
    const marker = readMarker(markerFile);
    const kept = marker[login.origin];
    if (
      kept !== undefined &&
      fingerprint(kept.salt, identifier, password) === kept.fingerprint
    ) {
      console.log(`  the vault holds the QA account for ${login.origin}`);
      return;
    }
    if (kept !== undefined) {
      this.hermes(["vault", "rm", kept.handle], null);
    }
    const answers = [
      `${env} QA account (QA console)`,
      login.origin,
      "email",
      identifier,
      password,
      // No authenticator key.
      "",
    ];
    const added = this.hermes(
      ["vault", "add", "--kind", "login"],
      `${answers.join("\n")}\n`
    );
    const handle = /Stored\. handle=(\S+)/.exec(added.stdout)?.[1];
    if (added.status !== 0 || handle === undefined) {
      throw new Error(
        `Hermes did not store the QA account's login: ${shorten(
          this.blank(`${added.stdout} ${added.stderr}`),
          ERROR_LENGTH
        )}`
      );
    }
    const salt = crypto.randomBytes(16).toString("hex");
    marker[login.origin] = {
      handle,
      salt,
      fingerprint: fingerprint(salt, identifier, password),
    };
    fs.writeFileSync(markerFile, `${JSON.stringify(marker)}\n`, {
      mode: 0o600,
    });
    console.log(`  the vault now holds the QA account for ${login.origin}`);
  }

  private hermes(
    args: string[],
    input: string | null
  ): { status: number | null; stdout: string; stderr: string } {
    return runHermesCommand(
      this.config.hermes,
      args,
      this.hermesEnvironment,
      this.config.home,
      input
    );
  }

  private stopGateway(): void {
    stopGateway(this.config.hermes, this.hermesEnvironment, this.config.home);
  }

  private blank(text: string): string {
    return this.secrets.reduce(
      (blanked, secret) => blanked.replaceAll(secret, "•••"),
      text
    );
  }

  // `hermes chat` with the skill; its stream-json becomes the run's events.
  private async chat(): Promise<IChatResult> {
    const { config } = this;
    // Stopped while it was being prepared.
    if (this.stopReason !== null) {
      return { sessionId: null, exitCode: null, text: "", tokens: null };
    }
    const reader = new HermesStreamReader(this.context, {
      system: (text) => console.log(`Hermes: ${text}`),
      unparsed: (line) => console.log(line),
      toolStarted: (callId, title) => {
        this.openSteps.set(callId, {
          stepId: this.beginStep(title, "other"),
          startedAt: Date.now(),
        });
      },
      toolEnded: (callId, outcome, ms) => {
        const open = this.openSteps.get(callId);
        if (open === undefined) {
          return;
        }
        this.openSteps.delete(callId);
        // A step carries one verdict: a command that records several (chained echoes) ends its
        // own step with the first, and each other gets a step of its own, right after it.
        const [first, ...more] = outcome.verdicts;
        this.endStep(
          open.stepId,
          ms,
          outcome.error,
          outcome.note,
          first?.ai ?? null
        );
        for (const recorded of more) {
          const stepId = this.beginStep(
            checkStepTitle(recorded.number, recorded.ai.question),
            "other"
          );
          this.endStep(stepId, 0, null, null, recorded.ai);
        }
        this.showScreenshots(open.stepId);
      },
      // The whole answer (its streamed chunks lose line breaks).
      answered: (result) => console.log(`\n${result.text.trim()}`),
    });
    const chat = runHermesChat(
      {
        hermes: config.hermes,
        args: chatArguments({
          query: [`/${config.skill}`, config.env, config.arguments]
            .filter((part) => part !== "")
            .join(" "),
          provider: config.provider,
          model: config.model,
          baseUrl: null,
          maxTurns: config.maxTurns,
          toolsets: config.toolsets,
        }),
        env: this.hermesEnvironment,
        cwd: config.home,
        streamFile: path.join(
          config.runDir,
          "artifacts",
          "agent-stream.ndjson"
        ),
        blank: (text) => this.blank(text),
      },
      reader
    );
    this.hermesChat = chat;
    const result = await chat.done;
    this.hermesChat = null;
    // Steps Hermes never answered (stopped in the middle).
    for (const callId of reader.unanswered()) {
      const open = this.openSteps.get(callId);
      if (open !== undefined) {
        this.endStep(
          open.stepId,
          Date.now() - open.startedAt,
          "no answer: the chat ended"
        );
      }
    }
    this.openSteps.clear();
    return result;
  }

  // Screenshots the step saved (new or changed): the run's live shot is the newest.
  private showScreenshots(stepId: string): void {
    const shots = path.join(this.config.runDir, "shots");
    for (const name of this.screenshots.fresh()) {
      this.shotCount += 1;
      const target = `${this.shotCount}-${path.basename(name)}`;
      fs.mkdirSync(shots, { recursive: true });
      fs.copyFileSync(
        path.join(this.screenshotsDir, name),
        path.join(shots, target)
      );
      this.events.emit({
        type: "step.shot",
        testId: TEST_ID,
        retry: 0,
        stepId,
        path: `shots/${target}`,
      });
    }
  }

  // The screenshots as the run's attachments, beside the raw stream and the SKILL.md Hermes read.
  private keepFiles(): { name: string; path: string }[] {
    const kept = screenshotsIn(this.screenshotsDir).map((name) => {
      const relative = path.join("artifacts", "screenshots", name);
      const target = path.join(this.config.runDir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(this.screenshotsDir, name), target);
      return { name: path.basename(name), path: relative };
    });
    return [
      ...kept,
      ...this.keepSkillFile(),
      {
        name: "Hermes stream",
        path: path.join("artifacts", "agent-stream.ndjson"),
      },
    ];
  }

  // What the agent was told: the skill's SKILL.md as linked into its Hermes home.
  private keepSkillFile(): { name: string; path: string }[] {
    const relative = path.join("artifacts", "SKILL.md");
    try {
      fs.copyFileSync(
        skillFileOf(this.config),
        path.join(this.config.runDir, relative)
      );
      return [{ name: "SKILL.md", path: relative }];
    } catch {
      return [];
    }
  }

  // What the session spent, as Hermes keeps it (<run dir>/agent-session.jsonl).
  private sessionSpend(chat: IChatResult): ISessionSpend {
    if (chat.sessionId === null) {
      return UNKNOWN_SESSION;
    }
    const file = path.join(this.config.runDir, "agent-session.jsonl");
    const exported = this.hermes(
      [
        "sessions",
        "export",
        file,
        "--session-id",
        chat.sessionId,
        "--format",
        "jsonl",
      ],
      null
    );
    if (exported.status !== 0 || !fs.existsSync(file)) {
      return UNKNOWN_SESSION;
    }
    try {
      return spendOfSession(
        JSON.parse(firstLine(fs.readFileSync(file, "utf8")))
      );
    } catch {
      return UNKNOWN_SESSION;
    }
  }

  // The chat's transcript is the run's report (html/index.html).
  private exportTranscript(chat: IChatResult, errors: string[]): void {
    const html = path.join(this.config.runDir, "html");
    fs.mkdirSync(html, { recursive: true });
    const page = path.join(html, "index.html");
    if (chat.sessionId !== null) {
      const exported = this.hermes(
        [
          "sessions",
          "export",
          page,
          "--session-id",
          chat.sessionId,
          "--format",
          "html",
        ],
        null
      );
      if (exported.status === 0 && fs.existsSync(page)) {
        return;
      }
      errors.push("Hermes did not export the chat's transcript");
    }
    fs.writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><title>Agent check ${escapeHtml(
        this.config.runId
      )}</title><p>No transcript: the chat did not start or Hermes did not export it. The run's log has what happened.</p>`
    );
  }
}

function fingerprint(
  salt: string,
  identifier: string,
  password: string
): string {
  return crypto
    .createHash("sha256")
    .update(`${salt}\0${identifier}\0${password}`)
    .digest("hex");
}

function readMarker(file: string): Record<string, IVaultEntry> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  if (!isRecord(parsed)) {
    return {};
  }
  const entries: Record<string, IVaultEntry> = {};
  for (const [origin, entry] of Object.entries(parsed)) {
    if (
      isRecord(entry) &&
      typeof entry.handle === "string" &&
      typeof entry.salt === "string" &&
      typeof entry.fingerprint === "string"
    ) {
      entries[origin] = {
        handle: entry.handle,
        salt: entry.salt,
        fingerprint: entry.fingerprint,
      };
    }
  }
  return entries;
}

// The Chromium of the run's Playwright (its browsers, PLAYWRIGHT_BROWSERS_PATH): Hermes drives it.
// The run's project depends on nemo-qa, which depends on @playwright/test; playwright-core is found
// the way that @playwright/test finds it (through playwright): pnpm keeps both out of the top
// node_modules.
function chromiumPath(): string {
  const fromRun = createRequire(path.join(process.cwd(), "package.json"));
  const fromNemo = createRequire(fromRun.resolve("nemo-qa/package.json"));
  const fromTest = createRequire(fromNemo.resolve("@playwright/test"));
  const fromPlaywright = createRequire(fromTest.resolve("playwright"));
  const playwright: unknown = fromPlaywright("playwright-core");
  if (
    isRecord(playwright) &&
    isRecord(playwright.chromium) &&
    typeof playwright.chromium.executablePath === "function"
  ) {
    const found: unknown = playwright.chromium.executablePath();
    if (typeof found === "string" && fs.existsSync(found)) {
      return found;
    }
  }
  throw new Error(
    "Playwright's Chromium is not installed for these tests (pnpm exec playwright install chromium)"
  );
}

async function main(): Promise<number> {
  const config = readConfig(process.argv[2]);
  fs.mkdirSync(path.join(config.runDir, "artifacts"), { recursive: true });
  const check = new AgentCheck(
    config,
    new LiveEvents(path.join(config.runDir, "events.ndjson"))
  );
  process.on("SIGINT", () => check.stop("interrupted"));
  process.on("SIGTERM", () => check.stop("interrupted"));
  return check.run();
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`✗ The agent check did not run: ${messageOf(error)}`);
    process.exit(1);
  }
);
