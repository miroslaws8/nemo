# syntax=docker/dockerfile:1
# The QA Console as the team's server (docs/guide.md → QA Console → Docker), published as
# ghcr.io/miroslaws8/nemo-console:<version>: the nemo-qa-console package, the browsers of
# Playwright, git for the commits it tests and Hermes Agent for the agent checks. The tag must equal
# @playwright/test in package.json (pnpm validate checks it); a commit with another version gets its
# own Chromium in /data/browsers. The team's project goes into /project in an image FROM this one
# (console/deploy/README.md).
FROM mcr.microsoft.com/playwright:v1.65.0-noble

# git: clones the commits it tests; procps: ps finds runs again after a restart; tini: PID 1,
# hands SIGTERM to the console (which stops its runs first) and reaps what their browsers leave;
# sudo: branch code runs as qa-runner (open environments) or qa-runner-guarded (prod), never as
# the console (QA_CONSOLE_RUNNERS=sudo; console/runner-sudoers). The console is in both groups.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git procps tini sudo \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 1002 --user-group --create-home --shell /usr/sbin/nologin qa-runner \
 && useradd --uid 1003 --user-group --create-home --shell /usr/sbin/nologin qa-runner-guarded \
 && usermod --append --groups qa-runner,qa-runner-guarded pwuser \
 && install -d -m 0700 -o qa-runner -g qa-runner /home/qa-runner/tmp \
 && install -d -m 0700 -o qa-runner-guarded -g qa-runner-guarded /home/qa-runner-guarded/tmp
COPY console/runner-sudoers /etc/sudoers.d/qa-console
RUN chmod 0440 /etc/sudoers.d/qa-console \
 && visudo --check --file=/etc/sudoers.d/qa-console

# Hermes Agent (Nous Research): the LLM agent of the agent checks (hermes/, docs/guide.md → QA Console),
# pinned to a release commit and installed once into /opt/hermes, owned by root. Its dependency
# environment gets the anthropic package (the agent's provider); the runner users run that
# environment's own hermes (/usr/local/bin/qa-hermes) with a Hermes home of their own, so nothing
# is installed per runner and nothing under /opt/hermes is theirs to write. Its browser is the
# image's Playwright Chromium (no Chromium of its own); what headless runs do not need goes
# (git history, tests, docs, ffmpeg, the TUI's node_modules, the generation before the extra).
ARG HERMES_COMMIT=2bd378ed1b8d6bf2192cb26e0a55ff3091e6bd19
RUN curl -fsSL "https://raw.githubusercontent.com/NousResearch/hermes-agent/${HERMES_COMMIT}/scripts/install.sh" -o /tmp/hermes-install.sh \
 && bash /tmp/hermes-install.sh --commit "${HERMES_COMMIT}" --hermes-home /opt/hermes \
      --non-interactive --skip-browser --skip-computer-use \
 && HERMES_HOME=/opt/hermes /opt/hermes/hermes-agent/.hermes/bin/hermes pm install --extra anthropic \
 && venv="$(python3 -c 'import glob, json; print(json.load(open(glob.glob("/opt/hermes/installs/*/facts.json")[0]))["packages"]["venv"]["environment"])')" \
 && ln -s "$venv/bin/hermes" /usr/local/bin/qa-hermes \
 && for generation in /opt/hermes/installs/*/environments/*; do \
      [ "$generation/venv" = "$venv" ] || rm -rf "$generation"; \
    done \
 && rm -rf /tmp/hermes-install.sh /opt/hermes/cache /opt/hermes/.env /root/.cache /root/.npm \
      /opt/hermes/hermes-agent/.git /opt/hermes/hermes-agent/tests /opt/hermes/hermes-agent/website \
      /opt/hermes/hermes-agent/node_modules /opt/hermes/tools/ffmpeg-* \
 && chmod -R a+rX /opt/hermes/hermes-agent /opt/hermes/installs /opt/hermes/tools \
 && /usr/local/bin/qa-hermes --version

# pnpm for the commits the console tests whose lockfile is pnpm's (npm comes with the image).
RUN npm install -g pnpm@latest-10 \
 && rm -rf /root/.npm

# The console: nemo-qa-console@NEMO_VERSION, with the nemo-qa of the same version it depends on,
# from npm into /opt/nemo (`pnpm release` sets the default). Before a release CI builds the image
# from the tarballs `pnpm pack:packages` wrote (packed/*.tgz in the build context): both are installed
# together, since npm has neither yet. Either way the version must be NEMO_VERSION.
ARG NEMO_VERSION=0.4.1
WORKDIR /opt/nemo
RUN --mount=type=bind,target=/context \
    echo '{"private": true}' > package.json \
 && if ls /context/packed/*.tgz >/dev/null 2>&1; then \
      npm install --omit=dev --no-audit --no-fund /context/packed/*.tgz; \
    else \
      npm install --omit=dev --no-audit --no-fund "nemo-qa-console@${NEMO_VERSION}"; \
    fi \
 && installed="$(node -p 'require("nemo-qa-console/package.json").version')" \
 && if [ "$installed" != "$NEMO_VERSION" ]; then \
      echo "nemo-qa-console is ${installed}, NEMO_VERSION ${NEMO_VERSION}" >&2; exit 1; \
    fi \
 && ln -s /opt/nemo/node_modules/.bin/nemo-qa-console /usr/local/bin/nemo-qa-console \
 && ln -s /opt/nemo/node_modules/.bin/nemo /usr/local/bin/nemo \
 && rm -rf /root/.npm

# The console's own project (QA_CONSOLE_PROJECT): the team's tests, copied into /project by an
# image FROM this one, or mounted there. Its nemo.config.yaml gives the environments, its
# nemo.plugins.ts the cleanups and the sign-in of the console's own code; runs test commits of
# QA_CONSOLE_GIT_URL. Without a project the console does not start and says so. The console's own
# cleanups write reports and test results there; everything else goes to /data.
WORKDIR /project
RUN mkdir -p /data /project/reports /project/test-results /project/.auth /project/.nemo \
 && chown pwuser:pwuser /data /project/reports /project/test-results /project/.auth /project/.nemo

# The image's tag, as /api/health reports it (CI passes it; the apps do the same).
ARG BUILD_ID=local
ENV QA_CONSOLE_MODE=server \
    QA_CONSOLE_DATA_DIR=/data \
    QA_CONSOLE_RUNNERS=sudo \
    QA_CONSOLE_HERMES=/usr/local/bin/qa-hermes \
    QA_CONSOLE_BUILD=$BUILD_ID \
    QA_CONSOLE_PROJECT=/project
USER pwuser
EXPOSE 7357
ENTRYPOINT ["tini", "--"]
CMD ["nemo-qa-console"]
