import { SKILL_SOURCE, withSchemaHeader } from "../../../engine/skills";
import type { IStoreFiles } from "../types";

// What each versioned store keeps: skills (one level, skill.yaml with its schema header) and tests
// (a path under tests/, test.yaml as written).

function endsWithNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function withoutBom(text: string): string {
  return text.replace(/^﻿/, "");
}

export const SKILL_FILES: IStoreFiles = {
  fileName: SKILL_SOURCE,
  registryFolder: "skills/",
  mirrorDir: "skills-registry",
  nested: false,
  asStored: (yaml) => endsWithNewline(withSchemaHeader(withoutBom(yaml))),
};

export const TEST_FILES: IStoreFiles = {
  fileName: "test.yaml",
  registryFolder: "tests/",
  mirrorDir: "tests-registry",
  nested: true,
  asStored: (yaml) => endsWithNewline(withoutBom(yaml)),
};
