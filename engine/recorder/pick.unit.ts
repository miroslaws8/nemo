import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import {
  chromium,
  type Browser,
  type CDPSession,
  type Page,
} from "@playwright/test";
import { locate } from "../locate";
import type { IElementFacts, IPicked, ITarget } from "../types";
import {
  PICK_ATTRIBUTE,
  chooseLocator,
  factsOf,
  locatorCandidates,
  markAt,
  markFocused,
  pickElement,
} from "./pick";

const APP = "https://app.test";
const FIXTURE = fs.readFileSync(
  path.join(__dirname, "pick-fixture.html"),
  "utf8"
);

const FULL_FACTS: IElementFacts = {
  testid: "save",
  role: "textbox",
  name: "Title",
  label: "Course title",
  placeholder: "Untitled",
  text: "Save",
  css: "#form > input:nth-of-type(1)",
  tag: "input",
  secret: false,
  textField: true,
};

describe("locator candidates", () => {
  test("in the spec's order: test id, role + name, label, placeholder, text, css", () => {
    assert.deepEqual(locatorCandidates(FULL_FACTS), [
      { testid: "save" },
      { role: "textbox", name: "Title" },
      { label: "Course title" },
      { placeholder: "Untitled" },
      { text: "Save" },
      { css: "#form > input:nth-of-type(1)" },
    ]);
  });

  test("a button by its name; what is missing is left out; css is always last", () => {
    assert.deepEqual(
      locatorCandidates({
        ...FULL_FACTS,
        testid: null,
        role: "button",
        name: "Pricing",
        label: null,
        placeholder: null,
        text: null,
      }),
      [{ button: "Pricing" }, { css: "#form > input:nth-of-type(1)" }]
    );
  });

  test("a name that only repeats the placeholder is said by the placeholder", () => {
    assert.deepEqual(
      locatorCandidates({
        ...FULL_FACTS,
        testid: null,
        name: "Search",
        label: null,
        placeholder: "Search",
        text: null,
      }),
      [{ placeholder: "Search" }, { css: "#form > input:nth-of-type(1)" }]
    );
  });
});

