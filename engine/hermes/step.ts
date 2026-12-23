import fs from "node:fs";
import path from "node:path";
import { projectPath } from "../paths";
import type {
  IAgentStepPlan,
  IAgentStepResult,
  IAiModelSettings,
  IAiProtocolName,
  IHermesHandle,
  IHermesProcesses,
  IStepAi,
} from "../types";
import { checksOfSkill } from "./check-verdict.mts";
import type { IRecordedVerdict, ISkillCheck } from "./check-verdict.mts";
import {
  hermesConfig,
  hermesEnvironment,
  linkSharedFiles,
  linkSkills,
  prepareHermesHome,
  writeKeyFile,
} from "./home.mts";
import type { IHermesModel } from "./home.mts";
import { SCREENSHOTS_FOLDER, screenshotsIn } from "./screenshots.mts";
import { billed, spendOfSession, UNKNOWN_SESSION, usageOf } from "./spend.mts";
import type { ISessionSpend } from "./spend.mts";
import {
  chatArguments,
  HermesStreamReader,
  runHermesChat,
  runHermesCommand,
  stopGateway,
} from "./stream.mts";
import type { IChatResult, IHermesChat, ITokens } from "./stream.mts";
import { homeTokens, tokensSince } from "./meter";
import { firstLine, messageOf } from "./text.mts";
import { writeTrackedHermes } from "./tracked";
import { endingOf } from "./verdict.mts";

// An `agent` step's Hermes (engine/steps/agent.ts): a Hermes home of the step's own under the run
// folder, the skill rendered for the test's browser, a config that attaches to that browser over
// CDP, the model key (or the console's run token) in its .env for the chat's length only, and the
// chat's stream read into the skill's verdicts. A chat that outlives its time cap is killed.

/** How long past the time cap (Hermes's own run budget) a chat may take before it is killed. */
export const AGENT_STEP_GRACE_MS = 60_000;
/** The variable of the step's .hermes/.env that holds a custom provider's key (model.key_env). */
export const AGENT_KEY_VARIABLE = "QA_AGENT_STEP_KEY";
/** What the agent may use: as an agent check's (console/server/settings.ts AGENT_TOOLSETS). */
export const AGENT_STEP_TOOLSETS = [
  "browser",
  "terminal",
  "skills",
  "vision",
  "todo",
] as const;

const OPENAI_BASE_URL = "https://api.openai.com/v1";
const ANTHROPIC_KEY_VARIABLE = "ANTHROPIC_API_KEY";
// A killed Hermes that is still there this much later gets SIGKILL.
const FORCE_KILL_AFTER_MS = 10_000;
// How often what Hermes has spent is read while it runs.
const METER_EVERY_MS = 1_000;

/** The `hermes` command: QA_HERMES, else hermes on the PATH. */
export function hermesExecutable(env: NodeJS.ProcessEnv): string {
  const configured = env.QA_HERMES?.trim() ?? "";
  return configured === "" ? "hermes" : configured;
}

