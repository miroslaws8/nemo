import { randomBytes } from "node:crypto";
import { RECORDER_EXIT_CODES } from "../../../engine/recorder/protocol";
import type { IRecorderInput, IRecorderMessage } from "../../../engine/types";
import type {
  IRecordingEnd,
  IRecordingMessage,
  IRecordingStarted,
} from "../../shared/types";
import { HttpError } from "../http-error";
import {
  RECORDING_FRAME_BACKLOG_BYTES,
  RECORDING_KEPT_MESSAGES,
  RECORDING_READY_MS,
  RECORDING_STOP_MS,
} from "../settings";
import type {
  IActiveRecording,
  IRecorderProcess,
  IRecorderStartOutcome,
  IRecordingDeps,
  IRecordingListener,
} from "../types";

// The console's recordings: who records (one each), how many at once, how long, and the
// environment's sign-in. Each is an engine/scripts/record.ts (deps.launch) whose messages go to
// the owner's page with a sequence number, so a stream that reconnects gets the steps it missed.
// It never logs what a message holds: a step may carry typed text.

type IPhase = IActiveRecording["phase"];

// How each end goes: a stop lets the recorder write what it still holds (typing not yet recorded)
// before it is killed; every end but the owner's stop is audited here (the stop request is
// audited as a request).
const ENDS: Record<IRecordingEnd, { graceful: boolean; audited: boolean }> = {
  stopped: { graceful: true, audited: false },
  idle: { graceful: false, audited: true },
  limit: { graceful: false, audited: true },
  replaced: { graceful: false, audited: true },
  "tab-closed": { graceful: false, audited: true },
  failed: { graceful: false, audited: true },
  "console-stopped": { graceful: false, audited: true },
};

// What a start answers when the recorder exits before its first screen (any other exit: 502).
const START_FAILURE_STATUS = new Map<number | null, number>([
  [RECORDER_EXIT_CODES.badInput, 400],
]);
const START_FAILURE_DEFAULT_STATUS = 502;

function minutes(milliseconds: number): string {
  const count = Math.round(milliseconds / 60_000);
  return count === 1 ? "1 minute" : `${count} minutes`;
}

function recordingId(): string {
  return `rec-${randomBytes(6).toString("hex")}`;
}

function startOutcome(
  code: number | null,
  failure: string | null
): IRecorderStartOutcome {
  if (code === RECORDER_EXIT_CODES.needsLogin) {
    return { kind: "needs-login" };
  }
  return {
    kind: "failed",
    error: new HttpError(
      START_FAILURE_STATUS.get(code) ?? START_FAILURE_DEFAULT_STATUS,
      failure ??
        `the recorder stopped before it showed the site (exit ${
          code ?? "killed"
        })`
    ),
  };
}

export class Recordings {
  private readonly recordings = new Map<string, IActiveRecording>();

  constructor(private readonly deps: IRecordingDeps) {}

  /** How many recordings go (starting ones included). */
  active(): number {
    return this.recordings.size;
  }

  /**
   * Starts a recording of `env` on `path` for `owner` (it replaces the owner's earlier one) and
   * answers once the recorder shows the site. Signs the environment in first when its session is
   * missing, or once when the recorder finds it needs one.
   */
  async start(
    owner: string,
    env: string,
    path: string
  ): Promise<IRecordingStarted> {
    const { max } = this.deps;
    if (max === 0) {
      throw new HttpError(
        409,
        "recording is off on this console (QA_CONSOLE_RECORDINGS_MAX=0)"
      );
    }
    const all = [...this.recordings.values()];
    const others = all.filter((recording) => recording.owner !== owner);
    if (others.length >= max) {
      throw new HttpError(
        429,
        `${max} recordings are going: try again when one ends`
      );
    }
    for (const earlier of all) {
      if (earlier.owner === owner) {
        this.end(earlier, "replaced", "you started another recording");
      }
    }
    const recording = this.register(owner, env);
    try {
      return await this.open(recording, path);
    } catch (error) {
      this.discard(recording);
      throw error;
    }
  }

  /** Sends the owner's input to the recorder; its screen must be open on a page. */
  input(id: string, owner: string, events: IRecorderInput[]): void {
    const recording = this.owned(id, owner);
    // Nothing is recorded that nobody sees.
    if (recording.listener === null) {
      throw new HttpError(409, "the recording's screen is not open");
    }
    if (recording.phase !== "recording") {
      throw new HttpError(409, "the recording is stopping");
    }
    recording.lastInputAt = this.deps.now();
    for (const event of events) {
      recording.process?.send(event);
    }
  }