describe("picking an element", () => {
  let browser: Browser;
  let page: Page;
  let cdp: CDPSession;

  before(async () => {
    browser = await chromium.launch();
  });

  after(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 800, height: 900 } });
    await page.route(`${APP}/**`, (route) =>
      route.fulfill({ contentType: "text/html", body: FIXTURE })
    );
    await page.goto(`${APP}/`);
    cdp = await page.context().newCDPSession(page);
  });

  async function centreOf(caseName: string): Promise<{ x: number; y: number }> {
    const box = await page.locator(`[data-case="${caseName}"]`).boundingBox();
    assert.ok(box, `${caseName} is on the screen`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  async function pickAt(
    caseName: string,
    mode: "act" | "check" = "act"
  ): Promise<IPicked> {
    const marker = await markAt(page, await centreOf(caseName), mode);
    assert.ok(marker, `something is under ${caseName}`);
    return pickElement(page, cdp, marker);
  }

  // Review focus: the chosen locator matches one element, and that element is the picked one.
  async function assertFindsExactly(
    target: ITarget,
    caseName: string
  ): Promise<void> {
    const located = locate(page, target);
    assert.equal(await located.count(), 1, `${JSON.stringify(target)} is one`);
    assert.equal(await located.getAttribute("data-case"), caseName);
  }

  test("a test id wins", async () => {
    const picked = await pickAt("save");
    assert.deepEqual(picked.target, { testid: "save" });
    assert.equal(picked.fragile, false);
    await assertFindsExactly(picked.target, "save");
  });

  test("a click on the span inside a link picks the link by role and name", async () => {
    const picked = await pickAt("pricing-span");
    assert.deepEqual(picked.target, { role: "link", name: "Pricing" });
    assert.equal(picked.words, 'the link "Pricing"');
    await assertFindsExactly(picked.target, "pricing");
  });

  test("a label click picks its checkbox", async () => {
    const picked = await pickAt("remember-label");
    assert.deepEqual(picked.target, { role: "checkbox", name: "Remember me" });
    assert.equal(picked.textField, false);
    await assertFindsExactly(picked.target, "remember");
  });

  test("two Delete buttons: never a locator that matches the other one", async () => {
    for (const caseName of ["delete-1", "delete-2"]) {
      const picked = await pickAt(caseName);
      assert.notDeepEqual(picked.target, { button: "Delete" });
      assert.notDeepEqual(picked.target, { text: "Delete" });
      await assertFindsExactly(picked.target, caseName);
    }
    assert.equal(await locate(page, { button: "Delete" }).count(), 2);
  });

  test("a candidate that finds one element, but another one, is skipped; none at all fails", async () => {
    const marker = await markAt(page, await centreOf("delete-1"), "act");
    assert.ok(marker);
    const chosen = await chooseLocator(page, marker, [
      { button: "Delete draft" },
      { testid: "save" },
      { css: '[data-case="delete-1"]' },
    ]);
    assert.deepEqual(chosen, {
      target: { css: '[data-case="delete-1"]' },
      fragile: true,
    });
    await assert.rejects(
      chooseLocator(page, marker, [{ button: "Delete draft" }]),
      /exactly the picked element/
    );
  });

  test("a Delete button with a name of its own is picked by that name", async () => {
    const picked = await pickAt("delete-draft");
    assert.deepEqual(picked.target, { button: "Delete draft" });
    assert.equal(picked.fragile, false);
    await assertFindsExactly(picked.target, "delete-draft");
  });

  test("placeholder when there is no label", async () => {
    const picked = await pickAt("search");
    assert.deepEqual(picked.target, { placeholder: "Search" });
    assert.equal(picked.textField, true);
    await assertFindsExactly(picked.target, "search");
  });

  test("a bare div falls back to css, flagged fragile", async () => {
    const picked = await pickAt("bare");
    assert.ok(picked.target.css, "a css locator");
    assert.equal(picked.fragile, true);
    assert.doesNotMatch(picked.target.css, /data-nemo-pick/);
    assert.match(picked.words, /\(fragile\)$/);
    await assertFindsExactly(picked.target, "bare");
  });

  test("a password field is secret, and its value is never read", async () => {
    await page.locator('[data-case="password"]').fill("hunter2-secret");
    const marker = await markAt(page, await centreOf("password"), "act");
    assert.ok(marker);
    const facts = await factsOf(page, cdp, marker);
    assert.doesNotMatch(JSON.stringify(facts), /hunter2/);
    const picked = await pickElement(page, cdp, marker);
    assert.equal(picked.secret, true);
    assert.equal(picked.textField, true);
    assert.doesNotMatch(JSON.stringify(picked), /hunter2/);
    await assertFindsExactly(picked.target, "password");
  });

  test("check mode on a heading keeps the heading", async () => {
    const picked = await pickAt("heading", "check");
    assert.deepEqual(picked.target, { role: "heading", name: "Plans" });
    assert.equal(picked.text, "Plans");
    await assertFindsExactly(picked.target, "heading");
  });

  test("the marker is gone afterwards", async () => {
    await pickAt("pricing-span");
    await pickAt("bare");
    assert.equal(await page.locator(`[${PICK_ATTRIBUTE}]`).count(), 0);
  });

  test("the focused field is picked by markFocused", async () => {
    await page.locator('[data-case="search"]').focus();
    const marker = await markFocused(page);
    assert.ok(marker);
    const picked = await pickElement(page, cdp, marker);
    assert.deepEqual(picked.target, { placeholder: "Search" });
  });

  test("nothing there: no marker", async () => {
    assert.equal(await markAt(page, { x: -10, y: -10 }, "act"), null);
    assert.equal(await markFocused(page), null);
  });
});
