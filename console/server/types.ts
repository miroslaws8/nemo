import type { ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  ILiveEvent,
  IRecorderCommand,
  IRecorderMessage,
  ISkillChannel,
} from "../../engine/types";
import type {
  IAgentRun,
  IAuthorRun,
  IBranch,
  ICatalogTest,
  IConsoleMode,
  IRetryRequest,
  IRole,
  IRunDetail,
  IRunRecord,
  IRunSource,
  IRunState,
  IRunSelection,
  IRecordingEnd,
  IRecordingMessage,
  ISkillPromotion,
  ISkillVersion,
  ISweepResult,
  ITestSource,
  ITrackerFieldType,
  ITrackerKind,
} from "../shared/types";
import type { NdjsonTail } from "./ndjson-tail";
import type {
  AGENT_PROVIDERS,
  ENGINE_FEATURES,
  RUNNER_KINDS,
} from "./settings";

export type { IConsoleMode } from "../shared/types";

/** Who runs branch code (QA_CONSOLE_RUNNERS). */
export type IRunnerKind = (typeof RUNNER_KINDS)[number];
export type IAgentProvider = keyof typeof AGENT_PROVIDERS;
/** What a commit's engine may say it does (its console-protocol.json features). */
export type IEngineFeature = (typeof ENGINE_FEATURES)[number];

export interface ISpawnedProcess {
  child: ChildProcess;
  pid: number;
}

export interface IProcessRow {
  pid: number;
  ppid: number;
  pgid: number;
}

/** A run the console follows right now (queued runs only have their run.json). */
export interface ILiveRun {
  record: IRunRecord;
  state: IRunState;
  events: ILiveEvent[];
  tail: NdjsonTail | null;
  // Set when this console started the runner; a re-attached runner is watched by its pid.
  child: ChildProcess | null;
  stopTimer: NodeJS.Timeout | null;
  exitWatch: NodeJS.Timeout | null;
  forced: boolean;
  // Cancels its preparation (status "preparing"); null once it runs.
  preparing: AbortController | null;
  // A CI run (record.ci): the seq its stream expects next; null for the console's own runs.
  ingestNext: number | null;
  // The last time its counts went out on the record (ms), and the timer owing the next one.
  progressAt: number;
  progressTimer: NodeJS.Timeout | null;
}

/** What a new run will be: its selection and, when it picks tests, their --test-list lines. */
export interface IRunPlan {
  env: string;
  profile: string;
  kind: IRunRecord["kind"];
  parentId: string | null;
  selection: IRunSelection;
  skipNeeds: boolean;
  alongsideCi: boolean;
  listLines: string[] | null;
  source: IRunSource;
  // An agent check (Hermes); null: a run of the YAML tests.
  agent: IAgentRun | null;
  // A test written from a description (pnpm author); null: not one.
  author: IAuthorRun | null;
}

/** How a run's process starts. */
export interface ILaunch {
  command: ICommandLine;
  env: NodeJS.ProcessEnv;
}

/** What differs between a run of the YAML tests and an agent check (run-manager.ts). */
export interface IRunKind {
  // The run's process, once its tests are ready: its command line and environment.
  launch(record: IRunRecord, prepared: IPreparedRun): ILaunch;
  // A finished run started again (Retry, Run again).
  retryPlan(
    parent: IRunDetail,
    request: IRetryRequest
  ): Omit<IRunPlan, "source">;
  // Its process is over (or never started): what its record learns. What it leaves goes.
  ended(record: IRunRecord): Partial<IRunRecord>;
}

export interface ISseClient {
  response: ServerResponse;
  runId: string | null;
  // Queued and unread beyond this, the tab is dropped (it reconnects and resumes by seq).
  maxBufferedBytes: number;
  // Asked on every ping: false (signed out, session over, role gone) ends the stream.
  stillAllowed: () => boolean;
}

/** Who sends a request. */
export interface IActor {
  // null: not signed in, or a local console (nobody signs in).
  email: string | null;
  // null: no role here (not signed in, or not in the users file).
  role: IRole | null;
  // The session's cookie value; null without one.
  session: string | null;
}

