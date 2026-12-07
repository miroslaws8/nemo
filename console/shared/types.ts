import type { z } from "zod";
import type {
  IAgentNote,
  IAiCheckNote,
  ICrystallizedNote,
  ILiveTest,
  INoticeKind,
  IStepAi,
  IStepKind,
  IYamlLocation,
} from "../../engine/types";
import type {
  ACTIVE_RUN_STATUSES,
  addSkillRequestSchema,
  diffLineSchema,
  replaceSkillRequestSchema,
  promoteSkillRequestSchema,
  storedTestSchema,
  testListSchema,
  testProblemSchema,
  testCheckSchema,
  testCheckRequestSchema,
  replaceTestRequestSchema,
  promoteTestRequestSchema,
  SKILL_ORIGINS,
  SKILL_STORE_KINDS,
  skillDeletedSchema,
  skillPromotionSchema,
  skillStoreInfoSchema,
  SKILL_SAFETIES,
  skillCheckRequestSchema,
  skillCheckSchema,
  skillDetailSchema,
  skillExampleSchema,
  skillListSchema,
  skillProblemSchema,
  skillSummarySchema,
  skillTemplateListSchema,
  skillVersionSchema,
  catalogTestSchema,
  cleanupRequestSchema,
  consoleConfigSchema,
  environmentInfoSchema,
  logChunkSchema,
  profileInfoSchema,
  RETRY_SCOPES,
  retryRequestSchema,
  RUN_STATUSES,
  runCountsSchema,
  runRecordSchema,
  runSelectionSchema,
  sourceSnippetSchema,
  startRunRequestSchema,
  stopRequestSchema,
  sweepReportSchema,
  tierInfoSchema,
  ACTIVE_CI_STATUSES,
  CI_STATUSES,
  CI_STEP_STATUSES,
  ciDetailSchema,
  ciLogSchema,
  ciOverviewSchema,
  ciPipelineSchema,
  ciReportSchema,
  ciRerunRequestSchema,
  ciStepSchema,
  ciTestCaseSchema,
  CONSOLE_MODES,
  meSchema,
  ROLES,
  SIGN_IN_PROBLEMS,
  TRACKER_KINDS,
  TRACKER_FIELD_TYPES,
  filedIssueSchema,
  fileIssueAnswerSchema,
  fileIssueRequestSchema,
  issueDraftSchema,
  issueTemplateSchema,
  draftRequestSchema,
  trackerListSchema,
  branchListSchema,
  catalogSchema,
  ciRunSchema,
  agentRunSchema,
  authorAnswerSchema,
  authorResultSchema,
  authorRunSchema,
  agentSkillsSchema,
  agentSpendSchema,
  agentsInfoSchema,
  agentUsageSchema,
  ingestClaimRequestSchema,
  ingestAgentChecksRequestSchema,
  ingestAgentChecksSchema,
  ingestClaimSchema,
  ingestCursorSchema,
  ingestEventsRequestSchema,
  ingestStreamRequestSchema,
  ingestStoredTestsSchema,
  runSourceSchema,
  startAgentRunRequestSchema,
  startAuthorRunRequestSchema,
  writeSkillRequestSchema,
  skillWrittenSchema,
  TEST_SOURCES,
  RECORDING_ENDS,
  recordingMessageSchema,
  recordingStartedSchema,
  startRecordingRequestSchema,
  recordingInputRequestSchema,
  recordingStoppedSchema,
} from "./api";

export type {
  IAgentNote,
  IAiCheckNote,
  ILiveEvent,
  INoticeKind,
  IRecorderInput,
  ITarget,
  IYamlLocation,
} from "../../engine/types";

