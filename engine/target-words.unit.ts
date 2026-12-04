import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { targetWords } from "./target-words";

describe("targetWords", () => {
  it("says a button", () => {
    assert.equal(targetWords({ button: "Pricing" }), 'the button "Pricing"');
  });

  it("says a role with its name", () => {
    assert.equal(
      targetWords({ role: "link", name: "Docs" }),
      'the link "Docs"'
    );
  });

  it("says a field by label", () => {
    assert.equal(targetWords({ label: "Email" }), 'the field "Email"');
  });

  it("says a field by placeholder", () => {
    assert.equal(
      targetWords({ placeholder: "Search" }),
      'the field with placeholder "Search"'
    );
  });

  it("says a text", () => {
    assert.equal(targetWords({ text: "Hi" }), 'the text "Hi"');
  });

  it("says a test id", () => {
    assert.equal(
      targetWords({ testid: "menu" }),
      'the element with test id "menu"'
    );
  });

  it("flags a css selector as fragile", () => {
    assert.equal(
      targetWords({ css: "main > div" }),
      'the element at "main > div" (fragile)'
    );
  });

  it("flags any element as fragile on request", () => {
    assert.equal(
      targetWords({ button: "Go" }, true),
      'the button "Go" (fragile)'
    );
  });
});
