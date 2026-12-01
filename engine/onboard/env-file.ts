// Edits of a .env file as text: comments and other lines stay as they are.

const ASSIGNMENT_LINE = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/;
const NEEDS_QUOTES = /[\s#"']/;

function formatValue(value: string): string {
  if (/[\r\n]/.test(value)) {
    throw new Error("a .env value cannot span lines");
  }
  // The engine strips a pair of surrounding quotes and nothing else (no escapes).
  return NEEDS_QUOTES.test(value) ? `"${value}"` : value;
}

function lineAssigns(line: string, key: string): boolean {
  return ASSIGNMENT_LINE.exec(line)?.[1] === key;
}

function lineIsCommentedAssignment(line: string, key: string): boolean {
  const match = /^\s*#\s*([A-Z0-9_]+)\s*=/.exec(line);
  return match !== null && match[1] === key;
}

/** Sets KEY: in place on its `KEY=…` line, else on its commented `# KEY=…` line, else appended. */
export function setEnvValue(text: string, key: string, value: string): string {
  const assignment = `${key}=${formatValue(value)}`;
  const lines = text.split("\n");
  let index = lines.findIndex((line) => lineAssigns(line, key));
  if (index === -1) {
    index = lines.findIndex((line) => lineIsCommentedAssignment(line, key));
  }
  if (index !== -1) {
    lines[index] = assignment;
    return lines.join("\n");
  }
  const body = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  return `${body}${assignment}\n`;
}

/** The non-empty value of an uncommented KEY, else null. */
export function envValue(text: string, key: string): string | null {
  for (const line of text.split("\n")) {
    const match = ASSIGNMENT_LINE.exec(line);
    if (match !== null && match[1] === key) {
      const value = match[2].replace(/^["']|["']$/g, "");
      return value === "" ? null : value;
    }
  }
  return null;
}
