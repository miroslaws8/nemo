import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STORED_SKILLS_MANIFEST } from "../../../engine/agent-skills";
import { SKILL_SOURCE } from "../../../engine/skills";
import { HttpError } from "../http-error";
import type { IStoredSkillFile, IStoredSkillRef } from "../types";

// The skills of the console's store a tests run's `agent` steps may name (docs/guide.md → Skill
// store): written into the run's folder, stored-skills/<name>/skill.yaml and stored-skills.json,
// which the run's engine reads (E2E_STORED_SKILLS) before the repo's hermes/skills. The run never
// reads the store. A retry takes the versions its parent's record names, from the store (whose
// versions never change once written), whatever the store's newest is now: never from the
// parent's folder, which branch code could write in.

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

function writeManifest(folder: string, skills: IStoredSkillRef[]): void {
  fs.writeFileSync(
    path.join(folder, STORED_SKILLS_MANIFEST),
    `${JSON.stringify(
      skills.map(({ name, version }) => ({ name, version }))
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

/** Writes the skills into <runDir>/stored-skills (with the manifest); the folder. */
export function placeStoredSkills(
  runDir: string,
  skills: IStoredSkillFile[]
): string {
  for (const skill of skills) {
    checkName(skill.name);
  }
  const folder = newFolder(runDir);
  for (const skill of skills) {
    fs.mkdirSync(path.join(folder, skill.name));
    fs.writeFileSync(path.join(folder, skill.name, SKILL_SOURCE), skill.yaml);
  }
  writeManifest(folder, skills);
  return folder;
}

/** A retry: the versions its parent ran (its record), as the store keeps them. */
function parentSkills(
  refs: IStoredSkillRef[],
  yamlOf: (name: string, version: number) => string | null
): IStoredSkillFile[] {
  return refs.map((ref) => {
    const yaml = yamlOf(ref.name, ref.version);
    if (yaml === null) {
      throw new HttpError(
        409,
        `The run it retries ran the stored skill ${ref.name} v${ref.version}, which the store no longer has: start a new run instead`
      );
    }
    return { name: ref.name, version: ref.version, yaml };
  });
}

/**
 * What a tests run takes of the store's skills, placed in its folder: a retry the versions its
 * parent's record names (none when its parent took none), read from the store (`yamlOf`), never
 * the store's newest; a commit whose engine has no agent step none; else the store's (`resolve`).
 * The list of what it took, for its record.
 */
export async function placeSkillsOfRun(input: {
  runDir: string;
  parent: { skills: IStoredSkillRef[] | null } | null;
  supported: () => Promise<boolean>;
  resolve: () => Promise<IStoredSkillFile[]>;
  yamlOf: (name: string, version: number) => string | null;
}): Promise<IStoredSkillRef[]> {
  const skills =
    input.parent !== null
      ? parentSkills(input.parent.skills ?? [], input.yamlOf)
      : (await input.supported())
      ? await input.resolve()
      : [];
  if (skills.length === 0) {
    return [];
  }
  placeStoredSkills(input.runDir, skills);
  return skills.map(({ name, version }) => ({ name, version }));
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