/** Whether `command` (a path, or a name on env's PATH) is an executable file. */
export function isRunnable(command: string, env: NodeJS.ProcessEnv): boolean {
  const candidates = command.includes("/")
    ? [command]
    : (env.PATH ?? "")
        .split(path.delimiter)
        .filter((folder) => folder !== "")
        .map((folder) => path.join(folder, command));
  return candidates.some((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

type IModelChoice = { model: IHermesModel; key: string } | string;

function keyOf(
  role: IAiModelSettings,
  env: NodeJS.ProcessEnv
): { key: string } | string {
  if (role.keyVariable === null) {
    return { key: "" };
  }
  const key = env[role.keyVariable]?.trim() ?? "";
  return key === "" ? `${role.keyVariable} is not set` : { key };
}

// The developer's or CI's own key. OpenAI goes through Hermes's custom provider (its key named by
// model.key_env, which Hermes reads from the home's .env), Anthropic through Hermes's own.
const DIRECT_MODELS: Record<
  IAiProtocolName,
  (role: IAiModelSettings, env: NodeJS.ProcessEnv) => IModelChoice
> = {
  openai: (role, env) => {
    const found = keyOf(role, env);
    return typeof found === "string"
      ? found
      : {
          model: {
            provider: "custom",
            model: role.model,
            baseUrl: role.baseUrl ?? OPENAI_BASE_URL,
            keyEnv: AGENT_KEY_VARIABLE,
            streaming: false,
          },
          key: found.key,
        };
  },
  anthropic: (role, env) => {
    const found = keyOf(role, env);
    return typeof found === "string"
      ? found
      : {
          model: {
            provider: "anthropic",
            model: role.model,
            baseUrl: role.baseUrl,
            keyEnv: ANTHROPIC_KEY_VARIABLE,
            streaming: true,
          },
          key: found.key,
        };
  },
};

// A server console's run: the console's OpenAI-compatible proxy, the run token as the key.
const PROXIED_MODELS: Record<
  IAiProtocolName,
  (
    roleName: string,
    role: IAiModelSettings,
    url: string,
    token: string
  ) => IModelChoice
> = {
  openai: (_roleName, role, url, token) => ({
    model: {
      provider: "custom",
      model: role.model,
      baseUrl: `${url}/api/ai/v1`,
      keyEnv: AGENT_KEY_VARIABLE,
      streaming: false,
    },
    key: token,
  }),
  anthropic: (roleName) =>
    `through the console's model proxy the agent step takes an OpenAI model (ai.agent.model is ${roleName})`,
};

/**
 * The model the agent step's Hermes speaks to and its key, or why it cannot: through the console's
 * proxy when the run has one (QA_AI_PROXY_URL and QA_AI_PROXY_TOKEN), else directly.
 */
export function agentStepModel(
  roleName: string,
  role: IAiModelSettings,
  env: NodeJS.ProcessEnv
): IModelChoice {
  // One string for --base-url and the config's base_url: Hermes takes key_env only when they match.
  const url = (env.QA_AI_PROXY_URL?.trim() ?? "").replace(/\/+$/, "");
  const token = env.QA_AI_PROXY_TOKEN?.trim() ?? "";
  return url !== "" && token !== ""
    ? PROXIED_MODELS[role.protocol](roleName, role, url, token)
    : DIRECT_MODELS[role.protocol](role, env);
}

/** The step's folder: <run dir>/agent-steps/<test id>-r<retry>-<n>, else under reports/. */
export function agentStepDir(
  runDir: string | null,
  testId: string,
  retry: number,
  count: number
): string {
  return path.join(
    runDir ?? projectPath("reports"),
    "agent-steps",
    `${testId}-r${retry}-${count}`
  );
}

/** The Hermes processes of one test's agent steps; its teardown kills any that still run. */
export class HermesProcesses implements IHermesProcesses {
  private readonly running = new Set<IHermesHandle>();

  add(handle: IHermesHandle): void {
    this.running.add(handle);
  }

  forget(handle: IHermesHandle): void {
    this.running.delete(handle);
  }

  killAll(): void {
    for (const handle of this.running) {
      handle.kill();
      fs.rmSync(path.join(handle.hermesHome, ".env"), { force: true });
    }
    this.running.clear();
  }
}

// The skill Hermes reads: its attached SKILL.md, beside links to the rest of a repo skill's folder.
function placeSkill(plan: IAgentStepPlan): string {
  const folder = path.join(plan.dir, "skill", plan.skill.name);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "SKILL.md"), plan.skillMd);
  const source = plan.skill.folder;
  if (source !== null) {
    for (const entry of fs.readdirSync(source)) {
      if (entry !== "SKILL.md") {
        fs.symlinkSync(path.join(source, entry), path.join(folder, entry));
      }
    }
  }
  return folder;
}

/** What a check the agent recorded no verdict for says on the step's row. */
export const NO_VERDICT = "no verdict recorded";

// Every check of the skill, in its order: the latest verdict recorded for its number, else none.
function checksWithVerdicts(
  checks: ISkillCheck[],
  recorded: IRecordedVerdict[]
): IStepAi[] {
  const latest = new Map<number, IStepAi>();
  for (const verdict of recorded) {
    latest.set(verdict.number, verdict.ai);
  }
  return checks.map(
    (check, index): IStepAi =>
      latest.get(index + 1) ?? {
        question: check.question,
        image: check.screenshot,
        verdict: null,
        confidence: null,
        reason: NO_VERDICT,
      }
  );
}

function emptyChat(): IChatResult {
  return { sessionId: null, exitCode: null, text: "", tokens: null };
}

function sessionFile(plan: IAgentStepPlan): string {
  return path.join(plan.dir, "session.jsonl");
}

// The session's tokens and model calls as Hermes keeps them (they count a stopped chat too).
function sessionSpend(
  plan: IAgentStepPlan,
  chat: IChatResult,
  env: NodeJS.ProcessEnv,
  home: string
): ISessionSpend {
  if (chat.sessionId === null) {
    return UNKNOWN_SESSION;
  }
  const file = sessionFile(plan);
  const exported = runHermesCommand(
    plan.hermes,
    [
      "sessions",
      "export",
      file,
      "--session-id",
      chat.sessionId,
      "--format",
      "jsonl",
    ],
    env,
    home,
    null
  );
  try {
    if (exported.status !== 0 || !fs.existsSync(file)) {
      return UNKNOWN_SESSION;
    }
    return spendOfSession(JSON.parse(firstLine(fs.readFileSync(file, "utf8"))));
  } catch {
    return UNKNOWN_SESSION;
  } finally {
    // It holds the whole transcript: read for its counts, never kept (nor attached, nor uploaded).
    fs.rmSync(file, { force: true });
  }
}

type IStopReason = "interrupted" | "timedout" | "budget";

function dollars(usd: number): string {
  return `$${usd.toFixed(3)}`;
}

const STOPPED_ERRORS: Record<
  IStopReason,
  (plan: IAgentStepPlan, spentUsd: number) => string
> = {
  timedout: (plan) =>
    `the agent did not finish within ${plan.timeCapMs / 1000} s`,
  interrupted: () => "the agent was stopped: its test ended",
  budget: (plan, spentUsd) =>
    `stopped at the budget of ${dollars(
      plan.budgetUsd ?? 0
    )}: the agent spent about ${dollars(spentUsd)} by then`,
};

// What a Hermes chat stops with, by why: a test that ended or a time cap ends it at once
// (SIGTERM); the budget asks it to stop (SIGINT, as a Stop does), so it ends its chat and says so.
const STOP_SIGNALS: Record<IStopReason, (chat: IHermesChat) => void> = {
  interrupted: (chat) => chat.kill(),
  timedout: (chat) => chat.kill(),
  budget: (chat) => chat.interrupt(),
};

/** Runs the step's Hermes to its end (or the time cap and grace); the key file never outlives it. */
export async function runHermesInStep(
  plan: IAgentStepPlan,
  processes: IHermesProcesses
): Promise<IAgentStepResult> {
  const home = path.join(plan.dir, "home");
  const hermesHome = path.join(home, ".hermes");
  const keyFile = path.join(hermesHome, ".env");
  const screenshotsDir = path.join(home, SCREENSHOTS_FOLDER);
  const streamFile = path.join(plan.dir, "stream.ndjson");
  const env = hermesEnvironment(process.env, {
    HOME: home,
    HERMES_HOME: hermesHome,
    ...plan.variables,
  });
  const secrets = [plan.key].filter((secret) => secret !== "");
  const blank = (text: string): string =>
    secrets.reduce(
      (blanked, secret) => blanked.replaceAll(secret, "•••"),
      text
    );

  const checks = checksOfSkill(plan.skillMd);
  const verdicts: IRecordedVerdict[] = [];
  const reader = new HermesStreamReader(
    { checks },
    {
      toolStarted: () => undefined,
      toolEnded: (_callId, outcome) => {
        verdicts.push(...outcome.verdicts);
      },
      system: () => undefined,
      answered: () => undefined,
      unparsed: () => undefined,
    }
  );

  // Changed by the timers and the test's teardown (TypeScript does not follow closures).
  const state: {
    chat: IHermesChat | null;
    stopReason: IStopReason | null;
    // What Hermes's home held before this chat (a home kept between runs), and what the chat has
    // spent since, as last read.
    before: ITokens | null;
    spent: ITokens | null;
  } = { chat: null, stopReason: null, before: null, spent: null };
  const { input, output } = plan.usdPerMillion;
  const prices = { input, output, cacheRead: input, cacheWrite: input };
  const spentUsd = (): number =>
    state.spent === null
      ? 0
      : usageOf(billed(state.spent, false), prices)?.estimatedUsd ?? 0;
  const trackingId = path.basename(plan.dir);
  // Lists the chat for the process that started the run (tracked.ts); never fails the step.
  const track = (ended: boolean): void => {
    const pid = state.chat?.pid ?? null;
    if (plan.tracking === null || pid === null) {
      return;
    }
    try {
      writeTrackedHermes(plan.tracking, trackingId, {
        pid,
        hermesHome,
        spentUsd: spentUsd(),
        ended,
      });
    } catch {
      // Its folder is gone: the run is ending.
    }
  };
  const readSpend = (): void => {
    const now = homeTokens(hermesHome);
    if (now !== null) {
      state.spent = tokensSince(now, state.before);
    }
  };
  const stop = (reason: IStopReason): void => {
    if (state.stopReason !== null) {
      return;
    }
    state.stopReason = reason;
    const running = state.chat;
    if (running !== null) {
      STOP_SIGNALS[reason](running);
    }
    fs.rmSync(keyFile, { force: true });
    if (running !== null) {
      setTimeout(() => running.forceKill(), FORCE_KILL_AFTER_MS).unref();
    }
    stopGateway(plan.hermes, env, home);
  };
  const handle: IHermesHandle = {
    kill: () => stop("interrupted"),
    hermesHome,
  };
  const timer = setTimeout(
    () => stop("timedout"),
    plan.timeCapMs + plan.graceMs
  );
  // What it has spent so far, read as it runs: listed for the run's parent, and once it reaches
  // the budget Hermes is stopped (one model call may still end past it).
  const meter = setInterval(() => {
    if (state.chat === null || state.stopReason !== null) {
      return;
    }
    readSpend();
    track(false);
    if (plan.budgetUsd !== null && spentUsd() >= plan.budgetUsd) {
      stop("budget");
    }
  }, plan.meterEveryMs ?? METER_EVERY_MS);
  meter.unref();
  processes.add(handle);

  let answer = emptyChat();
  const errors: string[] = [];
  try {
    fs.mkdirSync(plan.dir, { recursive: true });
    // A folder an earlier run used (no run folder: reports/agent-steps): this step's files only.
    // Its Hermes home stays: the runtime Hermes prepares there is kept for the next run.
    for (const earlier of [screenshotsDir, streamFile, sessionFile(plan)]) {
      fs.rmSync(earlier, { recursive: true, force: true });
    }
    prepareHermesHome(hermesHome);
    linkSkills(hermesHome, plan.skillsFolder, {
      [plan.skill.name]: placeSkill(plan),
    });
    linkSharedFiles(hermesHome, plan.sharedFolder);
    const settings = hermesConfig(
      {
        model: plan.model,
        toolsets: [...AGENT_STEP_TOOLSETS],
        maxTurns: plan.maxTurns,
        runBudgetSeconds: Math.ceil(plan.timeCapMs / 1000),
        browser: { kind: "attach", cdpUrl: plan.cdpUrl },
      },
      process.platform
    );
    // JSON is YAML too.
    fs.writeFileSync(
      path.join(hermesHome, "config.yaml"),
      `${JSON.stringify(settings, null, 2)}\n`
    );
    fs.mkdirSync(screenshotsDir, { recursive: true });
    const keyEnv = plan.model.keyEnv;
    if (keyEnv === null) {
      throw new Error(`the model ${plan.model.model} names no key variable`);
    }
    writeKeyFile(hermesHome, { [keyEnv]: plan.key });
    state.before = homeTokens(hermesHome);
    // Stopped while it was being prepared.
    if (state.stopReason === null) {
      const chat = runHermesChat(
        {
          hermes: plan.hermes,
          args: chatArguments({
            query: plan.query,
            provider: plan.model.provider,
            model: plan.model.model,
            baseUrl: plan.model.baseUrl,
            maxTurns: plan.maxTurns,
            toolsets: [...AGENT_STEP_TOOLSETS],
          }),
          env,
          cwd: home,
          streamFile,
          blank,
        },
        reader
      );
      state.chat = chat;
      track(false);
      answer = await chat.done;
    }
  } catch (error) {
    errors.push(blank(messageOf(error)));
  } finally {
    clearTimeout(timer);
    clearInterval(meter);
    processes.forget(handle);
    readSpend();
    track(true);
    fs.rmSync(keyFile, { force: true });
  }
  const { stopReason } = state;
  if (stopReason === null) {
    try {
      // What Hermes opened is still there until its gateway stops.
      await plan.chatEnded();
    } finally {
      // Nothing of the step stays behind: no gateway.
      stopGateway(plan.hermes, env, home);
    }
  } else {
    errors.unshift(STOPPED_ERRORS[stopReason](plan, spentUsd()));
  }
  const session = sessionSpend(plan, answer, env, home);
  // Stopped at the budget: Hermes was asked to stop, it did not fail on its own (the reason
  // above fails it).
  const ending = endingOf(
    answer,
    stopReason === "budget" ? null : stopReason,
    errors,
    { used: session.modelCalls, max: plan.maxTurns }
  );
  const exported = session.tokens ?? answer.tokens;
  // The most of what was counted: the session's export or the stream's, or what the home held.
  const priced = (counted: ITokens | null): number =>
    counted === null
      ? -1
      : usageOf(billed(counted, false), prices)?.estimatedUsd ?? 0;
  const tokens =
    priced(state.spent) > priced(exported) ? state.spent : exported;
  return {
    ending,
    errors,
    report: blank(answer.text.trim()),
    checks: checksWithVerdicts(checks, verdicts).map((verdict) => ({
      ...verdict,
      reason: verdict.reason === null ? null : blank(verdict.reason),
    })),
    screenshots: screenshotsIn(screenshotsDir).map((name) =>
      path.join(screenshotsDir, name)
    ),
    // Roles price input and output only: cache reads and writes at the input price.
    usage: tokens === null ? null : usageOf(billed(tokens, false), prices),
    streamFile,
  };
}
