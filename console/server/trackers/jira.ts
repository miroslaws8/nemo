import { z } from "zod";
import type { ITrackerFieldType } from "../../shared/types";
import { HttpError } from "../http-error";
import type {
  ITracker,
  ITrackerChoice,
  ITrackerField,
  ITrackerIssue,
  ITrackerSettings,
  ITrackerTarget,
} from "../types";
import { JIRA_SUMMARY_CHARS } from "../settings";
import { markdownToAdf } from "./markdown-adf";
import { trackerHttp } from "./tracker-http";

// Jira Cloud, REST v3, basic auth with the service account's email and API token.
const LABEL = "Jira";
const PROJECTS_PAGE = 100;
const FIELDS_PAGE = 200;
// The fields the target sets, never the template.
const TARGET_FIELDS = new Set(["project", "issuetype"]);
// The field the fingerprint label goes in (and findOpen searches).
const LABELS_FIELD = "labels";
const SUMMARY_FIELD = "summary";
// The system string fields that take ADF in REST v3 (by field id or schema.system).
const RICH_TEXT_FIELDS = new Set(["description", "environment"]);

const choiceSchema = z.object({ id: z.string(), name: z.string() });
const projectsSchema = z.object({
  values: z.array(z.object({ key: z.string(), name: z.string() })),
});
const issueTypesSchema = z.union([
  z.object({ issueTypes: z.array(choiceSchema) }),
  z.object({ values: z.array(choiceSchema) }),
]);
// priority and components name their values; a custom select calls it value.
const allowedValueSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  value: z.string().optional(),
});
const fieldSchemaSchema = z.object({
  type: z.string(),
  items: z.string().optional(),
  system: z.string().optional(),
  custom: z.string().optional(),
});
const createFieldSchema = z.object({
  required: z.boolean(),
  // Jira fills such a field itself (the reporter: the caller), so the template need not.
  hasDefaultValue: z.boolean().optional().default(false),
  name: z.string(),
  key: z.string().optional(),
  fieldId: z.string().optional(),
  schema: fieldSchemaSchema.optional(),
  allowedValues: z.array(z.unknown()).optional(),
});
const createMetaSchema = z.union([
  z.object({ fields: z.array(createFieldSchema) }),
  z.object({ values: z.array(createFieldSchema) }),
]);
const createdSchema = z.object({ key: z.string() });
const searchSchema = z.object({
  issues: z.array(
    z.object({
      key: z.string(),
      fields: z.object({ summary: z.string().optional() }).optional(),
    })
  ),
});
const jiraErrorSchema = z.object({
  errorMessages: z.array(z.string()).optional(),
  errors: z.record(z.string(), z.string()).optional(),
});

type IFieldSchema = z.infer<typeof fieldSchemaSchema>;

// The field type an array of these items is.
const ARRAY_ITEM_TYPES = new Map<string, ITrackerFieldType>([
  ["string", "labels"],
  ["option", "options"],
  ["component", "options"],
  ["version", "options"],
]);

// The field type by Jira's schema.type; anything else is raw (JSON the template writes).
const FIELD_TYPES = new Map<
  string,
  (schema: IFieldSchema, fieldId: string) => ITrackerFieldType
>([
  [
    "string",
    (schema, fieldId) =>
      RICH_TEXT_FIELDS.has(fieldId) ||
      RICH_TEXT_FIELDS.has(schema.system ?? "") ||
      (schema.custom?.endsWith("textarea") ?? false)
        ? "rich-text"
        : "text",
  ],
  ["array", (schema) => ARRAY_ITEM_TYPES.get(schema.items ?? "") ?? "raw"],
  ["option", () => "option"],
  ["priority", () => "option"],
  ["component", () => "option"],
  ["number", () => "number"],
  ["user", () => "user"],
]);

