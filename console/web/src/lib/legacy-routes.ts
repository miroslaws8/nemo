import type { RouteRecordRaw } from "vue-router";

// The Skills pages' old URLs (bookmarks, links in notes and Slack): each goes to its page under
// Tests, with its query kept (ref, origin, template, from). Agent tests are what skills were.

export const LEGACY_SKILL_ROUTES: RouteRecordRaw[] = [
  {
    path: "/skills",
    redirect: (to) => ({
      name: "tests",
      query: { ...to.query, kind: "agent" },
    }),
  },
  {
    path: "/skills/new",
    redirect: (to) => ({ name: "new-agent-test", query: to.query }),
  },
  {
    path: "/skills/new/upload",
    redirect: (to) => ({ name: "upload-agent-test", query: to.query }),
  },
  {
    path: "/skills/new/form",
    redirect: (to) => ({ name: "compose-agent-test", query: to.query }),
  },
  {
    path: "/skills/:name/replace",
    redirect: (to) => ({
      name: "replace-agent-test",
      params: to.params,
      query: to.query,
    }),
  },
  {
    path: "/skills/:name",
    redirect: (to) => ({
      name: "agent-test",
      params: to.params,
      query: to.query,
    }),
  },
];
