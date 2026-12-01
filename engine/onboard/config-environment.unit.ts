import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { CONFIG_PATH } from "../paths";
import { addEnvironment } from "./config-environment";

const CONFIG_TEXT = fs.readFileSync(CONFIG_PATH, "utf8");
const BASE = { base_url: "https://app.example.com" };

function environmentsOf(text: string): Record<string, Record<string, unknown>> {
  return parse(text).environments;
}

test("addEnvironment adds the entry last and keeps every comment and the order", () => {
  const text = addEnvironment(CONFIG_TEXT, "uat", BASE);
  const names = Object.keys(environmentsOf(text));
  assert.deepEqual(names, [...Object.keys(environmentsOf(CONFIG_TEXT)), "uat"]);
  assert.ok(text.startsWith("# yaml-language-server: $schema="));
  const comments = CONFIG_TEXT.split("\n").filter((line) =>
    line.trim().startsWith("#")
  );
  for (const comment of comments) {
    assert.ok(text.includes(comment.trim()), `lost: ${comment}`);
  }
  assert.equal(environmentsOf(text).uat.base_url, BASE.base_url);
});

test("addEnvironment writes sign-in, guarded and ai: false", () => {
  const text = addEnvironment(CONFIG_TEXT, "live", {
    base_url: "https://live.example.com",
    api_url: "https://api.live.example.com",
    credentials: "LIVE",
    login: { path: "/login", submit: "Sign in", done: "/home" },
    guarded: true,
    ai: false,
  });
  const live = environmentsOf(text).live;
  assert.equal(live.credentials, "LIVE");
  assert.deepEqual(live.login, {
    path: "/login",
    submit: "Sign in",
    done: "/home",
  });
  assert.equal(live.guarded, true);
  assert.equal(live.ai, false);
  assert.match(
    text,
    /login: \{ path: \/login, submit: Sign in, done: \/home \}/
  );
});

test("addEnvironment refuses a taken name", () => {
  assert.throws(
    () => addEnvironment(CONFIG_TEXT, "staging", BASE),
    /already exists/
  );
});

test("addEnvironment refuses an invalid name or URL", () => {
  assert.throws(() => addEnvironment(CONFIG_TEXT, "Bad Name", BASE), /name/);
  assert.throws(
    () => addEnvironment(CONFIG_TEXT, "uat", { base_url: "not a url" }),
    /invalid/
  );
});

test("addEnvironment refuses credentials the config rejects", () => {
  assert.throws(
    () =>
      addEnvironment(CONFIG_TEXT, "uat", { ...BASE, credentials: "CONSOLE" }),
    /CONSOLE/
  );
});

test("addEnvironment is a pure function of its input", () => {
  const first = addEnvironment(CONFIG_TEXT, "uat", BASE);
  assert.equal(addEnvironment(CONFIG_TEXT, "uat", BASE), first);
  assert.throws(() => addEnvironment(first, "uat", BASE), /already exists/);
});

test("addEnvironment leaves every other line of the file untouched", () => {
  const text = addEnvironment(CONFIG_TEXT, "uat", BASE);
  const added = text.split("\n").length - CONFIG_TEXT.split("\n").length;
  assert.equal(added, 2);
  const remaining = text.split("\n");
  for (const line of CONFIG_TEXT.split("\n")) {
    const index = remaining.indexOf(line);
    assert.notEqual(index, -1, `lost: ${line}`);
    remaining.splice(index, 1);
  }
  assert.deepEqual(remaining, [
    "  uat:",
    "    base_url: https://app.example.com",
  ]);
});
