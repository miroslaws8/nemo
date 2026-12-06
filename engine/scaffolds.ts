import fs from "node:fs";
import path from "node:path";
import { PACKAGE_ROOT, packagePath, projectPath } from "./paths";

// The scaffolds ship with the package; the schema they point at is the project's.
export function scaffoldPath(tierName: string): string {
  return packagePath("scaffolds", `${tierName}.test.yaml`);
}

/** The scaffold of a tier with its placeholders filled in, for a test file at `targetPath`. */
export function renderScaffold(
  tierName: string,
  suiteName: string,
  targetPath: string
): string {
  const source = scaffoldPath(tierName);
  if (!fs.existsSync(source)) {
    throw new Error(
      `No scaffold for tier "${tierName}" — add ${path.relative(
        PACKAGE_ROOT,
        source
      )}`
    );
  }

  const schemaPath = path
    .relative(
      path.dirname(targetPath),
      projectPath("schema", "test-file.schema.json")
    )
    .split(path.sep)
    .join("/");
  return fs
    .readFileSync(source, "utf8")
    .replaceAll("__SCHEMA_PATH__", schemaPath)
    .replaceAll("__SUITE__", JSON.stringify(suiteName));
}
