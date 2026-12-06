import fs from "node:fs";
import path from "node:path";
import { buildJsonSchemaFiles } from "../json-schemas";
import { projectRoot } from "../paths";
import { runWhenMain } from "./cli-options";

// Writes the JSON Schemas for YAML autocompletion and inline errors in the editor. Re-run
// (nemo schema) after changing a step, the test file format or the config's tiers.

export async function main(): Promise<number> {
  for (const file of buildJsonSchemaFiles()) {
    fs.mkdirSync(path.dirname(file.path), { recursive: true });
    fs.writeFileSync(file.path, file.content);
    console.log(`Wrote ${path.relative(projectRoot(), file.path)}`);
  }
  return 0;
}

runWhenMain(__filename, main);