/** Who may call a route (the @Access decorator): anyone ("open"), or a role and the ones above it. */
export type IRouteAccess = "open" | IRole;

/** What the request middleware learnt about a request, for the guard, the filter and the audit. */
export interface IRequestState {
  actor: IActor;
  // Decoded, without the query.
  pathname: string;
  // At the files origin (QA_CONSOLE_FILES_URL): run files by ticket, nothing else, no audit.
  onFilesOrigin: boolean;
  // What went wrong, as the exception filter answered it (for the audit log).
  error: string | null;
}

/** Where a sign-in step sends the browser, and the cookies it sets on the way. */
export interface IRedirect {
  location: string;
  cookies: string[];
}

/** Signing in with the app's IdP (a server console; console/server/auth/access.ts). */
export interface ISignIn {
  // /auth/login: off to the IdP, back to `returnTo` afterwards.
  begin(returnTo: string | null): IRedirect;
  // /auth/callback: a session for a listed person, else the sign-in page with the problem.
  finish(request: IncomingMessage, query: URLSearchParams): Promise<IRedirect>;
  // /auth/logout: ends the session; the cookies to send back.
  signOut(actor: IActor): string[];
}

/** One line of <data dir>/state/audit.ndjson: who did what, or was refused, and how it went. */
export interface IAuditEntry {
  ts: string;
  email: string | null;
  role: IRole | null;
  // "POST /api/runs", "sign-in", "sign-out"
  action: string;
  status: number;
  // The request body, or what went wrong.
  detail: unknown;
}

/**
 * Who may use the console: a local one lets its one user do anything, a server signs people in
 * with their app account (console/server/auth).
 */
export interface IAccessControl {
  // Who sends the request; a signed-in request counts as activity of its session.
  actorOf(request: IncomingMessage): IActor;
  // Whether an open event stream may go on, checked without counting as activity.
  stillAllowed(actor: IActor): boolean;
  // Where a page asked at another address goes instead (the console's own); null: serve it.
  redirectFor(request: IncomingMessage, url: URL): string | null;
  audit(entry: Omit<IAuditEntry, "ts">): void;
  // Writes what is still in memory (the console stops).
  close(): void;
}

export interface ICommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** A running engine/scripts/record.ts (console/server/recorder/recorder-process.ts). */
export interface IRecorderProcess {
  send(command: IRecorderCommand): void;
  onMessage(listener: (message: IRecorderMessage) => void): void;
  // After its last message; null: it was killed.
  onExit(listener: (code: number | null) => void): void;
  // Kills it and everything under it (its Chromium); nothing once it has exited.
  kill(): void;
}

/** What Recordings needs from the console (core.module wires them). */
export interface IRecordingDeps {
  // Recordings at once (QA_CONSOLE_RECORDINGS_MAX); 0: recording is off.
  max: number;
  // No input for idleMs ends a recording, maxMs after its start any does, and so does no page
  // showing it for graceMs.
  idleMs: number;
  maxMs: number;
  graceMs: number;
  launch(env: string, path: string): IRecorderProcess;
  // Signs the environment's QA account in; refused (409) while a run or cleanup uses it.
  logIn(env: string): Promise<void>;
  // The environment signs in and its session file is not there.
  sessionMissing(env: string): boolean;
  // The environment's site, as the recording shows it.
  baseUrl(env: string): string;
  audit(entry: { action: string; detail: unknown }): void;
  now(): number;
}

/** Where a recording's messages go: one page's stream. */
export interface IRecordingListener {
  // seq: the message's place in the recording (a reconnect resumes after it); null for a frame.
  send(message: IRecordingMessage, seq: number | null): void;
  // What it has not written out yet: frames wait while it is behind.
  backlogBytes(): number;
  close(): void;
}

/** How a recorder's start went: its first screen, a session to sign in for, or a failure. */
export type IRecorderStartOutcome =
  | {
      kind: "ready";
      viewport: { width: number; height: number };
      touch: boolean;
    }
  | { kind: "needs-login" }
  | { kind: "failed"; error: Error };

