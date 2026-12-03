import { AGENT_STEP_TAG } from "../../../engine/step-tree";
import { hasAgentStep } from "../../shared/agent-step";
import type { IStoredTest, ITestCheck, ITestList } from "../../shared/types";
import { HttpError } from "../http-error";
import type { ISkillStore } from "../skills/skill-stores";
import type { IStoredEntry, ITestStore } from "../types";
import { checkTest } from "./test-check";
import { checkStoredPath } from "./test-stores";

// What /api/tests does (tests.controller.ts stays thin): the tests of an environment — its branch's
// own and the store's — and writing one, each text checked first; promote and delete.

/** The repository's tests a branch has for an environment, by path under tests/. */
export interface ITestRepoView {
  files(env: string): Promise<ITestRepoFiles>;
}

/** A branch's tests: their paths under tests/, and those with an agent step. */
export interface ITestRepoFiles {
  paths: string[];
  agent: string[];
}

const TESTS_FOLDER = "tests/";
// The tag the branch's engine gives a test whose steps use `agent` (Playwright's listing drops @).
const AGENT_TAG = AGENT_STEP_TAG.replace(/^@/, "");

/**
 * A branch's tests from its listing (the workspace's catalog, read once per commit): each file
 * under tests/ once, and those tagged agent-step (an agent step, through templates too). No file
 * is read for the badge.
 */
export function repoFilesOf(
  tests: { file: string | null; tags: string[] }[]
): ITestRepoFiles {
  const paths = new Set<string>();
  const agent = new Set<string>();
  for (const test of tests) {
    if (test.file === null || !test.file.startsWith(TESTS_FOLDER)) {
      continue;
    }
    const testPath = test.file.slice(TESTS_FOLDER.length);
    paths.add(testPath);
    if (test.tags.some((tag) => tag.replace(/^@/, "") === AGENT_TAG)) {
      agent.add(testPath);
    }
  }
  return { paths: [...paths], agent: [...agent] };
}

export class TestBook {
  constructor(
    private readonly store: ITestStore,
    private readonly repo: ITestRepoView,
    // The console's skills, which a test's agent steps may name.
    private readonly skills: ISkillStore
  ) {}

  async list(env: string): Promise<ITestList> {
    const files = await this.repo.files(env);
    const repo = [...new Set(files.paths)].sort();
    const stored = this.store.list().map((entry) => this.detailOf(entry));
    const inRepo = new Set(repo);
    const storedPaths = new Set(stored.map((test) => test.path));
    // A path the store has is told by the stored text (both of its rows get its badge).
    const repoAgent = files.agent.filter((path) => !storedPaths.has(path));
    const storedAgent = stored
      .filter((test) => hasAgentStep(test.yaml))
      .map((test) => test.path);
    return {
      repo,
      stored,
      shadowed: this.store.wins
        ? stored.map((test) => test.path).filter((path) => inRepo.has(path))
        : [],
      agent: [...new Set([...repoAgent, ...storedAgent])].sort(),
    };
  }

  detail(testPath: string): IStoredTest {
    const entry = this.store.current(checkStoredPath(testPath));
    if (entry === null) {
      throw new HttpError(404, `${testPath} is not in the test store`);
    }
    return this.detailOf(entry);
  }

  yamlOf(testPath: string, version: number | null): string {
    const yaml =
      version === null
        ? this.detail(testPath).yaml
        : this.store.yamlOf(checkStoredPath(testPath), version);
    if (yaml === null) {
      throw new HttpError(404, `${testPath} has no version ${version}`);
    }
    return yaml;
  }

  check(testPath: string, yaml: string): ITestCheck {
    return checkTest(checkStoredPath(testPath), yaml, this.skills);
  }

  async add(
    testPath: string,
    yaml: string,
    by: string | null
  ): Promise<IStoredTest> {
    this.requireClean(testPath, yaml);
    await this.store.add(testPath, yaml, by);
    return this.detail(testPath);
  }

  async replace(
    testPath: string,
    yaml: string,
    basedOn: string,
    by: string | null
  ): Promise<IStoredTest> {
    this.requireClean(testPath, yaml);
    await this.store.replace(checkStoredPath(testPath), yaml, basedOn, by);
    return this.detail(testPath);
  }

  async promote(
    testPath: string,
    version: number,
    by: string | null
  ): Promise<IStoredTest> {
    await this.store.promote(checkStoredPath(testPath), version, by);
    return this.detail(testPath);
  }

  async remove(testPath: string): Promise<{ deleted: string }> {
    await this.store.remove(checkStoredPath(testPath));
    return { deleted: testPath };
  }

  private requireClean(testPath: string, yaml: string): void {
    const problems = this.check(testPath, yaml).problems.filter(
      (problem) => problem.severity === "error"
    );
    if (problems.length > 0) {
      throw new HttpError(
        409,
        `The test has problems: ${problems
          .map((problem) => problem.message)
          .join("; ")}`
      );
    }
  }

  private detailOf(entry: IStoredEntry): IStoredTest {
    return {
      path: entry.name,
      yaml: entry.yaml,
      hash: entry.hash,
      version: entry.version,
      versions: entry.versions,
      prod: entry.prod,
      removable: this.store.removable(entry.name),
    };
  }
}