function listOf(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

const ELLIPSIS = "…";
// A high surrogate left at the end of a cut: half of a character.
const HALF_CHARACTER = /[\uD800-\uDBFF]$/;

/** A summary as Jira takes it: one line, at most JIRA_SUMMARY_CHARS, ending in … when cut. */
function fitSummary(text: string): string {
  const line = text.replace(/\s*[\r\n]+\s*/g, " ").trim();
  if (line.length <= JIRA_SUMMARY_CHARS) {
    return line;
  }
  const kept = line
    .slice(0, JIRA_SUMMARY_CHARS - ELLIPSIS.length)
    .replace(HALF_CHARACTER, "");
  return `${kept}${ELLIPSIS}`;
}

// The fields whose text Jira limits, and how it is made to fit; any other goes as written.
const FIELD_FITS = new Map<string, (text: string) => string>([
  [SUMMARY_FIELD, fitSummary],
]);

/** A field's text as Jira takes it (ITracker.fitValue). */
export function fitJiraValue(fieldId: string, text: string): string {
  return FIELD_FITS.get(fieldId)?.(text) ?? text;
}

// How a field's rendered text becomes the value Jira takes.
const FIELD_VALUES: Record<
  ITrackerFieldType,
  (text: string, field: ITrackerField) => unknown
> = {
  text: (text) => text.trim(),
  "rich-text": (text) => markdownToAdf(text),
  labels: (text) => listOf(text),
  option: (text) => ({ id: text.trim() }),
  options: (text) => listOf(text).map((id) => ({ id })),
  number: (text, field) => {
    const number = Number(text.trim());
    if (!Number.isFinite(number)) {
      throw new HttpError(
        400,
        `${field.name}: "${text.trim()}" is not a number`
      );
    }
    return number;
  },
  user: (text) => ({ accountId: text.trim() }),
  raw: (text, field) => {
    try {
      const value: unknown = JSON.parse(text);
      return value;
    } catch {
      throw new HttpError(400, `${field.name}: the text is not JSON`);
    }
  },
};

function answerOf<T>(schema: z.ZodType<T>, answer: unknown, what: string): T {
  const parsed = schema.safeParse(answer);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join(".") ?? "";
    throw new HttpError(
      502,
      `${LABEL}: an answer to ${what} the console does not understand${
        path === "" ? "" : ` (at ${path})`
      }`
    );
  }
  return parsed.data;
}

function jiraErrorText(body: unknown): string | null {
  const parsed = jiraErrorSchema.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  const messages = [
    ...(parsed.data.errorMessages ?? []),
    ...Object.entries(parsed.data.errors ?? {}).map(
      ([field, message]) => `${field}: ${message}`
    ),
  ];
  return messages.length === 0 ? null : messages.join("; ");
}

function choiceOf(value: unknown): ITrackerChoice | null {
  const parsed = allowedValueSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const { id, name, value: text } = parsed.data;
  return { id, name: name ?? text ?? id };
}

function fieldOf(
  meta: z.infer<typeof createFieldSchema>
): ITrackerField | null {
  const id = meta.fieldId ?? meta.key;
  if (id === undefined || TARGET_FIELDS.has(id)) {
    return null;
  }
  const schema = meta.schema;
  const type =
    schema === undefined
      ? "raw"
      : FIELD_TYPES.get(schema.type)?.(schema, id) ?? "raw";
  const options =
    type === "option" || type === "options"
      ? (meta.allowedValues ?? [])
          .map(choiceOf)
          .filter((choice) => choice !== null)
      : [];
  return {
    id,
    name: meta.name,
    required: meta.required && !meta.hasDefaultValue,
    type,
    options,
  };
}

function textOf(values: Record<string, string>, fieldId: string): string {
  return Object.hasOwn(values, fieldId) ? values[fieldId] ?? "" : "";
}

