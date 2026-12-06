#!/usr/bin/env bash
# nemo's own checks for every push and pull request (not shipped: a project runs `nemo ci validate`).
# No browser run, no credentials, nothing deployed.
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm install --frozen-lockfile
pnpm typecheck
# The console's server is a package of its own (NestJS): its packages, then its types.
pnpm --dir console/server install --frozen-lockfile
pnpm --dir console/server typecheck
pnpm format:check
pnpm unit

# nemo-qa as it ships, used by the demo project the way a team's project uses it: its config,
# tests and skills validate, and Playwright builds every environment × profile.
pnpm build
pnpm --dir examples/demo install --frozen-lockfile
(cd examples/demo && pnpm exec nemo ci validate)

bash -n hermes/install.sh
echo "All checks passed."