/** A recording the console holds (console/server/recorder/recordings.ts). */
export interface IActiveRecording {
  id: string;
  owner: string;
  env: string;
  phase: "starting" | "recording" | "ending" | "finished";
  // The recorder now running; a start that signs in launches a second one.
  process: IRecorderProcess | null;
  // The recorder's last `failed` line.
  failure: string | null;
  // The messages a reconnecting stream may have missed (frames are never kept).
  kept: { seq: number; message: IRecordingMessage }[];
  // The newest frame: a page that attaches after it (the first one comes as the start answers)
  // gets it, since a still page sends no other.
  lastFrame: IRecordingMessage | null;
  nextSeq: number;
  listener: IRecordingListener | null;
  lastInputAt: number;
  // While starting: what the wait for `ready` hears.
  waiter: ((outcome: IRecorderStartOutcome) => void) | null;
  // Set when it ended before its start was answered.
  aborted: Error | null;
  // Set once it is ending.
  ending: { reason: IRecordingEnd; message: string } | null;
  timers: {
    idle: NodeJS.Timeout | null;
    limit: NodeJS.Timeout | null;
    grace: NodeJS.Timeout | null;
    stop: NodeJS.Timeout | null;
  };
}

/** What holds an environment: a run, a cleanup (both use its one QA account), or a CI step about to start. */
export type IEnvironmentActivity = "run" | "cleanup" | "ci";

/** Sweeps one run's data while nothing else uses the environment (the run manager holds the lock). */
export interface ISweeper {
  sweep(env: string, runId: string, apply: boolean): Promise<ISweepResult>;
}

/** Where a server console gets its tests: the nemo repository. */
/** A package manager a server console installs a commit's packages with (workspaces/deps-cache.ts). */
export type IPackageManager = "pnpm" | "npm";

/** A commit's lockfile: its manager, folder ("" the repository's root), path and text. */
export interface ILockfile {
  manager: IPackageManager;
  folder: string;
  file: string;
  text: string;
}

/** Where the package managers keep what they download (<data dir>/pnpm-store, npm-cache). */
export interface IDepsCaches {
  pnpmStore: string;
  npmCache: string;
}

/** What a commit's installed nemo-qa says it speaks (engine/console-protocol.json). */
export interface IEngineProtocol {
  version: number;
  features: string[];
}

export interface IGitSettings {
  url: string;
  // A repository access token (Repositories: Read); only ever in git's environment.
  token: string | null;
  // The project's folder in the repository (QA_CONSOLE_GIT_PATH): "" for its root.
  projectPath: string;
}

/** Where Playwright runs for a run or a listing, which CLI, with which variables. */
/** A program with its arguments. */
export interface ICommandLine {
  program: string;
  args: string[];
}

export interface IPreparedRun {
  // The run's project folder (its nemo.config.yaml): the working tree's, or a snapshot's.
  cwd: string;
  env: NodeJS.ProcessEnv;
  // The nemo-qa the run's tests use (its Hermes contract and marking helper go to agent checks).
  nemoRoot: string;
  // The command line of `playwright <args>` for this run (as its runner user).
  playwright: (args: string[]) => ICommandLine;
}

/**
 * Who runs branch code (QA_CONSOLE_RUNNERS, console/server/runners.ts): the console's own user,
 * or, on the server, users of their own (one for open environments, one for guarded ones) that
 * cannot read the console's settings, sessions or the other environment's runs.
 */
export interface IRunners {
  // Gets them ready at start; returns what keeps the console from starting (no runner users).
  setUp(): string[];
  // Node with `args`, as the runner of `env`.
  node(env: string, args: string[]): ICommandLine;
  // Any program with `args`, as the runner of `env`.
  command(env: string, program: string, args: string[]): ICommandLine;
  // What the runner of `env` gets on top of its environment (its home).
  variables(env: string): Record<string, string>;
  // Where the runner of `env` keeps its sessions; null: the console's own (<data dir>/auth).
  authDir(env: string): string | null;
  // Lets the runner of `env` write in a folder the console made, and keeps every other runner out.
  share(env: string, folder: string): void;
  // Kills processes (and -groups) of the runner of `env` that the console may not signal itself.
  kill(env: string, targets: number[]): void;
}

