import type {
  Browser,
  BrowserContext,
  LaunchOptions,
  Locator,
  Page,
  TestDetailsAnnotation,
  TestInfo,
} from "@playwright/test";
import type { z } from "zod";
import type { ApiClient } from "../api-client";
import type { e2eConfigSchema, SKILL_CHANNELS } from "../config";
import type {
  liveEventSchema,
  liveTestSchema,
  NOTICE_KINDS,
  STEP_KINDS,
  stepAiSchema,
  yamlLocationSchema,
} from "../reporters/live-events";
import type {
  durationSchema,
  LOCATOR_KEYS,
  targetSchema,
  TEMPLATE_PARAM_TYPES,
} from "../schema";
import type { testListSchema } from "../mcp/project";
import type { runSummarySchema } from "../reporters/run-summary";
import type { skillFileSchema } from "../skill-schema";
import type { INLINE_SAFETIES } from "../inline-agent";
import type { aiCheckNoteSchema } from "../ai/check-note";
import type { agentNoteSchema } from "../hermes/agent-note";
import type { crystallizedNoteSchema } from "../crystallize/note";
import type { IHermesModel } from "../hermes/home.mts";
import type { IHermesUsage } from "../hermes/spend.mts";
import type { IEnding } from "../hermes/verdict.mts";
import type { judgeAnswerSchema } from "../ai/json-answer";
import type { agentLookSchema } from "../ai/author/agent-look";
import type { AI_PROTOCOLS, IAiSection } from "../ai/settings-schema";
import type { CHECK_DEVICES } from "../check/devices";
import type { CHECK_PROBLEM_KINDS } from "../check/problems";
import type { checkReportSchema } from "../check/report";
import type { checkBadgeSchema } from "../check/badge";
import type {
  recordedStepSchema,
  RECORDER_KEYS,
  recorderCommandSchema,
  recorderInputSchema,
  recorderMessageSchema,
} from "../recorder/protocol";

export type IE2eConfig = z.infer<typeof e2eConfigSchema>;
export type ICleanupPolicy = IE2eConfig["cleanup"]["on_pass"];

/** One line of a run's events.ndjson (engine/reporters/live-events.ts). */
export type ILiveEvent = z.infer<typeof liveEventSchema>;
type IWithoutStamp<TEvent> = TEvent extends unknown
  ? Omit<TEvent, "seq" | "ts">
  : never;
/** An event before the writer numbers and stamps it. */
export type ILiveEventPayload = IWithoutStamp<ILiveEvent>;
export type ILiveTest = z.infer<typeof liveTestSchema>;
export type IYamlLocation = z.infer<typeof yamlLocationSchema>;
export type IStepAi = z.infer<typeof stepAiSchema>;
export type IStepKind = (typeof STEP_KINDS)[number];
export type ISkillChannel = (typeof SKILL_CHANNELS)[number];
export type INoticeKind = (typeof NOTICE_KINDS)[number];
/** Tells the people watching the run about something (engine/notices.ts). */
export type INotify = (kind: INoticeKind, message: string) => void;

/** Files of one run (engine/run-dir.ts); null where the run does not write that file. */
export interface IRunPaths {
  runDir: string | null;
  htmlReport: string;
  jsonReport: string | null;
  junitReport: string | null;
  artifacts: string;
  events: string | null;
  shots: string | null;
  // Where each agent step's Hermes home, stream and session go (never served: its .env holds a
  // key while the step runs).
  agentSteps: string;
}

export interface IEnvironment {
  name: string;
  baseUrl: string;
  envPrefix: string;
  apiUrl: string | null;
  allowedTiers: string[] | null;
  // It has a QA account (`credentials`): its runs sign in first. Otherwise they run signed out.
  signsIn: boolean;
  // pnpm author may submit forms here (author_writes).
  authorWrites: boolean;
  // The Playwright device its tests run as (`device`, e.g. "Pixel 7"); null: a desktop browser.
  device: string | null;
  // Its folder under tests/ (`tests`); null: every test no other environment claims.
  testsFolder: string | null;
  guarded: boolean;
  // The branch a server QA console runs its tests from.
  branch: string;
  // Only a developer's machine reaches it: a server QA console leaves it out.
  localOnly: boolean;
  // The origin of its sign-in page (agent checks fill the password there); null: not set.
  loginOrigin: string | null;
  // Which version of a stored skill its agent checks run (skill_channel).
  skillChannel: ISkillChannel;
  // Which version of a stored test its runs take (test_channel).
  testChannel: ISkillChannel;
  storageStatePath: string;
  // The session cookie holding the API's Bearer token (api_token_cookie); null: cookies only.
  apiTokenCookie: string | null;
  // Where the login starts (login.path) and the submit button's name (login.submit; null: the
  // form's own submit button).
  loginPath: string;
  loginSubmit: string | null;
  // The path the app lands on once signed in (login.done); null: anywhere past the form.
  loginDone: string | null;
}

export interface IResolvedTier {
  name: string;
  workers: number;
  retries: number;
  needs: string[];
  readOnly: boolean;
}

export interface IRunSelection {
  environment: IEnvironment;
  profileName: string;
  tiers: IResolvedTier[];
  skippedTiers: string[];
  globalTimeoutMs: number;
}

export interface IJsonSchemaFile {
  path: string;
  content: string;
}

/** A file the repo keeps written from another (a skill's SKILL.md from its skill.yaml). */
export interface IGeneratedFile {
  path: string;
  content: string;
}

/** A Hermes skill as written: hermes/skills/<name>/skill.yaml (engine/skill-schema.ts). */
export type ISkillFile = z.infer<typeof skillFileSchema>;
/** What is wrong with a skill's checks: the message and where (the field's path). */
export interface ICheckIssue {
  message: string;
  path: (string | number)[];
}

/** What is wrong with a skill.yaml, and where (line and column null: the file as a whole). */
export interface ISkillProblem {
  severity: "error" | "warning";
  message: string;
  // The field it is about, as YAML keys and list indexes; [] for the file.
  path: IYamlNodePath;
  line: number | null;
  column: number | null;
}

/** A skill.yaml read: the skill and its SKILL.md once it has no errors, and every problem found. */
export interface ISkillParse {
  skill: ISkillFile | null;
  skillMd: string | null;
  problems: ISkillProblem[];
}

/**
 * A skill an agent step runs, as found: the repo's (hermes/skills), one the console placed, or
 * one built from the agent's part written in the test (engine/inline-agent.ts).
 */
export interface IFoundSkill {
  name: string;
  origin: "repo" | "store" | "inline";
  version: number | null;
  yaml: string;
  // The repo skill's folder, for its other files; null for a stored or inline one.
  folder: string | null;
}

export type IInlineSafety = (typeof INLINE_SAFETIES)[number];

/** An `agent` step's part written in the test: what to do, what fails it, its checks. */
export interface IInlineAgent {
  do: string | string[];
  fail_if?: string | string[];
  checks?: string[];
  safety: IInlineSafety;
  side_effects?: string;
  // Handed to the agent after the environment, as `{ skill, arguments }` hands a skill.
  arguments?: string;
}

export type IAgentSkillLookup = (name: string) => IFoundSkill | null;

export interface ICredentials {
  email: string;
  password: string;
}

export type IVariables = Record<string, unknown>;

export interface IInterpolationOptions {
  strict: boolean;
}

export type IDuration = z.infer<typeof durationSchema>;

export type ITarget = z.infer<typeof targetSchema>;

export type ILocatorKey = (typeof LOCATOR_KEYS)[number];

export type IUrlMatchKey = "contains" | "starts_with" | "matches";

export type ILocatorResolver = (
  scope: Page | Locator,
  value: string,
  target: ITarget
) => Locator;

export interface IStepModifiers {
  name?: string;
  when?: string;
  unless?: string;
}

