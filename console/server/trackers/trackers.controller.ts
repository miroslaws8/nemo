import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import {
  draftRequestSchema,
  fileIssueRequestSchema,
  saveTemplateRequestSchema,
  TRACKER_KINDS,
} from "../../shared/api";
import { TRACKER_EDITOR } from "../../shared/access";
import type {
  IDraftRequest,
  IFiledIssue,
  IFileIssueAnswer,
  IFileIssueRequest,
  IIssueDraft,
  IIssueTemplate,
  ITrackerInfo,
  ITrackerKind,
} from "../../shared/types";
import {
  isGuarded,
  requireOnEnvironment,
  requireRole,
} from "../auth/permissions";
import { Access } from "../common/access.decorator";
import { Actor, SearchParams } from "../common/request-params";
import { ZodBodyPipe } from "../common/zod-body.pipe";
import { requireReadable } from "../files/run-files";
import { HttpError } from "../http-error";
import { RunManager } from "../run-manager";
import { runIdFrom } from "../run-store";
import { requiredQuery } from "../system/system.controller";
import type { IActor, ITrackerChoice, ITrackerField } from "../types";
import { IssueService } from "./issue-service";
import { TrackerSetup } from "./tracker-setup";

// Issue trackers: setting one up (its projects, issue types and fields, the template), and a
// run's failure turned into an issue (the draft, then filing it on a person's click). Drafting
// and filing take the role of the run's environment (prod: an operator), as its files do.

/** The tracker kind of a route: 404 for any other (it names a file of the template store). */
function trackerKindFrom(value: string): ITrackerKind {
  const kind = TRACKER_KINDS.find((candidate) => candidate === value);
  if (kind === undefined) {
    throw new HttpError(404, `no tracker ${value}`);
  }
  return kind;
}

/** Acting on a run's failure takes the role its environment takes; 404 for an unknown run. */
function requireActOnRun(
  manager: RunManager,
  actor: IActor,
  runId: string,
  what: string
): void {
  const env = manager.environmentOf(runId);
  requireOnEnvironment(actor, "act", isGuarded(env), `${what} of ${env} runs`);
}

@Controller("api")
export class TrackersController {
  constructor(
    private readonly setup: TrackerSetup,
    private readonly issues: IssueService,
    private readonly manager: RunManager
  ) {}

  @Get("trackers")
  @Access("viewer")
  list(): ITrackerInfo[] {
    return this.setup.list();
  }

  @Get("trackers/:kind/projects")
  @Access("viewer")
  projects(@Param("kind") kind: string): Promise<ITrackerChoice[]> {
    return this.setup.projects(trackerKindFrom(kind));
  }

  @Get("trackers/:kind/issue-types")
  @Access("viewer")
  issueTypes(
    @Param("kind") kind: string,
    @SearchParams() query: URLSearchParams
  ): Promise<ITrackerChoice[]> {
    return this.setup.issueTypes(
      trackerKindFrom(kind),
      requiredQuery(query, "project")
    );
  }

  @Get("trackers/:kind/fields")
  @Access("viewer")
  fields(
    @Param("kind") kind: string,
    @SearchParams() query: URLSearchParams
  ): Promise<ITrackerField[]> {
    // ClickUp has no issue types; a tracker that needs one says so.
    const issueType = query.get("issueType") ?? "";
    return this.setup.fields(trackerKindFrom(kind), {
      project: requiredQuery(query, "project"),
      issueType: issueType === "" ? null : issueType,
    });
  }

  // A POST only to carry the template: nothing is sent to the tracker.
  @Post("trackers/:kind/template")
  @Access(TRACKER_EDITOR)
  saveTemplate(
    @Param("kind") kind: string,
    @Body(new ZodBodyPipe(saveTemplateRequestSchema)) template: IIssueTemplate
  ): Promise<IIssueTemplate> {
    return this.setup.saveTemplate(trackerKindFrom(kind), template);
  }

  // A POST only to carry the body: the tracker is read (fields, the open duplicate), not changed.
  @Post("trackers/:kind/draft")
  @Access("runner")
  draft(
    @Param("kind") kind: string,
    @Body(new ZodBodyPipe(draftRequestSchema)) request: IDraftRequest,
    @Actor() actor: IActor
  ): Promise<IIssueDraft> {
    const trackerKind = trackerKindFrom(kind);
    if (request.template !== undefined) {
      requireRole(
        actor,
        TRACKER_EDITOR,
        "Previewing an unsaved issue template"
      );
    }
    this.issues.requireSetUp(trackerKind, request.template);
    requireActOnRun(this.manager, actor, request.runId, "Drafting issues");
    return this.issues.draft(
      trackerKind,
      request.runId,
      request.fingerprint,
      actor.email,
      request.template
    );
  }

  @Post("trackers/:kind/issues")
  @Access("runner")
  file(
    @Param("kind") kind: string,
    @Body(new ZodBodyPipe(fileIssueRequestSchema)) request: IFileIssueRequest,
    @Actor() actor: IActor
  ): Promise<IFileIssueAnswer> {
    const trackerKind = trackerKindFrom(kind);
    requireActOnRun(this.manager, actor, request.runId, "Filing issues");
    return this.issues.file(trackerKind, request, actor.email);
  }

  @Get("runs/:id/issues")
  @Access("viewer")
  filed(@Param("id") id: string, @Actor() actor: IActor): IFiledIssue[] {
    const runId = runIdFrom({ id });
    requireReadable(this.manager, actor, runId);
    return this.issues.filed(runId);
  }
}
