import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { E2E_ROOT } from "./paths";
import {
  parseSkillSource,
  SKILL_SOURCE,
  SKILL_TEMPLATE_PATH,
  SKILLS_DIRECTORY,
} from "./skills";
import type { IAgentSkillLookup, IFoundSkill } from "./types";

// An `agent:` step runs a Hermes skill in the test's own browser. The skill is the repo's
// (hermes/skills/<name>/skill.yaml) or one the console placed for this run (E2E_STORED_SKILLS,
// listed in its stored-skills.json); a placed one wins, as a stored test wins over a repo file.

/** The list of a stored-skills folder (E2E_STORED_SKILLS): each skill's name and version. */
export const STORED_SKILLS_MANIFEST = "stored-skills.json";

const storedSkillsManifestSchema = z.array(
  z.object({
    name: z.string().min(1),
    version: z.number().int().positive().nullable(),
  })
);

/** The folder of the console's stored skills for this run (E2E_STORED_SKILLS), or null. */
export function storedSkillsFolder(): string | null {
  const folder = process.env.E2E_STORED_SKILLS?.trim() ?? "";
  return folder === "" ? null : path.resolve(E2E_ROOT, folder);
}

function storedVersion(folder: string, name: string): number | null {
  const file = path.join(folder, STORED_SKILLS_MANIFEST);
  if (!fs.existsSync(file)) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(
      `${file}: not JSON: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  const parsed = storedSkillsManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.find((entry) => entry.name === name)?.version ?? null;
}

/** A skill by name: the console's placed one first, else the repo's; null when there is none. */
export const findAgentSkill: IAgentSkillLookup = (name) => {
  // A name is one folder: never a path out of the skills' folders.
  if (
    name === "" ||
    name !== path.basename(name) ||
    name === "." ||
    name === ".."
  ) {
    return null;
  }
  const stored = storedSkillsFolder();
  if (stored !== null) {
    const source = path.join(stored, name, SKILL_SOURCE);
    if (fs.existsSync(source)) {
      return {
        name,
        origin: "store",
        version: storedVersion(stored, name),
        yaml: fs.readFileSync(source, "utf8"),
        folder: null,
      };
    }
  }
  const folder = path.join(SKILLS_DIRECTORY, name);
  const source = path.join(folder, SKILL_SOURCE);
  if (!fs.existsSync(source)) {
    return null;
  }
  const found: IFoundSkill = {
    name,
    origin: "repo",
    version: null,
    yaml: fs.readFileSync(source, "utf8"),
    folder,
  };
  return found;
};

/** Why an agent step may not run this skill (null: it may). */
export function agentSkillProblem(
  name: string,
  lookup: IAgentSkillLookup
): string | null {
  const found = lookup(name);
  if (found === null) {
    return `no skill ${name} in hermes/skills (or the console's store)`;
  }
  const read = parseSkillSource(
    name,
    found.yaml,
    fs.readFileSync(SKILL_TEMPLATE_PATH, "utf8")
  );
  const first = read.problems[0];
  if (first !== undefined || read.skill === null) {
    return `${name} is not a skill: ${first?.message ?? "it cannot be read"}`;
  }
  if (read.skill.safety === "creates_data") {
    return `${name} creates data (safety: creates_data): an agent step takes read_only or records_activity skills`;
  }
  return null;
}
