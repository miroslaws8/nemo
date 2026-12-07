import type { ICliCommand } from "../types";

/** Whether a command needs a project for these arguments (`report --dir` needs none). */
export function needsProject(
  command: ICliCommand,
  argv: readonly string[]
): boolean {
  return typeof command.needsProject === "function"
    ? command.needsProject(argv)
    : command.needsProject;
}
