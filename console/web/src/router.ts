import { createRouter, createWebHistory } from "vue-router";
import CiListPage from "@/pages/CiListPage.vue";
import CiPage from "@/pages/CiPage.vue";
import HelpPage from "@/pages/HelpPage.vue";
import RunPage from "@/pages/RunPage.vue";
import RunsPage from "@/pages/RunsPage.vue";
import SignInPage from "@/pages/SignInPage.vue";
import AgentTestComposePage from "@/pages/AgentTestComposePage.vue";
import AgentTestNewPage from "@/pages/AgentTestNewPage.vue";
import AgentTestPage from "@/pages/AgentTestPage.vue";
import AgentTestUploadPage from "@/pages/AgentTestUploadPage.vue";
import TestEditPage from "@/pages/TestEditPage.vue";
import TestPage from "@/pages/TestPage.vue";
import TestsPage from "@/pages/TestsPage.vue";
import TrackerPage from "@/pages/TrackerPage.vue";
import TrackersPage from "@/pages/TrackersPage.vue";
import { LEGACY_SKILL_ROUTES } from "@/lib/legacy-routes";
import { trackerKindOf } from "@/lib/trackers";
import type { ITestKind } from "@/types";
import { parseNotice } from "@/state/session";

// A query value as text, or null.
function textOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// A kind of test the query names, or null (both).
function kindOf(value: unknown): ITestKind | null {
  return value === "yaml" || value === "agent" ? value : null;
}

// The console serves index.html for every path that is not a file, so these are real URLs.
// A run's report and files live next to its page: /runs/<id>/report/, /runs/<id>/files/….

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: RunsPage },
    { path: "/runs/:id", name: "run", component: RunPage, props: true },
    { path: "/ci", name: "ci-list", component: CiListPage },
    {
      path: "/ci/:number(\\d+)",
      name: "ci",
      component: CiPage,
      props: (route) => ({ number: Number(route.params.number) }),
    },
    { path: "/help", name: "help", component: HelpPage },
    {
      // Both kinds of test, or the one `kind` names; `ref` the branch of the agent tests.
      path: "/tests",
      name: "tests",
      component: TestsPage,
      props: (route) => ({
        env: textOf(route.query.env),
        kind: kindOf(route.query.kind),
        branch: textOf(route.query.ref),
      }),
    },
    {
      // A new test is the editor; ?kind=agent (the old kind chooser's) the agent test pages.
      path: "/tests/new",
      name: "new-test",
      component: TestEditPage,
      props: { path: null },
      beforeEnter: (to) =>
        kindOf(to.query.kind) === "agent" ? { name: "new-agent-test" } : true,
    },
    // The editor's old address.
    { path: "/tests/new/yaml", redirect: { name: "new-test" } },
    {
      path: "/tests/new/agent",
      name: "new-agent-test",
      component: AgentTestNewPage,
    },
    {
      path: "/tests/new/agent/upload",
      name: "upload-agent-test",
      component: AgentTestUploadPage,
      props: { name: null },
    },
    {
      path: "/tests/new/agent/form",
      name: "compose-agent-test",
      component: AgentTestComposePage,
      props: (route) => ({
        template: textOf(route.query.template),
        from: textOf(route.query.from),
        origin: route.query.origin === "console" ? "console" : null,
      }),
    },
    {
      path: "/tests/edit/:path",
      name: "edit-test",
      component: TestEditPage,
      props: (route) => ({ path: textOf(route.params.path) }),
    },
    {
      path: "/tests/view/:path",
      name: "test",
      component: TestPage,
      props: (route) => ({ path: textOf(route.params.path) ?? "" }),
    },
    {
      path: "/tests/agent/:name/replace",
      name: "replace-agent-test",
      component: AgentTestUploadPage,
      props: (route) => ({ name: String(route.params.name) }),
    },
    {
      path: "/tests/agent/:name",
      name: "agent-test",
      component: AgentTestPage,
      props: (route) => ({
        name: String(route.params.name),
        origin:
          route.query.origin === "console" || route.query.origin === "repo"
            ? route.query.origin
            : null,
        branch: textOf(route.query.ref),
      }),
    },
    ...LEGACY_SKILL_ROUTES,
    { path: "/trackers", name: "trackers", component: TrackersPage },
    {
      path: "/trackers/:kind(jira|clickup)",
      name: "tracker",
      component: TrackerPage,
      props: (route) => ({ kind: trackerKindOf(route.params.kind) }),
    },
    {
      // Where /auth/callback sends a failed sign-in, and where signing out ends (App shows it bare).
      path: "/sign-in",
      name: "sign-in",
      component: SignInPage,
      props: (route) => ({
        notice: parseNotice(route.query.problem),
        email: typeof route.query.email === "string" ? route.query.email : null,
      }),
    },
    { path: "/:unknown(.*)*", redirect: "/" },
  ],
});
