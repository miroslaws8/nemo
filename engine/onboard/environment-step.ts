import fs from "node:fs";
import path from "node:path";
import { log, note, text } from "@clack/prompts";
import { z } from "zod";
import { nameSchema } from "../config";
import { configPath } from "../paths";
import type { INewEnvironment } from "../types";
import { planEnvironmentSave } from "./save-plan";
import { envValue } from "./env-file";
import {
  answer,
  ask,
  askSecret,
  readConfig,
  readEnvText,
  writeEnvText,
} from "./prompts";

const CREDENTIALS_PATTERN = /^[A-Z][A-Z0-9_]*$/;

function urlProblem(value: string | undefined): string | undefined {
  const check = z.url().safeParse(value ?? "");
  return check.success && /^https?:\/\//.test(value ?? "")
    ? undefined
    : "an address like https://app.example.com";
}

function optionalUrlProblem(value: string | undefined): string | undefined {
  return (value ?? "").trim() === "" ? undefined : urlProblem(value);
}

async function askText(
  message: string,
  defaultValue: string,
  validate?: (value: string | undefined) => string | undefined
): Promise<string> {
  const value = answer(
    await text({ message, placeholder: defaultValue, defaultValue, validate })
  );
  return value.trim();
}

async function askName(taken: string[]): Promise<string> {
  const value = answer(
    await text({
      message: "Name of the environment (lowercase, e.g. staging)",
      validate: (input) => {
        const name = (input ?? "").trim();
        const check = nameSchema.safeParse(name);
        if (!check.success) {
          return check.error.issues[0]?.message ?? "invalid name";
        }
        return taken.includes(name) ? `"${name}" already exists` : undefined;
      },
    })
  );
  return value.trim();
}

interface IEnvironmentAnswers {
  name: string;
  settings: INewEnvironment;
  /** .env writes, by variable: the QA account's email and password. */
  secrets: Map<string, string>;
}

async function askAccount(
  credentials: string,
  secrets: Map<string, string>
): Promise<void> {
  const emailVariable = `QA_${credentials}_EMAIL`;
  const passwordVariable = `QA_${credentials}_PASSWORD`;
  const known =
    envValue(readEnvText(), emailVariable) !== null &&
    envValue(readEnvText(), passwordVariable) !== null;
  if (
    known &&
    !(await ask(
      `${emailVariable} and ${passwordVariable} are set in .env. Replace them?`,
      false
    ))
  ) {
    return;
  }
  const email = await askText(
    "The test account's email (a dedicated one)",
    "qa@example.com"
  );
  const secret = await askSecret(
    passwordVariable,
    "The test account's password",
    false
  );
  secrets.set(emailVariable, email);
  if (secret !== null) {
    secrets.set(passwordVariable, secret);
  }
}

/** Asks for one environment: its name (not one of `taken`), addresses, account and whether it is live. */
export async function askEnvironment(
  taken: string[]
): Promise<IEnvironmentAnswers> {
  const name = await askName(taken);
  const settings: INewEnvironment = {
    base_url: await askText(
      "Site address",
      "https://app.example.com",
      urlProblem
    ),
  };
  const apiUrl = await askText(
    "API address (Enter to skip)",
    "",
    optionalUrlProblem
  );
  if (apiUrl !== "") {
    settings.api_url = apiUrl;
  }
  const secrets = new Map<string, string>();
  if (await ask("Does the app sign in (a test account)?")) {
    const credentials = await askText(
      "Credentials name (QA_<NAME>_EMAIL / _PASSWORD)",
      name.toUpperCase().replace(/-/g, "_"),
      (value) =>
        CREDENTIALS_PATTERN.test((value ?? "").trim()) || (value ?? "") === ""
          ? undefined
          : "capital letters, digits and _, e.g. STAGE"
    );
    settings.credentials = credentials;
    settings.login = {
      path: await askText("Sign-in page path", "/dashboard"),
      submit: await askText("Name of the sign-in button", "Sign in"),
      done: await askText("Path the app lands on once signed in", "/dashboard"),
    };
    await askAccount(credentials, secrets);
  }
  if (await ask("Is this a live product (real users and data)?", false)) {
    settings.guarded = true;
    settings.ai = false;
  }
  return { name, settings, secrets };
}

// Plans both files first; writes .env, then the config, only when every text was computed.
function save(answers: IEnvironmentAnswers): void {
  const plan = planEnvironmentSave(
    fs.readFileSync(configPath(), "utf8"),
    readEnvText(),
    answers.name,
    answers.settings,
    answers.secrets
  );
  if (answers.secrets.size > 0) {
    writeEnvText(plan.envText);
  }
  fs.writeFileSync(configPath(), plan.configText);
}

/** Section 4: lists the environments and adds the ones the person describes. */
export async function runEnvironmentStep(): Promise<"continue"> {
  const listing = (): string =>
    Object.keys(readConfig().environments).join(", ");
  log.info(`Environments in ${path.basename(configPath())}: ${listing()}`);
  while (await ask("Add an environment for your app?", false)) {
    const answers = await askEnvironment(
      Object.keys(readConfig().environments)
    );
    try {
      save(answers);
    } catch (error) {
      log.error(error instanceof Error ? error.message : String(error));
      log.warn("Nothing was written. Answer again to retry.");
      continue;
    }
    log.success(`Added "${answers.name}" to ${path.basename(configPath())}.`);
    note(`E2E_ENV=${answers.name} npx nemo test`, "Run its tests");
  }
  return "continue";
}
