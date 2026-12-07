import assert from "node:assert/strict";
import { test } from "node:test";
import { problemKind, splitProblems } from "./problems";

test("the error check's list becomes one problem per thing it recorded, each with its kind", () => {
  assert.deepEqual(
    splitProblems(
      'Error: Errors during the test: 404 GET /missing.css; console error: x is undefined; page error: boom; the page shows "page not found"; left the app for https://auth.example.com/login (a login redirect?)\n\n  at step 2'
    ),
    [
      { kind: "request", message: "404 GET /missing.css" },
      { kind: "console", message: "console error: x is undefined" },
      { kind: "exception", message: "page error: boom" },
      { kind: "error-page", message: 'the page shows "page not found"' },
      {
        kind: "left-site",
        message:
          "left the app for https://auth.example.com/login (a login redirect?)",
      },
    ]
  );
});

test("any other failure is one problem: its first line, without colours", () => {
  assert.deepEqual(
    splitProblems(
      "Error: \u001b[31mThe page is 24px wider than the window (412px), so it scrolls sideways.\u001b[39m\n  at step 2"
    ),
    [
      {
        kind: "layout",
        message:
          "The page is 24px wider than the window (412px), so it scrolls sideways.",
      },
    ]
  );
  assert.deepEqual(
    splitProblems("page.goto: Timeout 30000ms exceeded.\nCall log:"),
    [{ kind: "other", message: "page.goto: Timeout 30000ms exceeded." }]
  );
  assert.equal(problemKind("redirected to the /404 error page"), "error-page");
  assert.equal(splitProblems(`x${"y".repeat(400)}`)[0]?.message.length, 300);
});
