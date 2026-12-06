import fs from "node:fs";
import path from "node:path";

// The tests written in the QA console's store, fetched before a CI run (docs/guide.md → Test store
// → CI): GET /api/ingest/stored-tests with the ingest token, written into reports/stored-tests/
// with stored-tests.json, which the engine reads (E2E_STORED_TESTS, `nemo ci run`). The console keeps
// its first answer per CI run (the run key), so a re-run step gets the same versions. Node runs
// this file directly: no npm packages. It never fails the step: a console that is down or refuses
// means the run goes on with the repository's tests only, and a "<folder>.failed" file tells the
// Slack message so.

const REQUEST_TIMEOUT_MS = 30_000;
const TEST_PATH = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.test\.yaml$/;

export interface IFetchSettings {
  url: string;
  token: string;
  env: string;
  // The CI run the versions are pinned to; null: no pin (not a CI run).
  key: string | null;
}

interface IFetchedTest {
  path: string;
  version: number | null;
  yaml: string;
}

/** The CI run's key: bitbucket-<build number> or github-<run id>; null elsewhere. */
export function ciRunKey(env: NodeJS.ProcessEnv): string | null {
  const bitbucket = Number(env.BITBUCKET_BUILD_NUMBER ?? "");
  if (Number.isInteger(bitbucket) && bitbucket > 0) {
    return `bitbucket-${bitbucket}`;
  }
  const github = (env.GITHUB_RUN_ID ?? "").trim();
  return /^\d+$/.test(github) ? `github-${github}` : null;
}

/** What fetching needs: the console's URL and the ingest token (no pipeline: GitHub too). */
export function readFetchSettings(
  env: NodeJS.ProcessEnv
): IFetchSettings | null {
  const url = (env.QA_CONSOLE_INGEST_URL ?? "").trim().replace(/\/$/, "");
  const token = (env.QA_CONSOLE_INGEST_TOKEN ?? "").trim();
  if (url === "" || token === "") {
    return null;
  }
  return { url, token, env: env.E2E_ENV ?? "staging", key: ciRunKey(env) };
}

function isFetchedTest(value: unknown): value is IFetchedTest {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record: Record<string, unknown> = { ...value };
  return (
    typeof record.path === "string" &&
    TEST_PATH.test(record.path) &&
    (record.version === null || typeof record.version === "number") &&
    typeof record.yaml === "string"
  );
}

function testsOf(answer: unknown): IFetchedTest[] {
  if (typeof answer !== "object" || answer === null || !("tests" in answer)) {
    throw new Error("the console's answer has no tests");
  }
  const { tests } = answer;
  if (!Array.isArray(tests) || !tests.every(isFetchedTest)) {
    throw new Error("the console's answer is not a list of tests");
  }
  return tests;
}

function write(folder: string, tests: IFetchedTest[]): void {
  fs.rmSync(folder, { recursive: true, force: true });
  for (const test of tests) {
    const file = path.join(folder, test.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, test.yaml);
  }
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, "stored-tests.json"),
    `${JSON.stringify(
      tests.map(({ path: testPath, version }) => ({ path: testPath, version }))
    )}\n`
  );
}

/** Fetches and writes the environment's stored tests; the line to print. Never throws. */
export async function fetchStoredTests(
  settings: IFetchSettings,
  folder: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const query = new URLSearchParams({ env: settings.env });
  if (settings.key !== null) {
    query.set("ci", settings.key);
  }
  try {
    const response = await fetchImpl(
      `${settings.url}/api/ingest/stored-tests?${query.toString()}`,
      {
        headers: { authorization: `Bearer ${settings.token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    );
    if (!response.ok) {
      throw new Error(`the console answered ${response.status}`);
    }
    const tests = testsOf(await response.json());
    write(folder, tests);
    fs.rmSync(`${folder}.failed`, { force: true });
    return `stored tests: ${tests.length}${
      tests.length === 0
        ? ""
        : ` (${tests
            .map((test) => `${test.path}@v${test.version ?? "-"}`)
            .join(", ")})`
    }`;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    fs.writeFileSync(`${folder}.failed`, `${why}\n`);
    return `stored tests not fetched: ${why} — running the repository's tests only`;
  }
}
