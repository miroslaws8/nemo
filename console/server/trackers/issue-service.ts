import fs from "node:fs";
import path from "node:path";
import { TRACKER_LABELS } from "../../shared/api";
import { issueProposals } from "../../shared/failures";
import type { IPlaceholder } from "../../shared/issue-placeholders";
import type {
  IFiledIssue,
  IFileIssueAnswer,
  IFileIssueRequest,
  IIssueDraft,
  IIssueProposal,
  IIssueTemplate,
  IRunRecord,
  IRunState,
  ITestState,
  ITrackerKind,
} from "../../shared/types";
import { HttpError } from "../http-error";
import { runDirectory } from "../run-store";
import type {
  IRunDetails,
  ITracker,
  ITrackerField,
  ITrackerTarget,
} from "../types";
import type { IssueLedger } from "./issue-ledger";
import { placeholderValues, renderTemplate } from "./issue-template";
import type { TemplateStore } from "./template-store";

// A run's failure turned into an issue: the draft a person checks (the tracker's template filled
// from the run), then, on their click, the issue created (or a comment on the open one) with the
// failure's screenshot. Only an image inside the run's folder is ever attached.

// The names a screenshot may have; what it is comes from its bytes (IMAGE_SIGNATURES).
const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
]);

// A run folder is written by branch code: a file is an image only when its first bytes say so.
interface IImageSignature {
  type: string;
  matches: (bytes: Uint8Array) => boolean;
}

function startsWith(
  bytes: Uint8Array,
  expected: readonly number[],
  offset = 0
): boolean {
  return expected.every((byte, index) => bytes[offset + index] === byte);
}

const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
const IMAGE_SIGNATURES: readonly IImageSignature[] = [
  {
    type: "image/png",
    matches: (bytes) =>
      startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    type: "image/jpeg",
    matches: (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  },
  {
    type: "image/webp",
    matches: (bytes) => startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8),
  },
];

// A file larger than this is no screenshot of a page: it is never read into memory.
const MAX_SCREENSHOT_BYTES = 20 * 1024 * 1024;

// Where a failure's screenshot may be (run-folder-relative paths), the likeliest first.
type IScreenshotCandidates = (
  test: ITestState,
  proposal: IIssueProposal
) => string[];

// A test's failure: its `screenshot` attachment (taken when it failed), else its latest shot.
const failureScreenshots: IScreenshotCandidates = (test) => [
  ...test.attachments
    .filter((attachment) => attachment.name === "screenshot")
    .map((attachment) => attachment.path),
  ...(test.shot === null ? [] : [test.shot]),
];

// An agent's look: the shot it judged, named by its file name.
const lookScreenshots: IScreenshotCandidates = (test, proposal) => {
  const image = proposal.look?.image ?? null;
  if (image === null) {
    return [];
  }
  return test.shots
    .filter((shot) => path.basename(shot.path) === image)
    .map((shot) => shot.path);
};

const SCREENSHOTS: Record<IIssueProposal["kind"], IScreenshotCandidates> = {
  test: failureScreenshots,
  "agent-check": failureScreenshots,
  "agent-look": lookScreenshots,
};

interface IScreenshot {
  // Relative to the run folder, with forward slashes.
  path: string;
  // The bytes checked, which are the bytes sent, and the type they say.
  bytes: Uint8Array;
  type: string;
}

export interface ISetUpTracker {
  tracker: ITracker;
  template: IIssueTemplate;
}

interface IFailureContext {
  tracker: ITracker;
  template: IIssueTemplate;
  target: ITrackerTarget;
  run: IRunRecord;
  state: IRunState;
  proposal: IIssueProposal;
}

/** What was sent for the failure: the issue created, or the open one commented on. */
interface ISentIssue {
  key: string;
  url: string;
  action: IFiledIssue["action"];
}

function isWithin(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function hasImageName(file: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase());
}

function imageTypeOf(bytes: Uint8Array): string | null {
  return (
    IMAGE_SIGNATURES.find((signature) => signature.matches(bytes))?.type ?? null
  );
}

/** A regular file's bytes, read through one descriptor (what is checked is what is sent). */
function readRegularFile(file: string): Uint8Array | null {
  let descriptor: number;
  try {
    descriptor = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const stats = fs.fstatSync(descriptor);
    if (!stats.isFile() || stats.size > MAX_SCREENSHOT_BYTES) {
      return null;
    }
    return fs.readFileSync(descriptor);
  } catch {
    return null;
  } finally {
    fs.closeSync(descriptor);
  }
}

/**
 * The image at a run-relative path: an existing file inside the run folder (links followed),
 * named like an image and starting with an image's bytes.
 */
