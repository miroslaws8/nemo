import { HttpError } from "../http-error";
import type { ITestStore } from "../types";

// A verified AI-written test, added to the console's tests (docs/guide.md → Writing a test with
// AI): the test store — the working tree's tests/ on a developer's machine, the console's store on
// a server — at tests/<the environment's folder, else authored>/<name>, as a new test by the
// person who saved it. Never over a test that is there.

const TEST_NAME = /^[a-z0-9][a-z0-9-]*\.test\.yaml$/;

/** Saves the draft; its path under tests/. */
export async function saveAuthoredTest(
  store: ITestStore,
  testsFolder: string | null,
  name: string,
  yaml: string,
  by: string | null
): Promise<string> {
  if (!TEST_NAME.test(name)) {
    throw new HttpError(400, `"${name}" is not a test file name`);
  }
  const testPath = `${testsFolder ?? "authored"}/${name}`;
  await store.add(testPath, yaml, by);
  return testPath;
}