export type IConsoleMode = (typeof CONSOLE_MODES)[number];
export type ITrackerKind = (typeof TRACKER_KINDS)[number];
export type ITrackerFieldType = (typeof TRACKER_FIELD_TYPES)[number];
export type IRole = (typeof ROLES)[number];
export type IIssueTemplate = z.infer<typeof issueTemplateSchema>;
export type IFiledIssue = z.infer<typeof filedIssueSchema>;
export type IIssueDraft = z.infer<typeof issueDraftSchema>;
export type IFileIssueRequest = z.infer<typeof fileIssueRequestSchema>;
export type IFileIssueAnswer = z.infer<typeof fileIssueAnswerSchema>;
export type ITrackerInfo = z.infer<typeof trackerListSchema>[number];
export type IDraftRequest = z.infer<typeof draftRequestSchema>;
export type IMe = z.infer<typeof meSchema>;
export type ISignInProblem = (typeof SIGN_IN_PROBLEMS)[number];
export type ITestSource = (typeof TEST_SOURCES)[number];
export type IRunSource = z.infer<typeof runSourceSchema>;
export type IBranch = z.infer<typeof branchListSchema>[number];
export type ICatalog = z.infer<typeof catalogSchema>;
export type ICiRun = z.infer<typeof ciRunSchema>;
export type IIngestStreamRequest = z.infer<typeof ingestStreamRequestSchema>;
export type IIngestStoredTests = z.infer<typeof ingestStoredTestsSchema>;
export type IIngestEventsRequest = z.infer<typeof ingestEventsRequestSchema>;
export type IIngestCursor = z.infer<typeof ingestCursorSchema>;
export type IIngestClaimRequest = z.infer<typeof ingestClaimRequestSchema>;
export type IIngestClaim = z.infer<typeof ingestClaimSchema>;
export type IIngestAgentChecksRequest = z.infer<
  typeof ingestAgentChecksRequestSchema
>;
export type IIngestAgentChecks = z.infer<typeof ingestAgentChecksSchema>;
export type IAgentQueuedBy = NonNullable<IAgentRun["queuedBy"]>;
export type IRunStatus = (typeof RUN_STATUSES)[number];
export type IActiveRunStatus = (typeof ACTIVE_RUN_STATUSES)[number];
export type IRetryScope = (typeof RETRY_SCOPES)[number];
export type IRunCounts = z.infer<typeof runCountsSchema>;
export type IRunSelection = z.infer<typeof runSelectionSchema>;
export type IRunRecord = z.infer<typeof runRecordSchema>;
export type IStartRunRequest = z.infer<typeof startRunRequestSchema>;
export type IRetryRequest = z.infer<typeof retryRequestSchema>;
export type IStopRequest = z.infer<typeof stopRequestSchema>;
export type ICleanupRequest = z.infer<typeof cleanupRequestSchema>;
export type ISweepResult = z.infer<typeof sweepReportSchema>;
export type IEnvironmentInfo = z.infer<typeof environmentInfoSchema>;
export type ITierInfo = z.infer<typeof tierInfoSchema>;
export type IProfileInfo = z.infer<typeof profileInfoSchema>;
export type IConsoleConfig = z.infer<typeof consoleConfigSchema>;
export type IAgentRun = z.infer<typeof agentRunSchema>;
export type IAgentUsage = z.infer<typeof agentUsageSchema>;
export type IAgentsInfo = z.infer<typeof agentsInfoSchema>;
export type IAgentSkills = z.infer<typeof agentSkillsSchema>;
export type ISkillOrigin = (typeof SKILL_ORIGINS)[number];
export type ISkillSafety = (typeof SKILL_SAFETIES)[number];
export type ISkillVersion = z.infer<typeof skillVersionSchema>;
export type ISkillPromotion = z.infer<typeof skillPromotionSchema>;
export type ISkillDeleted = z.infer<typeof skillDeletedSchema>;
export type IPromoteSkillRequest = z.infer<typeof promoteSkillRequestSchema>;
export type IStoredTest = z.infer<typeof storedTestSchema>;
export type ITestList = z.infer<typeof testListSchema>;
export type ITestProblem = z.infer<typeof testProblemSchema>;
export type ITestCheck = z.infer<typeof testCheckSchema>;
export type ITestCheckRequest = z.infer<typeof testCheckRequestSchema>;
export type IReplaceTestRequest = z.infer<typeof replaceTestRequestSchema>;
export type IPromoteTestRequest = z.infer<typeof promoteTestRequestSchema>;
export type ISkillStoreKind = (typeof SKILL_STORE_KINDS)[number];
export type ISkillStoreInfo = z.infer<typeof skillStoreInfoSchema>;
export type ISkillSummary = z.infer<typeof skillSummarySchema>;
export type ISkillList = z.infer<typeof skillListSchema>;
export type ISkillProblem = z.infer<typeof skillProblemSchema>;
export type ISkillDetail = z.infer<typeof skillDetailSchema>;
export type ISkillCheckRequest = z.infer<typeof skillCheckRequestSchema>;
export type ISkillCheck = z.infer<typeof skillCheckSchema>;
export type IDiffLine = z.infer<typeof diffLineSchema>;
export type IAddSkillRequest = z.infer<typeof addSkillRequestSchema>;
export type IReplaceSkillRequest = z.infer<typeof replaceSkillRequestSchema>;
export type ISkillExample = z.infer<typeof skillExampleSchema>;
export type ISkillTemplateList = z.infer<typeof skillTemplateListSchema>;
export type IAgentSpend = z.infer<typeof agentSpendSchema>;
export type IStartAgentRunRequest = z.infer<typeof startAgentRunRequestSchema>;
export type IAuthorRun = z.infer<typeof authorRunSchema>;
export type IWriteSkillRequest = z.infer<typeof writeSkillRequestSchema>;
export type ISkillWritten = z.infer<typeof skillWrittenSchema>;
export type IStartAuthorRunRequest = z.infer<
  typeof startAuthorRunRequestSchema
