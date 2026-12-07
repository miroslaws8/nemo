// The devices `nemo check` runs a site's pages on, in this order: each one a profile (and a tier
// with its own test file) of the project it generates.
export const CHECK_DEVICES = ["desktop", "phone"] as const;

/** The phone the phone run emulates unless --device names another. */
export const DEFAULT_PHONE_DEVICE = "Pixel 7";

/** The pages checked unless --pages says otherwise (the start page included), and the most. */
export const DEFAULT_CHECK_PAGES = 10;
export const MAX_CHECK_PAGES = 50;

/** At most this many pages load at once: the site is someone's, not a load test. */
export const CHECK_WORKERS = 2;

/** Where the HTML reports land in the folder nemo check runs in, one folder per device. */
export const CHECK_REPORT_FOLDER = "nemo-check-report";