/**
 * Where a console's tests come from: the working tree it runs in (local), or a snapshot of the
 * commit each run was started on (server; console/server/workspaces).
 */
export interface IWorkspace {
  readonly testsFrom: ITestSource;
  // Writing tests with AI here (New run → Write a test), or why not.
  readonly authoring: { available: boolean; reason: string | null };
  // A verified draft, into the environment's tests folder; an existing file is refused (409).
  // The commit a new run or a listing uses: the branch asked for, else the environment's own.
  // `profile` null: an agent check (no profile of tests to check the commit for).
  resolve(
    env: string,
    profile: string | null,
    ref: string | null
  ): Promise<IRunSource>;
  // The commit a retry tests: its parent's (a run from before commits were kept: the branch's).
  retrySource(parent: IRunRecord): Promise<IRunSource>;
  // The tests a run of this environment and profile would have; `stored`: the store's for it,
  // `skills`: the store's skills its agent steps may name.
  catalog(
    env: string,
    profile: string,
    source: IRunSource,
    refresh: boolean,
    stored: IResolvedStoredTest[],
    skills: IStoredSkillFile[]
  ): Promise<ICatalogTest[]>;
  // Whether the commit's engine does `feature` (its console-protocol.json features); a commit whose
  // packages cannot be installed rejects with why.
  supports(source: IRunSource, feature: IEngineFeature): Promise<boolean>;
  // Keeps the run's commit as long as its folder (a branch may be force-pushed meanwhile).
  pin(runId: string, source: IRunSource): Promise<void>;
  // Gets a run ready; `variables` are its E2E_* settings; the signal cancels it.
  prepare(
    record: IRunRecord,
    variables: Record<string, string>,
    signal: AbortSignal
  ): Promise<IPreparedRun>;
  // The run is over: what was prepared for it goes.
  release(runId: string): void;
  // A file as the run's commit has it (null source: the working tree).
  readFile(source: IRunSource | null, file: string): Promise<string | null>;
  // The names in a folder of the run's commit (none when it has no such folder).
  listFolder(source: IRunSource | null, folder: string): Promise<string[]>;
  branches(): Promise<IBranch[]>;
  // Run folders that were deleted: their commits may go.
  forget(runIds: string[]): Promise<void>;
  // What the console's own tools (the sweep, its login) need to share the runs' sessions.
  toolVariables(): Record<string, string>;
  // At start: what runs left behind, except the runs in `keep` (still going after a crash).
  tidy(keep: ReadonlySet<string>): void;
  // A commit's page with {sha}, or null.
  commitUrl(): string | null;
}

/** How people sign in to a server console: an account of the app, through an OAuth public client. */
export interface ILoginSettings {
  // The IdP's own host: /oauth/authorize and /oauth/token.
  idpUrl: string;
  // The app's API: GET /api/auth (whose token it is) and POST /api/auth/token/revoke.
  idpApiUrl: string;
  clientId: string;
  // <public URL>/auth/callback, as the client has it registered.
  redirectUri: string;
  usersFile: string;
  // Served over https: the cookies are Secure (the session's with the __Host- prefix).
  secureCookies: boolean;
}

