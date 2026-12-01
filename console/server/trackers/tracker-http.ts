import { HttpError } from "../http-error";
import { redact } from "../redact";
import { TRACKER_ERROR_CHARS, TRACKER_TIMEOUT_MS } from "../settings";
import type { ITrackerRequest } from "../types";

const REDACTED = "[redacted]";

interface IAnswer {
  ok: boolean;
  status: number;
  statusText: string;
  text: string;
}

function withoutSecrets(text: string, secrets: string[]): string {
  const stripped = secrets
    .filter((secret) => secret !== "")
    .reduce((result, secret) => result.split(secret).join(REDACTED), text);
  return redact(stripped);
}

function encodedBody(body: unknown): {
  body: BodyInit | undefined;
  headers: Record<string, string>;
} {
  if (body === undefined) {
    return { body: undefined, headers: {} };
  }
  if (body instanceof FormData) {
    // fetch writes the multipart Content-Type with its boundary.
    return { body, headers: {} };
  }
  return {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  };
}

function parsedBody(text: string): unknown {
  if (text.trim() === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return text;
  }
}

/**
 * One request to a tracker: its answer's body (parsed JSON, else the text; null when empty).
 * A request that fails, times out or gets a non-2xx answer throws HttpError(502, "<Label>: …")
 * with the tracker's own message and none of the request's secrets.
 */
export async function trackerHttp(
  fetcher: typeof fetch,
  request: ITrackerRequest
): Promise<unknown> {
  const timeoutMs = request.timeoutMs ?? TRACKER_TIMEOUT_MS;
  const failure = (message: string): HttpError =>
    new HttpError(
      502,
      withoutSecrets(`${request.label}: ${message}`, request.secrets)
    );
  const signal = AbortSignal.timeout(timeoutMs);
  // Settles on the timeout even when the fetcher ignores the signal.
  const timedOut = new Promise<never>((_resolve, reject) => {
    signal.addEventListener(
      "abort",
      () => reject(failure(`no answer within ${timeoutMs / 1000} s`)),
      { once: true }
    );
  });
  const encoded = encodedBody(request.body);
  const exchange = async (): Promise<IAnswer> => {
    const response = await fetcher(request.url, {
      method: request.method,
      headers: { ...request.headers, ...encoded.headers },
      body: encoded.body,
      signal,
    });
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      text: await response.text(),
    };
  };

  let answer: IAnswer;
  try {
    answer = await Promise.race([exchange(), timedOut]);
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    throw failure(error instanceof Error ? error.message : String(error));
  }

  const body = parsedBody(answer.text);
  if (!answer.ok) {
    const trackerMessage =
      request.describeError(body) ??
      // Without secrets before the cut, so none is left half there.
      withoutSecrets(
        answer.text.replace(/\s+/g, " ").trim(),
        request.secrets
      ).slice(0, TRACKER_ERROR_CHARS);
    const message = trackerMessage === "" ? answer.statusText : trackerMessage;
    throw failure(`${answer.status} ${message}`.trim());
  }
  return body;
}
