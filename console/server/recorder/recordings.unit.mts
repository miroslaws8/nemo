import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type {
  IRecorderCommand,
  IRecorderInput,
  IRecorderMessage,
} from "../../../engine/types/index.ts";
import { recordingMessageSchema } from "../../shared/api.ts";
import type { IRecordingMessage } from "../../shared/types.ts";
import { HttpError } from "../http-error.ts";
import {
  RECORDING_FRAME_BACKLOG_BYTES,
  RECORDING_READY_MS,
  RECORDING_STOP_MS,
} from "../settings.ts";
import type {
  IRecorderProcess,
  IRecordingDeps,
  IRecordingListener,
} from "../types.ts";
import { Recordings } from "./recordings.ts";

// The recordings service with a fake recorder: it says `ready` (or `needs-login` and exits 3, or
// nothing) on the next tick, and the test says the rest.

type IScript = "ready" | "needs-login" | "silent";

const IDLE_MS = 10 * 60_000;
const MAX_MS = 60 * 60_000;
const GRACE_MS = 60_000;
const READY: IRecorderMessage = {
  type: "ready",
  viewport: { width: 412, height: 839 },
  touch: true,
};

class FakeRecorder implements IRecorderProcess {
  readonly sent: IRecorderCommand[] = [];
  killed = false;
  private readonly messageListeners: ((message: IRecorderMessage) => void)[] =
    [];
  private readonly exitListeners: ((code: number | null) => void)[] = [];

  constructor(readonly env: string, readonly path: string, script: IScript) {
    const opening: Record<IScript, () => void> = {
      ready: () => this.emit(READY),
      "needs-login": () => {
        this.emit({ type: "needs-login" });
        this.exit(3);
      },
      silent: () => undefined,
    };
    setImmediate(opening[script]);
  }

  send(command: IRecorderCommand): void {
    this.sent.push(command);
  }

  onMessage(listener: (message: IRecorderMessage) => void): void {
    this.messageListeners.push(listener);
  }

  onExit(listener: (code: number | null) => void): void {
    this.exitListeners.push(listener);
  }

  kill(): void {
    this.killed = true;
    setImmediate(() => this.exit(null));
  }

  emit(message: IRecorderMessage): void {
    for (const listener of this.messageListeners) {
      listener(message);
    }
  }

  exit(code: number | null): void {
    for (const listener of this.exitListeners) {
      listener(code);
    }
  }
}

class FakeListener implements IRecordingListener {
  readonly got: { message: IRecordingMessage; seq: number | null }[] = [];
  backlog = 0;
  closed = false;

  send(message: IRecordingMessage, seq: number | null): void {
    this.got.push({ message, seq });
  }

  backlogBytes(): number {
    return this.backlog;
  }

  close(): void {
    this.closed = true;
  }

  types(): string[] {
    return this.got.map((entry) => entry.message.type);
  }

  ended(): IRecordingMessage | undefined {
    return this.got.find((entry) => entry.message.type === "ended")?.message;
  }
}

interface IHarnessOptions {
  max?: number;
  scripts?: IScript[];
  sessionMissing?: boolean;
  logIn?: (env: string) => Promise<void>;
}