/** How this console runs (console/server/config.ts), fixed at start. */
export interface IConsoleSettings {
  mode: IConsoleMode;
  // The console's own project (QA_CONSOLE_PROJECT): its config, .env and plugins.
  project: string;
  host: string;
  port: number;
  // Where people open it; also the only Host and Origin a server accepts.
  publicUrl: string;
  // publicUrl when other people can open the console (a server), else null: no link to it goes
  // into an issue.
  shareableUrl: string | null;
  allowedHosts: ReadonlySet<string>;
  allowedOrigins: ReadonlySet<string>;
  dataDir: string;
  runsDir: string;
  // <data dir>/state: sessions and the audit log.
  stateDir: string;
  maxActiveRuns: number;
  // Recordings at once (QA_CONSOLE_RECORDINGS_MAX); 0: recording is off.
  recordingsMax: number;
  keepRuns: number;
  // Which image this is (QA_CONSOLE_BUILD): a deploy is checked against it.
  build: string;
  // CI may send its runs with one of these (QA_CONSOLE_INGEST_TOKENS); none: it may not.
  ingestTokens: readonly string[];
  // null: nobody signs in (a local console).
  login: ILoginSettings | null;
  // null: the tests come from the working tree (a local console).
  git: IGitSettings | null;
  // null: run files are served from the console's own origin.
  files: IFilesSettings | null;
  // Who runs branch code (QA_CONSOLE_RUNNERS).
  runners: IRunnerKind;
  // Whether it offers environments only a developer's machine reaches (local_only): not a server.
  localOnlyEnvironments: boolean;
  // Agent checks (Hermes): its command and each provider's model key (none: no agent checks).
  agents: IAgentSettings;
  // The S3 bucket skills live in (QA_CONSOLE_SKILLS_*); null: where the mode keeps them.
  skillRegistry: ISkillRegistrySettings | null;
  // Where tests written in the console are kept (QA_CONSOLE_TESTS_STORE).
  testStore: ITestStoreSetting;
  // The issue trackers set up (QA_CONSOLE_JIRA_*, QA_CONSOLE_CLICKUP_TOKEN); a tracker whose
  // field is null is not offered.
  trackers: ITrackerSettings;
}

export interface IJiraSettings {
  // The site, without a trailing slash.
  url: string;
  email: string;
  token: string;
}

export interface IClickUpSettings {
  token: string;
}

export interface ITrackerSettings {
  jira: IJiraSettings | null;
  clickup: IClickUpSettings | null;
}

/** A tracker's project (Jira), list (ClickUp), issue type or a field's allowed value. */
export interface ITrackerChoice {
  id: string;
  name: string;
}

/** A field of a project's issue type, as the template fills it. */
export interface ITrackerField {
  id: string;
  name: string;
  required: boolean;
  // How the template's text becomes the field's value.
  type: ITrackerFieldType;
  // The allowed values of an option/options field, else [].
  options: ITrackerChoice[];
}

export interface ITrackerIssue {
  key: string;
  url: string;
  summary: string;
}

/** Where an issue goes: a Jira project and issue type, or a ClickUp list (no issue type). */
export interface ITrackerTarget {
  project: string;
  issueType: string | null;
}

export interface ITrackerFile {
  name: string;
  bytes: Uint8Array;
  type: string;
}

/** One issue tracker (console/server/trackers/: the TRACKERS map). */
export interface ITracker {
  readonly kind: ITrackerKind;
  // "Jira", "ClickUp".
  readonly label: string;
  // The field an issue type must have to carry the fingerprint label (Jira: "labels"); null: the
  // tracker marks its issues another way.
  readonly fingerprintField: string | null;
  // ClickUp: its lists.
  projects(): Promise<ITrackerChoice[]>;
  // ClickUp: [].
  issueTypes(project: string): Promise<ITrackerChoice[]>;
  fields(target: ITrackerTarget): Promise<ITrackerField[]>;
  // A field's text as the tracker will take it (Jira: a summary on one line, cut to 255
  // characters); the draft shows it, create sends it. Fitting a fitted text changes nothing.
  fitValue(fieldId: string, text: string): string;
  // The newest open issue carrying the fingerprint label, in the target's project.
  findOpen(
    target: ITrackerTarget,
    label: string
  ): Promise<ITrackerIssue | null>;
  // values: the template's rendered text per field id; label: the failure's fingerprint.
  create(
    target: ITrackerTarget,
    fields: ITrackerField[],
    values: Record<string, string>,
    label: string
  ): Promise<ITrackerIssue>;
  comment(issueKey: string, markdown: string): Promise<void>;
  attach(issueKey: string, file: ITrackerFile): Promise<void>;
}

