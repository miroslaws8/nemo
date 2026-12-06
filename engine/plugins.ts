import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { PACKAGE_ROOT, projectRootOrNull } from "./paths";
import type {
  IPluginParts,
  IPlugins,
  IRegisteredSetup,
  IRegisteredStep,
  IResourceGateway,
  ISignInArgs,
} from "./types";
import type { ApiClient } from "./api-client";

// The app's own code lives in the project, never in the package: nemo.plugins.ts at the project's
// root gives the setups, the cleanup gateways, the test user's id, its own steps and a sign-in of
// another kind (docs/guide.md → Plugins). It is loaded once per process and its shape is checked,
// so a mistake names the file and the part instead of failing deep in a registry.

/** The plugin file names, in order: the first that exists is loaded. */
export const PLUGIN_FILES = [
  "nemo.plugins.ts",
  "nemo.plugins.js",
  "nemo.plugins.mjs",
] as const;

/** Types a plugin file's parts; returns them as they are. */
export function definePlugins(parts: IPluginParts): IPluginParts {
  return parts;
}

const EMPTY_PLUGINS: IPlugins = {
  setups: [],
  gateways: [],
  steps: [],
  testUserId: null,
  signIn: null,
  file: null,
};

function functionOf<TFunction>(): z.ZodType<TFunction> {
  return z.custom<TFunction>((value) => typeof value === "function", {
    message: "must be a function",
  });
}

// A zod schema, by its shape: the project's zod may be another copy than the engine's.
const schemaLike = z.custom<z.ZodType>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "safeParse" in value &&
    typeof value.safeParse === "function",
  { message: "must be a zod schema" }
);

const setupSchema = z.object({
  name: z.string().min(1),
  mode: z.enum(["creates", "readonly"]),
  params: schemaLike,
  run: functionOf<IRegisteredSetup["run"]>(),
});

const gatewaySchema = z.object({
  kind: z.string().min(1),
  fetch: functionOf<IResourceGateway["fetch"]>(),
  listOwned: functionOf<IResourceGateway["listOwned"]>(),
  remove: functionOf<IResourceGateway["remove"]>(),
});

const stepSchema = z.object({
  keyword: z.string().min(1),
  schema: schemaLike,
  createsData: z.boolean(),
  observesOnly: z.boolean(),
  neverReplay: z.boolean(),
  describe: functionOf<IRegisteredStep["describe"]>(),
  run: functionOf<IRegisteredStep["run"]>(),
});

// A record a gateway hands back, checked where it comes in: the guard compares its owner with the
// test user's id. Fields of the app's own (an uuid its remove needs) are kept.
const ownedRecordSchema = z.looseObject({
  kind: z.string().min(1),
  id: z.number(),
  title: z.string(),
  ownerId: z.number().nullable(),
  createdAt: z.date().nullable(),
  trashed: z.boolean(),
});

function problemsOf(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length === 0
        ? issue.message
        : `${issue.path.join(".")}: ${issue.message}`
    )
    .join("; ");
}

// The plugin's gateway, with what it reads checked: a mistake names the file, the gateway and the
// call instead of reaching the guard.
function checkedGateway(
  gateway: IResourceGateway,
  file: string
): IResourceGateway {
  const refusal = (call: string, error: z.ZodError): Error =>
    new Error(
      `${file}: gateway "${
        gateway.kind
      }" ${call} returned a record that is not one: ${problemsOf(error)}`
    );
  return {
    kind: gateway.kind,
    fetch: async (api, id) => {
      const record: unknown = await gateway.fetch(api, id);
      if (record === null) {
        return null;
      }
      const parsed = ownedRecordSchema.safeParse(record);
      if (!parsed.success) {
        throw refusal("fetch", parsed.error);
      }
      return parsed.data;
    },
    listOwned: async (api, ownerId) => {
      const records: unknown = await gateway.listOwned(api, ownerId);
      const parsed = z.array(ownedRecordSchema).safeParse(records);
      if (!parsed.success) {
        throw refusal("listOwned", parsed.error);
      }
      return parsed.data;
    },
    remove: (api, record) => gateway.remove(api, record),
  };
}

const partsSchema = z.strictObject({
  setups: z.array(setupSchema).optional(),
  gateways: z.array(gatewaySchema).optional(),
  steps: z.array(stepSchema).optional(),
  testUserId: functionOf<(api: ApiClient) => Promise<number>>().optional(),
  signIn: functionOf<(args: ISignInArgs) => Promise<void>>().optional(),
});

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const INTERNAL_PREFIX = "nemo-qa/internal/";

