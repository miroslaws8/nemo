# nemo-qa-console

The QA console of [nemo](https://github.com/miroslaws8/nemo): a web app that starts runs of a
project's tests, shows them live, stops, retries and cleans up after them, on a developer's machine
or for the team on a server.

You do not install it by hand. In a project that uses `nemo-qa`:

```bash
npx nemo console          # http://127.0.0.1:7357
```

`nemo console` starts the `nemo-qa-console` of exactly the version of the installed `nemo-qa`: the
project's own when it has one, otherwise through `npx`. The two packages are released together and
always share one version.

For a team's server, use the image `ghcr.io/miroslaws8/nemo-console:<version>` with your project
baked in (console/deploy/README.md in the repository).

Everything else (settings, sign-in and roles, agent checks, the stores) is in the main
[README](https://github.com/miroslaws8/nemo#readme) and the
[guide](https://github.com/miroslaws8/nemo/blob/main/docs/guide.md#qa-console).

Licensed under the Apache License, Version 2.0 (LICENSE, NOTICE).