  /**
   * Sends the recording's messages to `listener` (it replaces the earlier one), first those kept
   * after `after`. The function it returns detaches it; no page for the grace ends the recording.
   */
  attach(
    id: string,
    owner: string,
    listener: IRecordingListener,
    after: number
  ): () => void {
    const recording = this.owned(id, owner);
    const earlier = recording.listener;
    recording.listener = listener;
    this.clearTimer(recording, "grace");
    if (earlier !== null && earlier !== listener) {
      earlier.close();
    }
    for (const entry of recording.kept) {
      if (entry.seq > after) {
        listener.send(entry.message, entry.seq);
      }
    }
    if (recording.lastFrame !== null) {
      listener.send(recording.lastFrame, null);
    }
    return () => {
      // A page that reconnected has replaced it already.
      if (recording.listener !== listener) {
        return;
      }
      recording.listener = null;
      if (recording.phase === "recording") {
        this.startGrace(recording);
      }
    };
  }

  /** The owner stops it: the recorder writes what it still holds, then it ends `stopped`. */
  stop(id: string, owner: string): void {
    this.end(this.owned(id, owner), "stopped", "stopped");
  }

  /** The console stops: every recording ends now. */
  stopAll(): void {
    for (const recording of [...this.recordings.values()]) {
      this.end(recording, "console-stopped", "the console stopped");
    }
  }

  private register(owner: string, env: string): IActiveRecording {
    const recording: IActiveRecording = {
      id: recordingId(),
      owner,
      env,
      phase: "starting",
      process: null,
      failure: null,
      kept: [],
      lastFrame: null,
      nextSeq: 1,
      listener: null,
      lastInputAt: this.deps.now(),
      waiter: null,
      aborted: null,
      ending: null,
      timers: { idle: null, limit: null, grace: null, stop: null },
    };
    this.recordings.set(recording.id, recording);
    return recording;
  }

  private async open(
    recording: IActiveRecording,
    path: string
  ): Promise<IRecordingStarted> {
    const { env } = recording;
    let signedIn = false;
    if (this.deps.sessionMissing(env)) {
      await this.deps.logIn(env);
      signedIn = true;
      this.checkStarting(recording);
    }
    let outcome = await this.launch(recording, path);
    if (outcome.kind === "needs-login" && !signedIn) {
      await this.deps.logIn(env);
      this.checkStarting(recording);
      outcome = await this.launch(recording, path);
    }
    if (outcome.kind === "needs-login") {
      throw new HttpError(502, "could not sign in");
    }
    if (outcome.kind === "failed") {
      throw outcome.error;
    }
    this.begin(recording);
    return {
      id: recording.id,
      env,
      baseUrl: this.deps.baseUrl(env),
      viewport: outcome.viewport,
      touch: outcome.touch,
    };
  }

  // A recording ended while its start waited (replaced, the console stopping).
  private checkStarting(recording: IActiveRecording): void {
    if (recording.aborted !== null) {
      throw recording.aborted;
    }
  }

  // Launches a recorder and waits for its first screen, or the exit that comes instead.
  private launch(
    recording: IActiveRecording,
    path: string
  ): Promise<IRecorderStartOutcome> {
    return new Promise((resolve) => {
      const recorder = this.deps.launch(recording.env, path);
      recording.process = recorder;
      recording.failure = null;
      const timeout = setTimeout(() => {
        settle({
          kind: "failed",
          error: new HttpError(
            504,
            `the recorder did not show the site within ${
              RECORDING_READY_MS / 1000
            } s`
          ),
        });
      }, RECORDING_READY_MS);
      const settle = (outcome: IRecorderStartOutcome): void => {
        clearTimeout(timeout);
        recording.waiter = null;
        resolve(outcome);
      };
      recording.waiter = settle;
      recorder.onMessage((message) =>
        this.received(recording, recorder, message)
      );
      recorder.onExit((code) => this.exited(recording, recorder, code));
    });
  }

  private begin(recording: IActiveRecording): void {
    const { maxMs, idleMs } = this.deps;
    recording.phase = "recording";
    recording.lastInputAt = this.deps.now();
    recording.timers.limit = setTimeout(
      () =>
        this.end(
          recording,
          "limit",
          `a recording lasts at most ${minutes(maxMs)}`
        ),
      maxMs
    );
    this.scheduleIdle(recording, idleMs);
    if (recording.listener === null) {
      this.startGrace(recording);
    }
  }

  // Input does not move the timer: when it fires, it looks at the last input and waits the rest.
  private scheduleIdle(recording: IActiveRecording, delay: number): void {
    const { idleMs } = this.deps;
    recording.timers.idle = setTimeout(() => {
      const quiet = this.deps.now() - recording.lastInputAt;
      if (quiet >= idleMs) {
        this.end(recording, "idle", `no input for ${minutes(idleMs)}`);
        return;
      }
      this.scheduleIdle(recording, idleMs - quiet);
    }, delay);
  }

