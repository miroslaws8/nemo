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
import { trackerHttp } from "./tracker-http";

// ClickUp API v2; the token is the bot user's personal token, sent as is.
const LABEL = "ClickUp";
const API = "https://api.clickup.com/api/v2";
const NAME_FIELD = "name";
const DESCRIPTION_FIELD = "markdown_description";
const TAGS_FIELD = "tags";
const PRIORITY_FIELD = "priority";
const ASSIGNEES_FIELD = "assignees";
const PRIORITIES: ITrackerChoice[] = [
  { id: "1", name: "Urgent" },
  { id: "2", name: "High" },
  { id: "3", name: "Normal" },
  { id: "4", name: "Low" },
];

const FIXED_FIELDS: ITrackerField[] = [
  { id: NAME_FIELD, name: "Name", required: true, type: "text", options: [] },
  {
    id: DESCRIPTION_FIELD,
    name: "Description",
    required: false,
    type: "rich-text",
    options: [],
  },
  {
    id: TAGS_FIELD,
    name: "Tags",
    required: false,
    type: "labels",
    options: [],
  },
  {
    id: PRIORITY_FIELD,
    name: "Priority",
    required: false,
    type: "option",
    options: PRIORITIES,
  },
  {
    id: ASSIGNEES_FIELD,
    name: "Assignees (user ids, comma-separated)",
    required: false,
    type: "text",
    options: [],
  },
];
const FIXED_IDS = new Set(FIXED_FIELDS.map((fixed) => fixed.id));

const idNameSchema = z.object({ id: z.string(), name: z.string() });
const teamsSchema = z.object({ teams: z.array(idNameSchema) });
const spacesSchema = z.object({ spaces: z.array(idNameSchema) });
const foldersSchema = z.object({
  folders: z.array(
    z.object({
      name: z.string(),
      lists: z.array(idNameSchema).optional().default([]),
    })
  ),
});
const listsSchema = z.object({ lists: z.array(idNameSchema) });
// A drop_down option names itself; a labels option calls it label.
const optionSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  label: z.string().optional(),
});
const customFieldSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  required: z.boolean().optional().default(false),
  type_config: z
    .object({ options: z.array(optionSchema).optional() })
    .optional(),
});
const customFieldsSchema = z.object({ fields: z.array(customFieldSchema) });
const taskSchema = z.object({
  id: z.string(),
  custom_id: z.string().nullish(),
  name: z.string().optional(),
  url: z.string(),
});
const tasksSchema = z.object({ tasks: z.array(taskSchema) });
const clickupErrorSchema = z.object({ err: z.string() });

// The field type by ClickUp's custom field type; anything else is raw (JSON the template writes).
const FIELD_TYPES = new Map<string, ITrackerFieldType>([
  ["short_text", "text"],
  ["text", "text"],
  ["drop_down", "option"],
  ["labels", "options"],
  ["number", "number"],
]);

