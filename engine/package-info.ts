import fs from "node:fs";
import { z } from "zod";
import { packagePath } from "./paths";

const packageSchema = z.object({
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

function manifest(): z.infer<typeof packageSchema> {
  return packageSchema.parse(
    JSON.parse(fs.readFileSync(packagePath("package.json"), "utf8"))
  );
}

/** nemo-qa's version, from its package.json. */
export function packageVersion(): string {
  return manifest().version;
}

/** The @playwright/test nemo-qa depends on (an exact version): CI images must equal it. */
export function playwrightVersion(): string {
  const version = manifest().dependencies?.["@playwright/test"];
  if (version === undefined) {
    throw new Error("nemo-qa's package.json has no @playwright/test");
  }
  return version;
}
