import {
  recordingMessageSchema,
  recordingStartedSchema,
  recordingStoppedSchema,
} from "@shared/api";
import type {
  IRecorderInput,
  IRecordingEnd,
  IRecordingMessage,
  IRecordingStarted,
} from "@shared/types";
import { onBeforeUnmount, ref } from "vue";
import type { InjectionKey, Ref } from "vue";
import { messageOf, postJson } from "@/lib/api";

// One recording of the test builder (Builder → Record): starts it on the console, listens to its
// stream (frames, recorded steps, notices, its end) and sends the person's input in batches. The
// recording is stopped when the page goes away: nothing keeps recording what nobody sees.

const INPUT_BATCH_MS = 50;
const INPUT_BATCH_MAX = 50;

export type IRecordingState = "idle" | "starting" | "recording" | "ended";

/** A step block asks the recording to outline its element on the screen (null: none). */
export const RECORDING_HIGHLIGHT: InjectionKey<
  (target: Record<string, unknown> | null) => void
> = Symbol("recording-highlight");

export function useRecording(onMessage: (message: IRecordingMessage) => void): {
  state: Ref<IRecordingState>;
  started: Ref<IRecordingStarted | null>;
  frame: Ref<string | null>;
  page: Ref<{ path: string; title: string } | null>;
  ended: Ref<{ reason: IRecordingEnd; message: string } | null>;
  failure: Ref<string | null>;
  start(env: string, path: string): Promise<void>;
  stop(): Promise<void>;
  send(event: IRecorderInput): void;
} {
  const state = ref<IRecordingState>("idle");
  const started = ref<IRecordingStarted | null>(null);
  const frame = ref<string | null>(null);
  const page = ref<{ path: string; title: string } | null>(null);
  const ended = ref<{ reason: IRecordingEnd; message: string } | null>(null);
  const failure = ref<string | null>(null);
  let source: EventSource | null = null;
  let pending: IRecorderInput[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  function close(): void {
    source?.close();
    source = null;
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    pending = [];
  }

  function receive(data: string): void {
    let body: unknown;
    try {
      body = JSON.parse(data);
    } catch {
      console.warn("recording: a message that is not JSON was dropped");
      return;
    }
    const parsed = recordingMessageSchema.safeParse(body);
    if (!parsed.success) {
      console.warn("recording: a message that does not fit was dropped");
      return;
    }
    const message = parsed.data;
    if (message.type === "frame") {
      frame.value = `data:image/jpeg;base64,${message.jpeg}`;
      return;
    }
    if (message.type === "page") {
      page.value = { path: message.path, title: message.title };
    }
    if (message.type === "ended") {
      ended.value = { reason: message.reason, message: message.message };
      state.value = "ended";
      close();
    }
    onMessage(message);
  }

  function listen(id: string): void {
    source = new EventSource(`/api/recordings/${id}/stream`);
    source.addEventListener("message", (event) => {
      receive(event.data);
    });
    source.addEventListener("error", () => {
      // EventSource reconnects by itself (Last-Event-ID); a recording that is gone answers 404
      // and the browser gives up: it ended.
      if (source !== null && source.readyState === EventSource.CLOSED) {
        if (state.value === "recording") {
          ended.value = {
            reason: "failed",
            message: "The recording's stream closed.",
          };
          state.value = "ended";
          onMessage({
            type: "ended",
            reason: "failed",
            message: "The recording's stream closed.",
          });
        }
        close();
      }
    });
  }

  async function flush(): Promise<void> {
    flushTimer = null;
    const id = started.value?.id;
    const events = pending.splice(0, INPUT_BATCH_MAX);
    if (
      id === undefined ||
      events.length === 0 ||
      state.value !== "recording"
    ) {
      return;
    }
    try {
      const response = await fetch(`/api/recordings/${id}/input`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ events }),
      });
      if (!response.ok && response.status !== 204) {
        failure.value = `The recording did not take the input (${response.status}).`;
      }
    } catch (error) {
      failure.value = messageOf(error);
    }
    if (pending.length > 0) {
      flushTimer = setTimeout(() => void flush(), INPUT_BATCH_MS);
    }
  }

  function send(event: IRecorderInput): void {
    if (state.value !== "recording") {
      return;
    }
    pending.push(event);
    if (flushTimer === null) {
      flushTimer = setTimeout(() => void flush(), INPUT_BATCH_MS);
    }
  }

  async function start(env: string, path: string): Promise<void> {
    close();
    state.value = "starting";
    failure.value = null;
    ended.value = null;
    frame.value = null;
    page.value = null;
    try {
      const recording = await postJson(
        "/api/recordings",
        { env, path },
        recordingStartedSchema
      );
      started.value = recording;
      state.value = "recording";
      listen(recording.id);
    } catch (error) {
      failure.value = messageOf(error);
      state.value = "idle";
    }
  }

  async function stop(): Promise<void> {
    const id = started.value?.id;
    if (id === undefined || state.value !== "recording") {
      return;
    }
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      await flush();
    }
    try {
      await postJson(`/api/recordings/${id}/stop`, {}, recordingStoppedSchema);
    } catch (error) {
      failure.value = messageOf(error);
    }
    // The stream brings `ended` (and the steps flushed before it); it closes itself then.
  }

  function stopOnLeave(): void {
    const id = started.value?.id;
    if (id !== undefined && state.value === "recording") {
      navigator.sendBeacon?.(
        `/api/recordings/${id}/stop`,
        new Blob(["{}"], { type: "application/json" })
      );
    }
    close();
  }

  window.addEventListener("pagehide", stopOnLeave);
  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", stopOnLeave);
    stopOnLeave();
  });

  return { state, started, frame, page, ended, failure, start, stop, send };
}
