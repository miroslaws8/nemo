import fs from "node:fs";
import path from "node:path";
import { type DynamicModule, Global, Module } from "@nestjs/common";
import type { ITrackerKind } from "../../shared/types";
import { AuthorRuns } from "../authoring/author-runs";
import { AgentRuns } from "../agents/agent-runs";
import type { IRunFiles } from "../files/run-files";
import { IngestService } from "../ingest/service";
import { RunManager } from "../run-manager";
import { CiSource } from "../sources/bitbucket";
import { createTestStore } from "../tests/create-test-store";
import { loadE2eConfig } from "../../../engine/config";
import { buildEnvironment } from "../../../engine/environment";
import { E2E_ROOT } from "../../../engine/paths";
import { spawnRecorder } from "../recorder/recorder-process";
import { Recordings } from "../recorder/recordings";
import { logInFor } from "../sweep-runner";
import { MODEL_PROTOCOLS } from "../../../engine/ai/protocols";
import { resolveAiSettingsFrom } from "../../../engine/ai/settings";
import { SpendLedger } from "../agents/spend-ledger";
import { OpenAiRoute } from "../ai/openai-route";
import { ModelProxy } from "../ai/proxy";
import { RunTokens } from "../ai/run-tokens";
import type { IConsoleMode } from "../../shared/types";
import { createSkillStore } from "../skills/create-skill-store";
import type { ISkillStore } from "../skills/skill-stores";
import {
  OPENAI_ROUTE_TIMEOUT_MS,
  RECORDING_IDLE_MS,
  RECORDING_MAX_MS,
  RECORDING_TAB_GRACE_MS,
} from "../settings";
import { SseHub } from "../sse-hub";
import { IssueLedger } from "../trackers/issue-ledger";
import { IssueService } from "../trackers/issue-service";
import { TemplateStore } from "../trackers/template-store";
import { TrackerSetup } from "../trackers/tracker-setup";
import { createTrackers } from "../trackers/trackers";
import type {
  IAccessControl,
  IConsoleSettings,
  IRunners,
  ITracker,
  ITestStore,
  IWorkspace,
} from "../types";
import { createWorkspace } from "../workspaces/strategies";
import {
  ACCESS,
  RUN_FILES,
  RUNNERS,
  SETTINGS,
  SKILL_STORE,
  TEST_STORE,
  TRACKERS,
  WORKSPACE,
} from "./tokens";

// A server console's runs ask their models through it (the model proxy); a local console's runs use
// the developer's own keys, so it has none.
const AI_PROXIES: Record<
  IConsoleMode,
  (
    settings: IConsoleSettings,
    tokens: RunTokens
  ) => { url: string; tokens: RunTokens } | null
> = {
  local: () => null,
  server: (settings, tokens) => ({
    url: `http://127.0.0.1:${settings.port}`,
    tokens,
  }),
};

// The console's services, shared by every feature module. They are plain classes that know
// nothing of Nest; this module builds them from the console's settings (config.ts) in the order
// they need each other.

export interface ICoreParts {
  settings: IConsoleSettings;
  runners: IRunners;
  access: IAccessControl;
  runFiles: IRunFiles;
}