>;
export type IAuthorResult = z.infer<typeof authorResultSchema>;
export type IAuthorAnswer = z.infer<typeof authorAnswerSchema>;
export type ICatalogTest = z.infer<typeof catalogTestSchema>;
export type IRecordingEnd = (typeof RECORDING_ENDS)[number];
export type IRecordingMessage = z.infer<typeof recordingMessageSchema>;
export type IRecordedStepMessage = Extract<IRecordingMessage, { type: "step" }>;
export type IRecordingStarted = z.infer<typeof recordingStartedSchema>;
export type IStartRecordingRequest = z.infer<
  typeof startRecordingRequestSchema
>;
export type IRecordingInputRequest = z.infer<
  typeof recordingInputRequestSchema
>;
export type IRecordingStopped = z.infer<typeof recordingStoppedSchema>;
export type ILogChunk = z.infer<typeof logChunkSchema>;
export type ISourceSnippet = z.infer<typeof sourceSnippetSchema>;
export type ICiStatus = (typeof CI_STATUSES)[number];
export type IActiveCiStatus = (typeof ACTIVE_CI_STATUSES)[number];
export type ICiStepStatus = (typeof CI_STEP_STATUSES)[number];
export type ICiPipeline = z.infer<typeof ciPipelineSchema>;
export type ICiOverview = z.infer<typeof ciOverviewSchema>;
export type ICiStep = z.infer<typeof ciStepSchema>;
export type ICiTestCase = z.infer<typeof ciTestCaseSchema>;
export type ICiReport = z.infer<typeof ciReportSchema>;
export type ICiDetail = z.infer<typeof ciDetailSchema>;
export type ICiLog = z.infer<typeof ciLogSchema>;
export type ICiRerunRequest = z.infer<typeof ciRerunRequestSchema>;

export type ITestStatus =
  | "queued"
  | "running"
  | "passed"
  | "failed"
  | "flaky"
  | "skipped"
  | "interrupted"
  | "timedOut";

export interface IStepState {
  stepId: string;
  parentId: string | null;
  depth: number;
  title: string;
  kind: IStepKind;
  yaml: IYamlLocation | null;
  // "interrupted": the run was stopped while the step went (see settleRun).
  status: "running" | "passed" | "failed" | "interrupted";
  startedAt: string;
  ms: number | null;
  error: string | null;
  note: string | null;
  // The verdict an agent check recorded for one of its skill's checks, else null.
  ai: IStepAi | null;
}

export type { IStepAi };

/** What an ai_check step decided (console/shared/ai-check.ts). */
export interface IStepAiCheck {
  note: IAiCheckNote;
  // The screenshot the judge saw last, and the one with what failed circled (run-relative paths).
  shot: string | null;
  markedShot: string | null;
}

/** What an `agent` step did (console/shared/agent-step.ts): its note, its checks, its screenshots. */
export interface IStepAgent {
  note: IAgentNote;
  // Each check the skill's run recorded, as an ai_check's row shows it.
  checks: IStepAiCheck[];
  // The screenshots it attached: attachment name and run-relative path.
  shots: { name: string; path: string }[];
  // `crystallize: true`: the test it made of what the agent did (verified), or why none; null: not asked.
  crystallized: ICrystallizedNote | null;
}