function jqlString(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

function issueTypeOf(target: ITrackerTarget): string {
  if (target.issueType === null) {
    throw new HttpError(400, `${LABEL}: pick an issue type`);
  }
  return target.issueType;
}

export const jiraTracker = (
  settings: ITrackerSettings,
  fetcher: typeof fetch
): ITracker | null => {
  const jira = settings.jira;
  if (jira === null) {
    return null;
  }
  const credentials = Buffer.from(`${jira.email}:${jira.token}`).toString(
    "base64"
  );
  const call = (
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ): Promise<unknown> =>
    trackerHttp(fetcher, {
      label: LABEL,
      method,
      url: `${jira.url}${path}`,
      headers: {
        Authorization: `Basic ${credentials}`,
        Accept: "application/json",
        ...headers,
      },
      body,
      secrets: [jira.token, credentials, jira.email],
      describeError: jiraErrorText,
    });
  const issueOf = (key: string, summary: string): ITrackerIssue => ({
    key,
    url: `${jira.url}/browse/${key}`,
    summary,
  });
  const issuePath = (issueKey: string): string =>
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}`;

  return {
    kind: "jira",
    label: LABEL,
    fingerprintField: LABELS_FIELD,
    fitValue: fitJiraValue,

    async projects(): Promise<ITrackerChoice[]> {
      const answer = answerOf(
        projectsSchema,
        await call(
          "GET",
          `/rest/api/3/project/search?maxResults=${PROJECTS_PAGE}`
        ),
        "the projects"
      );
      return answer.values.map(({ key, name }) => ({ id: key, name }));
    },

    async issueTypes(project: string): Promise<ITrackerChoice[]> {
      const answer = answerOf(
        issueTypesSchema,
        await call(
          "GET",
          `/rest/api/3/issue/createmeta/${encodeURIComponent(
            project
          )}/issuetypes`
        ),
        "the issue types"
      );
      const types = "issueTypes" in answer ? answer.issueTypes : answer.values;
      return types.map(({ id, name }) => ({ id, name }));
    },

    async fields(target: ITrackerTarget): Promise<ITrackerField[]> {
      const issueType = issueTypeOf(target);
      const answer = answerOf(
        createMetaSchema,
        await call(
          "GET",
          `/rest/api/3/issue/createmeta/${encodeURIComponent(
            target.project
          )}/issuetypes/${encodeURIComponent(
            issueType
          )}?maxResults=${FIELDS_PAGE}`
        ),
        "the fields"
      );
      const metas = "fields" in answer ? answer.fields : answer.values;
      return metas.map(fieldOf).filter((field) => field !== null);
    },

    async findOpen(
      target: ITrackerTarget,
      label: string
    ): Promise<ITrackerIssue | null> {
      const jql = `project = ${jqlString(
        target.project
      )} AND labels = ${jqlString(
        label
      )} AND statusCategory != Done ORDER BY created DESC`;
      const answer = answerOf(
        searchSchema,
        await call("POST", "/rest/api/3/search/jql", {
          jql,
          maxResults: 1,
          fields: [SUMMARY_FIELD],
        }),
        "the search"
      );
      const [found] = answer.issues;
      return found === undefined
        ? null
        : issueOf(found.key, found.fields?.summary ?? "");
    },

    async create(
      target: ITrackerTarget,
      fields: ITrackerField[],
      values: Record<string, string>,
      label: string
    ): Promise<ITrackerIssue> {
      const issueType = issueTypeOf(target);
      const filled = fields
        .filter(
          (field) =>
            !TARGET_FIELDS.has(field.id) &&
            field.id !== LABELS_FIELD &&
            textOf(values, field.id).trim() !== ""
        )
        .map((field): [string, unknown] => [
          field.id,
          FIELD_VALUES[field.type](
            fitJiraValue(field.id, textOf(values, field.id)),
            field
          ),
        ]);
      // The fingerprint always goes in labels, whether the issue type shows the field or not.
      const ownLabels = fields.some((field) => field.id === LABELS_FIELD)
        ? listOf(textOf(values, LABELS_FIELD))
        : [];
      const labels = [...new Set([...ownLabels, label])];
      const answer = answerOf(
        createdSchema,
        await call("POST", "/rest/api/3/issue", {
          fields: Object.fromEntries([
            ["project", { key: target.project }],
            ["issuetype", { id: issueType }],
            ...filled,
            [LABELS_FIELD, labels],
          ]),
        }),
        "the new issue"
      );
      return issueOf(
        answer.key,
        fitJiraValue(SUMMARY_FIELD, textOf(values, SUMMARY_FIELD)).trim()
      );
    },

    async comment(issueKey: string, markdown: string): Promise<void> {
      await call("POST", `${issuePath(issueKey)}/comment`, {
        body: markdownToAdf(markdown),
      });
    },

    async attach(issueKey, file): Promise<void> {
      const form = new FormData();
      // A copy: Blob takes bytes over an ArrayBuffer, not a SharedArrayBuffer.
      const bytes = new Uint8Array(file.bytes);
      form.append("file", new Blob([bytes], { type: file.type }), file.name);
      await call("POST", `${issuePath(issueKey)}/attachments`, form, {
        "X-Atlassian-Token": "no-check",
      });
    },
  };
};
