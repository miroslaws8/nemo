import fs from "node:fs";
import path from "node:path";
import { packagePath } from "../../../engine/paths";

// The scaffolds a new test starts from (scaffolds/<tier>.test.yaml, the ones `pnpm new` uses).

const SCAFFOLD = /^([a-z0-9-]+)\.test\.yaml$/;

export function listScaffolds(
  folder: string = packagePath("scaffolds")
): { tier: string; yaml: string }[] {
  return fs
    .readdirSync(folder)
    .sort()
    .flatMap((name) => {
      const tier = SCAFFOLD.exec(name)?.[1];
      return tier === undefined
        ? []
        : [{ tier, yaml: fs.readFileSync(path.join(folder, name), "utf8") }];
    });
}
