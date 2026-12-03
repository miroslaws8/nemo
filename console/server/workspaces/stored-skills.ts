import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { STORED_SKILLS_MANIFEST } from "../../../engine/agent-skills";
import { SKILL_SOURCE } from "../../../engine/skills";
import type { IStoredSkillFile, IStoredSkillRef } from "../types";

// The skills of the console's store a tests run's `agent` steps may name (docs/guide.md → Skill
// store): written into the run's folder, stored-skills/<name>/skill.yaml and stored-skills.json,
// which the run's engine reads (E2E_STORED_SKILLS) before the repo's hermes/skills. The run never
// reads the store. A retry takes its parent's files, so it runs the versions its parent ran
// whatever the store holds now.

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

const manifestSchema = z.array(
  z.object({ name: z.string(), version: z.number().int().positive() })
);

// A folder of the parent's, itself (never a link a branch put in its place).
function realFolder(folder: string): void {
  const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isDirectory()) {
    throw new Error(`${folder} is not a folder`);
  }
}

// A file of the parent's folder, read without following a link: the console reads it, and branch
// code (which wrote in that folder) must not point it at a file of the console's.
function readOwnFile(file: string): string {
  let descriptor: number;
  try {
    descriptor = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
    );
  } catch (error) {
    throw new Error(
      `${file} is not a file: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  try {
    if (!fs.fstatSync(descriptor).isFile()) {
      throw new Error(`${file} is not a file`);
    }
    return fs.readFileSync(descriptor, "utf8");
  } finally {
    fs.closeSync(descriptor);
  }
}

/** A retry: the skills its parent ran, copied from the parent's folder into its own; their list. */
export function copyParentSkills(
  parentDir: string,
  runDir: string
): IStoredSkillRef[] {
  const from = path.join(parentDir, STORED_SKILLS_DIR);
  realFolder(from);
  const manifestFile = path.join(from, STORED_SKILLS_MANIFEST);
  let raw: unknown;
  try {
    raw = JSON.parse(readOwnFile(manifestFile));
  } catch (error) {
    throw new Error(
      `${manifestFile}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${manifestFile}: ${z.prettifyError(parsed.error)}`);
  }
  const skills = parsed.data.map((entry): IStoredSkillFile => {
    checkName(entry.name);
    realFolder(path.join(from, entry.name));
    return {
      name: entry.name,
      version: entry.version,
      yaml: readOwnFile(path.join(from, entry.name, SKILL_SOURCE)),
    };
  });
  placeStoredSkills(runDir, skills);
  return skills.map(({ name, version }) => ({ name, version }));
}

/**
 * What a tests run takes of the store's skills, placed in its folder: a retry its parent's (none
 * when its parent took none), never the store's; a commit whose engine has no agent step none;
 * else the store's (`resolve`). The list of what it took, for its record.
 */
export async function placeSkillsOfRun(input: {
  runDir: string;
  parent: { dir: string; skills: IStoredSkillRef[] | null } | null;
  supported: () => Promise<boolean>;
  resolve: () => Promise<IStoredSkillFile[]>;
}): Promise<IStoredSkillRef[]> {
  if (input.parent !== null) {
    return (input.parent.skills ?? []).length === 0
      ? []
      : copyParentSkills(input.parent.dir, input.runDir);
  }
  if (!(await input.supported())) {
    return [];
  }
  const skills = await input.resolve();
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
