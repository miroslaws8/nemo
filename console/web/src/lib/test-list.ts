import type { ISkillList, ITestList } from "@shared/types";
import type { ITestListGroup, ITestListRow, ITestKind } from "@/types";

// The Tests page's one list: an environment's YAML tests (the branch's files and the test store's)
// and its agent tests (the branch's and the skill store's), grouped by where they come from (the
// console's stores first, then the repo), YAML before agent in each. Both kinds of row share one
// grid (TEST_ROW_COLUMNS): dot · name (with the AI badge) · its id (from `lg`) · description
// (from `md`) · markers · last check. Every column template is a whole class name, so Tailwind
// finds it.

export const TEST_ROW_COLUMNS =
  "grid-cols-[6px_minmax(0,1fr)_minmax(0,auto)_auto] sm:grid-cols-[6px_minmax(8rem,1fr)_minmax(0,12rem)_9rem] md:grid-cols-[6px_minmax(8rem,2fr)_minmax(0,3fr)_minmax(0,10rem)_9rem] lg:grid-cols-[6px_minmax(8rem,2fr)_10rem_minmax(0,3fr)_minmax(0,10rem)_9rem] xl:grid-cols-[6px_minmax(8rem,2fr)_10rem_minmax(0,3fr)_minmax(0,12rem)_9rem]";

/** The AI badge's words: on an agent test (a skill), and on a YAML test with an `agent` step. */
export const AI_BADGE: Record<ITestKind, { label: string; title: string }> = {
  yaml: {
    label: "AI",
    title: "An AI agent looks at the page in this test (an agent step)",
  },
  agent: {
    label: "AI",
    title: "An agent test (skill): an AI agent follows it in the browser",
  },
};

function yamlRows(list: ITestList, stored: boolean): ITestListRow[] {
  const shadowed = new Set(list.shadowed);
  const agent = new Set(list.agent);
  return stored
    ? list.stored.map((test) => ({
        kind: "yaml",
        key: `yaml:store:${test.path}`,
        path: test.path,
        stored: test,
        shadowed: false,
        replaces: shadowed.has(test.path),
        agent: agent.has(test.path),
      }))
    : list.repo.map((file) => ({
        kind: "yaml",
        key: `yaml:repo:${file}`,
        path: file,
        stored: null,
        shadowed: shadowed.has(file),
        replaces: false,
        agent: agent.has(file),
      }));
}

function agentRows(list: ISkillList, stored: boolean): ITestListRow[] {
  // The ones the console runs first; those it cannot run (scripts, a fixture) after them.
  return list.skills
    .filter((skill) => (skill.origin === "console") === stored)
    .sort(
      (left, right) =>
        Number(left.unavailable !== null) - Number(right.unavailable !== null)
    )
    .map((skill) => ({
      kind: "agent",
      key: `agent:${skill.origin}:${skill.name}`,
      skill,
    }));
}

/** The groups the page shows (a group with no row is left out), of one kind or both (null). */
export function testListGroups(
  yaml: ITestList | null,
  agent: ISkillList | null,
  kind: ITestKind | null,
  repoDetail: string | null
): ITestListGroup[] {
  const yamlShown = kind === "agent" ? null : yaml;
  const agentShown = kind === "yaml" ? null : agent;
  const rowsOf = (stored: boolean): ITestListRow[] => [
    ...(yamlShown === null ? [] : yamlRows(yamlShown, stored)),
    ...(agentShown === null ? [] : agentRows(agentShown, stored)),
  ];
  const groups: ITestListGroup[] = [
    {
      key: "store",
      title: "Written in the console",
      detail: null,
      rows: rowsOf(true),
    },
    {
      key: "repo",
      title: "In the repo",
      detail: repoDetail,
      rows: rowsOf(false),
    },
  ];
  return groups.filter((group) => group.rows.length > 0);
}
