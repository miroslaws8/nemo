import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import {
  addTestRequestSchema,
  promoteTestRequestSchema,
  replaceTestRequestSchema,
  testCheckRequestSchema,
} from "../../shared/api";
import { TEST_EDITOR, TEST_PROMOTER } from "../../shared/access";
import type {
  IPromoteTestRequest,
  IReplaceTestRequest,
  IStoredTest,
  ITestCheck,
  ITestCheckRequest,
  ITestList,
} from "../../shared/types";
import { Access } from "../common/access.decorator";
import { Actor, SearchParams } from "../common/request-params";
import { ZodBodyPipe } from "../common/zod-body.pipe";
import { requireOffered } from "../environments";
import { HttpError } from "../http-error";
import type { IActor } from "../types";
import { listScaffolds } from "./scaffolds";
import { TestBook } from "./test-book";

// The Tests pages (docs/guide.md → Test store): an environment's tests, and writing one in the
// console's store — checked, then saved as a new version. A test's path under tests/ is its id;
// in a URL it is encoded as one segment. Reading takes a viewer, writing TEST_EDITOR (a runner),
// promoting and deleting TEST_PROMOTER (an operator): console/shared/access.ts.

function pathOf(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw new HttpError(400, "not a test path");
  }
}

function versionOf(query: URLSearchParams): number | null {
  const version = query.get("version");
  if (version === null || version === "") {
    return null;
  }
  const number = Number(version);
  if (!Number.isInteger(number) || number < 1) {
    throw new HttpError(400, "version must be a whole number from 1");
  }
  return number;
}

@Controller("api/tests")
export class TestsController {
  constructor(private readonly book: TestBook) {}

  @Get()
  @Access("viewer")
  list(@SearchParams() query: URLSearchParams): Promise<ITestList> {
    const env = query.get("env");
    if (env === null || env === "") {
      throw new HttpError(400, "env is required");
    }
    return this.book.list(requireOffered(env.toLowerCase()).name);
  }

  // The scaffolds a new test starts from (before :path, which would take the word).
  @Get("scaffolds")
  @Access("viewer")
  scaffolds(): { scaffolds: { tier: string; yaml: string }[] } {
    return { scaffolds: listScaffolds() };
  }

  @Get(":path")
  @Access("viewer")
  detail(@Param("path") encoded: string): IStoredTest {
    return this.book.detail(pathOf(encoded));
  }

  @Get(":path/test.yaml")
  @Access("viewer")
  yaml(
    @Param("path") encoded: string,
    @SearchParams() query: URLSearchParams
  ): { yaml: string } {
    return { yaml: this.book.yamlOf(pathOf(encoded), versionOf(query)) };
  }

  // Changes nothing: the editor asks at every pause in typing (not in the audit log).
  @Post("check")
  @Access(TEST_EDITOR)
  @HttpCode(200)
  check(
    @Body(new ZodBodyPipe(testCheckRequestSchema)) request: ITestCheckRequest
  ): ITestCheck {
    return this.book.check(request.path, request.yaml);
  }

  @Post()
  @Access(TEST_EDITOR)
  add(
    @Body(new ZodBodyPipe(addTestRequestSchema)) request: ITestCheckRequest,
    @Actor() actor: IActor
  ): Promise<IStoredTest> {
    return this.book.add(request.path, request.yaml, actor.email);
  }

  @Post(":path/versions")
  @Access(TEST_EDITOR)
  replace(
    @Param("path") encoded: string,
    @Body(new ZodBodyPipe(replaceTestRequestSchema))
    request: IReplaceTestRequest,
    @Actor() actor: IActor
  ): Promise<IStoredTest> {
    return this.book.replace(
      pathOf(encoded),
      request.yaml,
      request.basedOn,
      actor.email
    );
  }

  // Prod runs the version promoted (its test_channel); the other environments the newest.
  @Post(":path/promote")
  @Access(TEST_PROMOTER)
  promote(
    @Param("path") encoded: string,
    @Body(new ZodBodyPipe(promoteTestRequestSchema))
    request: IPromoteTestRequest,
    @Actor() actor: IActor
  ): Promise<IStoredTest> {
    return this.book.promote(pathOf(encoded), request.version, actor.email);
  }

  // A POST like every change, so that the Origin check and the audit log take it too.
  @Post(":path/delete")
  @Access(TEST_PROMOTER)
  remove(@Param("path") encoded: string): Promise<{ deleted: string }> {
    return this.book.remove(pathOf(encoded));
  }
}
