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
import { MODEL_PROTOCOLS } from "../../../engine/ai/protocols";
import { resolveAiSettingsFrom } from "../../../engine/ai/settings";
import { SpendLedger } from "../agents/spend-ledger";
import { OpenAiRoute } from "../ai/openai-route";
import { ModelProxy } from "../ai/proxy";
import { RunTokens } from "../ai/run-tokens";
import type { IConsoleMode } from "../../shared/types";
import { createSkillStore } from "../skills/create-skill-store";
import type { ISkillStore } from "../skills/skill-stores";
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
    // One ledger for every route of the model proxy: each instance keeps what it read.
    const proxyLedger = new SpendLedger(settings.stateDir);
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
        {
          provide: AgentRuns,
          useFactory: (workspace: IWorkspace, skills: ISkillStore) =>
            new AgentRuns(settings, runners, workspace, skills),
          inject: [WORKSPACE, SKILL_STORE],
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
        {
          provide: ModelProxy,
          useFactory: () =>
            new ModelProxy({
              settingsFor: (env, profile) =>
                resolveAiSettingsFrom(loadE2eConfig(), env, profile),
              keyOf: (variable) => process.env[variable]?.trim() ?? "",
              ledger: proxyLedger,
              dailyUsd: () => settings.agents.dailyUsd,
              protocols: MODEL_PROTOCOLS,
            }),
        },
        {
          provide: OpenAiRoute,
          useFactory: () =>
            new OpenAiRoute({
              apiKey: () => settings.agents.apiKeys.openai ?? "",
              settingsFor: (env, profile) =>
                resolveAiSettingsFrom(loadE2eConfig(), env, profile),
              ledger: proxyLedger,
              dailyUsd: () => settings.agents.dailyUsd,
              fetch,
            }),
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
