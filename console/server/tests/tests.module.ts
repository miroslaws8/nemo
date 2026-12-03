import { Module } from "@nestjs/common";
import { loadE2eConfig } from "../../../engine/config";
import { SKILL_STORE, TEST_STORE, WORKSPACE } from "../core/tokens";
import { RunManager } from "../run-manager";
import type { ISkillStore } from "../skills/skill-stores";
import type { ITestStore, IWorkspace } from "../types";
import { TestBook, type ITestRepoFiles, type ITestRepoView } from "./test-book";
import { TestsController } from "./tests.controller";

// The profile whose tiers cover the most: a listing that shows every tier's tests.
function widestProfile(): string {
  const config = loadE2eConfig();
  const [widest] = Object.entries(config.profiles).sort(
    ([, first], [, second]) => second.tiers.length - first.tiers.length
  );
  return widest?.[0] ?? config.default_profile;
}

/**
 * The repository's tests of an environment's branch: its catalog without stored tests (with the
 * store's skills, which its agent steps may name), each read through the workspace.
 */
function repoView(workspace: IWorkspace, manager: RunManager): ITestRepoView {
  return {
    async files(env: string): Promise<ITestRepoFiles> {
      const profile = widestProfile();
      const source = await workspace.resolve(env, profile, null);
      const tests = await workspace.catalog(
        env,
        profile,
        source,
        false,
        [],
        await manager.storedSkillsFor(source, env)
      );
      const paths = tests
        .map((test) => test.file)
        .filter(
          (file): file is string => file !== null && file.startsWith("tests/")
        )
        .map((file) => file.slice("tests/".length));
      return {
        paths,
        sha: source.sha,
        read: (testPath) => workspace.readFile(source, `tests/${testPath}`),
      };
    },
  };
}

@Module({
  controllers: [TestsController],
  providers: [
    {
      provide: TestBook,
      useFactory: (
        store: ITestStore,
        workspace: IWorkspace,
        manager: RunManager,
        skills: ISkillStore
      ) => new TestBook(store, repoView(workspace, manager), skills),
      inject: [TEST_STORE, WORKSPACE, RunManager, SKILL_STORE],
    },
  ],
})
export class TestsModule {}
