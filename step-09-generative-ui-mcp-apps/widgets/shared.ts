import type { App } from "@modelcontextprotocol/ext-apps";

export function applyHostTheme(app: App) {
  const apply = (theme?: string) => {
    const isDark = theme === "dark";
    document.documentElement.classList.toggle("dark", isDark);
  };
  apply(app.getHostContext()?.theme);
  app.onhostcontextchanged = (ctx) => apply(ctx?.theme);
}

export function extractStructured<T>(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): T | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as T;
  }
  const text = result.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text;
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function extractText(result: { content?: Array<{ type: string; text?: string }> }): string {
  return result.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text ?? "Request failed.";
}
