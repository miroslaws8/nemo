import { Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { startAuthorRunRequestSchema } from "../../shared/api";
import type {
  IAuthorAnswer,
  IRunRecord,
  IStartAuthorRunRequest,
} from "../../shared/types";
import { isGuarded, requireOnEnvironment } from "../auth/permissions";
import { Access } from "../common/access.decorator";
import { Actor } from "../common/request-params";
import { ZodBodyPipe } from "../common/zod-body.pipe";
import { TEST_STORE } from "../core/tokens";
import { buildEnvironment } from "../../../engine/environment";
import { saveAuthoredTest } from "./save-authored";
import { HttpError } from "../http-error";
import { RunManager } from "../run-manager";
import { runIdFrom } from "../run-store";
import type { IActor, ITestStore } from "../types";
import { AuthorRuns } from "./author-runs";

// Writing a test with AI: start one (a run like the others from then on), read what it wrote,
// and add its verified draft to the tests (the working tree: a local console only).

@Controller("api")
export class AuthoringController {
  constructor(
    private readonly authors: AuthorRuns,
    private readonly manager: RunManager,
    @Inject(TEST_STORE) private readonly tests: ITestStore
  ) {}

  @Post("author-runs")
  @Access("runner")
  start(
    @Body(new ZodBodyPipe(startAuthorRunRequestSchema))
    request: IStartAuthorRunRequest,
    @Actor() actor: IActor
  ): Promise<IRunRecord> {
    const env = request.env.toLowerCase();
    requireOnEnvironment(
      actor,
      "act",
      isGuarded(env),
      `Writing a test on ${env}`
    );
    return this.manager.startAuthor(request, actor.email);
  }

  @Get("runs/:id/author")
  @Access("viewer")
  answer(@Param("id") id: string, @Actor() actor: IActor): IAuthorAnswer {
    const runId = this.authorRun(id);
    const env = this.manager.environmentOf(runId);
    requireOnEnvironment(
      actor,
      "read",
      isGuarded(env),
      `Reading a run of ${env}`
    );
    return this.authors.answer(runId);
  }

  @Post("runs/:id/author/save")
  @Access("runner")
  async save(
    @Param("id") id: string,
    @Actor() actor: IActor
  ): Promise<{ file: string }> {
    const runId = this.authorRun(id);
    const env = this.manager.environmentOf(runId);
    requireOnEnvironment(
      actor,
      "act",
      isGuarded(env),
      `Adding a test on ${env}`
    );
    const { result, draft } = this.authors.answer(runId);
    if (
      result === null ||
      draft === null ||
      result.verification?.verified !== true
    ) {
      throw new HttpError(409, "only a verified draft is added to the tests");
    }
    const saved = await saveAuthoredTest(
      this.tests,
      buildEnvironment(env).testsFolder,
      draft.file,
      draft.yaml,
      actor.email
    );
    return { file: `tests/${saved}` };
  }

  // Only a run this console started as an author run: another run's folder is written by branch
  // code, and its author/ files are not this route's to read.
  private authorRun(id: string): string {
    const runId = runIdFrom({ id });
    if (this.manager.detail(runId).run.author === null) {
      throw new HttpError(404, `${runId} is not a test written with AI`);
    }
    return runId;
  }
}
