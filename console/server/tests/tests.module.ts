import { Module } from "@nestjs/common";
import { loadE2eConfig } from "../../../engine/config";
import { TEST_STORE, WORKSPACE } from "../core/tokens";
import type { ITestStore, IWorkspace } from "../types";
import { TestBook, type ITestRepoView } from "./test-book";
import { TestsController } from "./tests.controller";

// The profile whose tiers cover the most: a listing that shows every tier's tests.
function widestProfile(): string {
  const config = loadE2eConfig();
  const [widest] = Object.entries(config.profiles).sort(
    ([, first], [, second]) => second.tiers.length - first.tiers.length
  );
  return widest?.[0] ?? config.default_profile;
}

/** The repository's tests of an environment's branch: its catalog without stored tests. */
function repoView(workspace: IWorkspace): ITestRepoView {
  return {
    async files(env: string): Promise<string[]> {
      const profile = widestProfile();
      const source = await workspace.resolve(env, profile, null);
      const tests = await workspace.catalog(env, profile, source, false, []);
      return tests
        .map((test) => test.file)
        .filter(
          (file): file is string => file !== null && file.startsWith("tests/")
        )
        .map((file) => file.slice("tests/".length));
    },
  };
}

@Module({
  controllers: [TestsController],
  providers: [
    {
      provide: TestBook,
      useFactory: (store: ITestStore, workspace: IWorkspace) =>
        new TestBook(store, repoView(workspace)),
      inject: [TEST_STORE, WORKSPACE],
    },
  ],
})
export class TestsModule {}
