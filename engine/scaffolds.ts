import fs from "node:fs";
import path from "node:path";
import { PACKAGE_ROOT, packagePath } from "./paths";

// The scaffolds ship with the package. A test file needs no `$schema` comment: the project's
// .vscode/settings.json (nemo init) maps tests/**/*.test.yaml to .nemo/schema.
export function scaffoldPath(tierName: string): string {
  return packagePath("scaffolds", `${tierName}.test.yaml`);
}

/** The scaffold of a tier with its suite name filled in. */
export function renderScaffold(tierName: string, suiteName: string): string {
  const source = scaffoldPath(tierName);
  if (!fs.existsSync(source)) {
    throw new Error(
      `No scaffold for tier "${tierName}" — add ${path.relative(
        PACKAGE_ROOT,
        source
      )}`
    );
  }
  return fs
    .readFileSync(source, "utf8")
    .replaceAll("__SUITE__", JSON.stringify(suiteName));
}