/** Where a step was written: `file` is relative to the repo root, `label` is "file:line" for messages. */
export interface IStepLocation {
  file: string;
  line: number | null;
  label: string;
}

interface IStepNodeBase extends IStepModifiers {
  position: number;
  location: IStepLocation;
}

export interface IActionStep extends IStepNodeBase {
  kind: "action";
  keyword: string;
  args: unknown;
}

export interface ITemplateCallStep extends IStepNodeBase {
  kind: "template";
  template: string;
  args: unknown;
}

/** Runs `steps` again and again until `until` (a target, may hold ${…}) is visible. */
export interface IRepeatStep extends IStepNodeBase {
  kind: "repeat";
  until: unknown;
  max: number;
  steps: IStepNode[];
}

export type IStepNode = IActionStep | ITemplateCallStep | IRepeatStep;

export type ITemplateParamType = (typeof TEMPLATE_PARAM_TYPES)[number];

export interface ITemplateParam {
  name: string;
  type: ITemplateParamType;
  required: boolean;
  defaultValue: unknown;
  description: string | null;
}

export interface ITemplateSignature {
  name: string;
  file: string;
  title: string | null;
  description: string | null;
  params: ITemplateParam[];
}

export interface ITemplateDefinition extends ITemplateSignature {
  steps: IStepNode[];
}

/** A template file read and checked, before its steps are normalized. */
export interface IParsedTemplateFile {
  signature: ITemplateSignature;
  document: IYamlDocument;
  rawSteps: Record<string, unknown>[];
}

/** How a block of steps runs: its template params (null outside templates) and step numbering. */
export interface IStepFrame {
  params: IVariables | null;
  numberPrefix: string;
  callChain: string[];
}

export type IYamlNodePath = (string | number)[];

/** A place in a YAML text: 1-based line and column. */
export interface IYamlPosition {
  line: number;
  column: number;
}

export interface IYamlDocument {
  data: unknown;
  lineOf: (nodePath: IYamlNodePath) => number | null;
  /** Where a node starts, or (with `key`) the key of a mapping's entry; null when it is absent. */
  positionOf: (nodePath: IYamlNodePath, key?: string) => IYamlPosition | null;
  /** The field or list item at a place in the text ([] for none: the file as a whole). */
  pathAt: (line: number, column: number) => IYamlNodePath;
}

/** A YAML text read without throwing: its document, or its first syntax error. */
export type IYamlSource =
  | { document: IYamlDocument; error: null }
  | {
      document: null;
      error: { message: string; position: IYamlPosition | null };
    };

/** What step normalization needs to know about the file the steps come from. */
export interface INormalizeScope {
  file: string;
  document: IYamlDocument;
  templates: ReadonlyMap<string, ITemplateSignature>;
  declaredParams: ReadonlySet<string> | null;
}

/** One entry of a test file's `setup:` list. */
export interface ISetupCall {
  name: string;
  args: unknown;
}

export interface ITestCase {
  title: string;
  file: string;
  setup: ISetupCall[];
  timeoutMs: number;
  skip: boolean;
  only: boolean;
  steps: IStepNode[];
  variables: IVariables;
}

export interface ITestSuite {
  file: string;
  suite: string;
  tier: string;
  tags: string[];
  // The environments that run it (`environments` in the file); null: every one.
  environments: string[] | null;
  cases: ITestCase[];
  // A stored test that did not load: it runs as one test that fails with this; null: it loaded.
  loadError: string | null;
  // The store's version of a stored test; null: a repository file (or a working-tree store).
  storedVersion: number | null;
}

/** One test of the console's store, as a run gets it (E2E_STORED_TESTS, stored-tests.json). */
export interface IStoredTestEntry {
  // Its path under tests/, e.g. "demo/pricing.test.yaml".
  path: string;
  version: number | null;
}

// A kind of record the app's gateways know (nemo.plugins.ts → gateways), e.g. "order".
export type IResourceKind = string;

/** Something a test created; `id` null means "find it by its exact title" at cleanup. */
export interface ITrackedResource {
  kind: IResourceKind;
  id: number | null;
  title: string;
  url: string | null;
}

export interface IResourceRegistry {
  track: (resource: ITrackedResource) => void;
  list: () => readonly ITrackedResource[];
}

/** A record read back from the API, with what the deletion guard checks. */
export interface IOwnedRecord {
  kind: IResourceKind;
  id: number;
  title: string;
  ownerId: number | null;
  createdAt: Date | null;
  trashed: boolean;
}

/** How one kind of record is read, listed (the test user's own) and deleted. */
export interface IResourceGateway {
  kind: IResourceKind;
  fetch: (api: ApiClient, id: number) => Promise<IOwnedRecord | null>;
  listOwned: (api: ApiClient, ownerId: number) => Promise<IOwnedRecord[]>;
  remove: (api: ApiClient, record: IOwnedRecord) => Promise<void>;
}

export interface IDeletionOutcome {
  resource: ITrackedResource;
  record: IOwnedRecord | null;
  deleted: boolean;
  reason: string | null;
}

export type IAiProtocolName = (typeof AI_PROTOCOLS)[number];

/** One model of the `ai` section, by role (e.g. "fast"). */
export interface IAiModelSettings {
  protocol: IAiProtocolName;
  model: string;
  // Another server of the protocol (OpenRouter, Ollama, …); null: the protocol's own.
  baseUrl: string | null;
  // The variable holding its key; null: the server takes none.
  keyVariable: string | null;
  vision: boolean;
  usdPerMillion: { input: number; output: number };
  // Extra request-body fields for this model (ai.models.<role>.params).
  params: Record<string, unknown>;
}

/** What a model is sent: text and screenshots. */
export type IModelPart =
  | { type: "text"; text: string }
  | { type: "image"; png: Buffer };

