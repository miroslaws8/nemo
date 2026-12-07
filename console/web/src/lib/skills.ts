import { SKILL_NAME_PATTERN } from "@shared/api";
import type {
  IRunSource,
  ISkillOrigin,
  ISkillSafety,
  ISkillStoreKind,
  ISkillSummary,
} from "@shared/types";
import type { IShadowedWords, ITone } from "@/types";

// How the agent test pages word an agent test (a skill underneath): what it changes, where it
// comes from.

export const SAFETY_WORDS: Record<
  ISkillSafety,
  { label: string; tone: ITone; hint: string }
> = {
  read_only: {
    label: "Read-only",
    tone: "idle",
    hint: "Changes nothing but logging in, on every environment.",
  },
  records_activity: {
    label: "Records activity",
    tone: "idle",
    hint: "Leaves the test account's own progress or attempts behind.",
  },
  creates_data: {
    label: "Creates data",
    tone: "flaky",
    hint: "Creates records, titled so that Clean up finds them.",
  },
};

/** What is wrong with a new agent test's name as typed, or null (the console checks it too). */
export function skillNameHint(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "") {
    return "Give it a name: the folder it goes in, e.g. qa-landing-mobile.";
  }
  return SKILL_NAME_PATTERN.test(trimmed)
    ? null
    : "A name is a prefix (qa-, or your team's own) and words, in lowercase letters, digits and single hyphens.";
}

// Where a console keeps the tests added in it, in words (a stored agent test's origin is
// "console"); the test store and the skill store share the kinds.
export const STORE_WORDS: Record<
  ISkillStoreKind,
  { origin: string; chip: string; place: string; heading: string }
> = {
  "working-tree": {
    origin: "Added in this working copy",
    chip: "Working copy",
    place: "this working copy",
    heading: "This working copy",
  },
  console: {
    origin: "Added in this console",
    chip: "Console",
    place: "this console",
    heading: "This console",
  },
  registry: {
    origin: "In the shared store",
    chip: "Store",
    place: "the shared store",
    heading: "Shared store",
  },
};

/**
 * Which of two agent tests of one name runs, said by the one that does not (the shadowed one):
 * the repo's runs over a stored one on its branch, the store's over the repo's.
 */
export const SHADOWED_WORDS: Record<
  ISkillOrigin,
  (store: ISkillStoreKind) => IShadowedWords
> = {
  console: () => ({
    label: "Shadowed by the repo",
    words:
      "The repo has an agent test of this name on this branch, and that one runs.",
    link: "Open the repo's",
    origin: null,
  }),
  repo: (store) => {
    const place = STORE_WORDS[store].place;
    return {
      label: `Shadowed by ${place}`,
      words: `${place.charAt(0).toUpperCase()}${place.slice(
        1
      )} has an agent test of this name, and that one runs.`,
      link: `Open ${place}'s`,
      origin: "console",
    };
  },
};

/** Where an agent test comes from, in a few words. */
export function originWords(
  skill: Pick<ISkillSummary, "origin" | "version">,
  store: ISkillStoreKind
): string {
  return skill.origin === "console"
    ? `${STORE_WORDS[store].origin} · v${skill.version ?? "?"}`
    : "From the repo";
}

/** The commit the repo's tests come from: "develop at 1a2b3c4", or the working copy. */
export function sourceWords(source: IRunSource): string {
  return source.ref === null || source.sha === null
    ? "this working copy"
    : `${source.ref} at ${source.sha.slice(0, 7)}`;
}

/** The agent test a link should open: the console's copy only when the repo's one shadows it. */
export function linkOrigin(skill: ISkillSummary): ISkillOrigin | null {
  return skill.origin === "console" && skill.shadowed ? "console" : null;
}
