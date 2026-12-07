import path from "node:path";
import { stringify } from "yaml";
import type { IAiSection } from "../ai/settings-schema";
import type {
  ICheckDevice,
  ICheckDeviceProject,
  ICheckProjectInput,
} from "../types";
import { CHECK_AI_QUESTION } from "./ai";
import { CHECK_WORKERS } from "./devices";

// The nemo project `nemo check` runs (in a temporary folder) and `--save` writes: one environment
// `site` with no account, a profile per device (the phone's names its device: a profile's device
// replaces the environment's), and per device a read-only tier with its own test file, one test
// per page. Only the phone's tests check that the page fits the screen's width. A device's profile
// (E2E_PROFILE) has the device's name.

/** The environment every generated project has. */
export const CHECK_ENVIRONMENT = "site";

const DEVICE_PROJECTS: Record<ICheckDevice, ICheckDeviceProject> = {
  desktop: {
    tier: "smoke",
    tierDescription: "Each page on a desktop screen (read-only).",
    profileDescription: "The pages on a desktop screen.",
    file: path.join("tests", "desktop.test.yaml"),
    suite: () => "Pages on a desktop",
    profileDevice: () => null,
    checks: [],
  },
  phone: {
    tier: "phone",
    tierDescription:
      "Each page on a phone, fitting the screen's width (read-only).",
    profileDescription: "The pages on a phone.",
    file: path.join("tests", "phone.test.yaml"),
    suite: (phoneDevice) => `Pages on a phone (${phoneDevice})`,
    profileDevice: (phoneDevice) => phoneDevice,
    checks: [{ expect_fits_width: true }],
  },
};

// The same step in every test is written out each time, never as a YAML alias.
const YAML_OPTIONS = { aliasDuplicateObjects: false };

const CONFIG_HEADER = `# Made by \`nemo check\`: the pages of one site on a desktop screen and on a phone, read-only.
#   npx nemo test                       the desktop run (default_profile)
#   E2E_PROFILE=phone npx nemo test     the phone run
# Every test ends with the error check: an error page or message, console errors, and 4xx/5xx
# answers of the site's own requests (error_monitor). docs/guide.md → Configuration.

`;

function configText(input: ICheckProjectInput): string {
  const [firstDevice] = input.devices;
  const config = {
    environments: {
      [CHECK_ENVIRONMENT]: { base_url: input.site.baseUrl },
    },
    tiers: Object.fromEntries(
      input.devices.map((device) => [
        DEVICE_PROJECTS[device].tier,
        {
          description: DEVICE_PROJECTS[device].tierDescription,
          read_only: true,
          workers: CHECK_WORKERS,
          // A retry would load a failing page again: the site is someone's.
          retries: 0,
        },
      ])
    ),
    profiles: Object.fromEntries(
      input.devices.map((device) => {
        const profileDevice = DEVICE_PROJECTS[device].profileDevice(
          input.phoneDevice
        );
        return [
          device,
          {
            description: DEVICE_PROJECTS[device].profileDescription,
            tiers: [DEVICE_PROJECTS[device].tier],
            ...(profileDevice === null ? {} : { device: profileDevice }),
            global_timeout: "15m",
          },
        ];
      })
    ),
    default_profile: firstDevice ?? "desktop",
    safety: { data_prefix: "[SMOKE] E2E ", protected_titles: [] },
    cleanup: { on_pass: "delete", on_fail: "keep", on_interrupt: "delete" },
    error_monitor: {
      auto_check: true,
      console_errors: true,
      site_errors: true,
      ignore: [],
    },
    sweeper: { older_than: "1d", max_deletes: 50 },
    ...(input.ai === null ? {} : { ai: input.ai }),
  };
  return `${CONFIG_HEADER}${stringify(config, YAML_OPTIONS)}`;
}

function testsText(device: ICheckDevice, input: ICheckProjectInput): string {
  const project = DEVICE_PROJECTS[device];
  const ai = input.ai === null ? [] : [{ ai_check: CHECK_AI_QUESTION }];
  const suite = {
    suite: project.suite(input.phoneDevice),
    tier: project.tier,
    tags: ["check", device],
    tests: input.site.pages.map((pathname) => ({
      name: pathname,
      steps: [{ goto: pathname }, ...project.checks, ...ai],
    })),
  };
  return `# Each page \`nemo check\` found on ${
    input.site.baseUrl
  }; the error check ends every test.\n${stringify(suite, YAML_OPTIONS)}`;
}

/** The generated project's files: path → text. */
export function checkProjectFiles(
  input: ICheckProjectInput
): Record<string, string> {
  return {
    "nemo.config.yaml": configText(input),
    ...Object.fromEntries(
      input.devices.map((device) => [
        DEVICE_PROJECTS[device].file,
        testsText(device, input),
      ])
    ),
  };
}
