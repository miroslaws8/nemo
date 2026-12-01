/** The major version in `v24.2.0`, `10.20.0` and the like; null when there is none. */
export function majorVersion(version: string): number | null {
  const match = /(\d+)\.\d+/.exec(version);
  return match === null ? null : Number(match[1]);
}

/** What to install when a tool's major version is not the one this project runs on, else null. */
export function toolProblem(
  tool: string,
  version: string | null,
  requiredMajor: number,
  howToInstall: string
): string | null {
  if (version === null) {
    return `${tool} ${requiredMajor} is not installed. ${howToInstall}`;
  }
  const major = majorVersion(version);
  if (major === requiredMajor) {
    return null;
  }
  return `${tool} ${requiredMajor} is needed, found ${version.trim()}. ${howToInstall}`;
}
