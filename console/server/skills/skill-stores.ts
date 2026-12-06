import fs from "node:fs";
import path from "node:path";
import {
  SKILL_FILE,
  SKILL_SOURCE,
  skillsDirectory,
  withSchemaHeader,
} from "../../../engine/skills";
import type { ISkillChannel } from "../../../engine/types";
import type {
  ISkillPromotion,
  ISkillStoreKind,
  ISkillVersion,
} from "../../shared/types";
import { HttpError } from "../http-error";
import { SKILL_FILES } from "../stores/files";
import { VersionedFolder } from "../stores/versioned-folder";
import {
  hashOf,
  isInGit,
  metaSchema,
  metaText,
  readText,
  writeWhole,
} from "../stores/meta";

export {
  hashOf,
  metaSchema,
  metaText,
  readText,
  writeWhole,
} from "../stores/meta";

// Where a skill added in the console goes, by the console's mode: a local console writes it into
// the working tree (hermes/skills/<name>/, which the developer commits); a server console keeps it
// in a store of its own on the data volume, not in git (<data dir>/skills/<name>/: meta.json and
// one folder per version, v<n>/skill.yaml, never changed once written) — or, given a bucket
// (QA_CONSOLE_SKILLS_*), in that bucket, the same folders mirrored on the data volume
// (skill-registry.ts), which a local console given the bucket reads too. A server console builds
// a stored skill's SKILL.md when it needs it, from the template of its own image. A stored skill
// has versions; prod runs the one an operator promoted (meta.json's prod), the other environments
// the newest (an environment's skill_channel).

/** A skill a store holds: its current skill.yaml, and the console's versions of it. */
export interface IStoredSkill {
  name: string;
  yaml: string;
  // What a new version says it replaces.
  hash: string;
  // The console's version (null: the working tree's, whose history is git's).
  version: number | null;
  versions: ISkillVersion[];
  // The version prod runs; null: none promoted yet (or the working tree's).
  prod: ISkillPromotion | null;
}

export interface ISkillStore {
  readonly kind: ISkillStoreKind;
  // Why this console may not add skills or give them versions here; null: it may.
  readonly readOnly: string | null;
  // Whether its skill wins over the repo's of the same name (else the repo's runs).
  readonly wins: boolean;
  /** The skills it holds apart from the run's commit: the console's (the working tree's are the repo's). */
  list(): IStoredSkill[];
  /** The skill a new version would replace, or null when it holds none of that name. */
  current(name: string): IStoredSkill | null;
  /** One version's skill.yaml (the console's), or null. */
  yamlOf(name: string, version: number): string | null;
  /** Adds a skill (409 when it has one of that name already). */
  add(
    name: string,
    yaml: string,
    skillMd: string,
    by: string | null
  ): Promise<void>;
  /** Gives a skill a new version (409 when it changed since `basedOn`). */
  replace(
    name: string,
    yaml: string,
    skillMd: string,
    basedOn: string,
    by: string | null
  ): Promise<void>;
  /** Makes one of a skill's versions the one prod runs. */
  promote(name: string, version: number, by: string | null): Promise<void>;
  /** Whether this console may delete the skill: one it keeps (a working tree's: not in git). */
  removable(name: string): boolean;
  /** Deletes a skill, every version of it. */
  remove(name: string): Promise<void>;
}

// The version of a stored skill each skill_channel runs: the newest, or the one promoted to prod.
const CHANNEL_VERSIONS: Record<
  ISkillChannel,
  (skill: Pick<IStoredSkill, "versions" | "prod">) => number | null
> = {
  latest: (skill) => skill.versions.at(-1)?.version ?? null,
  prod: (skill) => skill.prod?.version ?? null,
};

/** The version of a stored skill an environment's skill_channel runs; null: none on it. */
export function versionOn(
  channel: ISkillChannel,
  skill: Pick<IStoredSkill, "versions" | "prod">
): number | null {
  return CHANNEL_VERSIONS[channel](skill);
}

/** The file as it is kept: one header line for the editor, no BOM, a final newline. */
export function asStored(yaml: string): string {
  const text = withSchemaHeader(yaml.replace(/^﻿/, ""));
  return text.endsWith("\n") ? text : `${text}\n`;
}

export function changedSince(name: string): HttpError {
  return new HttpError(
    409,
    `${name} has changed since you opened it: open it again and check your file against the new one`
  );
}

/** A local console: the skills are the working tree's, and an added one is a folder there. */
export class WorkingTreeSkills implements ISkillStore {
  readonly kind = "working-tree";
  readonly readOnly = null;
  readonly wins = false;

  list(): IStoredSkill[] {
    return [];
  }