export interface ITestShot {
  path: string;
  stepId: string | null;
  seq: number;
}

export interface ITestError {
  message: string;
  yaml: IYamlLocation | null;
}

/** One test as the console shows it: its latest attempt. */
export interface ITestState extends ILiveTest {
  status: ITestStatus;
  retry: number;
  lane: number | null;
  startedAt: string | null;
  ms: number | null;
  steps: IStepState[];
  currentStepId: string | null;
  // The latest screenshot (relative to the run folder) and the seq it came with: the file is
  // overwritten per step, so the seq tells a browser to load it again.
  shot: string | null;
  shotVersion: number | null;
  // Every screenshot file of the attempt, oldest first, with the step that saved it and the seq
  // it came with: one for a YAML test (its one file, overwritten), each of them for an agent check.
  shots: ITestShot[];
  errors: ITestError[];
  annotations: { type: string; description: string | null }[];
  attachments: { name: string; path: string }[];
}

/** How often one kind of notice came in a run, and the latest one. */
export interface INoticeSummary {
  count: number;
  firstAt: string;
  lastAt: string;
  lastMessage: string;
  lastTestId: string;
}

export type IRunPhase =
  | "starting"
  | "running"
  | "passed"
  | "failed"
  | "timedout"
  | "interrupted";

/** A run rebuilt from its events (console/shared/reducer.ts). */
export interface IRunState {
  runId: string | null;
  env: string | null;
  profile: string | null;
  workers: number;
  phase: IRunPhase;
  order: string[];
  tests: Record<string, ITestState>;
  // Worker lane → the test running in it now.
  lanes: Record<string, string | null>;
  counts: IRunCounts;
  startedAt: string | null;
  endedAt: string | null;
  ms: number | null;
  runErrors: string[];
  // Rate limits and a lost session, for the run page's banners.
  notices: Record<INoticeKind, INoticeSummary | null>;
  lastSeq: number;
  // When its newest event was written (a CI run that goes quiet says so).
  lastEventAt: string | null;
}

/** GET /api/runs/:id */
export interface IRunDetail {
  run: IRunRecord;
  state: IRunState;
}

/** The test a failure group lists: its latest attempt and the step it failed at. */
export interface IFailedTest {
  testId: string;
  title: string;
  suite: string;
  // The YAML file, or the spec for a test without one (the login setup).
  file: string;
  project: string;
  status: ITestStatus;
  ms: number | null;
  retry: number;
  // The deepest failed step (null: none failed, e.g. a setup without steps).
  step: { title: string; yaml: IYamlLocation | null } | null;
  // Where it failed: the step's place in the YAML, else the error's.
  yaml: IYamlLocation | null;
}

/** What a failure's text loses to become its group's key: a pattern and what replaces it. */
export interface INormaliser {
  pattern: RegExp;
  replacement: string;
}

/** Failed tests of a run that failed the same way (shared/failures.ts). */
export interface IFailureGroup {
  // The first line of the error with its numbers, quoted text, ids and queries taken out, and the
  // element it names (its quoted text kept).
  key: string;
  // The first line as the first test of the group had it.
  cause: string;
  // The element the error names (a later line of it), as the first test had it; null: none.
  locator: string | null;
  // A setup (the login) failed this way: what made other tests not run.
  setup: boolean;
  tests: IFailedTest[];
}

/** One issue the console proposes to file for a run's failure (shared/failures.ts). */
export interface IIssueProposal {
  // qa-xxxxxxxxxxxx: the label that tells a tracker's issue it was filed for this failure.
  fingerprint: string;
  kind: "test" | "agent-look" | "agent-check";
  title: string;
  problem: string;
  // The test whose screenshot and step it uses.
  testId: string;
  // agent-look: the step with the failed verdict.
  stepId: string | null;
  // kind "test" and "agent-check".
  group: IFailureGroup | null;
  // kind "agent-look".
  look: IStepAi | null;
}

/** Lines of a test file, 1-based and inclusive (shared/test-blocks.ts). */
export interface ILineSpan {
  first: number;
  last: number;
}

