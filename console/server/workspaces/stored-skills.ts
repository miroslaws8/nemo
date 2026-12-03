import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STORED_SKILLS_MANIFEST } from "../../../engine/agent-skills";
import { SKILL_SOURCE } from "../../../engine/skills";
import type {
  IPlacedSkill,
  IRunSkills,
  IStoredSkillFile,
  IStoredSkillRef,
} from "../types";

// The skills of the console's store a tests run's `agent` steps may name (docs/guide.md → Skill
// store): written into the run's folder, stored-skills/<name>/skill.yaml and stored-skills.json,
// which the run's engine reads (E2E_STORED_SKILLS) before the repo's hermes/skills. The run never
// reads the store. A retry takes the versions its parent's record names, from the store (whose
// versions never change once written), whatever the store's newest is now: never from the
// parent's folder, which branch code could write in. A version the store no longer has (its skill
// was deleted) is left out and marked unavailable in the manifest, with a note on the run, as
// stored tests are skipped: an agent step naming it fails, any other test runs as before.

export const STORED_SKILLS_DIR = "stored-skills";

// A skill is one folder: never a path out of the run's.
function checkName(name: string): void {
  if (name === "" || name !== path.basename(name) || name.startsWith(".")) {
    throw new Error(`${JSON.stringify(name)} is not a skill name`);
  }
}

function isLink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

function writeManifest(folder: string, skills: IPlacedSkill[]): void {
  fs.writeFileSync(
    path.join(folder, STORED_SKILLS_MANIFEST),
    `${JSON.stringify(
      skills.map(({ name, version, yaml }) =>
        yaml === null ? { name, version, unavailable: true } : { name, version }
      )
    )}\n`
  );
}

// Only into a folder made here: never through one a branch put there (a link elsewhere).
function newFolder(runDir: string): string {
  const folder = path.join(runDir, STORED_SKILLS_DIR);
  if (fs.existsSync(folder) || isLink(folder)) {
    throw new Error(
      `${folder} is there already: stored skills go into a new folder only`
    );
  }
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

/**
 * Writes the skills into <runDir>/stored-skills (with the manifest, where one without a file is
 * marked unavailable); the folder.
 */
export function placeStoredSkills(
  runDir: string,
  skills: IPlacedSkill[]
): string {
  for (const skill of skills) {
    checkName(skill.name);
  }
  const folder = newFolder(runDir);
  for (const skill of skills) {
    if (skill.yaml !== null) {
      fs.mkdirSync(path.join(folder, skill.name));
      fs.writeFileSync(path.join(folder, skill.name, SKILL_SOURCE), skill.yaml);
    }
  }
  writeManifest(folder, skills);
  return folder;
}

/**
 * What a tests run takes of the store's skills, placed in its folder: a retry the versions its
 * parent's record names (none when its parent took none), read from the store (`yamlOf`), never
 * the store's newest, and one the store no longer has marked unavailable; a commit whose engine
 * has no agent step none; else the store's (`resolve`).
 */
export async function placeSkillsOfRun(input: {
  runDir: string;
  parent: { skills: IStoredSkillRef[] | null } | null;
  supported: () => Promise<boolean>;
  resolve: () => Promise<IStoredSkillFile[]>;
  yamlOf: (name: string, version: number) => string | null;
}): Promise<IRunSkills> {
  const skills: IPlacedSkill[] =
    input.parent !== null
      ? (input.parent.skills ?? []).map((ref) => ({
          ...ref,
          yaml: input.yamlOf(ref.name, ref.version),
        }))
      : (await input.supported())
      ? await input.resolve()
      : [];
  if (skills.length === 0) {
    return { skills: [], skipped: null };
  }
  placeStoredSkills(input.runDir, skills);
  const gone = skills.filter((skill) => skill.yaml === null);
  return {
    skills: skills.map(({ name, version }) => ({ name, version })),
    skipped:
      gone.length === 0
        ? null
        : `these stored skills of the run it retries are no longer in the store (an agent step naming one fails): ${gone
            .map((skill) => `${skill.name} v${skill.version}`)
            .join(", ")}`,
  };
}

/** A short hash of what the skills are (names and versions), for a listing's cache; "none" for none. */
export function storedSkillsHash(skills: IStoredSkillRef[]): string {
  if (skills.length === 0) {
    return "none";
  }
  return crypto
    .createHash("sha256")
    .update(skills.map((skill) => `${skill.name}@${skill.version}`).join("\n"))
    .digest("hex")
    .slice(0, 12);
}