  current(name: string): IStoredSkill | null {
    const yaml = readText(path.join(skillsDirectory(), name, SKILL_SOURCE));
    return yaml === null
      ? null
      : {
          name,
          yaml,
          hash: hashOf(yaml),
          version: null,
          versions: [],
          prod: null,
        };
  }

  yamlOf(): string | null {
    return null;
  }

  async add(name: string, yaml: string, skillMd: string): Promise<void> {
    const folder = path.join(skillsDirectory(), name);
    if (fs.existsSync(folder)) {
      throw new HttpError(
        409,
        `hermes/skills/${name} exists already: open it to replace it`
      );
    }
    fs.mkdirSync(folder, { recursive: true });
    this.write(folder, yaml, skillMd);
  }

  async replace(
    name: string,
    yaml: string,
    skillMd: string,
    basedOn: string
  ): Promise<void> {
    const now = this.current(name);
    if (now === null) {
      throw new HttpError(404, `hermes/skills/${name} has no skill.yaml`);
    }
    if (now.hash !== basedOn) {
      throw changedSince(name);
    }
    this.write(path.join(skillsDirectory(), name), yaml, skillMd);
  }

  async promote(name: string): Promise<void> {
    throw new HttpError(
      409,
      `${name} is the repo's: its branch decides where it runs (develop on staging, main on prod)`
    );
  }

  // A folder git does not keep (one added here and not committed): git keeps the rest, and
  // takes them out with a commit.
  removable(name: string): boolean {
    return (
      fs.existsSync(path.join(skillsDirectory(), name, SKILL_SOURCE)) &&
      !isInGit(path.join(skillsDirectory(), name))
    );
  }

  async remove(name: string): Promise<void> {
    if (!this.removable(name)) {
      throw new HttpError(
        409,
        `hermes/skills/${name} is in git (or not here): delete it with a commit`
      );
    }
    fs.rmSync(path.join(skillsDirectory(), name), { recursive: true });
  }

  private write(folder: string, yaml: string, skillMd: string): void {
    writeWhole(path.join(folder, SKILL_SOURCE), asStored(yaml), 0o644);
    writeWhole(path.join(folder, SKILL_FILE), skillMd, 0o644);
  }
}

/** A version promoted to prod: the one asked for, which the skill must have. */
export function promotion(
  skill: IStoredSkill,
  version: number,
  by: string | null
): ISkillPromotion {
  if (!skill.versions.some((known) => known.version === version)) {
    throw new HttpError(404, `${skill.name} has no version ${version}`);
  }
  return { version, by, at: new Date().toISOString() };
}

/** A server console: its own store on the data volume (or a bucket's mirror), the console's only. */
export class ConsoleSkills implements ISkillStore {
  readonly kind = "console";
  readonly readOnly = null;
  readonly wins = false;
  private readonly folder: VersionedFolder;

  constructor(root: string) {
    this.folder = new VersionedFolder(root, SKILL_FILES);
  }

  list(): IStoredSkill[] {
    return this.folder.names().flatMap((name) => {
      const skill = this.current(name);
      return skill === null ? [] : [skill];
    });
  }

  current(name: string): IStoredSkill | null {
    return this.folder.entry(name);
  }

  yamlOf(name: string, version: number): string | null {
    return this.folder.yamlOf(name, version);
  }

  async add(
    name: string,
    yaml: string,
    _skillMd: string,
    by: string | null
  ): Promise<void> {
    if (this.folder.has(name)) {
      throw new HttpError(
        409,
        `${name} is in this console already: open it to replace it`
      );
    }
    await this.folder.writeVersion(name, [], null, yaml, by);
  }

  async replace(
    name: string,
    yaml: string,
    _skillMd: string,
    basedOn: string,
    by: string | null
  ): Promise<void> {
    const now = this.current(name);
    if (now === null) {
      throw new HttpError(404, `${name} is not a skill of this console`);
    }
    if (now.hash !== basedOn) {
      throw changedSince(name);
    }
    await this.folder.writeVersion(name, now.versions, now.prod, yaml, by);
  }

  async promote(
    name: string,
    version: number,
    by: string | null
  ): Promise<void> {
    const now = this.current(name);
    if (now === null) {
      throw new HttpError(404, `${name} is not a skill of this console`);
    }
    await this.folder.writeMeta(
      name,
      now.versions,
      promotion(now, version, by)
    );
  }

  removable(name: string): boolean {
    return this.current(name) !== null;
  }

  async remove(name: string): Promise<void> {
    if (!this.removable(name)) {
      throw new HttpError(404, `${name} is not a skill of this console`);
    }
    await this.folder.remove(name);
  }
}