  private startGrace(recording: IActiveRecording): void {
    this.clearTimer(recording, "grace");
    recording.timers.grace = setTimeout(
      () => this.end(recording, "tab-closed", "no page showed the recording"),
      this.deps.graceMs
    );
  }

  private received(
    recording: IActiveRecording,
    recorder: IRecorderProcess,
    message: IRecorderMessage
  ): void {
    if (recorder !== recording.process || recording.phase === "finished") {
      return;
    }
    // For this service only: the start signs in and launches again.
    if (message.type === "needs-login") {
      return;
    }
    if (message.type === "failed") {
      recording.failure = message.message;
    }
    if (message.type === "ready") {
      recording.waiter?.({
        kind: "ready",
        viewport: message.viewport,
        touch: message.touch,
      });
    }
    if (message.type === "frame") {
      recording.lastFrame = message;
      // A frame a slow stream cannot take is dropped, never queued.
      const listener = recording.listener;
      if (
        listener !== null &&
        listener.backlogBytes() < RECORDING_FRAME_BACKLOG_BYTES
      ) {
        listener.send(message, null);
      }
      return;
    }
    this.keep(recording, message);
  }

  private exited(
    recording: IActiveRecording,
    recorder: IRecorderProcess,
    code: number | null
  ): void {
    if (recorder !== recording.process) {
      return;
    }
    const byPhase: Record<IPhase, () => void> = {
      starting: () => recording.waiter?.(startOutcome(code, recording.failure)),
      recording: () =>
        this.end(
          recording,
          "failed",
          recording.failure ?? `the recorder stopped (exit ${code ?? "killed"})`
        ),
      ending: () => this.finish(recording),
      finished: () => undefined,
    };
    byPhase[recording.phase]();
  }

  private keep(recording: IActiveRecording, message: IRecordingMessage): void {
    const seq = recording.nextSeq;
    recording.nextSeq += 1;
    recording.kept.push({ seq, message });
    if (recording.kept.length > RECORDING_KEPT_MESSAGES) {
      recording.kept.splice(0, recording.kept.length - RECORDING_KEPT_MESSAGES);
    }
    recording.listener?.send(message, seq);
  }

  private end(
    recording: IActiveRecording,
    reason: IRecordingEnd,
    message: string
  ): void {
    const byPhase: Record<IPhase, () => void> = {
      // Its start answers with why instead.
      starting: () => {
        recording.aborted = new HttpError(
          409,
          `the recording ended before it started: ${message}`
        );
        recording.waiter?.({ kind: "failed", error: recording.aborted });
        this.discard(recording);
      },
      recording: () => {
        recording.phase = "ending";
        recording.ending = { reason, message };
        this.clearTimer(recording, "idle");
        this.clearTimer(recording, "limit");
        this.clearTimer(recording, "grace");
        if (ENDS[reason].graceful) {
          recording.process?.send({ type: "stop" });
          recording.timers.stop = setTimeout(
            () => this.finish(recording),
            RECORDING_STOP_MS
          );
          return;
        }
        this.finish(recording);
      },
      // A stop still writing its last steps: anything else ends it now, as the stop it is.
      ending: () => {
        if (!ENDS[reason].graceful) {
          this.finish(recording);
        }
      },
      finished: () => undefined,
    };
    byPhase[recording.phase]();
  }

  // Sends `ended`, kills the recorder and forgets the recording; audits an end the owner did not ask for.
  private finish(recording: IActiveRecording): void {
    const ending = recording.ending;
    if (recording.phase === "finished" || ending === null) {
      return;
    }
    const { reason, message } = ending;
    this.discard(recording);
    this.keep(recording, { type: "ended", reason, message });
    recording.listener?.close();
    recording.listener = null;
    if (ENDS[reason].audited) {
      this.deps.audit({
        action: "recording ended",
        detail: { id: recording.id, env: recording.env, reason },
      });
    }
  }

  private discard(recording: IActiveRecording): void {
    for (const timer of Object.values(recording.timers)) {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
    recording.timers = { idle: null, limit: null, grace: null, stop: null };
    recording.phase = "finished";
    recording.process?.kill();
    if (this.recordings.get(recording.id) === recording) {
      this.recordings.delete(recording.id);
    }
  }

  private clearTimer(
    recording: IActiveRecording,
    name: keyof IActiveRecording["timers"]
  ): void {
    const timer = recording.timers[name];
    if (timer !== null) {
      clearTimeout(timer);
    }
    recording.timers[name] = null;
  }

  // Another person's recording is as unknown as one that ended.
  private owned(id: string, owner: string): IActiveRecording {
    const recording = this.recordings.get(id);
    if (recording === undefined || recording.owner !== owner) {
      throw new HttpError(404, "no such recording");
    }
    return recording;
  }
}