@Global()
@Module({})
export class CoreModule {
  static forRoot(parts: ICoreParts): DynamicModule {
    const { settings, runners, access, runFiles } = parts;
    return {
      module: CoreModule,
      providers: [
        { provide: SETTINGS, useValue: settings },
        { provide: RUNNERS, useValue: runners },
        { provide: ACCESS, useValue: access },
        { provide: RUN_FILES, useValue: runFiles },
        {
          provide: WORKSPACE,
          useFactory: () => createWorkspace(settings, runners),
        },
        { provide: SseHub, useFactory: () => new SseHub() },
        {
          provide: SKILL_STORE,
          useFactory: () => createSkillStore(settings),
        },
        {
          provide: TEST_STORE,
          useFactory: () => createTestStore(settings),
        },
        // One ledger for the console's AI (agent checks, AI work, both routes of the model
        // proxy): each instance keeps what it read, so two would each miss the other's spend.
        {
          provide: SpendLedger,
          useFactory: () => new SpendLedger(settings.stateDir),
        },
        {
          provide: AgentRuns,
          useFactory: (
            workspace: IWorkspace,
            skills: ISkillStore,
            ledger: SpendLedger
          ) => new AgentRuns(settings, runners, workspace, skills, ledger),
          inject: [WORKSPACE, SKILL_STORE, SpendLedger],
        },
        { provide: AuthorRuns, useFactory: () => new AuthorRuns() },
        {
          provide: RunManager,
          useFactory: (
            hub: SseHub,
            workspace: IWorkspace,
            agents: AgentRuns,
            authors: AuthorRuns,
            tests: ITestStore,
            tokens: RunTokens
          ) =>
            new RunManager(
              hub,
              workspace,
              runners,
              agents,
              authors,
              tests,
              AI_PROXIES[settings.mode](settings, tokens)
            ),
          inject: [
            SseHub,
            WORKSPACE,
            AgentRuns,
            AuthorRuns,
            TEST_STORE,
            RunTokens,
          ],
        },
        { provide: RunTokens, useFactory: () => new RunTokens() },
        // Recording a test on the live site: the console's own code (engine/scripts/record.ts) with
        // the console's shared session; its sign-in waits for the environment like a cleanup's.
        {
          provide: Recordings,
          useFactory: (workspace: IWorkspace, manager: RunManager) =>
            new Recordings({
              max: settings.recordingsMax,
              idleMs: RECORDING_IDLE_MS,
              maxMs: RECORDING_MAX_MS,
              graceMs: RECORDING_TAB_GRACE_MS,
              launch: (env, startPath) =>
                spawnRecorder(env, startPath, workspace.toolVariables()),
              logIn: (env) =>
                manager.withCleanupLock(env, () =>
                  logInFor(env, workspace.toolVariables(), "the recording")
                ),
              sessionMissing: (env) =>
                buildEnvironment(env).signsIn &&
                !fs.existsSync(
                  path.join(
                    workspace.toolVariables().E2E_AUTH_DIR ??
                      path.join(E2E_ROOT, ".auth"),
                    `${env}.json`
                  )
                ),
              baseUrl: (env) => buildEnvironment(env).baseUrl,
              audit: (entry) =>
                access.audit({
                  email: null,
                  role: null,
                  status: 200,
                  ...entry,
                }),
              now: () => Date.now(),
            }),
          inject: [WORKSPACE, RunManager],
        },
        {
          provide: ModelProxy,
          useFactory: (ledger: SpendLedger) =>
            new ModelProxy({
              settingsFor: (env, profile) =>
                resolveAiSettingsFrom(loadE2eConfig(), env, profile),
              keyOf: (variable) => process.env[variable]?.trim() ?? "",
              ledger,
              dailyUsd: () => settings.agents.dailyUsd,
              protocols: MODEL_PROTOCOLS,
            }),
          inject: [SpendLedger],
        },
        {
          provide: OpenAiRoute,
          useFactory: (ledger: SpendLedger) =>
            new OpenAiRoute({
              apiKey: () => settings.agents.apiKeys.openai ?? "",
              settingsFor: (env, profile) =>
                resolveAiSettingsFrom(loadE2eConfig(), env, profile),
              ledger,
              dailyUsd: () => settings.agents.dailyUsd,
              fetch,
              timeoutMs: OPENAI_ROUTE_TIMEOUT_MS,
            }),
          inject: [SpendLedger],
        },
        {
          provide: CiSource,
          useFactory: (hub: SseHub, manager: RunManager) =>
            new CiSource(hub, manager),
          inject: [SseHub, RunManager],
        },
        {
          provide: IngestService,
          useFactory: (manager: RunManager, ci: CiSource, hub: SseHub) =>
            new IngestService(manager, ci, hub, settings),
          inject: [RunManager, CiSource, SseHub],
        },
        {
          provide: TRACKERS,
          useFactory: () => createTrackers(settings.trackers),
        },
        {
          provide: TemplateStore,
          useFactory: () => new TemplateStore(settings.stateDir),
        },
        {
          provide: TrackerSetup,
          useFactory: (
            trackers: Map<ITrackerKind, ITracker>,
            templates: TemplateStore
          ) => new TrackerSetup(trackers, templates),
          inject: [TRACKERS, TemplateStore],
        },
        {
          provide: IssueService,
          useFactory: (
            trackers: Map<ITrackerKind, ITracker>,
            templates: TemplateStore,
            manager: RunManager
          ) =>
            new IssueService(
              trackers,
              templates,
              new IssueLedger(settings.stateDir),
              manager,
              settings.shareableUrl
            ),
          inject: [TRACKERS, TemplateStore, RunManager],
        },
      ],
      exports: [
        SETTINGS,
        RUNNERS,
        ACCESS,
        RUN_FILES,
        WORKSPACE,
        SKILL_STORE,
        TEST_STORE,
        SseHub,
        AgentRuns,
        AuthorRuns,
        RunManager,
        RunTokens,
        Recordings,
        ModelProxy,
        OpenAiRoute,
        CiSource,
        IngestService,
        TRACKERS,
        TemplateStore,
        TrackerSetup,
        IssueService,
      ],
    };
  }
}
