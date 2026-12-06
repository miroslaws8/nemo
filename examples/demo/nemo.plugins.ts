import { definePlugins } from "nemo-qa";

// The demo's app code for nemo (docs/guide.md → Plugins): none. It only looks at a public page, so
// it needs no setups, cleanup gateways, test user or sign-in. A step of its own would look like this
// (zod and Playwright's expect come from nemo-qa, so a project installs neither):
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