function imageInFolder(folder: string, relative: string): IScreenshot | null {
  const resolved = path.resolve(folder, relative);
  if (!isWithin(folder, resolved) || !hasImageName(resolved)) {
    return null;
  }
  let file: string;
  let realFolder: string;
  try {
    file = fs.realpathSync(resolved);
    realFolder = fs.realpathSync(folder);
  } catch {
    return null;
  }
  if (!isWithin(realFolder, file) || !hasImageName(file)) {
    return null;
  }
  const bytes = readRegularFile(file);
  const type = bytes === null ? null : imageTypeOf(bytes);
  if (bytes === null || type === null) {
    return null;
  }
  return {
    path: path.relative(folder, resolved).split(path.sep).join("/"),
    bytes,
    type,
  };
}

/** The text of a field by its id; "" when there is none (never an inherited property). */
export function textOf(texts: Record<string, string>, fieldId: string): string {
  return Object.hasOwn(texts, fieldId) ? texts[fieldId] ?? "" : "";
}

/** The names of the required fields without a value (never a labels field). */
export function missingFields(
  fields: ITrackerField[],
  valueOf: (field: ITrackerField) => string
): string[] {
  // A labels field is never empty: the tracker always adds the fingerprint label to it.
  return fields
    .filter(
      (field) =>
        field.required &&
        field.type !== "labels" &&
        valueOf(field).trim() === ""
    )
    .map((field) => field.name);
}

/** The values of the issue type's fields only: no other id ever reaches a tracker. */
function valuesOfFields(
  fields: ITrackerField[],
  values: Record<string, string>
): Record<string, string> {
  return Object.fromEntries(
    fields
      .filter((field) => Object.hasOwn(values, field.id))
      .map((field) => [field.id, textOf(values, field.id)])
  );
}

