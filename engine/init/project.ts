import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { addEnvironment } from "../onboard/config-environment";
import { setEnvValue } from "../onboard/env-file";
import { packagePath } from "../paths";
import { renderScaffold } from "../scaffolds";
import type { IInitEnvironment, IInitOptions, IInitResult } from "../types";

// `nemo init` writes a project into a folder: the config, an empty plugin file, an example test,
// .env.example, the .gitignore lines and the editor's schema mapping. It never overwrites a file:
// each one already there is reported as skipped. --example copies the demo project instead of the
// starter config and test.

/** Where the starter files come from: the package's, or a test's. */
export interface IInitSources {
  // The starter templates (config.yaml, plugins.ts, env.example).
  starter: string;
  // The demo project --example copies.
  example: string;
}

export const DEFAULT_INIT_SOURCES: IInitSources = {
  starter: packagePath("scaffolds", "project"),
  example: packagePath("examples", "demo"),
};

const ENVIRONMENTS_MARKER = "__ENVIRONMENTS__";
// With --yes: an environment to edit, so the config is valid from the start.
const PLACEHOLDER_ENVIRONMENT = [
  "  staging:",
  "    base_url: https://staging.example.com # your app: replace this address",
  "    # credentials: STAGE",
  "    # login: { path: /login, submit: Sign in, done: /dashboard }",
].join("\n");

/** What a project keeps out of git. */
export const GITIGNORE_LINES = [
  "node_modules/",
  ".env",
  ".auth/",
  "reports/",
  "test-results/",
  ".nemo/",
];

/** The editor's schema for each kind of project file (the YAML extension's yaml.schemas). */
export const YAML_SCHEMAS: Record<string, string[]> = {
  "./.nemo/schema/test-file.schema.json": ["tests/**/*.test.yaml"],
  "./.nemo/schema/template-file.schema.json": ["templates/**/*.template.yaml"],
  "./.nemo/schema/config.schema.json": ["nemo.config.yaml", "e2e.config.yaml"],
  "./.nemo/schema/skill-file.schema.json": ["hermes/skills/*/skill.yaml"],
};

// What --example never copies: installs and the output of runs.
const NOT_COPIED = new Set([
  "node_modules",
  "package.json",
  ".auth",
  "reports",
  "test-results",
  ".nemo",
  ".env",
]);

const settingsSchema = z.record(z.string(), z.unknown());
const yamlSchemasSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())])
);

class ProjectWriter {
  readonly result: IInitResult = { written: [], skipped: [] };

  constructor(private readonly root: string) {}

  private full(file: string): string {
    return path.join(this.root, file);
  }

  exists(file: string): boolean {
    return fs.existsSync(this.full(file));
  }

  /** Writes a new file; one already there is left alone and reported. */
  create(file: string, content: string | Buffer, mode?: number): void {
    if (this.exists(file)) {
      this.result.skipped.push(file);
      return;
    }
    this.replace(file, content, mode);
  }

  /** Writes a file this run decided to change (the .gitignore lines, the editor settings). */
  replace(file: string, content: string | Buffer, mode?: number): void {
    fs.mkdirSync(path.dirname(this.full(file)), { recursive: true });
    fs.writeFileSync(
      this.full(file),
      content,
      mode === undefined ? {} : { mode }
    );
    this.result.written.push(file);
  }

  read(file: string): string {
    return fs.readFileSync(this.full(file), "utf8");
  }
}

function configText(
  starter: string,
  environment: IInitEnvironment | null
): string {
  const template = fs.readFileSync(path.join(starter, "config.yaml"), "utf8");
  if (environment === null) {
    return template.replace(ENVIRONMENTS_MARKER, PLACEHOLDER_ENVIRONMENT);
  }
  return addEnvironment(
    template.replace(`${ENVIRONMENTS_MARKER}\n`, ""),
    environment.name,
    environment.settings
  );
}

