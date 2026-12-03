/** Why a model was not asked: its key is not set, or the run spent its AI budget. */
export class AiUnavailableError extends Error {
  constructor(readonly reason: "no_key" | "budget", message: string) {
    super(message);
  }
}
