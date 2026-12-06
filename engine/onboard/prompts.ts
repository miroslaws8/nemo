import type { CANCEL_SYMBOL } from "@clack/prompts";
import fs from "node:fs";
import path from "node:path";
import {
  cancel,
  isCancel,
  log,
  password,
  confirm,
  spinner,
} from "@clack/prompts";
import { parse } from "yaml";
import { z } from "zod";
import { e2eConfigSchema } from "../config";
import { configPath, projectPath } from "../paths";
import type { ICommandResult, IE2eConfig } from "../types";
import { envValue, setEnvValue } from "./env-file";

/** The project's .env. */
export function envPath(): string {
  return projectPath(".env");
}

/** The project's .env.example. */
export function envExamplePath(): string {
  return projectPath(".env.example");
}

type Cancelled = typeof CANCEL_SYMBOL;

/** Thrown when the person presses Ctrl+C at a prompt: the wizard stops, no section half-written. */
export class OnboardCancelled extends Error {
  constructor() {
    super("cancelled");
  }
}

/** The answer of a prompt; Ctrl+C throws OnboardCancelled. */
export function answer<TValue>(value: TValue | Cancelled): TValue {
  if (!isAnswer(value)) {
    cancel(
      "Cancelled. Run pnpm onboard again any time: finished steps stay done."
    );
    throw new OnboardCancelled();
  }
  return value;
}

function isAnswer<TValue>(value: TValue | Cancelled): value is TValue {
  return !isCancel(value);
}

export async function ask(
  message: string,
  initialValue = true
): Promise<boolean> {
  return answer(await confirm({ message, initialValue }));
}

/** The .env text: the file, else .env.example's text (the file is created on the first write). */
export function readEnvText(): string {
  const source = fs.existsSync(envPath()) ? envPath() : envExamplePath();
  return fs.existsSync(source) ? fs.readFileSync(source, "utf8") : "";
}

export function writeEnvText(text: string): void {
  fs.writeFileSync(envPath(), text, { mode: 0o600 });
}

/** e2e.config.yaml, read fresh and checked by the engine's schema. */
export function readConfig(): IE2eConfig {
  const file = configPath();
  const parsed = e2eConfigSchema.safeParse(
    parse(fs.readFileSync(file, "utf8"))
  );
  if (!parsed.success) {
    throw new Error(`${path.basename(file)}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/**
 * Asks (masked) for a secret and returns it, or null when the person keeps the value .env has or
 * skips with an empty answer. Never prints the value.
 */
export async function askSecret(
  variable: string,
  label: string,
  confirmReplace = true
): Promise<string | null> {
  if (confirmReplace && envValue(readEnvText(), variable) !== null) {
    const replace = await ask(
      `${variable} is already set in .env. Replace it?`,
      false
    );
    if (!replace) {
      return null;
    }
  }
  const value = answer(
    await password({
      message: `${label} (Enter to skip)`,
      validate: (input) =>
        /[\r\n]/.test(input ?? "")
          ? "one line only: no line breaks"
          : undefined,
    })
  ).trim();
  return value === "" ? null : value;
}

/** Stores a secret in .env (in place, else appended). */
export function storeSecret(variable: string, value: string): void {
  writeEnvText(setEnvValue(readEnvText(), variable, value));
}

/** Runs a captured command under a spinner and says plainly how it ended. */
export async function withSpinner(
  message: string,
  doneMessage: string,
  work: () => Promise<ICommandResult>
): Promise<boolean> {
  const progress = spinner();
  progress.start(message);
  const result = await work();
  if (result.ok) {
    progress.stop(doneMessage);
    return true;
  }
  progress.error(`${message} failed`);
  log.error(result.tail);
  return false;
}