// Every file of the demo, relative to it, but the ones a project does not copy.
function exampleFiles(folder: string, relative = ""): string[] {
  return fs
    .readdirSync(path.join(folder, relative), { withFileTypes: true })
    .filter((entry) => !NOT_COPIED.has(entry.name))
    .flatMap((entry) => {
      const file = path.join(relative, entry.name);
      return entry.isDirectory() ? exampleFiles(folder, file) : [file];
    })
    .sort();
}

function writeExample(writer: ProjectWriter, folder: string): void {
  if (!fs.existsSync(folder)) {
    throw new Error(`no example project at ${folder}`);
  }
  for (const file of exampleFiles(folder)) {
    writer.create(file, fs.readFileSync(path.join(folder, file)));
  }
}

function writeGitignore(writer: ProjectWriter): void {
  const file = ".gitignore";
  const current = writer.exists(file) ? writer.read(file) : "";
  const present = new Set(current.split("\n").map((line) => line.trim()));
  const missing = GITIGNORE_LINES.filter((line) => !present.has(line));
  if (missing.length === 0) {
    writer.result.skipped.push(file);
    return;
  }
  const lead =
    current === "" ? "" : current.endsWith("\n") ? current : `${current}\n`;
  const heading = current === "" ? "" : "\n";
  writer.replace(
    file,
    `${lead}${heading}# nemo: credentials, sessions, reports and editor schemas\n${missing.join(
      "\n"
    )}\n`
  );
}

// The YAML extension's schema mapping, merged into .vscode/settings.json: keys already there stay.
function writeEditorSettings(writer: ProjectWriter): void {
  const file = path.join(".vscode", "settings.json");
  let settings: Record<string, unknown> = {};
  if (writer.exists(file)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(writer.read(file));
    } catch {
      // A settings file with comments (JSONC) is left as it is.
      writer.result.skipped.push(file);
      return;
    }
    const read = settingsSchema.safeParse(parsed);
    if (!read.success) {
      writer.result.skipped.push(file);
      return;
    }
    settings = read.data;
  }
  const existing = yamlSchemasSchema.safeParse(settings["yaml.schemas"] ?? {});
  if (!existing.success) {
    writer.result.skipped.push(file);
    return;
  }
  const added = Object.entries(YAML_SCHEMAS).filter(
    ([schema]) => !(schema in existing.data)
  );
  if (added.length === 0) {
    writer.result.skipped.push(file);
    return;
  }
  const merged = {
    ...settings,
    "yaml.schemas": { ...existing.data, ...Object.fromEntries(added) },
  };
  writer.replace(file, `${JSON.stringify(merged, null, 2)}\n`);
}

/** Writes a project into `root`; never overwrites a file (each one there is in `skipped`). */
export function writeProject(
  root: string,
  options: IInitOptions,
  sources: IInitSources = DEFAULT_INIT_SOURCES
): IInitResult {
  const writer = new ProjectWriter(root);
  if (options.example) {
    writeExample(writer, sources.example);
  } else {
    writer.create(
      "nemo.config.yaml",
      configText(sources.starter, options.environment)
    );
    writer.create(
      path.join("tests", "smoke", "example.test.yaml"),
      renderScaffold("smoke", "Example")
    );
  }
  writer.create(
    "nemo.plugins.ts",
    fs.readFileSync(path.join(sources.starter, "plugins.ts"), "utf8")
  );
  const envExample = fs.readFileSync(
    path.join(sources.starter, "env.example"),
    "utf8"
  );
  writer.create(".env.example", envExample);
  const secrets = options.environment?.secrets ?? new Map<string, string>();
  if (secrets.size > 0) {
    let envText = envExample;
    for (const [variable, value] of secrets) {
      envText = setEnvValue(envText, variable, value);
    }
    writer.create(".env", envText, 0o600);
  }
  writeGitignore(writer);
  writeEditorSettings(writer);
  return writer.result;
}