/** A tool the model may call: its JSON Schema comes from a zod schema (z.toJSONSchema). */
export interface IModelTool {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

/** A tool call of a reply; `input` is the parsed JSON, or the raw text when it does not parse. */
export interface IModelToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** One message of a conversation with a model. */
export type IModelMessage =
  | { role: "user"; parts: IModelPart[] }
  | { role: "assistant"; text: string; toolCalls: IModelToolCall[] }
  | { role: "tool"; results: { callId: string; text: string }[] };

export interface IModelRequest {
  system: string;
  messages: IModelMessage[];
  // None: a plain answer (the judge).
  tools: IModelTool[];
  maxTokens: number;
  // A call that takes longer is given up (and counts as an error of its attempt).
  timeoutMs: number;
}

export interface IModelUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface IModelReply {
  text: string;
  toolCalls: IModelToolCall[];
  usage: IModelUsage;
  // The model declined to answer (a safety refusal): no answer to read.
  refused: boolean;
}

/** One way of talking to models (engine/ai/protocols/): OpenAI-compatible, Anthropic, …. */
export interface IModelProtocol {
  complete(
    settings: IAiModelSettings,
    apiKey: string | null,
    request: IModelRequest,
    fetchImpl?: typeof fetch
  ): Promise<IModelReply>;
}

/** A model's answer to an ai_check (engine/ai/json-answer.ts). */
export type IJudgeAnswer = z.infer<typeof judgeAnswerSchema>;
export type IVerdict = IJudgeAnswer["verdict"];
export type IRegion = IJudgeAnswer["regions"][number];

/** What the judge shows a model: the page as a user sees it, and as assistive tech reads it. */
export interface IEvidence {
  png: Buffer;
  aria: string;
  url: string;
  // Where the screenshot starts on the page, in CSS pixels (0: the top).
  top: number;
  // The text the capture was centred on (the model's look_at), and whether the page has it.
  focus: { text: string; found: boolean } | null;
}

/** One look by one model; `error` when it gave no answer (provider error, no key, budget). */
export interface IJudgeAttempt {
  model: string;
  // The text this look was centred on (an earlier answer's look_at); null: the page's top.
  lookedAt: string | null;
  answer: IJudgeAnswer | null;
  error: string | null;
}

export type IJudgementOutcome = IVerdict | "not_judged";

/** What an ai_check notes on its test (engine/ai/check-note.ts). */
export type IAiCheckNote = z.infer<typeof aiCheckNoteSchema>;

/** The judge's decision on an ai_check, with every attempt that led to it. */
export interface IJudgement {
  outcome: IJudgementOutcome;
  final: IJudgeAnswer | null;
  attempts: IJudgeAttempt[];
}

/** A role's model, ready to call (engine/ai/client.ts). */
export interface IModelClient {
  readonly role: string;
  readonly model: string;
  complete(request: IModelRequest): Promise<IModelReply>;
}

/** What a run's AI calls cost so far, shared by its workers (engine/ai/spend.ts). */
export interface IRunSpend {
  total(): number;
  add(usd: number, model: string): void;
}

export interface IJudgeSettings {
  model: string;
  escalateTo: string | null;
  minConfidence: number;
  retries: number;
  blocking: boolean;
}

/** The `agent` step's Hermes (ai.agent): its model's role, its turns and how long it may take. */
export interface IAgentStepSettings {
  model: string;
  maxTurns: number;
  timeCapMs: number;
}

/** The AI settings of one run (engine/ai/settings.ts); null where AI is off. */
export interface IAiSettings {
  models: Record<string, IAiModelSettings>;
  judge: IJudgeSettings;
  budgetUsdPerRun: number;
  // pnpm author's settings; null: no `ai.author` section.
  author: IAuthorSettings | null;
  // The agent step's settings; null: no `ai.agent` section (agent steps do not run).
  agent: IAgentStepSettings | null;
}

/** What an agent step notes on its test (engine/hermes/agent-note.ts). */
export type IAgentNote = z.infer<typeof agentNoteSchema>;

/** Everything one agent step's Hermes is run with (engine/hermes/step.ts). */
export interface IAgentStepPlan {
  // The `hermes` command (QA_HERMES, else hermes on the PATH).
  hermes: string;
  // The step's own folder: its Hermes home (home/), the skill it reads, its stream.
  dir: string;
  skill: IFoundSkill;
  // The skill's SKILL.md as rendered for a test's own browser ("attached").
  skillMd: string;
  query: string;
  model: IHermesModel;
  // The model's key (or the console's run token): only ever in the step's .hermes/.env.
  key: string;
  cdpUrl: string;
  maxTurns: number;
  timeCapMs: number;
  // How long past the time cap Hermes gets before it is killed.
  graceMs: number;
  // QA_<P>_URL and QA_DATA_PREFIX, for the skill.
  variables: Record<string, string>;
  // The project's hermes/skills (the skills Hermes may load) and the package's hermes/ (the files
  // every skill shares: SHARED_FILES).
  skillsFolder: string;
  sharedFolder: string;
  usdPerMillion: { input: number; output: number };
  // Called once the chat ended on its own, before its gateway stops (which closes what Hermes
  // opened): the step reads the tabs Hermes left there. Not called after a stop (time cap, kill).
  chatEnded: () => Promise<void>;
  // What the step may spend (the run's budget left): Hermes is stopped once what it has spent so
  // far reaches it. null: no limit.
  budgetUsd: number | null;
  // The run's tracking folder (E2E_HERMES_TRACKING): the step lists its chat there for the
  // process that started the run. null: none.
  tracking: string | null;
  // How often what Hermes has spent is read while it runs (default 1 s).
  meterEveryMs?: number;
}

/** What came of one agent step's Hermes. */
export interface IAgentStepResult {
  ending: IEnding;
  // Why it did not pass, first the one the step fails with.
  errors: string[];
  // Hermes's answer (blanked).
  report: string;
  // The verdicts the agent recorded for the skill's checks (image: the check's screenshot file).
  checks: IStepAi[];
  // The screenshots it saved, as absolute paths.
  screenshots: string[];
  usage: IHermesUsage | null;
  // The stream-json Hermes printed, blanked.
  streamFile: string;
}

/** A step's `hermes chat` as its run's tracking folder lists it (engine/hermes/tracked.ts). */
export interface ITrackedHermes {
  // Its process group (the chat is its leader).
  pid: number;
  hermesHome: string;
  // What it has spent so far, in US dollars (its Hermes home's sessions).
  spentUsd: number;
  ended: boolean;
}

/** A running agent step's Hermes, as its test's teardown can stop it. */
export interface IHermesHandle {
  // Ends the chat (its process group), removes the key file, stops the home's gateway.
  kill(): void;
  hermesHome: string;
}

/** The agent steps' Hermes processes of one test: whatever still runs at its end is killed. */
export interface IHermesProcesses {
  add(handle: IHermesHandle): void;
  forget(handle: IHermesHandle): void;
  killAll(): void;
}

/** A step the test author kept: it worked; `submits` when it sent a form (it writes data). */
export interface IAuthorStep {
  keyword: string;
  args: unknown;
  submits: boolean;
}

/** What the skill writer is told (engine/ai/skill-writer.ts). */
export interface ISkillWriterInput {
  description: string;
  fields: { field: string; required: boolean; description: string }[];
  // A skill.yaml to show the shape.
  example: string;
  environments: string[];
  // The problems of the last answer (a retry); none the first time.
  problems: string[];
  // The last answer's skill.yaml (a retry): the model fixes it, not a new one blind.
  previous: string | null;
}

/** pnpm author's command line (engine/ai/author/verify.ts). */
export interface IAuthorArgs {
  // null: E2E_ENV, else staging.
  environment: string | null;
  goal: string;
  verify: number;
  save: boolean;
}

/** The writes a step made, seen on the network (engine/ai/author/page-guards.ts). */
export interface IWriteWatch {
  begin(): void;
  // "POST /save" for each write since begin().
  end(): string[];
  // When each request this watch aborted was aborted (epoch ms).
  blockedAt(): number[];
  // "POST https://api.other.test/submit" for each request since begin() that is not a read, not
  // the app's write and not telemetry (a newsletter widget's API, a beacon).
  elsewhere(): string[];
  // Takes the watch off the page: requests go out as before.
  stop(): Promise<void>;
}

/** What `work` came to under withWritesBlocked: its value, the writes aborted and when. */
export interface IGuardedRun<T> {
  value: T;
  // "POST /save" for each write of the app the guard aborted.
  writes: string[];
  // What else it aborted that was not a read nor telemetry, by origin and path (another site's
  // API, a beacon): a crystallized test must not send it either.
  elsewhere: string[];
  blockedAt: number[];
}

export interface IWriteWatchOptions {
  now?: () => number;
  // Paths whose POSTs only read (a search endpoint): sent, and not writes. Never one that also
  // writes (a GraphQL endpoint carries mutations through the same POST).
  letThrough?: RegExp[];
}

/** The YAML test the author wrote (engine/ai/author/draft.ts). */
export interface IAuthorDraft {
  yaml: string;
  slug: string;
  // smoke, regression, or the agent tier when it ends with the agent's look.
  tier: string;
  submitsForm: boolean;
}

/** What the author's `agent_look` asks the agent to look at (the draft's last step, inline). */
export type IAuthorAgentLook = z.infer<typeof agentLookSchema>;

/** One tool call of the author and what came of it. */
export interface IAuthorTurn {
  tool: string;
  input: unknown;
  ok: boolean;
  result: string;
}

export interface IAuthorResult {
  outcome: "done" | "impossible" | "incomplete";
  summary: string;
  kept: IAuthorStep[];
  turns: IAuthorTurn[];
  // The agent step the draft ends with (agent_look; not run while walking); null: none.
  agentLook: IAuthorAgentLook | null;
}

/** What a tool call of an agent came to: the text the model reads, and `end` to stop the loop. */
export interface IAgentToolAnswer<TEnd> {
  ok: boolean;
  text: string;
  end: TEnd | null;
}

/** What the shared agent loop (engine/ai/agent/loop.ts) is given. */
export interface IAgentLoopDeps<TEnd> {
  client: IModelClient;
  system: string;
  tools: IModelTool[];
  // The text shown with the first look at the page.
  firstIntro: string;
  observe: () => Promise<IEvidence>;
  handle: (toolCall: IModelToolCall) => Promise<IAgentToolAnswer<TEnd>>;
  maxActions: number;
  // What the loop ends with when it stops on its own: the limit, a model error, no tools.
  endWith: (reason: string) => TEnd;
  // Every look the model is shown, the first included.
  afterObserve?: (evidence: IEvidence) => void;
}

export interface IAgentLoopResult<TEnd> {
  end: TEnd;
  turns: IAuthorTurn[];
}

/** What the author loop is given: the model, a look at the page, and a way to run a step. */
export interface IAuthorDeps {
  client: IModelClient;
  observe: () => Promise<IEvidence>;
  // Runs the step (guards first): the error, or null; and whether it submitted a form.
  // `stop`: the case cannot go on (the step left the site) and ends impossible.
  act: (step: { keyword: string; args: unknown }) => Promise<{
    error: string | null;
    submits: boolean;
    stop: string | null;
  }>;
  maxActions: number;
  // Whether agent_look is offered (ai.agent, and a tier with agent: true the environment allows).
  agentLook: boolean;
}

export interface IAuthorSettings {
  model: string;
  maxActions: number;
  avoid: string[];
  // Telemetry paths whose POSTs are not writes (ai.author.ignore_writes).
  ignoreWrites: RegExp[];
}

/** How far a page reaches past the window's right edge (expect_fits_width). */
export interface IOverflow {
  excess: number;
  culprit: string | null;
}

export interface IQaUser {
  id: number;
}

/** engine/ci/wait-for-deploy.ts: the expected build serves, a newer one already serves, or neither in time. */
export type IReadyOutcome = "ready" | "superseded" | "timeout";

export type IDeployTargetName = "frontend" | "api";

export interface IDeployTarget {
  name: IDeployTargetName;
  url: string;
  expectedBuild: string | null;
}

export interface IBuildProbe {
  reachable: boolean;
  build: string | null;
}

export interface IReadyReport {
  outcome: IReadyOutcome;
  environment: string;
  expected: Partial<Record<IDeployTargetName, string>>;
  served: Partial<Record<IDeployTargetName, string | null>>;
  waitedSeconds: number;
}

/** The part of Playwright's JSON report that engine/ci/notify-slack.mts reads. */
export interface IReportAnnotation {
  type: string;
  description?: string;
}

export interface IReportResult {
  status: string;
  error?: { message?: string };
  annotations?: IReportAnnotation[];
}

export interface IReportTest {
  status: string;
  annotations?: IReportAnnotation[];
  results: IReportResult[];
}

export interface IReportSpec {
  title: string;
  tests: IReportTest[];
}

export interface IReportSuite {
  specs?: IReportSpec[];
  suites?: IReportSuite[];
}

export interface IJsonReport {
  stats: {
    expected: number;
    unexpected: number;
    flaky: number;
    skipped: number;
  };
  suites: IReportSuite[];
}

export interface IFailedTest {
  title: string;
  file: string | null;
  error: string;
}

export interface ISweepOptions {
  environmentName: string;
  olderThan: IDuration | null;
  /** Only the data of this run (titles "<data_prefix><run id> …"), whatever its age. */
  runId: string | null;
  apply: boolean;
  /** Print one JSON object (for the console) instead of text. */
  json: boolean;
}

/** Which of the test user's records a sweep is about, and how to say so. */
export interface ISweepSelection {
  label: string;
  matches: (record: IOwnedRecord) => boolean;
}

/** A record a sweep would delete, as it is printed (dates as ISO strings). */
export interface ISweepCandidate
  extends Omit<IOwnedRecord, "ownerId" | "createdAt"> {
  createdAt: string | null;
}

/** What a sweep found and did; printed as text, or as JSON with --json. */
export interface ISweepReport {
  environment: string;
  userId: number | null;
  dataPrefix: string;
  selection: string;
  candidates: ISweepCandidate[];
  applied: boolean;
  outcomes: string[];
  refusal: string | null;
}

/** A request of the page that the API refused with 429, its rate limit (see engine/rate-limit.ts). */
export interface IRateLimitHit {
  /** e.g. "GET /api/orders" */
  request: string;
  /** When the API takes requests again (epoch ms). */
  retryAt: number;
  /** When the 429 came (epoch ms). */
  at: number;
}

/** What went wrong during a test from a user's point of view (see engine/error-monitor.ts). */
/** One thing the error monitor saw: what a user saw (ui), an API error, or leaving the app. */
export interface IMonitorRecord {
  text: string;
  // Epoch ms when it was seen.
  at: number;
  kind: "ui" | "api" | "page" | "site" | "console";
}

export interface IErrorMonitor {
  errors: () => readonly string[];
  /** Drops error toasts and alerts seen within windowMs after any of `times`; how many it dropped. */
  excuseUiErrorsAfter: (times: readonly number[], windowMs: number) => number;
  /** 429s since the last goto: the run's pace, not app errors, but they explain a wrong page. */
  rateLimitHits: () => readonly IRateLimitHit[];
  clearRateLimitHits: () => void;
}

export interface IRunContext {
  page: Page;
  api: ApiClient;
  resources: IResourceRegistry;
  errorMonitor: IErrorMonitor;
  environment: IEnvironment;
  testInfo: TestInfo;
  variables: IVariables;
  aiCheckCount: number;
  // What the test did so far, one line per step (the AI judge reads it).
  stepLog: string[];
  // The run's AI (engine/ai/); null where AI is off.
  ai: IAiRunContext | null;
  // The test's browser's remote-debugging port (a test whose steps use `agent`); null: none.
  cdpPort: number | null;
  // Agent steps run so far in this attempt: names their folders and attachments (agent-<n>-…).
  agentStepCount: number;
  // The Hermes of a running agent step, killed when the test ends (a timeout, a Stop).
  hermesProcesses: IHermesProcesses;
}

/** The AI of one worker: the settings, the judge's models and the run's spend. */
export interface IAiRunContext {
  settings: IAiSettings;
  primary: IModelClient;
  escalation: IModelClient | null;
  // What the run's AI spent so far (every worker's): agent steps add their Hermes's cost.
  spend: IRunSpend;
}

export interface IE2eTestFixtures {
  api: ApiClient;
  resources: IResourceRegistry;
  errorMonitor: IErrorMonitor;
  // The agent browser's remote-debugging port (a test whose steps use `agent`); null for other tests.
  cdpPort: number | null;
  // Agent steps' Hermes processes, killed at the test's end.
  hermesProcesses: IHermesProcesses;
}

/** A Chromium of a test's own whose remote-debugging port answers for it (engine/agent-browser.ts). */
export interface IAgentBrowser {
  browser: Browser;
  port: number;
}

/** The browser a draft's verification opens its contexts in (engine/ai/author/verify.ts). */
export interface IVerificationBrowser<TBrowser> {
  browser: TBrowser;
  // The agent browser's port when the draft has an agent step; null: the run's own browser.
  cdpPort: number | null;
  // Closes the agent browser it launched; leaves the run's own browser alone.
  close(): Promise<void>;
}

/** How the worker's browser is launched: the agent browser is launched the same way. */
export interface IAgentBrowserLaunch {
  launchOptions: LaunchOptions;
  headless: boolean;
  channel: string | undefined;
}

/** A YAML test's Playwright details (engine/step-tree.ts `caseDetails`). */
export interface ICaseDetails {
  tag: string[];
  annotation: TestDetailsAnnotation[];
}

/** Fixtures the engine's own fixtures share: the agent browser, launched for agent-step tests only. */
export interface IE2eAgentFixtures {
  agentBrowser: IAgentBrowser | null;
}

export interface IE2eWorkerFixtures {
  // Asked of the API once per worker, and only when a test has data to delete.
  qaUser: () => Promise<IQaUser>;
}

export interface IStepDefinition<TArgs> {
  keyword: string;
  schema: z.ZodType<TArgs>;
  // Steps that register data for cleanup may not be used in a read-only tier.
  createsData?: boolean;
  // Steps that only look at the page (no click, typing or data), so running them twice changes
  // nothing: the runner may run them again after the API rate limit (see runSteps).
  observesOnly?: boolean;
  // Never run again after the API rate limit, even right after a goto (a walk would be paid twice).
  neverReplay?: boolean;
  describe: (args: TArgs) => string;
  run: (args: TArgs, context: IRunContext) => Promise<void>;
}

export interface IRegisteredStep {
  keyword: string;
  schema: z.ZodType;
  createsData: boolean;
  observesOnly: boolean;
  neverReplay: boolean;
  describe: (args: unknown) => string;
  run: (args: unknown, context: IRunContext) => Promise<void>;
}

/** `creates` setups write data, so read-only tiers may not use them. */
export type ISetupMode = "creates" | "readonly";

export interface ISetupDefinition<TParams> {
  name: string;
  mode: ISetupMode;
  params: z.ZodType<TParams>;
  run: (params: TParams, context: IRunContext) => Promise<void>;
}

export interface IRegisteredSetup {
  name: string;
  mode: ISetupMode;
  params: z.ZodType;
  run: (args: unknown, context: IRunContext) => Promise<void>;
}

/** What a project's own sign-in gets (nemo.plugins.ts → signIn): the login page, its environment, the account. */
export interface ISignInArgs {
  page: Page;
  environment: IEnvironment;
  credentials: ICredentials;
}

/** The app's code a project gives the engine (nemo.plugins.ts); each part empty when it has none. */
export interface IPlugins {
  setups: IRegisteredSetup[];
  gateways: IResourceGateway[];
  steps: IRegisteredStep[];
  testUserId: ((api: ApiClient) => Promise<number>) | null;
  signIn: ((args: ISignInArgs) => Promise<void>) | null;
  // The plugin file, relative to the project; null: the project has none.
  file: string | null;
}

/** What a nemo.plugins.ts exports: any of the parts. */
export type IPluginParts = Partial<Omit<IPlugins, "file">>;

export type ITestBody = (
  fixtures: IE2eTestFixtures & { page: Page },
  testInfo: TestInfo
) => Promise<void>;

/** What `pnpm onboard` asks for an environment of e2e.config.yaml (engine/onboard/). */
export interface INewEnvironment {
  base_url: string;
  api_url?: string;
  credentials?: string;
  login?: { path: string; submit: string; done: string };
  guarded?: true;
  ai?: false;
}

/** The outcome of running a command for the setup wizard. */
export interface ICommandResult {
  ok: boolean;
  /** The last lines of what it printed, for a failure message. */
  tail: string;
}

/** An API-key variable of ai.models that .env does not set (engine/onboard/ai-keys.ts). */
export interface IMissingAiKey {
  variable: string;
  /** The ai.models roles that use it. */
  roles: string[];
}

export const ONBOARD_SECTION_IDS = [
  "tools",
  "browser",
  "env-file",
  "environments",
  "ai-keys",
  "console",
  "hermes",
  "finish",
] as const;
export type IOnboardSectionId = (typeof ONBOARD_SECTION_IDS)[number];

/** One part of `pnpm onboard`; "stop" ends the wizard (e.g. a missing tool). */
export interface IOnboardSection {
  title: string;
  run: () => Promise<"continue" | "stop">;
}

/** A point in the recorder's viewport, in CSS pixels. */
export interface IPointCss {
  x: number;
  y: number;
}

/** What the recorder learnt about a picked element, to choose its locator from. */
export interface IElementFacts {
  testid: string | null;
  role: string | null;
  name: string | null;
  label: string | null;
  placeholder: string | null;
  text: string | null;
  css: string;
  tag: string;
  secret: boolean;
  textField: boolean;
}

/** What the page knows of an element: everything but its role and accessible name. */
export type IPageFacts = Omit<IElementFacts, "role" | "name">;

/** What the page-side facts reader needs: the longest text kept, the inputs one does not type into. */
export interface IPageFactsSettings {
  textMaxLength: number;
  nonTextInputTypes: string[];
}

/** A picked element: the locator that matches exactly it, and what a recorded step needs. */
export interface IPicked {
  target: ITarget;
  fragile: boolean;
  words: string;
  secret: boolean;
  textField: boolean;
  text: string | null;
}

/** A key the recorder's screen may press. */
export type IRecorderKey = (typeof RECORDER_KEYS)[number];
/** The person's input to a recording (engine/recorder/protocol.ts). */
export type IRecorderInput = z.infer<typeof recorderInputSchema>;
/** A line on the recorder's stdin: an input, or stop. */
export type IRecorderCommand = z.infer<typeof recorderCommandSchema>;
/** A step the recorder recorded (its keyword, arguments and comment). */
export type IRecordedStep = z.infer<typeof recordedStepSchema>;
/** A line on the recorder's stdout. */
export type IRecorderMessage = z.infer<typeof recorderMessageSchema>;

/** What a recording session opens: where, from which path, and which POSTs are not writes. */
export interface IRecorderOptions {
  environment: IEnvironment;
  // A path on the site (SITE_PATH), the first recorded `goto`.
  startPath: string;
  // Telemetry paths whose POSTs are not writes (ai.author.ignore_writes).
  ignoreWrites: RegExp[];
  // A step has settled once no request has been in flight this long (default 500 ms)…
  settleMs?: number;
  // …or this long after it was taken, whichever comes first (default 3000 ms).
  settleCapMs?: number;
}

/** One command of the CLI `nemo` (engine/cli/commands.ts). */
export interface ICliCommand {
  summary: string;
  // Whether it works in a project (nemo.config.yaml here or above): every command but init and
  // check; a function when its arguments decide (`report --dir` needs none).
  needsProject: boolean | ((argv: readonly string[]) => boolean);
  run: (argv: string[]) => Promise<number>;
}

/** A program the CLI starts with its output on the terminal: Playwright, a script. */
export interface IProcessCommand {
  program: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** "ignore": the command reads nothing from this terminal (default: it shares it). */
  stdin?: "inherit" | "ignore";
}

/** Starts a command and resolves with its exit code; tests pass a fake one. */
export type ISpawner = (command: IProcessCommand) => Promise<number>;

/** A nemo-qa-console a project installed (`nemo console` runs it when its version is nemo-qa's). */
export interface IInstalledConsole {
  root: string;
  version: string;
}

/** The package manager a project uses (nemo init adds nemo-qa with it). */
export type IPackageManager = "npm" | "pnpm" | "yarn";

/** The environment `nemo init` asks for (its wizard), written into the new nemo.config.yaml. */
export interface IInitEnvironment {
  name: string;
  settings: INewEnvironment;
  // QA_* variables for .env (the account's email and password).
  secrets: ReadonlyMap<string, string>;
}

/** What `nemo init` writes. */
export interface IInitOptions {
  // Copy the demo project (examples/demo) instead of the starter config and test.
  example: boolean;
  ci: "github" | "bitbucket" | null;
  packageManager: IPackageManager;
  // The wizard's environment; null: a placeholder staging environment (--yes).
  environment: IInitEnvironment | null;
}

/** The files `nemo init` wrote and the ones it left as they were, relative to the project. */
export interface IInitResult {
  written: string[];
  skipped: string[];
}

/** How the CLI runs (engine/cli.ts): its commands, the project lookup and its output; tests pass fakes. */
export interface ICliOptions {
  commands: Record<string, ICliCommand>;
  // The project's root for this cwd, or null: outside a project.
  findProject: () => string | null;
  print: (text: string) => void;
  printError: (text: string) => void;
}

/** Where the starter files come from: the package's, or a test's. */
export interface IInitSources {
  // The starter templates (config.yaml, plugins.ts, env.example).
  starter: string;
  // The demo project --example copies.
  example: string;
  // The CI workflows --ci writes (github/, bitbucket/).
  ci: string;
}

// nemo check (engine/check/): one command against any site, no config.

/** A device nemo check runs the pages on: a profile of the project it generates. */
export type ICheckDevice = (typeof CHECK_DEVICES)[number];

/** `nemo check <url>`'s options, checked (engine/check/options.ts). */
export interface ICheckOptions {
  // The start page, an http(s) URL.
  url: string;
  // The start page and up to pages - 1 more.
  pages: number;
  // The Playwright device of the phone run.
  phoneDevice: string;
  // The runs, in order: desktop then phone, unless --no-desktop / --no-phone.
  devices: ICheckDevice[];
  ai: boolean;
  // --save <dir>: where the generated project is written; null: nowhere.
  save: string | null;
  // --json <file> / --markdown <file>: the outcome for machines and for a pull request's comment.
  json: string | null;
  markdown: string | null;
  // --report-url <url>: where the HTML reports can be opened (the Markdown links it); null: no link.
  reportUrl: string | null;
  // --report <file.html>: one self-contained HTML page with every page's screenshot.
  report: string | null;
  // --badge <file> / --badge-svg <file>: the outcome as a shields.io endpoint JSON and as an SVG.
  badge: string | null;
  badgeSvg: string | null;
  keep: boolean;
  open: boolean;
}

/** A model provider `nemo check --ai` uses when its key is set (engine/check/ai.ts). */
export interface ICheckAiProvider {
  // The QA_* variable holding its key.
  key: string;
  protocol: (typeof AI_PROTOCOLS)[number];
  model: string;
  usd_per_million: { input: number; output: number };
}

/** A link on the start page: its address as written, and whether it sits in the navigation. */
export interface IFoundLink {
  href: string;
  inNavigation: boolean;
}

/** A page discovery dropped because it redirects to another origin. */
export interface IOffSitePage {
  path: string;
  target: string;
}

/** What discovery found: the origin the start page landed on and the pages to check (paths). */
export interface ICheckSite {
  baseUrl: string;
  pages: string[];
  offSite: IOffSitePage[];
}

/** What a device brings to the project nemo check generates (engine/check/project.ts). */
export interface ICheckDeviceProject {
  tier: string;
  tierDescription: string;
  profileDescription: string;
  file: string;
  suite: (phoneDevice: string) => string;
  // The device its profile names; null: the environment's (a desktop screen).
  profileDevice: (phoneDevice: string) => string | null;
  // The steps after `goto`, besides the AI question.
  checks: Record<string, unknown>[];
}

/** What the project nemo check generates is made of. */
export interface ICheckProjectInput {
  site: ICheckSite;
  devices: readonly ICheckDevice[];
  phoneDevice: string;
  // The `ai` section (--ai with a key); null: no AI and no ai_check steps.
  ai: IAiSection | null;
}

/** What kind of thing went wrong on a page (engine/check/problems.ts). */
export type ICheckProblemKind = (typeof CHECK_PROBLEM_KINDS)[number];

/** One thing wrong on a page, in plain words. */
export interface ICheckProblem {
  kind: ICheckProblemKind;
  message: string;
}

/** The outcome of one page on one device. */
export interface ICheckResult {
  device: ICheckDevice;
  path: string;
  outcome: "passed" | "failed" | "not-run";
  // The first problem in plain words; null when it passed.
  problem: string | null;
  // Every problem (the error check's list split); [] when it passed.
  problems: ICheckProblem[];
  // The page's screenshot as the test ended (a file), when the run took one.
  screenshot: string | null;
}

/** What `nemo check --json` writes (engine/check/report.ts). */
export type ICheckReport = z.infer<typeof checkReportSchema>;

/** What `nemo check --badge` writes: a shields.io endpoint (engine/check/badge.ts). */
export type ICheckBadge = z.infer<typeof checkBadgeSchema>;

/** What the one-file HTML report of nemo check shows (engine/check/html.ts). */
export interface ICheckHtmlInput {
  report: ICheckReport;
  // When it was checked (ISO 8601).
  checkedAt: string;
  // The screenshots as JPEG data URIs, by screenshotKey(device, path).
  screenshots: ReadonlyMap<string, string>;
}

/** What every report of nemo check says, whatever the outcome. */
export interface ICheckReportContext {
  version: string;
  url: string;
  devices: readonly ICheckDevice[];
  phoneDevice: string;
  reportUrl: string | null;
}

/** The parts of Playwright's JSON report nemo check reads. */
export interface IJsonReportResult {
  errors: { message?: string | undefined }[];
  attachments: {
    name: string;
    contentType: string;
    path?: string | undefined;
  }[];
}

export interface IJsonReportTest {
  status: string;
  results: IJsonReportResult[];
}

export interface IJsonReportSpec {
  title: string;
  tests: IJsonReportTest[];
}

export interface IJsonReportSuite {
  specs: IJsonReportSpec[];
  suites: IJsonReportSuite[];
}

// nemo agent (engine/agent-cmd/): the AI agent on any site, in one command.

/** `nemo agent <url> "<task>"`'s options, checked (engine/agent-cmd/options.ts). */
export interface IAgentCmdOptions {
  // The start page as given (an http(s) URL); the site is its origin.
  url: string;
  baseUrl: string;
  // The path the test opens first: --path, else the URL's own (with its query).
  path: string;
  // What the agent does: its inline step's `do`.
  task: string;
  // The Playwright device it runs as; null: --desktop (the engine's desktop screen).
  device: string | null;
  // --fail-if and --check, in order; [] when none is given.
  failIf: string[];
  checks: string[];
  // --model: a model id nemo agent knows the price of; null: the provider's default.
  model: string | null;
  budgetUsd: number;
  // --max-turns: Hermes's turns (its max_turns).
  maxTurns: number;
  report: string | null;
  save: string | null;
  keep: boolean;
  // --crystallize: turn what the agent did into a YAML test, verified; and the file it names.
  crystallize: boolean;
  crystallizeFile: string | null;
  // nemo mcp: the call's folder, where the test goes (its nemo-crystallized/), whatever project
  // is around; null: the command line's rules.
  crystallizeFolder: string | null;
}

/** A model provider nemo agent runs Hermes with (engine/agent-cmd/models.ts): a row, never an `if`. */
export interface IAgentProvider {
  protocol: (typeof AI_PROTOCOLS)[number];
  // The QA_* variable the generated config names (and the run gets the key in).
  variable: string;
  // The provider's own variable, read when the QA_* one is not set (OPENAI_API_KEY, …).
  alias: string;
  defaultModel: string;
  // The models it runs, with their list prices (USD per million tokens), for the spend and budget.
  models: Readonly<Record<string, { input: number; output: number }>>;
}

/** The model a run of nemo agent uses, and the key it found (never written anywhere). */
export interface IAgentModelChoice {
  provider: IAgentProvider;
  model: string;
  usdPerMillion: { input: number; output: number };
  key: string;
}

/** What the project nemo agent generates is made of (engine/agent-cmd/project.ts). */
export interface IAgentProjectInput {
  options: IAgentCmdOptions;
  provider: IAgentProvider;
  model: string;
  usdPerMillion: { input: number; output: number };
}

/** Where nemo agent's Hermes comes from (engine/agent-cmd/hermes.ts). */
export type IHermesResolution =
  | { kind: "found"; binary: string; source: string }
  | { kind: "install"; home: string }
  | { kind: "unavailable"; reason: string };

/** What resolving Hermes looks at: the machine, injected so unit tests use a fake one. */
export interface IHermesProbes {
  platform: NodeJS.Platform;
  // The absolute path of `command` when it is a runnable file (a path, or a name on env's PATH).
  runnable: (command: string, env: NodeJS.ProcessEnv) => string | null;
  // `python3 --version`'s output; null when there is no python3.
  pythonVersion: (env: NodeJS.ProcessEnv) => string | null;
}

/** How a run of nemo agent ended: its exit code is AGENT_EXIT_CODES[verdict]. */
export type IAgentVerdict = "pass" | "fail" | "error" | "review";

/** A screenshot the agent took: its file name and where it is. */
export interface IAgentScreenshot {
  name: string;
  file: string;
}

/** What nemo agent tells of one run (engine/agent-cmd/outcome.ts). */
export interface IAgentOutcome {
  verdict: IAgentVerdict;
  // Why, in plain words: the fail_if that hit, "nothing in fail_if happened", what kept it from running.
  reason: string;
  checks: IStepAi[];
  // The agent's other findings and the engine's notes (blocked writes, stray tabs).
  notes: string[];
  report: string | null;
  model: string | null;
  spendUsd: number | null;
  screenshots: IAgentScreenshot[];
}

/** One step the agent took, as the console shows it: its title, and its error when it failed. */
export interface IAgentStepLine {
  title: string;
  // Why it failed, in words (the tool's JSON `error`, paths short); null: it did not fail.
  error: string | null;
  // A later step had the same title: the agent tried it again.
  retried: boolean;
}

/** What the one-file HTML report of nemo agent shows (engine/agent-cmd/html.ts). */
export interface IAgentHtmlInput {
  outcome: IAgentOutcome;
  task: string;
  url: string;
  // The device in words: "a phone (Pixel 7)", "desktop".
  device: string;
  checkedAt: string;
  version: string;
  steps: IAgentStepLine[];
  // Each screenshot's file name → its JPEG data URI.
  screenshots: ReadonlyMap<string, string>;
  // The command that ran it, for the footer.
  command: string;
}

// What runs nemo check and nemo agent: the CLI on a terminal, or nemo mcp for a coding agent.

/** Where a run writes, says what it does and is stopped: the terminal, or an MCP tool call. */
export interface IRunIo {
  // A progress line (the terminal's stdout; an MCP progress notification).
  log: (line: string) => void;
  // A warning or an error in words (the terminal's stderr).
  warn: (line: string) => void;
  // Starts Playwright (and whatever else the run needs).
  spawner: ISpawner;
  // The folder its reports go into; the paths it shows are relative to it.
  cwd: string;
  // Aborted: the run stops after the process it waits for (the spawner stops that one).
  signal: AbortSignal | null;
}

/** What one run of nemo check made (engine/scripts/check.ts runCheck). */
export interface ICheckRun {
  exitCode: number;
  report: ICheckReport;
  results: ICheckResult[];
  // The folder with each device's HTML report (nemo-check-report/ in io.cwd).
  reportFolder: string;
  // The one-file HTML report (--report), absolute; null: none was asked for.
  reportFile: string | null;
  // The generated project's files (--save writes them), and its folder when --keep kept it.
  files: Record<string, string>;
  keptProject: string | null;
}

/** What one run of nemo agent made (engine/scripts/agent.ts runAgent). */
export interface IAgentRun {
  exitCode: number;
  // How it ended; null: it never started (no key, no Hermes), and `error` says why.
  outcome: IAgentOutcome | null;
  error: string | null;
  // The one-file HTML report (--report), absolute; null: none.
  reportFile: string | null;
  // The generated project's files, the Hermes and the model it ran with (--save writes them).
  files: Record<string, string>;
  hermes: string | null;
  choice: IAgentModelChoice | null;
  keptProject: string | null;
  // --crystallize: the test it wrote, or why none; null: not asked for.
  crystallized: IAgentCrystallized | null;
  // What it spent, as far as known: the agent's note, else what its Hermes had spent when it was
  // stopped (a cancelled or failed run's too), in US dollars.
  spentUsd: number;
}

/** What `nemo validate` found (engine/scripts/validate.ts): the runs each profile makes, the problems. */
export interface IValidation {
  lines: string[];
  // Each once, most with the file:line they are about.
  problems: string[];
}

/** A step of a test's last result, as the summary reporter reads it (engine/reporters/run-summary.ts). */
export interface ISummaryStep {
  title: string;
  // Where it comes from: the YAML file and line for the engine's steps; null: not known.
  file: string | null;
  line: number | null;
  // Its error's message; null: it did not fail.
  error: string | null;
  steps: ISummaryStep[];
}

/** A test as the summary reporter reads it: its last result. */
export interface ISummaryTest {
  project: string;
  // Its YAML file (the `file` annotation); null: not a YAML test.
  file: string | null;
  suite: string;
  title: string;
  outcome: "skipped" | "expected" | "unexpected" | "flaky";
  // The last result's first error; null: none.
  error: string | null;
  steps: ISummaryStep[];
}

/** What a run of the tests comes to (E2E_SUMMARY_JSON; nemo mcp's nemo_test). */
export type IRunSummary = z.infer<typeof runSummarySchema>;

// nemo mcp (engine/mcp/): nemo as an MCP server for coding agents.

/** One tool call's cancellation and its progress (MCP progress notifications, when asked for). */
export interface IMcpCallContext {
  signal: AbortSignal;
  progress: (message: string) => void;
}

/** What nemo_test runs: the project's tests on one environment and profile. */
export interface IMcpTestInput {
  root: string;
  environment: string;
  profile: string;
  grep: string | null;
}

/** A run's environment and profile as the project's config resolves them (nemo_test's check). */
export interface IMcpRunTarget {
  environment: string;
  profile: string;
  baseUrl: string;
  tiers: string[];
  // Guarded, or named prod: a coding agent runs it only with allow_prod.
  guarded: boolean;
}

/** What one nemo_test run made. */
export interface IMcpTestRun {
  exitCode: number;
  // null: the run ended before its reporter wrote (a config that does not load).
  summary: IRunSummary | null;
  // The HTML report's index.html; null: none was written.
  htmlReport: string | null;
  // The run's last lines of output, for a run with no summary.
  outputTail: string;
}

/** The project's suites and tests (nemo_list_tests). */
export type IMcpTestList = z.infer<typeof testListSchema>;

/** What the tools run: the engine's code (engine/mcp/runners.ts), or fakes in the unit tests. */
export interface IMcpRunners {
  check: (
    options: ICheckOptions,
    context: IMcpRunContext
  ) => Promise<ICheckRun>;
  agent: (
    options: IAgentCmdOptions,
    context: IMcpRunContext
  ) => Promise<IAgentRun>;
  target: (
    root: string,
    environment: string | null,
    profile: string | null,
    context: IMcpCallContext
  ) => Promise<IMcpRunTarget>;
  test: (input: IMcpTestInput, context: IMcpRunContext) => Promise<IMcpTestRun>;
  listTests: (root: string, context: IMcpCallContext) => Promise<IMcpTestList>;
  validate: (root: string, context: IMcpCallContext) => Promise<IValidation>;
  // Screenshots (name → PNG file) as JPEG data URIs at most 900 px wide (check/screenshots.ts).
  images: (files: ReadonlyMap<string, string>) => Promise<Map<string, string>>;
}

/** A run's context: the call's, plus the folder its reports go into. */
export interface IMcpRunContext extends IMcpCallContext {
  outputDir: string;
}

/** What the server is made of: injected, so the unit tests use fake runners and a short queue. */
export interface IMcpServerDeps {
  runners: IMcpRunners;
  // The server's environment: the model keys nemo_agent needs (and blanks out of what it says).
  env: NodeJS.ProcessEnv;
  // The folder the server was started in: the project when a call names none.
  cwd: string;
  // Where each call's reports go (a folder per call inside).
  outputRoot: string;
  // What nemo_agent may spend in this process, in total.
  maxSpendUsd: number;
  // How long a heavy call waits for the one before it before it says busy.
  queueWaitMs: number;
  version: string;
  // Where the server's log lines go (stderr; nowhere in the unit tests).
  log: (line: string) => void;
}

/** What a tool answers (the SDK's CallToolResult). */
export interface IMcpToolResult {
  [key: string]: unknown;
  content: (
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  )[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** What a tool's run gets: the call, the server's parts, and its own folder for reports. */
export interface IMcpToolContext extends IMcpCallContext {
  deps: IMcpServerDeps;
  spend: IMcpSpend;
  // A new folder for this call's reports.
  outputDir: () => string;
}

/** What nemo_agent may still spend (engine/mcp/spend.ts). */
export interface IMcpSpend {
  remainingUsd: () => number;
  spentUsd: () => number;
  record: (usd: number) => void;
}

/** A tool as its file defines it: typed arguments (engine/mcp/define-tool.ts). */
export interface IMcpToolDefinition<TArgs> {
  name: string;
  title: string;
  // For a coding agent: when to use it, what it costs, what it returns.
  description: string;
  input: z.ZodType<TArgs>;
  output: z.ZodType;
  // One heavy call at a time (check, agent, test): the others wait in the queue.
  heavy: boolean;
  annotations: IMcpToolAnnotations;
  run: (args: TArgs, context: IMcpToolContext) => Promise<IMcpToolResult>;
}

/** The MCP hints a client shows or acts on (the spec's ToolAnnotations). */
export interface IMcpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** A tool as the registry holds it. */
export interface IMcpTool {
  name: string;
  title: string;
  description: string;
  input: z.ZodType;
  output: z.ZodType;
  heavy: boolean;
  annotations: IMcpToolAnnotations;
  run: (args: unknown, context: IMcpToolContext) => Promise<IMcpToolResult>;
}

/** What a process nemo mcp started printed on stdout, and how it ended (engine/mcp/spawn.ts). */
export interface ICapturedRun {
  code: number;
  stdout: string;
}

/** One heavy call at a time (engine/mcp/queue.ts). */
export interface IMcpQueue {
  // Runs `call` when the calls before it are done; busy() when that takes too long.
  run: (
    call: () => Promise<IMcpToolResult>,
    signal: AbortSignal,
    busy: () => IMcpToolResult
  ) => Promise<IMcpToolResult>;
}

/** `nemo mcp`'s options (engine/mcp/options.ts). */
export interface IMcpOptions {
  // What nemo_agent may spend in this server process, in total.
  maxSpendUsd: number;
}

/** `nemo mcp`'s arguments read, or why they cannot be. */
export type IMcpOptionsResult =
  | { ok: true; options: IMcpOptions }
  | { ok: false; error: string };

/** What an agent step with `crystallize: true` left on its test (engine/crystallize/note.ts). */
export type ICrystallizedNote = z.infer<typeof crystallizedNoteSchema>;

/** What the agent did on the test's page, as the page saw it (engine/crystallize/capture.ts). */
export type ICapturedAction =
  | {
      kind: "click";
      target: ITarget;
      fragile: boolean;
      at: number;
      url: string;
      // Said in the test's header: the agent clicked another element by script, where no one
      // could; this is the one a person can click.
      note?: string;
    }
  | {
      kind: "fill";
      target: ITarget;
      value: string;
      // A password field: its value was never read.
      secret: boolean;
      at: number;
      url: string;
    }
  | { kind: "press"; key: string; at: number; url: string }
  | { kind: "navigate"; url: string; at: number }
  // A link the agent clicked by script where no one could, with no such link a person can reach:
  // the test goes to its page instead.
  | { kind: "goto"; url: string; note: string; at: number }
  // Another control clicked by script where no one could: left out (the verification decides).
  | { kind: "skip"; note: string; at: number; url: string };

/** The capture's settings in the page: where it reports, and what it records. */
export interface ICaptureOptions {
  binding: string;
  stateKey: string;
  attribute: string;
  controls: string;
  landmarks: string;
  keys: string[];
  typingMs: number;
  facts: IPageFactsSettings;
}

/** The capture's state in the page (its listeners, the field being typed in). */
export interface ICaptureState {
  options: ICaptureOptions;
  readFacts: (element: Element, settings: IPageFactsSettings) => IPageFacts;
  handle: (event: Event | { type: "flush" }, state: ICaptureState) => void;
  pending: Element | null;
  timer: ReturnType<typeof setTimeout> | null;
  listeners: [string, (event: Event) => void][];
}

/** A running capture: stopped when the agent step ends, thrown or not. */
export interface IAgentCapture {
  stop: () => Promise<ICapturedAction[]>;
}

/** What the recorded steps came to, and what was left out on the way. */
export interface ISimplified {
  steps: IRecordedStep[];
  notes: string[];
}

/** An assertion of a crystallized test, and what it is about in words (for "dropped: …"). */
export interface ICrystalAssertion {
  step: IRecordedStep;
  about: string;
}

/** What the agent verified, for grounding: its report, its checks, its fail_if, the device. */
export interface IAgentEvidence {
  report: string | null;
  checks: IStepAi[];
  failIf: string[];
  phone: boolean;
}

/** The final page as the grounding asks about it. */
export interface IFinalPage {
  // The page's path (with its query), on the site.
  path: string;
  // How many visible elements show exactly this text.
  visibleCount: (text: string) => Promise<number>;
  // How far the page reaches past the window's right edge, in px.
  overflowPx: () => Promise<number>;
}

/** A crystallized test before it is written: its suite and test, the steps, the assertions. */
export interface ICrystalDraft {
  // The suite's keys (suite, tier, tags…) without `tests`, and the test's without `steps`.
  suite: Record<string, unknown>;
  test: Record<string, unknown>;
  // The test's own steps before the agent step, as written.
  prelude: unknown[];
  actions: IRecordedStep[];
  assertions: ICrystalAssertion[];
}

/** One verification run's outcome: passed, or what failed (an assertion's index: droppable). */
export type IVerifyRun =
  | { passed: true }
  | { passed: false; why: string; assertion: number | null };

/** The verification's end: the draft that passed, or why none did. */
export type ICrystallizeOutcome =
  | { verified: true; draft: ICrystalDraft; dropped: string[]; runs: number }
  | { verified: false; why: string; dropped: string[]; runs: number };

/** What the crystallization of one agent step needs beyond the run's context. */
export interface ICrystallizeInput {
  actions: ICapturedAction[];
  // The page the agent started on.
  startUrl: string;
  evidence: IAgentEvidence;
  model: string | null;
  // What the agent was asked: its `do`, or the skill and its arguments.
  task: string;
  // The n-th agent step of the test.
  agentStep: number;
  // The write guard the agent ran under: the verification runs under it too.
  guard: <T>(
    scope: BrowserContext,
    work: () => Promise<T>
  ) => Promise<IGuardedRun<T>>;
}

/** An agent step's crystallization, prepared and queued for its test's end. */
export interface IQueuedCrystal {
  context: IRunContext;
  input: ICrystallizeInput;
  draft: ICrystalDraft;
  // The test file's label (tests/…, store:…).
  label: string;
  notes: string[];
  secrets: string[];
}

/** Where a crystallized test came from, for its header. */
export interface IProvenance {
  date: string;
  version: string;
  model: string | null;
  task: string;
  verdict: string;
  dropped: string[];
  notes: string[];
  // A proposal next to the test it came from (an agent step's), not a test of its own.
  proposal: boolean;
}

/** What nemo agent did with a crystallized test: where it wrote it, or why it wrote none. */
export interface IAgentCrystallized {
  verified: boolean;
  // The file written, absolute; null: none (not verified, or refused).
  file: string | null;
  yaml: string | null;
  // One line: "Crystallized: … verified: passed", or why not.
  summary: string;
}
