import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { addEnvironment } from "../onboard/config-environment";
import { setEnvValue } from "../onboard/env-file";
import { CONFIG_FILES, packagePath } from "../paths";
import { playwrightVersion } from "../package-info";
import { renderScaffold } from "../scaffolds";
import { PACKAGE_MANAGER_COMMANDS } from "./package-manager";
import type {
  IInitEnvironment,
  IInitOptions,
  IInitResult,
  IInitSources,
} from "../types";

// `nemo init` writes a project into a folder: the config, an empty plugin file, an example test,
// .env.example, the .gitignore lines and the editor's schema mapping. It never overwrites a file:
// each one already there is reported as skipped (and no config is written into a folder that has
// one under either name). --example copies the demo project instead of the
// starter config and test.

export const DEFAULT_INIT_SOURCES: IInitSources = {
  starter: packagePath("scaffolds", "project"),
  example: packagePath("examples", "demo"),
  ci: packagePath("scaffolds", "ci"),
};

/** What `--ci <kind>` writes: each scaffold of scaffolds/ci/<kind>, and where it goes. */
export const CI_FILES: Record<
  NonNullable<IInitOptions["ci"]>,
  { scaffold: string; file: string }[]
> = {
  github: ["nemo.yml", "nemo-validate.yml", "nemo-sweep.yml"].map((name) => ({
    scaffold: path.join("github", name),
    file: path.join(".github", "workflows", name),
  })),
  bitbucket: [
    {
      scaffold: path.join("bitbucket", "pipelines.yml"),
      file: "bitbucket-pipelines.yml",
    },
  ],
};

// The editor type-checks nemo.plugins.ts against nemo-qa's types (no @types/node needed).
const PLUGIN_TSCONFIG = {
  compilerOptions: {
    strict: true,
    module: "NodeNext",
    moduleResolution: "NodeNext",
    skipLibCheck: true,
    noEmit: true,
  },
  include: ["nemo.plugins.ts"],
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
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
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

  /**
   * Writes the config unless the folder has one under either name: a new nemo.config.yaml would
   * shadow an e2e.config.yaml. The one there is reported.
   */
  createConfig(file: string, content: string | Buffer): void {
    const existing = CONFIG_FILES.find((name) => this.exists(name));
    if (existing !== undefined) {
      this.result.skipped.push(existing);
      return;
    }
    this.create(file, content);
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
    const content = fs.readFileSync(path.join(folder, file));
    if (CONFIG_FILES.some((name) => name === file)) {
      writer.createConfig(file, content);
    } else {
      writer.create(file, content);
    }
  }
}

// The workflows of a CI: the project's install and `nemo` command, and nemo-qa's Playwright image.
function writeCi(
  writer: ProjectWriter,
  folder: string,
  options: IInitOptions
): void {
  if (options.ci === null) {
    return;
  }
  const commands = PACKAGE_MANAGER_COMMANDS[options.packageManager];
  for (const { scaffold, file } of CI_FILES[options.ci]) {
    const text = fs
      .readFileSync(path.join(folder, scaffold), "utf8")
      .replaceAll("__INSTALL__", commands.ciInstall)
      .replaceAll("__NEMO__", `${commands.exec} nemo`)
      .replaceAll("__PLAYWRIGHT_VERSION__", playwrightVersion());
    writer.create(file, text);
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
    writer.createConfig(
      "nemo.config.yaml",
      configText(sources.starter, options.environment)
    );
    writer.create(
      path.join("tests", "smoke", "example.test.yaml"),
      renderScaffold("smoke", "Example")
    );
  }
  writeCommonFiles(writer, options, sources);
  return writer.result;
}

/** The package.json of a new project in `root`: private, nemo-qa `version` as a dev dependency. */
export function projectManifest(root: string, version: string): string {
  const name =
    path
      .basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "qa";
  return `${JSON.stringify(
    { name, private: true, devDependencies: { "nemo-qa": version } },
    null,
    2
  )}\n`;
}

/**
 * Writes a project made elsewhere (`nemo check --save`): its own files (path → text) in place of
 * the starter config and test, what every project gets, and a package.json naming nemo-qa
 * `version` (not installed). Never overwrites a file, like writeProject.
 */
export function writeGeneratedProject(
  root: string,
  files: Readonly<Record<string, string>>,
  version: string,
  sources: IInitSources = DEFAULT_INIT_SOURCES
): IInitResult {
  const writer = new ProjectWriter(root);
  for (const [file, content] of Object.entries(files)) {
    if (CONFIG_FILES.some((name) => name === file)) {
      writer.createConfig(file, content);
    } else {
      writer.create(file, content);
    }
  }
  writer.create("package.json", projectManifest(root, version));
  writeCommonFiles(
    writer,
    { example: false, ci: null, packageManager: "npm", environment: null },
    sources
  );
  return writer.result;
}

// What every project gets besides its config and tests: the plugin file, .env.example, the
// editor's settings, the .gitignore lines, the .env of the wizard's secrets and the CI files.
function writeCommonFiles(
  writer: ProjectWriter,
  options: IInitOptions,
  sources: IInitSources
): void {
  writer.create(
    "nemo.plugins.ts",
    fs.readFileSync(path.join(sources.starter, "plugins.ts"), "utf8")
  );
  const envExample = fs.readFileSync(
    path.join(sources.starter, "env.example"),
    "utf8"
  );
  writer.create(".env.example", envExample);
  writer.create(
    "tsconfig.json",
    `${JSON.stringify(PLUGIN_TSCONFIG, null, 2)}\n`
  );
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
  writeCi(writer, sources.ci, options);
}
