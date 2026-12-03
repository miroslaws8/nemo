import path from "node:path";
import type { IConsoleMode } from "../../shared/types";
import type { IConsoleSettings, ITestStore } from "../types";
import { ConsoleTests, RegistryTests, WorkingTreeTests } from "./test-stores";

// Which test store a console has: the bucket when QA_CONSOLE_TESTS_STORE=s3, else by its mode the
// working tree's tests/ (a developer's machine) or its own folder on the data volume (a server).

const FOLDER_STORES: Record<
  IConsoleMode,
  (settings: IConsoleSettings) => ITestStore
> = {
  local: () => new WorkingTreeTests(),
  server: (settings) => new ConsoleTests(path.join(settings.dataDir, "tests")),
};

const TEST_STORES: Record<
  IConsoleSettings["testStore"],
  (settings: IConsoleSettings) => ITestStore
> = {
  folder: (settings) => FOLDER_STORES[settings.mode](settings),
  s3: (settings) => {
    if (settings.skillRegistry === null) {
      throw new Error(
        "QA_CONSOLE_TESTS_STORE=s3 needs the QA_CONSOLE_SKILLS_* bucket settings"
      );
    }
    return new RegistryTests(settings.skillRegistry, settings.dataDir, null);
  },
};

export function createTestStore(settings: IConsoleSettings): ITestStore {
  return TEST_STORES[settings.testStore](settings);
}
