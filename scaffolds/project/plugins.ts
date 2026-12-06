import { definePlugins } from "nemo-qa";

// Your app's own code for nemo (docs/guide.md → Plugins). Every part is optional:
//   setups      defineSetup(...): records a suite creates or finds before each test (`setup:`)
//   gateways    one per kind of record the tests create: { kind, fetch, listOwned, remove };
//               cleanup and `nemo sweep` delete only through them, after the safety checks
//   testUserId  async (api) => the id the app's records name their owner by (cleanup needs it)
//   steps       defineStep(...): YAML step keywords of your own
//   signIn      async ({ page, environment, credentials }) => …: a sign-in other than an
//               email + password form (SSO, several steps); nemo saves the session after it
export default definePlugins({});
