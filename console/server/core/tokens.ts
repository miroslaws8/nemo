// Injection tokens of what has no class to inject by (settings, interfaces with several
// implementations); classes (RunManager, SseHub, CiSource, IngestService) are their own tokens.

export const SETTINGS = "qa-console:settings";
export const RUNNERS = "qa-console:runners";
export const WORKSPACE = "qa-console:workspace";
export const ACCESS = "qa-console:access-control";
export const SIGN_IN = "qa-console:sign-in";
export const RUN_FILES = "qa-console:run-files";
export const SKILL_STORE = "qa-console:skill-store";
export const TEST_STORE = "qa-console:test-store";
// The trackers this console has the settings of (Map<ITrackerKind, ITracker>).
export const TRACKERS = "qa-console:trackers";
