import fs from "node:fs";
import path from "node:path";
import { test as setup, type Page } from "@playwright/test";
import { getCredentials, getEnvironment } from "./environment";
import { plugins } from "./plugins";
import type { ICredentials, IEnvironment } from "./types";

const environment = getEnvironment();
const SIGN_IN_TIMEOUT_MS = 90_000;

// Signs in once per run and saves the session; every YAML test starts signed in. An environment
// without credentials has no login project (playwright.config.ts).
//
// A project with another sign-in (several steps, SSO) gives its own: nemo.plugins.ts → signIn,
// which leaves the page signed in; the session is saved here either way. Without one, the usual
// email + password form: login.path (the config) shows it or redirects to it (the app's own page
// or its IdP), the email and password inputs are filled, and its submit button — login.submit
// names it — is pressed. Signed in = back on the app (base_url's origin), past the form, and on
// login.done when it is set.
async function signInWithForm(
  page: Page,
  environment: IEnvironment,
  credentials: ICredentials
): Promise<void> {
  const appOrigin = new URL(environment.baseUrl).origin;

  await page.goto(environment.loginPath);
  await page.locator("input[type=email]").fill(credentials.email);
  const formUrl = page.url();
  await page.locator("input[type=password]").fill(credentials.password);
  const submit =
    environment.loginSubmit === null
      ? page.locator("button[type=submit]")
      : page.getByRole("button", {
          name: environment.loginSubmit,
          exact: true,
        });
  await submit.click();
  const donePath = environment.loginDone;
  await page.waitForURL(
    (url) =>
      url.origin === appOrigin &&
      url.href !== formUrl &&
      (donePath === null || url.pathname.startsWith(donePath)),
    { timeout: SIGN_IN_TIMEOUT_MS }
  );
}

setup(`log in to ${environment.name}`, async ({ page }) => {
  const credentials = getCredentials(environment);
  const signIn = plugins().signIn;
  if (signIn === null) {
    await signInWithForm(page, environment, credentials);
  } else {
    await signIn({ page, environment, credentials });
  }

  fs.mkdirSync(path.dirname(environment.storageStatePath), { recursive: true });
  await page.context().storageState({ path: environment.storageStatePath });
});
