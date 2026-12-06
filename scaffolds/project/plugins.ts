import { definePlugins } from "nemo-qa";

// Your app's own code for nemo (docs/guide.md → Plugins). Every part is optional:
//   setups      defineSetup(...): records a suite creates or finds before each test (`setup:`)
//   gateways    one per kind of record the tests create: { kind, fetch, listOwned, remove };
//               cleanup and `nemo sweep` delete only through them, after the safety checks
//   testUserId  async (api) => the id the app's records name their owner by (cleanup needs it)
//   steps       defineStep(...): YAML step keywords of your own
//   signIn      async ({ page, environment, credentials }) => …: a sign-in other than an
//               email + password form (SSO, several steps); nemo saves the session after it
//
// nemo-qa also gives zod's `z` (the schemas of setups and steps) and Playwright's `expect`, so the
// project installs neither:
//
//   import { definePlugins, defineStep, expect, z } from "nemo-qa";
//
//   const headingStep = defineStep({
//     keyword: "expect_heading",
//     schema: z.string().min(1),
//     observesOnly: true, // it only looks: a rate-limit replay may run it again
//     describe: (text) => `expect heading ${text}`,
//     run: async (text, { page }) => {
//       await expect(page.getByRole("heading", { level: 1 })).toContainText(text);
//     },
//   });
//
//   export default definePlugins({ steps: [headingStep] });
export default definePlugins({});
