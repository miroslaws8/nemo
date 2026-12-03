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

/** A branch's tests: their paths under tests/, the commit they come from and how to read one. */
export interface ITestRepoFiles {
  paths: string[];
  // null: the working tree, which changes (what is read from it is never kept).
  sha: string | null;
  // A test's text by its path under tests/ (null: it has none).
  read(testPath: string): Promise<string | null>;
}

// A commit's files never change: whether one has an agent step is kept, up to this many files.
const AGENT_FILES_KEPT = 5000;

export class TestBook {
  constructor(
    private readonly store: ITestStore,
    private readonly repo: ITestRepoView,
    // The console's skills, which a test's agent steps may name.
    private readonly skills: ISkillStore
  ) {}

  // Whether a commit's file has an agent step, by "<sha>:<path>".
  private readonly agentFiles = new Map<string, boolean>();

  async list(env: string): Promise<ITestList> {
    const files = await this.repo.files(env);
    const repo = [...new Set(files.paths)].sort();
    const stored = this.store.list().map((entry) => this.detailOf(entry));
    const inRepo = new Set(repo);
    const storedPaths = new Set(stored.map((test) => test.path));
    // A path the store has is told by the stored text (both of its rows get its badge).
    const repoAgent = await this.agentPaths(
      files,
      repo.filter((path) => !storedPaths.has(path))
    );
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

  /** The paths among `paths` whose file on the branch has an agent step. */
  private async agentPaths(
    files: ITestRepoFiles,
    paths: string[]
  ): Promise<string[]> {
    const found = await Promise.all(
      paths.map(async (testPath) => {
        const key = files.sha === null ? null : `${files.sha}:${testPath}`;
        const known = key === null ? undefined : this.agentFiles.get(key);
        if (known !== undefined) {
          return known;
        }
        const text = await files.read(testPath);
        const agent = text !== null && hasAgentStep(text);
        if (key !== null) {
          if (this.agentFiles.size >= AGENT_FILES_KEPT) {
            this.agentFiles.clear();
          }
          this.agentFiles.set(key, agent);
        }
        return agent;
      })
    );
    return paths.filter((_testPath, index) => found[index] === true);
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
