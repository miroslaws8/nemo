import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IRecord } from "./text.mts";

// A Hermes home (HERMES_HOME) set up for one run of a skill: the repo's skills and the files they
// share linked in, its config.yaml, the model key in its .env, and the environment Hermes gets.

// What every skill uses beside its SKILL.md, from hermes/: the shared contract and the helper
// that marks the page for screenshots.
export const SHARED_FILES = ["qa-shared.md", "qa-mark.js"] as const;

// What Hermes gets of the parent's environment (never the QA account or the console's own).
export const HERMES_VARIABLES: readonly string[] = [
  "PATH",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TMPDIR",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
];

const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/;

/** The model Hermes speaks to; a custom provider adds its address and the variable of its key. */
export interface IHermesModel {
  provider: string;
  model: string;
  baseUrl: string | null;
  keyEnv: string | null;
  // false: Hermes asks for whole answers (a provider that streams none).
  streaming: boolean;
}

/** Hermes starts a Chromium of its own, or attaches to a running one over CDP. */
export type IHermesBrowser =
  | { kind: "launch"; executablePath: string; windowSize: string }
  | { kind: "attach"; cdpUrl: string };

export interface IHermesSettings {
  model: IHermesModel;
  toolsets: string[];
  maxTurns: number;
  runBudgetSeconds: number;
  browser: IHermesBrowser;
}

// Only the keys a model sets: Hermes's defaults stand for the rest.
function modelConfig(model: IHermesModel): IRecord {
  return {
    provider: model.provider,
    default: model.model,
    ...(model.baseUrl === null ? {} : { base_url: model.baseUrl }),
    ...(model.keyEnv === null ? {} : { key_env: model.keyEnv }),
    ...(model.streaming ? {} : { streaming: false }),
  };
}

function launchConfig(
  browser: Extract<IHermesBrowser, { kind: "launch" }>,
  platform: NodeJS.Platform
): IRecord {
  return {
    executable_path: browser.executablePath,
    // Linux (the server console's container): no sandbox to start Chromium in as a runner, and
    // Hermes adds --no-sandbox only where it sees Docker, never to an executable_path. The
    // tests' Chromium (Playwright) runs without one too.
    chromium_args: [
      `--window-size=${browser.windowSize}`,
      ...(platform === "linux" ? ["--no-sandbox"] : []),
    ],
  };
}

// Hermes takes a CDP browser for a remote one and refuses private addresses there: the app under
// test may well be one.
function attachConfig(
  browser: Extract<IHermesBrowser, { kind: "attach" }>
): IRecord {
  return { cdp_url: browser.cdpUrl, allow_private_urls: true };
}

function browserConfig(
  browser: IHermesBrowser,
  platform: NodeJS.Platform
): IRecord {
  return browser.kind === "launch"
    ? launchConfig(browser, platform)
    : attachConfig(browser);
}

/** What the Hermes home's config.yaml holds (JSON is YAML too). */
export function hermesConfig(
  settings: IHermesSettings,
  platform: NodeJS.Platform
): IRecord {
  return {
    model: modelConfig(settings.model),
    toolsets: settings.toolsets,
    agent: {
      max_turns: settings.maxTurns,
      run_budget_seconds: settings.runBudgetSeconds,
    },
    browser: browserConfig(settings.browser, platform),
    // Nothing waits for a person: what would need an approval is refused.
    approvals: {
      mode: "manual",
      single_query_mode: "deny",
      unattended_mode: "deny",
    },
  };
}

/** The Hermes home is this runner's alone: its gateway refuses one anybody else may write. */
export function prepareHermesHome(hermesHome: string): void {
  fs.mkdirSync(hermesHome, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(hermesHome, 0o700);
  } catch {
    throw new Error(
      `${hermesHome} is not this runner's (${
        os.userInfo().username
      }): remove it and start the check again`
    );
  }
}

/**
 * The project's skills (its hermes/skills, `skillsFolder`; none when it has no such folder)
 * replace the last run's links (Hermes's own skills are folders); `own` (skill name → folder) puts
 * a folder in place of the project's skill of that name.
 */
export function linkSkills(
  hermesHome: string,
  skillsFolder: string,
  own: Record<string, string>
): void {
  const skillsDir = path.join(hermesHome, "skills");
  fs.mkdirSync(skillsDir, { recursive: true });
  for (const name of fs.readdirSync(skillsDir)) {
    const entry = path.join(skillsDir, name);
    if (fs.lstatSync(entry).isSymbolicLink()) {
      fs.unlinkSync(entry);
    }
  }
  const names = fs.existsSync(skillsFolder) ? fs.readdirSync(skillsFolder) : [];
  for (const name of names) {
    if (fs.statSync(path.join(skillsFolder, name)).isDirectory()) {
      fs.symlinkSync(path.join(skillsFolder, name), path.join(skillsDir, name));
    }
  }
  for (const [name, folder] of Object.entries(own)) {
    const link = path.join(skillsDir, name);
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
      fs.unlinkSync(link);
    }
    fs.symlinkSync(folder, link);
  }
}

/** SHARED_FILES of nemo-qa's hermes/ folder (`sharedFolder`), linked into the Hermes home. */
export function linkSharedFiles(
  hermesHome: string,
  sharedFolder: string
): void {
  for (const name of SHARED_FILES) {
    const link = path.join(hermesHome, name);
    // The last run's link may point into a snapshot gone by now: the link itself goes.
    if (fs.lstatSync(link, { throwIfNoEntry: false }) !== undefined) {
      fs.unlinkSync(link);
    }
    // An older commit may not have it yet.
    const source = path.join(sharedFolder, name);
    if (fs.existsSync(source)) {
      fs.symlinkSync(source, link);
    }
  }
}

/** <home>/.env (0600), where Hermes reads its key; the caller removes it when the run ends. */
export function writeKeyFile(
  hermesHome: string,
  variables: Record<string, string>
): string {
  const lines = Object.entries(variables).map(([name, value]) => {
    if (!VARIABLE_NAME.test(name) || /[\r\n]/.test(value)) {
      throw new Error(`${name} cannot go into Hermes's .env`);
    }
    return `${name}=${value}\n`;
  });
  const keyFile = path.join(hermesHome, ".env");
  fs.writeFileSync(keyFile, lines.join(""), { mode: 0o600 });
  fs.chmodSync(keyFile, 0o600);
  return keyFile;
}

/** Hermes's environment: HERMES_VARIABLES of the parent's only, plus `extra`. */
export function hermesEnvironment(
  parent: NodeJS.ProcessEnv,
  extra: Record<string, string>
): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(
      HERMES_VARIABLES.flatMap((key) => {
        const value = parent[key];
        return value === undefined ? [] : [[key, value]];
      })
    ),
    ...extra,
  };
}
