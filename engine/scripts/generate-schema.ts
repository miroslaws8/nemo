import fs from "node:fs";
import path from "node:path";
import { buildJsonSchemaFiles, SCHEMA_FOLDER } from "../json-schemas";
import { projectRoot } from "../paths";
import { optionValue, runWhenMain } from "./cli-options";

// Writes the JSON Schemas for YAML autocompletion and inline errors in the editor into
// .nemo/schema (`nemo test` and `nemo validate` also do when they are stale). `--out <folder>`
// writes them elsewhere: nemo's own repository keeps a copy in schema/ for the console's web app.

export async function main(argv: string[]): Promise<number> {
  const out = optionValue(argv, "--out");
  if (out === "") {
    console.error("Usage: nemo schema [--out <folder>]");
    return 2;
  }
  const folder =
    out === null
      ? path.join(projectRoot(), SCHEMA_FOLDER)
      : path.resolve(process.cwd(), out);
  for (const file of buildJsonSchemaFiles(folder)) {
    fs.mkdirSync(path.dirname(file.path), { recursive: true });
    fs.writeFileSync(file.path, file.content);
    console.log(`Wrote ${path.relative(process.cwd(), file.path)}`);
  }
  return 0;
}

runWhenMain(__filename, main);
