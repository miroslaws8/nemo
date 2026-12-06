import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser } from "@playwright/test";
import { DEFAULT_AUTHOR_IGNORE_WRITES } from "../ai/settings-schema";
import { PACKAGE_ROOT } from "../paths";
import type {
  IEnvironment,
  IRecorderCommand,
  IRecorderMessage,
} from "../types";
import { recorderMessageSchema } from "./protocol";
import { RecorderSession } from "./session";

// A recording on a local app: every element sits at a fixed place inside the top-left 200 x 400
// CSS pixels, so a point is the same on a desktop (1440 x 900) and on a phone (Pixel 7).

const SECRET = "s3cret";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 412, height: 839 };

// The middle of the element whose top is `top` (all are 30 px high, 10 → 190 px wide).
function at(
  top: number,
  viewport: { width: number; height: number }
): { x: number; y: number } {
  return { x: 100 / viewport.width, y: (top + 15) / viewport.height };
}

const TOP = {
  pricing: 10,
  search: 60,
  password: 110,
  add: 160,
  telemetry: 210,
  count: 260,
};

const HOME = `<!doctype html><html><head><title>Home</title><style>
  body { margin: 0 } .at { position: absolute; left: 10px; width: 180px; height: 30px; margin: 0; padding: 0; box-sizing: border-box }
</style></head><body>
  <a class="at" style="top:${TOP.pricing}px" href="/pricing">Pricing</a>
  <form action="/results" method="get"><input class="at" style="top:${TOP.search}px" name="q" placeholder="Search"></form>
  <input class="at" style="top:${TOP.password}px" type="password" aria-label="Password">
  <button class="at" style="top:${TOP.add}px" type="button" onclick="fetch('/api/items', { method: 'POST', body: '{}' })">Add item</button>
  <button class="at" style="top:${TOP.telemetry}px" type="button" onclick="fetch('/collect', { method: 'POST', body: '{}' })">Menu</button>
  <button class="at" style="top:${TOP.count}px" type="button" onclick="fetch('/clicked')">Count</button>
</body></html>`;

interface IApp {
  origin: string;
  hits: string[];
  server: http.Server;
}

async function startApp(): Promise<IApp> {
  const hits: string[] = [];
  const server = http.createServer((request, response) => {
    const address = request.url ?? "/";
    hits.push(`${request.method ?? "GET"} ${address}`);
    const pathname = new URL(address, "http://app.test").pathname;
    // Signed in by the saved session's cookie, else sent to the sign-in page.
    const signedIn = (request.headers.cookie ?? "").includes("sid=1");
    if (pathname === "/private" && !signedIn) {
      response.writeHead(302, { location: "/login" });
      response.end();
      return;
    }
    if (pathname === "/") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(HOME);
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      `<!doctype html><html><head><title>${pathname}</title></head><body><h1>${pathname}</h1><a href="/login">Sign in</a></body></html>`
    );
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the test server has no port");
  }
  return { origin: `http://127.0.0.1:${address.port}`, hits, server };
}

function environmentOf(
  baseUrl: string,
  changes: Partial<IEnvironment> = {}
): IEnvironment {
  return {
    name: "local",
    baseUrl,
    envPrefix: "LOCAL",
    apiUrl: null,
    allowedTiers: null,
    signsIn: false,
    authorWrites: false,
    device: null,
    testsFolder: null,
    guarded: false,
    branch: "main",
    localOnly: false,
    loginOrigin: null,
    skillChannel: "latest",
    testChannel: "latest",
    storageStatePath: "",
    apiTokenCookie: null,
    loginPath: "/",
    loginSubmit: null,
    loginDone: null,
    ...changes,
  };
}

const IGNORE = DEFAULT_AUTHOR_IGNORE_WRITES.map(
  (source) => new RegExp(source, "i")
);

type IStepMessage = Extract<IRecorderMessage, { type: "step" }>;

function stepsOf(messages: IRecorderMessage[]): IStepMessage[] {
  return messages.filter(
    (message): message is IStepMessage => message.type === "step"
  );
}

