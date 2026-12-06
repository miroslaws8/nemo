import fs from "node:fs";
import { chromium } from "@playwright/test";
import { log, note, select } from "@clack/prompts";
import {
  ONBOARD_SECTION_IDS,
  type IOnboardSection,
  type IOnboardSectionId,
} from "../types";
import { packagePath } from "../paths";
import { missingAiKeys } from "./ai-keys";
import { commandVersion, runCaptured, runInherited } from "./commands";
import { runEnvironmentStep } from "./environment-step";
import {
  answer,
  ask,
  askSecret,
  envExamplePath,
  envPath,
  readConfig,
  readEnvText,
  storeSecret,
  withSpinner,
} from "./prompts";
import { toolProblem } from "./tools";

const REQUIRED_NODE_MAJOR = 24;
const REQUIRED_PNPM_MAJOR = 10;
const HERMES_URL = "https://github.com/NousResearch/hermes-agent";

// The agent-check model providers, by the console setting holding the key.
const CONSOLE_KEY_PROVIDERS = [
  { value: "QA_CONSOLE_OPENAI_API_KEY", label: "OpenAI" },
  { value: "QA_CONSOLE_ANTHROPIC_API_KEY", label: "Anthropic" },
] as const;

async function toolsSection(): Promise<"continue" | "stop"> {
  const problems = [
    toolProblem(
      "Node",
      process.version,
      REQUIRED_NODE_MAJOR,
      "Install it from https://nodejs.org (or with nvm / fnm), then run pnpm onboard again."
    ),
    toolProblem(
      "pnpm",
      commandVersion("pnpm", ["--version"]),
      REQUIRED_PNPM_MAJOR,
      "Run: npm install -g pnpm@latest-10"
    ),
  ].filter((problem): problem is string => problem !== null);
  if (problems.length > 0) {
    log.error(problems.join("\n"));
    return "stop";
  }
  log.success(
    `Node ${process.version} and pnpm ${commandVersion("pnpm", ["--version"])}`
  );
  return "continue";
}

async function browserSection(): Promise<"continue"> {
  if (fs.existsSync(chromium.executablePath())) {
    log.success("Playwright's Chromium is installed.");
    return "continue";
  }
  if (
    await ask(
      "Chromium (the browser the tests use) is missing. Install it now?"
    )
  ) {
    await withSpinner("Installing Chromium", "Chromium installed", () =>
      runCaptured("pnpm", ["exec", "playwright", "install", "chromium"])
    );
  }
  return "continue";
}

async function envFileSection(): Promise<"continue"> {
  if (fs.existsSync(envPath())) {
    log.success(".env exists (kept as it is).");
  } else if (fs.existsSync(envExamplePath())) {
    fs.copyFileSync(envExamplePath(), envPath(), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(envPath(), 0o600);
    log.success(
      "Created .env from .env.example (git-ignored: credentials go here)."
    );
  }
  return "continue";
}

async function aiKeysSection(): Promise<"continue"> {
  const missing = missingAiKeys(readConfig(), readEnvText());
  if (missing.length === 0) {
    log.success("Every AI key of ai.models is set (or none is needed).");
    return "continue";
  }
  log.info(
    "AI keys are optional: without one, ai_check steps are marked for review."
  );
  for (const { variable, roles } of missing) {
    const value = await askSecret(
      variable,
      `${variable} (models: ${roles.join(", ")})`
    );
    if (value !== null) {
      storeSecret(variable, value);
      log.success(`${variable} saved to .env.`);
    }
  }
  return "continue";
}

async function consoleSection(): Promise<"continue"> {
  if (
    await ask(
      "Set up the QA console (installs its packages, builds its web app)?"
    )
  ) {
    await withSpinner(
      "Setting up the console (a minute or two)",
      "Console ready: pnpm console",
      () => runCaptured("pnpm", ["console:setup"])
    );
  }
  if (await ask("Add a model key for agent checks (optional)?", false)) {
    const variable = answer(
      await select({
        message: "Which provider?",
        options: CONSOLE_KEY_PROVIDERS.map(({ value, label }) => ({
          value,
          label,
        })),
      })
    );
    const value = await askSecret(variable, `${variable}`);
    if (value !== null) {
      storeSecret(variable, value);
      log.success(`${variable} saved to .env.`);
    }
  }
  return "continue";
}

async function hermesSection(): Promise<"continue"> {
  if (commandVersion("hermes", ["--version"]) === null) {
    note(
      `Agent checks need Hermes Agent: ${HERMES_URL}\nInstall it by its own instructions, then run pnpm onboard again to link the skills.`,
      "Hermes is not installed (optional)"
    );
    return "continue";
  }
  if (await ask("Hermes found. Link this project's skills into ~/.hermes?")) {
    await withSpinner(
      "Linking the skills",
      "Skills linked into ~/.hermes",
      () => runCaptured("bash", [packagePath("hermes", "install.sh")])
    );
  }
  return "continue";
}

async function finishSection(): Promise<"continue"> {
  const valid = await withSpinner(
    "Checking the setup (pnpm validate)",
    "pnpm validate passed",
    () => runCaptured("pnpm", ["validate"])
  );
  if (
    valid &&
    (await ask(
      "Run the demo now (pnpm demo, a few smoke tests on a public site)?"
    ))
  ) {
    const passed = await runInherited("pnpm", ["demo"]);
    log[passed ? "success" : "error"](
      passed ? "The demo passed." : "The demo failed: see its output above."
    );
  }
  note(
    "pnpm console                  open the QA console\npnpm onboard env              add another environment\ndocs/getting-started.md       the guide",
    "Next steps"
  );
  return "continue";
}

/** The sections of `pnpm onboard`, by id (ONBOARD_SECTION_IDS gives the order). */
export const SECTIONS: Record<IOnboardSectionId, IOnboardSection> = {
  tools: { title: "Tools", run: toolsSection },
  browser: { title: "Browser", run: browserSection },
  "env-file": { title: "Credentials file", run: envFileSection },
  environments: { title: "Environments", run: runEnvironmentStep },
  "ai-keys": { title: "AI keys", run: aiKeysSection },
  console: { title: "QA console", run: consoleSection },
  hermes: { title: "Hermes agent", run: hermesSection },
  finish: { title: "Finish", run: finishSection },
};

/** Runs the sections in order (all of them, or only the given ones); stops where one says so. */
export async function runSections(
  ids: readonly IOnboardSectionId[] = ONBOARD_SECTION_IDS
): Promise<boolean> {
  for (const id of ids) {
    const section = SECTIONS[id];
    log.step(section.title);
    if ((await section.run()) === "stop") {
      return false;
    }
  }
  return true;
}
