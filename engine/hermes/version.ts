// The Hermes Agent commit nemo runs: `nemo ci install-hermes` installs it, and the console's image
// (Dockerfile: ARG HERMES_COMMIT, which `nemo validate` checks against this) is built with it.
export const HERMES_COMMIT = "2bd378ed1b8d6bf2192cb26e0a55ff3091e6bd19";