/** One step item of a test, as the builder shows it (shared/test-blocks.ts). */
export interface IOutlineStep {
  index: number;
  // The item's one key that is not a modifier (name, when, unless); null: none or several.
  keyword: string | null;
  // The keyword's value; with no keyword, the whole item.
  args: unknown;
  modifiers: Record<string, string>;
  // The item's own lines from its "- " line, dedented, without "- " (the comments above it are
  // in its span, not here).
  text: string;
  // From the full-line comments directly above it at its indent.
  span: ILineSpan;
}

export interface IOutlineTest {
  index: number;
  name: string;
  span: ILineSpan;
  steps: IOutlineStep[];
}

export interface IOutlineHeader {
  suite: string;
  tier: string;
  tags: string[];
  span: ILineSpan;
}

/** A part the builder has no form for, kept as written: environments, setup, each, unknown keys;
 * a test's timeout, skip, only (key "tests.<index>.<key>"). */
export interface IRawPart {
  key: string;
  text: string;
  span: ILineSpan;
}

export interface ITestOutline {
  header: IOutlineHeader;
  raw: IRawPart[];
  tests: IOutlineTest[];
}

export type IOutlineResult =
  // Blank text: the builder offers a first block.
  | { state: "empty" }
  | { state: "outline"; outline: ITestOutline }
  // Not YAML, or no tests/steps lists the builder can show.
  | { state: "error"; message: string; line: number | null };

/** A step the builder writes: `<keyword>: <args>`, then its modifiers; `comment` trails the value. */
export interface IStepValue {
  keyword: string;
  args: unknown;
  modifiers?: Record<string, string>;
  comment?: string;
}

export type IBlockRef =
  | { kind: "header" }
  | { kind: "raw"; key: string }
  | { kind: "test"; test: number }
  | { kind: "step"; test: number; step: number };

/** What a test needs of its tier: it writes data (not a read-only tier), it has an agent step. */
export interface ITierNeeds {
  writes: boolean;
  agent: boolean;
}

export type IFieldKind =
  | "text"
  | "number"
  | "boolean"
  | "choice"
  | "target"
  | "texts";

/** One field of a step's form (`key` "value" for a scalar step's whole value). */
export interface IStepField {
  key: string;
  kind: IFieldKind;
  required: boolean;
  choices: string[];
  description: string | null;
}

/** One way to write a step: a flag (`expect_no_errors: true`), a scalar (`goto: /`) or an object
 * (`click: { button: Go }`); `target` says the object also holds an element (a locator key plus
 * name/exact). */
export interface IStepForm {
  keyword: string;
  title: string;
  shape: "flag" | "scalar" | "object";
  fields: IStepField[];
  target: boolean;
}

/** A built-in step in plain words (step-catalog.ts STEP_INFO): the add menu, the step's row and
 * its "What is this step?" help, and docs/console-help.md (a unit test compares). */
export interface IStepInfo {
  // Its name in the add menu and the help: "Type into a field".
  title: string;
  // Its row's label: "Type into".
  short: string;
  // One plain sentence of what it does.
  about: string;
  // A line of YAML that is the step.
  example: string;
  // The label of its one field when it is written as a scalar (`goto: /pricing`).
  field?: string;
}

/** A group of the add menu: its heading and the keywords in it, in order. */
export interface IStepGroup {
  name: string;
  tone: IStepTone;
  keywords: string[];
}

// How a step's icon is tinted in the builder (lib/step-icons.ts): by what kind of step it is.
export type IStepTone = "act" | "check" | "ai" | "data" | "other";

export interface IStepCatalog {
  // Every form of each action keyword, in the schema's order (the step's anyOf alternatives).
  forms: Map<string, IStepForm[]>;
  // The first form of each keyword: what "add a step" offers.
  palette: IStepForm[];
}

/** Where a recording puts its next step, and what it has seen so far (recorded-steps.ts). */
export interface IRecordingPlace {
  test: number;
  // The step the next one goes after; null: at the end of the test.
  after: number | null;
  // A recorded step has written (the first write switched the tier and added a Track block).
  wrote: boolean;
  // The words of the field typed into last, for the ${test.data_title} suggestion.
  lastFill: string | null;
}

export interface IRecordedChange {
  text: string;
  place: IRecordingPlace;
  // Suggestions for the person (a Use ${test.data_title} button, a missing cleanup).
  notes: string[];
}

export interface IRecordContext {
  suite: string;
  tiers: ITierInfo[];
  trackKinds: string[];
}
