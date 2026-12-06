#!/usr/bin/env bash
# nemo as a team gets it from npm (this repository's own check, not shipped): both packages built
# and packed (pnpm pack:packages → packed/), their file lists checked (scripts/check-tarball.mts),
# then installed from the tarballs into a new project outside this repository, the way a user
# installs them: `nemo init --example`, `nemo validate`, `nemo test` (the demo: the public landing
# of edplay.ai on a phone, 10 passed) and `nemo console --check`. Needs the repository's packages
# installed (root, console/server, console/web) and the network. packed/ stays for the release.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$PWD"
EXPECTED_PASSED=10

pnpm build
pnpm console:build
pnpm --silent pack:packages
VERSION="$(node -p 'require("./package.json").version')"
ENGINE_TARBALL="$REPO/packed/nemo-qa-$VERSION.tgz"
CONSOLE_TARBALL="$REPO/packed/nemo-qa-console-$VERSION.tgz"
pnpm exec tsx scripts/check-tarball.mts "$ENGINE_TARBALL" "$CONSOLE_TARBALL"

# A project of its own: nothing from this repository's environment or settings.
unset NEMO_ROOT QA_CONSOLE_PROJECT QA_CONSOLE_MODE QA_CONSOLE_PORT E2E_ENV E2E_PROFILE
for variable in $(env | sed -n 's/^\(npm_config_[^=]*\)=.*/\1/p'); do
  unset "$variable"
done
TEMPORARY="${TMPDIR:-/tmp}"
PROJECT="$(mktemp -d "${TEMPORARY%/}/nemo-pack-smoke.XXXXXX")"
trap 'rm -rf "$PROJECT"' EXIT
cd "$PROJECT"
echo "Project: $PROJECT"

npm init -y >/dev/null
# Both at once: the console depends on nemo-qa@$VERSION, which only the other tarball has.
npm install --save-dev --no-audit --no-fund "$ENGINE_TARBALL" "$CONSOLE_TARBALL"
npx nemo --version
npx nemo init --example --yes --no-install
# Chromium of the Playwright nemo-qa pins (cached: already there, nothing to download).
npx playwright install chromium
npx nemo validate
npx nemo test 2>&1 | tee test.log
if ! grep -Eq "^ +${EXPECTED_PASSED} passed" test.log; then
  echo "✗ nemo test: expected ${EXPECTED_PASSED} passed" >&2
  exit 1
fi
npx nemo console --check
echo "pack-smoke passed: nemo-qa and nemo-qa-console $VERSION install and run from their tarballs."
