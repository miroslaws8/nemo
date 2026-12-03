#!/usr/bin/env bash
# Installs Hermes Agent for a CI run whose tests use `agent` (sourced by ci/run.sh; exports
# QA_HERMES). It is the Dockerfile's install, from the same pinned commit, into a Hermes home of
# its own under the cache (never ~/.hermes): the CI cache keeps it between runs, keyed on the
# Dockerfile. Without agent steps ci/run.sh never sources it.
_hermes_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
_hermes_commit=$(sed -n 's/^ARG HERMES_COMMIT=//p' "$_hermes_root/Dockerfile")
if ! [[ "$_hermes_commit" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Dockerfile: no 40-hex 'ARG HERMES_COMMIT=' to install Hermes from" >&2
  return 1 2>/dev/null || exit 1
fi
_hermes_home="${QA_HERMES_CACHE:-$HOME/.cache/nemo-hermes}/$_hermes_commit"

if [ ! -x "$_hermes_home/bin/hermes" ]; then
  _hermes_tmp=$(mktemp -d)
  (
    set -euo pipefail
    mkdir -p "$_hermes_home/bin"
    curl -fsSL "https://raw.githubusercontent.com/NousResearch/hermes-agent/${_hermes_commit}/scripts/install.sh" -o "$_hermes_tmp/install.sh"
    bash "$_hermes_tmp/install.sh" --commit "$_hermes_commit" --hermes-home "$_hermes_home" \
      --non-interactive --skip-browser --skip-computer-use
    HERMES_HOME="$_hermes_home" "$_hermes_home/hermes-agent/.hermes/bin/hermes" pm install --extra anthropic
    venv="$(python3 -c 'import glob, json, sys; print(json.load(open(glob.glob(sys.argv[1] + "/installs/*/facts.json")[0]))["packages"]["venv"]["environment"])' "$_hermes_home")"
    ln -sf "$venv/bin/hermes" "$_hermes_home/bin/hermes"
    "$_hermes_home/bin/hermes" --version
  ) || { rm -rf "$_hermes_tmp" "$_hermes_home/bin/hermes"; echo "hermes $_hermes_commit: install failed" >&2; return 1 2>/dev/null || exit 1; }
  rm -rf "$_hermes_tmp"
  echo "hermes $_hermes_commit: installed"
else
  echo "hermes $_hermes_commit: cached"
fi
export QA_HERMES="$_hermes_home/bin/hermes"
