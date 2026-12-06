import fs from "node:fs";
import path from "node:path";
import { projectRoot } from "../paths";
import { buildSkillFiles } from "../skills";
import { runWhenMain } from "./cli-options";

// Writes each Hermes skill's SKILL.md from its skill.yaml and hermes/skill-template.md. Run it
// (nemo skills) after changing either; nemo validate fails while a SKILL.md is out of date.

export async function main(): Promise<number> {
  const { files, problems } = buildSkillFiles();
  let written = 0;
  for (const file of files) {
    const current = fs.existsSync(file.path)
      ? fs.readFileSync(file.path, "utf8")
      : null;
    if (current !== file.content) {
      fs.writeFileSync(file.path, file.content);
      written += 1;
      console.log(`Wrote ${path.relative(projectRoot(), file.path)}`);
    }
  }
  for (const problem of problems) {
    console.error(`✗ ${problem}`);
  }
  if (problems.length > 0) {
    return 1;
  }
  if (written === 0) {
    console.log(`The ${files.length} skills are up to date`);
  }
  return 0;
}

runWhenMain(__filename, main);
