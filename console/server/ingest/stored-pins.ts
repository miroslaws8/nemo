import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { HttpError } from "../http-error";
import type { IResolvedStoredTest } from "../types";

// The stored tests a CI run was given, kept per CI run key and environment
// (<state>/ci-stored-tests/<key>-<env>.json), so a re-run step gets the same versions whatever the
// store holds now. Kept 30 days.

const PINS_DIR = "ci-stored-tests";
const KEPT_MS = 30 * 24 * 3600 * 1000;
const RUN_KEY = /^(?:bitbucket|github)-\d+$/;
const ENV_NAME = /^[a-z0-9][a-z0-9_-]*$/;

const pinSchema = z.array(
  z.object({
    path: z.string(),
    version: z.number().int().positive().nullable(),
    yaml: z.string(),
  })
);

export class StoredPins {
  private readonly folder: string;

  constructor(stateDir: string) {
    this.folder = path.join(stateDir, PINS_DIR);
  }

  get(key: string, env: string): IResolvedStoredTest[] | null {
    const file = this.fileOf(key, env);
    if (!fs.existsSync(file)) {
      return null;
    }
    const parsed = pinSchema.safeParse(
      JSON.parse(fs.readFileSync(file, "utf8"))
    );
    return parsed.success ? parsed.data : null;
  }

  keep(key: string, env: string, tests: IResolvedStoredTest[]): void {
    const file = this.fileOf(key, env);
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `${JSON.stringify(tests)}\n`, { mode: 0o600 });
  }

  prune(now: number = Date.now()): void {
    if (!fs.existsSync(this.folder)) {
      return;
    }
    for (const name of fs.readdirSync(this.folder)) {
      const file = path.join(this.folder, name);
      if (now - fs.statSync(file).mtimeMs > KEPT_MS) {
        fs.rmSync(file, { force: true });
      }
    }
  }

  private fileOf(key: string, env: string): string {
    if (!RUN_KEY.test(key) || !ENV_NAME.test(env)) {
      throw new HttpError(
        400,
        `${key} is not a CI run key (bitbucket-<n>, github-<n>)`
      );
    }
    return path.join(this.folder, `${key}-${env}.json`);
  }
}
