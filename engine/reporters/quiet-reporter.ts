import type { Reporter, TestError } from "@playwright/test/reporter";

// The terminal reporter of a quiet run (E2E_QUIET=1: nemo check, which prints its own lines):
// nothing per test. It says it prints, so Playwright adds no line reporter of its own, and it
// prints an error outside the tests (a config or global setup that failed), which no report shows.
export default class QuietReporter implements Reporter {
  printsToStdio(): boolean {
    return true;
  }

  onError(error: TestError): void {
    console.error(
      error.message ?? error.value ?? "Playwright stopped with an error"
    );
  }
}
