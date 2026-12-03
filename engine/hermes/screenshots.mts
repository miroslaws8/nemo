import fs from "node:fs";
import path from "node:path";

// The screenshots a skill saves (hermes/qa-shared.md → Screenshots), under HOME.

export const SCREENSHOTS_FOLDER = "nemo-output";

/** The pngs under a folder, by their path relative to it. */
export function screenshotsIn(folder: string): string[] {
  if (!fs.existsSync(folder)) {
    return [];
  }
  return fs
    .readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.toLowerCase().endsWith(".png"))
    .sort();
}

/** The screenshots of a folder that are new or changed since the last look. */
export class ScreenshotWatcher {
  private readonly folder: string;
  // Screenshot → its modification time when last returned.
  private readonly seen = new Map<string, number>();

  constructor(folder: string) {
    this.folder = folder;
  }

  fresh(): string[] {
    return screenshotsIn(this.folder).filter((name) => {
      const modified = fs.statSync(path.join(this.folder, name)).mtimeMs;
      if (this.seen.get(name) === modified) {
        return false;
      }
      this.seen.set(name, modified);
      return true;
    });
  }
}