/** Where the issue service reads a run and its state (RunManager). */
export interface IRunDetails {
  detail(id: string): IRunDetail;
}

/** Builds a tracker from the console's settings; null: not set up. */
export type ITrackerFactory = (
  settings: ITrackerSettings,
  fetcher: typeof fetch
) => ITracker | null;

/** One HTTP request to a tracker (trackerHttp). */
export interface ITrackerRequest {
  // The tracker's name, which starts every error message.
  label: string;
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  // Sent as JSON; FormData goes as multipart (fetch writes its Content-Type).
  body?: unknown;
  // Strings no error message may carry (the token, the credentials, the account's email).
  secrets: string[];
  // The tracker's own error text from an error answer's body (parsed JSON or text), or null.
  describeError: (body: unknown) => string | null;
  // Default 15000.
  timeoutMs?: number;
}

/** What a versioned store keeps (console/server/stores/): skills or tests. */
export interface IStoreFiles {
  // The file of each version: v<n>/<fileName>.
  fileName: string;
  // Its folder in a bucket, under the settings' prefix ("skills/", "tests/").
  registryFolder: string;
  // Its mirror's folder in the data folder.
  mirrorDir: string;
  // Names may hold "/" (a test's path under tests/); a skill's may not.
  nested: boolean;
  // The text a version is stored as (a skill gets its schema header).
  asStored: (yaml: string) => string;
}

/** One name of a versioned store: its newest text and every version. */
export interface IStoredEntry {
  name: string;
  yaml: string;
  hash: string;
  version: number | null;
  versions: ISkillVersion[];
  prod: ISkillPromotion | null;
}

/** An object of a bucket: its key and ETag. */
export interface IBucketObject {
  key: string;
  etag: string;
}

/** A bucket, through the S3 API (SkillBucket): list a folder, read, write, remove. */
export interface IBucket {
  list(folder: string): Promise<IBucketObject[]>;
  read(key: string): Promise<string>;
  // `onlyIfNew`: refused (409) when the key is there already; `ifMatch`: refused (409) when the
  // object is no longer at that ETag (another console changed it).
  write(
    key: string,
    text: string,
    onlyIfNew: boolean,
    ifMatch?: string
  ): Promise<void>;
  remove(key: string): Promise<void>;
}

export type ITestStoreSetting = "folder" | "s3";

/** A stored test as a run takes it: its path under tests/, its version, its text. */
export interface IResolvedStoredTest {
  path: string;
  version: number | null;
  yaml: string;
}

/** A stored skill as a run's agent steps take it: its name, the version its channel runs, its skill.yaml. */
export interface IStoredSkillFile {
  name: string;
  version: number;
  yaml: string;
}

/** A stored skill a run took (record.storedSkills, its stored-skills.json). */
export interface IStoredSkillRef {
  name: string;
  version: number;
}

/** What a tests run took of the store's skills (its record), and why some are not there. */
export interface IRunSkills {
  skills: IStoredSkillRef[];
  // The versions of the run it retries that the store no longer has; null: none.
  skipped: string | null;
}

/** A skill as a run's folder gets it: its file, or none (yaml null) when the store lost it. */
export interface IPlacedSkill {
  name: string;
  version: number;
  // null: a retry's version the store no longer has, marked unavailable in the manifest.
  yaml: string | null;
}

/** The tests written in the console (console/server/tests/test-stores.ts), by path under tests/. */
export interface ITestStore {
  readonly kind: "working-tree" | "console" | "registry";
  // Why this console may not write it; null: it may.
  readonly readOnly: string | null;
  // A stored test replaces the repository's file of the same path.
  readonly wins: boolean;
  list(): IStoredEntry[];
  current(testPath: string): IStoredEntry | null;
  yamlOf(testPath: string, version: number): string | null;
  add(testPath: string, yaml: string, by: string | null): Promise<void>;
  replace(
    testPath: string,
    yaml: string,
    basedOn: string,
    by: string | null
  ): Promise<void>;
  promote(testPath: string, version: number, by: string | null): Promise<void>;
  removable(testPath: string): boolean;
  remove(testPath: string): Promise<void>;
  // The versions an environment's test_channel runs ([] for the working tree: a run has tests/).
  resolve(channel: ISkillChannel): IResolvedStoredTest[];
}

