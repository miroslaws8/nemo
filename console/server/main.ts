import "reflect-metadata";
import http from "node:http";
import net from "node:net";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { gatewayKinds } from "../../engine/cleanup/gateways";
import { optionValue } from "../../engine/scripts/cli-options";
import { AppModule } from "./app.module";
import { ConsoleSetupError, consoleSettings } from "./config";
import { ACCESS } from "./core/tokens";
import { IngestService } from "./ingest/service";
import { createRunners } from "./runners";
import { Recordings } from "./recorder/recordings";
import { RunManager } from "./run-manager";
import { CiSource } from "./sources/bitbucket";
import { SseHub } from "./sse-hub";
import type { IAccessControl, IConsoleMode, IConsoleSettings } from "./types";

// The QA console: nemo-qa-console [--port 7357] → http://127.0.0.1:7357 (npx nemo console starts
// it in a project; pnpm console in this repository), set up by QA_CONSOLE_* settings (config.ts); a
// NestJS application (app.module.ts). On a developer's machine runs are separate processes: they
// keep going when the console stops, and it follows them again when it starts. A server stops
// them first: its container stops with every process in it.
//   --check               starts, asks its own /api/health once, loads the project's plugins, and
//                         exits (0: it answered and they load)
//   skills migrate|pull   the skill store's scripts (console/server/scripts)

async function isConsoleAt(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    const body: unknown = await response.json();
    return (
      typeof body === "object" &&
      body !== null &&
      "app" in body &&
      body.app === "qa-console"
    );
  } catch {
    return false;
  }
}

// Resolves to the exit code: 0 when the console already runs on the port (nothing failed).
async function explainListenError(
  error: unknown,
  port: number
): Promise<number> {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : null;
  if (code !== "EADDRINUSE") {
    console.error(
      `✗ ${error instanceof Error ? error.message : String(error)}`
    );
    return 1;
  }
  if (await isConsoleAt(port)) {
    console.log(`Nemo already runs at http://127.0.0.1:${port}`);
    return 0;
  }
  console.error(
    `✗ Port ${port} is taken by another program — start with: npx nemo console --port <port>`
  );
  return 1;
}

// What stopping the console does to the runs that go.
const SHUTDOWNS: Record<IConsoleMode, (manager: RunManager) => Promise<void>> =
  {
    local: async (manager) => {
      const going = manager.activeRuns();
      manager.detach();
      if (going.length > 0) {
        console.log(
          `${going.length} run(s) keep going; the console follows them again when it starts`
        );
      }
    },
    server: async (manager) => {
      const going = manager.activeRuns().length;
      if (going > 0) {
        console.log(
          `Stopping ${going} run(s) so their tests delete their data first…`
        );
      }
      await manager.drain();
    },
  };

function printProblems(problems: string[]): void {
  console.error("✗ The console is not set up right:");
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
}

// A port nothing listens on, for a check that must not meet a console already running.
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address !== null
          ? resolve(address.port)
          : reject(new Error("no free port"))
      );
    });
  });
}

// The console's own /api/health, asked as people reach it (its public Host): its status code.
function askHealth(settings: IConsoleSettings): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.get(
      {
        host: "127.0.0.1",
        port: settings.port,
        path: "/api/health",
        headers: { host: new URL(settings.publicUrl).host },
        timeout: 10_000,
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      }
    );
    request.on("timeout", () => request.destroy(new Error("no answer")));
    request.on("error", reject);
  });
}

// The project's plugins, loaded as the console's own code loads them (GET /api/config, cleanups,
// recordings): whether they load, said either way.
function pluginsLoad(): boolean {
  try {
    const kinds = gatewayKinds();
    console.log(
      `The project's plugins load (cleanup gateways: ${
        kinds.length === 0 ? "none" : kinds.join(", ")
      })`
    );
    return true;
  } catch (error) {
    console.error(
      `✗ ${error instanceof Error ? error.message : String(error)}`
    );
    return false;
  }
}

// --port wins over QA_CONSOLE_PORT; a console set up wrong says what to fix and does not start.
function loadSettings(): IConsoleSettings | null {
  const port = optionValue(process.argv.slice(2), "--port");
  if (port !== null) {
    process.env.QA_CONSOLE_PORT = port;
  }
  try {
    return consoleSettings();
  } catch (error) {
    if (!(error instanceof ConsoleSetupError)) {
      throw error;
    }
    printProblems(error.problems);
    return null;
  }
}

// The skill store's scripts, as `nemo-qa-console skills <name> [options]`: each runs when loaded.
const SKILL_SCRIPTS: Record<string, () => unknown> = {
  migrate: () => require("./scripts/skills-migrate"),
  pull: () => require("./scripts/skills-pull"),
};

async function main(): Promise<void> {
  const [command, name] = process.argv.slice(2);
  if (command === "skills") {
    const script = name === undefined ? undefined : SKILL_SCRIPTS[name];
    if (script === undefined) {
      console.error(
        `Usage: nemo-qa-console skills ${Object.keys(SKILL_SCRIPTS).join("|")}`
      );
      process.exitCode = 2;
      return;
    }
    script();
    return;
  }
  const check = process.argv.includes("--check");
  if (check && optionValue(process.argv.slice(2), "--port") === null) {
    process.env.QA_CONSOLE_PORT = String(await freePort());
  }
  const settings = loadSettings();
  if (settings === null) {
    process.exitCode = 1;
    return;
  }
  const runners = createRunners(settings);
  const runnerProblems = runners.setUp();
  if (runnerProblems.length > 0) {
    printProblems(runnerProblems);
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(settings, runners),
    // The request middleware reads JSON bodies itself (after its checks); CI's uploads stream.
    { bodyParser: false, logger: ["error", "warn"] }
  );
  app.disable("x-powered-by");
  try {
    await app.listen(settings.port, settings.host);
  } catch (error) {
    process.exit(check ? 1 : await explainListenError(error, settings.port));
  }
  if (check) {
    const status = await askHealth(settings).catch((error: unknown) => {
      console.error(
        `✗ /api/health: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return 0;
    });
    await app.close();
    if (status === 200) {
      console.log(`Nemo (${settings.mode}) answers /api/health: ready`);
    } else if (status !== 0) {
      console.error(`✗ /api/health answered ${status}`);
    }
    process.exit(status === 200 && pluginsLoad() ? 0 : 1);
  }

  const manager = app.get(RunManager);
  const ci = app.get(CiSource);
  const ingest = app.get(IngestService);
  const hub = app.get(SseHub);
  const access = app.get<IAccessControl>(ACCESS);
  const recordings = app.get(Recordings);
  manager.restore();
  ci.start();
  ingest.start();
  console.log(`Nemo (${settings.mode}): ${settings.publicUrl}`);

  let stopping = false;
  const shutDown = (): void => {
    // A second signal while the runs are being stopped: no more waiting.
    if (stopping) {
      manager.killAll();
      access.close();
      process.exit(1);
    }
    stopping = true;
    // Recordings are the console's own browsers: they end with it, whatever the mode.
    recordings.stopAll();
    ci.stop();
    ingest.stop();
    void SHUTDOWNS[settings.mode](manager).finally(() => {
      access.close();
      hub.close();
      void app.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutDown);
  process.on("SIGTERM", shutDown);
}

void main();