function listOf(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function numbersOf(text: string, field: ITrackerField): number[] {
  return listOf(text).map((item) => {
    const number = Number(item);
    if (!Number.isFinite(number)) {
      throw new HttpError(400, `${field.name}: "${item}" is not a number`);
    }
    return number;
  });
}

// How a custom field's rendered text becomes the value ClickUp takes.
const FIELD_VALUES: Record<
  ITrackerFieldType,
  (text: string, field: ITrackerField) => unknown
> = {
  text: (text) => text.trim(),
  "rich-text": (text) => text,
  labels: (text) => listOf(text),
  option: (text) => text.trim(),
  options: (text) => listOf(text),
  number: (text, field) => numbersOf(text.trim(), field)[0],
  user: (text, field) => numbersOf(text.trim(), field)[0],
  raw: (text, field) => {
    try {
      const value: unknown = JSON.parse(text);
      return value;
    } catch {
      throw new HttpError(400, `${field.name}: the text is not JSON`);
    }
  },
};

// The task's own properties, by field id: how the text becomes the create body's value.
const TASK_VALUES = new Map<
  string,
  (text: string, field: ITrackerField) => unknown
>([
  [NAME_FIELD, (text) => text.trim()],
  [DESCRIPTION_FIELD, (text) => text],
  [PRIORITY_FIELD, (text, field) => numbersOf(text.trim(), field)[0]],
  [ASSIGNEES_FIELD, (text, field) => numbersOf(text, field)],
]);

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

function clickupErrorText(body: unknown): string | null {
  const parsed = clickupErrorSchema.safeParse(body);
  return parsed.success && parsed.data.err !== "" ? parsed.data.err : null;
}

function choiceOf(option: z.infer<typeof optionSchema>): ITrackerChoice {
  return { id: option.id, name: option.name ?? option.label ?? option.id };
}

function customFieldOf(meta: z.infer<typeof customFieldSchema>): ITrackerField {
  const type = FIELD_TYPES.get(meta.type) ?? "raw";
  return {
    id: meta.id,
    name: meta.name,
    required: meta.required,
    type,
    options:
      type === "option" || type === "options"
        ? (meta.type_config?.options ?? []).map(choiceOf)
        : [],
  };
}

function textOf(values: Record<string, string>, fieldId: string): string {
  return Object.hasOwn(values, fieldId) ? values[fieldId] ?? "" : "";
}

export const clickupTracker = (
  settings: ITrackerSettings,
  fetcher: typeof fetch
): ITracker | null => {
  const clickup = settings.clickup;
  if (clickup === null) {
    return null;
  }
  const call = (
    method: "GET" | "POST",
    path: string,
    body?: unknown
  ): Promise<unknown> =>
    trackerHttp(fetcher, {
      label: LABEL,
      method,
      url: `${API}${path}`,
      headers: { Authorization: clickup.token, Accept: "application/json" },
      body,
      secrets: [clickup.token],
      describeError: clickupErrorText,
    });
  const taskPath = (taskId: string): string =>
    `/task/${encodeURIComponent(taskId)}`;
  const issueOf = (
    task: z.infer<typeof taskSchema>,
    summary: string
  ): ITrackerIssue => ({ key: task.id, url: task.url, summary });

  const listsOfSpace = async (
    space: ITrackerChoice
  ): Promise<ITrackerChoice[]> => {
    const spacePath = `/space/${encodeURIComponent(space.id)}`;
    const [folders, loose] = await Promise.all([
      call("GET", `${spacePath}/folder?archived=false`),
      call("GET", `${spacePath}/list?archived=false`),
    ]);
    const inFolders = answerOf(
      foldersSchema,
      folders,
      "the folders"
    ).folders.flatMap((folder) =>
      folder.lists.map(({ id, name }) => ({
        id,
        name: `${space.name} / ${folder.name} / ${name}`,
      }))
    );
    const folderless = answerOf(listsSchema, loose, "the lists").lists.map(
      ({ id, name }) => ({ id, name: `${space.name} / ${name}` })
    );
    return [...inFolders, ...folderless];
  };

  return {
    kind: "clickup",
    label: LABEL,
    // Tags exist on every task: the fingerprint needs no field.
    fingerprintField: null,
    // ClickUp limits no field the console fills: every text goes as written.
    fitValue: (_fieldId: string, text: string): string => text,

    async projects(): Promise<ITrackerChoice[]> {
      const { teams } = answerOf(
        teamsSchema,
        await call("GET", "/team"),
        "the teams"
      );
      const lists: ITrackerChoice[] = [];
      for (const team of teams) {
        const { spaces } = answerOf(
          spacesSchema,
          await call(
            "GET",
            `/team/${encodeURIComponent(team.id)}/space?archived=false`
          ),
          "the spaces"
        );
        for (const space of spaces) {
          lists.push(...(await listsOfSpace(space)));
        }
      }
      return lists;
    },

    async issueTypes(): Promise<ITrackerChoice[]> {
      return [];
    },

    async fields(target: ITrackerTarget): Promise<ITrackerField[]> {
      const { fields } = answerOf(
        customFieldsSchema,
        await call("GET", `/list/${encodeURIComponent(target.project)}/field`),
        "the fields"
      );
      return [...FIXED_FIELDS, ...fields.map(customFieldOf)];
    },

    async findOpen(
      target: ITrackerTarget,
      label: string
    ): Promise<ITrackerIssue | null> {
      const { tasks } = answerOf(
        tasksSchema,
        await call(
          "GET",
          `/list/${encodeURIComponent(
            target.project
          )}/task?tags%5B%5D=${encodeURIComponent(label)}&include_closed=false`
        ),
        "the search"
      );
      const [found] = tasks;
      return found === undefined ? null : issueOf(found, found.name ?? "");
    },

    async create(
      target: ITrackerTarget,
      fields: ITrackerField[],
      values: Record<string, string>,
      label: string
    ): Promise<ITrackerIssue> {
      const filled = fields.filter(
        (field) => textOf(values, field.id).trim() !== ""
      );
      const own = filled
        .filter((field) => TASK_VALUES.has(field.id))
        .map((field): [string, unknown] => [
          field.id,
          (TASK_VALUES.get(field.id) ?? FIELD_VALUES.raw)(
            textOf(values, field.id),
            field
          ),
        ]);
      const ownTags = filled.some((field) => field.id === TAGS_FIELD)
        ? listOf(textOf(values, TAGS_FIELD))
        : [];
      const customFields = filled
        .filter((field) => !FIXED_IDS.has(field.id))
        .map((field) => ({
          id: field.id,
          value: FIELD_VALUES[field.type](textOf(values, field.id), field),
        }));
      const answer = answerOf(
        taskSchema,
        await call("POST", `/list/${encodeURIComponent(target.project)}/task`, {
          ...Object.fromEntries(own),
          // The fingerprint always goes in the tags.
          tags: [...new Set([...ownTags, label])],
          ...(customFields.length === 0 ? {} : { custom_fields: customFields }),
        }),
        "the new task"
      );
      return issueOf(answer, textOf(values, NAME_FIELD).trim());
    },

    async comment(issueKey: string, markdown: string): Promise<void> {
      await call("POST", `${taskPath(issueKey)}/comment`, {
        comment_text: markdown,
        notify_all: false,
      });
    },

    async attach(issueKey, file): Promise<void> {
      const form = new FormData();
      // A copy: Blob takes bytes over an ArrayBuffer, not a SharedArrayBuffer.
      const bytes = new Uint8Array(file.bytes);
      form.append(
        "attachment",
        new Blob([bytes], { type: file.type }),
        file.name
      );
      await call("POST", `${taskPath(issueKey)}/attachment`, form);
    },
  };
};