/** What a comment on the open issue says: where and when the failure came back, and what it is. */
function commentText(values: Record<IPlaceholder, string>): string {
  const seen = [values.env, values.commit, values["run.url"]]
    .filter((part) => part !== "")
    .join(" · ");
  return `Seen again on ${seen}\n\n${values.problem}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class IssueService {
  // One filing at a time per run, failure and tracker: a double click creates one issue.
  private readonly filing = new Map<string, Promise<IFileIssueAnswer>>();

  constructor(
    private readonly trackers: Map<ITrackerKind, ITracker>,
    private readonly templates: TemplateStore,
    private readonly ledger: IssueLedger,
    private readonly runs: IRunDetails,
    // The console's address when other people can open it; null: no run link goes in an issue.
    private readonly shareableUrl: string | null,
    private readonly runFolderOf: (runId: string) => string = runDirectory
  ) {}

  /** The issue a failure would make, from the saved template or one being edited (a preview). */
  async draft(
    kind: ITrackerKind,
    runId: string,
    fingerprint: string,
    by: string | null,
    template?: IIssueTemplate
  ): Promise<IIssueDraft> {
    const context = this.contextOf(kind, runId, fingerprint, template);
    const values = this.valuesOf(context, by);
    const [fields, duplicate] = await Promise.all([
      context.tracker.fields(context.target),
      context.tracker.findOpen(context.target, fingerprint),
    ]);
    const drafted = fields.map((field) => ({
      id: field.id,
      name: field.name,
      required: field.required,
      type: field.type,
      options: field.options.map((option) => ({
        id: option.id,
        name: option.name,
      })),
      // As the tracker will take it (a Jira summary on one line, cut to fit): what is sent.
      value: context.tracker.fitValue(
        field.id,
        renderTemplate(textOf(context.template.fields, field.id), values)
      ),
    }));
    const valueById = new Map(drafted.map((field) => [field.id, field.value]));
    const screenshot = this.screenshotOf(context);
    return {
      tracker: kind,
      fingerprint,
      label: fingerprint,
      fields: drafted,
      screenshot: screenshot === null ? null : { path: screenshot.path },
      attachScreenshot: context.template.attachScreenshot,
      duplicate:
        duplicate === null
          ? null
          : {
              key: duplicate.key,
              url: duplicate.url,
              summary: duplicate.summary,
            },
      filed: this.ledger.created(runId, fingerprint, kind),
      missing: missingFields(fields, (field) => valueById.get(field.id) ?? ""),
    };
  }

  /**
   * Creates the issue (or comments on the open one: commentOn), records it, then attaches the
   * screenshot. A second call for the same failure while one goes gets that one's answer.
   */
  file(
    kind: ITrackerKind,
    request: IFileIssueRequest,
    by: string | null
  ): Promise<IFileIssueAnswer> {
    const key = `${request.runId}|${request.fingerprint}|${kind}`;
    const going = this.filing.get(key);
    if (going !== undefined) {
      return going;
    }
    const filing = this.fileOnce(kind, request, by).finally(() => {
      this.filing.delete(key);
    });
    this.filing.set(key, filing);
    return filing;
  }

  /** Every issue filed for a run, oldest first. */
  filed(runId: string): IFiledIssue[] {
    return this.ledger.forRun(runId);
  }

  private async fileOnce(
    kind: ITrackerKind,
    request: IFileIssueRequest,
    by: string | null
  ): Promise<IFileIssueAnswer> {
    const { runId, fingerprint, commentOn } = request;
    const context = this.contextOf(kind, runId, fingerprint);
    const created = this.ledger.created(runId, fingerprint, kind);
    if (created !== null && commentOn === null) {
      throw new HttpError(409, `Already filed as ${created.key}`);
    }
    const sent =
      commentOn === null
        ? await this.create(context, request.values)
        : await this.comment(context, commentOn, by);
    const issue: IFiledIssue = {
      runId,
      fingerprint,
      tracker: kind,
      key: sent.key,
      url: sent.url,
      action: sent.action,
      by,
      at: new Date().toISOString(),
    };
    // Recorded before the attachment: a refused image never makes the issue be filed again.
    this.ledger.add(issue);
    const attachmentFailed = request.attachScreenshot
      ? await this.attachFailed(context, sent.key)
      : false;
    return { issue, attachmentFailed };
  }

  private async create(
    context: IFailureContext,
    values: Record<string, string>
  ): Promise<ISentIssue> {
    const { tracker, target, proposal } = context;
    const fields = await tracker.fields(target);
    const missing = missingFields(fields, (field) => textOf(values, field.id));
    if (missing.length > 0) {
      throw new HttpError(
        400,
        `Fill in the required fields first: ${missing.join(", ")}`
      );
    }
    const issue = await tracker.create(
      target,
      fields,
      valuesOfFields(fields, values),
      proposal.fingerprint
    );
    return { key: issue.key, url: issue.url, action: "created" };
  }

  /** Only on the failure's open issue as the tracker has it now: never on any other. */
  private async comment(
    context: IFailureContext,
    commentOn: string,
    by: string | null
  ): Promise<ISentIssue> {
    const { tracker, target, proposal } = context;
    const open = await tracker.findOpen(target, proposal.fingerprint);
    if (open === null || open.key !== commentOn) {
      throw new HttpError(
        409,
        `${commentOn} is not the open issue for this failure`
      );
    }
    await tracker.comment(open.key, commentText(this.valuesOf(context, by)));
    return { key: open.key, url: open.url, action: "commented" };
  }

  /** Attaches the failure's screenshot, if it has one; true: the tracker refused it. */
  private async attachFailed(
    context: IFailureContext,
    issueKey: string
  ): Promise<boolean> {
    const screenshot = this.screenshotOf(context);
    if (screenshot === null) {
      return false;
    }
    try {
      await context.tracker.attach(issueKey, {
        name: path.basename(screenshot.path),
        bytes: screenshot.bytes,
        type: screenshot.type,
      });
      return false;
    } catch (error) {
      console.warn(
        `The screenshot was not attached to ${issueKey}: ${errorText(error)}`
      );
      return true;
    }
  }

  /** The tracker and the template a draft uses: 409 while either is missing. */
  requireSetUp(kind: ITrackerKind, unsaved?: IIssueTemplate): ISetUpTracker {
    const tracker = this.trackers.get(kind);
    const template = unsaved ?? this.templates.get(kind);
    if (tracker === undefined || template === null) {
      throw new HttpError(
        409,
        `Set up the ${TRACKER_LABELS[kind]} format on the Trackers page first`
      );
    }
    return { tracker, template };
  }

  private contextOf(
    kind: ITrackerKind,
    runId: string,
    fingerprint: string,
    unsaved?: IIssueTemplate
  ): IFailureContext {
    const { tracker, template } = this.requireSetUp(kind, unsaved);
    const { run, state } = this.runs.detail(runId);
    const proposal = issueProposals(run, state).find(
      (candidate) => candidate.fingerprint === fingerprint
    );
    if (proposal === undefined) {
      throw new HttpError(404, `No failure ${fingerprint} in run ${runId}`);
    }
    return {
      tracker,
      template,
      target: { project: template.project, issueType: template.issueType },
      run,
      state,
      proposal,
    };
  }

  private valuesOf(
    context: IFailureContext,
    by: string | null
  ): Record<IPlaceholder, string> {
    return placeholderValues({
      run: context.run,
      state: context.state,
      proposal: context.proposal,
      runUrl:
        this.shareableUrl === null
          ? null
          : `${this.shareableUrl}/runs/${context.run.id}`,
      createdBy: by,
    });
  }

  private screenshotOf(context: IFailureContext): IScreenshot | null {
    const { run, state, proposal } = context;
    const test = state.tests[proposal.testId];
    if (test === undefined) {
      return null;
    }
    const folder = this.runFolderOf(run.id);
    for (const candidate of SCREENSHOTS[proposal.kind](test, proposal)) {
      const screenshot = imageInFolder(folder, candidate);
      if (screenshot !== null) {
        return screenshot;
      }
    }
    return null;
  }
}
