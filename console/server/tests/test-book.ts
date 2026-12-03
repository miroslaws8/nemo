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
  files(env: string): Promise<string[]>;
}

export class TestBook {
  constructor(
    private readonly store: ITestStore,
    private readonly repo: ITestRepoView,
    // The console's skills, which a test's agent steps may name.
    private readonly skills: ISkillStore
  ) {}

  async list(env: string): Promise<ITestList> {
    const repo = [...new Set(await this.repo.files(env))].sort();
    const stored = this.store.list().map((entry) => this.detailOf(entry));
    const inRepo = new Set(repo);
    return {
      repo,
      stored,
      shadowed: this.store.wins
        ? stored.map((test) => test.path).filter((path) => inRepo.has(path))
        : [],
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
