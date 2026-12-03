import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { ISkillPromotion, ISkillVersion } from "../../shared/types";

// What every versioned store (skills, tests) writes and reads the same way: meta.json, a short
// hash, whole-file writes.

/** meta.json: a skill's versions, and the one promoted to prod. */
export function metaText(
  versions: ISkillVersion[],
  prod: ISkillPromotion | null
): string {
  return `${JSON.stringify({ versions, prod }, null, 2)}\n`;
}

export function hashOf(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** Writes a file whole or not at all: a temporary file beside it, then a rename. */
export function writeWhole(file: string, content: string, mode: number): void {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, content, { mode });
  fs.renameSync(temporary, file);
}

export function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

// Whether git keeps anything in a folder (it cannot tell without git: then it does, to be safe).
export function isInGit(folder: string): boolean {
  try {
    return (
      execFileSync("git", ["ls-files", "--", folder], {
        cwd: path.dirname(folder),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() !== ""
    );
  } catch {
    return true;
  }
}

const promotionSchema = z.object({
  version: z.number().int().positive(),
  by: z.string().nullable(),
  at: z.string(),
});

export const metaSchema = z.object({
  versions: z
    .array(
      z.object({
        version: z.number().int().positive(),
        by: z.string().nullable(),
        at: z.string(),
        hash: z.string(),
      })
    )
    .min(1),
  prod: promotionSchema.nullable().default(null),
});
