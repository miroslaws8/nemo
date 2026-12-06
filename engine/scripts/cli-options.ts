import fs from "node:fs";
import path from "node:path";

/** The value after `--name` in the arguments: null when the option is absent, "" when it has no value. */
export function optionValue(
  argv: readonly string[],
  name: string
): string | null {
  const index = argv.indexOf(name);
  return index === -1 ? null : argv[index + 1] ?? "";
}

function realPathOf(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/**
 * Runs a script's main when the script is the process's entry (`tsx engine/scripts/x.ts`,
 * `node dist/engine/scripts/x.js`), not when `nemo` imports it; its result is the exit code.
 */
export function runWhenMain(
  filename: string,
  main: (argv: string[]) => Promise<number>
): void {
  const entry = process.argv[1];
  if (entry === undefined || realPathOf(entry) !== realPathOf(filename)) {
    return;
  }
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  );
}
