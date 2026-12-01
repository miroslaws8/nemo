import { intro, log, outro } from "@clack/prompts";
import { OnboardCancelled } from "../onboard/prompts";
import { runSections } from "../onboard/steps";
import type { IOnboardSectionId } from "../types";

// A setup wizard for a new developer (docs/getting-started.md, automated):
//   pnpm onboard        every section: tools, browser, .env, environments, keys, console, Hermes
//   pnpm onboard env    only the environments (add one later)

const MODES: Record<string, { intro: string; sections?: IOnboardSectionId[] }> =
  {
    "": { intro: "nemo setup" },
    env: { intro: "Add an environment", sections: ["environments"] },
  };
// The shell convention for a run ended by Ctrl+C (128 + SIGINT).
const CANCELLED_EXIT_CODE = 130;
const USAGE = "Usage: pnpm onboard [env]";

async function main(): Promise<void> {
  const mode = MODES[process.argv[2] ?? ""];
  if (mode === undefined) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error(
      "pnpm onboard asks questions, so it needs an interactive terminal (not a pipe or CI). See docs/getting-started.md for the manual steps."
    );
    process.exitCode = 1;
    return;
  }

  intro(mode.intro);
  try {
    const finished = await runSections(mode.sections);
    if (!finished) {
      outro("Stopped: fix the above and run pnpm onboard again.");
      process.exitCode = 1;
      return;
    }
    outro("Done.");
  } catch (error) {
    if (error instanceof OnboardCancelled) {
      process.exitCode = CANCELLED_EXIT_CODE;
      return;
    }
    log.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

void main();
