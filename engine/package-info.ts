import fs from "node:fs";
import { z } from "zod";
import { packagePath } from "./paths";

const packageSchema = z.object({ version: z.string() });

/** nemo-qa's version, from its package.json. */
export function packageVersion(): string {
  return packageSchema.parse(
    JSON.parse(fs.readFileSync(packagePath("package.json"), "utf8"))
  ).version;
}
