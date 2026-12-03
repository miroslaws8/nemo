import crypto from "node:crypto";

// The token a server console gives each run for its model calls through the console (the model
// proxy): random, kept only in memory, and worthless once the run ends (revoke).

export class RunTokens {
  private readonly runs = new Map<string, string>();
  private readonly tokens = new Map<string, string>();

  issue(runId: string): string {
    this.revoke(runId);
    const token = crypto.randomBytes(32).toString("hex");
    this.runs.set(token, runId);
    this.tokens.set(runId, token);
    return token;
  }

  runOf(token: string): string | null {
    return this.runs.get(token) ?? null;
  }

  revoke(runId: string): void {
    const token = this.tokens.get(runId);
    if (token !== undefined) {
      this.runs.delete(token);
      this.tokens.delete(runId);
    }
  }
}