function harness(options: IHarnessOptions = {}): {
  recordings: Recordings;
  launched: FakeRecorder[];
  audits: { action: string; detail: unknown }[];
  logIns: { env: string; launchedBefore: number }[];
} {
  const scripts = [...(options.scripts ?? [])];
  const launched: FakeRecorder[] = [];
  const audits: { action: string; detail: unknown }[] = [];
  const logIns: { env: string; launchedBefore: number }[] = [];
  const deps: IRecordingDeps = {
    max: options.max ?? 2,
    idleMs: IDLE_MS,
    maxMs: MAX_MS,
    graceMs: GRACE_MS,
    launch: (env, path) => {
      const fake = new FakeRecorder(env, path, scripts.shift() ?? "ready");
      launched.push(fake);
      return fake;
    },
    logIn: async (env) => {
      logIns.push({ env, launchedBefore: launched.length });
      await options.logIn?.(env);
    },
    sessionMissing: () => options.sessionMissing ?? false,
    baseUrl: (env) => `https://${env}.example.test`,
    audit: (entry) => {
      audits.push(entry);
    },
    now: () => Date.now(),
  };
  return { recordings: new Recordings(deps), launched, audits, logIns };
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

// The service's HttpError is the CommonJS module's, not this file's import: check its shape.
function rejectsWith(
  status: number,
  message: string | RegExp
): (error: unknown) => boolean {
  return (error: unknown): boolean => {
    assert.ok(error instanceof Error, String(error));
    assert.ok("status" in error, error.message);
    assert.equal(error.status, status);
    if (typeof message === "string") {
      assert.equal(error.message, message);
    } else {
      assert.match(error.message, message);
    }
    return true;
  };
}

function step(args: string): IRecorderMessage {
  return {
    type: "step",
    step: { keyword: "click", args },
    words: args,
    fragile: false,
    writes: [],
    secret: false,
  };
}

const CLICK: IRecorderInput = { type: "click", x: 0.5, y: 0.5 };

describe("recordings", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  it("starts on ready with the environment's site and device", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann@example.test", "demo", "/");
    assert.match(started.id, /^rec-[0-9a-f]{12}$/);
    assert.deepEqual(
      { ...started, id: "" },
      {
        id: "",
        env: "demo",
        baseUrl: "https://demo.example.test",
        viewport: { width: 412, height: 839 },
        touch: true,
      }
    );
    assert.equal(launched[0]?.path, "/");
    assert.equal(recordings.active(), 1);
    recordings.stopAll();
  });

  it("a third recording is refused while two go", async () => {
    const { recordings, launched } = harness();
    await recordings.start("ann", "demo", "/");
    await recordings.start("bob", "demo", "/");
    await assert.rejects(
      recordings.start("cid", "demo", "/"),
      rejectsWith(429, "2 recordings are going: try again when one ends")
    );
    assert.equal(launched.length, 2);
    assert.equal(recordings.active(), 2);
    recordings.stopAll();
  });

  it("a person's second start replaces the first", async () => {
    const { recordings, launched, audits } = harness({ max: 1 });
    const first = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(first.id, "ann", listener, 0);
    const second = await recordings.start("ann", "demo", "/pricing");
    assert.notEqual(second.id, first.id);
    assert.equal(listener.ended()?.type, "ended");
    assert.deepEqual(
      { ...listener.ended(), message: "" },
      { type: "ended", reason: "replaced", message: "" }
    );
    assert.equal(listener.closed, true);
    assert.equal(launched[0]?.killed, true);
    assert.equal(launched[1]?.killed, false);
    assert.equal(recordings.active(), 1);
    assert.deepEqual(audits, [
      {
        action: "recording ended",
        detail: { id: first.id, env: "demo", reason: "replaced" },
      },
    ]);
    recordings.stopAll();
  });

  it("another person's id answers 404 for input, attach and stop", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    recordings.attach(started.id, "ann", new FakeListener(), 0);
    const notFound = rejectsWith(404, "no such recording");
    assert.throws(() => recordings.input(started.id, "bob", [CLICK]), notFound);
    assert.throws(
      () => recordings.attach(started.id, "bob", new FakeListener(), 0),
      notFound
    );
    assert.throws(() => recordings.stop(started.id, "bob"), notFound);
    assert.throws(() => recordings.stop("rec-000000000000", "ann"), notFound);
    assert.deepEqual(launched[0]?.sent, []);
    assert.equal(recordings.active(), 1);
    recordings.stopAll();
  });

  it("input goes to the recorder", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    recordings.attach(started.id, "ann", new FakeListener(), 0);
    recordings.input(started.id, "ann", [CLICK, { type: "text", text: "hi" }]);
    assert.deepEqual(launched[0]?.sent, [CLICK, { type: "text", text: "hi" }]);
    recordings.stopAll();
  });

  it("idle ten minutes ends it", async () => {
    const { recordings, launched, audits } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    mock.timers.tick(IDLE_MS - 1);
    assert.equal(listener.ended(), undefined);
    mock.timers.tick(1);
    assert.deepEqual(
      { ...listener.ended(), message: "" },
      { type: "ended", reason: "idle", message: "" }
    );
    assert.equal(launched[0]?.killed, true);
    assert.equal(recordings.active(), 0);
    assert.deepEqual(audits, [
      {
        action: "recording ended",
        detail: { id: started.id, env: "demo", reason: "idle" },
      },
    ]);
  });

  it("input keeps it alive, but sixty minutes end it anyway", async () => {
    const { recordings, audits } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    for (let minute = 5; minute < 60; minute += 5) {
      mock.timers.tick(5 * 60_000);
      recordings.input(started.id, "ann", [CLICK]);
    }
    assert.equal(listener.ended(), undefined);
    mock.timers.tick(5 * 60_000);
    assert.deepEqual(
      { ...listener.ended(), message: "" },
      { type: "ended", reason: "limit", message: "" }
    );
    assert.deepEqual(
      audits.map((entry) => entry.detail),
      [{ id: started.id, env: "demo", reason: "limit" }]
    );
    assert.equal(recordings.active(), 0);
  });

  it("no tab for the grace ends it", async () => {
    const { recordings, launched, audits } = harness();
    const started = await recordings.start("ann", "demo", "/");
    mock.timers.tick(GRACE_MS - 1);
    assert.equal(recordings.active(), 1);
    // A page that shows it and goes: the grace starts again from there.
    const listener = new FakeListener();
    const detach = recordings.attach(started.id, "ann", listener, 0);
    mock.timers.tick(GRACE_MS);
    detach();
    mock.timers.tick(GRACE_MS - 1);
    assert.equal(recordings.active(), 1);
    mock.timers.tick(1);
    assert.equal(recordings.active(), 0);
    assert.equal(launched[0]?.killed, true);
    assert.deepEqual(
      audits.map((entry) => entry.detail),
      [{ id: started.id, env: "demo", reason: "tab-closed" }]
    );
  });

  it("a stale detach does not start the grace", async () => {
    const { recordings } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const old = new FakeListener();
    const detachOld = recordings.attach(started.id, "ann", old, 0);
    const fresh = new FakeListener();
    recordings.attach(started.id, "ann", fresh, 0);
    assert.equal(old.closed, true);
    detachOld();
    mock.timers.tick(GRACE_MS * 2);
    assert.equal(recordings.active(), 1);
    recordings.stopAll();
  });

  it("a needs-login exit logs in once and starts again", async () => {
    const { recordings, launched, logIns } = harness({
      scripts: ["needs-login", "ready"],
    });
    const started = await recordings.start("ann", "staging", "/dashboard");
    assert.equal(started.env, "staging");
    assert.deepEqual(logIns, [{ env: "staging", launchedBefore: 1 }]);
    assert.equal(launched.length, 2);
    assert.equal(recordings.active(), 1);
    recordings.stopAll();
  });

  it("needs-login twice fails", async () => {
    const { recordings, launched, logIns } = harness({
      scripts: ["needs-login", "needs-login"],
    });
    await assert.rejects(
      recordings.start("ann", "staging", "/dashboard"),
      rejectsWith(502, "could not sign in")
    );
    assert.equal(logIns.length, 1);
    assert.equal(launched.length, 2);
    assert.equal(recordings.active(), 0);
  });

  it("a missing session logs in before launching", async () => {
    const { recordings, launched, logIns } = harness({
      sessionMissing: true,
    });
    await recordings.start("ann", "staging", "/");
    assert.deepEqual(logIns, [{ env: "staging", launchedBefore: 0 }]);
    assert.equal(launched.length, 1);
    recordings.stopAll();
  });

  it("a login that is refused as busy fails the start with its 409", async () => {
    const busy = "a run is using staging: try again when it ends";
    const { recordings, launched } = harness({
      sessionMissing: true,
      logIn: () => Promise.reject(new HttpError(409, busy)),
    });
    await assert.rejects(
      recordings.start("ann", "staging", "/"),
      rejectsWith(409, busy)
    );
    assert.equal(launched.length, 0);
    assert.equal(recordings.active(), 0);
  });

  it("a start replaced while it waits for the site fails with 409", async () => {
    const { recordings, launched } = harness({ scripts: ["silent", "ready"] });
    const first = assert.rejects(
      recordings.start("ann", "demo", "/"),
      rejectsWith(409, /ended before it started/)
    );
    const second = await recordings.start("ann", "demo", "/pricing");
    await first;
    assert.equal(launched[0]?.killed, true);
    assert.equal(launched[1]?.killed, false);
    assert.equal(recordings.active(), 1);
    recordings.stop(second.id, "ann");
    recordings.stopAll();
  });

  it("a start whose console stops during the sign-in launches nothing", async () => {
    let signedIn: () => void = () => undefined;
    const { recordings, launched } = harness({
      sessionMissing: true,
      logIn: () =>
        new Promise<void>((resolve) => {
          signedIn = resolve;
        }),
    });
    const starting = recordings.start("ann", "staging", "/");
    await nextTick();
    recordings.stopAll();
    assert.equal(recordings.active(), 0);
    signedIn();
    await assert.rejects(starting, rejectsWith(409, /ended before it started/));
    assert.equal(launched.length, 0);
    assert.equal(recordings.active(), 0);
  });

  it("a recorder that never shows the site fails the start after 30 s", async () => {
    const { recordings, launched } = harness({ scripts: ["silent"] });
    const starting = recordings.start("ann", "demo", "/");
    mock.timers.tick(RECORDING_READY_MS);
    await assert.rejects(starting, rejectsWith(504, /30 s/));
    assert.equal(launched[0]?.killed, true);
    assert.equal(recordings.active(), 0);
  });

  it("a recorder that refuses its input fails the start with its message", async () => {
    const { recordings, launched } = harness({ scripts: ["silent"] });
    const starting = recordings.start("ann", "demo", "/x");
    await nextTick();
    launched[0]?.emit({ type: "failed", message: "/x is not on the site" });
    launched[0]?.exit(2);
    await assert.rejects(starting, rejectsWith(400, "/x is not on the site"));
    assert.equal(recordings.active(), 0);
  });

  it("a recorder that fails ends the recording failed with its message", async () => {
    const { recordings, launched, audits } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    launched[0]?.emit({ type: "failed", message: "the page crashed" });
    launched[0]?.exit(1);
    assert.deepEqual(listener.ended(), {
      type: "ended",
      reason: "failed",
      message: "the page crashed",
    });
    assert.deepEqual(
      audits.map((entry) => entry.detail),
      [{ id: started.id, env: "demo", reason: "failed" }]
    );
    assert.equal(recordings.active(), 0);
  });

  it("needs-login is never forwarded", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    launched[0]?.emit({ type: "needs-login" });
    assert.deepEqual(listener.types(), ["ready"]);
    recordings.stopAll();
  });

  it("a stream attached after the first frame gets that frame", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    launched[0]?.emit({ type: "frame", jpeg: "AAAA" });
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    assert.deepEqual(
      listener.got.map((entry) => [entry.message.type, entry.seq]),
      [
        ["ready", 1],
        ["frame", null],
      ]
    );
    recordings.stopAll();
  });

  it("a reattached stream gets the steps after its seq, then only the newest frame", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const first = new FakeListener();
    const detach = recordings.attach(started.id, "ann", first, 0);
    const recorder = launched[0];
    recorder?.emit(step("A"));
    recorder?.emit({ type: "frame", jpeg: "AAAA" });
    recorder?.emit(step("B"));
    assert.deepEqual(
      first.got.map((entry) => [entry.message.type, entry.seq]),
      [
        ["ready", 1],
        ["step", 2],
        ["frame", null],
        ["step", 3],
      ]
    );
    detach();
    recorder?.emit(step("C"));
    recorder?.emit({ type: "frame", jpeg: "BBBB" });
    const second = new FakeListener();
    recordings.attach(started.id, "ann", second, 2);
    assert.deepEqual(
      second.got.map((entry) => [entry.message.type, entry.seq]),
      [
        ["step", 3],
        ["step", 4],
        ["frame", null],
      ]
    );
    assert.deepEqual(second.got.at(-1)?.message, {
      type: "frame",
      jpeg: "BBBB",
    });
    recordings.stopAll();
  });

  it("input with no stream attached is refused", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    assert.throws(
      () => recordings.input(started.id, "ann", [CLICK]),
      rejectsWith(409, "the recording's screen is not open")
    );
    assert.deepEqual(launched[0]?.sent, []);
    recordings.stopAll();
  });

  it("frames are skipped while the listener's backlog is over the limit, steps are not", async () => {
    const { recordings, launched } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    listener.backlog = RECORDING_FRAME_BACKLOG_BYTES;
    launched[0]?.emit({ type: "frame", jpeg: "AAAA" });
    launched[0]?.emit(step("A"));
    listener.backlog = RECORDING_FRAME_BACKLOG_BYTES - 1;
    launched[0]?.emit({ type: "frame", jpeg: "BBBB" });
    assert.deepEqual(listener.got.slice(1), [
      { message: step("A"), seq: 2 },
      { message: { type: "frame", jpeg: "BBBB" }, seq: null },
    ]);
    recordings.stopAll();
  });

  it("stopAll ends every recording as console-stopped", async () => {
    const { recordings, launched, audits } = harness();
    const first = await recordings.start("ann", "demo", "/");
    const second = await recordings.start("bob", "demo", "/");
    const listeners = [new FakeListener(), new FakeListener()];
    recordings.attach(first.id, "ann", listeners[0] ?? new FakeListener(), 0);
    recordings.attach(second.id, "bob", listeners[1] ?? new FakeListener(), 0);
    recordings.stopAll();
    for (const listener of listeners) {
      assert.deepEqual(
        { ...listener.ended(), message: "" },
        { type: "ended", reason: "console-stopped", message: "" }
      );
      assert.equal(listener.closed, true);
    }
    assert.ok(launched.every((recorder) => recorder.killed));
    assert.deepEqual(
      audits.map((entry) => entry.detail),
      [
        { id: first.id, env: "demo", reason: "console-stopped" },
        { id: second.id, env: "demo", reason: "console-stopped" },
      ]
    );
    assert.equal(recordings.active(), 0);
  });

  it("a stopped recording is not audited by the service", async () => {
    const { recordings, launched, audits } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    recordings.stop(started.id, "ann");
    // The recorder writes the typing it still held, then exits.
    assert.deepEqual(launched[0]?.sent, [{ type: "stop" }]);
    assert.throws(
      () => recordings.input(started.id, "ann", [CLICK]),
      rejectsWith(409, "the recording is stopping")
    );
    launched[0]?.emit(step("typed"));
    launched[0]?.exit(0);
    assert.deepEqual(listener.types(), ["ready", "step", "ended"]);
    assert.deepEqual(
      { ...listener.ended(), message: "" },
      { type: "ended", reason: "stopped", message: "" }
    );
    assert.deepEqual(audits, []);
    assert.equal(recordings.active(), 0);
  });

  it("a stop the recorder does not finish is killed", async () => {
    const { recordings, launched, audits } = harness();
    const started = await recordings.start("ann", "demo", "/");
    const listener = new FakeListener();
    recordings.attach(started.id, "ann", listener, 0);
    recordings.stop(started.id, "ann");
    assert.equal(recordings.active(), 1);
    mock.timers.tick(RECORDING_STOP_MS);
    assert.equal(launched[0]?.killed, true);
    assert.equal(listener.ended()?.type, "ended");
    assert.equal(recordings.active(), 0);
    // The kill's exit comes later: nothing ends twice.
    await nextTick();
    assert.equal(listener.types().filter((type) => type === "ended").length, 1);
    assert.deepEqual(audits, []);
  });

  it("max 0 turns recording off", async () => {
    const { recordings, launched } = harness({ max: 0 });
    await assert.rejects(
      recordings.start("ann", "demo", "/"),
      rejectsWith(
        409,
        "recording is off on this console (QA_CONSOLE_RECORDINGS_MAX=0)"
      )
    );
    assert.equal(launched.length, 0);
  });
});

describe("recording messages", () => {
  it("the stream carries the recorder's messages but needs-login, and ended", () => {
    const messages: unknown[] = [
      READY,
      { type: "frame", jpeg: "AAAA" },
      step("A"),
      {
        type: "picked",
        target: { role: "button", name: "Go" },
        words: "the Go button",
        fragile: false,
        text: "Go",
        path: "/",
      },
      { type: "page", path: "/", title: "Home" },
      { type: "notice", text: "a dialog" },
      { type: "failed", message: "crashed" },
      { type: "ended", reason: "idle", message: "no input" },
    ];
    for (const message of messages) {
      assert.equal(recordingMessageSchema.safeParse(message).success, true);
    }
    assert.equal(
      recordingMessageSchema.safeParse({ type: "needs-login" }).success,
      false
    );
  });
});