export interface ISkillRegistrySettings {
  bucket: string;
  // The S3 API's address, e.g. https://s3.amazonaws.com, and its signing region.
  endpoint: string;
  region: string;
  // Where in the bucket ("" or a folder ending in /), e.g. one of its own for a test.
  prefix: string;
  // Path-style addresses (endpoint/bucket/key), as MinIO wants; Spaces takes bucket.endpoint.
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface IAgentSettings {
  hermes: string;
  // Each provider's key; null: its models are not offered.
  apiKeys: Record<IAgentProvider, string | null>;
  // What checks may spend in a day (UTC), in dollars.
  dailyUsd: number;
}

/** What the console hands an agent check (agents/agent-run.mts), as <run dir>/agent.json. */
export interface IAgentRunConfig {
  runId: string;
  runDir: string;
  env: string;
  skill: string;
  // What the skill gets after the environment ("" for nothing).
  arguments: string;
  model: string;
  // The model's provider as Hermes names it (--provider), and the variable holding its key: the
  // check gets the key in it and hands it to Hermes in the Hermes home's .env.
  provider: string;
  keyVariable: string;
  // Whether the provider bills writing to its cache; false: those tokens count as new input.
  cacheWrites: boolean;
  // What the titles of the data the check creates start with (its Clean up finds them by it).
  dataPrefix: string;
  // The hermes command.
  hermes: string;
  // The environment's agent home (HOME) and its Hermes home inside (HERMES_HOME).
  home: string;
  hermesHome: string;
  // hermes/skills of the run's tests, and the hermes/ folder of nemo-qa holding the files every
  // skill shares (the contract, the marking helper).
  skillsFolder: string;
  sharedFolder: string;
  // The folder of a skill from the console's store (its SKILL.md), which replaces the commit's
  // skill of that name; null: the commit's skill runs.
  storedSkill: string | null;
  maxTurns: number;
  runBudgetSeconds: number;
  toolsets: string[];
  // The browser window, "width,height".
  windowSize: string;
  // The app's address the skills test (QA_<prefix>_URL), as the console's config has it.
  baseUrl: { variable: string; url: string };
  // Dollars per million tokens, for the estimate.
  usdPerMillion: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  // Where the QA account signs in, and the variables holding it (its password goes to Hermes's
  // vault, never to the agent); null: the environment names no login_origin.
  login: {
    origin: string;
    identifierVariable: string;
    passwordVariable: string;
  } | null;
}

/** Where run files are served (QA_CONSOLE_FILES_URL): an origin of their own. */
export interface IFilesSettings {
  // The origin, e.g. https://qa-files.example.com
  url: string;
  // Its Host header value.
  host: string;
}

/** An inline mark of Atlassian Document Format text. */
export type IAdfMark =
  | { type: "strong" }
  | { type: "code" }
  | { type: "link"; attrs: { href: string } };

export interface IAdfText {
  type: "text";
  text: string;
  marks?: IAdfMark[];
}

export interface IAdfHardBreak {
  type: "hardBreak";
}

export interface IAdfParagraph {
  type: "paragraph";
  content: (IAdfText | IAdfHardBreak)[];
}

export interface IAdfHeading {
  type: "heading";
  attrs: { level: 1 | 2 | 3 };
  content: IAdfText[];
}

export interface IAdfListItem {
  type: "listItem";
  content: IAdfParagraph[];
}

export interface IAdfBulletList {
  type: "bulletList";
  content: IAdfListItem[];
}

export interface IAdfCodeBlock {
  type: "codeBlock";
  content: IAdfText[];
}

export type IAdfBlock =
  | IAdfParagraph
  | IAdfHeading
  | IAdfBulletList
  | IAdfCodeBlock;

/** The body Jira takes for a rich-text field (never an empty `content`). */
export interface IAdfDocument {
  type: "doc";
  version: 1;
  content: IAdfBlock[];
}