function noticesOf(messages: IRecorderMessage[]): string[] {
  return messages.flatMap((message) =>
    message.type === "notice" ? [message.text] : []
  );
}

async function eventually(
  condition: () => boolean,
  what: string,
  timeoutMs = 5_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("RecorderSession", () => {
  let browser: Browser;
  let app: IApp;

  before(async () => {
    app = await startApp();
    browser = await chromium.launch();
  });

  after(async () => {
    await browser.close();
    app.server.close();
  });

  async function record(
    commands: IRecorderCommand[],
    changes: Partial<IEnvironment> = {},
    startPath = "/"
  ): Promise<IRecorderMessage[]> {
    const messages: IRecorderMessage[] = [];
    const session = await RecorderSession.open(
      browser,
      {
        environment: environmentOf(app.origin, changes),
        startPath,
        ignoreWrites: IGNORE,
        settleMs: 200,
      },
      (message) => messages.push(message)
    );
    for (const command of commands) {
      await session.handle(command);
    }
    await session.close();
    return messages;
  }

  test("opening records ready, then goto of the start path", async () => {
    const messages = await record([]);
    const kinds = messages
      .map((message) => message.type)
      .filter((kind) => kind !== "frame");
    assert.equal(kinds[0], "ready");
    assert.deepEqual(messages[0], {
      type: "ready",
      viewport: DESKTOP,
      touch: false,
    });
    assert.deepEqual(stepsOf(messages)[0].step, {
      keyword: "goto",
      args: "/",
    });
    assert.equal(kinds[1], "step");
    assert.ok(
      messages.some(
        (message) =>
          message.type === "page" &&
          message.path === "/" &&
          message.title === "Home"
      )
    );
    for (const message of messages) {
      assert.ok(recorderMessageSchema.safeParse(message).success);
    }
  });

  test("a click becomes click on the link by role and name", async () => {
    const messages = await record([
      { type: "click", ...at(TOP.pricing, DESKTOP) },
    ]);
    const click = stepsOf(messages)[1];
    assert.deepEqual(click.step, {
      keyword: "click",
      args: { role: "link", name: "Pricing" },
    });
    assert.equal(click.words, 'the link "Pricing"');
    assert.equal(click.fragile, false);
    assert.deepEqual(click.writes, []);
    assert.ok(
      messages.some(
        (message) => message.type === "page" && message.path === "/pricing"
      )
    );
  });

  test("typing then Enter is one fill and one press", async () => {
    const messages = await record([
      { type: "click", ...at(TOP.search, DESKTOP) },
      { type: "text", text: "hel" },
      { type: "text", text: "lo" },
      { type: "key", key: "Enter" },
    ]);
    const steps = stepsOf(messages).map((message) => message.step);
    assert.deepEqual(steps.slice(2), [
      { keyword: "fill", args: { placeholder: "Search", value: "hello" } },
      { keyword: "press", args: "Enter" },
    ]);
    // Enter sent the form.
    assert.ok(app.hits.includes("GET /results?q=hello"));
  });

  test("a password is recorded without its value", async () => {
    const messages = await record([
      { type: "click", ...at(TOP.password, DESKTOP) },
      { type: "text", text: SECRET },
      { type: "key", key: "Tab" },
    ]);
    const fill = stepsOf(messages).find(
      (message) => message.step.keyword === "fill"
    );
    assert.ok(fill !== undefined);
    assert.deepEqual(fill.step, {
      keyword: "fill",
      args: { role: "textbox", name: "Password", value: "" },
      comment: "a password: not recorded",
    });
    assert.equal(fill.secret, true);
    assert.ok(!JSON.stringify(messages).includes(SECRET));
  });

  test("a click that posts to the app is marked writing", async () => {
    const messages = await record([{ type: "click", ...at(TOP.add, DESKTOP) }]);
    const click = stepsOf(messages)[1];
    assert.deepEqual(click.step.args, { button: "Add item" });
    assert.deepEqual(click.writes, ["POST /api/items"]);
  });

  test("telemetry is not a write", async () => {
    const messages = await record([
      { type: "click", ...at(TOP.telemetry, DESKTOP) },
    ]);
    const click = stepsOf(messages)[1];
    assert.deepEqual(click.step.args, { button: "Menu" });
    assert.deepEqual(click.writes, []);
    assert.ok(app.hits.includes("POST /collect"));
  });

  test("pick in check mode clicks nothing", async () => {
    app.hits.length = 0;
    const messages = await record([
      { type: "pick", ...at(TOP.count, DESKTOP) },
    ]);
    const picked = messages.find((message) => message.type === "picked");
    assert.deepEqual(picked, {
      type: "picked",
      target: { button: "Count" },
      words: 'the button "Count"',
      fragile: false,
      text: "Count",
      path: "/",
    });
    assert.equal(stepsOf(messages).length, 1);
    assert.ok(!app.hits.includes("GET /clicked"));
    // The same point clicked does reach the app: the pick above really clicked nothing.
    await record([{ type: "click", ...at(TOP.count, DESKTOP) }]);
    assert.ok(app.hits.includes("GET /clicked"));
  });

  test("goto off the site is refused with a notice", async () => {
    app.hits.length = 0;
    const messages = await record([
      { type: "goto", path: "//evil.test/x" },
      { type: "goto", path: "/pricing" },
    ]);
    assert.equal(noticesOf(messages).length, 1);
    assert.deepEqual(
      stepsOf(messages).map((message) => message.step),
      [
        { keyword: "goto", args: "/" },
        { keyword: "goto", args: "/pricing" },
      ]
    );
  });

  test("a highlight shows an element and records nothing", async () => {
    const messages = await record([
      { type: "highlight", target: { button: "Count" } },
      { type: "highlight", target: { text: "nowhere on the page" } },
      { type: "highlight", target: null },
      { type: "wheel", ...at(TOP.count, DESKTOP), dx: 0, dy: 300 },
    ]);
    assert.deepEqual(noticesOf(messages), []);
    assert.equal(stepsOf(messages).length, 1);
  });

  test("frames arrive", async () => {
    const messages: IRecorderMessage[] = [];
    const session = await RecorderSession.open(
      browser,
      {
        environment: environmentOf(app.origin),
        startPath: "/",
        ignoreWrites: IGNORE,
      },
      (message) => messages.push(message)
    );
    try {
      await eventually(
        () => messages.some((message) => message.type === "frame"),
        "a frame",
        3_000
      );
    } finally {
      await session.close();
    }
  });

  test("a start page that sends to the sign-in page needs a login", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "recorder-"));
    const storageStatePath = path.join(folder, "local.json");
    fs.writeFileSync(storageStatePath, '{"cookies":[],"origins":[]}');
    try {
      const messages = await record(
        [],
        { signsIn: true, loginPath: "/login", storageStatePath },
        "/private"
      );
      assert.deepEqual(
        messages.map((message) => message.type),
        ["needs-login"]
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a saved session signs the start page in", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "recorder-"));
    const storageStatePath = path.join(folder, "local.json");
    const cookie = {
      name: "sid",
      value: "1",
      domain: "127.0.0.1",
      path: "/",
      expires: -1,
      httpOnly: false,
      secure: false,
      sameSite: "Lax",
    };
    fs.writeFileSync(
      storageStatePath,
      JSON.stringify({ cookies: [cookie], origins: [] })
    );
    try {
      const messages = await record(
        [],
        { signsIn: true, loginPath: "/login", storageStatePath },
        "/private"
      );
      assert.equal(messages[0].type, "ready");
      assert.ok(messages.every((message) => message.type !== "needs-login"));
      assert.ok(
        messages.some(
          (message) => message.type === "page" && message.path === "/private"
        )
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test("where the app lands signed in is not the sign-in page", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "recorder-"));
    const storageStatePath = path.join(folder, "local.json");
    fs.writeFileSync(storageStatePath, '{"cookies":[],"origins":[]}');
    try {
      // As staging: login.path and login.done are both /dashboard.
      const messages = await record(
        [{ type: "goto", path: "/dashboard" }],
        {
          signsIn: true,
          loginPath: "/dashboard",
          loginDone: "/dashboard",
          storageStatePath,
        },
        "/dashboard"
      );
      assert.equal(messages[0].type, "ready");
      assert.deepEqual(noticesOf(messages), []);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a later sign-in page says the session ended", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "recorder-"));
    const storageStatePath = path.join(folder, "local.json");
    fs.writeFileSync(storageStatePath, '{"cookies":[],"origins":[]}');
    try {
      const messages = await record(
        [{ type: "goto", path: "/login" }],
        { signsIn: true, loginPath: "/login", storageStatePath },
        "/pricing"
      );
      assert.ok(
        noticesOf(messages).includes(
          "The session ended: stop and record again."
        )
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

interface IScriptRun {
  stdout: string;
  stderr: string;
  code: number | null;
}

// engine/scripts/record.ts on the demo environment pointed at the local app (QA_DEMO_URL): a
// phone (Pixel 7), touch.
function runScript(
  origin: string,
  lines: (messages: IRecorderMessage[]) => string[] | null
): Promise<IScriptRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "engine/scripts/record.ts",
        "--env",
        "demo",
        "--path",
        "/",
      ],
      {
        cwd: PACKAGE_ROOT,
        env: { ...process.env, QA_DEMO_URL: origin },
        stdio: ["pipe", "pipe", "pipe"],
      }
    );
    let stdout = "";
    let stderr = "";
    let sent = false;
    const messages: IRecorderMessage[] = [];
    const first = lines(messages);
    if (first !== null) {
      child.stdin.write(first.join(""));
      sent = true;
    }
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      const complete = stdout.split("\n").slice(0, -1);
      messages.length = 0;
      for (const line of complete) {
        messages.push(recorderMessageSchema.parse(JSON.parse(line)));
      }
      if (!sent) {
        const next = lines(messages);
        if (next !== null) {
          child.stdin.write(next.join(""));
          sent = true;
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout, stderr, code }));
  });
}

function line(command: IRecorderCommand): string {
  return `${JSON.stringify(command)}\n`;
}

describe("engine/scripts/record.ts", () => {
  let app: IApp;

  before(async () => {
    app = await startApp();
  });

  after(() => {
    app.server.close();
  });

  test("a password typed on a phone never reaches stdout or stderr", async () => {
    const run = await runScript(app.origin, (messages) =>
      messages.some((message) => message.type === "ready")
        ? [
            line({ type: "click", ...at(TOP.password, PHONE) }),
            line({ type: "text", text: SECRET }),
            line({ type: "key", key: "Tab" }),
            line({ type: "stop" }),
          ]
        : null
    );
    assert.equal(run.code, 0, run.stderr);
    const messages = run.stdout
      .split("\n")
      .filter((text) => text !== "")
      .map((text) => recorderMessageSchema.parse(JSON.parse(text)));
    assert.deepEqual(messages[0], {
      type: "ready",
      viewport: PHONE,
      touch: true,
    });
    const fill = stepsOf(messages).find(
      (message) => message.step.keyword === "fill"
    );
    assert.deepEqual(fill?.step.args, {
      role: "textbox",
      name: "Password",
      value: "",
    });
    assert.ok(!run.stdout.includes(SECRET));
    assert.ok(!run.stderr.includes(SECRET));
  });

  test("a bad line fails without echoing it, exit 2", async () => {
    const run = await runScript(app.origin, () => [
      `{"type":"text","text":"${SECRET}"\n`,
    ]);
    assert.equal(run.code, 2, run.stderr);
    assert.ok(run.stdout.includes('"type":"failed"'));
    assert.ok(!run.stdout.includes(SECRET));
    assert.ok(!run.stderr.includes(SECRET));
  });
});
