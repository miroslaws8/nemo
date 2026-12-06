import fs from "node:fs";
import path from "node:path";
import { loadE2eConfig } from "../config";
import { projectPath, projectRoot } from "../paths";
import { renderScaffold } from "../scaffolds";
import { runWhenMain } from "./cli-options";

// Creates a test file from the tier's scaffold:
//   pnpm new regression orders/checkout "Order — check out"
//   → tests/regression/orders/checkout.test.yaml

const USAGE = 'Usage: nemo new <tier> <path> ["Suite name"]';
const RELATIVE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/;

function suiteNameFrom(relativeName: string): string {
  const lastSegment = relativeName.split("/").at(-1) ?? relativeName;
  const words = lastSegment.split("-").join(" ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

function fail(message: string): number {
  console.error(message);
  return 1;
}

export async function main(argv: string[]): Promise<number> {
  const [tierName, relativeName, suiteName] = argv;
  if (tierName === undefined || relativeName === undefined) {
    return fail(USAGE);
  }

  const tiers = Object.keys(loadE2eConfig().tiers);
  if (!tiers.includes(tierName)) {
    return fail(
      `Unknown tier "${tierName}" — e2e.config.yaml defines: ${tiers.join(
        ", "
      )}`
    );
  }
  if (!RELATIVE_NAME_PATTERN.test(relativeName)) {
    return fail(
      `"${relativeName}": use lowercase words joined by dashes, folders separated by /`
    );
  }

  const target = projectPath("tests", tierName, `${relativeName}.test.yaml`);
  if (fs.existsSync(target)) {
    return fail(`${path.relative(projectRoot(), target)} already exists`);
  }

  const content = renderScaffold(
    tierName,
    suiteName ?? suiteNameFrom(relativeName),
    target
  );
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  console.log(
    `Created ${path.relative(
      projectRoot(),
      target
    )} — edit its steps, then run nemo validate`
  );
  return 0;
}

runWhenMain(__filename, main);