// What a plugin imports of nemo is the engine that loads it, never another copy: the console that
// npx starts runs its own nemo-qa while the project's node_modules has one too, and a second
// @playwright/test in one process makes Playwright throw. `nemo-qa` is this engine's public entry
// (from the source or the build, as it runs), `nemo-qa/internal/<path>` its files, and
// `@playwright/test` the one this engine requires. null: resolved as Node finds it.
function ownCopyOf(specifier: string): string | null {
  try {
    if (specifier === "nemo-qa") {
      return require.resolve("./index");
    }
    if (specifier === "nemo-qa/package.json") {
      return path.join(PACKAGE_ROOT, "package.json");
    }
    if (specifier.startsWith(INTERNAL_PREFIX)) {
      return require.resolve(
        path.join(__dirname, "..", specifier.slice(INTERNAL_PREFIX.length))
      );
    }
    if (specifier === "@playwright/test") {
      return require.resolve("@playwright/test");
    }
  } catch {
    return null;
  }
  return null;
}

type IResolveFilename = (request: string, ...rest: unknown[]) => unknown;

// Node's resolve hooks (22.15+) cover require and import alike: a .ts, .js or .mjs plugin. On an
// older Node, require's resolution only: a plugin written as an ES module resolves as Node finds it.
// Either is in place only while the plugin file loads.
function withOwnCopies<TResult>(load: () => TResult): TResult {
  if (typeof Module.registerHooks === "function") {
    const hooks = Module.registerHooks({
      resolve: (specifier, context, nextResolve) => {
        const own = ownCopyOf(specifier);
        return own === null
          ? nextResolve(specifier, context)
          : { url: pathToFileURL(own).href, shortCircuit: true };
      },
    });
    try {
      return load();
    } finally {
      hooks.deregister();
    }
  }
  const original: unknown = Reflect.get(Module, "_resolveFilename");
  if (typeof original !== "function") {
    return load();
  }
  const resolveFilename: IResolveFilename = function (
    this: unknown,
    request,
    ...rest
  ) {
    return ownCopyOf(request) ?? original.call(this, request, ...rest);
  };
  Reflect.set(Module, "_resolveFilename", resolveFilename);
  try {
    return load();
  } finally {
    Reflect.set(Module, "_resolveFilename", original);
  }
}

// A TypeScript plugin goes through tsx's require, scoped to this one call: it never changes how the
// rest of the process loads files (a Playwright worker keeps its own transform). JavaScript loads as
// it is (a .mjs through Node's require of ES modules).
function requireFile(file: string): unknown {
  return withOwnCopies(() => {
    if (file.endsWith(".ts")) {
      const tsx: typeof import("tsx/cjs/api") = require("tsx/cjs/api");
      const loaded: unknown = tsx.require(file, __filename);
      return loaded;
    }
    const loaded: unknown = require(file);
    return loaded;
  });
}

// `export default definePlugins(...)`, or `module.exports = ...`.
function exportedParts(loaded: unknown): unknown {
  return isRecord(loaded) && "default" in loaded ? loaded.default : loaded;
}

/** Each name once: a second of the same name is a mistake the file must fix. */
export function checkUnique<TItem>(
  items: readonly TItem[],
  nameOf: (item: TItem) => string,
  what: string,
  file: string
): void {
  const seen = new Set<string>();
  for (const item of items) {
    const name = nameOf(item);
    if (seen.has(name)) {
      throw new Error(`${file}: ${what} "${name}" is registered twice`);
    }
    seen.add(name);
  }
}

function readPlugins(root: string): IPlugins {
  const name = PLUGIN_FILES.find((candidate) =>
    fs.existsSync(path.join(root, candidate))
  );
  if (name === undefined) {
    return EMPTY_PLUGINS;
  }
  let loaded: unknown;
  try {
    loaded = requireFile(path.join(root, name));
  } catch (error) {
    throw new Error(`${name}: failed to load: ${describeError(error)}`);
  }
  const parsed = partsSchema.safeParse(exportedParts(loaded));
  if (!parsed.success) {
    throw new Error(`${name}: ${problemsOf(parsed.error)}`);
  }
  const plugins: IPlugins = {
    setups: parsed.data.setups ?? [],
    gateways: (parsed.data.gateways ?? []).map((gateway) =>
      checkedGateway(gateway, name)
    ),
    steps: parsed.data.steps ?? [],
    testUserId: parsed.data.testUserId ?? null,
    signIn: parsed.data.signIn ?? null,
    file: name,
  };
  checkUnique(plugins.setups, (setup) => setup.name, "setup", name);
  checkUnique(plugins.gateways, (gateway) => gateway.kind, "gateway", name);
  checkUnique(plugins.steps, (step) => step.keyword, "step", name);
  return plugins;
}

const loadedPlugins = new Map<string, IPlugins>();

/** The plugins of the project at `root` (once per process); an error names the file and the part. */
export function loadPlugins(root: string): IPlugins {
  const known = loadedPlugins.get(root);
  if (known !== undefined) {
    return known;
  }
  const plugins = readPlugins(root);
  loadedPlugins.set(root, plugins);
  return plugins;
}

/** This process's project's plugins; none outside a project. */
export function plugins(): IPlugins {
  const root = projectRootOrNull();
  return root === null ? EMPTY_PLUGINS : loadPlugins(root);
}
