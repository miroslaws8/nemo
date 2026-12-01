import { TRACKER_KINDS, TRACKER_LABELS } from "../../shared/api";
import type {
  IIssueTemplate,
  ITrackerInfo,
  ITrackerKind,
} from "../../shared/types";
import { HttpError } from "../http-error";
import type {
  ITracker,
  ITrackerChoice,
  ITrackerField,
  ITrackerTarget,
} from "../types";
import { missingFields, textOf } from "./issue-service";
import { unknownPlaceholders } from "./issue-template";
import type { TemplateStore } from "./template-store";

// Setting up a tracker on the Trackers page: which trackers this console has, a tracker's
// projects, issue types and fields to fill a template from, and saving the template. Only read
// from the tracker: nothing is sent to it from here.

// How long a tracker's projects, issue types and fields are kept: the page asks at every pick.
const LOOKUP_TTL_MS = 5 * 60 * 1000;

/** What a template is checked against before it is saved. */
export interface ITemplateCheck {
  template: IIssueTemplate;
  // The fields of the template's issue type, as the tracker has them now.
  fields: ITrackerField[];
  // The field the fingerprint label goes in (ITracker.fingerprintField).
  fingerprintField: string | null;
  issueTypeName: string;
  trackerLabel: string;
}

/** Why a template cannot be saved, one line per problem; [] when it can. */
export function templateProblems(check: ITemplateCheck): string[] {
  const { template, fields, fingerprintField } = check;
  const nameOf = (fieldId: string): string =>
    fields.find((field) => field.id === fieldId)?.name ?? fieldId;
  const problems: string[] = [];
  for (const [fieldId, text] of Object.entries(template.fields)) {
    const unknown = unknownPlaceholders(text);
    if (unknown.length > 0) {
      const names = unknown.map((name) => `\${${name}}`).join(", ");
      problems.push(`${nameOf(fieldId)}: unknown placeholder ${names}`);
    }
  }
  const missing = missingFields(fields, (field) =>
    textOf(template.fields, field.id)
  );
  for (const name of missing) {
    problems.push(`${name} is required: give it a value`);
  }
  if (
    fingerprintField !== null &&
    !fields.some((field) => field.id === fingerprintField)
  ) {
    problems.push(
      `Add the Labels field to the ${check.issueTypeName} create screen in ${check.trackerLabel}: the console marks its issues with a label to find them again`
    );
  }
  return problems;
}

/** A tracker's answers by key for a while; a failed answer is never kept. */
class TimedCache<TValue> {
  private readonly entries = new Map<
    string,
    { at: number; value: Promise<TValue> }
  >();

  constructor(private readonly now: () => number) {}

  get(key: string, load: () => Promise<TValue>): Promise<TValue> {
    const now = this.now();
    const kept = this.entries.get(key);
    if (kept !== undefined && now - kept.at <= LOOKUP_TTL_MS) {
      return kept.value;
    }
    const value = load();
    this.entries.set(key, { at: now, value });
    value.catch(() => {
      if (this.entries.get(key)?.value === value) {
        this.entries.delete(key);
      }
    });
    return value;
  }
}

export class TrackerSetup {
  private readonly projectCache: TimedCache<ITrackerChoice[]>;
  private readonly issueTypeCache: TimedCache<ITrackerChoice[]>;
  private readonly fieldCache: TimedCache<ITrackerField[]>;

  constructor(
    private readonly trackers: Map<ITrackerKind, ITracker>,
    private readonly templates: TemplateStore,
    now: () => number = Date.now
  ) {
    this.projectCache = new TimedCache(now);
    this.issueTypeCache = new TimedCache(now);
    this.fieldCache = new TimedCache(now);
  }

  /** Every tracker kind: whether this console has its settings, and its saved template. */
  list(): ITrackerInfo[] {
    return TRACKER_KINDS.map((kind) => ({
      kind,
      label: TRACKER_LABELS[kind],
      configured: this.trackers.has(kind),
      template: this.templates.get(kind),
    }));
  }

  async projects(kind: ITrackerKind): Promise<ITrackerChoice[]> {
    const tracker = this.trackerOf(kind);
    return this.projectCache.get(kind, () => tracker.projects());
  }

  async issueTypes(
    kind: ITrackerKind,
    project: string
  ): Promise<ITrackerChoice[]> {
    const tracker = this.trackerOf(kind);
    return this.issueTypeCache.get(JSON.stringify([kind, project]), () =>
      tracker.issueTypes(project)
    );
  }

  async fields(
    kind: ITrackerKind,
    target: ITrackerTarget
  ): Promise<ITrackerField[]> {
    const tracker = this.trackerOf(kind);
    return this.fieldCache.get(
      JSON.stringify([kind, target.project, target.issueType]),
      () => tracker.fields(target)
    );
  }

  /**
   * Saves the template once it fills its issue type: the fields read afresh (someone who just
   * added a field in the tracker saves again at once), 400 listing what is wrong.
   */
  async saveTemplate(
    kind: ITrackerKind,
    template: IIssueTemplate
  ): Promise<IIssueTemplate> {
    const tracker = this.trackerOf(kind);
    const [fields, issueTypes] = await Promise.all([
      tracker.fields({
        project: template.project,
        issueType: template.issueType,
      }),
      this.issueTypes(kind, template.project),
    ]);
    const issueType = template.issueType ?? "";
    const problems = templateProblems({
      template,
      fields,
      fingerprintField: tracker.fingerprintField,
      issueTypeName:
        issueTypes.find((choice) => choice.id === issueType)?.name ?? issueType,
      trackerLabel: TRACKER_LABELS[kind],
    });
    if (problems.length > 0) {
      throw new HttpError(
        400,
        `The template cannot be saved: ${problems.join("; ")}`
      );
    }
    this.templates.save(kind, template);
    return template;
  }

  private trackerOf(kind: ITrackerKind): ITracker {
    const tracker = this.trackers.get(kind);
    if (tracker === undefined) {
      throw new HttpError(
        409,
        `${TRACKER_LABELS[kind]} is not set up on this console: its QA_CONSOLE_* settings are missing`
      );
    }
    return tracker;
  }
}
