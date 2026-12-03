import type { Locator, Page, TestInfo } from "@playwright/test";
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
import type { skillFileSchema } from "../skill-schema";
import type { aiCheckNoteSchema } from "../ai/check-note";
import type { exploreNoteSchema } from "../ai/explore/note";
import type { judgeAnswerSchema } from "../ai/json-answer";
import type { findingInputSchema } from "../ai/explore/tools";
import type { AI_PROTOCOLS, FINDING_CATEGORIES } from "../ai/settings-schema";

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
  // Its explore steps walk (`explore`, else its `ai`); off, they are skipped with a note.
  explores: boolean;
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
  // The explore step may be used in this tier's tests (`explore: true`).
  explore: boolean;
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
  // Steps another step runs (the explorer's): not the test's own, so they are not in its step log
  // and never replayed after a rate limit.
  inner?: boolean;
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

// A kind of record the app's gateways know (engine/cleanup/gateways.ts), e.g. "order".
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
/** What an explore step notes on its test (engine/ai/explore/note.ts). */
export type IExploreNote = z.infer<typeof exploreNoteSchema>;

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

/** The AI settings of one run (engine/ai/settings.ts); null where AI is off. */
export interface IAiSettings {
  models: Record<string, IAiModelSettings>;
  judge: IJudgeSettings;
  budgetUsdPerRun: number;
  // pnpm author's settings; null: no `ai.author` section.
  author: IAuthorSettings | null;
  // The explore step's settings; null: no `ai.explore` section.
  explore: IExploreSettings | null;
}

/** A kind of bug the explorer hunts for (FINDING_CATEGORIES). */
export type IFindingCategory = (typeof FINDING_CATEGORIES)[number];

export interface IExploreSettings {
  model: string;
  maxActions: number;
  minConfidence: number;
  timeCapMs: number;
  avoid: string[];
  // Paths whose POSTs only read: let through though the explorer's writes are off.
  readPosts: RegExp[];
  checklist: { category: IFindingCategory; hunt: string }[];
  // What makes a finding critical, in words the model reads.
  critical: string;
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
  // Takes the watch off the page: requests go out as before.
  stop(): Promise<void>;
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
  tier: "smoke" | "regression";
  submitsForm: boolean;
}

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
}

/** A finding as the explorer reports it (engine/ai/explore/tools.ts). */
export type IFindingInput = z.infer<typeof findingInputSchema>;

/** What was around a finding: the looks before and after the last action, and its errors. */
export interface IFindingEvidence {
  before: IEvidence | null;
  after: IEvidence;
  // The last step the explorer took, "click {…}"; null: none yet.
  action: string | null;
  networkErrors: string[];
  // The requests the guard blocked at that action ("POST /api/plans"): what the page shows next
  // may be its reaction to the block, not a bug.
  blockedWrites: string[];
}

/** A finding as reported, with its evidence and its screenshot marked where it is. */
export interface IRawFinding {
  input: IFindingInput;
  url: string;
  // Epoch ms when it was reported.
  at: number;
  evidence: IFindingEvidence;
  markedPng: Buffer;
}

/** What one explore walk came to. */
export interface IExploreWalk {
  findings: IRawFinding[];
  // What the explorer says it covered (its finish); null: it did not finish.
  covered: string | null;
  // Why it stopped early; null: the model finished.
  stoppedBecause: string | null;
  turns: IAuthorTurn[];
}

/** What a finding came to: critical fails the step, review is critical but unconfirmed. */
export type IFindingOutcome = "critical" | "warning" | "review";

/** The second look's answer about a critical finding (engine/ai/explore/confirm.ts). */
export interface IConfirmAnswer {
  verdict: "yes" | "no" | "unsure";
  reason: string;
}

export interface IJudgedFinding {
  finding: IRawFinding;
  outcome: IFindingOutcome;
  // "yes: <reason>" from the second look; null: it had none.
  secondLook: string | null;
}

export interface IExploreVerdict {
  judged: IJudgedFinding[];
  // How many the step's accept list left out.
  accepted: number;
  criticals: IJudgedFinding[];
}

/** What the explorer's walk is given (engine/ai/explore/walk.ts). */
export interface IExploreDeps {
  client: IModelClient;
  settings: IExploreSettings;
  focus: string;
  failIf: string[];
  observe: () => Promise<IEvidence>;
  // Runs one step (guards first): its error, or `stop` when the walk cannot go on.
  act: (step: { keyword: string; args: unknown }) => Promise<{
    error: string | null;
    stop: string | null;
    // The writes the guard blocked during the step.
    blocked: string[];
  }>;
  // When the API first rate-limited this walk (epoch ms); null: it has not.
  rateLimitedSince: () => number | null;
  networkErrorsSince: (at: number) => string[];
  now: () => number;
  maxActions: number;
  // The page as it is now, with these regions drawn on it.
  mark: (regions: IRegion[]) => Promise<Buffer>;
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

/** ci/wait-for-deploy.ts: the expected build serves, a newer one already serves, or neither in time. */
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

/** The part of Playwright's JSON report that ci/notify-slack.ts reads. */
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
  kind: "ui" | "api" | "page";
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
  // Explore steps run so far in this attempt: names their screenshots (explore-<n>-<k>).
  exploreCount: number;
  // What the test did so far, one line per step (the AI judge reads it).
  stepLog: string[];
  // The run's AI (engine/ai/); null where AI is off.
  ai: IAiRunContext | null;
}

/** The AI of one worker: the settings and the judge's models. */
export interface IAiRunContext {
  settings: IAiSettings;
  primary: IModelClient;
  escalation: IModelClient | null;
  // The explore step's model; null: no `ai.explore` section.
  explore: IModelClient | null;
}

export interface IE2eTestFixtures {
  api: ApiClient;
  resources: IResourceRegistry;
  errorMonitor: IErrorMonitor;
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
